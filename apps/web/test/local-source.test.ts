import { beforeEach, describe, expect, it } from "vitest";
import { LocalDataSource } from "../src/data/local-source.ts";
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
});
