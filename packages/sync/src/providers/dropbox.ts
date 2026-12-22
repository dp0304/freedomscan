/**
 * Dropbox provider (API v2, "App folder" access; §8.9.4). Stable ids ("id:…"), cursor-based
 * change feed (list_folder + /continue), upload with rev-based optimistic concurrency.
 */
import { SyncError, codeForStatus, isSyncError, parseRetryAfter, type SyncErrorCode } from "../errors.ts";
import { HttpClient, type HttpOptions, jsonBody, toIso } from "../http.ts";
import type { Change, ChangeSet, ProviderCapabilities, RemoteEntry, StorageProvider, WriteOptions } from "../types.ts";
import { normalizePath, pathKey } from "../util/paths.ts";
import { BearerToken } from "./auth.ts";

const API = "https://api.dropboxapi.com/2";
const CONTENT = "https://content.dropboxapi.com/2";
/** Single-call upload limit is 150 MiB; larger files use an upload session. */
const SINGLE_UPLOAD_MAX = 150 * 1024 * 1024;
/** Session chunks must be multiples of 4 MiB. */
const SESSION_CHUNK = 8 * 1024 * 1024;

export interface DropboxOptions extends HttpOptions {
  accessToken: string;
  onAuthExpired?: () => Promise<string | null>;
  /** Folder whose subtree `changes()` reports. Default "/" (the app folder). */
  root?: string;
  uploadChunkBytes?: number;
}

export interface DropboxMetadata {
  ".tag": "file" | "folder" | "deleted";
  id?: string;
  name: string;
  path_display?: string;
  path_lower?: string;
  size?: number;
  server_modified?: string;
  rev?: string;
  content_hash?: string;
}

/** HTTP header values must be ASCII: JSON-escape everything above 0x7E. */
export function dropboxApiArg(value: unknown): string {
  return JSON.stringify(value).replace(/[\u007f-\uffff]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);
}

function codeForSummary(status: number, summary: string): SyncErrorCode {
  if (status === 401) return "auth_expired";
  if (status === 429) return "rate_limited";
  if (status === 507) return "quota_exceeded";
  if (status !== 409) return codeForStatus(status);
  if (/insufficient_space|insufficient_quota/.test(summary)) return "quota_exceeded";
  if (/not_found|not_file|not_folder/.test(summary)) return "not_found";
  if (/too_many_write_operations|too_many_files/.test(summary)) return "rate_limited";
  if (/too_large|payload_too_large/.test(summary)) return "too_large";
  if (/disallowed_name|malformed_path|invalid/.test(summary)) return "invalid";
  if (/no_write_permission|restricted_content|cant_|team_folder/.test(summary)) return "forbidden";
  return "conflict"; // path/conflict, to/conflict, reset (handled by caller), …
}

export function dropboxError(res: Response, text: string): SyncError {
  let summary = "";
  try {
    const j = JSON.parse(text) as { error_summary?: string };
    summary = j.error_summary ?? "";
  } catch {
    summary = text.slice(0, 200);
  }
  return new SyncError(codeForSummary(res.status, summary), `dropbox: HTTP ${res.status} ${summary}`, {
    status: res.status,
    providerCode: summary,
    retryAfterMs: parseRetryAfter(res.headers.get("retry-after")),
  });
}

/** Provider path ("/" = app folder) → Dropbox path ("" = app folder); ids pass through. */
function dbxPath(idOrPath: string): string {
  if (!idOrPath.startsWith("/")) return idOrPath;
  const p = normalizePath(idOrPath);
  return p === "/" ? "" : p;
}

export function dropboxEntry(m: DropboxMetadata): RemoteEntry | null {
  if (m[".tag"] === "deleted" || !m.id) return null;
  const path = normalizePath(m.path_display ?? m.path_lower ?? `/${m.name}`);
  return {
    id: m.id,
    path,
    name: m.name,
    kind: m[".tag"] === "folder" ? "folder" : "file",
    size: m.size ?? 0,
    modifiedAt: toIso(m.server_modified),
    ...(m.rev ? { etag: m.rev } : {}),
    ...(m.content_hash ? { contentHash: `dropbox:${m.content_hash}` } : {}),
  };
}

