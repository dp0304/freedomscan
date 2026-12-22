/**
 * In-memory provider with complete semantics: stable ids (or path ids, like WebDAV/S3), etags,
 * conditional writes, a cursor change log with paging, trash with restore, copy, quota, and
 * failure simulation (offline, expired auth, injected errors). Used by the engine scenario tests
 * and handy for app tests and demos.
 */
import type { StorageKind } from "@freedomscan/schema";
import { SyncError } from "../errors.ts";
import type { Change, ChangeSet, ProviderCapabilities, RemoteEntry, StorageProvider, WriteOptions } from "../types.ts";
import { isPathRef } from "../types.ts";
import { toHex } from "../util/bytes.ts";
import { sha256Sync } from "../util/hash.ts";
import { basename, dirname, isSameOrUnder, joinPath, normalizePath, pathKey } from "../util/paths.ts";

export interface MemoryProviderOptions {
  kind?: StorageKind;
  /** false → ids are paths and a move is reported as delete + create (WebDAV/S3-like). Default true. */
  stableIds?: boolean;
  /** remove() → trash (restorable) instead of permanent delete. Default true. */
  serverSideTrash?: boolean;
  trashRetentionDays?: number;
  /** Reported capability only; the memory feed is always a cursor log. Default "cursor". */
  changeFeed?: "cursor" | "poll";
  /** Default true. false → the engine stages new uploads in .freedomscan/tmp. */
  atomicWrites?: boolean;
  limitedScope?: boolean;
  caseInsensitive?: boolean;
  /** Bytes available (live + trashed files count). null/undefined = unlimited. */
  quotaBytes?: number | null;
  maxFileBytes?: number;
  /** Changes per page (default 500). */
  pageSize?: number;
  now?: () => Date;
}

interface MemNode {
  id: string;
  path: string;
  kind: "file" | "folder";
  bytes?: Uint8Array;
  etag: string;
  contentHash?: string;
  modifiedAt: string;
  trashedAt?: string;
}

type FailureRule = { error: SyncError; op?: string; times: number };

export class MemoryProvider implements StorageProvider {
  readonly kind: StorageKind;
  readonly capabilities: ProviderCapabilities;

  /** Every call, in order — handy for asserting what the engine did. */
  readonly requests: { op: string; arg: string }[] = [];

  private readonly nodes = new Map<string, MemNode>();
  private readonly byPath = new Map<string, string>();
  private readonly trash = new Map<string, MemNode>();
  private readonly log: { seq: number; change: Change }[] = [];
  private seq = 0;
  private nextId = 1;
  private etagCounter = 0;
  private offline = false;
  private authExpired = false;
  private readonly failures: FailureRule[] = [];
  private readonly pageSize: number;
  private readonly now: () => Date;
  private readonly stable: boolean;
  private readonly ci: boolean;
  quotaBytes: number | null;

  constructor(opts: MemoryProviderOptions = {}) {
    this.kind = opts.kind ?? "device";
    this.stable = opts.stableIds ?? true;
    this.ci = opts.caseInsensitive ?? false;
    this.capabilities = {
      changeFeed: opts.changeFeed ?? "cursor",
      stableIds: this.stable,
      serverSideTrash: opts.serverSideTrash ?? true,
      atomicWrites: opts.atomicWrites ?? true,
      contentHashAlgorithm: "sha256",
      ...(opts.trashRetentionDays !== undefined ? { trashRetentionDays: opts.trashRetentionDays } : {}),
      ...(opts.limitedScope !== undefined ? { limitedScope: opts.limitedScope } : {}),
      ...(opts.caseInsensitive !== undefined ? { caseInsensitive: opts.caseInsensitive } : {}),
      ...(opts.maxFileBytes !== undefined ? { maxFileBytes: opts.maxFileBytes } : {}),
    };
    this.quotaBytes = opts.quotaBytes ?? null;
    this.pageSize = opts.pageSize ?? 500;
    this.now = opts.now ?? (() => new Date());
  }

