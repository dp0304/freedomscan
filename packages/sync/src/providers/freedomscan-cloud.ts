/**
 * Freedomscan Cloud / self-hosted server provider (REST contract in @freedomscan/schema api.ts;
 * §8.9.1, §8.9.3). Documents are PDFs addressed as "/<folder path>/<title>.pdf"; ids are document
 * ids; etag = version number; the server keeps versions itself (`serverSideVersions`) and has its
 * own 30-day trash. Change feed: `GET /v1/sync/changes`.
 *
 * The server writes its own data into every file (version, folder), so what it stores is not byte for byte
 * what was sent: an upload counts as complete when the server says so, not by its size.
 *
 * A title is not a file name: two receipts of a folder can both be called "Receipt". Entries name the place that the
 * title gives them, and which document is meant is always said by its id (`ProviderCapabilities.titles`).
 */
import type { DocumentSummary, Folder, StorageKind, SyncChange, Usage } from "@freedomscan/schema";
import { SyncError, codeForStatus, isSyncError, parseRetryAfter, type SyncErrorCode } from "../errors.ts";
import { HttpClient, type HttpOptions, jsonBody, query, toIso } from "../http.ts";
import type { ChangeSet, ProviderCapabilities, RemoteEntry, StorageProvider, WriteOptions } from "../types.ts";
import { isPathRef } from "../types.ts";
import { buildMultipart } from "../util/multipart.ts";
import { basename, dirname, extname, joinPath, limitFileName, normalizePath, pathKey, sameTitle, sanitizeFileName, splitPath, stripExt } from "../util/paths.ts";
import { BearerToken } from "./auth.ts";

export interface FreedomscanCloudOptions extends HttpOptions {
  /** API origin, e.g. "https://scan.example.org". */
  baseUrl: string;
  accessToken: string;
  onAuthExpired?: () => Promise<string | null>;
  kind?: StorageKind;
}

const FOLDER_PREFIX = "folder:";
/** How long a listing of the folders is good for: sending a thousand documents must not ask for them a thousand times. */
const LISTING_MS = 30_000;

/** `details` of a 409 for a document whose id the server knows already. */
interface KnownId {
  id: string;
  trashed?: boolean;
}
const knownId = (e: unknown): KnownId | null => {
  const d = isSyncError(e, "conflict") ? (e.details as Partial<KnownId> | undefined) : undefined;
  return typeof d?.id === "string" ? { id: d.id, trashed: d.trashed === true } : null;
};

const API_CODES: Record<string, SyncErrorCode> = {
  unauthorized: "auth_expired",
  quota_exceeded: "quota_exceeded",
  not_found: "not_found",
  gone: "not_found",
  conflict: "conflict",
  rate_limited: "rate_limited",
  forbidden: "forbidden",
  payload_too_large: "too_large",
  validation_failed: "invalid",
  bad_request: "invalid",
};

export function cloudError(res: Response, text: string): SyncError {
  let code = "";
  let message = "";
  let details: unknown;
  try {
    const j = JSON.parse(text) as { error?: { code?: string; message?: string; details?: unknown } };
    code = j.error?.code ?? "";
    message = j.error?.message ?? "";
    details = j.error?.details;
  } catch {
    message = text.slice(0, 200);
  }
  return new SyncError(API_CODES[code] ?? codeForStatus(res.status), `freedomscan: HTTP ${res.status} ${code} ${message}`.trim(), {
    status: res.status,
    providerCode: code,
    details,
    retryAfterMs: parseRetryAfter(res.headers.get("retry-after")),
  });
}

/** "/<folder path>/<title>.pdf" — the file name a document has in every synced library. */
export function cloudDocPath(folderPath: string, title: string): string {
  return joinPath("/", ...splitPath(folderPath), limitFileName(`${sanitizeFileName(title)}.pdf`));
}

export class FreedomscanCloudProvider implements StorageProvider {
  readonly kind: StorageKind;
  readonly capabilities: ProviderCapabilities = {
    changeFeed: "cursor",
    stableIds: true,
    serverSideTrash: true,
    trashRetentionDays: 30,
    atomicWrites: true,
    serverSideVersions: true,
    titles: true,
  };
  private readonly http: HttpClient;
  private readonly token: BearerToken;
  private readonly base: string;
  private listing: { until: number; folders: Promise<Folder[]> } | null = null;

