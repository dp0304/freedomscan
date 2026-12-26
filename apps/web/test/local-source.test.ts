import { beforeEach, describe, expect, it } from "vitest";
import type { Folder } from "@freedomscan/schema";
import { KEEP_VERSIONS, LocalDataSource, type LocalDocRecord } from "../src/data/local-source.ts";
import { MemoryStore } from "../src/data/store.ts";
import { samplePdf } from "./helpers.tsx";

const labels = {
  folderKey: (key: string, year?: number) => (year ? `${key} ${year}` : key),
  docType: (type: string) => type,
};

let ds: LocalDataSource;

beforeEach(async () => {
  ds = new LocalDataSource({ store: new MemoryStore(), locale: "en", labels: labels as never, seedSamples: false });
  await ds.init();
});

async function addDoc(title = "Lease agreement", text = ["Lease agreement", "Notice period 60 days"]) {
  const folders = await ds.listFolders();
  const folder = folders.find((f) => f.parentId) ?? folders[0]!;
  return ds.createDocument({
    file: new Blob([samplePdf(text) as Uint8Array<ArrayBuffer>], { type: "application/pdf" }),
    fileName: `${title}.pdf`,
    title,
    type: "lease",
    folderId: folder.id,
    pages: 1,
    tags: ["home"],
    fields: [],
    documentDate: "2026-03-01",
    source: { kind: "upload" },
  } as never);
}

