/**
 * Two-way sync engine (§8.9.3 rules table, §14.3 state machine).
 *
 * One pass = pull (apply remote changes) → push (upload / move / trash local changes) →
 * housekeeping (version retention, 30-day trash purge, temp cleanup).
 *
 * Rule #1 — never lose a file:
 * - remote deletes only move the local copy to the trash (purged after 30 days);
 * - both sides edited → keep BOTH (remote copy saved under a localized conflict name);
 * - external edits become a new version; the previous one is archived in `.freedomscan/versions/`;
 * - before overwriting a remote file its current content is archived as a version;
 * - writes are conditional (ifMatch / ifNoneMatch) and verified (size + checksum);
 * - downloads are verified before they replace local bytes;
 * - every remote write is journaled (`pendingOp`) first; re-running after a crash converges
 *   (an upload that landed is recognized by its hash and adopted — no duplicate, no conflict);
 * - the change cursor only advances after its changes were applied.
 */
import type { Locale, SyncState } from "@freedomscan/schema";
import { DEFAULT_VERSION_RETENTION, TRASH_RETENTION_DAYS } from "@freedomscan/schema";
import { FATAL_CODES, PERMANENT_CODES, SyncError, TRANSIENT_CODES, isSyncError, toSyncError } from "../errors.ts";
import {
  applyRetention,
  conflictFileName,
  initLibrary,
  libraryPaths,
  parseVersionFileName,
  versionDir,
  versionPath,
} from "../layout.ts";
import type { LibraryPaths } from "../layout.ts";
import type { LocalDocRecord, LocalStore } from "../local-store.ts";
import type { Change, ProviderCapabilities, RemoteEntry, StorageProvider, WriteOptions } from "../types.ts";
import { computeContentHash, contentHashAlgorithm, defaultContentHash } from "../util/hash.ts";
import { ulid } from "../util/ids.ts";
import {
  basename,
  dirname,
  extname,
  joinPath,
  mimeTypeFor,
  normalizePath,
  numberedName,
  pathKey,
  relativeTo,
  toRelative,
} from "../util/paths.ts";
import { walkTree } from "../providers/feeds.ts";
import { defaultImportFilter, isJunkPath } from "../util/filters.ts";
import type { CleanupSuggestion, SyncEngineOptions, SyncEvent, SyncOnceOptions, SyncProgress, SyncReport } from "./types.ts";

type Rec = LocalDocRecord;
/** Remote entry with its library-relative path. */
type Up = RemoteEntry & { rel: string };
interface Fetched {
  bytes: Uint8Array;
  hash: string;
}

const DAY_MS = 86_400_000;
const SWEEP_INTERVAL_MS = DAY_MS;
const TMP_MAX_AGE_MS = DAY_MS;
const SYSTEM_SEGMENT = ".freedomscan";

/** Id for a copy of document `originalId` (conflict copy or duplicate): identical on every device. */
export function copyDocumentId(originalId: string, contentHash: string): string {
  const tag = contentHash.replace(/[^A-Za-z0-9]/g, "").slice(0, 12) || "copy";
  return `${originalId.slice(0, 50)}-${tag}`;
}

const isCopyOf = (documentId: string, originalId: string) => documentId.startsWith(`${originalId.slice(0, 50)}-`);

/** The drive answers, but the library is not on it any more. Nothing is taken for deleted then. */
export const LIBRARY_GONE = "the library folder is gone";

const hasRemoteIdentity = (r: Rec) => r.remoteId !== undefined || r.remotePath !== undefined;
const hasRemote = (r: Rec) => !r.remoteTrashed && hasRemoteIdentity(r);
const needsUpload = (r: Rec) => !r.trashedAt && (r.dirty || !hasRemote(r));
const isPdfName = (name: string) => extname(name).toLowerCase() === ".pdf";
const relDir = (rel: string) => toRelative(dirname(`/${rel}`));
const relJoin = (dir: string, name: string) => toRelative(joinPath(dir, name));

function clearRemote(r: Rec) {
  delete r.remoteId;
  delete r.remotePath;
  delete r.syncedPath;
  delete r.etag;
  delete r.remoteHash;
  delete r.remoteTrashPath;
  r.remoteTrashed = false;
}

interface EngineConfig {
  provider: StorageProvider;
  caps: ProviderCapabilities;
  local: LocalStore;
  root: string;
  paths: LibraryPaths;
  deviceName: string;
  locale: Locale;
  now: () => Date;
  readDocumentId: (pdf: Uint8Array) => Promise<string | null>;
  hash: (bytes: Uint8Array) => Promise<string>;
  pageHashes?: (pdf: Uint8Array) => Promise<string[]>;
  retention: { keepLast: number; maxAgeDays: number };
  trashDays: number;
  newId: () => string;
  importFilter: (entry: RemoteEntry) => boolean;
  maxChangePages: number;
  /** `.freedomscan/` is made there (`initLibrary`). */
  ownFolder: boolean;
}

// ---------------------------------------------------------------------------
// Record index: by id, remote id, remote path and local path.
// ---------------------------------------------------------------------------
class RecordIndex {
  private readonly recs = new Map<string, Rec>();
  private readonly byRid = new Map<string, Rec>();
  private readonly byRp = new Map<string, Rec>();
  private readonly byLp = new Map<string, Rec>();
  private readonly keys = new Map<string, { rid?: string; rp?: string; lp?: string }>();

  constructor(
    private readonly ci: boolean,
    private readonly stableIds: boolean,
  ) {}

  key(rel: string) {
    return pathKey(rel, this.ci);
  }

  set(rec: Rec) {
    this.unset(rec.documentId);
    this.recs.set(rec.documentId, rec);
    const k: { rid?: string; rp?: string; lp?: string } = {};
    // A trashed remote copy may come back with the same id (restore in the drive's trash UI) —
    // only meaningful when ids are stable; with path ids a new file could reuse the path.
    if (rec.remoteId !== undefined && (!rec.remoteTrashed || (this.stableIds && !rec.remoteTrashPath))) {
      k.rid = rec.remoteId;
      this.byRid.set(rec.remoteId, rec);
    }
    if (rec.remotePath !== undefined && !rec.remoteTrashed) {
      k.rp = this.key(rec.remotePath);
      this.byRp.set(k.rp, rec);
    }
    if (!rec.trashedAt) {
      k.lp = this.key(rec.path);
      this.byLp.set(k.lp, rec);
    }
    this.keys.set(rec.documentId, k);
  }

  unset(id: string) {
    const k = this.keys.get(id);
    if (k) {
      if (k.rid !== undefined && this.byRid.get(k.rid)?.documentId === id) this.byRid.delete(k.rid);
      if (k.rp !== undefined && this.byRp.get(k.rp)?.documentId === id) this.byRp.delete(k.rp);
      if (k.lp !== undefined && this.byLp.get(k.lp)?.documentId === id) this.byLp.delete(k.lp);
    }
    this.keys.delete(id);
    this.recs.delete(id);
  }

  get(id: string) {
    return this.recs.get(id);
  }
  all() {
    return [...this.recs.values()];
  }
  byRemoteId(id: string) {
    return this.byRid.get(id);
  }
  byRemotePath(rel: string) {
    return this.byRp.get(this.key(rel));
  }
  byLocalPath(rel: string) {
    return this.byLp.get(this.key(rel));
  }
  /** Records whose remote copy lives at or below `relFolder`. */
  remoteUnder(relFolder: string): Rec[] {
    const k = this.key(relFolder);
    return this.all().filter((r) => {
      if (!hasRemote(r) || r.remotePath === undefined) return false;
      const rk = this.key(r.remotePath);
      return rk === k || rk.startsWith(`${k}/`);
    });
  }
}

// ---------------------------------------------------------------------------
// Engine
// ---------------------------------------------------------------------------
export class SyncEngine {
  private readonly cfg: EngineConfig;
  private readonly listeners = new Set<(e: SyncEvent) => void>();
  private running: Promise<SyncReport> | null = null;
  private libraryReady = false;
  private initLibraryEnabled: boolean;
  private lastSweep = 0;
  private lastState: SyncState = "local";

