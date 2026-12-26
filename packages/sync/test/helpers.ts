import type { Locale, SyncState } from "@freedomscan/schema";
import { SyncEngine } from "../src/engine/engine.ts";
import type { SyncEngineOptions, SyncEvent, SyncOnceOptions } from "../src/engine/types.ts";
import type { LocalDocRecord } from "../src/local-store.ts";
import { MemoryLocalStore } from "../src/local-store.ts";
import type { StorageProvider } from "../src/types.ts";
import { sha256Hex } from "../src/util/hash.ts";

/**
 * Fake "PDF" for engine tests: `%PDF-1.7\n%FSID:<docId>\n<page1>\f<page2>…`.
 * readDocumentId / pageHashes stand in for @freedomscan/pdf.
 */
export function fakePdf(docId: string | null, pages: string[] | string): Uint8Array {
  const body = Array.isArray(pages) ? pages.join("\f") : pages;
  return new TextEncoder().encode(`%PDF-1.7\n${docId ? `%FSID:${docId}\n` : ""}${body}`);
}

export async function readDocumentId(pdf: Uint8Array): Promise<string | null> {
  const m = /%FSID:([^\n]+)\n/.exec(new TextDecoder().decode(pdf));
  return m ? m[1]! : null;
}

export async function pageHashes(pdf: Uint8Array): Promise<string[]> {
  const text = new TextDecoder().decode(pdf).replace(/^%PDF-1\.7\n(%FSID:[^\n]+\n)?/, "");
  return Promise.all(text.split("\f").map((p) => sha256Hex(p)));
}

export const text = (b: Uint8Array | null | undefined) => (b ? new TextDecoder().decode(b) : null);

export class Clock {
  constructor(public t = new Date("2026-12-21T10:00:00Z")) {}
  now = () => new Date(this.t);
  advanceDays(days: number) {
    this.t = new Date(this.t.getTime() + days * 86_400_000);
  }
}

/** A device = local store + engine. */
export class Device {
  readonly store: MemoryLocalStore;
  readonly engine: SyncEngine;
  readonly events: SyncEvent[] = [];
  /** syncState values written per document, in order (to assert local → syncing → synced). */
  readonly states = new Map<string, SyncState[]>();

  constructor(
    readonly provider: StorageProvider,
    readonly clock: Clock,
    readonly name = "iPhone",
    extra: Partial<SyncEngineOptions> & { locale?: Locale; store?: MemoryLocalStore } = {},
  ) {
    this.store = extra.store ?? new MemoryLocalStore();
    const put = this.store.put.bind(this.store);
    this.store.put = async (rec: LocalDocRecord) => {
      const list = this.states.get(rec.documentId) ?? [];
      list.push(rec.syncState);
      this.states.set(rec.documentId, list);
      return put(rec);
    };
    const { store: _s, ...opts } = extra;
    this.engine = new SyncEngine({
      provider,
      local: this.store,
      root: "/Freedomscan",
      deviceName: name,
      now: clock.now,
      readDocumentId,
      ...opts,
    });
    this.engine.on((e) => this.events.push(e));
  }

  sync(opts?: SyncOnceOptions) {
    return this.engine.syncOnce(opts);
  }

  /** The app saves a new document (local only, waiting for sync). */
  async create(documentId: string, path: string, pages: string[] | string): Promise<LocalDocRecord> {
    const bytes = fakePdf(documentId, pages);
    await this.store.writeFile(documentId, bytes);
    const rec: LocalDocRecord = {
      documentId,
      path,
      contentHash: await sha256Hex(bytes),
      versionNumber: 1,
      syncState: "local",
      updatedAt: this.clock.now().toISOString(),
      dirty: true,
    };
    await this.store.put(rec);
    return rec;
  }

  /** The app edits a document: new immutable version, queued for upload. */
  async edit(documentId: string, pages: string[] | string): Promise<LocalDocRecord> {
    const rec = (await this.store.get(documentId))!;
    const bytes = fakePdf(documentId, pages);
    await this.store.writeFile(documentId, bytes);
    rec.contentHash = await sha256Hex(bytes);
    rec.versionNumber += 1;
    rec.dirty = true;
    rec.syncState = "local";
    await this.store.put(rec);
    return rec;
  }

  async record(documentId: string) {
    return this.store.get(documentId);
  }

  async content(documentId: string) {
    return text(await this.store.readFile(documentId));
  }

  eventsOf(type: SyncEvent["type"]) {
    return this.events.filter((e) => e.type === type);
  }

  clearEvents() {
    this.events.length = 0;
  }
}
