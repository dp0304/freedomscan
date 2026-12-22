/**
 * Freedomscan Cloud / self-hosted server provider (REST contract in @freedomscan/schema api.ts;
 * §8.9.1, §8.9.3). Documents are PDFs addressed as "/<folder path>/<title>.pdf"; ids are document
 * ids; etag = version number; the server keeps versions itself (`serverSideVersions`) and has its
 * own 30-day trash. Change feed: `GET /v1/sync/changes`.
 */
import type { DocumentSummary, Folder, StorageKind, SyncChange, Usage } from "@freedomscan/schema";
import { SyncError, codeForStatus, isSyncError, parseRetryAfter, type SyncErrorCode } from "../errors.ts";
import { HttpClient, type HttpOptions, jsonBody, query, toIso } from "../http.ts";
import type { ChangeSet, ProviderCapabilities, RemoteEntry, StorageProvider, WriteOptions } from "../types.ts";
import { isPathRef } from "../types.ts";
import { buildMultipart } from "../util/multipart.ts";
import { basename, dirname, extname, joinPath, limitFileName, normalizePath, pathKey, sanitizeFileName, splitPath, stripExt } from "../util/paths.ts";
import { BearerToken } from "./auth.ts";

export interface FreedomscanCloudOptions extends HttpOptions {
  /** API origin, e.g. "https://api.freedomscan.app" or a self-hosted server URL. */
  baseUrl: string;
  accessToken: string;
  onAuthExpired?: () => Promise<string | null>;
  kind?: StorageKind;
}

