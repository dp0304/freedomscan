/**
 * WebDAV provider (§8.9.4): Nextcloud / ownCloud, Synology, 堅果雲 (Jianguoyun) and any RFC 4918
 * server. Path-addressed (ids are paths), poll-based change detection (snapshot diff).
 */
import type { StorageKind } from "@freedomscan/schema";
import { SyncError, isSyncError } from "../errors.ts";
import { HttpClient, type HttpOptions } from "../http.ts";
import type { ChangeSet, ProviderCapabilities, RemoteEntry, StorageProvider, WriteOptions } from "../types.ts";
import { base64Encode, utf8Encode } from "../util/bytes.ts";
import { basename, dirname, encodePath, normalizePath } from "../util/paths.ts";
import { childElement, childElements, childText, parseXml, type XmlElement } from "../util/xml.ts";
import { PollFeed, walkTree } from "./feeds.ts";

export const JIANGUOYUN_DAV_URL = "https://dav.jianguoyun.com/dav/";
const DAV = "DAV:";

export interface WebDavOptions extends HttpOptions {
  /** URL of the WebDAV root, e.g. `https://cloud.example.com/remote.php/dav/files/alice/`. */
  url: string;
  username?: string;
  /** Password or app password (Nextcloud/Jianguoyun "application password"). */
  password?: string;
  /** Bearer token instead of basic auth. */
  bearerToken?: string;
  kind?: StorageKind;
  /** Folder whose subtree `changes()` reports (provider path). Default "/". */
  root?: string;
  caseInsensitive?: boolean;
}

const PROPFIND_BODY =
  '<?xml version="1.0" encoding="utf-8"?>\n' +
  '<d:propfind xmlns:d="DAV:"><d:prop><d:resourcetype/><d:getcontentlength/><d:getlastmodified/><d:getetag/></d:prop></d:propfind>';
const QUOTA_BODY =
  '<?xml version="1.0" encoding="utf-8"?>\n' +
  '<d:propfind xmlns:d="DAV:"><d:prop><d:quota-used-bytes/><d:quota-available-bytes/></d:prop></d:propfind>';

export interface DavResponse {
  path: string;
  prop: XmlElement | null;
}

/** Parses a 207 multistatus body; hrefs are mapped to provider paths below `basePath` (decoded). */
export function parseMultistatus(xml: string, baseUrl: string): DavResponse[] {
  const root = parseXml(xml);
  if (root.local !== "multistatus") throw new SyncError("server", "webdav: expected a multistatus response");
  const basePath = decodedPathname(baseUrl).replace(/\/+$/, "");
  const out: DavResponse[] = [];
  for (const r of childElements(root, "response", DAV)) {
    const href = childText(r, "href", DAV);
    if (!href) continue;
    const decoded = decodedPathname(href, baseUrl);
    if (decoded !== basePath && !decoded.startsWith(`${basePath}/`)) continue;
    const path = normalizePath(decoded.slice(basePath.length) || "/");
    let prop: XmlElement | null = null;
    for (const ps of childElements(r, "propstat", DAV)) {
      if (/\s2\d\d(\s|$)/.test(childText(ps, "status", DAV) ?? "")) prop = childElement(ps, "prop", DAV) ?? null;
    }
    const status = childText(r, "status", DAV);
    if (!prop && status && !/\s2\d\d(\s|$)/.test(status)) continue;
    out.push({ path, prop });
  }
  return out;
}

function decodedPathname(href: string, base?: string): string {
  let p: string;
  try {
    p = new URL(href, base).pathname;
  } catch {
    p = href;
  }
  return p
    .split("/")
    .map((s) => {
      try {
        return decodeURIComponent(s);
      } catch {
        return s;
      }
    })
    .join("/")
    .normalize("NFC");
}

