/**
 * @freedomscan/sync — storage providers, library layout on disk, and the two-way sync engine
 * (§8.9). Files are plain PDFs in human-readable folders; `.freedomscan/` holds caches and
 * versions. Rule #1: never lose a file — originals are immutable, deletes go to trash (30 days),
 * conflicts keep BOTH copies.
 *
 * Providers are fetch-based (inject `fetch` for tests) so they run in browsers, RN and Node.
 *
 * CONTRACT: the exported names and signatures below are relied on by other workstreams.
 * Implement them (you may add optional params and new exports; do not break signatures).
 */
import type { Locale, StorageKind, StorageTarget, SyncState } from "@freedomscan/schema";

const todo = (name: string): never => {
  throw new Error(`@freedomscan/sync: ${name} is not implemented yet`);
};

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
  contentHash?: string;
}

export type Change = { type: "upsert"; entry: RemoteEntry } | { type: "delete"; id: string; path?: string };

export interface ChangeSet {
  changes: Change[];
  cursor: string;
  hasMore: boolean;
}

export interface ProviderCapabilities {
  /** cursor = delta API; poll = list + compare (Baidu/Aliyun/WebDAV without notifications, §8.9.4). */
  changeFeed: "cursor" | "poll";
  stableIds: boolean;
  maxFileBytes?: number;
  serverSideTrash: boolean;
  /** e.g. Google "drive.file": only files the app created/opened are visible (§8.9.4). */
  limitedScope?: boolean;
}

export interface StorageProvider {
  readonly kind: StorageKind;
  readonly capabilities: ProviderCapabilities;
  list(path: string): Promise<RemoteEntry[]>;
  stat(path: string): Promise<RemoteEntry | null>;
  read(idOrPath: string): Promise<Uint8Array>;
  write(path: string, bytes: Uint8Array, opts?: { ifMatch?: string; contentType?: string }): Promise<RemoteEntry>;
  mkdir(path: string): Promise<RemoteEntry>;
  move(idOrPath: string, toPath: string): Promise<RemoteEntry>;
  /** Provider trash when available; never a hard delete of user files. */
  remove(idOrPath: string): Promise<void>;
  changes(cursor: string | null): Promise<ChangeSet>;
  quota?(): Promise<{ usedBytes: number; totalBytes: number | null }>;
}

// ---------------------------------------------------------------------------
// Providers
// ---------------------------------------------------------------------------
export class MemoryProvider implements StorageProvider {
  readonly kind: StorageKind = "device";
  readonly capabilities: ProviderCapabilities = { changeFeed: "cursor", stableIds: true, serverSideTrash: false };
  list(path: string): Promise<RemoteEntry[]> {
    return todo("MemoryProvider.list");
  }
  stat(path: string): Promise<RemoteEntry | null> {
    return todo("MemoryProvider.stat");
  }
  read(idOrPath: string): Promise<Uint8Array> {
    return todo("MemoryProvider.read");
  }
  write(path: string, bytes: Uint8Array, opts?: { ifMatch?: string; contentType?: string }): Promise<RemoteEntry> {
    return todo("MemoryProvider.write");
  }
  mkdir(path: string): Promise<RemoteEntry> {
    return todo("MemoryProvider.mkdir");
  }
  move(idOrPath: string, toPath: string): Promise<RemoteEntry> {
    return todo("MemoryProvider.move");
  }
  remove(idOrPath: string): Promise<void> {
    return todo("MemoryProvider.remove");
  }
  changes(cursor: string | null): Promise<ChangeSet> {
    return todo("MemoryProvider.changes");
  }
}

export interface ProviderOptions {
  fetch?: FetchLike;
}

/**
 * Build a provider for a storage target. `credentials` depend on kind:
 * webdav/jianguoyun: { url, username, password } · s3: { endpoint, region, bucket, accessKeyId, secretAccessKey }
 * google_drive/dropbox/onedrive/baidu_netdisk/aliyun_drive: { accessToken, refreshToken? }
 * self_hosted/freedomscan_cloud: { baseUrl, sessionToken }
 * device/icloud_drive: handled by the app's native file layer (throws here).
 */
export function createProvider(
  target: Pick<StorageTarget, "kind" | "rootPath">,
  credentials: Record<string, string>,
  opts?: ProviderOptions,
): StorageProvider {
  return todo("createProvider");
}

// ---------------------------------------------------------------------------
// Library layout (§7.3, §8.9.2)
// ---------------------------------------------------------------------------
export interface LibraryPaths {
  root: string;
  systemDir: string;
  readme: string;
  index: string;
  versions: string;
  thumbnails: string;
  settings: string;
  trash: string;
}

export function libraryPaths(root: string): LibraryPaths {
  return todo("libraryPaths");
}

/** `<root>/.freedomscan/versions/<docId>/<n>.pdf` */
export function versionPath(root: string, documentId: string, versionNumber: number): string {
  return todo("versionPath");
}

/** "<dir>/<name>.pdf" → { json: "<dir>/<name>.json", markdown: "<dir>/<name>.md" } */
export function sidecarPaths(pdfPath: string): { json: string; markdown: string } {
  return todo("sidecarPaths");
}

