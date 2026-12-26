import type { Locale, SyncState } from "@freedomscan/schema";
import type { LocalStore } from "../local-store.ts";
import type { RemoteEntry, StorageProvider } from "../types.ts";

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

/** What the user can clean up when the drive is full (§8.9.3: large files, duplicates, old versions). */
export interface CleanupSuggestion {
  kind: "large_files" | "duplicates" | "old_versions";
  count: number;
  bytes: number;
  documentIds: string[];
  /** Library-relative paths (for old_versions: files inside `.freedomscan/versions/`). */
  paths: string[];
}

export interface SyncEvent {
  type: SyncEventType;
  documentId?: string;
  path?: string;
  detail?: string;
  /** For new_version from an external edit: pages whose text hash changed → re-OCR only these. */
  changedPages?: number[];
  /** renamed / moved: the previous library-relative path. */
  fromPath?: string;
  /** quota_exceeded: cleanup suggestions. */
  suggestions?: CleanupSuggestion[];
  /** auth_expired / quota_exceeded: documents still waiting to sync ("3 documents not synced", §13.17). */
  pendingCount?: number;
}

export interface SyncReport {
  state: SyncState;
  events: SyncEvent[];
  uploaded: number;
  downloaded: number;
  conflicts: number;
  errors: string[];
  /** Documents still waiting to be uploaded after this pass. */
  pending?: number;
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
  /**
   * Reads the document id embedded in a PDF (inject @freedomscan/pdf readDocumentId). Null, or any error, means a
   * file of somebody else. When the reader itself could not run, throw a SyncError: the file waits for the next pass.
   */
  readDocumentId: (pdf: Uint8Array) => Promise<string | null>;
  /** Hash used to detect content changes (default SHA-256 via WebCrypto). */
  hash?: (bytes: Uint8Array) => Promise<string>;
  /**
   * Optional: per-page text hashes of a PDF (e.g. from @freedomscan/pdf). When given, `new_version`
   * events from external edits carry `changedPages` so only those pages are re-OCRed (§8.9.3).
   */
  pageHashes?: (pdf: Uint8Array) => Promise<string[]>;
  /** Version retention (§8.8.3). Default DEFAULT_VERSION_RETENTION (last 10 or 1 year). */
  versionRetention?: { keepLast: number; maxAgeDays: number };
  /** Trash retention in days (§8.8.5). Default TRASH_RETENTION_DAYS (30). */
  trashRetentionDays?: number;
  /** Id generator for imported files and conflict copies. Default: ULID. */
  newDocumentId?: () => string;
  /** Which files dropped into the library by the user get imported. Default: PDFs and images. */
  importFilter?: (entry: RemoteEntry) => boolean;
  /** Max change-feed pages per pass for incremental feeds (full listings always complete). Default 200. */
  maxChangePages?: number;
  /** Create `.freedomscan/` + README on the first pass. Default true. */
  initLibrary?: boolean;
}

export interface SyncOnceOptions {
  /**
   * Ignore the stored cursor and reconcile against a complete listing. Use after the user picked
   * files with the Google Picker ("加入文件庫", limited-scope drives §8.9.4) or to repair state.
   */
  fullRescan?: boolean;
  /** Files done so far, for a progress bar. Called only while there is something to fetch or to send. */
  onProgress?: (progress: SyncProgress) => void;
}

export interface SyncProgress {
  /** "down": files that are new here; "up": documents that wait to be sent. */
  direction: "down" | "up";
  done: number;
  total: number;
}