  constructor(opts: SyncEngineOptions) {
    if (!opts.provider || !opts.local) throw new Error("SyncEngine: provider and local store are required");
    if (typeof opts.readDocumentId !== "function") throw new Error("SyncEngine: readDocumentId is required");
    const root = normalizePath(opts.root || "/");
    this.cfg = {
      provider: opts.provider,
      caps: opts.provider.capabilities,
      local: opts.local,
      root,
      paths: libraryPaths(root),
      deviceName: opts.deviceName,
      locale: opts.locale ?? "en",
      now: opts.now ?? (() => new Date()),
      readDocumentId: opts.readDocumentId,
      hash: opts.hash ?? defaultContentHash,
      ...(opts.pageHashes ? { pageHashes: opts.pageHashes } : {}),
      retention: opts.versionRetention ?? DEFAULT_VERSION_RETENTION,
      trashDays: opts.trashRetentionDays ?? TRASH_RETENTION_DAYS,
      newId: opts.newDocumentId ?? (() => ulid()),
      importFilter: opts.importFilter ?? defaultImportFilter,
      maxChangePages: opts.maxChangePages ?? 200,
      ownFolder: opts.initLibrary ?? true,
    };
    this.initLibraryEnabled = opts.initLibrary ?? true;
  }

  /** Overall state after the last pass (§14.3). */
  get state(): SyncState {
    return this.lastState;
  }

  /** One full pass: push local changes, pull remote changes, resolve renames/moves/deletes/conflicts. */
  syncOnce(opts: SyncOnceOptions = {}): Promise<SyncReport> {
    if (this.running) return this.running;
    this.running = this.runPass(opts).finally(() => {
      this.running = null;
    });
    return this.running;
  }

  async stateOf(documentId: string): Promise<SyncState> {
    const rec = await this.cfg.local.get(documentId);
    return rec?.syncState ?? "local";
  }

  on(listener: (e: SyncEvent) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  /**
   * The user resolved a conflict (kept both, merged, or deleted one copy): clear the conflict
   * state of this document and of its pair (§14.3 Conflict → Synced).
   */
  async resolveConflict(documentId: string): Promise<void> {
    const all = await this.cfg.local.all();
    const rec = all.find((r) => r.documentId === documentId);
    if (!rec) return;
    const ids = new Set([documentId]);
    if (rec.conflictOf) ids.add(rec.conflictOf);
    for (const r of all) if (r.conflictOf === documentId) ids.add(r.documentId);
    for (const r of all) {
      if (!ids.has(r.documentId) || r.syncState !== "conflict") continue;
      r.syncState = needsUpload(r) ? "local" : "synced";
      await this.cfg.local.put(r);
    }
  }

  private emit = (e: SyncEvent) => {
    for (const l of this.listeners) {
      try {
        l(e);
      } catch {
        /* a broken listener must not break sync */
      }
    }
  };

  /** `.freedomscan/` with its README. Services that keep versions themselves (Freedomscan Cloud) have none. */
  private async makeLibrary(report: SyncReport): Promise<void> {
    if (!this.initLibraryEnabled || this.libraryReady || this.cfg.caps.serverSideVersions) return;
    try {
      await initLibrary(this.cfg.provider, this.cfg.root, this.cfg.locale);
      this.libraryReady = true;
    } catch (e) {
      // The README is a courtesy (§8.9.2): never let it block syncing documents.
      const err = toSyncError(e);
      if (FATAL_CODES.has(err.code)) throw err;
      report.errors.push(`library README: ${err.message}`);
      if (PERMANENT_CODES.has(err.code)) this.libraryReady = true;
    }
  }

  private async runPass(opts: SyncOnceOptions): Promise<SyncReport> {
    const report: SyncReport = { state: "syncing", events: [], uploaded: 0, downloaded: 0, conflicts: 0, errors: [] };
    const emit = (e: SyncEvent) => {
      report.events.push(e);
      this.emit(e);
    };
    const progress = (p: SyncProgress) => {
      try {
        opts.onProgress?.(p);
      } catch {
        /* like a broken listener */
      }
    };
    const pass = new SyncPass(this.cfg, report, emit, progress);
    try {
      await pass.load();
      // Where a library was before, its folder is looked at first: none is made in the place of one that is missing.
      const known = pass.knowsRemote();
      if (!known) await this.makeLibrary(report);
      await pass.pull(opts.fullRescan === true);
      if (known) await this.makeLibrary(report);
      await pass.push();
      const now = this.cfg.now().getTime();
      const sweep = now - this.lastSweep >= SWEEP_INTERVAL_MS;
      await pass.housekeeping(sweep);
      if (sweep) this.lastSweep = now;
      report.state = pass.finalState();
    } catch (e) {
      const err = toSyncError(e);
      if (err.code === "offline") {
        report.state = "offline";
        await pass.markPending("offline");
      } else if (err.code === "auth_expired") {
        report.state = "failed";
        const pendingCount = await pass.markPending("failed", `auth_expired: ${err.message}`);
        emit({ type: "auth_expired", detail: err.message, pendingCount });
      } else {
        report.state = "failed";
        report.errors.push(err.message);
        emit({ type: "failed", detail: err.message });
      }
    }
    report.pending = pass.pendingCount();
    this.lastState = report.state;
    return report;
  }
}

// ---------------------------------------------------------------------------
// One pass
// ---------------------------------------------------------------------------
class SyncPass {
  private idx: RecordIndex;
  private readonly vanished = new Map<string, Rec>();
  /** Downloaded, and looked at once more in the same pass (by remote id). */
  private readonly fetched = new Map<string, Fetched>();
  private readonly touched = new Set<string>();
  private readonly skipArchive = new Set<string>();
  private readonly retentionQueue = new Set<string>();
  private pullTransientFailures = 0;
  private hardErrors = 0;
  private quotaHit = false;
  private loaded = false;

  constructor(
    private readonly c: EngineConfig,
    private readonly report: SyncReport,
    private readonly emit: (e: SyncEvent) => void,
    private readonly progress: (p: SyncProgress) => void = () => undefined,
  ) {
    this.idx = new RecordIndex(c.caps.caseInsensitive === true, c.caps.stableIds);
  }

  // ---- helpers -------------------------------------------------------------
  private nowIso() {
    return this.c.now().toISOString();
  }
  private abs(rel: string) {
    return joinPath(this.c.root, rel);
  }
  private rel(absPath: string): string | null {
    return relativeTo(this.c.root, absPath);
  }
  private isSystemRel(rel: string) {
    return rel === SYSTEM_SEGMENT || rel.startsWith(`${SYSTEM_SEGMENT}/`);
  }
  private useProviderTrash() {
    const { serverSideTrash, trashRetentionDays } = this.c.caps;
    return serverSideTrash && (trashRetentionDays === undefined || trashRetentionDays >= this.c.trashDays);
  }

  private async save(rec: Rec) {
    rec.updatedAt = this.nowIso();
    await this.c.local.put(rec);
    this.idx.set(rec);
  }

  async load() {
    for (const r of await this.c.local.all()) {
      r.path = toRelative(r.path);
      if (r.remotePath !== undefined) r.remotePath = toRelative(r.remotePath);
      if (r.syncedPath !== undefined) r.syncedPath = toRelative(r.syncedPath);
      this.idx.set(r);
    }
    this.loaded = true;
  }

  /** Documents were synced with this place before. */
  knowsRemote(): boolean {
    return this.idx.all().some((r) => !r.trashedAt && hasRemote(r));
  }

  pendingCount(): number {
    return this.loaded ? this.idx.all().filter(needsUpload).length : 0;
  }

  /** Mark every document still waiting to upload (offline / auth expired). Returns the count. */
  async markPending(state: SyncState, error?: string): Promise<number> {
    if (!this.loaded) {
      try {
        await this.load();
      } catch {
        return 0;
      }
    }
    let n = 0;
    for (const rec of this.idx.all()) {
      if (!needsUpload(rec)) continue;
      n++;
      if (rec.syncState === "conflict") continue;
      rec.syncState = state;
      if (error) rec.lastError = error;
      else delete rec.lastError;
      try {
        await this.save(rec);
      } catch {
        /* best effort */
      }
    }
    return n;
  }

