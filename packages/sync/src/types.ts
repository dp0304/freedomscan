/**
 * Storage provider contract (§8.9). Providers are fetch-based so they run in browsers, React
 * Native and Node; OAuth is done by the apps/server — providers only receive tokens.
 */
import type { StorageKind } from "@freedomscan/schema";
import type { ContentHashAlgorithm } from "./util/hash.ts";

export type FetchLike = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

export interface RemoteEntry {
  /** Provider file id (stable across renames where the provider supports it; else the path). */
  id: string;
  /** Path relative to the provider root, "/" separated, leading slash. */
  path: string;
  name: string;
  kind: "file" | "folder";
  size: number;
  modifiedAt: string;
  etag?: string;
  /**
   * Provider content checksum as "<algorithm>:<lowercase hex>", e.g. "md5:…" (Google, Baidu,
   * S3 single-part), "sha1:…" (OneDrive personal, Aliyun), "dropbox:…", "sha256:…" (memory).
   */
  contentHash?: string;
  /** Provider id of the parent folder, when the provider has ids. */
  parentId?: string;
}

export type Change = { type: "upsert"; entry: RemoteEntry } | { type: "delete"; id: string; path?: string };

export interface ChangeSet {
  changes: Change[];
  cursor: string;
  hasMore: boolean;
  /**
   * This change set (together with its `hasMore` continuation pages) is a COMPLETE listing of the
   * watched tree: anything not listed no longer exists. Returned for `changes(null)`, after a
   * provider-side cursor reset, and by poll providers that lost their previous snapshot.
   */
  full?: boolean;
}

export interface ProviderCapabilities {
  /** cursor = delta API; poll = list + compare (Baidu/Aliyun/WebDAV without notifications, §8.9.4). */
  changeFeed: "cursor" | "poll";
  stableIds: boolean;
  maxFileBytes?: number;
  serverSideTrash: boolean;
  /** e.g. Google "drive.file": only files the app created/opened are visible (§8.9.4). */
  limitedScope?: boolean;
  /**
   * How long the provider keeps trashed files (days), when known. If shorter than the 30-day
   * trash (§8.8.5) the engine uses its own `.freedomscan/trash/` instead of the provider trash.
   */
  trashRetentionDays?: number;
  /**
   * A write either fully replaces the file or leaves it untouched (no partial files are ever
   * visible). When false the engine stages new uploads in `.freedomscan/tmp/`, verifies them,
   * and only then moves them into place.
   */
  atomicWrites?: boolean;
  /** Paths compare case-insensitively (Dropbox, OneDrive). */
  caseInsensitive?: boolean;
  /**
   * The service has documents with titles, not files with names (Freedomscan Cloud): any number of them in a folder may
   * be called the same, and `RemoteEntry.path` is what the title makes of it. The library here still needs a name for
   * each ("Receipt (2).pdf"), and that number is no business of the service. `stat` takes an id there, too.
   */
  titles?: boolean;
  /** The service keeps document versions itself (Freedomscan Cloud); no `.freedomscan/versions/`. */
  serverSideVersions?: boolean;
  /** Algorithm of `RemoteEntry.contentHash`; lets the engine verify uploads and skip downloads. */
  contentHashAlgorithm?: ContentHashAlgorithm;
}

export interface WriteOptions {
  /** Only replace the file if its current etag matches (optimistic concurrency); else `conflict`. */
  ifMatch?: string;
  contentType?: string;
  /** "*" = create only; fail with `conflict` when something already exists at the path (never with `titles`: it gets a place beside it). */
  ifNoneMatch?: "*";
  /** Provider id of the file being replaced, when known (lets id-based providers update in place). */
  id?: string;
}

export interface StorageProvider {
  readonly kind: StorageKind;
  readonly capabilities: ProviderCapabilities;
  list(path: string): Promise<RemoteEntry[]>;
  stat(path: string): Promise<RemoteEntry | null>;
  read(idOrPath: string): Promise<Uint8Array>;
  /** Creates missing parent folders. Honors `ifMatch` / `ifNoneMatch` (see WriteOptions). */
  write(path: string, bytes: Uint8Array, opts?: WriteOptions): Promise<RemoteEntry>;
  /** Creates the folder and any missing parents. Idempotent. */
  mkdir(path: string): Promise<RemoteEntry>;
  /** Rename/move; creates missing parents; never overwrites (`conflict` if the target exists). */
  move(idOrPath: string, toPath: string): Promise<RemoteEntry>;
  /**
   * Provider trash when available (`serverSideTrash`), otherwise a permanent delete. The engine
   * never calls this for user documents on providers without a (long enough) trash: it moves them
   * to `.freedomscan/trash/` and only purges after 30 days.
   */
  remove(idOrPath: string): Promise<void>;
  /** Takes a file out of the provider trash again. Without it the engine uploads what was restored as a new file. */
  untrash?(id: string): Promise<RemoteEntry>;
  changes(cursor: string | null): Promise<ChangeSet>;
  quota?(): Promise<{ usedBytes: number; totalBytes: number | null }>;
  /** Server-side copy; never overwrites. Used to archive versions without a download. */
  copy?(idOrPath: string, toPath: string): Promise<RemoteEntry>;
}

/** Ids never start with "/" in any supported provider; paths always do. */
export function isPathRef(idOrPath: string): boolean {
  return idOrPath.startsWith("/");
}