describe("LocalDataSource", () => {
  it("creates the always-present folders, plus folders for the chosen uses", async () => {
    const base = (await ds.listFolders()).length;
    expect(base).toBeGreaterThan(0);
    await ds.applyUses(["study", "work"]);
    expect((await ds.listFolders()).length).toBeGreaterThan(base);
  });

  it("stores, lists and reads back a document and its PDF", async () => {
    const doc = await addDoc();
    const list = await ds.listDocuments();
    expect(list.items.map((d) => d.id)).toContain(doc.id);
    const detail = await ds.getDocument(doc.id);
    expect(detail.title).toBe("Lease agreement");
    const file = await ds.getDocumentFile(doc.id);
    const head = file.slice(0, 5);
    expect(new TextDecoder().decode(head)).toBe("%PDF-");
  });

  it("renames, tags and moves to trash and back", async () => {
    const doc = await addDoc();
    await ds.updateDocument(doc.id, { title: "Flat lease", tags: ["home", "2026"] });
    expect((await ds.getDocument(doc.id)).title).toBe("Flat lease");
    expect((await ds.listTags()).map((t) => t.name)).toContain("2026");

    await ds.trashDocument(doc.id);
    expect((await ds.listDocuments()).items.map((d) => d.id)).not.toContain(doc.id);
    expect((await ds.listTrash()).map((d) => d.id)).toContain(doc.id);

    await ds.restoreDocument(doc.id);
    expect((await ds.listDocuments()).items.map((d) => d.id)).toContain(doc.id);

    // Many at once, as somebody does who has chosen them in the trash.
    const other = await addDoc();
    const ids = [doc.id, other.id];
    expect(await ds.batch({ ids, action: "delete" })).toEqual({ ok: 2, failed: [] });
    expect(await ds.batch({ ids: [...ids, "missing"], action: "restore" })).toEqual({ ok: 2, failed: ["missing"] });
    expect((await ds.listTrash()).filter((d) => ids.includes(d.id))).toEqual([]);
    await ds.trashDocument(other.id);
    // Only what lies in the trash is deleted for good.
    expect(await ds.batch({ ids, action: "purge" })).toEqual({ ok: 1, failed: [doc.id] });
    expect((await ds.listDocuments()).items.map((d) => d.id)).toContain(doc.id);
    expect((await ds.listTrash()).map((d) => d.id)).not.toContain(other.id);
  });

  it("keeps the original and the last versions; what is left can be restored", async () => {
    const doc = await addDoc();
    const bytes = (n: number) => new Blob([samplePdf([`Edit ${n}`]) as Uint8Array<ArrayBuffer>], { type: "application/pdf" });
    const original = await ds.getDocumentFile(doc.id, 1);
    let last = await ds.getDocument(doc.id);
    for (let n = 2; n <= KEEP_VERSIONS + 6; n++) last = await ds.addVersion(doc.id, { file: bytes(n), reason: `Edit ${n}` });
    expect(last.versionNumber).toBe(KEEP_VERSIONS + 6);
    expect(last.versions.map((v) => v.number)).toEqual([1, ...Array.from({ length: KEEP_VERSIONS }, (_, i) => i + 7)]);
    await expect(ds.getDocumentFile(doc.id, 3)).rejects.toThrow();
    const back = await ds.restoreVersion(doc.id, 1);
    expect(back.versionNumber).toBe(KEEP_VERSIONS + 7);
    expect(await ds.getDocumentFile(doc.id)).toEqual(original);
  });

  it("keeps reminders of one's own, whatever becomes of the document's name and dates", async () => {
    const doc = await addDoc();
    const custom = (dueDate: string, title?: string) => ({ kind: "custom" as const, ...(title ? { title } : {}), dueDate, leadTimes: [{ days: 3 }], enabled: true });
    const first = await ds.updateDocument(doc.id, { reminders: [custom("2030-01-05", "Call the landlord"), custom("2030-01-05")] });
    expect(first.reminders.map((r) => [r.title, r.dueDate])).toEqual([["Call the landlord", "2030-01-05"], ["Lease agreement", "2030-01-05"]]);
    const [call, plain] = first.reminders;

    // The one without words carries the name of the document, and goes along with it.
    const renamed = await ds.updateDocument(doc.id, { title: "Flat lease" });
    expect(renamed.reminders.map((r) => [r.id, r.title])).toEqual([[call!.id, "Call the landlord"], [plain!.id, "Flat lease"]]);

    // A date on the paper brings its own; changing it again does not make another one.
    const end = (value: string) => ({ fields: [{ key: "endDate", value, confidence: 1, confirmed: true }] });
    await ds.updateDocument(doc.id, end("2030-02-01"));
    const moved = await ds.updateDocument(doc.id, end("2030-03-01"));
    expect(moved.reminders.map((r) => [r.kind, r.dueDate])).toEqual([["contract_expiry", "2030-03-01"], ["custom", "2030-01-05"], ["custom", "2030-01-05"]]);
    expect(moved.reminders.slice(1).map((r) => r.id)).toEqual([call!.id, plain!.id]);

    // Each entry of the list says which document it is about; what lies in the trash reminds nobody.
    expect((await ds.listReminders()).map((r) => [r.title, r.documentTitle, r.documentType])).toEqual([["Call the landlord", "Flat lease", "lease"], ["Flat lease", "Flat lease", "lease"], ["Flat lease", "Flat lease", "lease"]]);
    await ds.trashDocument(doc.id);
    expect(await ds.listReminders()).toEqual([]);
  });

  it("finds documents by words in the title", async () => {
    const doc = await addDoc();
    await addDoc("Grocery receipt", ["Costco", "TOTAL 83.20"]);
    const { hits } = await ds.search({ q: "lease" });
    expect(hits[0]?.document.id).toBe(doc.id);
  });

  it("seeds sample documents once and can remove them", async () => {
    const seeded = new LocalDataSource({ store: new MemoryStore(), locale: "en", labels: labels as never });
    await seeded.init();
    expect(await seeded.hasSamples()).toBe(true);
    await seeded.trashSamples();
    expect(await seeded.hasSamples()).toBe(false);
  });

  it("gives whoever reads while it is being made all of it, with the folders", async () => {
    const made = new LocalDataSource({ store: new MemoryStore(), locale: "en", labels: labels as never });
    const { items } = await made.listDocuments();
    expect(items).toHaveLength(10);
    expect(items.filter((d) => !d.folderPath)).toEqual([]);
  });

  it("tries again after a first run that failed", async () => {
    const store = new MemoryStore();
    const put = store.put.bind(store);
    store.put = async () => {
      throw new Error("no room");
    };
    const made = new LocalDataSource({ store, locale: "en", labels: labels as never });
    await expect(made.listFolders()).rejects.toThrow("no room");
    store.put = put;
    expect((await made.listDocuments()).items).toHaveLength(10);
  });

  it("seeds one copy when two first runs race (StrictMode, two tabs)", async () => {
    const store = new MemoryStore();
    const a = new LocalDataSource({ store, locale: "en", labels: labels as never });
    const b = new LocalDataSource({ store, locale: "en", labels: labels as never });
    await Promise.all([a.init(), b.init()]);
    const folders = await a.listFolders();
    expect(new Set(folders.map((f) => f.path)).size).toBe(folders.length);
    const docs = (await a.listDocuments()).items;
    expect(new Set(docs.map((d) => d.title)).size).toBe(docs.length);
    expect(docs).toHaveLength(10);
  });

  it("merges the duplicate folders and samples an earlier version created", async () => {
    const store = new MemoryStore();
    await new LocalDataSource({ store, locale: "en", labels: labels as never }).init();
    const folders = await store.getAll<Folder>("folders");
    const docs = await store.getAll<LocalDocRecord>("documents");
    // What a racing first run used to leave behind: a second copy of everything, under random ids.
    const copyId = new Map(folders.map((f) => [f.id, `${f.id}-copy`]));
    for (const f of folders) await store.put("folders", copyId.get(f.id)!, { ...f, id: copyId.get(f.id)!, parentId: f.parentId ? copyId.get(f.parentId)! : null });
    for (const d of docs) {
      const id = `${d.id}-copy`;
      await store.put("documents", id, { ...d, id, folderId: copyId.get(d.folderId)! });
      for (const v of d.versions) await store.put("files", `${id}@${v.number}`, await store.get("files", `${d.id}@${v.number}`));
    }
    await store.delete("meta", "repair:duplicateSeed");

    const repaired = new LocalDataSource({ store, locale: "en", labels: labels as never });
    await repaired.init();
    expect(await repaired.listFolders()).toHaveLength(folders.length);
    expect((await repaired.listDocuments()).items).toHaveLength(docs.length);
    expect((await store.keys("files")).every((k) => !k.includes("-copy"))).toBe(true);
  });

  it("refreshes untouched samples from an earlier day and revision in the library's language", async () => {
    const store = new MemoryStore();
    const seededOn = new Date(2026, 10, 3, 10);
    await new LocalDataSource({ store, locale: "zh-Hant", labels: labels as never, now: () => seededOn }).init();
    // What an earlier revision left: English tags and derived labels, an old sample revision.
    const records = await store.getAll<LocalDocRecord>("documents");
    const receipt = records.find((r) => r.sample === "receipt-costco")!;
    await store.put("documents", receipt.id, {
      ...receipt,
      tags: ["groceries"],
      fields: receipt.fields.map((f) => (f.key === "category" ? { ...f, value: "Groceries" } : f)),
    } satisfies LocalDocRecord);
    await store.put("meta", "samples:revision", 1);

    const later = new LocalDataSource({ store, locale: "zh-Hant", labels: labels as never, now: () => new Date(2026, 11, 22, 9) });
    await later.init();
    const refreshed = await later.getDocument(receipt.id);
    expect(refreshed.title).toBe(receipt.title);
    expect(refreshed.tags).toEqual(["日用品"]);
    expect(refreshed.fields.find((f) => f.key === "category")?.value).toBe("生活雜貨");
  });
});