  finalState(): SyncState {
    if (this.quotaHit || this.hardErrors > 0) return "failed";
    if (this.report.conflicts > 0) return "conflict";
    return "synced";
  }

  /** Runs one unit of work; non-fatal errors are recorded on the document and the pass continues. */
  private async guard(rec: Rec | undefined, label: string, phase: "pull" | "push" | "housekeeping", fn: () => Promise<unknown>) {
    try {
      await fn();
    } catch (e) {
      const err = toSyncError(e);
      if (FATAL_CODES.has(err.code)) throw err;
      if (err.code === "quota_exceeded") this.quotaHit = true;
      else {
        if (phase !== "housekeeping") this.hardErrors++;
        this.report.errors.push(`${label}: ${err.message}`);
        this.emit({ type: "failed", ...(rec ? { documentId: rec.documentId } : {}), path: rec?.path ?? label, detail: err.message });
      }
      if (phase === "pull" && (TRANSIENT_CODES.has(err.code) || err.code === "quota_exceeded")) this.pullTransientFailures++;
      if (rec && phase !== "housekeeping") {
        const cur = this.idx.get(rec.documentId) ?? rec;
        if (cur.syncState !== "conflict") cur.syncState = "failed";
        cur.lastError = `${err.code}: ${err.message}`;
        try {
          await this.save(cur);
        } catch {
          /* the store itself failed; nothing more we can do here */
        }
      }
    }
  }

  private async readDocId(bytes: Uint8Array): Promise<string | null> {
    try {
      const id = await this.c.readDocumentId(bytes);
      return typeof id === "string" && id.length > 0 && id.length <= 64 ? id : null;
    } catch (e) {
      // The reader itself could not run: taking the file for a foreign one would make a second document of it.
      if (isSyncError(e)) throw e;
      return null; // not a Freedomscan PDF (or unreadable) — treat as a foreign file
    }
  }

  /** Download + verify (size, provider checksum) + hash. Never returns truncated bytes. */
  private async download(e: Up): Promise<Fetched> {
    const had = this.fetched.get(e.id);
    if (had) {
      this.fetched.delete(e.id);
      return had;
    }
    const bytes = await this.c.provider.read(e.id);
    if (e.size > 0 && bytes.length !== e.size) {
      throw new SyncError("server", `incomplete download of ${e.rel}: ${bytes.length} of ${e.size} bytes`);
    }
    const algo = contentHashAlgorithm(e.contentHash);
    if (algo && (await computeContentHash(algo, bytes)) !== e.contentHash) {
      throw new SyncError("server", `checksum mismatch downloading ${e.rel}`);
    }
    return { bytes, hash: await this.c.hash(bytes) };
  }

  private async verifyUpload(entry: RemoteEntry, bytes: Uint8Array) {
    if (entry.size !== bytes.length) {
      throw new SyncError("server", `upload verification failed for ${entry.path}: ${entry.size} of ${bytes.length} bytes stored`);
    }
    const algo = contentHashAlgorithm(entry.contentHash);
    if (algo && (await computeContentHash(algo, bytes)) !== entry.contentHash) {
      throw new SyncError("server", `upload verification failed for ${entry.path}: checksum mismatch`);
    }
  }

  /** Whether nothing else has this place here. */
  private async isFree(rel: string, documentId?: string): Promise<boolean> {
    const holder = this.idx.byLocalPath(rel);
    return (!holder || holder.documentId === documentId) && !(await this.c.local.taken?.(rel, documentId));
  }

  /** `rel` itself when it is free here (`remoteCheck`: and there), otherwise the first free "name (2)". */
  private async uniqueRel(rel: string, remoteCheck: boolean, documentId?: string): Promise<string> {
    const dir = relDir(rel);
    const name = basename(`/${rel}`);
    for (let n = 1; n < 10_000; n++) {
      const cand = relJoin(dir, numberedName(name, n));
      if (!(await this.isFree(cand, documentId))) continue;
      if (remoteCheck && !this.c.caps.titles && (await this.c.provider.stat(this.abs(cand)))) continue;
      return cand;
    }
    throw new SyncError("conflict", `no free file name for ${rel}`);
  }

  /**
   * The place here of a document that has moved to `there`. Where several may have one name, each still needs its own
   * here; and when only the folder is another one, the file keeps the name it had.
   */
  private async placeOf(rec: Rec, there: string): Promise<string> {
    if (!this.c.caps.titles) return there;
    if (rec.syncedPath !== undefined && rec.remotePath !== undefined && basename(`/${rec.remotePath}`) === basename(`/${there}`)) {
      const kept = relJoin(relDir(there), basename(`/${rec.syncedPath}`));
      if (await this.isFree(kept, rec.documentId)) return kept;
    }
    return this.uniqueRel(there, false, rec.documentId);
  }

  /** Both sides have it in the place that they want: `there`, and here where the record says. */
  private inPlace(rec: Rec, there: string) {
    rec.remotePath = there;
    if (this.c.caps.titles) rec.syncedPath = rec.path;
  }

  /** It lies there now, and nothing was moved here for that: a difference is one that the push takes there. */
  private liesAt(rec: Rec, there: string) {
    if (this.c.caps.titles && rec.remotePath !== there) rec.syncedPath = there;
    rec.remotePath = there;
  }

  /** The remote copy as it is now, by its id where a name does not tell which one it is. */
  private current(rec: Rec): Promise<RemoteEntry | null> {
    return this.c.provider.stat(this.c.caps.titles && rec.remoteId !== undefined ? rec.remoteId : this.abs(rec.remotePath ?? rec.path));
  }

  private adopt(rec: Rec, e: Up, hash: string, size: number) {
    rec.remoteId = e.id;
    if (rec.remotePath !== e.rel) this.inPlace(rec, e.rel);
    if (e.etag !== undefined) rec.etag = e.etag;
    if (e.contentHash !== undefined) rec.remoteHash = e.contentHash;
    rec.baseHash = hash;
    rec.contentHash = hash;
    rec.syncedVersion = rec.versionNumber;
    rec.dirty = false;
    rec.size = size;
    rec.remoteTrashed = false;
    delete rec.pendingOp;
    delete rec.lastError;
    if (rec.syncState !== "conflict") rec.syncState = "synced";
  }

  // =========================================================================
  // PULL
  // =========================================================================
  async pull(fullRescan: boolean) {
    const { provider, local } = this.c;
    const start = fullRescan ? null : await local.getCursor();
    let cursor = start;
    let full = false;
    const changes: Change[] = [];
    for (let page = 1; ; page++) {
      const cs = await provider.changes(cursor);
      if (cs.full && !full) {
        changes.length = 0; // a (re)started full listing supersedes anything collected before
        full = true;
      }
      changes.push(...cs.changes);
      cursor = cs.cursor;
      if (!cs.hasMore) break;
      if (!full && page >= this.c.maxChangePages) break; // continue next pass
    }
    await this.applyChanges(changes, full);
    if (this.pullTransientFailures === 0 && cursor !== start) await local.setCursor(cursor);
  }

