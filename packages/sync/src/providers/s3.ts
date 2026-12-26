/**
 * S3 / S3-compatible provider (AWS, Cloudflare R2, MinIO, Backblaze B2, Wasabi…; §8.9.4).
 * SigV4 via WebCrypto; ListObjectsV2; PUT with Content-MD5 + conditional headers; move =
 * CopyObject + DeleteObject; poll-based change detection. Keys are paths without the leading "/".
 */
import type { StorageKind } from "@freedomscan/schema";
import { SyncError, codeForStatus, isSyncError } from "../errors.ts";
import { HttpClient, type HttpOptions } from "../http.ts";
import type { ChangeSet, ProviderCapabilities, RemoteEntry, StorageProvider, WriteOptions } from "../types.ts";
import { base64Encode } from "../util/bytes.ts";
import { md5Digest, sha256Hex } from "../util/hash.ts";
import { basename, dirname, normalizePath, splitPath } from "../util/paths.ts";
import { childElements, childText, parseXml } from "../util/xml.ts";
import { PollFeed } from "./feeds.ts";
import { type AwsCredentials, amzDate, canonicalUri, signV4, uriEncode } from "./sigv4.ts";

export interface S3Options extends HttpOptions, AwsCredentials {
  bucket: string;
  /** Default "us-east-1" (use "auto" for Cloudflare R2). */
  region?: string;
  /** Custom endpoint for S3-compatible services, e.g. "https://<account>.r2.cloudflarestorage.com". */
  endpoint?: string;
  /** Path-style URLs (default: true with a custom endpoint, false on AWS). */
  forcePathStyle?: boolean;
  /** Key prefix inside the bucket, e.g. "users/alice/" (default none). */
  prefix?: string;
  /** Folder whose subtree `changes()` reports (provider path). Default "/". */
  root?: string;
  /**
   * The service returns the MD5 of the content as ETag for single-part uploads (true on AWS with
   * SSE-S3, R2, MinIO without encryption). Enables checksum verification. Default false.
   */
  etagIsMd5?: boolean;
  kind?: StorageKind;
  now?: () => Date;
}

const MAX_PUT_BYTES = 5 * 1024 ** 3;

/** Maps an S3 `<Error><Code>` (or bare status) to a SyncError code. */
export function s3ErrorCode(status: number, code: string | undefined) {
  switch (code) {
    case "InvalidAccessKeyId":
    case "SignatureDoesNotMatch":
    case "ExpiredToken":
    case "TokenRefreshRequired":
    case "InvalidToken":
      return "auth_expired" as const;
    case "AccessDenied":
    case "AllAccessDisabled":
    case "AccountProblem":
      return "forbidden" as const;
    case "NoSuchKey":
    case "NoSuchBucket":
      return "not_found" as const;
    case "PreconditionFailed":
    case "ConditionalRequestConflict":
      return "conflict" as const;
    case "SlowDown":
    case "RequestLimitExceeded":
    case "TooManyRequests":
      return "rate_limited" as const;
    case "EntityTooLarge":
      return "too_large" as const;
    case "QuotaExceeded":
    case "StorageQuotaExceeded":
    case "XMinioStorageFull":
    case "InsufficientStorage":
      return "quota_exceeded" as const;
    case "RequestTimeTooSkewed":
    case "InvalidArgument":
    case "InvalidRequest":
      return "invalid" as const;
    default:
      return codeForStatus(status);
  }
}

function parseS3Error(status: number, text: string, label: string): SyncError {
  let code: string | undefined;
  let message = "";
  try {
    const root = parseXml(text);
    if (root.local === "Error") {
      code = childText(root, "Code");
      message = childText(root, "Message") ?? "";
    }
  } catch {
    /* not XML (e.g. HEAD has no body) */
  }
  return new SyncError(s3ErrorCode(status, code), `${label}: HTTP ${status}${code ? ` ${code}` : ""}${message ? ` — ${message}` : ""}`, {
    status,
    providerCode: code,
  });
}