  // ---------------------------------------------------------------------------
  // Simulation controls
  // ---------------------------------------------------------------------------
  setOffline(offline: boolean) {
    this.offline = offline;
  }
  setAuthExpired(expired: boolean) {
    this.authExpired = expired;
  }
  /** Throw `error` for the next `times` calls (optionally only for operation `op`, e.g. "write"). */
  failNext(error: SyncError, opts: { op?: string; times?: number } = {}) {
    this.failures.push({ error, times: opts.times ?? 1, ...(opts.op ? { op: opts.op } : {}) });
  }

  /** Live files and folders (excluding the root). */
  entries(): RemoteEntry[] {
    return [...this.nodes.values()].map((n) => this.toEntry(n)).sort((a, b) => a.path.localeCompare(b.path));
  }
  /** Paths of live files → UTF-8 text (assertion helper). */
  files(): Record<string, string> {
    const out: Record<string, string> = {};
    for (const n of this.nodes.values()) if (n.kind === "file") out[n.path] = new TextDecoder().decode(n.bytes);
    return out;
  }
  trashed(): RemoteEntry[] {
    return [...this.trash.values()].map((n) => this.toEntry(n));
  }
  /** Restore a trashed item to its original path (like "restore" in a drive's trash UI). */
  restore(id: string): RemoteEntry {
    const n = this.trash.get(id);
    if (!n) throw new SyncError("not_found", `not in trash: ${id}`);
    if (this.byPath.has(this.key(n.path))) throw new SyncError("conflict", `occupied: ${n.path}`);
    this.trash.delete(id);
    this.ensureFolder(dirname(n.path));
    delete n.trashedAt;
    this.insert(n);
    this.record({ type: "upsert", entry: this.toEntry(n) });
    return this.toEntry(n);
  }

