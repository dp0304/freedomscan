/**
 * Change-feed building blocks shared by providers.
 *
 * PollFeed — for providers without a delta API (WebDAV, S3, Baidu, Aliyun; §8.9.4 "用定期檢查來偵測變更"):
 * walk the watched tree, diff against the previous snapshot. Snapshots live in memory keyed by
 * the cursor token; after an app restart the token is unknown, so the feed returns a full listing
 * (`full: true`) and the engine reconciles against its own records. Cursors therefore stay tiny.
 *
 * RemoteTree — id → (parent, name) map for id-based providers whose delta APIs do not carry paths
 * (Google Drive, OneDrive). Computes paths and expands folder renames/deletes to descendants, so
 * the engine always receives one change per affected file.
 */
import type { Change, ChangeSet, RemoteEntry } from "../types.ts";
import { randomToken } from "../util/ids.ts";
import { isSameOrUnder, joinPath, normalizePath, pathKey } from "../util/paths.ts";

export function entrySignature(e: RemoteEntry): string {
  return [e.kind, e.id, e.etag ?? "", e.contentHash ?? "", e.size, e.modifiedAt].join("|");
}

export class PollFeed {
  private readonly snapshots = new Map<string, Map<string, RemoteEntry>>();

  constructor(
    private readonly walk: () => Promise<RemoteEntry[]>,
    private readonly opts: { caseInsensitive?: boolean; keep?: number } = {},
  ) {}

  async changes(cursor: string | null): Promise<ChangeSet> {
    const entries = await this.walk();
    const current = new Map<string, RemoteEntry>();
    for (const e of entries) current.set(pathKey(e.path, this.opts.caseInsensitive), e);
    const token = `poll:${randomToken(8)}`;
    const prev = cursor ? this.snapshots.get(cursor) : undefined;
    this.remember(token, current);
    if (!prev) {
      return { changes: entries.map((entry) => ({ type: "upsert", entry })), cursor: token, hasMore: false, full: true };
    }
    const changes: Change[] = [];
    for (const [k, e] of current) {
      const p = prev.get(k);
      if (!p || entrySignature(p) !== entrySignature(e)) changes.push({ type: "upsert", entry: e });
    }
    // A path that disappeared while its id lives on elsewhere was renamed/moved (stable-id
    // providers such as Aliyun) — the upsert at the new path says it all; a delete would win.
    const liveIds = new Set(entries.map((e) => e.id));
    for (const [k, p] of prev) {
      if (!current.has(k) && !liveIds.has(p.id)) changes.push({ type: "delete", id: p.id, path: p.path });
    }
    return { changes, cursor: token, hasMore: false };
  }

  private remember(token: string, snap: Map<string, RemoteEntry>) {
    this.snapshots.set(token, snap);
    const keep = this.opts.keep ?? 3;
    while (this.snapshots.size > keep) {
      const oldest = this.snapshots.keys().next().value as string;
      this.snapshots.delete(oldest);
    }
  }
}

/** Breadth-first walk using a provider's `list`, skipping nothing; returns files and folders. */
export async function walkTree(list: (path: string) => Promise<RemoteEntry[]>, root: string): Promise<RemoteEntry[]> {
  const out: RemoteEntry[] = [];
  const queue = [normalizePath(root)];
  while (queue.length) {
    const dir = queue.shift()!;
    let children: RemoteEntry[];
    try {
      children = await list(dir);
    } catch (e) {
      // The watched root may not exist yet (first run) — that is an empty tree, not an error.
      if (dir === normalizePath(root) && (e as { code?: string }).code === "not_found") return out;
      throw e;
    }
    for (const c of children) {
      out.push(c);
      if (c.kind === "folder") queue.push(c.path);
    }
  }
  return out;
}

export interface TreeNode {
  id: string;
  parentId: string | null;
  name: string;
  kind: "file" | "folder";
  entry: Omit<RemoteEntry, "path">;
}

export class RemoteTree {
  readonly nodes = new Map<string, TreeNode>();

  /**
   * @param rootId id of the provider root folder (path "/"), e.g. Google "root" alias resolved
   *               to the real id, or the OneDrive approot id.
   */
  constructor(public rootId: string) {}

  clear(rootId?: string) {
    this.nodes.clear();
    if (rootId) this.rootId = rootId;
  }

  set(node: TreeNode) {
    this.nodes.set(node.id, node);
  }

  get(id: string): TreeNode | undefined {
    return this.nodes.get(id);
  }

