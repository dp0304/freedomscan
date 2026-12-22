/**
 * Google Drive provider (Drive API v3, `drive.file` scope; §8.9.4). Stable ids, md5 checksums,
 * cursor feed via changes.getStartPageToken + changes.list mapped onto an in-memory folder tree.
 */
import { SyncError, codeForStatus, isSyncError, parseRetryAfter } from "../errors.ts";
import { HttpClient, type HttpOptions, jsonBody, query, toIso } from "../http.ts";
import type { Change, ChangeSet, ProviderCapabilities, RemoteEntry, StorageProvider, WriteOptions } from "../types.ts";
import { isPathRef } from "../types.ts";
import { buildMultipart } from "../util/multipart.ts";
import { basename, dirname, joinPath, mimeTypeFor, normalizePath, splitPath } from "../util/paths.ts";
import { BearerToken } from "./auth.ts";
import { RemoteTree, type TreeNode, applyTreeDelta } from "./feeds.ts";

const DRIVE = "https://www.googleapis.com/drive/v3";
const UPLOAD = "https://www.googleapis.com/upload/drive/v3";
const FOLDER = "application/vnd.google-apps.folder";
const FIELDS = "id,name,mimeType,size,modifiedTime,md5Checksum,parents,trashed";
const MULTIPART_MAX = 5 * 1024 * 1024;

export interface DriveFile {
  id: string;
  name: string;
  mimeType: string;
  size?: string;
  modifiedTime?: string;
  md5Checksum?: string;
  parents?: string[];
  trashed?: boolean;
}

export interface GoogleDriveOptions extends HttpOptions {
  accessToken: string;
  onAuthExpired?: () => Promise<string | null>;
  /** Folder whose subtree `changes()` reports (provider path), e.g. "/Freedomscan". Default "/". */
  root?: string;
  /** Folder id that provider path "/" maps to. Default: My Drive root. */
  rootFolderId?: string;
}

export function googleError(res: Response, text: string): SyncError {
  let reason = "";
  let message = "";
  try {
    const j = JSON.parse(text) as { error?: { message?: string; status?: string; errors?: { reason?: string }[] } };
    reason = j.error?.errors?.[0]?.reason ?? j.error?.status ?? "";
    message = j.error?.message ?? "";
  } catch {
    message = text.slice(0, 200);
  }
  let code = codeForStatus(res.status);
  if (res.status === 403 || res.status === 429) {
    if (/storageQuotaExceeded|quotaExceeded/.test(reason)) code = "quota_exceeded";
    else if (/rateLimitExceeded|userRateLimitExceeded|dailyLimitExceeded|sharingRateLimitExceeded/.test(reason) || res.status === 429)
      code = "rate_limited";
    else code = "forbidden";
  }
  return new SyncError(code, `google_drive: HTTP ${res.status} ${reason} ${message}`.trim(), {
    status: res.status,
    providerCode: reason,
    retryAfterMs: parseRetryAfter(res.headers.get("retry-after")),
  });
}

