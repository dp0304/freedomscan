/**
 * OneDrive provider (Microsoft Graph, app folder "approot" by default; §8.9.4). Path-addressed
 * requests, stable item ids, delta feed mapped onto a folder tree; falls back to polling where
 * delta is not available on the folder (some OneDrive for Business tenants).
 */
import { SyncError, codeForStatus, isSyncError, parseRetryAfter } from "../errors.ts";
import { HttpClient, type HttpOptions, jsonBody, toIso } from "../http.ts";
import type { Change, ChangeSet, ProviderCapabilities, RemoteEntry, StorageProvider, WriteOptions } from "../types.ts";
import { isPathRef } from "../types.ts";
import { basename, dirname, encodePath, joinPath, normalizePath } from "../util/paths.ts";
import { BearerToken } from "./auth.ts";
import { PollFeed, RemoteTree, type TreeNode, applyTreeDelta, walkTree } from "./feeds.ts";

const GRAPH = "https://graph.microsoft.com/v1.0";
const SIMPLE_UPLOAD_MAX = 4 * 1024 * 1024;
/** Upload-session chunks must be multiples of 320 KiB. */
const CHUNK = 320 * 1024 * 32; // 10 MiB

export interface DriveItem {
  id: string;
  name?: string;
  size?: number;
  lastModifiedDateTime?: string;
  eTag?: string;
  cTag?: string;
  file?: { hashes?: { sha1Hash?: string; quickXorHash?: string } };
  folder?: { childCount?: number };
  parentReference?: { id?: string; path?: string };
  deleted?: { state?: string };
  root?: object;
}

export interface OneDriveOptions extends HttpOptions {
  accessToken: string;
  onAuthExpired?: () => Promise<string | null>;
  /** Folder whose subtree `changes()` reports (provider path). Default "/". */
  root?: string;
  /** Drive URL, default "https://graph.microsoft.com/v1.0/me/drive". */
  driveUrl?: string;
  /** "approot" (Files.ReadWrite.AppFolder, default) or "root" (whole drive). */
  folder?: "approot" | "root";
}

export function graphError(res: Response, text: string): SyncError {
  let code = "";
  let message = "";
  try {
    const j = JSON.parse(text) as { error?: { code?: string; message?: string } };
    code = j.error?.code ?? "";
    message = j.error?.message ?? "";
  } catch {
    message = text.slice(0, 200);
  }
  let mapped = codeForStatus(res.status);
  if (/quotaLimitReached|insufficientStorage/i.test(code) || res.status === 507) mapped = "quota_exceeded";
  else if (/nameAlreadyExists/i.test(code)) mapped = "conflict";
  else if (/resyncRequired/i.test(code) || res.status === 410) mapped = "not_found";
  else if (/activityLimitReached|throttledRequest/i.test(code)) mapped = "rate_limited";
  else if (res.status === 503 && res.headers.get("retry-after")) mapped = "rate_limited";
  return new SyncError(mapped, `onedrive: HTTP ${res.status} ${code} ${message}`.trim(), {
    status: res.status,
    providerCode: code,
    retryAfterMs: parseRetryAfter(res.headers.get("retry-after")),
  });
}

function entryOf(item: DriveItem): Omit<RemoteEntry, "path"> {
  const sha1 = item.file?.hashes?.sha1Hash;
  const tag = item.cTag ?? item.eTag; // cTag changes only when the content changes
  return {
    id: item.id,
    name: item.name ?? "",
    kind: item.folder || item.root ? "folder" : "file",
    size: item.folder ? 0 : (item.size ?? 0),
    modifiedAt: toIso(item.lastModifiedDateTime),
    ...(tag ? { etag: tag } : {}),
    ...(sha1 ? { contentHash: `sha1:${sha1.toLowerCase()}` } : {}),
    ...(item.parentReference?.id ? { parentId: item.parentReference.id } : {}),
  };
}

export class OneDriveProvider implements StorageProvider {
  readonly kind = "onedrive" as const;
  readonly capabilities: ProviderCapabilities = {
    changeFeed: "cursor",
    stableIds: true,
    serverSideTrash: true,
    trashRetentionDays: 30,
    caseInsensitive: true,
    atomicWrites: true,
    maxFileBytes: 250 * 1024 ** 3,
  };
  private readonly http: HttpClient;
  private readonly token: BearerToken;
  private readonly drive: string;
  private readonly base: string;
  private readonly root: string;
  private tree: RemoteTree | null = null;
  private poll: PollFeed | null = null;

  constructor(opts: OneDriveOptions) {
    if (!opts.accessToken) throw new SyncError("invalid", "onedrive: accessToken is required");
    this.token = new BearerToken(opts.accessToken, opts.onAuthExpired);
    this.http = new HttpClient({ ...opts, label: "onedrive", mapError: graphError, authorize: this.token.authorize });
    this.drive = (opts.driveUrl ?? `${GRAPH}/me/drive`).replace(/\/+$/, "");
    this.base = (opts.folder ?? "approot") === "approot" ? `${this.drive}/special/approot` : `${this.drive}/root`;
    this.root = normalizePath(opts.root ?? "/");
  }