  constructor(opts: FreedomscanCloudOptions) {
    if (!opts.baseUrl || !opts.accessToken) throw new SyncError("invalid", "freedomscan: baseUrl and accessToken are required");
    this.kind = opts.kind ?? "freedomscan_cloud";
    this.base = opts.baseUrl.replace(/\/+$/, "");
    this.token = new BearerToken(opts.accessToken, opts.onAuthExpired);
    this.http = new HttpClient({ ...opts, label: this.kind, mapError: cloudError, authorize: this.token.authorize });
  }

  private api<T>(route: string, init: Parameters<HttpClient["json"]>[1] = {}): Promise<T> {
    return this.token.run(() => this.http.json<T>(`${this.base}${route}`, init));
  }

  private docEntry(d: Pick<DocumentSummary, "id" | "folderPath" | "title" | "versionNumber" | "sizeBytes" | "capturedAt">): RemoteEntry {
    const path = cloudDocPath(d.folderPath, d.title);
    return {
      id: d.id,
      path,
      name: basename(path),
      kind: "file",
      size: d.sizeBytes ?? 0,
      modifiedAt: toIso(d.capturedAt),
      etag: String(d.versionNumber),
    };
  }

  private folderEntry(f: Folder): RemoteEntry {
    const p = normalizePath(`/${f.path}`);
    return { id: `${FOLDER_PREFIX}${f.id}`, path: p, name: f.name, kind: "folder", size: 0, modifiedAt: new Date(0).toISOString() };
  }

  /**
   * The folders to keep in step, one's own first: a family's may have the same names. What can only be looked at is
   * left out, since no change made here could ever arrive there.
   */
  private folders(): Promise<Folder[]> {
    if (!this.listing || this.listing.until < Date.now()) {
      const folders = this.api<Folder[]>("/v1/folders", { idempotent: true }).then((all) => {
        const open = all.filter((f) => !f.readOnly);
        return [...open.filter((f) => !f.shared), ...open.filter((f) => f.shared)];
      });
      folders.catch(() => this.forget());
      this.listing = { until: Date.now() + LISTING_MS, folders };
    }
    return this.listing.folders;
  }
  private forget(): void {
    this.listing = null;
  }

  private async documents(folderId: string | undefined): Promise<DocumentSummary[]> {
    const out: DocumentSummary[] = [];
    let cursor: string | null = null;
    do {
      const page: { items: DocumentSummary[]; nextCursor: string | null } = await this.api(
        `/v1/documents${query({ folderId, cursor: cursor ?? undefined, limit: 200 })}`,
        { idempotent: true },
      );
      out.push(...page.items);
      cursor = page.nextCursor;
    } while (cursor);
    return out;
  }

  async list(path: string): Promise<RemoteEntry[]> {
    const p = normalizePath(path);
    const all = await this.folders();
    const here = all.filter((f) => normalizePath(`/${f.path}`) === p);
    if (p !== "/" && !here.length) throw new SyncError("not_found", `freedomscan: folder ${p} not found`);
    const out = all.filter((f) => dirname(normalizePath(`/${f.path}`)) === p).map((f) => this.folderEntry(f));
    for (const d of (await Promise.all(p === "/" ? [this.documents(undefined)] : here.map((f) => this.documents(f.id)))).flat()) {
      if (d.trashedAt) continue;
      const e = this.docEntry(d);
      if (dirname(e.path) === p) out.push(e);
    }
    return out.filter((e, i) => e.kind === "file" || out.findIndex((o) => o.path === e.path) === i);
  }

  async stat(idOrPath: string): Promise<RemoteEntry | null> {
    try {
      if (!isPathRef(idOrPath)) {
        const doc = await this.document(idOrPath);
        // In a folder that can only be looked at by now it is not kept in step any more.
        return !doc.trashedAt && (await this.folders()).some((f) => f.id === doc.folderId) ? this.docEntry(doc) : null;
      }
      const p = normalizePath(idOrPath);
      if (p === "/") return { id: `${FOLDER_PREFIX}root`, path: "/", name: "", kind: "folder", size: 0, modifiedAt: new Date(0).toISOString() };
      return (await this.list(dirname(p))).find((e) => pathKey(e.path) === pathKey(p)) ?? null;
    } catch (e) {
      if (isSyncError(e, "not_found")) return null;
      throw e;
    }
  }

  private document(id: string): Promise<DocumentSummary> {
    return this.api<DocumentSummary>(`/v1/documents/${encodeURIComponent(id)}`, { idempotent: true });
  }

