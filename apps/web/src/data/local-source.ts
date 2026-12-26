import {
  ALWAYS_CREATED_FOLDERS,
  LIMITS,
  SENSITIVE_DOCUMENT_TYPES,
  TRASH_RETENTION_DAYS,
  USE_CASE_FOLDERS,
  reminderSpec,
  type DefaultFolderKey,
  type DefaultFolderSpec,
  type DocumentDetail,
  type DocumentSource,
  type DocumentSummary,
  type DocumentType,
  type Field,
  type FilingRule,
  type Folder,
  type LeadTime,
  type ListedReminder,
  type Locale,
  type Mistake,
  type Packet,
  type Page,
  type ProfileCard,
  type Reminder,
  type ReminderSpec,
  type RouteBody,
  type SearchHit,
  type SearchRequest,
  type SmartFolder,
  type UseCase,
  type VersionInfo,
} from "@freedomscan/schema";
import type { IndexedDocument, RuleSubject } from "@freedomscan/core";
import { AccountRequiredError, ApiRequestError, NotFoundError } from "../lib/errors.ts";
import { addDays, addMonths, isoDate } from "../lib/dates.ts";
import { newLocalId } from "../lib/id.ts";
import { keptHabits, type KeptHabits } from "./habits.ts";
import { chosen } from "./kept-list.ts";
import { PICTURE_REV } from "./pictures.ts";
import type { LocalStore } from "./store.ts";
import type { CreateDocumentInput, DataSource, DocumentPatch, DocumentQuery, MistakeOutcome, NewVersionInput, RouteQuery } from "./types.ts";
import { searchDocuments } from "./search.ts";

export const LOCAL_LIBRARY_ID = "local";

const DUPLICATES_REPAIRED = "repair:duplicateSeed";
const SAMPLES_REVISION_KEY = "samples:revision";
/** Bumped when the samples of seed.ts change: libraries that are there refresh the untouched ones. It stands here so that a visit doesn't load the samples only to compare a number. */
const SAMPLE_REVISION = 6;

/** Seeded records get stable ids so seeding twice overwrites instead of duplicating. */
export const systemFolderId = (key: DefaultFolderKey) => `sys_${key}`;
export const sampleDocumentId = (sampleKey: string) => `sample_${sampleKey}`;

/** What a document looks like in IndexedDB. */
export interface LocalDocRecord {
  id: string;
  folderId: string;
  title: string;
  type: DocumentType;
  documentDate: string | null;
  capturedAt: string;
  pages: number;
  sensitivity: "normal" | "sensitive";
  tags: string[];
  needsReview: boolean;
  versionNumber: number;
  sizeBytes: number;
  trashedAt: string | null;
  fields: Field[];
  versions: VersionInfo[];
  reminders: Reminder[];
  language?: string;
  typeConfidence?: number;
  text: { page: number; text: string }[];
  source: DocumentSource;
  sample?: string;
  /** Where it went when its owner signed in, and its id there. */
  movedTo?: MovedTo;
}

export interface MovedTo {
  /** The account that has it now. */
  where: string;
  id: string;
}

/** What somebody has kept in this browser, each kind by itself. */
export interface OwnThings {
  documents: DocumentSummary[];
  /** Their own folders, also those with nothing in them. */
  folders: Folder[];
  searches: SmartFolder[];
  cards: ProfileCard[];
  packets: Packet[];
  mistakes: Mistake[];
}

export interface LocalLabels {
  folderKey(key: DefaultFolderKey, year?: number): string;
  docType(type: DocumentType): string;
}

export interface LocalDataSourceOptions {
  store: LocalStore;
  locale: Locale;
  labels: LocalLabels;
  /** Use cases chosen at first run → which default folders exist (§7.3). */
  uses?: UseCase[];
  /** Seed sample documents on first open (default true). */
  seedSamples?: boolean;
  now?: () => Date;
  storageLabel?: string;
}

function bytesOf(data: Uint8Array | ArrayBuffer): Uint8Array {
  return data instanceof Uint8Array ? data : new Uint8Array(data);
}

async function blobBytes(blob: Blob): Promise<Uint8Array> {
  if (typeof blob.arrayBuffer === "function") return new Uint8Array(await blob.arrayBuffer());
  return new Uint8Array(await new Response(blob).arrayBuffer());
}

const fileKey = (id: string, version: number) => `${id}@${version}`;

/** The filing rules, one list among the small things. */
const RULES = "rules";
/** What a rule looks at, as on the server. */
const subjectOf = (d: Pick<LocalDocRecord, "type" | "title" | "folderId" | "fields" | "tags" | "text">): RuleSubject => ({ type: d.type, title: d.title, folderId: d.folderId, text: d.text.map((p) => p.text).join("\n"), fields: d.fields, tags: d.tags });

/** The document that came in and this many of its latest versions stay (§8.8.3), as on the phone. */
export const KEEP_VERSIONS = 20;

/**
 * Local mode (§8.20: no account needed when documents stay on this device). Everything lives in
 * this browser's IndexedDB; nothing is uploaded. Implements the same DataSource as the server.
 */
export class LocalDataSource implements DataSource {
  readonly kind = "local" as const;
  readonly storageLabel: string;
  private readonly store: LocalStore;
  private readonly opts: LocalDataSourceOptions;
  private readonly listeners = new Set<() => void>();
  private ready: Promise<void> | null = null;
  private now: () => Date;
  readonly habits: KeptHabits;
  beforeKeeping?: DataSource["beforeKeeping"];