export class S3Provider implements StorageProvider {
  readonly kind: StorageKind;
  readonly capabilities: ProviderCapabilities;
  private readonly http: HttpClient;
  private readonly region: string;
  private readonly origin: string;
  private readonly host: string;
  private readonly basePath: string; // canonical path of the bucket root, "" or "/bucket"
  private readonly prefix: string;
  private readonly feed: PollFeed;
  private readonly now: () => Date;

  constructor(private readonly opts: S3Options) {
    if (!opts.bucket || !opts.accessKeyId || !opts.secretAccessKey) {
      throw new SyncError("invalid", "s3: bucket, accessKeyId and secretAccessKey are required");
    }
    this.kind = opts.kind ?? "s3";
    this.region = opts.region ?? "us-east-1";
    this.now = opts.now ?? (() => new Date());
    const pathStyle = opts.forcePathStyle ?? (opts.endpoint !== undefined || opts.bucket.includes("."));
    const endpoint = new URL(opts.endpoint ?? `https://s3.${this.region}.amazonaws.com`);
    if (pathStyle) {
      this.origin = endpoint.origin;
      this.host = endpoint.host;
      this.basePath = `${endpoint.pathname.replace(/\/+$/, "")}/${opts.bucket}`;
    } else {
      this.host = `${opts.bucket}.${endpoint.host}`;
      this.origin = `${endpoint.protocol}//${this.host}`;
      this.basePath = endpoint.pathname.replace(/\/+$/, "");
    }
    this.prefix = splitPath(opts.prefix ?? "").map((s) => `${s}/`).join("");
    this.http = new HttpClient({ ...opts, label: this.kind, mapError: (res, text) => parseS3Error(res.status, text, this.kind) });
    this.capabilities = {
      changeFeed: "poll",
      stableIds: false,
      serverSideTrash: false,
      atomicWrites: true,
      maxFileBytes: MAX_PUT_BYTES,
      ...(opts.etagIsMd5 ? { contentHashAlgorithm: "md5" as const } : {}),
    };
    const root = normalizePath(opts.root ?? "/");
    this.feed = new PollFeed(() => this.walkAll(root));
  }

  /** "/Freedomscan/a.pdf" → "prefix/Freedomscan/a.pdf" */
  keyOf(path: string): string {
    return this.prefix + splitPath(path).join("/");
  }

  private pathOf(key: string): string {
    return normalizePath(`/${key.slice(this.prefix.length)}`);
  }

  private async send(
    method: string,
    key: string,
    init: { query?: [string, string][]; headers?: Record<string, string>; body?: Uint8Array; okStatuses?: number[]; idempotent?: boolean } = {},
  ): Promise<Response> {
    const body = init.body ?? new Uint8Array(0);
    const payloadHash = await sha256Hex(body);
    const path = `${this.basePath}/${key}`;
    const headers: Record<string, string> = {
      host: this.host,
      "x-amz-date": amzDate(this.now()),
      "x-amz-content-sha256": payloadHash,
    };
    for (const [k, v] of Object.entries(init.headers ?? {})) headers[k.toLowerCase()] = v;
    if (this.opts.sessionToken) headers["x-amz-security-token"] = this.opts.sessionToken;
    const { authorization } = await signV4({
      method,
      path,
      query: init.query ?? [],
      headers,
      payloadHash,
      region: this.region,
      service: "s3",
      credentials: this.opts,
    });
    const { host: _host, ...wire } = headers; // fetch sets Host itself (forbidden header in browsers)
    wire.authorization = authorization;
    const qs = (init.query ?? []).map(([k, v]) => `${uriEncode(k)}=${uriEncode(v)}`).join("&");
    const url = `${this.origin}${canonicalUri(path)}${qs ? `?${qs}` : ""}`;
    return this.http.request(url, {
      method,
      headers: wire,
      body: init.body ?? null,
      ...(init.okStatuses ? { okStatuses: init.okStatuses } : {}),
      ...(init.idempotent !== undefined ? { idempotent: init.idempotent } : {}),
    });
  }