  private async docId(idOrPath: string): Promise<string> {
    if (!isPathRef(idOrPath)) return idOrPath;
    const e = await this.stat(idOrPath);
    if (!e) throw new SyncError("not_found", `freedomscan: ${idOrPath} not found`);
    return e.id;
  }

  async read(idOrPath: string): Promise<Uint8Array> {
    const id = await this.docId(idOrPath);
    const { url } = await this.api<{ url: string; expiresAt: string }>(`/v1/documents/${encodeURIComponent(id)}/file`, { idempotent: true });
    const abs = new URL(url, `${this.base}/`);
    // The server names itself by its public address; at home it may only answer under the one that was typed here.
    // Its links are signed: they need no session.
    const own = /\/v1\/files\/.*$/.exec(abs.pathname)?.[0];
    if (own) return this.http.bytes(`${this.base}${own}${abs.search}`, { noAuth: true });
    return this.token.run(() => this.http.bytes(abs.href, { noAuth: abs.origin !== new URL(this.base).origin }));
  }

  private async ensureFolder(path: string): Promise<string | null> {
    const segs = splitPath(path);
    if (!segs.length) return null;
    const all = await this.folders();
    // By its whole path: of a folder that somebody shares, the one it lies in may be hidden.
    const at = (list: Folder[], way: string, anyCase = false) => list.find((x) => pathKey(`/${x.path}`, anyCase) === pathKey(way, anyCase));
    let parentId: string | null = null;
    let way = "";
    for (const seg of segs) {
      way += `/${seg}`;
      let f = at(all, way);
      if (!f) {
        // Nothing of the way there is known, but its end may be.
        const end = parentId === null ? at(all, path) : undefined;
        if (end) return end.id;
        try {
          f = await this.api<Folder>("/v1/folders", { method: "POST", ...jsonBody({ name: seg, parentId }) });
          all.push(f);
        } catch (e) {
          if (!isSyncError(e, "conflict")) throw e;
          // Somebody else made it since the listing, or it is there as "Car" and not as "car".
          this.forget();
          f = at(await this.folders(), way, true);
          if (!f) throw e;
        }
      }
      parentId = f.id;
    }
    return parentId;
  }

  async write(path: string, bytes: Uint8Array, opts: WriteOptions = {}): Promise<RemoteEntry> {
    const p = normalizePath(path);
    if (extname(p).toLowerCase() !== ".pdf") throw new SyncError("unsupported", `freedomscan: only PDF documents are stored (${p})`);
    let doc: DocumentSummary | null = null;
    if (opts.id && !opts.id.startsWith(FOLDER_PREFIX)) {
      try {
        doc = await this.addVersion(opts.id, p, bytes, opts.ifMatch);
      } catch (e) {
        if (!isSyncError(e, "not_found")) throw e;
      }
      if (!doc && opts.ifMatch !== undefined) throw new SyncError("conflict", `freedomscan: ${p} is gone`);
    } else if (opts.ifNoneMatch !== "*") {
      const there = await this.stat(p);
      if (opts.ifMatch !== undefined && there?.etag !== opts.ifMatch) throw new SyncError("conflict", `freedomscan: ${p} changed remotely`);
      if (there) doc = await this.addVersion(there.id, p, bytes, opts.ifMatch);
    }
    doc ??= await this.create(p, bytes);
    return { ...this.docEntry(doc), size: bytes.length };
  }

  private async addVersion(id: string, path: string, bytes: Uint8Array, ifMatch: string | undefined): Promise<DocumentSummary> {
    const mp = buildMultipart([{ name: "file", fileName: basename(path), contentType: "application/pdf", body: bytes }, { name: "reason", body: "sync" }]);
    return this.api<DocumentSummary>(`/v1/documents/${encodeURIComponent(id)}/versions`, {
      method: "POST",
      headers: { "content-type": mp.contentType, ...(ifMatch !== undefined ? { "if-match": `"${ifMatch}"` } : {}) },
      body: mp.body,
    });
  }

