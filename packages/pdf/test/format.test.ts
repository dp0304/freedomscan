import { describe, expect, it } from "vitest";
import { PDFDocument } from "@cantoo/pdf-lib";
import {
  embedDocumentMeta,
  extractText,
  getPdfInfo,
  imagesToPdf,
  parseDocumentJson,
  readDocumentId,
  readDocumentMeta,
  readDocumentMetaDetailed,
} from "../src/index.ts";
import { jpegImage, layoutWords, pngImage, sampleMeta } from "./helpers/fixtures.ts";
import { utf8String } from "../src/util/bytes.ts";

const near = (a: number, b: number, tol = 0.01) => Math.abs(a - b) <= tol;

describe("imagesToPdf + text layer", () => {
  it("writes a searchable invisible text layer that round-trips Latin, Chinese and Japanese words", async () => {
    const words = layoutWords([
      ["Invoice", "No.", "2026-0042"],
      ["自由掃描", "文件"],
      ["日本語の", "テキスト"],
      ["한국어", "텍스트"],
    ]);
    const pdf = await imagesToPdf([{ image: await jpegImage(800, 1000, { dpi: 100 }), words }]);
    const [page] = await extractText(pdf);
    expect(page!.page).toBe(1);
    // Latin words keep their spaces, CJK words join without spaces, Hangul keeps spaces.
    expect(page!.text).toBe("Invoice No. 2026-0042\n自由掃描文件\n日本語のテキスト\n한국어 텍스트");
    expect(page!.text).toContain("掃描");
    // Every input word comes back with (almost) the same box.
    expect(page!.words.map((w) => w.text)).toEqual(words.map((w) => w.text));
    for (const [i, w] of page!.words.entries()) {
      const src = words[i]!;
      expect(near(w.box[0], src.box[0])).toBe(true);
      expect(near(w.box[1], src.box[1])).toBe(true);
      expect(near(w.box[3], src.box[3])).toBe(true);
      // CJK words may extend to the next word to join seamlessly; Latin words are exact.
      if (/^[\x20-\x7e]+$/.test(src.text)) expect(near(w.box[2], src.box[2])).toBe(true);
      else expect(w.box[2]).toBeGreaterThanOrEqual(src.box[2] - 0.01);
    }
  });

  it("handles supplementary characters, vertical CJK words and empty input words", async () => {
    const pdf = await imagesToPdf([
      {
        image: pngImage(600, 800, { kind: "gray" }),
        words: [
          { text: "𠀋𡈽 emoji 😀", box: [0.1, 0.1, 0.6, 0.14] },
          { text: "縦書き", box: [0.8, 0.2, 0.84, 0.5] },
          { text: "   ", box: [0.1, 0.6, 0.2, 0.62] },
          { text: "bad box", box: [0.5, 0.5, 0.5, 0.5] },
        ],
      },
    ]);
    const [page] = await extractText(pdf);
    expect(page!.text).toContain("𠀋𡈽 emoji 😀");
    expect(page!.text).toContain("縦書き");
    expect(page!.text).not.toContain("bad box");
    const vertical = page!.words.find((w) => w.text === "縦書き")!;
    expect(vertical).toBeDefined();
    expect(near(vertical.box[0], 0.8, 0.02)).toBe(true);
    expect(near(vertical.box[1], 0.2, 0.02)).toBe(true);
    expect(near(vertical.box[3], 0.5, 0.02)).toBe(true);
  });

  it("sizes pages from image DPI, supports A4/Letter centering and EXIF-free PNG passthrough", async () => {
    const pdf = await imagesToPdf([
      { image: await jpegImage(600, 900, { dpi: 150 }) },
      { image: pngImage(300, 200, { kind: "bilevel", dpi: 100 }), size: "A4" },
      { image: pngImage(200, 100, { kind: "rgb", dpi: 50 }), size: "Letter" },
      { image: pngImage(120, 60, { kind: "rgba", dpi: 72 }) },
    ]);
    const info = await getPdfInfo(pdf);
    expect(info.pageCount).toBe(4);
    expect(info.pages[0]).toEqual({ widthPt: 288, heightPt: 432, rotation: 0 });
    // landscape image → landscape A4
    expect(info.pages[1]!.widthPt).toBeCloseTo(841.89, 1);
    expect(info.pages[1]!.heightPt).toBeCloseTo(595.28, 1);
    expect(info.pages[2]!.widthPt).toBeCloseTo(792, 1);
    expect(info.pages[3]).toEqual({ widthPt: 120, heightPt: 60, rotation: 0 });
    expect(info.encrypted).toBe(false);
    expect(info.hasDocumentMeta).toBe(false);

    // The 1-bit PNG is stored as a 1-bit Flate image (not inflated to 8-bit RGB).
    const doc = await PDFDocument.load(pdf);
    const images = doc.context
      .enumerateIndirectObjects()
      .map(([, o]) => o)
      .filter((o): o is import("@cantoo/pdf-lib").PDFRawStream => "dict" in o && String((o as { dict: { get: (k: unknown) => unknown } }).dict.get(doc.context.obj("Subtype"))) === "/Image");
    const bpcs = images.map((s) => String(s.dict.get(doc.context.obj("BitsPerComponent"))));
    expect(bpcs).toContain("1");
  });

  it("rejects empty input and non-image bytes with clear errors", async () => {
    await expect(imagesToPdf([])).rejects.toMatchObject({ code: "invalid_argument" });
    await expect(
      imagesToPdf([{ image: { bytes: new Uint8Array([1, 2, 3]), mimeType: "image/jpeg", width: 1, height: 1 } }]),
    ).rejects.toMatchObject({ code: "unsupported_image" });
  });
});