export function davEntry(path: string, prop: XmlElement | null): RemoteEntry {
  const isFolder = !!prop && !!childElement(prop, "resourcetype", DAV)?.children.some((c) => c.local === "collection");
  const lm = prop ? childText(prop, "getlastmodified", DAV) : undefined;
  const t = lm ? Date.parse(lm) : Number.NaN;
  const etag = prop ? childText(prop, "getetag", DAV) : undefined;
  const size = Number(prop ? (childText(prop, "getcontentlength", DAV) ?? 0) : 0);
  return {
    id: path,
    path,
    name: path === "/" ? "" : basename(path),
    kind: isFolder ? "folder" : "file",
    size: isFolder || !Number.isFinite(size) ? 0 : size,
    modifiedAt: new Date(Number.isNaN(t) ? 0 : t).toISOString(),
    ...(etag ? { etag } : {}),
  };
}

export class WebDavProvider implements StorageProvider {
  readonly kind: StorageKind;
  readonly capabilities: ProviderCapabilities;
  private readonly http: HttpClient;
  private readonly baseUrl: string;
  private readonly feed: PollFeed;

  constructor(private readonly opts: WebDavOptions) {
    if (!opts.url) throw new SyncError("invalid", "webdav: url is required");
    this.kind = opts.kind ?? "webdav";
    this.baseUrl = opts.url.replace(/\/+$/, "");
    const auth =
      opts.bearerToken !== undefined
        ? `Bearer ${opts.bearerToken}`
        : opts.username !== undefined
          ? `Basic ${base64Encode(utf8Encode(`${opts.username}:${opts.password ?? ""}`))}`
          : undefined;
    this.http = new HttpClient({
      ...opts,
      label: this.kind,
      authorize: (h) => {
        if (auth) h.authorization = auth;
      },
    });
    this.capabilities = {
      changeFeed: "poll",
      stableIds: false,
      serverSideTrash: false,
      // Not every server stages PUTs; new files are staged in .freedomscan/tmp and moved into place.
      atomicWrites: false,
      caseInsensitive: opts.caseInsensitive ?? false,
    };
    const root = normalizePath(opts.root ?? "/");
    this.feed = new PollFeed(() => walkTree((p) => this.list(p), root), { caseInsensitive: opts.caseInsensitive });
  }

  urlFor(path: string, folder = false): string {
    const p = normalizePath(path);
    return `${this.baseUrl}${encodePath(p)}${folder && p !== "/" ? "/" : ""}`;
  }

  private async propfind(path: string, depth: "0" | "1", body = PROPFIND_BODY): Promise<DavResponse[]> {
    const res = await this.http.request(this.urlFor(path, depth === "1"), {
      method: "PROPFIND",
      headers: { depth, "content-type": "application/xml; charset=utf-8" },
      body,
    });
    return parseMultistatus(await res.text(), `${this.baseUrl}/`);
  }

  async list(path: string): Promise<RemoteEntry[]> {
    const self = normalizePath(path);
    const rows = await this.propfind(self, "1");
    return rows.filter((r) => r.path !== self).map((r) => davEntry(r.path, r.prop));
  }

  async stat(path: string): Promise<RemoteEntry | null> {
    const p = normalizePath(path);
    try {
      const rows = await this.propfind(p, "0");
      const row = rows.find((r) => r.path === p) ?? rows[0];
      return row ? davEntry(p, row.prop) : null;
    } catch (e) {
      if (isSyncError(e, "not_found")) return null;
      throw e;
    }
  }

  async read(idOrPath: string): Promise<Uint8Array> {
    return this.http.bytes(this.urlFor(idOrPath));
  }

