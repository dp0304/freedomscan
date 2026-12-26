import { PDFDict, PDFName, PDFRawStream } from "@cantoo/pdf-lib";
import { describe, expect, it } from "vitest";
import { imagesToPdf } from "../src/create.ts";
import { getPdfInfo } from "../src/info.ts";
import { loadPdf } from "../src/pdf.ts";
import { jpegsToPdf } from "../src/photos.ts";
import { jpegImage, pngImage } from "./helpers/fixtures.ts";

/** EXIF orientation as the first segment of a JPEG. */
function turned(jpeg: Uint8Array, orientation: number): Uint8Array {
  const exif = [0xff, 0xe1, 0, 34, 0x45, 0x78, 0x69, 0x66, 0, 0, 0x4d, 0x4d, 0, 42, 0, 0, 0, 8, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, orientation, 0, 0, 0, 0, 0, 0];
  return new Uint8Array([0xff, 0xd8, ...exif, ...jpeg.subarray(2)]);
}

describe("jpegsToPdf", () => {
  it("makes the same pages as imagesToPdf, without the library", async () => {
    const a = await jpegImage(600, 800, { color: true });
    const b = await jpegImage(900, 500);
    const specs = [
      { bytes: a.bytes, dpi: 100 },
      { bytes: b.bytes, dpi: 72, size: "A4" as const },
      { bytes: turned(b.bytes, 6), dpi: 150, size: "Letter" as const },
      { bytes: turned(b.bytes, 6), dpi: 150 },
    ];
    const small = await getPdfInfo(jpegsToPdf(specs, { title: "租約 – 12 號 (正本)", language: "zh-Hant" })!);
    const full = await getPdfInfo(await imagesToPdf(specs.map((s) => ({ image: { bytes: s.bytes, mimeType: "image/jpeg", width: 1, height: 1, dpi: s.dpi }, size: s.size ?? "fit" }))));
    expect(small.pageCount).toBe(4);
    expect(small.title).toBe("租約 – 12 號 (正本)");
    small.pages.forEach((p, i) => {
      expect(p.widthPt).toBeCloseTo(full.pages[i]!.widthPt, 2);
      expect(p.heightPt).toBeCloseTo(full.pages[i]!.heightPt, 2);
    });
    // Turned pictures stand upright.
    expect(small.pages[3]!.heightPt).toBeGreaterThan(small.pages[3]!.widthPt);
  });

  it("puts the JPEG in as it is", async () => {
    const { bytes } = await jpegImage(300, 400, { color: true });
    const doc = await loadPdf(jpegsToPdf([{ bytes }])!);
    const pictures = doc.context
      .enumerateIndirectObjects()
      .map(([, o]) => o)
      .filter((o): o is PDFRawStream => o instanceof PDFRawStream && o.dict.get(PDFName.of("Subtype")) === PDFName.of("Image"));
    expect(pictures).toHaveLength(1);
    expect(Buffer.from(pictures[0]!.contents).equals(Buffer.from(bytes))).toBe(true);
    expect(doc.catalog.lookupMaybe(PDFName.of("ViewerPreferences"), PDFDict)).toBeUndefined();
  });

  it("is read by pdf.js without complaints", async () => {
    const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
    const { bytes } = await jpegImage(300, 400);
    const pdf = jpegsToPdf([{ bytes }, { bytes }], { title: "Pay stubs", language: "en" })!;
    const task = pdfjs.getDocument({ data: pdf.slice(), stopAtErrors: true, verbosity: 0 });
    const doc = await task.promise;
    expect(doc.numPages).toBe(2);
    expect((await doc.getMetadata()).info).toMatchObject({ Title: "Pay stubs", Language: "en" });
    const ops = await (await doc.getPage(2)).getOperatorList();
    expect(ops.fnArray).toContain(pdfjs.OPS.paintImageXObject);
    await task.destroy();
  });

  it("leaves what it cannot place to imagesToPdf", async () => {
    const jpeg = await jpegImage(20, 20);
    expect(jpegsToPdf([])).toBeNull();
    expect(jpegsToPdf([{ bytes: jpeg.bytes }, { bytes: pngImage(20, 20).bytes }])).toBeNull();
    expect(jpegsToPdf([{ bytes: new Uint8Array([0xff, 0xd8, 0xff]) }])).toBeNull();
  });
});