  private async applyChanges(changes: Change[], full: boolean) {
    // 1. Collapse to the final state per id (later changes win).
    const finalById = new Map<string, { up: Up } | { del: { id: string; rel?: string } }>();
    const pathDeletes: string[] = [];
    for (const ch of changes) {
      if (ch.type === "upsert") {
        const rel = this.rel(ch.entry.path);
        if (rel === null) finalById.set(ch.entry.id, { del: { id: ch.entry.id } }); // moved out of the library
        else if (rel !== "") finalById.set(ch.entry.id, { up: { ...ch.entry, path: normalizePath(ch.entry.path), rel } });
      } else {
        const rel = ch.path !== undefined ? (this.rel(ch.path) ?? undefined) : undefined;
        if (ch.id) finalById.set(ch.id, { del: { id: ch.id, ...(rel !== undefined ? { rel } : {}) } });
        else if (rel !== undefined && rel !== "") pathDeletes.push(rel);
      }
    }
    const ups: Up[] = [];
    for (const v of finalById.values()) {
      if ("up" in v) ups.push(v.up);
      else await this.vanishRef(v.del.id, v.del.rel);
    }
    for (const rel of pathDeletes) await this.vanishRef(undefined, rel);

    // 2. Upserts we can attribute to a known document (stable id, or path for path-id providers).
    const files = ups.filter((e) => e.kind === "file" && !this.isSystemRel(e.rel));
    const unknown: Up[] = [];
    for (const e of files) {
      const rec = this.idx.byRemoteId(e.id) ?? (this.c.caps.stableIds ? undefined : this.idx.byRemotePath(e.rel));
      if (rec) {
        this.vanished.delete(rec.documentId);
        this.touched.add(rec.documentId);
        await this.guard(rec, e.rel, "pull", async () => {
          if ((await this.applyKnown(rec, e)) !== "another") return;
          this.vanished.set(rec.documentId, rec);
          unknown.push(e);
        });
      } else unknown.push(e);
    }

    // 3. A complete listing: whatever we knew remotely but is not listed is gone.
    if (full) {
      const listed = new Set(files.map((e) => e.id));
      for (const rec of this.idx.all()) {
        if (!hasRemote(rec) || this.touched.has(rec.documentId)) continue;
        if (rec.remoteId !== undefined && listed.has(rec.remoteId)) continue;
        await this.markVanished(rec);
      }
    }

    // 4. New paths: renamed/moved documents (path-id providers), replaced files, or new files.
    unknown.sort((a, b) => a.rel.localeCompare(b.rel));
    const total = unknown.filter((e) => this.importable(e)).length;
    let done = 0;
    if (total) this.progress({ direction: "down", done, total });
    for (const e of unknown) {
      await this.guard(undefined, e.rel, "pull", () => this.applyUnknown(e));
      if (this.importable(e)) this.progress({ direction: "down", done: ++done, total });
    }

    // 5. Still vanished → the remote copy was deleted: local trash (30 days), never a purge.
    if (this.vanished.size > 0 && (await this.libraryGone())) throw new SyncError("not_found", LIBRARY_GONE);
    for (const rec of [...this.vanished.values()]) {
      await this.guard(rec, rec.path, "pull", async () => {
        if ((full || this.c.caps.changeFeed === "poll") && (await this.stillThere(rec))) this.pullTransientFailures++;
        else await this.applyVanished(rec);
      });
    }
    this.vanished.clear();
  }

  /**
   * Not one document is left on the drive, and our own folder isn't there either: a disk that is not connected, a
   * folder that was renamed, an account that starts anew. Nobody deletes a library that way.
   */
  private async libraryGone(): Promise<boolean> {
    if (this.c.caps.serverSideVersions) return false; // no folder of ours there
    if (this.idx.all().some((r) => !r.trashedAt && hasRemote(r) && !this.vanished.has(r.documentId))) return false;
    return (await this.c.provider.stat(this.c.ownFolder ? this.c.paths.readme : this.c.root)) === null;
  }

  /**
   * A listing can be incomplete, and then it says the same as a deletion. What it leaves out is asked for once more;
   * when it is there after all, the next pass lists again.
   */
  private async stillThere(rec: Rec): Promise<boolean> {
    // Another document has its place by now.
    if (rec.remotePath === undefined || (!this.c.caps.titles && (this.idx.byRemotePath(rec.remotePath) ?? rec) !== rec)) return false;
    const cur = await this.current(rec);
    return cur?.kind === "file" && (rec.remoteId === undefined || cur.id === rec.remoteId);
  }

  private async vanishRef(id: string | undefined, rel: string | undefined) {
    const rec = (id !== undefined ? this.idx.byRemoteId(id) : undefined) ?? (rel !== undefined ? this.idx.byRemotePath(rel) : undefined);
    if (rec) return this.markVanished(rec);
    // Unknown id with a path: maybe a deleted folder → everything below it.
    if (rel !== undefined) for (const r of this.idx.remoteUnder(rel)) await this.markVanished(r);
  }

  private async markVanished(rec: Rec) {
    if (rec.trashedAt) {
      // Trashed in the app and now gone remotely too — nothing left to do remotely.
      if (!rec.remoteTrashed && !rec.remoteTrashPath) {
        rec.remoteTrashed = true;
        await this.save(rec);
      }
      return;
    }
    if (rec.remoteTrashed) return;
    this.vanished.set(rec.documentId, rec);
  }

  private async applyVanished(rec: Rec) {
    if (rec.dirty) {
      // Deleted remotely while edited locally: keep the edit and upload it again (never lose edits).
      clearRemote(rec);
      await this.save(rec);
      return;
    }
    rec.trashedAt = this.nowIso();
    rec.trashOrigin = "remote";
    rec.remoteTrashed = true;
    delete rec.pendingOp;
    if (rec.syncState !== "conflict") rec.syncState = "synced";
    await this.save(rec);
    this.emit({ type: "trashed", documentId: rec.documentId, path: rec.path, detail: "deleted in storage" });
  }

  private sameRemoteContent(rec: Rec, e: Up): boolean {
    if (e.contentHash !== undefined && rec.remoteHash !== undefined) return e.contentHash === rec.remoteHash;
    if (e.etag !== undefined && rec.etag !== undefined) return e.etag === rec.etag;
    return false; // unknown → download and compare (safe)
  }

  /**
   * With path ids a document is known by its place. Another one may have it by now: names were exchanged, or it was
   * deleted and scanned again under the same name. The id in the file tells.
   */
  private async isAnother(rec: Rec, got: Fetched): Promise<boolean> {
    if (this.c.caps.stableIds || !isPdfName(rec.path)) return false;
    const now = await this.readDocId(got.bytes);
    // A copy carries the id of its original until it is changed in the app.
    if (now === null || now === rec.documentId || isCopyOf(rec.documentId, now)) return false;
    const old = await this.c.local.readFile(rec.documentId);
    const before = old && (await this.readDocId(old));
    return before !== null && before !== now;
  }

  /** "another": this place belongs to another document now, `rec` was moved or deleted. Nothing was changed then. */
  private async applyKnown(rec: Rec, e: Up, pre?: Fetched): Promise<"another" | void> {
    // Back from the trash?
    if (rec.trashedAt && !rec.remoteTrashed) {
      // Trashed in the app; the push step moves the remote copy to the trash (keeps it recoverable).
      rec.remoteId = e.id;
      this.liesAt(rec, e.rel);
      await this.save(rec);
      return;
    }
    const back = rec.remoteTrashed === true && rec.trashedAt !== undefined;
    if (rec.remoteTrashed) {
      // The remote copy was restored in the drive (or re-created with our id).
      delete rec.trashedAt;
      delete rec.trashOrigin;
      delete rec.remoteTrashPath;
      rec.remoteTrashed = false;
      if (back) this.emit({ type: "downloaded", documentId: rec.documentId, path: e.rel, detail: "restored" });
    }

    // Location: renamed or moved in the drive → follow it (§8.9.3). Remote location wins.
    const prevRemote = rec.remotePath;
    if (prevRemote !== e.rel) {
      const from = rec.path;
      const to = await this.placeOf(rec, e.rel);
      if (from !== to) {
        rec.path = to;
        if (prevRemote !== undefined) {
          const type = relDir(from) === relDir(to) ? "renamed" : "moved";
          this.emit({ type, documentId: rec.documentId, path: to, fromPath: from, detail: from });
        }
      }
      this.inPlace(rec, e.rel);
    }
    rec.remoteId = e.id;

    // Back, but deleted for good here: its file comes in again.
    if (back && !(await this.c.local.readFile(rec.documentId))) {
      const got = pre ?? (await this.download(e));
      if (got.hash !== rec.contentHash) rec.versionNumber++;
      await this.c.local.writeFile(rec.documentId, got.bytes);
      this.adopt(rec, e, got.hash, got.bytes.length);
      await this.save(rec);
      this.report.downloaded++;
      return;
    }

    // Content.
    if (!pre && this.sameRemoteContent(rec, e)) {
      if (e.etag !== undefined) rec.etag = e.etag;
      if (e.contentHash !== undefined) rec.remoteHash = e.contentHash;
      await this.save(rec);
      return;
    }
    const got = pre ?? (await this.download(e));
    if (got.hash === rec.contentHash) {
      this.adopt(rec, e, got.hash, got.bytes.length); // remote already has exactly our content (e.g. upload before a crash)
      await this.save(rec);
      return;
    }
    if (rec.baseHash !== undefined && got.hash === rec.baseHash) {
      if (e.etag !== undefined) rec.etag = e.etag; // metadata-only change
      if (e.contentHash !== undefined) rec.remoteHash = e.contentHash;
      await this.save(rec);
      return;
    }
    if (!pre && (await this.isAnother(rec, got))) {
      this.fetched.set(e.id, got);
      return "another";
    }
    if (rec.dirty) return this.conflict(rec, e, got);
    return this.externalEdit(rec, e, got);
  }