  private fileEntry(key: string, size: number, modified: string | null | undefined, etag: string | null | undefined): RemoteEntry {
    const path = this.pathOf(key);
    const md5Hex = etag ? /^"?([0-9a-f]{32})"?$/i.exec(etag)?.[1] : undefined;
    const t = modified ? Date.parse(modified) : Number.NaN;
    return {
      id: path,
      path,
      name: basename(path),
      kind: "file",
      size,
      modifiedAt: new Date(Number.isNaN(t) ? this.now().getTime() : t).toISOString(),
      ...(etag ? { etag } : {}),
      ...(this.opts.etagIsMd5 && md5Hex ? { contentHash: `md5:${md5Hex.toLowerCase()}` } : {}),
    };
  }

  private folderEntry(path: string): RemoteEntry {
    const p = normalizePath(path);
    return { id: p, path: p, name: p === "/" ? "" : basename(p), kind: "folder", size: 0, modifiedAt: new Date(0).toISOString() };
  }

  /** ListObjectsV2 (all pages). With a delimiter: direct children only. */
  private async listKeys(prefix: string, delimiter: boolean, maxKeys?: number) {
    const files: { key: string; size: number; modified?: string; etag?: string }[] = [];
    const folders: string[] = [];
    let token: string | undefined;
    do {
      const query: [string, string][] = [
        ["list-type", "2"],
        ["prefix", prefix],
      ];
      if (delimiter) query.push(["delimiter", "/"]);
      if (maxKeys) query.push(["max-keys", String(maxKeys)]);
      if (token) query.push(["continuation-token", token]);
      const res = await this.send("GET", "", { query });
      const root = parseXml(await res.text());
      for (const c of childElements(root, "Contents")) {
        const key = childText(c, "Key") ?? "";
        files.push({ key, size: Number(childText(c, "Size") ?? 0), modified: childText(c, "LastModified"), etag: childText(c, "ETag") });
      }
      for (const cp of childElements(root, "CommonPrefixes")) folders.push(childText(cp, "Prefix") ?? "");
      token = childText(root, "IsTruncated") === "true" ? childText(root, "NextContinuationToken") : undefined;
      if (maxKeys) break;
    } while (token);
    return { files, folders };
  }

  private dirPrefix(path: string): string {
    const key = this.keyOf(path);
    return key ? `${key}/` : this.prefix;
  }

  async list(path: string): Promise<RemoteEntry[]> {
    const prefix = this.dirPrefix(path);
    const { files, folders } = await this.listKeys(prefix, true);
    const out: RemoteEntry[] = [];
    for (const f of folders) out.push(this.folderEntry(this.pathOf(f.replace(/\/$/, ""))));
    for (const f of files) {
      if (f.key === prefix || f.key.endsWith("/")) continue; // folder marker objects
      out.push(this.fileEntry(f.key, f.size, f.modified, f.etag));
    }
    if (!out.length && normalizePath(path) !== "/" && !(await this.stat(path))) {
      throw new SyncError("not_found", `${this.kind}: ${path} not found`);
    }
    return out;
  }

  /** Every file and (implied) folder below `root`, with one paginated listing. */
  private async walkAll(root: string): Promise<RemoteEntry[]> {
    const { files } = await this.listKeys(this.dirPrefix(root), false);
    const out: RemoteEntry[] = [];
    const folders = new Set<string>();
    const rootPath = normalizePath(root);
    for (const f of files) {
      const isMarker = f.key.endsWith("/");
      const path = this.pathOf(isMarker ? f.key.slice(0, -1) : f.key);
      for (let d = isMarker ? path : dirname(path); d !== rootPath && d !== "/" && !folders.has(d); d = dirname(d)) folders.add(d);
      if (!isMarker) out.push(this.fileEntry(f.key, f.size, f.modified, f.etag));
    }
    for (const d of folders) out.push(this.folderEntry(d));
    return out;
  }

  async stat(path: string): Promise<RemoteEntry | null> {
    const p = normalizePath(path);
    if (p === "/") return this.folderEntry("/");
    try {
      const res = await this.send("HEAD", this.keyOf(p));
      return this.fileEntry(this.keyOf(p), Number(res.headers.get("content-length") ?? 0), res.headers.get("last-modified"), res.headers.get("etag"));
    } catch (e) {
      if (!isSyncError(e, "not_found")) throw e;
    }
    const { files, folders } = await this.listKeys(`${this.keyOf(p)}/`, true, 1);
    return files.length || folders.length ? this.folderEntry(p) : null;
  }

