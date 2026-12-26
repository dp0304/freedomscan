/** Test fixtures generated in code: rasters, JPEG/PNG bytes, document.json, fonts. */
import { PDFDocument, PDFName, PDFNumber, PDFOperator, PDFOperatorNames, type PDFPage, PDFString, StandardFonts } from "@cantoo/pdf-lib";
import { encode as encodePng } from "fast-png";
import { DOCUMENT_SCHEMA_VERSION, type DocumentMeta } from "@freedomscan/schema";
import type { ImageInput, RasterImage, Rasterizer } from "../../src/types.ts";
import { getPdfInfo } from "../../src/info.ts";
import { createRaster } from "../../src/image/raster.ts";
import { createJsCodec } from "../../src/adapters/js-codec.ts";
import { buildTrueType, type TtGlyph } from "../../src/font/truetype.ts";

export const codec = createJsCodec();

/** Deterministic pseudo-random generator (mulberry32). */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A "scanned page": light paper with dark text-like bars. `noise` adds photo-like texture. */
export function pageRaster(width: number, height: number, opts: { seed?: number; noise?: number; color?: boolean } = {}): RasterImage {
  const rand = rng(opts.seed ?? 1);
  const data = new Uint8ClampedArray(width * height * 4);
  const noise = opts.noise ?? 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const o = (y * width + x) * 4;
      const n = noise ? (rand() - 0.5) * noise : 0;
      const base = 245 + n;
      data[o] = opts.color ? base - 10 * Math.sin(x / 13) : base;
      data[o + 1] = opts.color ? base - 20 * Math.cos(y / 17) : base;
      data[o + 2] = opts.color ? base - 30 * Math.sin((x + y) / 23) : base;
      data[o + 3] = 255;
    }
  }
  // text-like bars
  const lineH = Math.max(4, Math.round(height / 30));
  for (let line = 2; line < 28; line += 2) {
    const y0 = line * lineH;
    let x = Math.round(width * 0.08);
    while (x < width * 0.9) {
      const w = Math.round(width * (0.03 + rand() * 0.08));
      for (let y = y0; y < y0 + lineH * 0.7 && y < height; y++) {
        for (let xx = x; xx < Math.min(width, x + w); xx++) {
          const o = (y * width + xx) * 4;
          data[o] = data[o + 1] = data[o + 2] = 30 + rand() * 20;
        }
      }
      x += w + Math.round(width * 0.015);
    }
  }
  return { width, height, data };
}

export async function jpegImage(width: number, height: number, opts: { seed?: number; noise?: number; color?: boolean; quality?: number; dpi?: number } = {}): Promise<ImageInput> {
  const raster = pageRaster(width, height, opts);
  const bytes = await codec.encodeJpeg(raster, opts.quality ?? 0.9);
  return { bytes, mimeType: "image/jpeg", width, height, dpi: opts.dpi ?? 100 };
}

export function pngImage(width: number, height: number, opts: { kind?: "gray" | "rgb" | "rgba" | "bilevel"; seed?: number; dpi?: number } = {}): ImageInput {
  const raster = pageRaster(width, height, { seed: opts.seed ?? 3 });
  const kind = opts.kind ?? "gray";
  let bytes: Uint8Array;
  if (kind === "rgba") {
    // signature-like: transparent background, dark strokes
    const data = new Uint8Array(width * height * 4);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const o = (y * width + x) * 4;
        const onStroke = Math.abs(y - height / 2 - Math.sin(x / 6) * height * 0.25) < 2;
        data[o] = 20;
        data[o + 1] = 30;
        data[o + 2] = 120;
        data[o + 3] = onStroke ? 255 : 0;
      }
    }
    bytes = encodePng({ width, height, data, channels: 4, depth: 8 });
  } else if (kind === "rgb") {
    const data = new Uint8Array(width * height * 3);
    for (let i = 0; i < width * height; i++) {
      data[i * 3] = raster.data[i * 4]!;
      data[i * 3 + 1] = raster.data[i * 4 + 1]!;
      data[i * 3 + 2] = raster.data[i * 4 + 2]!;
    }
    bytes = encodePng({ width, height, data, channels: 3, depth: 8 });
  } else if (kind === "bilevel") {
    const rowBytes = Math.ceil(width / 8);
    const data = new Uint8Array(rowBytes * height);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        if (raster.data[(y * width + x) * 4]! > 128) data[y * rowBytes + (x >> 3)] |= 0x80 >> (x & 7);
      }
    }
    bytes = encodePng({ width, height, data, channels: 1, depth: 1 });
  } else {
    const data = new Uint8Array(width * height);
    for (let i = 0; i < width * height; i++) data[i] = raster.data[i * 4]!;
    bytes = encodePng({ width, height, data, channels: 1, depth: 8 });
  }
  return { bytes, mimeType: "image/png", width, height, dpi: opts.dpi ?? 100 };
}

