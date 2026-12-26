import { describe, expect, it } from "vitest";
import { PDFArray, PDFDocument, PDFDict, PDFName, type PDFStream } from "@cantoo/pdf-lib";
import {
  addWatermark,
  annotate,
  decryptPdf,
  editPages,
  encryptPdf,
  extractText,
  getPdfInfo,
  imagesToPdf,
  isPdfError,
  listFormFields,
  mergePdfs,
  readDocumentMeta,
  splitPdf,
  stampImage,
  type TextPainter,
} from "../src/index.ts";
import { decodeStream } from "../src/textlayer.ts";
import { pngImage, testFont } from "./helpers/fixtures.ts";
import { LOCKED, RESTRICTED } from "./helpers/locked.ts";

/** n pages, each with the searchable word "PageN" (and a distinct size per page). */
async function numbered(n: number, prefix = "Page"): Promise<Uint8Array> {
  const pages = [];
  for (let i = 1; i <= n; i++) {
    pages.push({ image: pngImage(200, 260 + i * 10, { kind: "gray", dpi: 72 }), words: [{ text: `${prefix}${i}`, box: [0.1, 0.1, 0.5, 0.2] as [number, number, number, number] }] });
  }
  return imagesToPdf(pages);
}

const texts = async (pdf: Uint8Array, opts = {}) => (await extractText(pdf, opts)).map((p) => p.text.trim());

describe("merge / split / edit", () => {
  it("merges whole files and page subsets in order", async () => {
    const a = await numbered(3, "A");
    const b = await numbered(2, "B");
    const merged = await mergePdfs([a, { pdf: b, pages: [2] }, { pdf: a, pages: [3, 1] }]);
    expect(await texts(merged)).toEqual(["A1", "A2", "A3", "B2", "A3", "A1"]);
    await expect(mergePdfs([a, { pdf: b, pages: [5] }])).rejects.toSatisfy((e: unknown) => isPdfError(e, "page_out_of_range"));
  });

  it("splits by ranges, every N and groups", async () => {
    const pdf = await numbered(5);
    const byRange = await splitPdf(pdf, { ranges: [[1, 2], [3, 5]] });
    expect(await Promise.all(byRange.map((p) => texts(p)))).toEqual([["Page1", "Page2"], ["Page3", "Page4", "Page5"]]);
    const everyTwo = await splitPdf(pdf, { everyN: 2 });
    expect((await Promise.all(everyTwo.map(getPdfInfo))).map((i) => i.pageCount)).toEqual([2, 2, 1]);
    const groups = await splitPdf(pdf, { groups: [[5, 1], [3]] });
    expect(await texts(groups[0]!)).toEqual(["Page5", "Page1"]);
  });

  it("rotates, deletes, reorders, inserts and crops", async () => {
    const pdf = await numbered(3);
    const other = await numbered(1, "X");
    const out = await editPages(pdf, [
      { op: "rotate", pages: [1], degrees: 90 },
      { op: "reorder", order: [3, 1, 2] },
      { op: "delete", pages: [3] },
      { op: "insert_blank", after: 0, size: "A4" },
      { op: "insert_pdf", after: 3, pdf: other },
      { op: "crop", pages: [2], box: [0, 0, 0.5, 0.5] },
    ]);
    const info = await getPdfInfo(out);
    expect(info.pageCount).toBe(4);
    expect(await texts(out)).toEqual(["", "Page3", "Page1", "X1"]);
    expect(info.pages[2]!.rotation).toBe(90);
    expect(info.pages[0]!.widthPt).toBeCloseTo(595.28, 1);
    // Page3 was 200x290pt; the crop keeps its top-left quarter.
    expect(info.pages[1]!.widthPt).toBeCloseTo(100, 1);
    expect(info.pages[1]!.heightPt).toBeCloseTo(145, 1);
    await expect(editPages(pdf, [{ op: "delete", pages: [1, 2, 3] }])).rejects.toSatisfy((e: unknown) => isPdfError(e, "invalid_argument"));
    await expect(editPages(pdf, [{ op: "reorder", order: [1, 1, 2] }])).rejects.toSatisfy((e: unknown) => isPdfError(e, "invalid_argument"));
    expect((await getPdfInfo(pdf)).pageCount).toBe(3); // original untouched
  });
});

