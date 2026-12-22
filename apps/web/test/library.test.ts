import { describe, expect, it } from "vitest";
import { listPacketTemplates } from "@freedomscan/regions";
import { LocalDataSource } from "../src/data/local-source.ts";
import { MemoryStore } from "../src/data/store.ts";
import { prepareDocument } from "../src/features/upload/ingest.ts";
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
    const input = await prepareDocument(pdfFile("scan_001.pdf", samplePdf(text)), { locale: "en", folders: await ds.listFolders() });
    expect(input.type).toBe("receipt");
    expect(input.title).toMatch(/costco/i);
    expect(input.fields?.some((f) => f.key === "total")).toBe(true);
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
    const { hits } = await ds.search({ q: "costco amount>50" });
    expect(hits.length).toBeGreaterThan(0);
    expect(hits[0]!.document.type).toBe("receipt");
  });
});
