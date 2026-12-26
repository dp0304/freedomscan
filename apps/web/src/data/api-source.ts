import type {
  DefaultFolderKey,
  DocumentDetail,
  DocumentSummary,
  FilingRule,
  Folder,
  ListedReminder,
  Locale,
  Mistake,
  Packet,
  Page,
  ProfileCard,
  Reminder,
  RouteBody,
  SearchHit,
  SearchRequest,
  SmartFolder,
  UploadDraft,
  UseCase,
} from "@freedomscan/schema";
import { DOCUMENT_SCHEMA_VERSION, LIMITS, reminderSpec } from "@freedomscan/schema";
import type { ApiClient } from "../api/client.ts";
import { ApiRequestError } from "../lib/errors.ts";
import { visitHabits } from "./habits.ts";
import { chosen, KeptList } from "./kept-list.ts";
import { keptPictures } from "./pictures.ts";
import type { CreateDocumentInput, DataSource, DocumentPatch, DocumentQuery, MistakeOutcome, NewVersionInput, RouteQuery } from "./types.ts";

const TELL_MS = 300;
/** Questions to the server at the same time, when a thing takes many. */
const AT_ONCE = 6;
/** Enough of the newest documents to know who somebody gets papers from. */
const READ = 60;
/** So many are changed with one question that the smallest server has answered before a proxy on the way gives up. */
const CHANGE = 100;