  /** Both sides changed: keep BOTH. The remote version becomes a conflict copy (§8.9.3). */
  private async conflict(rec: Rec, e: Up, got: Fetched) {
    let copyId = copyDocumentId(rec.documentId, got.hash);
    const previous = this.idx.get(copyId);
    if (previous && previous.conflictOf === rec.documentId && previous.contentHash === got.hash) {
      // Same conflict seen again (e.g. re-run after a crash): the copy already exists.
      return this.markConflicted(rec, e, got, previous, false);
    }
    if (previous) copyId = this.c.newId();
    const name = conflictFileName(basename(`/${rec.path}`), this.c.now(), this.c.deviceName, this.c.locale);
    const copyPath = await this.uniqueRel(relJoin(relDir(rec.path), name), true);
    const copy: Rec = {
      documentId: copyId,
      path: copyPath,
      contentHash: got.hash,
      versionNumber: 1,
      syncState: "conflict",
      updatedAt: this.nowIso(),
      dirty: true,
      conflictOf: rec.documentId,
      size: got.bytes.length,
    };
    await this.c.local.writeFile(copy.documentId, got.bytes); // the remote version is safe locally first
    await this.save(copy);
    return this.markConflicted(rec, e, got, copy, true);
  }

  private async markConflicted(rec: Rec, e: Up, got: Fetched, copy: Rec, fresh: boolean) {
    if (e.etag !== undefined) rec.etag = e.etag;
    else delete rec.etag;
    if (e.contentHash !== undefined) rec.remoteHash = e.contentHash;
    rec.baseHash = got.hash;
    rec.syncState = "conflict";
    this.skipArchive.add(rec.documentId); // the overwritten remote version lives on as the copy
    await this.save(rec);
    if (!fresh) return;
    this.report.conflicts++;
    this.report.downloaded++;
    this.emit({ type: "conflict", documentId: copy.documentId, path: copy.path, detail: rec.documentId });
  }

  /** Another program changed the PDF: new version; the previous one goes to .freedomscan/versions. */
  private async externalEdit(rec: Rec, e: Up, got: Fetched) {
    const old = await this.c.local.readFile(rec.documentId);
    let archived = rec.versionNumber;
    if (old && !this.c.caps.serverSideVersions) {
      archived = await this.archive(rec.documentId, rec.versionNumber, { bytes: old });
    }
    let changedPages: number[] | undefined;
    if (this.c.pageHashes && old) changedPages = await this.diffPages(old, got.bytes);
    await this.c.local.writeFile(rec.documentId, got.bytes);
    rec.versionNumber = Math.max(rec.versionNumber, archived) + 1;
    rec.syncedVersion = rec.versionNumber;
    rec.contentHash = got.hash;
    rec.baseHash = got.hash;
    if (e.etag !== undefined) rec.etag = e.etag;
    if (e.contentHash !== undefined) rec.remoteHash = e.contentHash;
    rec.size = got.bytes.length;
    rec.dirty = false;
    delete rec.pendingOp;
    delete rec.lastError;
    if (rec.syncState !== "conflict") rec.syncState = "synced";
    await this.save(rec);
    this.report.downloaded++;
    this.emit({
      type: "new_version",
      documentId: rec.documentId,
      path: rec.path,
      detail: `version ${rec.versionNumber}`,
      ...(changedPages ? { changedPages } : {}),
    });
  }

  private async diffPages(oldPdf: Uint8Array, newPdf: Uint8Array): Promise<number[] | undefined> {
    try {
      const [a, b] = await Promise.all([this.c.pageHashes!(oldPdf), this.c.pageHashes!(newPdf)]);
      const changed: number[] = [];
      for (let i = 0; i < b.length; i++) if (a[i] !== b[i]) changed.push(i + 1);
      return changed;
    } catch {
      return undefined; // unknown → the app re-OCRs everything
    }
  }

  private importable(e: Up): boolean {
    return !isJunkPath(e.path) && this.c.importFilter(e);
  }

  private async applyUnknown(e: Up) {
    if (isJunkPath(e.path)) return;
    const atPath = this.idx.byLocalPath(e.rel);
    const importable = this.importable(e);
    if (!importable && !atPath) return;

    const got = await this.download(e);
    const docId = isPdfName(e.name) ? await this.readDocId(got.bytes) : null;

    if (atPath && !atPath.trashedAt) {
      if (!hasRemote(atPath)) {
        // A local document waiting for its first upload already sits at this path.
        if (got.hash === atPath.contentHash) {
          this.adopt(atPath, e, got.hash, got.bytes.length); // our own upload that landed before a crash
          await this.save(atPath);
          return;
        }
        if (docId === atPath.documentId) {
          atPath.remoteId = e.id;
          this.inPlace(atPath, e.rel);
          atPath.dirty = true;
          return this.conflict(atPath, e, got);
        }
        if (!this.c.caps.titles) {
          atPath.path = await this.uniqueRel(atPath.path, true, atPath.documentId); // different document: step aside
          await this.save(atPath);
        }
      } else if (this.vanished.has(atPath.documentId)) {
        this.vanished.delete(atPath.documentId);
        if (docId === null || docId === atPath.documentId) {
          // Same file replaced under a new id (delete + create by an editor) → same document.
          atPath.remoteId = e.id;
          await this.applyKnown(atPath, e, got);
          return;
        }
        await this.applyVanished(atPath); // replaced by a different document
      }
    }

    // Moved: the document of this id, or the one with these very bytes (a copy carries the id of its original).
    const same = (r: Rec) => got.hash === r.contentHash || got.hash === r.baseHash;
    const gone = (docId ? this.vanished.get(docId) : undefined) ?? [...this.vanished.values()].find(same);
    if (gone) {
      this.vanished.delete(gone.documentId);
      return this.takeUp(gone, e, got);
    }
    const known = docId ? this.idx.get(docId) : undefined;
    if (known) {
      // Its remote copy is gone: renamed after the last listing, or back from the trash, whoever put it there.
      if (known.remoteTrashed || (!hasRemote(known) && !known.trashedAt) || (await this.remoteGone(known))) return this.takeUp(known, e, got);
      // The original still exists: this is a copy (duplicated in the drive, or a conflict copy
      // made on another device) → its own document with an id every device derives the same way.
      return this.importNew(e, got, copyDocumentId(known.documentId, got.hash), "imported", `copy_of:${known.documentId}`);
    }

    if (!this.c.caps.stableIds) {
      for (const rec of this.idx.all()) {
        if (rec.contentHash !== got.hash || !hasRemote(rec) || this.touched.has(rec.documentId)) continue;
        if (await this.remoteGone(rec)) {
          rec.remoteId = e.id;
          return this.applyKnown(rec, e, got);
        }
      }
    }
    if (!importable) return;
    if (docId) return this.importNew(e, got, docId, "downloaded"); // from another device
    return this.importNew(e, got, null, "imported"); // dropped in by the user (§8.9.3)
  }

