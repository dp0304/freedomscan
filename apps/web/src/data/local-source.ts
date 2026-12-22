import {
  ALWAYS_CREATED_FOLDERS,
  SENSITIVE_DOCUMENT_TYPES,
  TRASH_RETENTION_DAYS,
  USE_CASE_FOLDERS,
  type DefaultFolderKey,
  type DefaultFolderSpec,
  type DocumentDetail,
  type DocumentSource,
  type DocumentSummary,
  type DocumentType,
  type Field,
  type Folder,
  type LeadTime,
  type Locale,
  type Mistake,
  type Packet,
  type Page,
  type ProfileCard,
  type Reminder,
  type RouteBody,
  type SearchHit,
  type SearchRequest,
  type SmartFolder,
  type UseCase,
  type VersionInfo,
} from "@freedomscan/schema";
import type { IndexedDocument } from "@freedomscan/core";
import { AccountRequiredError, NotFoundError, callLib, tryLib } from "../lib/errors.ts";
import { addDays, addMonths, isoDate } from "../lib/dates.ts";
import { newLocalId } from "../lib/id.ts";
import type { LocalStore } from "./store.ts";
import type { CreateDocumentInput, DataSource, DocumentPatch, DocumentQuery, MistakeOutcome, NewVersionInput, RouteQuery } from "./types.ts";
import { searchDocuments } from "./search.ts";