export function sampleMeta(overrides: Partial<DocumentMeta> = {}): DocumentMeta {
  return {
    schema: DOCUMENT_SCHEMA_VERSION,
    id: "01JFZ6Q8K3V5W7X9Y2Z4A6B8C0",
    region: "intl-us",
    title: "收據 Costco 83.20",
    type: "receipt",
    language: "zh-Hant",
    documentDate: "2026-03-14",
    capturedAt: "2026-03-14T18:22:05-07:00",
    source: { kind: "camera", mode: "receipt", device: "iPhone" },
    folder: "財務/收據/2026",
    tags: ["日用品", "Costco run"],
    sensitivity: "normal",
    pages: 1,
    fields: [
      { key: "vendor", value: "Costco", confidence: 0.98, page: 1, box: [0.12, 0.05, 0.62, 0.11] },
      { key: "total", value: 83.2, currency: "USD", confidence: 0.96, page: 1, box: [0.55, 0.81, 0.88, 0.86] },
    ],
    reminders: [],
    version: { number: 1, author: { kind: "user", device: "iPhone" }, createdAt: "2026-03-14T18:22:40-07:00" },
    ...overrides,
  };
}

/**
 * A tiny TrueType font with box glyphs for ASCII and the given extra characters (e.g. CJK),
 * so CJK text tests do not depend on system fonts.
 */
export function testFont(extraChars: string, name = "FsTestSans"): Uint8Array {
  const glyphs: TtGlyph[] = [{ advance: 500 }];
  const cmap = new Map<number, number>();
  const box = (w: number): TtGlyph => ({
    advance: w,
    contours: [
      [
        [50, 0],
        [50, 700],
        [w - 50, 700],
        [w - 50, 0],
      ],
    ],
  });
  for (let cp = 0x20; cp < 0x7f; cp++) {
    cmap.set(cp, glyphs.length);
    glyphs.push(cp === 0x20 ? { advance: 280 } : box(560));
  }
  for (const ch of new Set(Array.from(extraChars))) {
    const cp = ch.codePointAt(0)!;
    if (cmap.has(cp)) continue;
    cmap.set(cp, glyphs.length);
    glyphs.push(box(1000));
  }
  return buildTrueType({ familyName: name, postScriptName: name, unitsPerEm: 1000, ascender: 880, descender: -120, glyphs, cmap });
}

/** Words laid out left-to-right on lines, boxes normalized (for text-layer tests). */
export function layoutWords(lines: string[][], opts: { top?: number; lineHeight?: number; charWidth?: number; left?: number } = {}) {
  const words: { text: string; box: [number, number, number, number] }[] = [];
  const top = opts.top ?? 0.1;
  const lh = opts.lineHeight ?? 0.04;
  const cw = opts.charWidth ?? 0.02;
  lines.forEach((line, li) => {
    let x = opts.left ?? 0.08;
    const y0 = top + li * lh * 1.6;
    for (const w of line) {
      const len = Array.from(w).length;
      const width = len * cw * (/[\u3000-\u9fff\uac00-\ud7af]/.test(w) ? 1.6 : 1);
      words.push({ text: w, box: [x, y0, x + width, y0 + lh] });
      x += width + cw * 0.8;
    }
  });
  return words;
}

