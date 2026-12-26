import type { DocumentSummary, Locale, RouteResponse } from "@freedomscan/schema";
import { LIMITS } from "@freedomscan/schema";
import type { ApiClient } from "../api/client.ts";
import { ApiRequestError } from "../lib/errors.ts";
import type { DocumentQuery } from "./types.ts";

/** The day a document is in order by. One without a date of its own (a fresh scan) stands with the day it came. */
const dayOf = (d: DocumentSummary) => d.documentDate ?? d.capturedAt.slice(0, 10);
const newestFirst = (a: string, b: string) => (a < b ? 1 : a > b ? -1 : 0);

/** Which of all documents a list has, and in what order. `folders`: the folder that is asked for with those below it, or null for every folder. */
export function chosen(all: readonly DocumentSummary[], q: DocumentQuery, folders: ReadonlySet<string> | null, locale: Locale): DocumentSummary[] {
  const list = all.filter(
    (d) =>
      (!folders || folders.has(d.folderId)) &&
      (!q.tag || d.tags.includes(q.tag)) &&
      (!q.type || d.type === q.type) &&
      (q.needsReview === undefined || d.needsReview === q.needsReview) &&
      (q.sensitive === undefined || (d.sensitivity === "sensitive") === q.sensitive),
  );
  if (q.sort === "title") {
    const { compare } = new Intl.Collator(locale, { numeric: true });
    return list.sort((a, b) => compare(a.title, b.title) || newestFirst(a.capturedAt, b.capturedAt));
  }
  const byDay = q.sort !== "captured_at";
  return list.sort((a, b) => (byDay ? newestFirst(dayOf(a), dayOf(b)) : 0) || newestFirst(a.capturedAt, b.capturedAt) || newestFirst(b.id, a.id));
}

type Changes = RouteResponse<"GET /v1/documents/changes">;

/** A list that is shown again is looked after when it is older than this. */
const FRESH_MS = 5_000;

/**
 * Every document of the library as the lists show it, kept in the browser. It is read once, a thousand at a time; after
 * that the server only says what changed. Counts, folders, filters and orders come from here, so five thousand
 * documents take no more questions than fifty.
 */
export class KeptList {
  private readonly api: ApiClient;
  /** Somebody else changed something: whoever shows a list takes it anew. */
  private readonly onNews: () => void;
  private docs = new Map<string, DocumentSummary>();
  private cursor: string | null = null;
  /** Goes up when the server may know more than this list. */
  private asked = 1;
  /** Up to where it is right; 0: it has never been read. */
  private known = 0;
  private readAt = 0;
  private work: Promise<boolean> | null = null;

  constructor(api: ApiClient, onNews: () => void) {
    this.api = api;
    this.onNews = onNews;
  }

  /** All documents are here (some may have changed since). */
  get ready(): boolean {
    return this.known > 0;
  }

  /** Something was changed from here: the next answer has it. */
  expire(): void {
    this.asked++;
  }

  /** What the list has now. Something that was just changed is waited for; what others may have done is looked up behind it. */
  async all(): Promise<readonly DocumentSummary[]> {
    const old = this.ready && Date.now() - this.readAt > FRESH_MS;
    // A server that can't say what changed is asked for all of it each time, as it always was.
    if (old && !this.cursor) this.expire();
    while (this.known < this.asked) await this.read();
    if (old) void this.look();
    return [...this.docs.values()];
  }

  /** Asks whether somebody else has changed something. Without a connection everything stays as it is. */
  async look(): Promise<void> {
    if (!this.cursor || this.work) return;
    if (await this.read().catch(() => false)) this.onNews();
  }

  private read(): Promise<boolean> {
    this.work ??= this.update().finally(() => (this.work = null));
    return this.work;
  }

  /** True when something is different afterwards. */
  private async update(): Promise<boolean> {
    const asked = this.asked;
    this.readAt = Date.now();
    const some = this.ready && this.cursor ? await this.changes(this.cursor) : null;
    const different = some && this.apply(some) ? some.changed.length + some.gone.length > 0 : await this.readAll();
    this.known = asked;
    return different;
  }

  /** Null: the server is of a time before it could say that. */
  private async changes(cursor?: string): Promise<Changes | null> {
    try {
      const answer = await this.api.call("GET /v1/documents/changes", { query: cursor ? { cursor } : {} });
      return typeof answer?.total === "number" ? answer : null;
    } catch (e) {
      if (e instanceof ApiRequestError && [400, 404, 405, 422].includes(e.status)) return null;
      throw e;
    }
  }

  /** False when something was missed: then it doesn't add up, and all of it is read again. */
  private apply(c: Changes): boolean {
    if (c.startOver) return false;
    for (const d of c.changed) this.docs.set(d.id, d);
    for (const id of c.gone) this.docs.delete(id);
    this.cursor = c.cursor;
    let versions = 0;
    for (const d of this.docs.values()) versions += d.versionNumber;
    return this.docs.size === c.total && versions === c.versions;
  }

  private async readAll(): Promise<boolean> {
    // From here on: what changes while the pages come is asked for afterwards.
    const from = await this.changes();
    const docs = new Map<string, DocumentSummary>();
    let next: string | null | undefined;
    // (a server that can't say what changed takes fewer in one answer, too)
    const limit = from ? LIMITS.documentsInList : LIMITS.documentsAtOnce;
    do {
      const page = await this.api.call("GET /v1/documents", { query: { sort: "captured_at", limit, ...(next ? { cursor: next } : {}) } });
      for (const d of page.items) docs.set(d.id, d);
      next = page.items.length ? page.nextCursor : null;
    } while (next);
    this.docs = docs;
    this.cursor = from?.cursor ?? null;
    if (from && docs.size > limit) {
      const since = await this.changes(from.cursor);
      if (since) this.apply(since);
    }
    return true;
  }
}