  constructor(opts: LocalDataSourceOptions) {
    this.opts = opts;
    this.store = opts.store;
    this.habits = keptHabits(opts.store);
    this.now = opts.now ?? (() => new Date());
    this.storageLabel = opts.storageLabel ?? "This browser";
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  changed(): void {
    for (const l of this.listeners) l();
  }

  /**
   * Creates default folders (+ samples) the first time. Idempotent: everything seeding writes has
   * a deterministic id (system folders by key, samples by sample key), so two concurrent first
   * runs — React StrictMode mounting the provider twice, or two tabs opening a new library at
   * once — write the same records instead of two copies.
   *
   * Everything that reads waits for it, so nobody else has to: the pages stand while the samples are made.
   */
  init(): Promise<void> {
    this.ready ??= this.initOnce().catch((e: unknown) => {
      this.ready = null; // Whoever asks again gets another try.
      throw e;
    });
    return this.ready;
  }

  private async initOnce() {
    const seeded = await this.store.get<boolean>("meta", "initialized");
    if (seeded) {
      await this.upgradeLibrary();
      return;
    }
    const folders = await this.ensureDefaultFolders(this.opts.uses ?? []);
    // The library opens without samples too: those of some languages are files of their own, and a file can be missing.
    if (this.opts.seedSamples !== false) await this.seedSamples(folders).catch((e: unknown) => console.warn("No sample documents", e));
    await this.store.put("meta", DUPLICATES_REPAIRED, true);
    await this.store.put("meta", SAMPLES_REVISION_KEY, SAMPLE_REVISION);
    await this.store.put("meta", "initialized", true);
  }

  /** One-time fixes for libraries created by earlier versions. */
  private async upgradeLibrary() {
    if (!(await this.store.get<boolean>("meta", DUPLICATES_REPAIRED))) {
      await this.repairDuplicateSeed();
      await this.store.put("meta", DUPLICATES_REPAIRED, true);
    }
    if (this.opts.seedSamples === false) return;
    if (((await this.store.get<number>("meta", SAMPLES_REVISION_KEY)) ?? 1) < SAMPLE_REVISION) {
      try {
        await this.refreshSamples();
        await this.store.put("meta", SAMPLES_REVISION_KEY, SAMPLE_REVISION);
      } catch (e) {
        // They can wait for the next start.
        console.warn("The sample documents stay as they are", e);
      }
    }
  }

  /**
   * Earlier versions gave seeded folders and samples random ids, and a double first run created
   * everything twice. Merge duplicate folders (same system key, or same name under the same
   * parent — the folder dialog never allows that) and keep one copy of each sample.
   */
  private async repairDuplicateSeed() {
    const folders = await this.store.getAll<Folder>("folders");
    const depth = (f: Folder) => f.path.split("/").length;
    const ordered = [...folders].sort((a, b) => depth(a) - depth(b) || a.id.localeCompare(b.id));
    const canonical = new Map<string, string>(); // folder id → id it merges into
    const keep = new Map<string, Folder>(); // merge key → kept folder
    for (const f of ordered) {
      const parentId = f.parentId ? (canonical.get(f.parentId) ?? f.parentId) : null;
      const key = f.systemKey ? `sys:${f.systemKey}` : `${parentId ?? ""}\u0000${f.name.toLocaleLowerCase()}`;
      const kept = keep.get(key);
      if (kept && kept.id !== f.id) canonical.set(f.id, kept.id);
      else keep.set(key, { ...f, parentId });
    }
    const records = await this.store.getAll<LocalDocRecord>("documents");
    if (canonical.size) {
      for (const r of records) {
        const to = canonical.get(r.folderId);
        if (to) {
          r.folderId = to;
          await this.store.put("documents", r.id, r);
        }
      }
      for (const f of folders) {
        if (canonical.has(f.id)) await this.store.delete("folders", f.id);
        else if (f.parentId && canonical.has(f.parentId)) await this.store.put("folders", f.id, { ...f, parentId: canonical.get(f.parentId)! });
      }
    }
    const bySample = new Map<string, LocalDocRecord[]>();
    for (const r of records) if (r.sample) bySample.set(r.sample, [...(bySample.get(r.sample) ?? []), r]);
    for (const copies of bySample.values()) {
      if (copies.length < 2) continue;
      const [, ...extra] = [...copies].sort(
        (a, b) => Number(Boolean(a.trashedAt)) - Number(Boolean(b.trashedAt)) || b.versionNumber - a.versionNumber || a.id.localeCompare(b.id),
      );
      for (const r of extra) await this.purgeDocument(r.id, false);
    }
  }

  /**
   * Replaces samples nobody has touched with the current sample set (richer pages, tags and
   * titles in the library's language). Edited samples (new versions, confirmed fields, renamed)
   * are left alone.
   */
  private async refreshSamples() {
    const { buildSampleDocuments, formerSampleTitles, SAMPLE_TAG_SPELLINGS } = await import("./seed.ts");
    const named = { locale: this.opts.locale, labels: this.opts.labels };
    const build = async (now: Date) => new Map((await buildSampleDocuments({ now, ...named })).map((s) => [s.sampleKey, s]));
    const records = await this.store.getAll<LocalDocRecord>("documents");
    // Sample titles and dates are relative to the day the library was seeded: rebuild as of that day.
    let day = this.now();
    let fresh = await build(day);
    const probe = records.find((r) => r.sample && fresh.has(r.sample));
    if (probe) {
      const dayOf = (iso: string) => isoDate(new Date(iso));
      const days = Math.round((Date.parse(dayOf(probe.capturedAt)) - Date.parse(dayOf(fresh.get(probe.sample!)!.capturedAt))) / 86_400_000);
      if (days !== 0) fresh = await build((day = addDays(this.now(), days)));
    }
    const former = formerSampleTitles({ now: day, ...named });
    for (const r of records) {
      const s = r.sample ? fresh.get(r.sample) : undefined;
      if (!s) continue;
      const untouched =
        (r.title === s.title || r.title === former.get(s.sampleKey)) &&
        r.versionNumber === s.versions.length + 1 &&
        !r.fields.some((f) => f.confirmed) &&
        r.tags.every((t) => SAMPLE_TAG_SPELLINGS.has(t)) &&
        r.type === s.type;
      if (!untouched) continue;
      for (const v of r.versions) await this.store.put("files", fileKey(r.id, v.number), s.pdf);
      await this.store.delete("thumbnails", r.id);
      const versions = r.versions.map((v, i) =>
        i === 0 ? { ...v, ...(s.originalLabel ? { label: s.originalLabel } : {}) } : { ...v, reason: s.versions[i - 1]?.reason ?? v.reason, ...(s.versions[i - 1]?.label ? { label: s.versions[i - 1]!.label } : {}) },
      );
      await this.store.put("documents", r.id, {
        ...r,
        title: s.title,
        tags: s.tags,
        fields: s.fields,
        text: s.text,
        pages: s.text.length,
        sizeBytes: s.pdf.byteLength,
        language: s.language,
        source: { kind: "upload", originalFileName: s.fileName },
        reminders: r.reminders.map((x) => (x.title === r.title ? { ...x, title: s.title } : x)),
        versions,
      } satisfies LocalDocRecord);
    }
  }

  /** Creates the default folders for use cases chosen after the library was created (§7.3). */
  async applyUses(uses: UseCase[]): Promise<void> {
    const before = this.init();
    // Whoever reads meanwhile waits for these, too: a list that grows while somebody looks at it jumps.
    this.ready = before.then(() => this.ensureDefaultFolders(uses)).then(
      () => undefined,
      (e: unknown) => {
        this.ready = before;
        throw e;
      },
    );
    await this.ready;
    this.changed();
  }

  private async ensureDefaultFolders(uses: UseCase[]): Promise<Map<DefaultFolderKey, Folder>> {
    const specs: DefaultFolderSpec[] = [...ALWAYS_CREATED_FOLDERS, ...uses.flatMap((u) => USE_CASE_FOLDERS[u] ?? [])];
    const all = Object.values(USE_CASE_FOLDERS).flat();
    if (this.opts.seedSamples !== false) {
      // (without the file there are no samples, and no need for their folders)
      for (const key of await import("./seed.ts").then((m) => m.SAMPLE_FOLDER_KEYS, () => [])) {
        const spec = all.find((s) => s.key === key) ?? ALWAYS_CREATED_FOLDERS.find((s) => s.key === key) ?? { key };
        specs.push(spec);
      }
    }
    const byKey = new Map<DefaultFolderKey, Folder>();
    for (const f of await this.store.getAll<Folder>("folders")) if (f.systemKey) byKey.set(f.systemKey, f);
    const year = this.now().getFullYear();
    // Parents first.
    const ordered = [...specs.filter((s) => !s.parent), ...specs.filter((s) => s.parent)];
    for (const spec of ordered) {
      if (byKey.has(spec.key)) continue;
      const parent = spec.parent ? byKey.get(spec.parent) ?? null : null;
      if (spec.parent && !parent) {
        const parentSpec = all.find((s) => s.key === spec.parent);
        if (parentSpec) {
          const created = await this.createFolderRecord(this.opts.labels.folderKey(parentSpec.key, year), null, Boolean(parentSpec.sensitive), parentSpec.key, parentSpec.shared);
          byKey.set(parentSpec.key, created);
        }
      }
      const actualParent = spec.parent ? byKey.get(spec.parent) ?? null : null;
      const folder = await this.createFolderRecord(
        this.opts.labels.folderKey(spec.key, year),
        actualParent?.id ?? null,
        Boolean(spec.sensitive),
        spec.key,
        spec.shared,
      );
      byKey.set(spec.key, folder);
    }
    return byKey;
  }

  async defaultFolder(key: DefaultFolderKey, year: number): Promise<Folder> {
    await this.init();
    const specs: DefaultFolderSpec[] = [...ALWAYS_CREATED_FOLDERS, ...Object.values(USE_CASE_FOLDERS).flat()];
    const all = await this.store.getAll<Folder>("folders");
    let made = false;
    const place = async (k: DefaultFolderKey): Promise<Folder> => {
      const spec = specs.find((s) => s.key === k) ?? { key: k };
      const name = this.opts.labels.folderKey(k, year);
      const own = all.find((f) => f.systemKey === k && (!spec.isYear || f.name === name));
      if (own) return own;
      const parent = spec.parent ? await place(spec.parent) : null;
      const parentId = parent?.id ?? null;
      const same = all.find((f) => f.parentId === parentId && f.name.toLowerCase() === name.toLowerCase());
      if (same) return same;
      made = true;
      // One folder carries the key; those of other years are plain folders beside it.
      const taken = all.some((f) => f.systemKey === k);
      return this.createFolderRecord(name, parentId, Boolean(spec.sensitive), taken ? undefined : k, spec.shared, taken ? `${parentId}~${year}` : undefined);
    };
    const folder = await place(key);
    if (made) this.changed();
    return folder;
  }

  private async createFolderRecord(
    name: string,
    parentId: string | null,
    sensitive: boolean,
    systemKey?: DefaultFolderKey,
    shared?: boolean,
    id: string = systemKey ? systemFolderId(systemKey) : newLocalId(),
  ): Promise<Folder> {
    const parent = parentId ? await this.store.get<Folder>("folders", parentId) : null;
    const folder: Folder = {
      id,
      libraryId: LOCAL_LIBRARY_ID,
      parentId,
      name,
      path: parent ? `${parent.path}/${name}` : name,
      sensitive: sensitive || Boolean(parent?.sensitive),
      ...(systemKey ? { systemKey } : {}),
      ...(shared ? { shared } : {}),
    };
    await this.store.put("folders", folder.id, folder);
    return folder;
  }

  private async seedSamples(folders: Map<DefaultFolderKey, Folder>) {
    const { buildSampleDocuments, subfolderLabel } = await import("./seed.ts");
    const samples = await buildSampleDocuments({ now: this.now(), locale: this.opts.locale, labels: this.opts.labels });
    for (const s of samples) {
      let folder = folders.get(s.folderKey) ?? folders.get("inbox")!;
      if (s.subfolder) {
        const name = subfolderLabel(s.subfolder, this.opts.locale);
        const existing = (await this.store.getAll<Folder>("folders")).find((f) => f.parentId === folder.id && f.name === name);
        folder = existing ?? (await this.createFolderRecord(name, folder.id, folder.sensitive, undefined, undefined, `${folder.id}~${s.subfolder}`));
      }
      const id = sampleDocumentId(s.sampleKey);
      const versions: VersionInfo[] = [
        {
          number: 1,
          author: { kind: "user", device: s.sampleKey.startsWith("exam") ? "Web" : "iPhone" },
          createdAt: s.capturedAt,
          reason: undefined,
          ...(s.originalLabel ? { label: s.originalLabel } : {}),
        },
        ...s.versions.map((v, i) => ({
          number: i + 2,
          author: v.author,
          createdAt: addDays(this.now(), -v.daysAgo).toISOString(),
          reason: v.reason,
          parentNumber: i + 1,
          ...(v.label ? { label: v.label } : {}),
        })),
      ];
      const record: LocalDocRecord = {
        id,
        folderId: folder.id,
        title: s.title,
        type: s.type,
        documentDate: s.documentDate,
        capturedAt: s.capturedAt,
        pages: s.text.length,
        sensitivity: s.sensitive || folder.sensitive ? "sensitive" : "normal",
        tags: s.tags,
        needsReview: s.fields.some((f) => f.needsReview && !f.confirmed) || s.typeConfidence < 0.6,
        versionNumber: versions.length,
        sizeBytes: s.pdf.byteLength,
        trashedAt: null,
        fields: s.fields,
        versions,
        reminders: s.reminders.map((r, i) => this.materializeReminder(id, r, `${id}~r${i + 1}`)),
        language: s.language,
        typeConfidence: s.typeConfidence,
        text: s.text,
        source: { kind: "upload", originalFileName: s.fileName },
        sample: s.sampleKey,
      };
      for (const v of versions) await this.store.put("files", fileKey(id, v.number), s.pdf);
      await this.store.put("documents", id, record);
    }
  }

  private materializeReminder(
    documentId: string,
    r: { kind: Reminder["kind"]; fieldKey?: string; dueDate: string; leadTimes: LeadTime[]; enabled: boolean; title: string },
    id: string = newLocalId(),
  ): Reminder {
    return {
      id,
      documentId,
      kind: r.kind,
      title: r.title,
      ...(r.fieldKey ? { fieldKey: r.fieldKey } : {}),
      dueDate: r.dueDate,
      leadTimes: r.leadTimes,
      nextFireAt: this.nextFire(r.dueDate, r.leadTimes, r.enabled),
      enabled: r.enabled,
    };
  }

  /** Reminders follow the dates they come from. What was set on them stays, and so do those somebody made. `wanted`: the list as it is to be now. */
  private async remindersAfter(r: LocalDocRecord, next: LocalDocRecord, wanted?: ReminderSpec[]): Promise<Reminder[]> {
    const core = await import("@freedomscan/core");
    const before = r.reminders.map((x) => reminderSpec(x, r.title));
    const specs = core.remindersAfter({ ...r, reminders: before }, next, { now: this.now(), ...(wanted ? { wanted } : {}) });
    const was = core.matchReminders(specs, r.reminders, r.title);
    return specs.map((s, i) => this.materializeReminder(r.id, { ...s, title: s.title ?? next.title }, was[i]?.id));
  }

  /** Earliest lead time still in the future (local fallback for core.nextFireDate). */
  private nextFire(dueDate: string, leads: LeadTime[], enabled: boolean): string | null {
    if (!enabled) return null;
    const now = this.now();
    const [y, m, d] = dueDate.split("-").map(Number) as [number, number, number];
    const due = new Date(y, m - 1, d, 9, 0, 0);
    const times = leads
      .map((l) => (l.months ? addMonths(due, -l.months) : addDays(due, -(l.days ?? 0))))
      .filter((t) => t.getTime() > now.getTime())
      .sort((a, b) => a.getTime() - b.getTime());
    return times[0]?.toISOString() ?? null;
  }

  // ---------------------------------------------------------------------------- folders
  async listFolders(): Promise<Folder[]> {
    await this.init();
    const all = await this.store.getAll<Folder>("folders");
    return all.sort((a, b) => a.path.localeCompare(b.path, this.opts.locale));
  }

  /** The name as it goes into paths, if nothing here is called that yet. */
  private freeFolderName(raw: string, parentId: string | null, all: Folder[], self?: string): string {
    const name = raw.trim().replace(/[\\/:*?"<>|]/g, "-");
    if (!name) throw new Error("Folder name is empty");
    if (all.some((f) => f.id !== self && f.parentId === parentId && f.name.toLowerCase() === name.toLowerCase())) {
      throw new ApiRequestError(409, "conflict", "A folder with this name already exists here.", { reason: "name_taken" });
    }
    return name;
  }

  async createFolder(input: { name: string; parentId: string | null; sensitive?: boolean }): Promise<Folder> {
    const name = this.freeFolderName(input.name, input.parentId, await this.listFolders());
    const folder = await this.createFolderRecord(name, input.parentId, Boolean(input.sensitive));
    this.changed();
    return folder;
  }

  async updateFolder(id: string, patch: { name?: string; parentId?: string | null; sensitive?: boolean }): Promise<Folder> {
    const all = await this.listFolders();
    const folder = all.find((f) => f.id === id);
    if (!folder) throw new NotFoundError("Folder");
    const below = all.filter((f) => f.path.startsWith(`${folder.path}/`));
    const parentId = patch.parentId === undefined ? folder.parentId : patch.parentId;
    if (parentId === id || below.some((f) => f.id === parentId)) throw new ApiRequestError(400, "validation", "A folder can't be moved into itself.");
    const parent = all.find((f) => f.id === parentId);
    const name = this.freeFolderName(patch.name?.trim() || folder.name, parentId, all, id);
    const updated: Folder = {
      ...folder,
      name,
      parentId,
      path: parent ? `${parent.path}/${name}` : name,
      sensitive: Boolean(parent?.sensitive) || (patch.sensitive ?? folder.sensitive),
    };
    const hide = updated.sensitive && !folder.sensitive;
    await this.store.put("folders", id, updated);
    for (const f of below) await this.store.put("folders", f.id, { ...f, path: updated.path + f.path.slice(folder.path.length), sensitive: hide || f.sensitive });
    if (hide) {
      // Like a document that is moved into such a folder.
      const ids = new Set([id, ...below.map((f) => f.id)]);
      for (const r of await this.records(true)) if (ids.has(r.folderId) && r.sensitivity !== "sensitive") await this.store.put("documents", r.id, { ...r, sensitivity: "sensitive" });
    }
    this.changed();
    return updated;
  }

  async deleteFolder(id: string): Promise<{ moved: number }> {
    const all = await this.listFolders();
    const folder = all.find((f) => f.id === id);
    if (!folder) throw new NotFoundError("Folder");
    const gone = new Map(all.filter((f) => f.id === id || f.path.startsWith(`${folder.path}/`)).map((f) => [f.id, f]));
    if ([...gone.values()].some((f) => f.systemKey)) throw new ApiRequestError(409, "conflict", "Documents are filed into this folder automatically.", { reason: "folder_in_use" });
    const inbox = await this.defaultFolder("inbox", this.now().getFullYear());
    let moved = 0;
    for (const r of await this.records(true)) {
      const from = gone.get(r.folderId);
      if (!from) continue;
      // What was in the trash would come back there; what lay in a sensitive folder stays sensitive.
      await this.store.put("documents", r.id, { ...r, folderId: inbox.id, sensitivity: from.sensitive ? "sensitive" : r.sensitivity });
      if (!r.trashedAt) moved++;
    }
    for (const f of gone.keys()) await this.store.delete("folders", f);
    // A rule never files into a folder nobody chose: it waits for another one, or only adds its tags.
    const rules = await this.listRules();
    const left = rules.map((r) => {
      if (!gone.has(r.action.moveToFolderId ?? "")) return r;
      const { moveToFolderId: _gone, ...action } = r.action;
      return { ...r, action, enabled: r.enabled && Object.keys(action).length > 0 };
    });
    if (left.some((r, i) => r !== rules[i])) await this.store.put("meta", RULES, left);
    this.changed();
    return { moved };
  }

  // ---------------------------------------------------------------------------- documents
  private async records(includeTrashed = false): Promise<LocalDocRecord[]> {
    await this.init();
    const all = await this.store.getAll<LocalDocRecord>("documents");
    return includeTrashed ? all : all.filter((d) => !d.trashedAt);
  }

  private async record(id: string): Promise<LocalDocRecord> {
    await this.init();
    const r = await this.store.get<LocalDocRecord>("documents", id);
    if (!r) throw new NotFoundError("Document");
    return r;
  }

  private async folderMap(): Promise<Map<string, Folder>> {
    await this.init();
    return new Map((await this.store.getAll<Folder>("folders")).map((f) => [f.id, f]));
  }

  private toSummary(r: LocalDocRecord, folders: Map<string, Folder>): DocumentSummary {
    return {
      id: r.id,
      libraryId: LOCAL_LIBRARY_ID,
      folderId: r.folderId,
      folderPath: folders.get(r.folderId)?.path ?? "",
      title: r.title,
      type: r.type,
      documentDate: r.documentDate,
      capturedAt: r.capturedAt,
      pages: r.pages,
      sensitivity: r.sensitivity,
      tags: r.tags,
      needsReview: r.needsReview,
      syncState: "local",
      versionNumber: r.versionNumber,
      sizeBytes: r.sizeBytes,
      trashedAt: r.trashedAt,
    };
  }

  private toDetail(r: LocalDocRecord, folders: Map<string, Folder>): DocumentDetail {
    return {
      ...this.toSummary(r, folders),
      fields: r.fields,
      versions: r.versions,
      reminders: r.reminders,
      aiAccess: [],
      ...(r.language ? { language: r.language } : {}),
      ...(r.typeConfidence !== undefined ? { typeConfidence: r.typeConfidence } : {}),
      source: r.source,
    };
  }

  async allDocuments(q: Omit<DocumentQuery, "limit" | "cursor"> = {}): Promise<DocumentSummary[]> {
    const [records, folders] = await Promise.all([this.records(), this.folderMap()]);
    const root = q.folderId ? folders.get(q.folderId) : undefined;
    const within = q.folderId ? new Set([q.folderId, ...(root && q.includeSubfolders !== false ? [...folders.values()].filter((f) => f.path.startsWith(`${root.path}/`)).map((f) => f.id) : [])]) : null;
    return chosen(records.map((r) => this.toSummary(r, folders)), q, within, this.opts.locale);
  }

  async listDocuments(q: DocumentQuery = {}): Promise<Page<DocumentSummary>> {
    const list = await this.allDocuments(q);
    const offset = q.cursor ? Number(q.cursor) : 0;
    const end = offset + (q.limit ?? LIMITS.documentsAtOnce);
    return { items: list.slice(offset, end), nextCursor: end < list.length ? String(end) : null };
  }

  async getDocument(id: string): Promise<DocumentDetail> {
    const [r, folders] = await Promise.all([this.record(id), this.folderMap()]);
    return this.toDetail(r, folders);
  }

  async getDocumentFile(id: string, version?: number): Promise<Uint8Array> {
    const r = await this.record(id);
    const data = await this.store.get<Uint8Array | ArrayBuffer>("files", fileKey(id, version ?? r.versionNumber));
    if (!data) throw new NotFoundError("File");
    return bytesOf(data);
  }

  async getDocumentText(id: string): Promise<{ page: number; text: string }[]> {
    return (await this.record(id)).text;
  }

  async createDocument(given: CreateDocumentInput): Promise<DocumentDetail> {
    await this.beforeKeeping?.(given);
    await this.init();
    const folders = await this.folderMap();
    const input = given.filed ? given : await this.ruled(given, folders);
    const folder = folders.get(input.folderId);
    if (!folder) throw new NotFoundError("Folder");
    const id = newLocalId();
    const bytes = await blobBytes(input.file);
    const now = this.now().toISOString();
    const fields = input.fields ?? [];
    const sensitive = input.sensitivity === "sensitive" || folder.sensitive || SENSITIVE_DOCUMENT_TYPES.has(input.type);
    const record: LocalDocRecord = {
      id,
      folderId: input.folderId,
      title: input.title,
      type: input.type,
      documentDate: input.documentDate ?? null,
      capturedAt: input.capturedAt ?? now,
      pages: input.pages,
      sensitivity: sensitive ? "sensitive" : "normal",
      tags: input.tags ?? [],
      needsReview: input.needsReview ?? fields.some((f) => f.needsReview && !f.confirmed),
      versionNumber: 1,
      sizeBytes: bytes.byteLength,
      trashedAt: null,
      fields,
      versions: [{ number: 1, author: { kind: "user", device: "Web" }, createdAt: input.versionCreatedAt ?? now, ...(input.versionLabel ? { label: input.versionLabel } : {}) }],
      reminders: (input.reminders ?? []).map((r) => this.materializeReminder(id, { ...r, title: r.title || input.title })),
      ...(input.language ? { language: input.language } : {}),
      ...(input.typeConfidence !== undefined ? { typeConfidence: input.typeConfidence } : {}),
      text: input.text ?? [],
      source: input.source,
    };
    await this.store.put("files", fileKey(id, 1), bytes);
    await this.store.put("documents", id, record);
    this.changed();
    return this.toDetail(record, folders);
  }

  async updateDocument(id: string, patch: DocumentPatch): Promise<DocumentDetail> {
    const r = await this.record(id);
    const folders = await this.folderMap();
    const next: LocalDocRecord = { ...r };
    if (patch.title !== undefined) next.title = patch.title.trim() || r.title;
    if (patch.folderId !== undefined) {
      const folder = folders.get(patch.folderId);
      if (!folder) throw new NotFoundError("Folder");
      next.folderId = patch.folderId;
      if (folder.sensitive) next.sensitivity = "sensitive";
    }
    if (patch.tags !== undefined) next.tags = [...new Set(patch.tags.map((t) => t.trim()).filter(Boolean))];
    if (patch.type !== undefined) {
      next.type = patch.type;
      next.typeConfidence = 1;
    }
    if (patch.fields !== undefined) next.fields = patch.fields;
    if (patch.documentDate !== undefined) next.documentDate = patch.documentDate;
    if (patch.type !== undefined && SENSITIVE_DOCUMENT_TYPES.has(patch.type)) next.sensitivity = "sensitive";
    if (patch.sensitivity !== undefined) next.sensitivity = patch.sensitivity;
    if (patch.type !== undefined || patch.fields !== undefined || patch.reminders !== undefined) next.reminders = await this.remindersAfter(r, next, patch.reminders);
    // (those without words of their own carry the name of the document)
    else if (next.title !== r.title) next.reminders = r.reminders.map((x) => (x.title === r.title ? { ...x, title: next.title } : x));
    // Somebody who said that everything is right said so for good: another name or folder raises no new question.
    if (patch.needsReview !== undefined) next.needsReview = patch.needsReview;
    else if (patch.fields !== undefined || patch.type !== undefined) next.needsReview = next.fields.some((f) => f.needsReview && !f.confirmed) || (next.typeConfidence ?? 1) < 0.6;
    await this.store.put("documents", id, next);
    this.changed();
    return this.toDetail(next, folders);
  }

  async addVersion(id: string, input: NewVersionInput): Promise<DocumentDetail> {
    const r = await this.record(id);
    if (input.basedOn !== undefined && input.basedOn !== r.versionNumber) throw new ApiRequestError(409, "conflict", "This document has a newer version.", { currentVersion: r.versionNumber });
    const bytes = await blobBytes(input.file);
    const number = r.versionNumber + 1;
    const version: VersionInfo = {
      number,
      author: { kind: "user", device: "Web" },
      createdAt: input.createdAt ?? this.now().toISOString(),
      reason: input.reason,
      parentNumber: r.versionNumber,
      ...(input.label ? { label: input.label } : {}),
    };
    const all = [...r.versions, version];
    const versions = all.filter((_, i) => i === 0 || i >= all.length - KEEP_VERSIONS);
    const next: LocalDocRecord = {
      ...r,
      versionNumber: number,
      versions,
      sizeBytes: bytes.byteLength,
      ...(input.pages ? { pages: input.pages } : {}),
      ...(input.text ? { text: input.text } : {}),
    };
    await this.store.put("files", fileKey(id, number), bytes);
    await this.store.put("documents", id, next);
    for (const v of all) if (!versions.includes(v)) await this.store.delete("files", fileKey(id, v.number));
    this.changed();
    return this.toDetail(next, await this.folderMap());
  }

  /** Restoring creates a new version (§8.8.3) — nothing is overwritten. */
  async restoreVersion(id: string, number: number): Promise<DocumentDetail> {
    const bytes = await this.getDocumentFile(id, number);
    const r = await this.record(id);
    const old = r.versions.find((v) => v.number === number);
    return this.addVersion(id, { file: new Blob([bytes as BlobPart]), reason: `Restored version ${number}`, ...(old?.label ? { label: old.label } : {}) });
  }

  async trashDocument(id: string): Promise<{ trashedAt: string }> {
    const r = await this.record(id);
    const trashedAt = this.now().toISOString();
    await this.store.put("documents", id, { ...r, trashedAt });
    this.changed();
    return { trashedAt };
  }

  async restoreDocument(id: string): Promise<DocumentSummary> {
    const r = await this.record(id);
    const next = { ...r, trashedAt: null };
    await this.store.put("documents", id, next);
    this.changed();
    return this.toSummary(next, await this.folderMap());
  }

  async listTrash(): Promise<DocumentSummary[]> {
    const all = await this.records(true);
    const folders = await this.folderMap();
    const cutoff = addDays(this.now(), -TRASH_RETENTION_DAYS).toISOString();
    const out: DocumentSummary[] = [];
    for (const r of all) {
      if (!r.trashedAt) continue;
      if (r.trashedAt < cutoff) {
        await this.purgeDocument(r.id, false);
        continue;
      }
      out.push(this.toSummary(r, folders));
    }
    return out.sort((a, b) => (b.trashedAt ?? "").localeCompare(a.trashedAt ?? ""));
  }

  async purgeDocument(id: string, notify = true): Promise<void> {
    const r = await this.store.get<LocalDocRecord>("documents", id);
    if (!r) return;
    for (const v of r.versions) await this.store.delete("files", fileKey(id, v.number));
    await this.store.delete("thumbnails", id);
    await this.store.delete("documents", id);
    if (notify) this.changed();
  }

  async batch(input: RouteBody<"POST /v1/documents/batch">, onDone?: (count: number) => void): Promise<{ ok: number; failed: string[] }> {
    let ok = 0;
    const failed: string[] = [];
    for (const [i, id] of input.ids.entries()) {
      if (i && i % 100 === 0) onDone?.(i);
      try {
        const r = await this.record(id);
        if (input.action === "move" && input.folderId) await this.updateDocument(id, { folderId: input.folderId });
        else if (input.action === "tag") {
          const add = input.addTags ?? [];
          const remove = new Set(input.removeTags ?? []);
          await this.updateDocument(id, { tags: [...r.tags.filter((t) => !remove.has(t)), ...add] });
        } else if (input.action === "delete") await this.trashDocument(id);
        else if (input.action === "restore") await this.restoreDocument(id);
        else if (input.action === "purge") {
          if (!r.trashedAt) throw new NotFoundError("Document in the trash");
          await this.purgeDocument(id);
        }
        else if (input.action === "reprocess") await this.updateDocument(id, {});
        ok++;
      } catch {
        failed.push(id);
      }
    }
    this.changed();
    return { ok, failed };
  }

  async listTags(): Promise<{ name: string; count: number }[]> {
    const counts = new Map<string, number>();
    for (const r of await this.records()) for (const t of r.tags) counts.set(t, (counts.get(t) ?? 0) + 1);
    return [...counts.entries()].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  }

  // ---------------------------------------------------------------------------- search
  async searchAll(q: string): Promise<DocumentSummary[]> {
    return (await this.search({ q, limit: Infinity })).hits.map((h) => h.document);
  }

  async search(req: SearchRequest): Promise<{ hits: SearchHit[]; nextCursor: string | null; total: number }> {
    const [records, folders] = await Promise.all([this.records(), this.folderMap()]);
    const indexed: (IndexedDocument & { capturedAt: string })[] = records.map((r) => ({
      id: r.id,
      title: r.title,
      type: r.type,
      folder: folders.get(r.folderId)?.path ?? "",
      tags: r.tags,
      documentDate: r.documentDate,
      capturedAt: r.capturedAt,
      fields: r.fields,
      pages: r.text,
    }));
    const folderPrefix = req.folderId ? folders.get(req.folderId)?.path : undefined;
    const found = await searchDocuments(indexed, req.q, { semantic: req.semantic, limit: Infinity, folderPrefix, types: req.types, locale: this.opts.locale });
    const byId = new Map(records.map((r) => [r.id, r]));
    const all = found.filter((h) => byId.has(h.id));
    const offset = req.cursor ? Number(req.cursor) : 0;
    const end = offset + (req.limit ?? 50);
    return {
      hits: all.slice(offset, end).map((h) => ({ document: this.toSummary(byId.get(h.id)!, folders), snippets: h.snippets, score: h.score })),
      nextCursor: end < all.length ? String(end) : null,
      total: all.length,
    };
  }

  async listSmartFolders(): Promise<SmartFolder[]> {
    await this.init();
    return (await this.store.getAll<SmartFolder>("smartFolders")).sort((a, b) => a.name.localeCompare(b.name));
  }

  async createSmartFolder(input: { name: string; query: string }): Promise<SmartFolder> {
    const sf: SmartFolder = { id: newLocalId(), name: input.name.trim() || input.query, query: input.query, createdAt: this.now().toISOString() };
    await this.store.put("smartFolders", sf.id, sf);
    this.changed();
    return sf;
  }

  async deleteSmartFolder(id: string): Promise<void> {
    await this.store.delete("smartFolders", id);
    this.changed();
  }

  // ---------------------------------------------------------------------------- filing rules (§8.8.5)
  async listRules(): Promise<FilingRule[]> {
    await this.init();
    const rules = (await this.store.get<FilingRule[]>("meta", RULES)) ?? [];
    return rules.sort((a, b) => a.order - b.order);
  }

  async saveRules(rules: readonly FilingRule[]): Promise<void> {
    await this.init();
    await this.store.put("meta", RULES, rules.map((r, order) => ({ ...r, order })));
    this.changed();
  }

  async matchRules(rules: readonly FilingRule[]): Promise<DocumentSummary[][]> {
    if (!rules.length) return [];
    const [core, records, folders] = await Promise.all([import("@freedomscan/core"), this.records(), this.folderMap()]);
    const papers = records.map((r) => ({ subject: subjectOf(r), doc: this.toSummary(r, folders) }));
    return rules.map((rule) => papers.filter((p) => core.ruleMatches(p.subject, rule)).map((p) => p.doc));
  }

  async readDocuments(): Promise<DocumentDetail[]> {
    const [records, folders] = await Promise.all([this.records(), this.folderMap()]);
    return records.sort((a, b) => b.capturedAt.localeCompare(a.capturedAt)).map((r) => this.toDetail(r, folders));
  }

  /** A new document where the rules want it. */
  private async ruled(input: CreateDocumentInput, folders: Map<string, Folder>): Promise<CreateDocumentInput> {
    const rules = await this.listRules();
    if (!rules.some((r) => r.enabled)) return input;
    const { applyRule, evaluateRules } = await import("@freedomscan/core");
    const rule = evaluateRules(subjectOf({ ...input, fields: input.fields ?? [], tags: input.tags ?? [], text: input.text ?? [] }), rules);
    return rule ? applyRule(input, rule, (id) => folders.has(id)) : input;
  }

  // ---------------------------------------------------------------------------- reminders
  async listReminders(withinDays?: number): Promise<ListedReminder[]> {
    const today = isoDate(this.now());
    const until = withinDays === undefined ? null : isoDate(addDays(this.now(), withinDays));
    const out: ListedReminder[] = [];
    for (const r of await this.records()) {
      for (const rem of r.reminders) {
        if (until === null || ((rem.dueDate >= today || rem.kind === "mistake_review") && rem.dueDate <= until)) out.push({ ...rem, documentTitle: r.title, documentType: r.type });
      }
    }
    return out.sort((a, b) => a.dueDate.localeCompare(b.dueDate));
  }

  async updateReminder(id: string, patch: Partial<Pick<Reminder, "enabled" | "leadTimes" | "dueDate">>): Promise<Reminder> {
    for (const r of await this.records(true)) {
      const idx = r.reminders.findIndex((x) => x.id === id);
      if (idx < 0) continue;
      const cur = r.reminders[idx]!;
      const merged = { ...cur, ...patch };
      const updated: Reminder = { ...merged, nextFireAt: this.nextFire(merged.dueDate, merged.leadTimes, merged.enabled) };
      const reminders = [...r.reminders];
      reminders[idx] = updated;
      await this.store.put("documents", r.id, { ...r, reminders });
      this.changed();
      return updated;
    }
    throw new NotFoundError("Reminder");
  }

  // ---------------------------------------------------------------------------- packets (§8.13)
  async listPackets(): Promise<Packet[]> {
    await this.init();
    return (await this.store.getAll<Packet>("packets")).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  async getPacket(id: string): Promise<Packet> {
    const p = await this.store.get<Packet>("packets", id);
    if (!p) throw new NotFoundError("Packet");
    return p;
  }

  private async matchItems(templateId: string) {
    const regions = await import("@freedomscan/regions");
    const core = await import("@freedomscan/core");
    const template = regions.getPacketTemplate(templateId);
    if (!template) throw new NotFoundError("Packet template");
    const docs = (await this.records()).map((r) => ({ id: r.id, type: r.type, title: r.title, documentDate: r.documentDate, fields: r.fields }));
    const items = core.matchPacket(template, docs, { now: this.now() });
    return { template, items };
  }

  async createPacket(input: RouteBody<"POST /v1/packets">): Promise<Packet> {
    if (!("templateId" in input)) throw new AccountRequiredError("Creating a packet from a sentence");
    const { template, items } = await this.matchItems(input.templateId);
    const now = this.now().toISOString();
    const packet: Packet = {
      id: newLocalId(),
      title: template.title,
      templateId: template.id,
      items,
      ...(template.destinationPresetId ? { destinationPresetId: template.destinationPresetId } : {}),
      outputs: [],
      createdAt: now,
      updatedAt: now,
    };
    await this.store.put("packets", packet.id, packet);
    this.changed();
    return packet;
  }

  async refreshPacket(id: string): Promise<Packet> {
    const p = await this.getPacket(id);
    if (!p.templateId) return p;
    const { items } = await this.matchItems(p.templateId);
    const next = { ...p, items, updatedAt: this.now().toISOString() };
    await this.store.put("packets", id, next);
    this.changed();
    return next;
  }

  async deletePacket(id: string): Promise<void> {
    await this.store.delete("packets", id);
    this.changed();
  }

  // ---------------------------------------------------------------------------- profile cards (§8.14)
  // --- Mistake book: kept as one list in the meta store (small, local only) --------------
  private async mistakes(): Promise<Mistake[]> {
    await this.init();
    return (await this.store.get<Mistake[]>("meta", "mistakes")) ?? [];
  }

  async listMistakes(query: RouteQuery<"GET /v1/mistakes"> = {}): Promise<Mistake[]> {
    let list = await this.mistakes();
    if (query.subject) list = list.filter((m) => m.subject === query.subject);
    if (query.due) {
      const core = await import("@freedomscan/core");
      list = core.dueMistakes(list, isoDate(this.now()));
    }
    return [...list].sort((a, b) => (a.nextReviewDate ?? "9999").localeCompare(b.nextReviewDate ?? "9999") || b.createdAt.localeCompare(a.createdAt));
  }

  async createMistake(input: RouteBody<"POST /v1/mistakes">): Promise<Mistake> {
    const core = await import("@freedomscan/core");
    const mistake: Mistake = { ...core.newMistakeSchedule(this.now()), createdAt: this.now().toISOString(), ...input, id: newLocalId() };
    await this.store.put("meta", "mistakes", [...(await this.mistakes()), mistake]);
    this.changed();
    return mistake;
  }

  async reviewMistake(id: string, outcome: MistakeOutcome): Promise<Mistake> {
    const core = await import("@freedomscan/core");
    const list = await this.mistakes();
    const i = list.findIndex((m) => m.id === id);
    if (i < 0) throw new NotFoundError("Mistake");
    const next: Mistake = { ...list[i]!, ...core.scheduleReview(list[i]!, outcome, this.now()) };
    list[i] = next;
    await this.store.put("meta", "mistakes", list);
    this.changed();
    return next;
  }

  async deleteMistake(id: string): Promise<void> {
    await this.store.put("meta", "mistakes", (await this.mistakes()).filter((m) => m.id !== id));
    this.changed();
  }

  async listProfileCards(): Promise<ProfileCard[]> {
    await this.init();
    return this.store.getAll<ProfileCard>("profileCards");
  }

  async createProfileCard(input: Omit<ProfileCard, "id" | "updatedAt">): Promise<ProfileCard> {
    const card: ProfileCard = { ...input, id: newLocalId(), updatedAt: this.now().toISOString() };
    await this.store.put("profileCards", card.id, card);
    this.changed();
    return card;
  }

  async updateProfileCard(id: string, patch: Partial<Omit<ProfileCard, "id">>): Promise<ProfileCard> {
    const card = await this.store.get<ProfileCard>("profileCards", id);
    if (!card) throw new NotFoundError("Profile card");
    const next = { ...card, ...patch, id, updatedAt: this.now().toISOString() };
    await this.store.put("profileCards", id, next);
    this.changed();
    return next;
  }

  async deleteProfileCard(id: string): Promise<void> {
    await this.store.delete("profileCards", id);
    this.changed();
  }

  async thumbnail(doc: DocumentSummary): Promise<Uint8Array | null | undefined> {
    const hit = await this.store.get<{ version: number; bytes: Uint8Array | null; rev?: number }>("thumbnails", doc.id);
    return hit?.version === doc.versionNumber && hit.rev === PICTURE_REV ? hit.bytes && bytesOf(hit.bytes) : undefined;
  }

  async saveThumbnail(doc: DocumentSummary, picture: Uint8Array | null): Promise<void> {
    await this.store.put("thumbnails", doc.id, { version: doc.versionNumber, bytes: picture, rev: PICTURE_REV });
  }

  // ---------------------------------------------------------------------------- local-only helpers

  /** Moves every sample document to Trash ("Remove samples" on Home). */
  async trashSamples(): Promise<number> {
    let n = 0;
    for (const r of await this.records()) {
      if (r.sample) {
        await this.store.put("documents", r.id, { ...r, trashedAt: this.now().toISOString() });
        n++;
      }
    }
    this.changed();
    return n;
  }

  async hasSamples(): Promise<boolean> {
    return (await this.records()).some((r) => r.sample);
  }

  /** Without the samples: what somebody has put here. The oldest first. */
  async ownDocuments(): Promise<DocumentSummary[]> {
    const folders = await this.folderMap();
    return (await this.records()).filter((r) => !r.sample).sort((a, b) => a.capturedAt.localeCompare(b.capturedAt)).map((r) => this.toSummary(r, folders));
  }

  /**
   * All that somebody could take along to the account `where`. The samples are left out, and what is only about them: a
   * card that was filled from sample papers, the questions of a sample exam.
   */
  async own(where: string): Promise<OwnThings> {
    const [documents, folders, searches, cards, packets, mistakes] = await Promise.all([this.ownDocuments(), this.listFolders(), this.listSmartFolders(), this.listProfileCards(), this.listPackets(), this.mistakes()]);
    const known = new Map((await this.records(true)).map((r) => [r.id, r]));
    const isSample = (id: string | undefined) => id !== undefined && (known.get(id)?.sample !== undefined || id.startsWith(sampleDocumentId("")));
    // A question is a frame on a page: it goes where its paper goes, or has gone.
    const reaches = (r: LocalDocRecord | undefined) => r !== undefined && !r.sample && (!r.trashedAt || r.movedTo?.where === where);
    return {
      documents,
      // (folders of a year and those of the samples are made from their parent, and again when something goes into them)
      folders: folders.filter((f) => !f.systemKey && !f.id.includes("~")),
      searches,
      cards: cards.filter((c) => !c.values.length || !c.values.every((v) => isSample(v.sourceDocumentId))),
      packets,
      mistakes: mistakes.filter((m) => reaches(known.get(m.documentId))),
    };
  }

  /** The documents that have gone to the account `where` already: their id here, their id there. */
  async gone(where: string): Promise<Map<string, string>> {
    return new Map((await this.records(true)).flatMap((r) => (r.movedTo?.where === where ? [[r.id, r.movedTo.id] as const] : [])));
  }

  /** It lives elsewhere from now on. Here it lies in the trash for 30 days, and what is about it finds out where it went. */
  async leave(id: string, movedTo: MovedTo): Promise<void> {
    await this.store.put("documents", id, { ...(await this.record(id)), trashedAt: this.now().toISOString(), movedTo });
    this.changed();
  }
}

/** The reminders a document's dates call for. `before`: those it has; what was set on them stays. */
export async function generateRemindersFor(type: DocumentType, fields: Field[], documentDate: string | null, before: Reminder[] = []) {
  const core = await import("@freedomscan/core");
  return core.generateReminders({ type, fields, documentDate }, { before });
}