export class DropboxProvider implements StorageProvider {
  readonly kind = "dropbox" as const;
  readonly capabilities: ProviderCapabilities = {
    changeFeed: "cursor",
    stableIds: true,
    serverSideTrash: true,
    trashRetentionDays: 30,
    caseInsensitive: true,
    atomicWrites: true,
    contentHashAlgorithm: "dropbox",
    maxFileBytes: 350 * 1024 ** 3,
  };
  private readonly http: HttpClient;
  private readonly token: BearerToken;
  private readonly root: string;
  private readonly chunk: number;

  constructor(opts: DropboxOptions) {
    if (!opts.accessToken) throw new SyncError("invalid", "dropbox: accessToken is required");
    this.token = new BearerToken(opts.accessToken, opts.onAuthExpired);
    this.http = new HttpClient({ ...opts, label: "dropbox", mapError: dropboxError, authorize: this.token.authorize });
    this.root = normalizePath(opts.root ?? "/");
    this.chunk = opts.uploadChunkBytes ?? SESSION_CHUNK;
  }

  private rpc<T>(route: string, args?: unknown, idempotent = false): Promise<T> {
    return this.token.run(() =>
      this.http.json<T>(`${API}${route}`, { method: "POST", ...(args === undefined ? {} : jsonBody(args)), idempotent }),
    );
  }

  private content<T>(route: string, arg: unknown, body: Uint8Array): Promise<T> {
    return this.token.run(() =>
      this.http.json<T>(`${CONTENT}${route}`, {
        method: "POST",
        headers: { "dropbox-api-arg": dropboxApiArg(arg), "content-type": "application/octet-stream" },
        body,
      }),
    );
  }

  private async listAll(path: string, recursive: boolean): Promise<{ entries: DropboxMetadata[]; cursor: string }> {
    const entries: DropboxMetadata[] = [];
    let page = await this.rpc<{ entries: DropboxMetadata[]; cursor: string; has_more: boolean }>(
      "/files/list_folder",
      { path: dbxPath(path), recursive, include_deleted: false, limit: 2000 },
      true,
    );
    entries.push(...page.entries);
    while (page.has_more) {
      page = await this.rpc("/files/list_folder/continue", { cursor: page.cursor }, true);
      entries.push(...page.entries);
    }
    return { entries, cursor: page.cursor };
  }

  async list(path: string): Promise<RemoteEntry[]> {
    const { entries } = await this.listAll(path, false);
    return entries.map(dropboxEntry).filter((e): e is RemoteEntry => e !== null);
  }

  async stat(path: string): Promise<RemoteEntry | null> {
    if (normalizePath(path) === "/") return { id: "", path: "/", name: "", kind: "folder", size: 0, modifiedAt: new Date(0).toISOString() };
    try {
      return dropboxEntry(await this.rpc<DropboxMetadata>("/files/get_metadata", { path: dbxPath(path) }, true));
    } catch (e) {
      if (isSyncError(e, "not_found")) return null;
      throw e;
    }
  }

  async read(idOrPath: string): Promise<Uint8Array> {
    return this.token.run(() =>
      this.http.bytes(`${CONTENT}/files/download`, {
        method: "POST",
        headers: { "dropbox-api-arg": dropboxApiArg({ path: dbxPath(idOrPath) }) },
        idempotent: true,
      }),
    );
  }

  async write(path: string, bytes: Uint8Array, opts: WriteOptions = {}): Promise<RemoteEntry> {
    const mode =
      opts.ifMatch !== undefined ? { ".tag": "update", update: opts.ifMatch } : opts.ifNoneMatch === "*" ? { ".tag": "add" } : { ".tag": "overwrite" };
    // strict_conflict: a rev mismatch (or an existing file in "add" mode) is always a conflict.
    const commit = { path: dbxPath(path), mode, autorename: false, mute: true, strict_conflict: true };
    let meta: DropboxMetadata;
    if (bytes.length <= SINGLE_UPLOAD_MAX && bytes.length <= this.chunk * 32) {
      meta = await this.content<DropboxMetadata>("/files/upload", commit, bytes);
    } else {
      const first = bytes.subarray(0, this.chunk);
      const { session_id } = await this.content<{ session_id: string }>("/files/upload_session/start", { close: false }, first);
      let offset = first.length;
      while (bytes.length - offset > this.chunk) {
        const part = bytes.subarray(offset, offset + this.chunk);
        await this.content("/files/upload_session/append_v2", { cursor: { session_id, offset }, close: false }, part);
        offset += part.length;
      }
      meta = await this.content<DropboxMetadata>("/files/upload_session/finish", { cursor: { session_id, offset }, commit }, bytes.subarray(offset));
    }
    const entry = dropboxEntry({ ...meta, ".tag": "file" }); // upload results are untagged FileMetadata
    if (!entry) throw new SyncError("server", "dropbox: upload returned no metadata");
    return entry;
  }