export const LOCAL_LIBRARY_ID = "local";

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

  constructor(opts: LocalDataSourceOptions) {
    this.opts = opts;
    this.store = opts.store;
    this.now = opts.now ?? (() => new Date());
    this.storageLabel = opts.storageLabel ?? "This browser";
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emit() {
    for (const l of this.listeners) l();
  }

  /** Creates default folders (+ samples) the first time. Idempotent. */
  init(): Promise<void> {
    this.ready ??= this.initOnce();
    return this.ready;
  }

  private async initOnce() {
    const seeded = await this.store.get<boolean>("meta", "initialized");
    if (seeded) return;
    const folders = await this.ensureDefaultFolders(this.opts.uses ?? []);
    if (this.opts.seedSamples !== false) await this.seedSamples(folders);
    await this.store.put("meta", "initialized", true);
  }

  /** Creates the default folders for use cases chosen after the library was created (§7.3). */
  async applyUses(uses: UseCase[]): Promise<void> {
    await this.init();
    await this.ensureDefaultFolders(uses);
    this.emit();
  }

  private async ensureDefaultFolders(uses: UseCase[]): Promise<Map<DefaultFolderKey, Folder>> {
    const { SAMPLE_FOLDER_KEYS } = await import("./seed.ts");
    const specs: DefaultFolderSpec[] = [...ALWAYS_CREATED_FOLDERS, ...uses.flatMap((u) => USE_CASE_FOLDERS[u] ?? [])];
    const all = Object.values(USE_CASE_FOLDERS).flat();
    if (this.opts.seedSamples !== false) {
      for (const key of SAMPLE_FOLDER_KEYS) {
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

  private async createFolderRecord(name: string, parentId: string | null, sensitive: boolean, systemKey?: DefaultFolderKey, shared?: boolean): Promise<Folder> {
    const parent = parentId ? await this.store.get<Folder>("folders", parentId) : null;
    const folder: Folder = {
      id: newLocalId(),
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
    const samples = buildSampleDocuments({ now: this.now(), locale: this.opts.locale, labels: this.opts.labels });
    for (const s of samples) {
      let folder = folders.get(s.folderKey) ?? folders.get("inbox")!;
      if (s.subfolder) {
        const name = subfolderLabel(s.subfolder, this.opts.locale);
        const existing = (await this.store.getAll<Folder>("folders")).find((f) => f.parentId === folder.id && f.name === name);
        folder = existing ?? (await this.createFolderRecord(name, folder.id, folder.sensitive));
      }
      const id = newLocalId(new Date(s.capturedAt).getTime());
      const created = this.now().toISOString();
      const versions: VersionInfo[] = [
        {
          number: 1,
          author: { kind: "user", device: s.sampleKey.startsWith("exam") ? "Web" : "iPhone" },
          createdAt: s.capturedAt,
          reason: undefined,
          ...(s.type === "exam_paper" ? { label: "Original" } : {}),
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
        reminders: s.reminders.map((r) => this.materializeReminder(id, r)),
        language: "en",
        typeConfidence: s.typeConfidence,
        text: s.text,
        source: { kind: "upload", originalFileName: `${s.sampleKey}.pdf` },
        sample: s.sampleKey,
      };
      for (const v of versions) await this.store.put("files", fileKey(id, v.number), s.pdf);
      await this.store.put("documents", id, record);
      void created;
    }
  }

  private materializeReminder(documentId: string, r: { kind: Reminder["kind"]; fieldKey?: string; dueDate: string; leadTimes: LeadTime[]; enabled: boolean; title: string }): Reminder {
    return {
      id: newLocalId(),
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

  async createFolder(input: { name: string; parentId: string | null; sensitive?: boolean }): Promise<Folder> {
    await this.init();
    const name = input.name.trim().replace(/[\\/:*?"<>|]/g, "-");
    if (!name) throw new Error("Folder name is empty");
    const siblings = (await this.store.getAll<Folder>("folders")).filter((f) => f.parentId === input.parentId);
    if (siblings.some((f) => f.name.toLowerCase() === name.toLowerCase())) throw new Error(`A folder named “${name}” already exists here`);
    const folder = await this.createFolderRecord(name, input.parentId, Boolean(input.sensitive));
    this.emit();
    return folder;
  }

  async updateFolder(id: string, patch: { name?: string; parentId?: string | null; sensitive?: boolean }): Promise<Folder> {
    const folder = await this.store.get<Folder>("folders", id);
    if (!folder) throw new NotFoundError("Folder");
    const all = await this.store.getAll<Folder>("folders");
    const parentId = patch.parentId === undefined ? folder.parentId : patch.parentId;
    const parent = parentId ? all.find((f) => f.id === parentId) : null;
    const name = patch.name?.trim() || folder.name;
    const oldPath = folder.path;
    const updated: Folder = {
      ...folder,
      name,
      parentId,
      path: parent ? `${parent.path}/${name}` : name,
      sensitive: patch.sensitive ?? folder.sensitive,
    };
    await this.store.put("folders", id, updated);
    for (const f of all) {
      if (f.id !== id && f.path.startsWith(`${oldPath}/`)) {
        await this.store.put("folders", f.id, { ...f, path: updated.path + f.path.slice(oldPath.length) });
      }
    }
    this.emit();
    return updated;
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
    };
  }

  async listDocuments(q: DocumentQuery = {}): Promise<Page<DocumentSummary>> {
    const [records, folders] = await Promise.all([this.records(), this.folderMap()]);
    let list = records;
    if (q.folderId) {
      const root = folders.get(q.folderId);
      list = list.filter((r) => {
        if (r.folderId === q.folderId) return true;
        if (q.includeSubfolders === false || !root) return false;
        return (folders.get(r.folderId)?.path ?? "").startsWith(`${root.path}/`);
      });
    }
    if (q.tag) list = list.filter((r) => r.tags.includes(q.tag!));
    if (q.type) list = list.filter((r) => r.type === q.type);
    if (q.needsReview !== undefined) list = list.filter((r) => r.needsReview === q.needsReview);
    if (q.sensitive !== undefined) list = list.filter((r) => (r.sensitivity === "sensitive") === q.sensitive);
    const sort = q.sort ?? "document_date";
    list = [...list].sort((a, b) => {
      if (sort === "title") return a.title.localeCompare(b.title, this.opts.locale, { numeric: true });
      const ka = sort === "captured_at" ? a.capturedAt : (a.documentDate ?? a.capturedAt.slice(0, 10));
      const kb = sort === "captured_at" ? b.capturedAt : (b.documentDate ?? b.capturedAt.slice(0, 10));
      return kb.localeCompare(ka) || b.capturedAt.localeCompare(a.capturedAt);
    });
    const offset = q.cursor ? Number(q.cursor) : 0;
    const limit = q.limit ?? 200;
    const page = list.slice(offset, offset + limit);
    return {
      items: page.map((r) => this.toSummary(r, folders)),
      nextCursor: offset + limit < list.length ? String(offset + limit) : null,
    };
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

  async createDocument(input: CreateDocumentInput): Promise<DocumentDetail> {
    await this.init();
    const folders = await this.folderMap();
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
      capturedAt: now,
      pages: input.pages,
      sensitivity: sensitive ? "sensitive" : "normal",
      tags: input.tags ?? [],
      needsReview: input.needsReview ?? fields.some((f) => f.needsReview && !f.confirmed),
      versionNumber: 1,
      sizeBytes: bytes.byteLength,
      trashedAt: null,
      fields,
      versions: [{ number: 1, author: { kind: "user", device: "Web" }, createdAt: now, ...(input.versionLabel ? { label: input.versionLabel } : {}) }],
      reminders: (input.reminders ?? []).map((r) => this.materializeReminder(id, { ...r, title: r.title || input.title })),
      ...(input.language ? { language: input.language } : {}),
      ...(input.typeConfidence !== undefined ? { typeConfidence: input.typeConfidence } : {}),
      text: input.text ?? [],
      source: input.source,
    };
    await this.store.put("files", fileKey(id, 1), bytes);
    await this.store.put("documents", id, record);
    this.emit();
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
    if (patch.sensitivity !== undefined) next.sensitivity = patch.sensitivity;
    next.needsReview = patch.needsReview ?? (next.fields.some((f) => f.needsReview && !f.confirmed) || (next.typeConfidence ?? 1) < 0.6);
    await this.store.put("documents", id, next);
    this.emit();
    return this.toDetail(next, folders);
  }

  async addVersion(id: string, input: NewVersionInput): Promise<DocumentDetail> {
    const r = await this.record(id);
    const bytes = await blobBytes(input.file);
    const number = r.versionNumber + 1;
    const version: VersionInfo = {
      number,
      author: { kind: "user", device: "Web" },
      createdAt: this.now().toISOString(),
      reason: input.reason,
      parentNumber: r.versionNumber,
      ...(input.label ? { label: input.label } : {}),
    };
    const next: LocalDocRecord = {
      ...r,
      versionNumber: number,
      versions: [...r.versions, version],
      sizeBytes: bytes.byteLength,
      ...(input.pages ? { pages: input.pages } : {}),
      ...(input.text ? { text: input.text } : {}),
    };
    await this.store.put("files", fileKey(id, number), bytes);
    await this.store.put("documents", id, next);
    this.emit();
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
    this.emit();
    return { trashedAt };
  }

  async restoreDocument(id: string): Promise<DocumentSummary> {
    const r = await this.record(id);
    const next = { ...r, trashedAt: null };
    await this.store.put("documents", id, next);
    this.emit();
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
    if (notify) this.emit();
  }

  async batch(input: RouteBody<"POST /v1/documents/batch">): Promise<{ ok: number; failed: string[] }> {
    let ok = 0;
    const failed: string[] = [];
    for (const id of input.ids) {
      try {
        const r = await this.record(id);
        if (input.action === "move" && input.folderId) await this.updateDocument(id, { folderId: input.folderId });
        else if (input.action === "tag") {
          const add = input.addTags ?? [];
          const remove = new Set(input.removeTags ?? []);
          await this.updateDocument(id, { tags: [...r.tags.filter((t) => !remove.has(t)), ...add] });
        } else if (input.action === "delete") await this.trashDocument(id);
        else if (input.action === "reprocess") await this.updateDocument(id, {});
        ok++;
      } catch {
        failed.push(id);
      }
    }
    this.emit();
    return { ok, failed };
  }

  async listTags(): Promise<{ name: string; count: number }[]> {
    const counts = new Map<string, number>();
    for (const r of await this.records()) for (const t of r.tags) counts.set(t, (counts.get(t) ?? 0) + 1);
    return [...counts.entries()].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  }

  // ---------------------------------------------------------------------------- search
  async search(req: SearchRequest): Promise<{ hits: SearchHit[]; nextCursor: string | null }> {
    const [records, folders] = await Promise.all([this.records(), this.folderMap()]);
    const indexed: IndexedDocument[] = records.map((r) => ({
      id: r.id,
      title: r.title,
      type: r.type,
      folder: folders.get(r.folderId)?.path ?? "",
      tags: r.tags,
      documentDate: r.documentDate,
      fields: r.fields,
      pages: r.text,
    }));
    const folderPrefix = req.folderId ? folders.get(req.folderId)?.path : undefined;
    const typeWords: Record<string, DocumentType> = {};
    for (const r of records) typeWords[this.opts.labels.docType(r.type).toLowerCase()] = r.type;
    const hits = await searchDocuments(indexed, req.q, {
      semantic: req.semantic,
      limit: req.limit ?? 50,
      folderPrefix,
      types: req.types,
      typeWords,
      typeAliases: typeWords,
    });
    const byId = new Map(records.map((r) => [r.id, r]));
    return {
      hits: hits
        .filter((h) => byId.has(h.id))
        .map((h) => ({ document: this.toSummary(byId.get(h.id)!, folders), snippets: h.snippets, score: h.score })),
      nextCursor: null,
    };
  }

  async listSmartFolders(): Promise<SmartFolder[]> {
    await this.init();
    return (await this.store.getAll<SmartFolder>("smartFolders")).sort((a, b) => a.name.localeCompare(b.name));
  }

  async createSmartFolder(input: { name: string; query: string }): Promise<SmartFolder> {
    const sf: SmartFolder = { id: newLocalId(), name: input.name.trim() || input.query, query: input.query, createdAt: this.now().toISOString() };
    await this.store.put("smartFolders", sf.id, sf);
    this.emit();
    return sf;
  }

  async deleteSmartFolder(id: string): Promise<void> {
    await this.store.delete("smartFolders", id);
    this.emit();
  }

  // ---------------------------------------------------------------------------- reminders
  async listReminders(withinDays = 60): Promise<Reminder[]> {
    const today = isoDate(this.now());
    const until = isoDate(addDays(this.now(), withinDays));
    const out: Reminder[] = [];
    for (const r of await this.records()) {
      for (const rem of r.reminders) {
        if (rem.dueDate >= today && rem.dueDate <= until) out.push(rem);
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
      this.emit();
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
    const template = await callLib("Packet templates", () => regions.getPacketTemplate(templateId));
    if (!template) throw new NotFoundError("Packet template");
    const docs = (await this.records()).map((r) => ({ id: r.id, type: r.type, title: r.title, documentDate: r.documentDate, fields: r.fields }));
    const items = await callLib("Packet matching", () => core.matchPacket(template, docs, { now: this.now() }));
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
    this.emit();
    return packet;
  }

  async refreshPacket(id: string): Promise<Packet> {
    const p = await this.getPacket(id);
    if (!p.templateId) return p;
    const { items } = await this.matchItems(p.templateId);
    const next = { ...p, items, updatedAt: this.now().toISOString() };
    await this.store.put("packets", id, next);
    this.emit();
    return next;
  }

  async deletePacket(id: string): Promise<void> {
    await this.store.delete("packets", id);
    this.emit();
  }

  /** Records an output in the packet's hand-in history (§8.13 交件紀錄). */
  async recordPacketOutput(id: string, output: Packet["outputs"][number]): Promise<Packet> {
    const p = await this.getPacket(id);
    const next = { ...p, outputs: [...p.outputs, output], updatedAt: this.now().toISOString() };
    await this.store.put("packets", id, next);
    this.emit();
    return next;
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
    const mistake: Mistake = { ...input, id: newLocalId(), createdAt: this.now().toISOString(), ...core.newMistakeSchedule(this.now()) };
    await this.store.put("meta", "mistakes", [...(await this.mistakes()), mistake]);
    this.emit();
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
    this.emit();
    return next;
  }

  async listProfileCards(): Promise<ProfileCard[]> {
    await this.init();
    return this.store.getAll<ProfileCard>("profileCards");
  }

  async createProfileCard(input: Omit<ProfileCard, "id" | "updatedAt">): Promise<ProfileCard> {
    const card: ProfileCard = { ...input, id: newLocalId(), updatedAt: this.now().toISOString() };
    await this.store.put("profileCards", card.id, card);
    this.emit();
    return card;
  }

  async updateProfileCard(id: string, patch: Partial<Omit<ProfileCard, "id">>): Promise<ProfileCard> {
    const card = await this.store.get<ProfileCard>("profileCards", id);
    if (!card) throw new NotFoundError("Profile card");
    const next = { ...card, ...patch, id, updatedAt: this.now().toISOString() };
    await this.store.put("profileCards", id, next);
    this.emit();
    return next;
  }

  async deleteProfileCard(id: string): Promise<void> {
    await this.store.delete("profileCards", id);
    this.emit();
  }

  // ---------------------------------------------------------------------------- local-only helpers
  async thumbnail(id: string, version: number): Promise<Uint8Array | null> {
    const hit = await this.store.get<{ version: number; bytes: Uint8Array }>("thumbnails", id);
    return hit && hit.version === version ? bytesOf(hit.bytes) : null;
  }

  async saveThumbnail(id: string, version: number, bytes: Uint8Array): Promise<void> {
    await this.store.put("thumbnails", id, { version, bytes });
  }

  /** Moves every sample document to Trash ("Remove samples" on Home). */
  async trashSamples(): Promise<number> {
    let n = 0;
    for (const r of await this.records()) {
      if (r.sample) {
        await this.store.put("documents", r.id, { ...r, trashedAt: this.now().toISOString() });
        n++;
      }
    }
    this.emit();
    return n;
  }

  async hasSamples(): Promise<boolean> {
    return (await this.records()).some((r) => r.sample);
  }
}

/** Lazy core helpers with local fallbacks (used by ingest + reminders). */
export async function generateRemindersFor(type: DocumentType, fields: Field[], documentDate: string | null) {
  const core = await import("@freedomscan/core");
  return tryLib(() => core.generateReminders({ type, fields, documentDate }), []);
}