  /** The same document in a new place. */
  private async takeUp(rec: Rec, e: Up, got: Fetched): Promise<void> {
    rec.remoteId = e.id;
    rec.remotePath ??= rec.path;
    await this.applyKnown(rec, e, got);
  }

  /**
   * Path-id providers with a poll feed only report paths that were in the previous snapshot; a file
   * we uploaded after that snapshot and that was then renamed in the drive shows up only at its new
   * path. Its old path being gone confirms a move (not a copy).
   */
  private async remoteGone(rec: Rec): Promise<boolean> {
    if (this.c.caps.stableIds || rec.trashedAt || rec.remoteTrashed || rec.remotePath === undefined) return false;
    return (await this.c.provider.stat(this.abs(rec.remotePath))) === null;
  }

  private async importNew(e: Up, got: Fetched, id: string | null, type: "imported" | "downloaded", detail?: string) {
    let documentId = id ?? this.c.newId();
    const existing = this.idx.get(documentId);
    if (existing) {
      if (existing.remoteId === e.id) return; // already known (re-delivered change)
      documentId = this.c.newId();
    }
    const localPath = await this.uniqueRel(e.rel, false, documentId);
    const rec: Rec = {
      documentId,
      path: localPath,
      remoteId: e.id,
      remotePath: e.rel,
      ...(this.c.caps.titles ? { syncedPath: localPath } : {}),
      contentHash: got.hash,
      baseHash: got.hash,
      versionNumber: 1,
      syncedVersion: 1,
      syncState: "synced",
      updatedAt: this.nowIso(),
      dirty: false,
      size: got.bytes.length,
    };
    if (e.etag !== undefined) rec.etag = e.etag;
    if (e.contentHash !== undefined) rec.remoteHash = e.contentHash;
    await this.c.local.writeFile(documentId, got.bytes);
    await this.save(rec);
    this.report.downloaded++;
    this.emit({ type, documentId, path: localPath, ...(detail ? { detail } : {}) });
  }

  // =========================================================================
  // PUSH
  // =========================================================================
  async push() {
    const done = new Set<string>();
    const waiting = new Set(this.idx.all().filter(needsUpload).map((r) => r.documentId));
    let sent = 0;
    if (waiting.size) this.progress({ direction: "up", done: sent, total: waiting.size });
    for (let round = 0; round < 3; round++) {
      const recs = this.idx
        .all()
        .filter((r) => !done.has(r.documentId))
        .sort((a, b) => a.path.localeCompare(b.path));
      if (!recs.length) break;
      for (const rec of recs) {
        done.add(rec.documentId);
        await this.pushRecord(rec);
        if (waiting.has(rec.documentId)) this.progress({ direction: "up", done: ++sent, total: waiting.size });
      }
    }
    if (this.quotaHit) await this.reportQuota();
  }

  private async pushRecord(rec: Rec) {
    if (rec.trashedAt) {
      if (!rec.remoteTrashed && hasRemoteIdentity(rec)) await this.guard(rec, rec.path, "push", () => this.trashRemote(rec));
      return;
    }
    if (this.quotaHit && (needsUpload(rec) || rec.remoteTrashed)) {
      // Over quota: stop uploading (§8.9.3); nothing is deleted, the queue is kept.
      if (rec.syncState !== "conflict") rec.syncState = "failed";
      rec.lastError = "quota_exceeded";
      await this.save(rec);
      return;
    }
    await this.guard(rec, rec.path, "push", () => this.pushOne(rec));
  }

  private async pushOne(rec: Rec) {
    if (rec.remoteTrashed) await this.restoreRemote(rec);
    if (hasRemote(rec) && rec.remotePath !== undefined && rec.path !== (rec.syncedPath ?? rec.remotePath)) await this.moveRemote(rec);
    if (needsUpload(rec)) await this.upload(rec);
  }

  /** The user trashed it in the app → provider trash, or `.freedomscan/trash/<date>/…`. */
  private async trashRemote(rec: Rec) {
    const ref = rec.remoteId ?? this.abs(rec.remotePath!);
    if (this.useProviderTrash()) {
      try {
        await this.c.provider.remove(ref);
      } catch (e) {
        if (!isSyncError(e, "not_found")) throw e;
      }
    } else {
      const day = this.nowIso().slice(0, 10);
      const target = await this.uniqueRemote(joinPath(this.c.paths.trash, day, rec.remotePath ?? rec.path));
      try {
        const moved = await this.c.provider.move(ref, target);
        rec.remoteTrashPath = moved.path;
        rec.remoteId = moved.id;
      } catch (e) {
        if (!isSyncError(e, "not_found")) throw e;
      }
    }
    rec.remoteTrashed = true;
    rec.trashOrigin ??= "local";
    delete rec.pendingOp;
    await this.save(rec);
  }

  private async uniqueRemote(absPath: string): Promise<string> {
    for (let n = 1; n < 1000; n++) {
      const cand = joinPath(dirname(absPath), numberedName(basename(absPath), n));
      if (!(await this.c.provider.stat(cand))) return cand;
    }
    throw new SyncError("conflict", `no free name for ${absPath}`);
  }

  /** Restored in the app after the remote copy went to the trash → bring it back (or re-upload). */
  private async restoreRemote(rec: Rec) {
    if (rec.remoteTrashPath) {
      try {
        const moved = await this.c.provider.move(rec.remoteId ?? rec.remoteTrashPath, this.abs(rec.path));
        rec.remoteId = moved.id;
        rec.remotePath = this.rel(moved.path) ?? rec.path;
        if (moved.etag !== undefined) rec.etag = moved.etag;
        rec.remoteTrashed = false;
        delete rec.remoteTrashPath;
        delete rec.trashOrigin;
        await this.save(rec);
        return;
      } catch (e) {
        if (!isSyncError(e, "not_found") && !isSyncError(e, "conflict")) throw e;
      }
    }
    if (!rec.remoteTrashPath && rec.remoteId !== undefined && this.c.provider.untrash) {
      try {
        const back = await this.c.provider.untrash(rec.remoteId);
        rec.remoteId = back.id;
        this.liesAt(rec, this.rel(back.path) ?? rec.path);
        rec.remoteTrashed = false;
        delete rec.trashOrigin;
        await this.save(rec);
        return; // changed there before it was deleted: the change feed tells
      } catch (e) {
        if (!isSyncError(e, "not_found")) throw e;
      }
    }
    // The provider can't say it, or has it no more → upload a fresh copy.
    clearRemote(rec);
    delete rec.trashOrigin;
    await this.save(rec);
  }

  /** Moved/renamed in the app → move the remote file (never overwrites; picks "name (2)" if taken). */
  private async moveRemote(rec: Rec) {
    const ref = rec.remoteId ?? this.abs(rec.remotePath!);
    let target = rec.path;
    let moved: RemoteEntry;
    try {
      moved = await this.c.provider.move(ref, this.abs(target));
    } catch (e) {
      if (isSyncError(e, "not_found")) {
        clearRemote(rec); // gone remotely → the upload below re-creates it
        await this.save(rec);
        return;
      }
      if (!isSyncError(e, "conflict")) throw e;
      target = await this.uniqueRel(target, true, rec.documentId);
      moved = await this.c.provider.move(ref, this.abs(target));
      rec.path = target;
    }
    rec.remoteId = moved.id;
    this.inPlace(rec, this.rel(moved.path) ?? target);
    if (moved.etag !== undefined) rec.etag = moved.etag;
    await this.save(rec);
  }