  private api<T>(url: string, init: Parameters<HttpClient["json"]>[1] = {}): Promise<T> {
    return this.token.run(() => this.http.json<T>(url, init));
  }

  /** Item URL by provider path ("/" = app folder) or by id. */
  itemUrl(idOrPath: string): string {
    if (!isPathRef(idOrPath)) return `${this.drive}/items/${encodeURIComponent(idOrPath)}`;
    const p = normalizePath(idOrPath);
    return p === "/" ? this.base : `${this.base}:${encodePath(p)}:`;
  }

  private async childrenOf(ref: string): Promise<DriveItem[]> {
    const out: DriveItem[] = [];
    let url: string | undefined = `${this.itemUrl(ref)}/children?$top=1000`;
    while (url) {
      const r: { value: DriveItem[]; "@odata.nextLink"?: string } = await this.api(url, { idempotent: true });
      out.push(...r.value);
      url = r["@odata.nextLink"];
    }
    return out;
  }

  async list(path: string): Promise<RemoteEntry[]> {
    const base = normalizePath(path);
    return (await this.childrenOf(base)).map((i) => ({ ...entryOf(i), path: joinPath(base, i.name ?? "") }));
  }

  async stat(path: string): Promise<RemoteEntry | null> {
    const p = normalizePath(path);
    try {
      const item = await this.api<DriveItem>(this.itemUrl(p));
      return { ...entryOf(item), path: p, name: p === "/" ? "" : (item.name ?? basename(p)) };
    } catch (e) {
      if (isSyncError(e, "not_found")) return null;
      throw e;
    }
  }

  async read(idOrPath: string): Promise<Uint8Array> {
    // Graph answers 302 to a pre-authenticated download URL; fetch follows it.
    return this.token.run(() => this.http.bytes(`${this.itemUrl(idOrPath)}/content`));
  }

  async write(path: string, bytes: Uint8Array, opts: WriteOptions = {}): Promise<RemoteEntry> {
    const p = normalizePath(path);
    const behavior = opts.ifNoneMatch === "*" ? "fail" : "replace";
    const headers: Record<string, string> = {};
    if (opts.ifMatch !== undefined) headers["if-match"] = opts.ifMatch;
    let item: DriveItem;
    try {
      if (bytes.length <= SIMPLE_UPLOAD_MAX) {
        item = await this.api<DriveItem>(`${this.itemUrl(p)}/content?@microsoft.graph.conflictBehavior=${behavior}`, {
          method: "PUT",
          headers: { ...headers, "content-type": opts.contentType ?? "application/octet-stream" },
          body: bytes,
        });
      } else {
        const session = await this.api<{ uploadUrl: string }>(`${this.itemUrl(p)}/createUploadSession`, {
          method: "POST",
          ...jsonBody({ item: { "@microsoft.graph.conflictBehavior": behavior } }),
          headers: { ...headers, "content-type": "application/json" },
        });
        item = await this.uploadChunks(session.uploadUrl, bytes);
      }
    } catch (e) {
      // Conditional update of a file that is gone → conflict (the engine re-inspects).
      if (opts.ifMatch !== undefined && isSyncError(e, "not_found")) throw new SyncError("conflict", `onedrive: ${p} changed remotely`);
      throw e;
    }
    return { ...entryOf(item), path: p };
  }

  private async uploadChunks(uploadUrl: string, bytes: Uint8Array): Promise<DriveItem> {
    let last: DriveItem | undefined;
    for (let start = 0; start < bytes.length; start += CHUNK) {
      const end = Math.min(start + CHUNK, bytes.length);
      // The upload URL is pre-authenticated: sending Authorization would be rejected.
      last = await this.http.json<DriveItem>(uploadUrl, {
        method: "PUT",
        noAuth: true,
        headers: { "content-range": `bytes ${start}-${end - 1}/${bytes.length}` },
        body: bytes.subarray(start, end),
      });
    }
    if (!last?.id) throw new SyncError("server", "onedrive: upload session ended without an item");
    return last;
  }

  async mkdir(path: string): Promise<RemoteEntry> {
    const p = normalizePath(path);
    const existing = await this.stat(p);
    if (existing) {
      if (existing.kind !== "folder") throw new SyncError("conflict", `onedrive: ${p} is a file`);
      return existing;
    }
    const parent = await this.mkdir(dirname(p));
    try {
      const item = await this.api<DriveItem>(`${this.itemUrl(parent.id || "/")}/children`, {
        method: "POST",
        ...jsonBody({ name: basename(p), folder: {}, "@microsoft.graph.conflictBehavior": "fail" }),
      });
      return { ...entryOf(item), path: p };
    } catch (e) {
      const again = isSyncError(e, "conflict") ? await this.stat(p) : null;
      if (again?.kind === "folder") return again;
      throw e;
    }
  }