  private async create(path: string, bytes: Uint8Array): Promise<DocumentSummary> {
    const folderId = await this.ensureFolder(dirname(path));
    const send = async (copy: boolean) => {
      const meta = JSON.stringify({ title: stripExt(basename(path)), ...(folderId ? { folderId } : {}), ...(copy ? { copy } : {}) });
      const mp = buildMultipart([
        { name: "file", fileName: basename(path), contentType: "application/pdf", body: bytes },
        { name: "meta", contentType: "application/json", body: meta },
        // It has its place already, chosen by its owner or by the same filing rules on the phone.
        { name: "applyRules", body: "false" },
      ]);
      return this.api<DocumentSummary>("/v1/documents", { method: "POST", headers: { "content-type": mp.contentType }, body: mp.body });
    };
    try {
      return await send(false);
    } catch (e) {
      const known = knownId(e);
      if (!known) throw e;
      // A copy still carries the id of its original: the server gives it one of its own.
      if (!known.trashed) return send(true);
      // Deleted there, and still wanted here.
      await this.untrash(known.id);
      return this.addVersion(known.id, path, bytes, undefined);
    }
  }

  async mkdir(path: string): Promise<RemoteEntry> {
    const p = normalizePath(path);
    if (splitPath(p).some((s) => s.startsWith("."))) {
      throw new SyncError("unsupported", `freedomscan: no system folders on the server (${p})`);
    }
    const id = await this.ensureFolder(p);
    return { id: `${FOLDER_PREFIX}${id ?? "root"}`, path: p, name: p === "/" ? "" : basename(p), kind: "folder", size: 0, modifiedAt: new Date(0).toISOString() };
  }

  async move(idOrPath: string, toPath: string): Promise<RemoteEntry> {
    const to = normalizePath(toPath);
    const id = await this.docId(idOrPath);
    if (id.startsWith(FOLDER_PREFIX)) {
      if (await this.stat(to)) throw new SyncError("conflict", `freedomscan: ${to} already exists`);
      const f = await this.api<Folder>(`/v1/folders/${encodeURIComponent(id.slice(FOLDER_PREFIX.length))}`, {
        method: "PATCH",
        ...jsonBody({ name: basename(to), parentId: await this.ensureFolder(dirname(to)) }),
      });
      this.forget();
      return this.folderEntry(f);
    }
    const now = await this.document(id);
    const name = stripExt(basename(to));
    // One's own folder can have the name of a family's: what stays where it is does not change from one to the other.
    const folderId = pathKey(`/${now.folderPath}`) === dirname(to) ? null : await this.ensureFolder(dirname(to));
    const change = {
      // A title can hold more than a file name ("A/B: C"): only another name changes it. The file itself says it in full.
      ...(sameTitle(name, now.title) ? {} : { title: name }),
      ...(folderId && folderId !== now.folderId ? { folderId } : {}),
    };
    if (!Object.keys(change).length) return this.docEntry(now);
    return this.docEntry(await this.api<DocumentSummary>(`/v1/documents/${encodeURIComponent(id)}`, { method: "PATCH", ...jsonBody(change) }));
  }

  async remove(idOrPath: string): Promise<void> {
    const id = await this.docId(idOrPath);
    if (id.startsWith(FOLDER_PREFIX)) throw new SyncError("unsupported", "freedomscan: folders are deleted in the app");
    await this.api(`/v1/documents/${encodeURIComponent(id)}`, { method: "DELETE" }); // → 30-day trash
  }

  async untrash(id: string): Promise<RemoteEntry> {
    return this.docEntry(await this.api<DocumentSummary>(`/v1/documents/${encodeURIComponent(id)}/restore`, { method: "POST" }));
  }

  async changes(cursor: string | null): Promise<ChangeSet> {
    const r = await this.api<{ changes: SyncChange[]; cursor: string; hasMore: boolean; full?: boolean }>(
      `/v1/sync/changes${query({ cursor: cursor ?? undefined, limit: 500 })}`,
      { idempotent: true },
    );
    // It starts over when somebody gave access to a folder, or took it back.
    if (r.full) this.forget();
    return {
      changes: r.changes.map((c) =>
        c.kind === "trash" || c.kind === "purge"
          ? { type: "delete" as const, id: c.documentId }
          : {
              type: "upsert" as const,
              entry: this.docEntry({ id: c.documentId, folderPath: c.folderPath, title: c.title, versionNumber: c.versionNumber, capturedAt: c.at }),
            },
      ),
      cursor: r.cursor,
      hasMore: r.hasMore,
      ...(r.full ? { full: true } : {}),
    };
  }

  async quota(): Promise<{ usedBytes: number; totalBytes: number | null }> {
    const u = await this.api<Usage>("/v1/usage", { idempotent: true });
    return { usedBytes: u.storageBytes, totalBytes: u.storageLimitBytes };
  }
}