  private async upload(rec: Rec) {
    const bytes = await this.c.local.readFile(rec.documentId);
    if (!bytes) throw new SyncError("invalid", `local file missing for ${rec.path}`);
    const hash = await this.c.hash(bytes);
    rec.contentHash = hash;
    const max = this.c.caps.maxFileBytes;
    if (max !== undefined && bytes.length > max) {
      throw new SyncError("too_large", `${rec.path} is ${bytes.length} bytes; ${this.c.provider.kind} accepts at most ${max}`);
    }
    // Journal before touching the remote (crash safety).
    if (rec.syncState !== "conflict") rec.syncState = "syncing";
    rec.pendingOp = {
      op: "upload",
      startedAt: this.nowIso(),
      hash,
      ...(rec.pendingOp?.tempPath ? { tempPath: rec.pendingOp.tempPath } : {}),
    };
    await this.save(rec);
    const entry = hasRemote(rec) ? await this.uploadUpdate(rec, bytes, hash) : await this.uploadCreate(rec, bytes, hash);
    if (!entry) return; // the remote already had exactly this content — adopted
    await this.verifyUpload(entry, bytes);
    await this.commitUpload(rec, entry, hash, bytes.length);
  }

  private writeOpts(rec: Rec, extra: WriteOptions): WriteOptions {
    return { contentType: mimeTypeFor(rec.path), ...extra };
  }

  private async uploadUpdate(rec: Rec, bytes: Uint8Array, hash: string): Promise<RemoteEntry | null> {
    const target = this.abs(rec.remotePath ?? rec.path);
    if (!this.skipArchive.has(rec.documentId) && !this.c.caps.serverSideVersions) {
      const n = rec.syncedVersion ?? Math.max(1, rec.versionNumber - 1);
      await this.archive(rec.documentId, n, { ref: rec.remoteId ?? target, size: rec.size });
    }
    const opts = () =>
      this.writeOpts(rec, {
        ...(rec.etag !== undefined ? { ifMatch: rec.etag } : {}),
        ...(rec.remoteId !== undefined ? { id: rec.remoteId } : {}),
      });
    if (rec.etag !== undefined) {
      try {
        return await this.c.provider.write(target, bytes, opts());
      } catch (e) {
        if (!isSyncError(e, "conflict")) throw e;
      }
    }
    // The remote changed since our last look (or we cannot write conditionally): inspect it first.
    const cur = await this.current(rec);
    const curRel = cur ? this.rel(cur.path) : null;
    if (!cur || cur.kind !== "file" || curRel === null) {
      clearRemote(rec);
      await this.save(rec);
      return this.uploadCreate(rec, bytes, hash);
    }
    rec.remoteId = cur.id;
    if (rec.etag === undefined) delete rec.remoteHash; // force a content comparison below
    // dirty → conflict copy of the remote version
    if ((await this.applyKnown(rec, { ...cur, rel: curRel })) === "another") {
      clearRemote(rec); // the next pull brings the other one in; this one needs a place of its own
      await this.save(rec);
      return this.uploadCreate(rec, bytes, hash);
    }
    if (!rec.dirty) return null;
    return this.c.provider.write(this.abs(rec.remotePath ?? rec.path), bytes, opts());
  }

  private async uploadCreate(rec: Rec, bytes: Uint8Array, hash: string): Promise<RemoteEntry | null> {
    for (let attempt = 0; attempt < 4; attempt++) {
      const target = this.abs(rec.path);
      try {
        if (this.c.caps.atomicWrites === false) return await this.stagedCreate(rec, bytes, hash, target);
        return await this.c.provider.write(target, bytes, this.writeOpts(rec, { ifNoneMatch: "*" }));
      } catch (e) {
        if (!isSyncError(e, "conflict")) throw e;
      }
      const outcome = await this.resolveOccupied(rec, target, hash);
      if (outcome === "adopted") return null;
      if (outcome === "linked") return this.uploadUpdate(rec, bytes, hash);
      // "renamed" / "retry" → loop with rec.path
    }
    throw new SyncError("conflict", `could not place ${rec.path}`);
  }

  /** Non-atomic providers: upload to .freedomscan/tmp, verify, then move into place. */
  private async stagedCreate(rec: Rec, bytes: Uint8Array, hash: string, target: string): Promise<RemoteEntry> {
    const ext = extname(rec.path) || ".bin";
    const tmp = joinPath(this.c.paths.tmp, `${rec.documentId.replace(/[^A-Za-z0-9_-]/g, "_")}-${hash.slice(0, 16)}${ext}`);
    rec.pendingOp = { op: "upload", startedAt: rec.pendingOp?.startedAt ?? this.nowIso(), hash, tempPath: tmp };
    await this.save(rec);
    let staged = await this.c.provider.stat(tmp);
    let verified = false;
    if (staged && staged.size === bytes.length) {
      try {
        await this.verifyUpload(staged, bytes); // reuse a complete upload from before a crash
        verified = true;
      } catch {
        verified = false;
      }
    }
    if (!verified) {
      staged = await this.c.provider.write(tmp, bytes, this.writeOpts(rec, {}));
      await this.verifyUpload(staged, bytes);
    }
    return this.c.provider.move(staged!.id, target);
  }

  /** Something already exists where we want to create a file. Decide without overwriting it. */
  private async resolveOccupied(rec: Rec, target: string, hash: string): Promise<"adopted" | "linked" | "renamed" | "retry"> {
    const cur = await this.c.provider.stat(target);
    if (!cur) return "retry";
    const curRel = this.rel(cur.path);
    if (cur.kind !== "file" || curRel === null) {
      rec.path = await this.uniqueRel(rec.path, true, rec.documentId);
      await this.save(rec);
      return "renamed";
    }
    const up: Up = { ...cur, rel: curRel };
    const got = await this.download(up);
    if (got.hash === hash) {
      this.adopt(rec, up, hash, got.bytes.length);
      await this.save(rec);
      return "adopted";
    }
    const docId = isPdfName(cur.name) ? await this.readDocId(got.bytes) : null;
    if (docId === rec.documentId) {
      rec.remoteId = cur.id;
      this.inPlace(rec, curRel);
      await this.conflict(rec, up, got); // keep the remote version as a conflict copy
      return "linked";
    }
    rec.path = await this.uniqueRel(rec.path, true, rec.documentId); // a different document: never overwrite it
    await this.save(rec);
    return "renamed";
  }

  private async commitUpload(rec: Rec, entry: RemoteEntry, hash: string, size: number) {
    const fresh = await this.c.local.get(rec.documentId); // the app may have changed it meanwhile
    rec.remoteId = entry.id;
    this.inPlace(rec, this.rel(entry.path) ?? rec.path);
    if (entry.etag !== undefined) rec.etag = entry.etag;
    else delete rec.etag;
    if (entry.contentHash !== undefined) rec.remoteHash = entry.contentHash;
    else delete rec.remoteHash;
    rec.baseHash = hash;
    rec.syncedVersion = rec.versionNumber;
    rec.size = size;
    rec.dirty = false;
    rec.remoteTrashed = false;
    delete rec.pendingOp;
    delete rec.lastError;
    if (rec.syncState !== "conflict") rec.syncState = "synced";
    if (fresh) {
      if (fresh.contentHash !== hash) {
        // Edited during the upload: keep the newer local content queued.
        rec.contentHash = fresh.contentHash;
        rec.versionNumber = fresh.versionNumber;
        rec.dirty = true;
        if (rec.syncState !== "conflict") rec.syncState = "local";
      }
      const freshPath = toRelative(fresh.path);
      if (freshPath !== rec.path) rec.path = freshPath; // moved in the app meanwhile → pending move
      if (fresh.trashedAt && !rec.trashedAt) {
        rec.trashedAt = fresh.trashedAt;
        rec.trashOrigin = fresh.trashOrigin ?? "local";
      }
    }
    await this.save(rec);
    this.report.uploaded++;
    this.emit({ type: "uploaded", documentId: rec.documentId, path: rec.path });
  }