/** A rasterizer that renders blank white pages of the right displayed size (for structure tests). */
export const whiteRasterizer: Rasterizer = {
  pageCount: async (pdf) => (await getPdfInfo(pdf)).pageCount,
  renderPage: async (pdf, i, { dpi }) => {
    const p = (await getPdfInfo(pdf)).pages[i]!;
    const swap = p.rotation % 180 !== 0;
    const w = Math.max(1, Math.round((((swap ? p.heightPt : p.widthPt) as number) / 72) * dpi));
    const h = Math.max(1, Math.round((((swap ? p.widthPt : p.heightPt) as number) / 72) * dpi));
    return createRaster(w, h);
  },
};

/** A page from a fax machine (CCITT group 4), 160 × 120 points with two black bars. */
const FAX = Uint8Array.from(Buffer.from("26a1900d5fffffffffc868dacfffffffffffffffffffffffffffffffffffffffe3fffffffffe4346fbfffffffffffffffffff1fffffffffe002002", "hex"));

/** Lays it over the whole page, behind what is drawn next. */
function putFax(doc: PDFDocument, page: PDFPage): void {
  const picture = doc.context.register(
    doc.context.stream(FAX, { Type: "XObject", Subtype: "Image", Width: 160, Height: 120, ColorSpace: "DeviceGray", BitsPerComponent: 1, Filter: "CCITTFaxDecode", DecodeParms: { K: -1, Columns: 160, Rows: 120 } }),
  );
  page.node.setXObject(PDFName.of("Fax"), picture);
  page.node.addContentStream(doc.context.register(doc.context.stream(`q ${page.getWidth()} 0 0 ${page.getHeight()} 0 0 cm /Fax Do Q`)));
}

/** The fax page with a word of real text on it, and a page of text only. */
export async function faxed(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const page = doc.addPage([160, 120]);
  putFax(doc, page);
  page.drawText("Sent", { x: 100, y: 6, size: 10 });
  doc.addPage([160, 120]).drawText("Text", { x: 20, y: 60, size: 30 });
  return doc.save();
}

export const FAX_LINE = "24-DEC-2026 10:15  FROM 02 5550 0100  TO 02 5550 0199  P.1/3";

/** A4 pages under a picture: with the line of a fax machine; with that and a text somebody read behind it; with a title in the middle (a slide). */
export async function underPictures(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const [stamped, read, slide] = [0, 1, 2].map(() => {
    const page = doc.addPage([595, 842]);
    putFax(doc, page);
    return page;
  }) as [PDFPage, PDFPage, PDFPage];
  for (const p of [stamped, read]) p.drawText(FAX_LINE, { x: 40, y: 822, size: 8, font });
  read.pushOperators(PDFOperator.of(PDFOperatorNames.BeginText), PDFOperator.of(PDFOperatorNames.SetTextRenderingMode, [PDFNumber.of(3)]), PDFOperator.of(PDFOperatorNames.SetFontAndSize, [PDFName.of("Read"), PDFNumber.of(9)]), PDFOperator.of(PDFOperatorNames.MoveText, [PDFNumber.of(40), PDFNumber.of(30)]), PDFOperator.of(PDFOperatorNames.ShowText, [PDFString.of("7")]), PDFOperator.of(PDFOperatorNames.EndText));
  read.node.setFontDictionary(PDFName.of("Read"), font.ref);
  slide.drawText("Thank you", { x: 200, y: 420, size: 40, font });
  return doc.save();
}

/** How much of a picture is dark, 0..1. */
export const dark = (img: { width: number; height: number; data: Uint8ClampedArray }) => {
  let n = 0;
  for (let i = 0; i < img.data.length; i += 4) if (img.data[i]! < 100) n++;
  return n / (img.width * img.height);
};
