/** Files of a few hundred bytes that unpack to gigabytes: they are refused at once (`src/util/unpack.ts`). */
import { deflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { PDFContext, PDFRawStream, decodePDFRawStream, type PDFDict } from "@cantoo/pdf-lib";
import { getPdfInfo, imagesToPdf } from "../src/index.ts";
import { loadPdf } from "../src/pdf.ts";
import { jpegImage } from "./helpers/fixtures.ts";

const MB = 1024 * 1024;

/** A PDF whose objects lie in `streams` packed streams of `size` megabytes each, which are almost only blanks. */
function bomb(size: number, streams = 1): Uint8Array {
  const plain = Buffer.alloc(size * MB, 0x20);
  plain.write("2 0 << /Type /Catalog /Pages 3 0 R >>", 0);
  // Packed twice, a gigabyte takes a kilobyte.
  const packed = deflateSync(deflateSync(plain, { level: 9 }), { level: 9 });
  const parts = Array.from({ length: streams }, (_, i) => [
    Buffer.from(`${10 + i} 0 obj\n<< /Type /ObjStm /N 1 /First 4 /Filter [/FlateDecode /FlateDecode] /Length ${packed.length} >>\nstream\n`, "latin1"),
    packed,
    Buffer.from("\nendstream\nendobj\n", "latin1"),
  ]);
  const pages = "3 0 obj\n<< /Type /Pages /Kids [4 0 R] /Count 1 >>\nendobj\n4 0 obj\n<< /Type /Page /Parent 3 0 R /MediaBox [0 0 595 842] >>\nendobj\n";
  return new Uint8Array(Buffer.concat([Buffer.from(`%PDF-1.7\n${pages}`, "latin1"), ...parts.flat(), Buffer.from("trailer\n<< /Root 2 0 R /Size 99 >>\nstartxref\n0\n%%EOF\n", "latin1")]));
}

describe("a file that unpacks to far more than a document holds", () => {
  it("is refused when one of its streams is too large", async () => {
    const file = bomb(300);
    expect(file.length).toBeLessThan(3000);
    await expect(getPdfInfo(file)).rejects.toMatchObject({ name: "PdfError", code: "invalid_pdf" });
  });

  it("is refused when many small ones come together", async () => {
    const file = bomb(16, 60);
    const before = process.memoryUsage().arrayBuffers;
    const started = Date.now();
    await expect(getPdfInfo(file)).rejects.toMatchObject({ name: "PdfError", code: "invalid_pdf" });
    // (all sixty would take a gigabyte and several seconds)
    expect(Date.now() - started).toBeLessThan(5000);
    expect(process.memoryUsage().arrayBuffers - before).toBeLessThan(600 * MB);
  });

  it("doesn't stand in the way of the next file, nor of one that is large for a reason", async () => {
    await expect(loadPdf(bomb(300))).rejects.toMatchObject({ code: "invalid_pdf" });
    const { bytes } = await jpegImage(60, 80);
    expect(await getPdfInfo(await imagesToPdf([{ image: { bytes, mimeType: "image/jpeg", width: 60, height: 80 } }]))).toMatchObject({ pageCount: 1 });
    expect(await getPdfInfo(bomb(40, 2))).toMatchObject({ pageCount: 1 });
  });

  it("is not unpacked outside the structure of a file either", () => {
    const packed = deflateSync(deflateSync(Buffer.alloc(300 * MB), { level: 9 }), { level: 9 });
    const dict = PDFContext.create().obj({ Filter: ["FlateDecode", "FlateDecode"] }) as PDFDict;
    expect(() => decodePDFRawStream(PDFRawStream.of(dict, new Uint8Array(packed))).decode()).toThrow(/unpacks/);
  });
});