  // ---------------------------------------------------------------------------
  // StorageProvider
  // ---------------------------------------------------------------------------
  async list(path: string): Promise<RemoteEntry[]> {
    this.check("list", path);
    const dir = normalizePath(path);
    if (dir !== "/") {
      const node = this.nodeAt(dir);
      if (!node || node.kind !== "folder") throw new SyncError("not_found", `no folder ${dir}`);
    }
    return [...this.nodes.values()]
      .filter((n) => this.key(dirname(n.path)) === this.key(dir))
      .map((n) => this.toEntry(n))
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  async stat(path: string): Promise<RemoteEntry | null> {
    this.check("stat", path);
    const p = normalizePath(path);
    if (p === "/") return { id: "root", path: "/", name: "", kind: "folder", size: 0, modifiedAt: new Date(0).toISOString() };
    const n = this.nodeAt(p);
    return n ? this.toEntry(n) : null;
  }

  async read(idOrPath: string): Promise<Uint8Array> {
    this.check("read", idOrPath);
    const n = this.resolve(idOrPath);
    if (!n || n.kind !== "file" || !n.bytes) throw new SyncError("not_found", `no file ${idOrPath}`);
    return n.bytes.slice();
  }

  async write(path: string, bytes: Uint8Array, opts: WriteOptions = {}): Promise<RemoteEntry> {
    this.check("write", path);
    const p = normalizePath(path);
    if (p === "/") throw new SyncError("invalid", "cannot write the root");
    const max = this.capabilities.maxFileBytes;
    if (max !== undefined && bytes.length > max) throw new SyncError("too_large", `${bytes.length} > ${max} bytes`);
    const existing = this.nodeAt(p);
    if (existing?.kind === "folder") throw new SyncError("conflict", `a folder exists at ${p}`);
    if (opts.ifNoneMatch === "*" && existing) throw new SyncError("conflict", `exists: ${p}`, { status: 412 });
    if (opts.ifMatch !== undefined && existing?.etag !== opts.ifMatch) {
      throw new SyncError("conflict", `etag mismatch for ${p}`, { status: 412 });
    }
    if (this.quotaBytes !== null && this.usedBytes() - (existing?.bytes?.length ?? 0) + bytes.length > this.quotaBytes) {
      throw new SyncError("quota_exceeded", "storage full", { status: 507 });
    }
    this.ensureFolder(dirname(p));
    const node: MemNode = existing ?? {
      id: this.stable ? `m${this.nextId++}` : p,
      path: p,
      kind: "file",
      etag: "",
      modifiedAt: "",
    };
    node.bytes = bytes.slice();
    node.etag = `e${++this.etagCounter}`;
    node.contentHash = `sha256:${toHex(sha256Sync(bytes))}`;
    node.modifiedAt = this.now().toISOString();
    if (!existing) this.insert(node);
    this.record({ type: "upsert", entry: this.toEntry(node) });
    return this.toEntry(node);
  }

  async mkdir(path: string): Promise<RemoteEntry> {
    this.check("mkdir", path);
    const p = normalizePath(path);
    const node = this.ensureFolder(p);
    if (!node) return { id: "root", path: "/", name: "", kind: "folder", size: 0, modifiedAt: new Date(0).toISOString() };
    return this.toEntry(node);
  }

  async move(idOrPath: string, toPath: string): Promise<RemoteEntry> {
    this.check("move", `${idOrPath} -> ${toPath}`);
    const node = this.resolve(idOrPath);
    if (!node) throw new SyncError("not_found", `no item ${idOrPath}`);
    const to = normalizePath(toPath);
    if (to === "/" || isSameOrUnder(to, node.path)) {
      if (this.key(to) !== this.key(node.path)) throw new SyncError("invalid", `cannot move ${node.path} into itself`);
    }
    const occupant = this.nodeAt(to);
    if (occupant && occupant !== node) throw new SyncError("conflict", `exists: ${to}`, { status: 412 });
    this.ensureFolder(dirname(to));
    const from = node.path;
    const moved = [node, ...this.descendantsOf(from)];
    for (const n of moved) {
      const oldId = n.id;
      const oldPath = n.path;
      this.remove_(n);
      n.path = n === node ? to : joinPath(to, n.path.slice(from.length));
      if (!this.stable) {
        n.id = n.path;
        this.record({ type: "delete", id: oldId, path: oldPath });
      }
      this.insert(n);
      this.record({ type: "upsert", entry: this.toEntry(n) });
    }
    return this.toEntry(node);
  }

  async remove(idOrPath: string): Promise<void> {
    this.check("remove", idOrPath);
    const node = this.resolve(idOrPath);
    if (!node) throw new SyncError("not_found", `no item ${idOrPath}`);
    const all = [...this.descendantsOf(node.path), node];
    const at = this.now().toISOString();
    for (const n of all) {
      this.remove_(n);
      if (this.capabilities.serverSideTrash) {
        n.trashedAt = at;
        this.trash.set(n.id, n);
      }
      this.record({ type: "delete", id: n.id, path: n.path });
    }
  }

  async copy(idOrPath: string, toPath: string): Promise<RemoteEntry> {
    this.check("copy", `${idOrPath} -> ${toPath}`);
    const src = this.resolve(idOrPath);
    if (!src || src.kind !== "file" || !src.bytes) throw new SyncError("not_found", `no file ${idOrPath}`);
    const to = normalizePath(toPath);
    if (this.nodeAt(to)) throw new SyncError("conflict", `exists: ${to}`, { status: 412 });
    if (this.quotaBytes !== null && this.usedBytes() + src.bytes.length > this.quotaBytes) {
      throw new SyncError("quota_exceeded", "storage full", { status: 507 });
    }
    this.ensureFolder(dirname(to));
    const node: MemNode = {
      id: this.stable ? `m${this.nextId++}` : to,
      path: to,
      kind: "file",
      bytes: src.bytes.slice(),
      etag: `e${++this.etagCounter}`,
      contentHash: src.contentHash,
      modifiedAt: this.now().toISOString(),
    } as MemNode;
    this.insert(node);
    this.record({ type: "upsert", entry: this.toEntry(node) });
    return this.toEntry(node);
  }

  async changes(cursor: string | null): Promise<ChangeSet> {
    this.check("changes", cursor ?? "");
    if (cursor?.startsWith("full:")) {
      const [, snapSeq, offset] = cursor.split(":");
      return this.fullPage(Number(snapSeq), Number(offset));
    }
    const since = cursor === null ? Number.NaN : Number(cursor);
    // Unknown/invalid cursor → a full listing (like Dropbox `reset` / OneDrive `resyncRequired`).
    if (!Number.isInteger(since) || since < 0 || since > this.seq) return this.fullPage(this.seq, 0);
    const pending = this.log.filter((l) => l.seq > since);
    const page = pending.slice(0, this.pageSize);
    const last = page.length ? page[page.length - 1]!.seq : since;
    return { changes: page.map((l) => l.change), cursor: String(last), hasMore: pending.length > page.length };
  }

  async quota(): Promise<{ usedBytes: number; totalBytes: number | null }> {
    this.check("quota", "");
    return { usedBytes: this.usedBytes(), totalBytes: this.quotaBytes };
  }

  // ---------------------------------------------------------------------------
  // internals
  // ---------------------------------------------------------------------------
  private fullPage(snapSeq: number, offset: number): ChangeSet {
    const all = [...this.nodes.values()].sort((a, b) => a.path.localeCompare(b.path));
    const page = all.slice(offset, offset + this.pageSize);
    const hasMore = offset + page.length < all.length;
    return {
      changes: page.map((n) => ({ type: "upsert", entry: this.toEntry(n) })),
      cursor: hasMore ? `full:${snapSeq}:${offset + page.length}` : String(snapSeq),
      hasMore,
      full: true,
    };
  }

  private check(op: string, arg: string) {
    this.requests.push({ op, arg });
    if (this.offline) throw new SyncError("offline", "simulated: no network");
    if (this.authExpired) throw new SyncError("auth_expired", "simulated: token expired", { status: 401 });
    const i = this.failures.findIndex((f) => f.op === undefined || f.op === op);
    if (i >= 0) {
      const rule = this.failures[i]!;
      if (--rule.times <= 0) this.failures.splice(i, 1);
      throw rule.error;
    }
  }

  private key(path: string) {
    return pathKey(path, this.ci);
  }

  private nodeAt(path: string): MemNode | undefined {
    const id = this.byPath.get(this.key(path));
    return id === undefined ? undefined : this.nodes.get(id);
  }

  private resolve(idOrPath: string): MemNode | undefined {
    return isPathRef(idOrPath) ? this.nodeAt(idOrPath) : this.nodes.get(idOrPath);
  }

  private insert(n: MemNode) {
    this.nodes.set(n.id, n);
    this.byPath.set(this.key(n.path), n.id);
  }

  private remove_(n: MemNode) {
    this.nodes.delete(n.id);
    if (this.byPath.get(this.key(n.path)) === n.id) this.byPath.delete(this.key(n.path));
  }

  private descendantsOf(path: string): MemNode[] {
    const k = this.key(path);
    return [...this.nodes.values()].filter((n) => this.key(n.path).startsWith(`${k}/`));
  }

  /** mkdir -p; returns the folder node (undefined for the root). */
  private ensureFolder(path: string): MemNode | undefined {
    const p = normalizePath(path);
    if (p === "/") return undefined;
    const existing = this.nodeAt(p);
    if (existing) {
      if (existing.kind !== "folder") throw new SyncError("conflict", `a file exists at ${p}`);
      return existing;
    }
    this.ensureFolder(dirname(p));
    const node: MemNode = {
      id: this.stable ? `m${this.nextId++}` : p,
      path: p,
      kind: "folder",
      etag: `e${++this.etagCounter}`,
      modifiedAt: this.now().toISOString(),
    };
    this.insert(node);
    this.record({ type: "upsert", entry: this.toEntry(node) });
    return node;
  }

  private record(change: Change) {
    this.log.push({ seq: ++this.seq, change });
  }

  private usedBytes(): number {
    let used = 0;
    for (const n of this.nodes.values()) used += n.bytes?.length ?? 0;
    for (const n of this.trash.values()) used += n.bytes?.length ?? 0;
    return used;
  }

  private toEntry(n: MemNode): RemoteEntry {
    const e: RemoteEntry = {
      id: n.id,
      path: n.path,
      name: basename(n.path),
      kind: n.kind,
      size: n.bytes?.length ?? 0,
      modifiedAt: n.modifiedAt,
      etag: n.etag,
    };
    if (n.contentHash) e.contentHash = n.contentHash;
    return e;
  }
}