  async move(idOrPath: string, toPath: string): Promise<RemoteEntry> {
    const to = normalizePath(toPath);
    const parent = await this.mkdir(dirname(to));
    // PATCH fails with 409 nameAlreadyExists when the target exists (never overwrites).
    const item = await this.api<DriveItem>(this.itemUrl(idOrPath), {
      method: "PATCH",
      ...jsonBody({ parentReference: { id: parent.id }, name: basename(to) }),
    });
    return { ...entryOf(item), path: to };
  }

  async remove(idOrPath: string): Promise<void> {
    await this.token.run(() => this.http.request(this.itemUrl(idOrPath), { method: "DELETE" })); // → recycle bin
  }

  // ---- change feed ---------------------------------------------------------
  private remap(c: Change): Change {
    if (c.type === "upsert") return { type: "upsert", entry: { ...c.entry, path: joinPath(this.root, c.entry.path) } };
    return { ...c, ...(c.path !== undefined ? { path: joinPath(this.root, c.path) } : {}) };
  }

  private node(item: DriveItem): TreeNode {
    return { id: item.id, parentId: item.parentReference?.id ?? null, name: item.name ?? "", kind: item.folder ? "folder" : "file", entry: entryOf(item) };
  }

  /** Follows nextLink pages until a deltaLink; returns all items. */
  private async deltaPages(url: string): Promise<{ items: DriveItem[]; deltaLink: string }> {
    const items: DriveItem[] = [];
    let next: string | undefined = url;
    for (;;) {
      const r: { value: DriveItem[]; "@odata.nextLink"?: string; "@odata.deltaLink"?: string } = await this.api(next, { idempotent: true });
      items.push(...r.value);
      if (r["@odata.deltaLink"]) return { items, deltaLink: r["@odata.deltaLink"] };
      next = r["@odata.nextLink"];
      if (!next) throw new SyncError("server", "onedrive: delta response without next/delta link");
    }
  }

  private async fullListing(): Promise<ChangeSet> {
    const rootItem = await this.stat(this.root);
    if (!rootItem) {
      this.tree = null;
      return { changes: [], cursor: "", hasMore: false, full: true };
    }
    let pages: { items: DriveItem[]; deltaLink: string };
    try {
      pages = await this.deltaPages(`${this.itemUrl(rootItem.id)}/delta`);
    } catch (e) {
      if (!(e instanceof SyncError) || !(e.status === 400 || e.status === 403 || e.status === 501)) throw e;
      // Delta not supported on this folder (OneDrive for Business) → poll instead.
      this.poll = new PollFeed(() => walkTree((p) => this.list(p), this.root), { caseInsensitive: true });
      return this.poll.changes(null);
    }
    const tree = new RemoteTree(rootItem.id);
    const sorted = pages.items.filter((i) => !i.deleted && i.id !== rootItem.id);
    for (const i of sorted) tree.set(this.node(i));
    this.tree = tree;
    const changes = tree.entriesUnder("/").map((entry): Change => ({ type: "upsert", entry }));
    return { changes: changes.map((c) => this.remap(c)), cursor: pages.deltaLink, hasMore: false, full: true };
  }

  async changes(cursor: string | null): Promise<ChangeSet> {
    if (this.poll) return this.poll.changes(cursor);
    if (!cursor || !this.tree || !cursor.startsWith("https://")) return this.fullListing();
    const tree = this.tree;
    let pages: { items: DriveItem[]; deltaLink: string };
    try {
      pages = await this.deltaPages(cursor);
    } catch (e) {
      if (isSyncError(e, "not_found")) return this.fullListing(); // 410 resyncRequired
      throw e;
    }
    const rank = (i: DriveItem) => (i.deleted ? 2 : i.folder ? 0 : 1);
    const out: Change[] = [];
    for (const item of [...pages.items].sort((a, b) => rank(a) - rank(b))) {
      if (item.id === tree.rootId) {
        if (item.deleted) {
          this.tree = null;
          return this.fullListing();
        }
        continue;
      }
      const known = tree.get(item.id) !== undefined;
      const node = item.deleted ? undefined : this.node(item);
      out.push(...applyTreeDelta(tree, { id: item.id, removed: !!item.deleted, ...(node ? { node } : {}) }, "/"));
      if (node?.kind === "folder" && !known && tree.pathOf(node.id)) {
        // Moved in from outside the watched folder: list its contents.
        const base = tree.pathOf(node.id)!;
        for (const e of await walkTree((p) => this.list(joinPath(this.root, p)).then((l) => l.map((x) => ({ ...x, path: joinPath(p, x.name) }))), base)) {
          tree.set({ id: e.id, parentId: e.parentId ?? null, name: e.name, kind: e.kind, entry: { ...e } });
          out.push({ type: "upsert", entry: e });
        }
      }
    }
    return { changes: out.map((c) => this.remap(c)), cursor: pages.deltaLink, hasMore: false };
  }

  async quota(): Promise<{ usedBytes: number; totalBytes: number | null }> {
    const r = await this.api<{ quota?: { used?: number; total?: number } }>(`${this.drive}?$select=quota`);
    return { usedBytes: r.quota?.used ?? 0, totalBytes: r.quota?.total ?? null };
  }
}
