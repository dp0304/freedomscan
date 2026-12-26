import { describe, expect, it } from "vitest";
import { PDFDocument, PDFName, PDFRawStream } from "@cantoo/pdf-lib";
import { extractText, imagesToPdf, readDocumentMeta, redact, textToPdf } from "../src/index.ts";
import { decodeImageXObject } from "../src/image/pdf-image.ts";
import { bytesToLatin1, indexOfBytes } from "../src/util/bytes.ts";
import { codec, jpegImage, layoutWords, sampleMeta, whiteRasterizer } from "./helpers/fixtures.ts";

const deps = { codec, rasterizer: whiteRasterizer };
const flat = (s: string) => s.replace(/\s+/g, "");

describe("redact", () => {
  it("burns scanned pages and removes the words and document.json fields underneath", async () => {
    const words = layoutWords([["Name", "王小明"], ["ID", "A123456789"]]);
    const idBox = words[3]!.box;
    const image = await jpegImage(800, 1000, { dpi: 100, seed: 7 });
    const meta = sampleMeta({
      fields: [
        { key: "idNumber", value: "A123456789", confidence: 0.9 },
        { key: "name", value: "王小明", confidence: 0.9, page: 1, box: words[1]!.box },
      ],
      contentHash: "sha256:abc",
    });
    const pdf = await imagesToPdf([{ image, words }], { meta });
    const out = await redact(pdf, [{ page: 1, box: [idBox[0] - 0.01, idBox[1] - 0.01, idBox[2] + 0.01, idBox[3] + 0.01] }], deps);

    const [page] = await extractText(out);
    expect(page!.text).not.toContain("A123456789");
    expect(flat(page!.text)).toContain("Name王小明ID");

    // Pixels under the region are black; the original JPEG data is gone from the file.
    const doc = await PDFDocument.load(out);
    const xo = doc.getPage(0).node.Resources()!.lookup(PDFName.of("XObject"));
    const imgStream = [...(xo as unknown as { entries(): [PDFName, unknown][] }).entries()]
      .map(([k]) => (xo as unknown as { lookup(k: PDFName): unknown }).lookup(k))
      .find((s): s is PDFRawStream => s instanceof PDFRawStream && s.dict.get(PDFName.of("Subtype")) === PDFName.of("Image"))!;
    const decoded = await decodeImageXObject(imgStream, codec);
    const r = decoded!.raster;
    const cx = Math.round(((idBox[0] + idBox[2]) / 2) * r.width);
    const cy = Math.round(((idBox[1] + idBox[3]) / 2) * r.height);
    const px = (cy * r.width + cx) * 4;
    expect(r.data[px]! + r.data[px + 1]! + r.data[px + 2]!).toBeLessThan(40);
    // Only the burned image remains in the file (the original stream object is gone).
    const images = doc.context.enumerateIndirectObjects().filter(([, o]) => o instanceof PDFRawStream && o.dict.get(PDFName.of("Subtype")) === PDFName.of("Image"));
    expect(images.length).toBe(1);
    expect(indexOfBytes(out, image.bytes)).toBe(-1);

    const after = await readDocumentMeta(out);
    expect(after!.fields.map((f) => f.key)).toEqual(["name"]);
    expect(after!.contentHash).toBeUndefined();
  });

  it("takes the data out in whatever way it is printed, with its reminder, and leaves what is still to be read", async () => {
    const words = layoutWords([
      ["Born", "民國77年3月5日"],
      ["Valid", "until", "31", "Mar", "2033"],
      ["Total", "1,234.50"],
      ["Agent", "Erika", "Beispiel"],
      ["Fee", "80"],
    ]);
    const [born, , , , , , , total, , , surname] = words.slice(1).map((w) => w.box);
    const image = await jpegImage(800, 1000, { dpi: 100, seed: 7 });
    // None of them says where it was read.
    const meta = sampleMeta({
      documentDate: "1988-03-05",
      fields: [
        { key: "birthDate", value: "1988-03-05", confidence: 0.9 },
        { key: "expiryDate", value: "2033-03-31", confidence: 0.9 },
        { key: "total", value: 1234.5, currency: "USD", confidence: 0.9 },
        { key: "agent", value: "Erika Beispiel", confidence: 0.9 },
        { key: "fee", value: 80, confidence: 0.9 },
        { key: "contact", value: "Beispiel", confidence: 0.9 },
      ],
      reminders: [
        { kind: "custom", title: "Total", dueDate: "2033-03-01", leadTimes: [{ days: 7 }], fieldKey: "total", enabled: true },
        { kind: "id_expiry", title: "Pass", dueDate: "2033-03-01", leadTimes: [{ days: 7 }], fieldKey: "expiryDate", enabled: true },
      ],
    });
    // The second page says the surname once more.
    const second = await jpegImage(800, 1000, { dpi: 100, seed: 8 });
    const pdf = await imagesToPdf([{ image, words }, { image: second, words: layoutWords([["signed", "Beispiel"]]) }], { meta });
    const out = await redact(pdf, [born!, total!, surname!].map((box) => ({ page: 1, box })), deps);
    const after = await readDocumentMeta(out);
    expect(after!.fields.map((f) => f.key)).toEqual(["expiryDate", "agent", "fee", "contact"]);
    expect(after!.documentDate).toBeNull();
    expect(after!.reminders.map((r) => r.fieldKey)).toEqual(["expiryDate"]);
    // The first name is half of the agent's, and it stands nowhere else.
    const [first] = words.filter((w) => w.text === "Erika");
    const fewer = await readDocumentMeta(await redact(pdf, [{ page: 1, box: first!.box }], deps));
    expect(fewer!.fields.map((f) => f.key)).toEqual(["birthDate", "expiryDate", "total", "fee", "contact"]);
    expect(fewer!.reminders).toHaveLength(2);
  });

  it("rasterizes pages with real text and keeps only the remaining words", async () => {
    const pdf = await textToPdf({ title: "Account", markdown: "Customer number 987654321 is confidential.\n\nKeep this line." });
    const [before] = await extractText(pdf);
    const secret = before!.words.find((w) => w.text === "987654321")!;
    const out = await redact(pdf, [{ page: 1, box: secret.box }], deps);
    const [page] = await extractText(out);
    expect(page!.text).not.toContain("987654321");
    expect(page!.text).toContain("Keep this line.");
    expect(page!.text).toContain("Customer number");
    expect(bytesToLatin1(out)).not.toContain("/Helvetica");
  });
});