describe("encrypt / decrypt", () => {
  it("round-trips a password with AES-256", async () => {
    const pdf = await numbered(1);
    const locked = await encryptPdf(pdf, { userPassword: "s3cret" });
    expect((await getPdfInfo(locked)).encrypted).toBe(true);
    await expect(extractText(locked)).rejects.toSatisfy((e: unknown) => isPdfError(e, "encrypted"));
    expect(await texts(locked, { password: "s3cret" })).toEqual(["Page1"]);
    await expect(decryptPdf(locked, "wrong")).rejects.toSatisfy((e: unknown) => isPdfError(e, "wrong_password"));
    const unlocked = await decryptPdf(locked, "s3cret");
    expect((await getPdfInfo(unlocked)).encrypted).toBe(false);
    expect(await texts(unlocked)).toEqual(["Page1"]);
  });

  it("opens files that other programs locked together with their structure, and keeps what they say about themselves", async () => {
    // Nobody can count the pages of the first one without the password.
    expect(await getPdfInfo(LOCKED)).toMatchObject({ encrypted: true, pageCount: 0, pages: [] });
    await expect(decryptPdf(LOCKED, "Secret")).rejects.toSatisfy((e: unknown) => isPdfError(e, "wrong_password"));
    const open = await decryptPdf(LOCKED, "secret");
    expect(await getPdfInfo(open)).toMatchObject({ encrypted: false, pageCount: 1, title: "Lease 租約" });
    expect((await listFormFields(open)).map((f) => [f.name, f.value])).toEqual([["Name", "Jane Doe"]]);
    // The second one opens for everybody.
    expect(await getPdfInfo(RESTRICTED)).toMatchObject({ encrypted: true, pageCount: 1, title: "Lease" });
    expect((await getPdfInfo(await mergePdfs([RESTRICTED, open]))).pageCount).toBe(2);
  });

  it("says of a damaged file that it is damaged, whatever is to be done with it", async () => {
    const damaged = new TextEncoder().encode(`%PDF-1.7\n${"x".repeat(4000)}`);
    const round = new TextEncoder().encode("%PDF-1.7\n2 0 obj\n<< /Type /Catalog /Pages 3 0 R >>\nendobj\n3 0 obj\n<< /Type /Pages /Kids [3 0 R 3 0 R] /Count 2 >>\nendobj\ntrailer\n<< /Root 2 0 R /Size 4 >>\nstartxref\n0\n%%EOF\n");
    // Twice the same pages that contain twice the same pages …, forty times: a million million of them.
    const steps = Array.from({ length: 40 }, (_, i) => `${3 + i} 0 obj\n<< /Type /Pages /Kids [${4 + i} 0 R ${4 + i} 0 R] /Count 2 >>\nendobj\n`).join("");
    const many = new TextEncoder().encode(`%PDF-1.7\n2 0 obj\n<< /Type /Catalog /Pages 3 0 R >>\nendobj\n${steps}43 0 obj\n<< /Type /Page /MediaBox [0 0 9 9] >>\nendobj\ntrailer\n<< /Root 2 0 R /Size 44 >>\nstartxref\n0\n%%EOF\n`);
    for (const file of [damaged, round, many]) {
      for (const use of [getPdfInfo, readDocumentMeta, listFormFields, (f: Uint8Array) => mergePdfs([f, f]), (f: Uint8Array) => encryptPdf(f, { userPassword: "x" }), (f: Uint8Array) => splitPdf(f, { everyN: 1 })])
        await expect(use(file)).rejects.toSatisfy((e: unknown) => isPdfError(e, "invalid_pdf"));
    }
  });
});