/** One question for each of them, a few at a time; the answers in their order. */
async function each<T, R>(list: readonly T[], ask: (x: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(list.length);
  let next = 0;
  const work = async () => {
    for (let i = next++; i < list.length; i = next++) out[i] = await ask(list[i]!);
  };
  await Promise.all(Array.from({ length: AT_ONCE }, work));
  return out;
}

/** Asks again and again until there are `want` items, or no more. */
async function gather<T>(want: number, atOnce: number, from: string | undefined, ask: (limit: number, cursor?: string) => Promise<{ items: T[]; nextCursor: string | null }>): Promise<{ items: T[]; nextCursor: string | null }> {
  const items: T[] = [];
  let cursor = from;
  for (;;) {
    const page = await ask(Math.min(want - items.length, atOnce), cursor);
    items.push(...page.items);
    if (!page.nextCursor || !page.items.length || items.length >= want) return { items, nextCursor: page.nextCursor };
    cursor = page.nextCursor;
  }
}

/** What stands on the pages. Without it the server reads the PDF itself, so a text beyond its limit stays here. */
function addText(form: FormData, text: NewVersionInput["text"]): void {
  if (!text?.length) return;
  const part = new Blob([JSON.stringify(text)], { type: "application/json" });
  if (part.size <= LIMITS.uploadText) form.append("text", part, "text.json");
}

/**
 * Server-backed library (Freedomscan Cloud, a drive with remote access, or a self-hosted server).
 * Every call maps 1:1 to a route in packages/schema/src/api.ts; long lists take several.
 */
export class ApiDataSource implements DataSource {
  readonly kind = "api" as const;
  readonly storageLabel: string;
  private readonly api: ApiClient;
  private readonly locale: Locale;
  private readonly listeners = new Set<() => void>();
  private readonly kept: KeptList;
  /** As they were last asked for; none after a change. */
  private folders: Promise<Folder[]> | null = null;
  private told: { again: boolean } | null = null;
  private readonly pictures = keptPictures();
  private tidied = false;
  readonly habits = visitHabits();
  beforeKeeping?: DataSource["beforeKeeping"];
  /** The documents a rule fits (their ids), by what it asks for: a list of ten rules is looked at again and again. */
  private readonly matches = new Map<string, Promise<string[]>>();
  /** Documents that were read, by what the list says of them: that changes with them. */
  private readonly details = new Map<string, Promise<DocumentDetail>>();

  /** `locale`: the language of the folders that are made on the way. */
  constructor(api: ApiClient, storageLabel = "Freedomscan Cloud", locale: Locale = "en") {
    this.api = api;
    this.storageLabel = storageLabel;
    this.locale = locale;
    this.kept = new KeptList(api, () => this.news());
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  changed(): void {
    this.kept.expire();
    this.news();
  }

  /** Documents or folders are different from now on. */
  private news(): void {
    this.matches.clear();
    this.tell();
  }

  look(): Promise<void> {
    return this.kept.look();
  }

  /** At once; and when one change follows another (two hundred documents come back from the trash), a few times a second. */
  private tell(): void {
    this.folders = null;
    if (this.told) {
      this.told.again = true;
      return;
    }
    const told = { again: false };
    this.told = told;
    setTimeout(() => {
      this.told = null;
      if (told.again) this.tell();
    }, TELL_MS);
    for (const l of this.listeners) l();
  }

  /** Mutations notify subscribers so open screens refetch. */
  private async mutate<T>(p: Promise<T>): Promise<T> {
    const out = await p;
    this.changed();
    return out;
  }

  listFolders(): Promise<Folder[]> {
    const asked = this.api.call("GET /v1/folders");
    this.folders = asked;
    asked.catch(() => (this.folders = null));
    return asked;
  }

  /** The folder a list is asked for, with those below it; null: every folder. */
  private async within(q: DocumentQuery): Promise<Set<string> | null> {
    if (!q.folderId) return null;
    const out = new Set([q.folderId]);
    if (q.includeSubfolders === false) return out;
    const folders = await (this.folders ?? this.listFolders());
    // (a Set goes on to what is added while it is gone through)
    for (const id of out) for (const f of folders) if (f.parentId === id) out.add(f.id);
    return out;
  }

  createFolder(input: { name: string; parentId: string | null; sensitive?: boolean }): Promise<Folder> {
    return this.mutate(this.api.call("POST /v1/folders", { body: input }));
  }

  updateFolder(id: string, patch: { name?: string; parentId?: string | null; sensitive?: boolean }): Promise<Folder> {
    return this.mutate(this.api.call("PATCH /v1/folders/:id", { params: { id }, body: patch }));
  }

  deleteFolder(id: string): Promise<{ moved: number }> {
    return this.mutate(this.api.call("DELETE /v1/folders/:id", { params: { id } }));
  }

  /** The account keeps them, so that the phone and the next browser show the same Home. */
  async applyUses(uses: UseCase[]): Promise<void> {
    await this.api.call("PATCH /v1/me", { body: { useProfile: { uses } } });
    await this.mutate(this.api.call("POST /v1/folders/defaults", { body: { uses, locale: this.locale, year: new Date().getFullYear() } }));
  }

  defaultFolder(key: DefaultFolderKey, year: number): Promise<Folder> {
    return this.mutate(this.api.call("POST /v1/folders/defaults/:key", { params: { key }, body: { locale: this.locale, year } }));
  }

  /** One answer of the server. */
  private page(q: DocumentQuery, limit: number, cursor?: string) {
    return this.api.call("GET /v1/documents", {
      query: {
        ...(q.folderId ? { folderId: q.folderId, includeSubfolders: q.includeSubfolders ?? true } : {}),
        ...(q.tag ? { tag: q.tag } : {}),
        ...(q.type ? { type: q.type } : {}),
        ...(q.needsReview !== undefined ? { needsReview: q.needsReview } : {}),
        ...(q.sensitive !== undefined ? { sensitivity: q.sensitive ? ("sensitive" as const) : ("normal" as const) } : {}),
        ...(q.sort ? { sort: q.sort } : {}),
        ...(cursor ? { cursor } : {}),
        limit,
      },
    });
  }

  async listDocuments(q: DocumentQuery = {}): Promise<Page<DocumentSummary>> {
    const want = q.limit ?? LIMITS.documentsAtOnce;
    if (this.kept.ready && !q.cursor) {
      const all = await this.allDocuments(q);
      return { items: all.slice(0, want), nextCursor: null };
    }
    return gather(want, LIMITS.documentsAtOnce, q.cursor, (limit, cursor) => this.page(q, limit, cursor));
  }

  async allDocuments(q: Omit<DocumentQuery, "limit" | "cursor"> = {}, first?: (docs: DocumentSummary[], total: number) => void): Promise<DocumentSummary[]> {
    if (first && !this.kept.ready) {
      this.page(q, LIMITS.documentsAtOnce).then(
        (page) => {
          if (this.kept.ready || (q.sensitive !== undefined && page.total === undefined)) return;
          // Names are put in order here, by the rules of the language: not all of them, another beginning.
          if (page.nextCursor && (q.sort === "title" || page.total === undefined)) return;
          first(page.items, page.total ?? page.items.length);
        },
        () => {}, // The whole list says what is wrong.
      );
    }
    const all = await this.kept.all();
    if (!this.tidied) {
      this.tidied = true;
      void this.pictures.tidy(all);
    }
    return chosen(all, q, await this.within(q), this.locale);
  }

  getDocument(id: string): Promise<DocumentDetail> {
    return this.api.call("GET /v1/documents/:id", { params: { id } });
  }

  async getDocumentFile(id: string, version?: number): Promise<Uint8Array> {
    const { url } = await this.api.call("GET /v1/documents/:id/file", {
      params: { id },
      query: version ? { version } : {},
    });
    return this.api.file(url);
  }

  async getDocumentText(id: string): Promise<{ page: number; text: string }[]> {
    return (await this.api.call("GET /v1/documents/:id/text", { params: { id } })).pages;
  }

  async thumbnail(doc: DocumentSummary): Promise<Uint8Array | null | undefined> {
    const kept = await this.pictures.get(doc);
    if (kept !== undefined || !doc.thumbnailUrl) return kept;
    try {
      const picture = new Uint8Array(await this.api.call("GET /v1/documents/:id/picture", { params: { id: doc.id } }));
      void this.pictures.put(doc, picture);
      return picture;
    } catch (e) {
      // The server can't draw it. Perhaps this browser can: it has more fonts.
      if (e instanceof ApiRequestError && e.status === 404) return undefined;
      throw e;
    }
  }

  saveThumbnail(doc: DocumentSummary, picture: Uint8Array | null): Promise<void> {
    return this.pictures.put(doc, picture);
  }

  async createDocument(input: CreateDocumentInput): Promise<DocumentDetail> {
    await this.beforeKeeping?.(input);
    const form = new FormData();
    form.append("file", input.file, input.fileName);
    const draft: UploadDraft = {
      schema: DOCUMENT_SCHEMA_VERSION,
      title: input.title,
      folderId: input.folderId,
      type: input.type,
      language: input.language,
      documentDate: input.documentDate ?? null,
      capturedAt: input.capturedAt,
      source: input.source,
      tags: input.tags,
      sensitivity: input.sensitivity,
      fields: input.fields,
      reminders: input.reminders?.map((r) => reminderSpec(r, input.title)),
      typeConfidence: input.typeConfidence,
      versionLabel: input.versionLabel,
      versionCreatedAt: input.versionCreatedAt,
      needsReview: input.needsReview,
    };
    form.append("meta", new Blob([JSON.stringify(draft)], { type: "application/json" }), "document.json");
    addText(form, input.text);
    // Without `filed` the folder is the one its kind belongs into, and the rules have the last word.
    form.append("applyRules", String(!input.filed));
    return this.mutate(this.api.call("POST /v1/documents", { body: form }));
  }

  updateDocument(id: string, patch: DocumentPatch): Promise<DocumentDetail> {
    return this.mutate(this.api.call("PATCH /v1/documents/:id", { params: { id }, body: patch }));
  }

  addVersion(id: string, input: NewVersionInput): Promise<DocumentDetail> {
    const form = new FormData();
    form.append("file", input.file, "document.pdf");
    form.append("reason", input.reason);
    if (input.label) form.append("label", input.label);
    if (input.basedOn) form.append("basedOn", String(input.basedOn));
    if (input.createdAt) form.append("createdAt", input.createdAt);
    addText(form, input.text);
    return this.mutate(this.api.call("POST /v1/documents/:id/versions", { params: { id }, body: form }));
  }

  restoreVersion(id: string, number: number): Promise<DocumentDetail> {
    return this.mutate(this.api.call("POST /v1/documents/:id/versions/:number/restore", { params: { id, number: String(number) } }));
  }

  trashDocument(id: string): Promise<{ trashedAt: string }> {
    return this.mutate(this.api.call("DELETE /v1/documents/:id", { params: { id } }));
  }

  restoreDocument(id: string): Promise<DocumentSummary> {
    return this.mutate(this.api.call("POST /v1/documents/:id/restore", { params: { id } }));
  }

  listTrash(): Promise<DocumentSummary[]> {
    return this.api.call("GET /v1/trash");
  }

  async purgeDocument(id: string): Promise<void> {
    await this.mutate(this.api.call("DELETE /v1/trash/:id", { params: { id } }));
  }

  /** As many as were chosen: the server takes them in parts. */
  async batch(input: RouteBody<"POST /v1/documents/batch">, onDone?: (count: number) => void): Promise<{ ok: number; failed: string[] }> {
    const done = { ok: 0, failed: [] as string[] };
    try {
      for (let i = 0; i < input.ids.length; i += CHANGE) {
        const { ok, failed } = await this.changeAll({ ...input, ids: input.ids.slice(i, i + CHANGE) });
        done.ok += ok;
        done.failed.push(...failed);
        onDone?.(Math.min(i + CHANGE, input.ids.length));
      }
    } finally {
      this.changed();
    }
    return done;
  }

  /** A server from before 25 December 2026 brings back and deletes for good only one at a time. */
  private async changeAll(input: RouteBody<"POST /v1/documents/batch">): Promise<{ ok: number; failed: string[] }> {
    const { action, ids } = input;
    try {
      return await this.api.call("POST /v1/documents/batch", { body: input });
    } catch (e) {
      if ((action !== "restore" && action !== "purge") || !(e instanceof ApiRequestError && [400, 422].includes(e.status))) throw e;
    }
    const done = await each(ids, async (id) => {
      try {
        await (action === "restore" ? this.api.call("POST /v1/documents/:id/restore", { params: { id } }) : this.api.call("DELETE /v1/trash/:id", { params: { id } }));
        return true;
      } catch (e) {
        if (e instanceof ApiRequestError && [403, 404, 410].includes(e.status)) return false;
        throw e;
      }
    });
    const failed = ids.filter((_, i) => !done[i]);
    return { ok: ids.length - failed.length, failed };
  }

  listTags(): Promise<{ name: string; count: number }[]> {
    return this.api.call("GET /v1/tags");
  }

  async search(req: SearchRequest): Promise<{ hits: SearchHit[]; nextCursor: string | null; total?: number }> {
    let total: number | undefined;
    const { items, nextCursor } = await gather(req.limit ?? LIMITS.hitsAtOnce, LIMITS.hitsAtOnce, req.cursor, async (limit, cursor) => {
      const page = await this.api.call("GET /v1/search", { query: { ...req, limit, ...(cursor ? { cursor } : {}) } });
      total = page.total;
      return { items: page.hits, nextCursor: page.nextCursor };
    });
    return { hits: items, nextCursor, ...(total === undefined ? {} : { total }) };
  }

  async searchAll(q: string): Promise<DocumentSummary[]> {
    const ask = (atOnce: number, more: Partial<SearchRequest>) =>
      gather(Infinity, atOnce, undefined, async (limit, cursor) => {
        const page = await this.api.call("GET /v1/search", { query: { q, ...more, limit, ...(cursor ? { cursor } : {}) } });
        return { items: page.hits, nextCursor: page.nextCursor };
      });
    const { items } = await ask(LIMITS.documentsInList, { snippets: false }).catch((e: unknown) => {
      // A server of a time before that gives a hundred at once.
      if (e instanceof ApiRequestError && [400, 422].includes(e.status)) return ask(LIMITS.hitsAtOnce, {});
      throw e;
    });
    return items.map((h) => h.document);
  }

  listSmartFolders(): Promise<SmartFolder[]> {
    return this.api.call("GET /v1/smart-folders");
  }

  createSmartFolder(input: { name: string; query: string }): Promise<SmartFolder> {
    return this.mutate(this.api.call("POST /v1/smart-folders", { body: input }));
  }

  async deleteSmartFolder(id: string): Promise<void> {
    await this.mutate(this.api.call("DELETE /v1/smart-folders/:id", { params: { id } }));
  }

  async listRules(): Promise<FilingRule[]> {
    return [...(await this.api.call("GET /v1/rules"))].sort((a, b) => a.order - b.order);
  }

  async saveRules(rules: readonly FilingRule[]): Promise<void> {
    await this.api.call("PUT /v1/rules", { body: rules.map((r, order) => ({ ...r, order })) });
    this.tell();
  }

  async matchRules(rules: readonly FilingRule[]): Promise<DocumentSummary[][]> {
    const said = (r: FilingRule) => JSON.stringify([r.match, r.conditions]);
    const open = new Map(rules.map((r) => [said(r), r] as const).filter(([key]) => !this.matches.has(key)));
    if (open.size) {
      const asked = this.fitting([...open.values()]);
      for (const [i, key] of [...open.keys()].entries()) {
        const ids = asked.then((all) => all[i]!);
        this.matches.set(key, ids);
        ids.catch(() => this.matches.get(key) === ids && this.matches.delete(key));
      }
    }
    const found = rules.map((r) => this.matches.get(said(r))!);
    const docs = new Map((await this.kept.all()).map((d) => [d.id, d]));
    return (await Promise.all(found)).map((ids) => ids.flatMap((id) => docs.get(id) ?? []));
  }

  /** The ids for each of them: all at once, the server goes through the whole library for it. */
  private async fitting(rules: FilingRule[]): Promise<string[][]> {
    try {
      return (await this.api.call("POST /v1/rules/matches", { body: { rules } })).matches;
    } catch (e) {
      if (!(e instanceof ApiRequestError && e.status === 404)) throw e;
      // An older server takes one rule at a time, and stops after two hundred documents.
      return each(rules, async (rule) => (await this.api.call("POST /v1/rules/dry-run", { body: { rule } })).matches.map((d) => d.id));
    }
  }

  async readDocuments(): Promise<DocumentDetail[]> {
    const newest = (await this.allDocuments({ sort: "captured_at" })).slice(0, READ);
    return each(newest, (doc) => {
      const key = JSON.stringify(doc);
      let read = this.details.get(key);
      if (!read) {
        read = this.getDocument(doc.id);
        this.details.set(key, read);
        read.catch(() => this.details.delete(key));
      }
      return read;
    });
  }

  listReminders(withinDays?: number): Promise<ListedReminder[]> {
    return this.api.call("GET /v1/reminders", { query: withinDays ? { withinDays } : {} });
  }

  async calendarFeed(): Promise<string | null> {
    const feed = await this.api.header("GET /v1/reminders.ics", "X-Feed-Url");
    if (!feed) return null;
    // The server names the address it is known by; one that was never told says "localhost", where a calendar finds nothing.
    const { hostname, search } = new URL(feed);
    return /^(localhost|127\.|\[?::1)/.test(hostname) ? `${this.api.url("GET /v1/reminders.ics")}${search}` : feed;
  }

  updateReminder(id: string, patch: Partial<Pick<Reminder, "enabled" | "leadTimes" | "dueDate">>): Promise<Reminder> {
    return this.mutate(this.api.call("PATCH /v1/reminders/:id", { params: { id }, body: patch }));
  }

  listPackets(): Promise<Packet[]> {
    return this.api.call("GET /v1/packets");
  }

  getPacket(id: string): Promise<Packet> {
    return this.api.call("GET /v1/packets/:id", { params: { id } });
  }

  createPacket(input: RouteBody<"POST /v1/packets">): Promise<Packet> {
    return this.mutate(this.api.call("POST /v1/packets", { body: input }));
  }

  refreshPacket(id: string): Promise<Packet> {
    return this.mutate(this.api.call("POST /v1/packets/:id/refresh", { params: { id } }));
  }

  async deletePacket(id: string): Promise<void> {
    await this.mutate(this.api.call("DELETE /v1/packets/:id", { params: { id } }));
  }

  listMistakes(query: RouteQuery<"GET /v1/mistakes"> = {}): Promise<Mistake[]> {
    return this.api.call("GET /v1/mistakes", { query });
  }

  createMistake(input: RouteBody<"POST /v1/mistakes">): Promise<Mistake> {
    return this.mutate(this.api.call("POST /v1/mistakes", { body: input }));
  }

  reviewMistake(id: string, outcome: MistakeOutcome): Promise<Mistake> {
    return this.mutate(this.api.call("POST /v1/mistakes/:id/review", { params: { id }, body: { outcome } }));
  }

  async deleteMistake(id: string): Promise<void> {
    await this.mutate(this.api.call("DELETE /v1/mistakes/:id", { params: { id } }));
  }

  listProfileCards(): Promise<ProfileCard[]> {
    return this.api.call("GET /v1/profile-cards");
  }

  createProfileCard(input: Omit<ProfileCard, "id" | "updatedAt">): Promise<ProfileCard> {
    return this.mutate(this.api.call("POST /v1/profile-cards", { body: input }));
  }

  updateProfileCard(id: string, patch: Partial<Omit<ProfileCard, "id">>): Promise<ProfileCard> {
    return this.mutate(this.api.call("PATCH /v1/profile-cards/:id", { params: { id }, body: patch }));
  }

  async deleteProfileCard(id: string): Promise<void> {
    await this.mutate(this.api.call("DELETE /v1/profile-cards/:id", { params: { id } }));
  }
}