  /**
   * Archive a version as `.freedomscan/versions/<id>/<n>.pdf` without ever overwriting: an existing
   * file of the same size counts as already archived; otherwise the next free number is used.
   * Returns the version number used.
   */
  private async archive(docId: string, n: number, source: { bytes: Uint8Array } | { ref: string; size?: number }): Promise<number> {
    const { provider } = this.c;
    const size = "bytes" in source ? source.bytes.length : source.size;
    let num = Math.max(1, n);
    for (let attempt = 0; attempt < 6; attempt++) {
      const vp = versionPath(this.c.root, docId, num);
      const existing = await provider.stat(vp);
      if (existing) {
        if (size === undefined || existing.size === size) return num;
        num = (await this.maxArchivedVersion(docId)) + 1;
        continue;
      }
      try {
        if ("bytes" in source) {
          await provider.write(vp, source.bytes, { ifNoneMatch: "*", contentType: "application/pdf" });
        } else if (provider.copy) {
          await provider.copy(source.ref, vp);
        } else {
          await provider.write(vp, await provider.read(source.ref), { ifNoneMatch: "*", contentType: "application/pdf" });
        }
        this.retentionQueue.add(docId);
        return num;
      } catch (e) {
        if (!isSyncError(e, "conflict")) throw e;
      }
    }
    throw new SyncError("conflict", `could not archive a version of ${docId}`);
  }

  private async maxArchivedVersion(docId: string): Promise<number> {
    try {
      const entries = await this.c.provider.list(versionDir(this.c.root, docId));
      return entries.reduce((m, e) => Math.max(m, parseVersionFileName(e.name) ?? 0), 0);
    } catch (e) {
      if (isSyncError(e, "not_found")) return 0;
      throw e;
    }
  }

  private async reportQuota() {
    let detail = "storage full";
    try {
      const q = await this.c.provider.quota?.();
      if (q) detail = `storage full: ${q.usedBytes} of ${q.totalBytes ?? "?"} bytes used`;
    } catch {
      /* quota endpoint is optional */
    }
    const suggestions = await this.cleanupSuggestions();
    const pendingCount = this.idx.all().filter(needsUpload).length;
    this.emit({ type: "quota_exceeded", detail, suggestions, pendingCount });
  }

  /** Large files, duplicates and old versions (§8.9.3 cleanup suggestions). */
  async cleanupSuggestions(): Promise<CleanupSuggestion[]> {
    const live = this.idx.all().filter((r) => !r.trashedAt);
    const out: CleanupSuggestion[] = [];

    const large = live.filter((r) => (r.size ?? 0) > 0).sort((a, b) => (b.size ?? 0) - (a.size ?? 0)).slice(0, 10);
    if (large.length) {
      out.push({
        kind: "large_files",
        count: large.length,
        bytes: large.reduce((s, r) => s + (r.size ?? 0), 0),
        documentIds: large.map((r) => r.documentId),
        paths: large.map((r) => r.path),
      });
    }

    const groups = new Map<string, Rec[]>();
    for (const r of live) groups.set(r.contentHash, [...(groups.get(r.contentHash) ?? []), r]);
    const extra = [...groups.values()].filter((g) => g.length > 1).flatMap((g) => g.sort((a, b) => a.path.localeCompare(b.path)).slice(1));
    if (extra.length) {
      out.push({
        kind: "duplicates",
        count: extra.length,
        bytes: extra.reduce((s, r) => s + (r.size ?? 0), 0),
        documentIds: extra.map((r) => r.documentId),
        paths: extra.map((r) => r.path),
      });
    }

    try {
      const versions = (await walkTree((p) => this.c.provider.list(p), this.c.paths.versions)).filter((e) => e.kind === "file");
      if (versions.length) {
        out.push({
          kind: "old_versions",
          count: versions.length,
          bytes: versions.reduce((s, e) => s + e.size, 0),
          documentIds: [...new Set(versions.map((e) => basename(dirname(e.path))))],
          paths: versions.map((e) => this.rel(e.path) ?? e.path),
        });
      }
    } catch {
      /* listing is best effort */
    }
    return out;
  }

  // =========================================================================
  // HOUSEKEEPING
  // =========================================================================
  async housekeeping(sweep: boolean) {
    for (const id of this.retentionQueue) await this.guard(undefined, `versions/${id}`, "housekeeping", () => this.enforceRetention(id));
    for (const rec of this.idx.all()) {
      if (!rec.trashedAt) continue;
      if (!rec.remoteTrashed && hasRemoteIdentity(rec)) continue; // remote copy not in the trash yet
      const t = Date.parse(rec.trashedAt);
      await this.guard(undefined, rec.path, "housekeeping", async () => {
        if (!(await this.isOver(t))) return; // never before 30 days
        if (rec.remoteTrashPath) {
          try {
            await this.c.provider.remove(rec.remoteId ?? rec.remoteTrashPath);
          } catch (e) {
            if (!isSyncError(e, "not_found")) throw e;
          }
        }
        await this.c.local.delete(rec.documentId);
        this.idx.unset(rec.documentId);
      });
    }
    if (sweep) {
      await this.guard(undefined, ".freedomscan/trash", "housekeeping", () => this.sweepTrash());
      await this.guard(undefined, ".freedomscan/tmp", "housekeeping", () => this.sweepTmp());
    }
  }

  /** The drive's own clock, asked at most once in a pass. */
  private driveTime: Promise<number> | null = null;

  /**
   * The 30 days since `t` are over, by the clock of this device and by that of the drive. One that is years ahead
   * would empty the trash for everybody.
   */
  private async isOver(t: number): Promise<boolean> {
    const days = this.c.trashDays * DAY_MS;
    if (Number.isNaN(t) || t > this.c.now().getTime() - days) return false;
    if (this.c.caps.serverSideVersions) return true; // nothing of ours lies there
    this.driveTime ??= (async () => {
      const probe = joinPath(this.c.paths.tmp, "clock.txt");
      await this.c.provider.write(probe, new Uint8Array([10]), { contentType: "text/plain" });
      return Date.parse((await this.c.provider.stat(probe))?.modifiedAt ?? "");
    })();
    return t <= (await this.driveTime) - days;
  }

  private async enforceRetention(docId: string) {
    let entries: RemoteEntry[];
    try {
      entries = await this.c.provider.list(versionDir(this.c.root, docId));
    } catch (e) {
      if (isSyncError(e, "not_found")) return;
      throw e;
    }
    const versions = entries
      .filter((e) => e.kind === "file")
      .map((e) => ({ number: parseVersionFileName(e.name) ?? 0, createdAt: e.modifiedAt, entry: e }))
      .filter((v) => v.number > 0);
    const { drop } = applyRetention(versions, this.c.retention, this.c.now());
    for (const v of drop) {
      try {
        await this.c.provider.remove(v.entry.id);
      } catch (e) {
        if (!isSyncError(e, "not_found")) throw e;
      }
    }
  }

  /** `.freedomscan/trash/<YYYY-MM-DD>/` folders older than the retention → permanent delete. */
  private async sweepTrash() {
    let days: RemoteEntry[];
    try {
      days = await this.c.provider.list(this.c.paths.trash);
    } catch (e) {
      if (isSyncError(e, "not_found")) return;
      throw e;
    }
    for (const d of days) {
      const t = /^\d{4}-\d{2}-\d{2}$/.test(d.name) ? Date.parse(`${d.name}T23:59:59Z`) : Number.NaN;
      if (!(await this.isOver(t))) continue;
      const referenced = this.idx.all().some((r) => r.remoteTrashPath && normalizePath(r.remoteTrashPath).startsWith(`${d.path}/`) && !r.trashedAt);
      if (referenced) continue;
      await this.c.provider.remove(d.id);
    }
  }

  /** Staged uploads abandoned for more than a day (not referenced by a journal entry). */
  private async sweepTmp() {
    let files: RemoteEntry[];
    try {
      files = await this.c.provider.list(this.c.paths.tmp);
    } catch (e) {
      if (isSyncError(e, "not_found")) return;
      throw e;
    }
    const inUse = new Set(this.idx.all().map((r) => r.pendingOp?.tempPath).filter((p): p is string => !!p).map((p) => normalizePath(p)));
    const cutoff = this.c.now().getTime() - TMP_MAX_AGE_MS;
    for (const f of files) {
      const t = Date.parse(f.modifiedAt);
      if (inUse.has(normalizePath(f.path)) || Number.isNaN(t) || t > cutoff) continue;
      await this.c.provider.remove(f.id);
    }
  }
}