  async read(idOrPath: string): Promise<Uint8Array> {
    const res = await this.send("GET", this.keyOf(idOrPath));
    return new Uint8Array(await res.arrayBuffer());
  }

  async write(path: string, bytes: Uint8Array, opts: WriteOptions = {}): Promise<RemoteEntry> {
    if (bytes.length > MAX_PUT_BYTES) throw new SyncError("too_large", `${this.kind}: ${path} exceeds 5 GiB`);
    const key = this.keyOf(path);
    const headers: Record<string, string> = {
      "content-type": opts.contentType ?? "application/octet-stream",
      "content-md5": base64Encode(await md5Digest(bytes)),
    };
    if (opts.ifMatch !== undefined) headers["if-match"] = opts.ifMatch;
    if (opts.ifNoneMatch === "*") headers["if-none-match"] = "*";
    const res = await this.send("PUT", key, { headers, body: bytes, idempotent: true });
    return this.fileEntry(key, bytes.length, this.now().toISOString(), res.headers.get("etag"));
  }

  async mkdir(path: string): Promise<RemoteEntry> {
    const p = normalizePath(path);
    if (p === "/") return this.folderEntry(p);
    // Zero-byte "folder/" marker so empty folders are visible in S3 consoles and listings.
    await this.send("PUT", `${this.keyOf(p)}/`, { body: new Uint8Array(0), idempotent: true });
    return this.folderEntry(p);
  }

  private async copyObject(fromKey: string, toKey: string): Promise<{ etag?: string; modified?: string }> {
    const source = `/${this.opts.bucket}/${fromKey.split("/").map(uriEncode).join("/")}`;
    const res = await this.send("PUT", toKey, { headers: { "x-amz-copy-source": source }, idempotent: true });
    // CopyObject may fail with HTTP 200 and an <Error> body.
    const text = await res.text();
    const root = text ? parseXml(text) : null;
    if (root?.local === "Error") throw parseS3Error(500, text, this.kind);
    return { etag: root ? childText(root, "ETag") : undefined, modified: root ? childText(root, "LastModified") : undefined };
  }

  private async transfer(from: string, to: string, removeSource: boolean): Promise<RemoteEntry> {
    const src = normalizePath(from);
    const dst = normalizePath(to);
    if (await this.stat(dst)) throw new SyncError("conflict", `${this.kind}: ${dst} already exists`);
    const fromEntry = await this.stat(src);
    if (!fromEntry) throw new SyncError("not_found", `${this.kind}: ${src} not found`);
    if (fromEntry.kind === "file") {
      const r = await this.copyObject(this.keyOf(src), this.keyOf(dst));
      if (removeSource) await this.send("DELETE", this.keyOf(src));
      return this.fileEntry(this.keyOf(dst), fromEntry.size, r.modified, r.etag);
    }
    const srcPrefix = `${this.keyOf(src)}/`;
    const dstPrefix = `${this.keyOf(dst)}/`;
    const { files } = await this.listKeys(srcPrefix, false);
    for (const f of files) {
      await this.copyObject(f.key, dstPrefix + f.key.slice(srcPrefix.length));
      if (removeSource) await this.send("DELETE", f.key);
    }
    return this.folderEntry(dst);
  }

  move(idOrPath: string, toPath: string): Promise<RemoteEntry> {
    return this.transfer(idOrPath, toPath, true);
  }

  copy(idOrPath: string, toPath: string): Promise<RemoteEntry> {
    return this.transfer(idOrPath, toPath, false);
  }

  async remove(idOrPath: string): Promise<void> {
    const entry = await this.stat(idOrPath);
    if (!entry) throw new SyncError("not_found", `${this.kind}: ${idOrPath} not found`);
    if (entry.kind === "file") {
      await this.send("DELETE", this.keyOf(idOrPath));
      return;
    }
    const { files } = await this.listKeys(`${this.keyOf(idOrPath)}/`, false);
    for (const f of files) await this.send("DELETE", f.key);
  }

  changes(cursor: string | null): Promise<ChangeSet> {
    return this.feed.changes(cursor);
  }
}

