/**
 * Local side of sync. Apps implement `LocalStore` (SQLite on mobile, IndexedDB on web);
 * `MemoryLocalStore` is the reference implementation used by tests.
 *
 * Contract for implementers:
 * - Persist records LOSSLESSLY, including the optional engine bookkeeping fields below (e.g. store
 *   the whole record as a JSON column). Dropping them makes the engine forget what it synced.
 * - `put` must be durable before it resolves (the engine journals before remote writes).
 * - `delete` removes the record AND the document's file bytes (used only to purge trash after 30 days). Another
 *   document may have its old path by then: that file stays.
 * - `writeFile` comes before the `put` that names the path, so the bytes have to wait under the id.
 */
import type { SyncState } from "@freedomscan/schema";

export interface PendingOp {
  op: "upload";
  startedAt: string;
  /** Engine hash of the bytes being uploaded. */
  hash: string;
  /** Staging path (non-atomic providers) — reused after a crash if complete. */
  tempPath?: string;
}

export interface LocalDocRecord {
  documentId: string;
  /** Current path relative to the library root ("財務/收據/x.pdf", no leading slash). */
  path: string;
  remoteId?: string;
  etag?: string;
  /** Engine hash (SHA-256 hex by default) of the current local file. */
  contentHash: string;
  versionNumber: number;
  syncState: SyncState;
  updatedAt: string;
  /** Moved to trash (kept 30 days). */
  trashedAt?: string;
  /** Local edits not yet uploaded. */
  dirty: boolean;

  // ---- Engine bookkeeping (optional; written by SyncEngine, persist as-is) -------------------
  /** Path on the remote at the last sync. Differs from `path` while a local move is pending. */
  remotePath?: string;
  /**
   * `path` at the last sync, for services that know documents by their titles (`ProviderCapabilities.titles`): what is
   * "Receipt (2).pdf" here is one of two "Receipt.pdf" there. A local move is pending while `path` differs from this.
   */
  syncedPath?: string;
  /** Provider checksum (RemoteEntry.contentHash) at the last sync. */
  remoteHash?: string;
  /** Engine hash of the content both sides agreed on at the last sync (3-way merge base). */
  baseHash?: string;
  /** Version number the remote copy holds. */
  syncedVersion?: number;
  /** File size in bytes (cleanup suggestions). */
  size?: number;
  /** Who trashed it: the user in the app ("local") or a delete in the drive ("remote"). */
  trashOrigin?: "local" | "remote";
  /** The remote copy is in the provider trash or in `.freedomscan/trash/` (`remoteTrashPath`). */
  remoteTrashed?: boolean;
  remoteTrashPath?: string;
  /** This record is the conflict copy of document `conflictOf` (§8.9.3). */
  conflictOf?: string;
  /** Write-ahead journal for crash recovery. */
  pendingOp?: PendingOp;
  lastError?: string;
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
  /**
   * Whether something without a record has this place: a document whose PDF is still being made, a file of another
   * program. What comes in then gets a free name beside it. `documentId` does not stand in its own way.
   */
  taken?(path: string, documentId?: string): Promise<boolean>;
}

/** Plain-JSON deep copy; drops `undefined` fields (same as a JSON column would). */
export function cloneRecord(rec: LocalDocRecord): LocalDocRecord {
  return JSON.parse(JSON.stringify(rec)) as LocalDocRecord;
}

export class MemoryLocalStore implements LocalStore {
  private readonly records = new Map<string, LocalDocRecord>();
  private readonly files = new Map<string, Uint8Array>();
  private cursor: string | null = null;

  async all(): Promise<LocalDocRecord[]> {
    return [...this.records.values()].map(cloneRecord);
  }
  async get(documentId: string): Promise<LocalDocRecord | null> {
    const r = this.records.get(documentId);
    return r ? cloneRecord(r) : null;
  }
  async put(rec: LocalDocRecord): Promise<void> {
    this.records.set(rec.documentId, cloneRecord(rec));
  }
  async delete(documentId: string): Promise<void> {
    this.records.delete(documentId);
    this.files.delete(documentId);
  }
  async readFile(documentId: string): Promise<Uint8Array | null> {
    const f = this.files.get(documentId);
    return f ? f.slice() : null;
  }
  async writeFile(documentId: string, bytes: Uint8Array): Promise<void> {
    this.files.set(documentId, bytes.slice());
  }
  async getCursor(): Promise<string | null> {
    return this.cursor;
  }
  async setCursor(cursor: string | null): Promise<void> {
    this.cursor = cursor;
  }

  /** Test helper: records sorted by path. */
  snapshot(): LocalDocRecord[] {
    return [...this.records.values()].map(cloneRecord).sort((a, b) => a.path.localeCompare(b.path));
  }
}