const FOLDER_PREFIX = "folder:";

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
  try {
    const j = JSON.parse(text) as { error?: { code?: string; message?: string } };
    code = j.error?.code ?? "";
    message = j.error?.message ?? "";
  } catch {
    message = text.slice(0, 200);
  }
  return new SyncError(API_CODES[code] ?? codeForStatus(res.status), `freedomscan: HTTP ${res.status} ${code} ${message}`.trim(), {
    status: res.status,
    providerCode: code,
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
  };
  private readonly http: HttpClient;
  private readonly token: BearerToken;
  private readonly base: string;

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

  private docEntry(d: Pick<DocumentSummary, "id" | "folderPath" | "title" | "versionNumber" | "sizeBytes" | "capturedAt">, path?: string): RemoteEntry {
    const p = path ?? cloudDocPath(d.folderPath, d.title);
    return {
      id: d.id,
      path: p,
      name: basename(p),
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

  private folders(): Promise<Folder[]> {
    return this.api<Folder[]>("/v1/folders", { idempotent: true });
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
    const folder = p === "/" ? null : all.find((f) => normalizePath(`/${f.path}`) === p);
    if (p !== "/" && !folder) throw new SyncError("not_found", `freedomscan: folder ${p} not found`);
    const out = all.filter((f) => f.parentId === (folder?.id ?? null)).map((f) => this.folderEntry(f));
    for (const d of await this.documents(folder?.id)) {
      if (d.trashedAt) continue;
      const e = this.docEntry(d);
      if (dirname(e.path) === p) out.push(e);
    }
    return out;
  }

  async stat(path: string): Promise<RemoteEntry | null> {
    const p = normalizePath(path);
    if (p === "/") return { id: `${FOLDER_PREFIX}root`, path: "/", name: "", kind: "folder", size: 0, modifiedAt: new Date(0).toISOString() };
    try {
      return (await this.list(dirname(p))).find((e) => pathKey(e.path) === pathKey(p)) ?? null;
    } catch (e) {
      if (isSyncError(e, "not_found")) return null;
      throw e;
    }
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
    const sameOrigin = abs.origin === new URL(this.base).origin;
    return this.token.run(() => this.http.bytes(abs.href, { noAuth: !sameOrigin }));
  }

  private async ensureFolder(path: string): Promise<string | null> {
    const segs = splitPath(path);
    if (!segs.length) return null;
    const all = await this.folders();
    let parentId: string | null = null;
    for (const seg of segs) {
      let f = all.find((x) => x.parentId === parentId && x.name === seg);
      if (!f) {
        f = await this.api<Folder>("/v1/folders", { method: "POST", ...jsonBody({ name: seg, parentId }) });
        all.push(f);
      }
      parentId = f.id;
    }
    return parentId;
  }

  async write(path: string, bytes: Uint8Array, opts: WriteOptions = {}): Promise<RemoteEntry> {
    const p = normalizePath(path);
    if (extname(p).toLowerCase() !== ".pdf") throw new SyncError("unsupported", `freedomscan: only PDF documents are stored (${p})`);
    let existing: RemoteEntry | null = null;
    if (opts.id && !opts.id.startsWith(FOLDER_PREFIX)) {
      try {
        existing = this.docEntry(await this.api<DocumentSummary>(`/v1/documents/${encodeURIComponent(opts.id)}`, { idempotent: true }));
      } catch (e) {
        if (!isSyncError(e, "not_found")) throw e;
      }
    } else existing = await this.stat(p);
    if (opts.ifNoneMatch === "*" && existing) throw new SyncError("conflict", `freedomscan: ${p} already exists`);
    if (opts.ifMatch !== undefined && existing?.etag !== opts.ifMatch) throw new SyncError("conflict", `freedomscan: ${p} changed remotely`);
    const file = { name: "file", fileName: basename(p), contentType: "application/pdf", body: bytes };
    let doc: DocumentSummary;
    if (existing) {
      const mp = buildMultipart([file, { name: "reason", body: "sync" }]);
      doc = await this.api<DocumentSummary>(`/v1/documents/${encodeURIComponent(existing.id)}/versions`, {
        method: "POST",
        headers: { "content-type": mp.contentType, ...(opts.ifMatch !== undefined ? { "if-match": `"${opts.ifMatch}"` } : {}) },
        body: mp.body,
      });
    } else {
      const folderId = await this.ensureFolder(dirname(p));
      const meta = JSON.stringify({ title: stripExt(basename(p)), ...(folderId ? { folderId } : {}) });
      const mp = buildMultipart([file, { name: "meta", contentType: "application/json", body: meta }]);
      doc = await this.api<DocumentSummary>("/v1/documents", { method: "POST", headers: { "content-type": mp.contentType }, body: mp.body });
    }
    return { ...this.docEntry(doc, p), size: doc.sizeBytes ?? bytes.length };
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
    if (await this.stat(to)) throw new SyncError("conflict", `freedomscan: ${to} already exists`);
    const id = await this.docId(idOrPath);
    const parentId = await this.ensureFolder(dirname(to));
    if (id.startsWith(FOLDER_PREFIX)) {
      const f = await this.api<Folder>(`/v1/folders/${encodeURIComponent(id.slice(FOLDER_PREFIX.length))}`, {
        method: "PATCH",
        ...jsonBody({ name: basename(to), parentId }),
      });
      return this.folderEntry(f);
    }
    const doc = await this.api<DocumentSummary>(`/v1/documents/${encodeURIComponent(id)}`, {
      method: "PATCH",
      ...jsonBody({ title: stripExt(basename(to)), ...(parentId ? { folderId: parentId } : {}) }),
    });
    return this.docEntry(doc, to);
  }

  async remove(idOrPath: string): Promise<void> {
    const id = await this.docId(idOrPath);
    if (id.startsWith(FOLDER_PREFIX)) throw new SyncError("unsupported", "freedomscan: folders are deleted in the app");
    await this.api(`/v1/documents/${encodeURIComponent(id)}`, { method: "DELETE" }); // → 30-day trash
  }

  async changes(cursor: string | null): Promise<ChangeSet> {
    const r = await this.api<{ changes: SyncChange[]; cursor: string; hasMore: boolean }>(
      `/v1/sync/changes${query({ cursor: cursor ?? undefined, limit: 500 })}`,
      { idempotent: true },
    );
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
    };
  }

  async quota(): Promise<{ usedBytes: number; totalBytes: number | null }> {
    const u = await this.api<Usage>("/v1/usage", { idempotent: true });
    return { usedBytes: u.storageBytes, totalBytes: u.storageLimitBytes };
  }
}
