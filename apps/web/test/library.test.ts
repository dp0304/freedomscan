import { describe, expect, it } from "vitest";
import { embedDocumentMeta } from "@freedomscan/pdf";
import { listPacketTemplates } from "@freedomscan/regions";
import { DOCUMENT_SCHEMA_VERSION, DocumentMeta } from "@freedomscan/schema";
import { LocalDataSource } from "../src/data/local-source.ts";
import { MemoryStore } from "../src/data/store.ts";
import { prepareDocument, saveDocument } from "../src/features/upload/ingest.ts";
import { placeFor } from "../src/features/upload/recognize.ts";
import { pdfFile, samplePdf } from "./helpers.tsx";

const labels = { folderKey: (key: string, year?: number) => (year ? `${key} ${year}` : key), docType: (type: string) => type };

async function source(seedSamples = false) {
  const ds = new LocalDataSource({ store: new MemoryStore(), locale: "en", labels: labels as never, seedSamples, uses: ["household", "applications"] });
  await ds.init();
  return ds;
}

describe("with the real libraries (local mode)", () => {
  it("classifies, names and files an uploaded receipt", async () => {
    const ds = await source();
    const text = ["COSTCO WHOLESALE", "Date: 2026-03-14", "SUBTOTAL 80.00", "TAX 3.20", "TOTAL 83.20", "VISA ****1234"];
    const input = await prepareDocument(pdfFile("scan_001.pdf", samplePdf(text)), { locale: "en", region: "intl-us", folders: await ds.listFolders() });
    expect(input.type).toBe("receipt");
    expect(input.title).toMatch(/costco/i);
    expect(input.fields?.some((f) => f.key === "total")).toBe(true);
  });

  it("makes the folder a document belongs in, once", async () => {
    const ds = await source();
    const contract = ["SERVICE AGREEMENT", "This Agreement is made between Acme Inc. (\"Client\") and Beta LLC (\"Provider\").", "Effective date: 2026-01-01", "1. Services. The Provider shall perform the services.", "2. Term. This Agreement ends on 2026-12-31.", "IN WITNESS WHEREOF the parties have signed."];
    const save = async (name: string) => {
      const input = await prepareDocument(pdfFile(name, samplePdf(contract)), { locale: "en", region: "intl-us", folders: await ds.listFolders() });
      expect(input.type).toBe("contract");
      return saveDocument(ds, input, "Text recognized");
    };
    const keyOf = async (folderId: string) => (await ds.listFolders()).find((f) => f.id === folderId)?.systemKey;
    expect((await ds.listFolders()).some((f) => f.systemKey === "work")).toBe(false);
    const a = await save("a.pdf");
    expect(await keyOf(a.folderId)).toBe("work_contracts");
    expect((await save("b.pdf")).folderId).toBe(a.folderId);
    expect((await ds.listFolders()).filter((f) => f.path.startsWith("work")).map((f) => f.systemKey)).toEqual(["work", "work_contracts"]);
    // a folder chosen by hand is never overruled
    const inbox = (await ds.listFolders()).find((f) => f.systemKey === "inbox")!;
    const chosen = await prepareDocument(pdfFile("c.pdf", samplePdf(contract)), { locale: "en", region: "intl-us", folders: await ds.listFolders(), folderId: inbox.id });
    expect((await saveDocument(ds, chosen, "Text recognized")).folderPath).toBe(inbox.path);
  });

  it("takes over the reminders of a PDF from the phone, the words somebody wrote among them", async () => {
    const ds = await source();
    const reminders = [
      { kind: "passport_expiry", fieldKey: "expiryDate", dueDate: "2031-05-02", leadTimes: [{ months: 9 }], enabled: false },
      { kind: "custom", title: "Have photos taken", dueDate: "2030-07-01", leadTimes: [{ days: 7 }], enabled: true },
      { kind: "custom", dueDate: "2030-07-01", leadTimes: [{ days: 0 }], enabled: true },
    ];
    const meta = DocumentMeta.parse({
      schema: DOCUMENT_SCHEMA_VERSION,
      id: "01JH0000000000000000000001",
      region: "intl-us",
      title: "Passport Anna",
      type: "passport",
      capturedAt: "2026-12-16T10:00:00+08:00",
      source: { kind: "camera" },
      folder: "Identity",
      sensitivity: "sensitive",
      pages: 1,
      fields: [{ key: "expiryDate", value: "2031-05-02", confidence: 1, confirmed: true }],
      reminders,
      version: { number: 1, author: { kind: "user" }, createdAt: "2026-12-16T10:00:00+08:00" },
    });
    const input = await prepareDocument(pdfFile("passport.pdf", await embedDocumentMeta(samplePdf(["PASSPORT"]), meta)), { locale: "en", region: "intl-us", folders: await ds.listFolders() });
    const doc = await saveDocument(ds, input, "Text recognized");
    expect(doc.reminders.map(({ kind, fieldKey, title, dueDate, leadTimes, enabled }) => ({ kind, fieldKey, title, dueDate, leadTimes, enabled }))).toEqual([
      { ...reminders[0], title: "Passport Anna" },
      { ...reminders[1], fieldKey: undefined },
      { ...reminders[2], fieldKey: undefined, title: "Passport Anna" },
    ]);
  });

  it("files tax papers by their year", async () => {
    const ds = await source();
    const year = new Date().getFullYear();
    const w2 = (y: number) => ({ type: "tax_form" as const, fields: [{ key: "taxYear", value: y, confidence: 1, confirmed: true }], documentDate: null });
    const now = await placeFor(w2(year), await ds.listFolders());
    expect(now).toMatchObject({ folder: { systemKey: "tax_year" } });
    expect(now.missing).toBeUndefined();
    const last = await placeFor(w2(year - 1), await ds.listFolders());
    expect(last).toMatchObject({ folder: { systemKey: "tax" }, missing: { key: "tax_year", year: year - 1 } });
    const made = await ds.defaultFolder("tax_year", year - 1);
    expect(made).toMatchObject({ parentId: now.folder.parentId, sensitive: true });
    expect(made.name).toContain(String(year - 1));
    expect((await ds.defaultFolder("tax_year", year - 1)).id).toBe(made.id);
    expect((await ds.defaultFolder("tax_year", year)).id).toBe(now.folder.id);
  });

  it("creates a packet from a template and checks it against the library", async () => {
    const templates = listPacketTemplates({ edition: "intl", includeGeneric: true });
    expect(templates.length).toBeGreaterThan(0);
    const ds = await source(true);
    const packet = await ds.createPacket({ templateId: templates[0]!.id });
    expect(packet.items.length).toBeGreaterThan(0);
    for (const item of packet.items) expect(["found", "missing", "expired", "partial"]).toContain(item.status);
  });

  it("searches the sample library with field filters", async () => {
    const ds = await source(true);
    const { hits } = await ds.search({ q: "sunlight amount>50" });
    expect(hits.length).toBeGreaterThan(0);
    expect(hits[0]!.document.type).toBe("receipt");
  });
});