describe("document.json", () => {
  it("embeds at creation and reads back validated metadata", async () => {
    const meta = sampleMeta();
    const pdf = await imagesToPdf([{ image: await jpegImage(400, 500) }], { meta });
    const read = await readDocumentMeta(pdf);
    expect(read).toEqual(meta);
    expect(await readDocumentId(pdf)).toBe(meta.id);
    const info = await getPdfInfo(pdf);
    expect(info.title).toBe(meta.title);
    expect(info.hasDocumentMeta).toBe(true);
  });

  it("mirrors id/type/title/tags in the Info dictionary and XMP, attaches with AFRelationship Data", async () => {
    const meta = sampleMeta();
    const pdf = await embedDocumentMeta(await imagesToPdf([{ image: await jpegImage(300, 300) }]), meta);
    const doc = await PDFDocument.load(pdf);
    expect(doc.getTitle()).toBe(meta.title);
    const info = doc.context.lookup(doc.context.trailerInfo.Info) as import("@cantoo/pdf-lib").PDFDict;
    const text = (k: string) => (info.lookup(doc.context.obj(k) as never) as unknown as { decodeText(): string }).decodeText();
    expect(text("FreedomscanId")).toBe(meta.id);
    expect(text("FreedomscanType")).toBe("receipt");
    expect(text("FreedomscanSchema")).toBe("freedomscan.document/1.0");
    expect(text("Keywords")).toBe("日用品, Costco run");

    const xmpStream = doc.catalog.lookup(doc.context.obj("Metadata") as never) as import("@cantoo/pdf-lib").PDFRawStream;
    const xmp = utf8String(xmpStream.contents);
    expect(xmp).toContain("<fs:id>01JFZ6Q8K3V5W7X9Y2Z4A6B8C0</fs:id>");
    expect(xmp).toContain("<fs:type>receipt</fs:type>");
    expect(xmp).toContain("收據 Costco 83.20");
    expect(xmp).toContain("<rdf:li>日用品</rdf:li>");

    const attachments = doc.getAttachments();
    expect(attachments.map((a) => a.name)).toEqual(["document.json"]);
    expect(attachments[0]!.mimeType).toBe("application/json");
    expect(attachments[0]!.afRelationship).toBe("Data");
    const af = doc.catalog.lookup(doc.context.obj("AF") as never) as import("@cantoo/pdf-lib").PDFArray;
    expect(af.size()).toBe(1);
  });

  it("replaces document.json instead of adding a second copy", async () => {
    const pdf1 = await imagesToPdf([{ image: await jpegImage(300, 300) }], { meta: sampleMeta() });
    const meta2 = sampleMeta({ title: "Receipt v2", version: { number: 2, author: { kind: "ai", name: "Claude" }, createdAt: "2026-03-15T09:00:00Z" } });
    const pdf2 = await embedDocumentMeta(pdf1, meta2);
    const doc = await PDFDocument.load(pdf2);
    expect(doc.getAttachments().filter((a) => a.name === "document.json")).toHaveLength(1);
    expect((await readDocumentMeta(pdf2))?.title).toBe("Receipt v2");
    // the original bytes are untouched
    expect((await readDocumentMeta(pdf1))?.title).toBe(sampleMeta().title);
  });

  it("returns null for foreign PDFs and reports why in the detailed reader", async () => {
    const foreign = await PDFDocument.create();
    foreign.addPage();
    const bytes = await foreign.save();
    expect(await readDocumentMeta(bytes)).toBeNull();
    expect(await readDocumentMetaDetailed(bytes)).toEqual({ status: "absent" });

    const other = await PDFDocument.create();
    other.addPage();
    await other.attach(new TextEncoder().encode('{"hello":1}'), "document.json", { mimeType: "application/json" });
    const withJunk = await other.save();
    expect(await readDocumentMeta(withJunk)).toBeNull();
    expect((await readDocumentMetaDetailed(withJunk)).status).toBe("invalid");
  });

  it("accepts newer 1.x documents (additive fields) and rejects 2.x", () => {
    const newer = { ...sampleMeta(), schema: "freedomscan.document/1.4", futureField: { x: 1 } };
    const r = parseDocumentJson(JSON.stringify(newer));
    expect(r.status).toBe("ok");
    if (r.status === "ok") {
      expect(r.schemaVersion).toBe("freedomscan.document/1.4");
      expect(r.meta.id).toBe(newer.id);
      expect("futureField" in r.meta).toBe(false);
    }
    expect(parseDocumentJson(JSON.stringify({ ...sampleMeta(), schema: "freedomscan.document/2.0" }))).toEqual({
      status: "unsupported_version",
      schemaVersion: "freedomscan.document/2.0",
    });
  });

  it("refuses to embed invalid metadata", async () => {
    const pdf = await imagesToPdf([{ image: await jpegImage(100, 100) }]);
    await expect(embedDocumentMeta(pdf, { ...sampleMeta(), type: "nope" as never })).rejects.toMatchObject({ code: "invalid_argument" });
  });

  it("throws invalid_pdf for non-PDF bytes", async () => {
    await expect(readDocumentMeta(new TextEncoder().encode("hello world, not a pdf"))).rejects.toMatchObject({ code: "invalid_pdf" });
    await expect(getPdfInfo(new Uint8Array(0))).rejects.toMatchObject({ code: "invalid_pdf" });
  });
});