/** Create `.freedomscan/` + README in the UI locale. Idempotent. */
export async function initLibrary(provider: StorageProvider, root: string, locale: Locale): Promise<LibraryPaths> {
  return todo("initLibrary");
}

/** "Lease（衝突 2026-12-21 iPhone）.pdf" / "Lease (conflict 2026-12-21 iPhone).pdf" (§8.9.3). */
export function conflictFileName(fileName: string, at: Date, device: string, locale?: Locale): string {
  return todo("conflictFileName");
}

/** Keep the last N versions OR anything younger than maxAgeDays (§8.8.3: 10 versions or 1 year). */
export function applyRetention<T extends { number: number; createdAt: string }>(
  versions: T[],
  policy: { keepLast: number; maxAgeDays: number },
  now?: Date,
): { keep: T[]; drop: T[] } {
  return todo("applyRetention");
}

// ---------------------------------------------------------------------------
// Sync engine (§8.9.3, §14.3)
// ---------------------------------------------------------------------------
export interface LocalDocRecord {
  documentId: string;
  /** Current path relative to the library root. */
  path: string;
  remoteId?: string;
  etag?: string;
  contentHash: string;
  versionNumber: number;
  syncState: SyncState;
  updatedAt: string;
  /** Moved to trash (kept 30 days). */
  trashedAt?: string;
  /** Local edits not yet uploaded. */
  dirty: boolean;
}

/** Implemented by each app (SQLite on mobile, IndexedDB on web); MemoryLocalStore for tests. */
export interface LocalStore {
  all(): Promise<LocalDocRecord[]>;
  get(documentId: string): Promise<LocalDocRecord | null>;
  put(rec: LocalDocRecord): Promise<void>;
  delete(documentId: string): Promise<void>;
  readFile(documentId: string): Promise<Uint8Array | null>;
  writeFile(documentId: string, bytes: Uint8Array): Promise<void>;
  getCursor(): Promise<string | null>;
  setCursor(cursor: string | null): Promise<void>;
}

export class MemoryLocalStore implements LocalStore {
  all(): Promise<LocalDocRecord[]> {
    return todo("MemoryLocalStore.all");
  }
  get(documentId: string): Promise<LocalDocRecord | null> {
    return todo("MemoryLocalStore.get");
  }
  put(rec: LocalDocRecord): Promise<void> {
    return todo("MemoryLocalStore.put");
  }
  delete(documentId: string): Promise<void> {
    return todo("MemoryLocalStore.delete");
  }
  readFile(documentId: string): Promise<Uint8Array | null> {
    return todo("MemoryLocalStore.readFile");
  }
  writeFile(documentId: string, bytes: Uint8Array): Promise<void> {
    return todo("MemoryLocalStore.writeFile");
  }
  getCursor(): Promise<string | null> {
    return todo("MemoryLocalStore.getCursor");
  }
  setCursor(cursor: string | null): Promise<void> {
    return todo("MemoryLocalStore.setCursor");
  }
}

export type SyncEventType =
  | "uploaded"
  | "downloaded"
  | "renamed"
  | "moved"
  | "trashed"
  | "new_version"
  | "imported"
  | "conflict"
  | "failed"
  | "quota_exceeded"
  | "auth_expired";

export interface SyncEvent {
  type: SyncEventType;
  documentId?: string;
  path?: string;
  detail?: string;
  /** For new_version from an external edit: pages whose text hash changed → re-OCR only these. */
  changedPages?: number[];
}

export interface SyncReport {
  state: SyncState;
  events: SyncEvent[];
  uploaded: number;
  downloaded: number;
  conflicts: number;
  errors: string[];
}

export interface SyncEngineOptions {
  provider: StorageProvider;
  local: LocalStore;
  /** Library root inside the provider, e.g. "/Freedomscan". */
  root: string;
  /** Shown in conflict names: "iPhone", "Web", "Pixel 9". */
  deviceName: string;
  locale?: Locale;
  now?: () => Date;
  /** Reads the document id embedded in a PDF (inject @freedomscan/pdf readDocumentMeta). */
  readDocumentId: (pdf: Uint8Array) => Promise<string | null>;
  /** Hash used to detect content changes (default SHA-256 via WebCrypto). */
  hash?: (bytes: Uint8Array) => Promise<string>;
}

export class SyncEngine {
  constructor(opts: SyncEngineOptions) {}
  /** One full pass: push local changes, pull remote changes, resolve renames/moves/deletes/conflicts. */
  syncOnce(): Promise<SyncReport> {
    return todo("SyncEngine.syncOnce");
  }
  stateOf(documentId: string): Promise<SyncState> {
    return todo("SyncEngine.stateOf");
  }
  on(listener: (e: SyncEvent) => void): () => void {
    return todo("SyncEngine.on");
  }
}

// ---------------------------------------------------------------------------
// Export & leave (§8.9.7)
// ---------------------------------------------------------------------------
/** ZIP (store/deflate) of PDFs + JSON + CSV index. */
export async function createZip(files: { path: string; bytes: Uint8Array }[]): Promise<Uint8Array> {
  return todo("createZip");
}
export async function readZip(zip: Uint8Array): Promise<{ path: string; bytes: Uint8Array }[]> {
  return todo("readZip");
}