  async write(path: string, bytes: Uint8Array, opts: WriteOptions = {}): Promise<RemoteEntry> {
    const p = normalizePath(path);
    const headers: Record<string, string> = { "content-type": opts.contentType ?? "application/octet-stream" };
    if (opts.ifNoneMatch === "*") {
      // Not every server honors If-None-Match on PUT; check first, then also send the header.
      if (await this.stat(p)) throw new SyncError("conflict", `webdav: ${p} already exists`);
      headers["if-none-match"] = "*";
    }
    if (opts.ifMatch !== undefined) {
      if (opts.ifMatch.startsWith("W/")) {
        // Weak etags never match If-Match (RFC 9110 strong comparison) → compare ourselves.
        const cur = await this.stat(p);
        if (!cur || cur.etag !== opts.ifMatch) throw new SyncError("conflict", `webdav: ${p} changed remotely`);
      } else headers["if-match"] = opts.ifMatch;
    }
    const put = () => this.http.request(this.urlFor(p), { method: "PUT", headers, body: bytes, idempotent: true });
    try {
      await put();
    } catch (e) {
      // 409 on PUT = a parent collection is missing (RFC 4918 §9.7.1).
      if (!(isSyncError(e, "conflict") && e.status === 409)) throw e;
      await this.mkdir(dirname(p));
      await put();
    }
    const entry = await this.stat(p);
    if (!entry) throw new SyncError("server", `webdav: ${p} missing right after upload`);
    return entry;
  }

  async mkdir(path: string): Promise<RemoteEntry> {
    const p = normalizePath(path);
    const existing = await this.stat(p);
    if (existing) {
      if (existing.kind !== "folder") throw new SyncError("conflict", `webdav: ${p} is a file`);
      return existing;
    }
    const mk = () => this.http.request(this.urlFor(p, true), { method: "MKCOL", okStatuses: [405] });
    try {
      await mk();
    } catch (e) {
      if (!(isSyncError(e, "conflict") && e.status === 409) || p === "/") throw e;
      await this.mkdir(dirname(p));
      await mk();
    }
    return (await this.stat(p)) ?? { id: p, path: p, name: basename(p), kind: "folder", size: 0, modifiedAt: new Date().toISOString() };
  }

  private async transfer(method: "MOVE" | "COPY", from: string, to: string): Promise<RemoteEntry> {
    const src = normalizePath(from);
    const dst = normalizePath(to);
    const req = () =>
      this.http.request(this.urlFor(src), { method, headers: { destination: this.urlFor(dst), overwrite: "F" } });
    try {
      await req();
    } catch (e) {
      // 412 = destination exists (Overwrite: F) → `conflict`; 409 = destination parent missing.
      if (!(isSyncError(e, "conflict") && e.status === 409)) throw e;
      await this.mkdir(dirname(dst));
      await req();
    }
    const entry = await this.stat(dst);
    if (!entry) throw new SyncError("server", `webdav: ${dst} missing after ${method}`);
    return entry;
  }

  move(idOrPath: string, toPath: string): Promise<RemoteEntry> {
    return this.transfer("MOVE", idOrPath, toPath);
  }

  copy(idOrPath: string, toPath: string): Promise<RemoteEntry> {
    return this.transfer("COPY", idOrPath, toPath);
  }

  async remove(idOrPath: string): Promise<void> {
    await this.http.request(this.urlFor(idOrPath), { method: "DELETE" });
  }

  changes(cursor: string | null): Promise<ChangeSet> {
    return this.feed.changes(cursor);
  }

  async quota(): Promise<{ usedBytes: number; totalBytes: number | null }> {
    const rows = await this.propfind("/", "0", QUOTA_BODY);
    const prop = rows[0]?.prop;
    const used = Number(prop ? (childText(prop, "quota-used-bytes", DAV) ?? 0) : 0);
    const avail = Number(prop ? (childText(prop, "quota-available-bytes", DAV) ?? Number.NaN) : Number.NaN);
    return {
      usedBytes: Number.isFinite(used) && used > 0 ? used : 0,
      // RFC 4331: negative/absent available bytes = unknown or unlimited.
      totalBytes: Number.isFinite(avail) && avail >= 0 ? used + avail : null,
    };
  }
}