describe("watermark / stamp / annotate", () => {
  it("adds a CJK watermark as an artifact on every page", async () => {
    const pdf = await numbered(2);
    const text = "僅供租屋申請使用 2026-12-21";
    const out = await addWatermark(pdf, { text, font: testFont(text), tiled: true });
    const withArtifacts = await texts(out, { includeArtifacts: true });
    expect(withArtifacts.every((t) => t.replace(/\s+/g, "").includes("僅供租屋申請使用"))).toBe(true);
    expect(await texts(out)).toEqual(["Page1", "Page2"]);
    await expect(addWatermark(pdf, { text: "僅供" })).rejects.toSatisfy((e: unknown) => isPdfError(e, "font_required"));
  });

  it("draws a watermark no font covers as one picture, in the same places", async () => {
    const pdf = await numbered(2);
    const paint: TextPainter = async (text) => ({ ...pngImage(80, 13, { kind: "rgba" }), em: 80 / Array.from(text).length });
    /** Pictures and drawings on each page. */
    const count = async (bytes: Uint8Array) =>
      (await PDFDocument.load(bytes)).getPages().map((p) => {
        const res = p.node.Resources()!.lookup(PDFName.of("XObject"), PDFDict);
        const contents = p.node.Contents();
        const streams = contents instanceof PDFArray ? contents.asArray().map((_, i) => contents.lookup(i)) : [contents];
        return {
          images: new Set(res.keys().filter((k) => (res.lookup(k) as { dict?: PDFDict }).dict?.get(PDFName.of("Subtype"))?.toString() === "/Image").map((k) => res.get(k))).size,
          drawn: streams.map((s) => new TextDecoder("latin1").decode(decodeStream(s as PDFStream))).join("\n").match(/ Do\b/g)!.length,
        };
      });
    const before = await count(pdf);
    const one = await count(await addWatermark(pdf, { text: "僅供租屋申請", paint }));
    const many = await count(await addWatermark(pdf, { text: "僅供租屋申請", paint, tiled: true }));
    before.forEach((b, i) => {
      expect(one[i]).toEqual({ images: b.images + 1, drawn: b.drawn + 1 });
      expect(many[i]!.images).toBe(b.images + 1);
      expect(many[i]!.drawn).toBeGreaterThan(b.drawn + 8);
    });
  });

  it("stamps a transparent PNG and flattens annotations", async () => {
    const pdf = await numbered(1);
    const stamped = await stampImage(pdf, { image: pngImage(60, 30, { kind: "rgba" }), page: 1, box: [0.6, 0.8, 0.95, 0.95] });
    const doc = await PDFDocument.load(stamped);
    const xobjects = doc.getPage(0).node.Resources()!.lookup(PDFName.of("XObject"), PDFDict);
    const images = xobjects.keys().map((k) => xobjects.lookup(k)).filter((s) => (s as { dict?: PDFDict }).dict?.get(PDFName.of("Subtype"))?.toString() === "/Image");
    expect(images.length).toBe(2);
    expect(images.some((s) => (s as unknown as { dict: PDFDict }).dict.has(PDFName.of("SMask")))).toBe(true);

    const annotated = await annotate(pdf, [
      { kind: "highlight", page: 1, boxes: [[0.1, 0.1, 0.5, 0.2]] },
      { kind: "text", page: 1, box: [0.1, 0.5, 0.9, 0.7], text: "Checked by accountant" },
      { kind: "ink", page: 1, paths: [[{ x: 0.1, y: 0.8 }, { x: 0.3, y: 0.85 }, { x: 0.5, y: 0.8 }]] },
      { kind: "stamp", page: 1, box: [0.55, 0.3, 0.95, 0.42], label: "PAID" },
    ]);
    const [t] = await texts(annotated);
    expect(t).toContain("Page1");
    expect(t).toContain("Checked by accountant");
    expect(t).toContain("PAID");
  });
});