  async mkdir(path: string): Promise<RemoteEntry> {
    if (normalizePath(path) === "/") return (await this.stat("/"))!;
    try {
      const r = await this.rpc<{ metadata: DropboxMetadata }>("/files/create_folder_v2", { path: dbxPath(path), autorename: false });
      return dropboxEntry({ ...r.metadata, ".tag": "folder" })!;
    } catch (e) {
      if (!isSyncError(e, "conflict")) throw e;
      const existing = await this.stat(path);
      if (!existing || existing.kind !== "folder") throw e;
      return existing;
    }
  }

  private async relocate(route: string, from: string, to: string): Promise<RemoteEntry> {
    const r = await this.rpc<{ metadata: DropboxMetadata }>(route, {
      from_path: dbxPath(from),
      to_path: dbxPath(to),
      autorename: false,
      allow_ownership_transfer: false,
    });
    const entry = dropboxEntry(r.metadata);
    if (!entry) throw new SyncError("server", `dropbox: ${route} returned no metadata`);
    return entry;
  }

  move(idOrPath: string, toPath: string): Promise<RemoteEntry> {
    return this.relocate("/files/move_v2", idOrPath, toPath);
  }

  copy(idOrPath: string, toPath: string): Promise<RemoteEntry> {
    return this.relocate("/files/copy_v2", idOrPath, toPath);
  }

  async remove(idOrPath: string): Promise<void> {
    await this.rpc("/files/delete_v2", { path: dbxPath(idOrPath) });
  }

  async changes(cursor: string | null): Promise<ChangeSet> {
    if (!cursor) return this.fullListing();
    let page: { entries: DropboxMetadata[]; cursor: string; has_more: boolean };
    try {
      page = await this.rpc("/files/list_folder/continue", { cursor }, true);
    } catch (e) {
      // "reset": the cursor is no longer valid → start over with a complete listing.
      if (e instanceof SyncError && e.status === 409 && /reset/.test(e.providerCode ?? "")) return this.fullListing();
      throw e;
    }
    return { changes: this.toChanges(page.entries), cursor: page.cursor, hasMore: page.has_more };
  }

  private async fullListing(): Promise<ChangeSet> {
    try {
      const page = await this.rpc<{ entries: DropboxMetadata[]; cursor: string; has_more: boolean }>(
        "/files/list_folder",
        { path: dbxPath(this.root), recursive: true, include_deleted: false, limit: 2000 },
        true,
      );
      return { changes: this.toChanges(page.entries), cursor: page.cursor, hasMore: page.has_more, full: true };
    } catch (e) {
      if (!isSyncError(e, "not_found")) throw e;
      return { changes: [], cursor: "", hasMore: false, full: true }; // watched folder not created yet
    }
  }

  private toChanges(entries: DropboxMetadata[]): Change[] {
    const rootKey = pathKey(this.root, true);
    const out: Change[] = [];
    for (const m of entries) {
      const path = normalizePath(m.path_display ?? m.path_lower ?? `/${m.name}`);
      if (pathKey(path, true) === rootKey) continue;
      // Deleted entries carry no id; a deleted folder is reported once (not per file).
      if (m[".tag"] === "deleted") out.push({ type: "delete", id: "", path });
      else {
        const e = dropboxEntry(m);
        if (e) out.push({ type: "upsert", entry: e });
      }
    }
    return out;
  }

  async quota(): Promise<{ usedBytes: number; totalBytes: number | null }> {
    const r = await this.rpc<{ used: number; allocation: { ".tag": string; allocated?: number } }>("/users/get_space_usage", undefined, true);
    return { usedBytes: r.used, totalBytes: r.allocation?.allocated ?? null };
  }
}