  delete(id: string) {
    this.nodes.delete(id);
  }

  /** Absolute provider path, or null when the node is not (known to be) under the root. */
  pathOf(id: string): string | null {
    if (id === this.rootId) return "/";
    const names: string[] = [];
    let cur = this.nodes.get(id);
    const seen = new Set<string>();
    while (cur) {
      if (seen.has(cur.id)) return null; // cycle guard
      seen.add(cur.id);
      names.unshift(cur.name);
      if (cur.parentId === this.rootId) return normalizePath(`/${names.join("/")}`);
      if (cur.parentId === null) return null;
      cur = this.nodes.get(cur.parentId);
    }
    return null;
  }

  entryOf(id: string): RemoteEntry | null {
    const n = this.nodes.get(id);
    const path = n ? this.pathOf(id) : null;
    return n && path ? { ...n.entry, path } : null;
  }

  /** All nodes below `id` (not including it). */
  descendants(id: string): TreeNode[] {
    const byParent = new Map<string, TreeNode[]>();
    for (const n of this.nodes.values()) {
      if (n.parentId === null) continue;
      const list = byParent.get(n.parentId) ?? [];
      list.push(n);
      byParent.set(n.parentId, list);
    }
    const out: TreeNode[] = [];
    const stack = [...(byParent.get(id) ?? [])];
    while (stack.length) {
      const n = stack.pop()!;
      out.push(n);
      stack.push(...(byParent.get(n.id) ?? []));
    }
    return out;
  }

  /** Id of the node at an absolute path, if known. */
  idOf(path: string, caseInsensitive = false): string | null {
    const target = pathKey(path, caseInsensitive);
    if (target === "/" || target === "") return this.rootId;
    for (const n of this.nodes.values()) {
      const p = this.pathOf(n.id);
      if (p && pathKey(p, caseInsensitive) === target) return n.id;
    }
    return null;
  }

  /** Every known entry under `watchRoot` (inclusive of subfolders). */
  entriesUnder(watchRoot: string): RemoteEntry[] {
    const out: RemoteEntry[] = [];
    for (const n of this.nodes.values()) {
      const p = this.pathOf(n.id);
      if (p && p !== "/" && isSameOrUnder(p, watchRoot) && normalizePath(p) !== normalizePath(watchRoot)) {
        out.push({ ...n.entry, path: p });
      }
    }
    return out;
  }
}

/**
 * Apply an id-based delta item to the tree and return the resulting engine changes, expanding
 * folder renames/moves/deletes to every descendant file (their paths changed too).
 */
export function applyTreeDelta(
  tree: RemoteTree,
  item: { id: string; removed: boolean; node?: TreeNode },
  watchRoot: string,
): Change[] {
  const out: Change[] = [];
  const inScope = (p: string | null): p is string => p !== null && isSameOrUnder(p, watchRoot) && p !== normalizePath(watchRoot);
  const before = tree.get(item.id);
  const beforePath = before ? tree.pathOf(item.id) : null;
  const beforeDesc = before?.kind === "folder" ? tree.descendants(item.id).map((n) => ({ n, path: tree.pathOf(n.id) })) : [];

  if (item.removed || !item.node) {
    if (inScope(beforePath)) out.push({ type: "delete", id: item.id, path: beforePath });
    for (const d of beforeDesc) {
      if (d.n.kind === "file" && inScope(d.path)) out.push({ type: "delete", id: d.n.id, path: d.path });
      tree.delete(d.n.id);
    }
    tree.delete(item.id);
    return out;
  }

  tree.set(item.node);
  const afterPath = tree.pathOf(item.id);
  if (inScope(afterPath)) out.push({ type: "upsert", entry: { ...item.node.entry, path: afterPath } });
  else if (inScope(beforePath)) out.push({ type: "delete", id: item.id, path: beforePath });

  if (item.node.kind === "folder" && beforePath !== afterPath) {
    for (const d of beforeDesc) {
      const p = tree.pathOf(d.n.id);
      if (d.n.kind !== "file") continue;
      if (inScope(p)) out.push({ type: "upsert", entry: { ...d.n.entry, path: p } });
      else if (inScope(d.path)) out.push({ type: "delete", id: d.n.id, path: d.path });
    }
  }
  return out;
}

/** Library-relative helper used by tree-based providers. */
export function childPath(parentPath: string, name: string): string {
  return joinPath(parentPath, name);
}