/** Native Google Docs/Sheets cannot be downloaded as files; they are not library documents. */
const usable = (f: DriveFile) => !f.trashed && (f.mimeType === FOLDER || !f.mimeType.startsWith("application/vnd.google-apps."));
const esc = (s: string) => s.replace(/\\/g, "\\\\").replace(/'/g, "\\'");

function entryOf(f: DriveFile): Omit<RemoteEntry, "path"> {
  const folder = f.mimeType === FOLDER;
  return {
    id: f.id,
    name: f.name,
    kind: folder ? "folder" : "file",
    size: folder ? 0 : Number(f.size ?? 0),
    modifiedAt: toIso(f.modifiedTime),
    ...(f.md5Checksum ? { etag: f.md5Checksum, contentHash: `md5:${f.md5Checksum}` } : {}),
    ...(f.parents?.[0] ? { parentId: f.parents[0] } : {}),
  };
}

export class GoogleDriveProvider implements StorageProvider {
  readonly kind = "google_drive" as const;
  readonly capabilities: ProviderCapabilities = {
    changeFeed: "cursor",
    stableIds: true,
    serverSideTrash: true,
    trashRetentionDays: 30,
    limitedScope: true,
    atomicWrites: true,
    contentHashAlgorithm: "md5",
    maxFileBytes: 5 * 1024 ** 4,
  };
  private readonly http: HttpClient;
  private readonly token: BearerToken;
  private readonly root: string;
  private rootIdP: Promise<string> | null = null;
  private tree: RemoteTree | null = null;

  constructor(private readonly opts: GoogleDriveOptions) {
    if (!opts.accessToken) throw new SyncError("invalid", "google_drive: accessToken is required");
    this.token = new BearerToken(opts.accessToken, opts.onAuthExpired);
    this.http = new HttpClient({ ...opts, label: "google_drive", mapError: googleError, authorize: this.token.authorize });
    this.root = normalizePath(opts.root ?? "/");
  }

  private api<T>(url: string, init: Parameters<HttpClient["json"]>[1] = {}): Promise<T> {
    return this.token.run(() => this.http.json<T>(url, init));
  }

  private driveRootId(): Promise<string> {
    if (this.opts.rootFolderId && this.opts.rootFolderId !== "root") return Promise.resolve(this.opts.rootFolderId);
    this.rootIdP ??= this.api<{ id: string }>(`${DRIVE}/files/root?fields=id`).then(
      (r) => r.id,
      (e: unknown) => {
        this.rootIdP = null;
        throw e;
      },
    );
    return this.rootIdP;
  }

  private async getFile(id: string): Promise<DriveFile | null> {
    try {
      return await this.api<DriveFile>(`${DRIVE}/files/${encodeURIComponent(id)}?fields=${FIELDS}`);
    } catch (e) {
      if (isSyncError(e, "not_found")) return null;
      throw e;
    }
  }

  private async children(parentId: string, name?: string): Promise<DriveFile[]> {
    const out: DriveFile[] = [];
    let pageToken: string | undefined;
    do {
      const q = `'${esc(parentId)}' in parents and trashed = false${name !== undefined ? ` and name = '${esc(name)}'` : ""}`;
      const r = await this.api<{ files: DriveFile[]; nextPageToken?: string }>(
        `${DRIVE}/files${query({ q, fields: `nextPageToken,files(${FIELDS})`, pageSize: 1000, spaces: "drive", pageToken })}`,
      );
      out.push(...r.files.filter(usable));
      pageToken = r.nextPageToken;
    } while (pageToken);
    return out;
  }

  private async findChild(parentId: string, name: string, kind?: "file" | "folder"): Promise<DriveFile | null> {
    const found = await this.children(parentId, name);
    return found.find((f) => kind === undefined || (f.mimeType === FOLDER) === (kind === "folder")) ?? found[0] ?? null;
  }

  private async resolve(path: string): Promise<DriveFile | null> {
    const segs = splitPath(path);
    let cur: DriveFile = { id: await this.driveRootId(), name: "", mimeType: FOLDER };
    for (let i = 0; i < segs.length; i++) {
      const next = await this.findChild(cur.id, segs[i]!, i < segs.length - 1 ? "folder" : undefined);
      if (!next) return null;
      cur = next;
    }
    return cur;
  }

  private async ensureFolder(path: string): Promise<DriveFile> {
    let cur: DriveFile = { id: await this.driveRootId(), name: "", mimeType: FOLDER };
    for (const seg of splitPath(path)) {
      let next = await this.findChild(cur.id, seg, "folder");
      if (next && next.mimeType !== FOLDER) throw new SyncError("conflict", `google_drive: ${seg} is a file`);
      next ??= await this.api<DriveFile>(`${DRIVE}/files?fields=${FIELDS}`, {
        method: "POST",
        ...jsonBody({ name: seg, mimeType: FOLDER, parents: [cur.id] }),
      });
      cur = next;
    }
    return cur;
  }

  async list(path: string): Promise<RemoteEntry[]> {
    const folder = await this.resolve(path);
    if (!folder || folder.mimeType !== FOLDER) throw new SyncError("not_found", `google_drive: ${path} not found`);
    const base = normalizePath(path);
    return (await this.children(folder.id)).map((f) => ({ ...entryOf(f), path: joinPath(base, f.name) }));
  }

  async stat(path: string): Promise<RemoteEntry | null> {
    const p = normalizePath(path);
    const f = await this.resolve(p);
    if (!f) return null;
    return { ...entryOf(f), path: p, name: p === "/" ? "" : f.name };
  }

  async read(idOrPath: string): Promise<Uint8Array> {
    const id = isPathRef(idOrPath) ? (await this.resolve(idOrPath))?.id : idOrPath;
    if (!id) throw new SyncError("not_found", `google_drive: ${idOrPath} not found`);
    return this.token.run(() => this.http.bytes(`${DRIVE}/files/${encodeURIComponent(id)}?alt=media`));
  }

  async write(path: string, bytes: Uint8Array, opts: WriteOptions = {}): Promise<RemoteEntry> {
    const p = normalizePath(path);
    const name = basename(p);
    const parent = await this.ensureFolder(dirname(p));
    let existing = opts.id ? await this.getFile(opts.id) : await this.findChild(parent.id, name, "file");
    if (existing?.trashed) existing = null;
    if (existing?.mimeType === FOLDER) throw new SyncError("conflict", `google_drive: ${p} is a folder`);
    if (opts.ifNoneMatch === "*" && existing) throw new SyncError("conflict", `google_drive: ${p} already exists`);
    // Drive v3 has no If-Match on uploads: compare the current checksum first (small race window).
    if (opts.ifMatch !== undefined && existing?.md5Checksum !== opts.ifMatch) {
      throw new SyncError("conflict", `google_drive: ${p} changed remotely`);
    }
    const contentType = opts.contentType ?? mimeTypeFor(name);
    let f: DriveFile;
    if (bytes.length <= MULTIPART_MAX) {
      if (existing) {
        f = await this.api<DriveFile>(`${UPLOAD}/files/${encodeURIComponent(existing.id)}?uploadType=media&fields=${FIELDS}`, {
          method: "PATCH",
          headers: { "content-type": contentType },
          body: bytes,
        });
      } else {
        const mp = buildMultipart(
          [
            { contentType: "application/json; charset=UTF-8", body: JSON.stringify({ name, parents: [parent.id], mimeType: contentType }) },
            { contentType, body: bytes },
          ],
          "related",
        );
        f = await this.api<DriveFile>(`${UPLOAD}/files?uploadType=multipart&fields=${FIELDS}`, {
          method: "POST",
          headers: { "content-type": mp.contentType },
          body: mp.body,
        });
      }
    } else {
      const url = existing
        ? `${UPLOAD}/files/${encodeURIComponent(existing.id)}?uploadType=resumable&fields=${FIELDS}`
        : `${UPLOAD}/files?uploadType=resumable&fields=${FIELDS}`;
      const meta = existing ? {} : { name, parents: [parent.id], mimeType: contentType };
      const res = await this.token.run(() =>
        this.http.request(url, {
          method: existing ? "PATCH" : "POST",
          headers: {
            "content-type": "application/json; charset=UTF-8",
            "x-upload-content-type": contentType,
            "x-upload-content-length": String(bytes.length),
          },
          body: JSON.stringify(meta),
        }),
      );
      const session = res.headers.get("location");
      if (!session) throw new SyncError("server", "google_drive: no resumable session URL");
      f = await this.api<DriveFile>(session, { method: "PUT", headers: { "content-type": contentType }, body: bytes });
    }
    return { ...entryOf(f), path: p };
  }

  async mkdir(path: string): Promise<RemoteEntry> {
    const p = normalizePath(path);
    const f = await this.ensureFolder(p);
    return { ...entryOf(f), path: p, name: p === "/" ? "" : f.name };
  }

  private async relocate(idOrPath: string, toPath: string, copy: boolean): Promise<RemoteEntry> {
    const file = isPathRef(idOrPath) ? await this.resolve(idOrPath) : await this.getFile(idOrPath);
    if (!file) throw new SyncError("not_found", `google_drive: ${idOrPath} not found`);
    const to = normalizePath(toPath);
    const name = basename(to);
    const parent = await this.ensureFolder(dirname(to));
    const clash = await this.findChild(parent.id, name);
    if (clash && clash.id !== file.id) throw new SyncError("conflict", `google_drive: ${to} already exists`);
    let f: DriveFile;
    if (copy) {
      f = await this.api<DriveFile>(`${DRIVE}/files/${encodeURIComponent(file.id)}/copy?fields=${FIELDS}`, {
        method: "POST",
        ...jsonBody({ name, parents: [parent.id] }),
      });
    } else {
      const old = file.parents ?? [];
      const q = old.includes(parent.id) ? { fields: FIELDS } : { fields: FIELDS, addParents: parent.id, removeParents: old.join(",") || undefined };
      f = await this.api<DriveFile>(`${DRIVE}/files/${encodeURIComponent(file.id)}${query(q)}`, { method: "PATCH", ...jsonBody({ name }) });
    }
    return { ...entryOf(f), path: to };
  }

  move(idOrPath: string, toPath: string): Promise<RemoteEntry> {
    return this.relocate(idOrPath, toPath, false);
  }

  copy(idOrPath: string, toPath: string): Promise<RemoteEntry> {
    return this.relocate(idOrPath, toPath, true);
  }

  async remove(idOrPath: string): Promise<void> {
    const id = isPathRef(idOrPath) ? (await this.resolve(idOrPath))?.id : idOrPath;
    if (!id) throw new SyncError("not_found", `google_drive: ${idOrPath} not found`);
    await this.api(`${DRIVE}/files/${encodeURIComponent(id)}?fields=id`, { method: "PATCH", ...jsonBody({ trashed: true }) });
  }

  // ---- change feed -----------------------------------------------------------
  private remap(c: Change): Change {
    if (c.type === "upsert") return { type: "upsert", entry: { ...c.entry, path: joinPath(this.root, c.entry.path) } };
    return { ...c, ...(c.path !== undefined ? { path: joinPath(this.root, c.path) } : {}) };
  }

  /** Adds everything below `folderId` to the tree; returns upserts (tree-relative paths). */
  private async expand(tree: RemoteTree, folderId: string): Promise<Change[]> {
    const out: Change[] = [];
    const queue = [folderId];
    while (queue.length) {
      const id = queue.shift()!;
      for (const f of await this.children(id)) {
        const node: TreeNode = { id: f.id, parentId: id, name: f.name, kind: f.mimeType === FOLDER ? "folder" : "file", entry: entryOf(f) };
        tree.set(node);
        const path = tree.pathOf(f.id);
        if (path) out.push({ type: "upsert", entry: { ...node.entry, path } });
        if (node.kind === "folder") queue.push(f.id);
      }
    }
    return out;
  }

  private async fullListing(): Promise<ChangeSet> {
    // Take the start token BEFORE listing so nothing that changes meanwhile is missed.
    const { startPageToken } = await this.api<{ startPageToken: string }>(`${DRIVE}/changes/startPageToken`);
    const rootFolder = await this.resolve(this.root);
    if (!rootFolder) {
      this.tree = null;
      return { changes: [], cursor: startPageToken, hasMore: false, full: true };
    }
    const tree = new RemoteTree(rootFolder.id);
    const changes = (await this.expand(tree, rootFolder.id)).map((c) => this.remap(c));
    this.tree = tree;
    return { changes, cursor: startPageToken, hasMore: false, full: true };
  }

  async changes(cursor: string | null): Promise<ChangeSet> {
    // Without the folder tree (first run, app restart) ids cannot be placed → complete listing.
    if (!cursor || !this.tree) return this.fullListing();
    const tree = this.tree;
    let r: { changes: { fileId: string; removed?: boolean; file?: DriveFile }[]; nextPageToken?: string; newStartPageToken?: string };
    try {
      r = await this.api(
        `${DRIVE}/changes${query({
          pageToken: cursor,
          fields: `nextPageToken,newStartPageToken,changes(fileId,removed,file(${FIELDS}))`,
          includeRemoved: true,
          spaces: "drive",
          pageSize: 1000,
        })}`,
      );
    } catch (e) {
      if (isSyncError(e, "not_found") || isSyncError(e, "invalid")) return this.fullListing(); // expired token
      throw e;
    }
    const rank = (c: (typeof r.changes)[number]) => (c.removed || !c.file || !usable(c.file) ? 2 : c.file.mimeType === FOLDER ? 0 : 1);
    const items = [...r.changes].sort((a, b) => rank(a) - rank(b));
    const out: Change[] = [];
    for (const ch of items) {
      const f = ch.file;
      const removed = !!ch.removed || !f || !usable(f);
      if (ch.fileId === tree.rootId) {
        if (removed) {
          out.push(...tree.entriesUnder("/").filter((e) => e.kind === "file").map((e): Change => ({ type: "delete", id: e.id, path: e.path })));
          this.tree = null;
          return { changes: out.map((c) => this.remap(c)), cursor: r.newStartPageToken ?? r.nextPageToken ?? cursor, hasMore: false };
        }
        continue;
      }
      const known = tree.get(ch.fileId) !== undefined;
      const node: TreeNode | undefined =
        removed || !f
          ? undefined
          : { id: f.id, parentId: f.parents?.[0] ?? null, name: f.name, kind: f.mimeType === FOLDER ? "folder" : "file", entry: entryOf(f) };
      out.push(...applyTreeDelta(tree, { id: ch.fileId, removed, ...(node ? { node } : {}) }, "/"));
      // A folder that just appeared in scope (moved in from elsewhere): its contents are new too.
      if (node?.kind === "folder" && !known && tree.pathOf(node.id)) out.push(...(await this.expand(tree, node.id)));
    }
    const next = r.newStartPageToken ?? r.nextPageToken;
    if (!next) throw new SyncError("server", "google_drive: change feed returned no token");
    return { changes: out.map((c) => this.remap(c)), cursor: next, hasMore: !r.newStartPageToken };
  }

  async quota(): Promise<{ usedBytes: number; totalBytes: number | null }> {
    const r = await this.api<{ storageQuota: { limit?: string; usage?: string } }>(`${DRIVE}/about?fields=storageQuota`);
    return { usedBytes: Number(r.storageQuota.usage ?? 0), totalBytes: r.storageQuota.limit ? Number(r.storageQuota.limit) : null };
  }
}
