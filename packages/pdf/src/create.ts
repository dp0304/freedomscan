/**
 * imagesToPdf — scanned pages → one PDF: page image + invisible searchable text layer + metadata
 * + embedded document.json (§8.9.2, §14.2 "產生 PDF：文字層、中繼資料、內嵌 document.json").
 */
import type { PDFDocument, PDFName, PDFPage } from "@cantoo/pdf-lib";
import { PAPER_MM, type DocumentMeta, type PaperSize } from "@freedomscan/schema";
import type { PageSpec, PdfBytes } from "./types.ts";
import { invalidArg } from "./errors.ts";
import { createPdf, savePdf } from "./pdf.ts";
import { embedImage } from "./image/pdf-image.ts";
import { orientedImageMatrix } from "./image/sniff.ts";
import { TextLayerWriter, placeWords } from "./textlayer.ts";
import { applyDocumentMeta } from "./meta.ts";
import { latin1Bytes } from "./util/bytes.ts";
import { fmt } from "./util/num.ts";
import type { Rect } from "./geometry.ts";

/** Largest page side Acrobat accepts without UserUnit (200 in). */
const MAX_PAGE_PT = 14_400;
const MM_TO_PT = 72 / 25.4;

export function paperSizePt(size: PaperSize, landscape = false): [number, number] {
  const mm = PAPER_MM[size];
  const w = mm.width * MM_TO_PT;
  const h = mm.height * MM_TO_PT;
  return landscape ? [h, w] : [w, h];
}

export interface ImagesToPdfOptions {
  meta?: DocumentMeta;
  title?: string;
  author?: string;
  language?: string;
}

/** Draw an image XObject into `rect` (user space) on `page`, honoring EXIF orientation. */
export function drawImageXObject(doc: PDFDocument, page: PDFPage, ref: Parameters<PDFPage["node"]["newXObject"]>[1], rect: Rect, orientation = 1): PDFName {
  const key = page.node.newXObject("FsImg", ref);
  const m = orientedImageMatrix(orientation, rect.x0, rect.y0, rect.x1 - rect.x0, rect.y1 - rect.y0);
  const content = `q\n${m.map((v) => fmt(v, 4)).join(" ")} cm\n${key.toString()} Do\nQ\n`;
  page.node.addContentStream(doc.context.register(doc.context.stream(latin1Bytes(content), {})));
  return key;
}

/** Scanned pages → PDF with an invisible, searchable text layer; embeds `meta` when given. */
export async function imagesToPdf(pages: PageSpec[], opts: ImagesToPdfOptions = {}): Promise<PdfBytes> {
  if (!Array.isArray(pages) || pages.length === 0) throw invalidArg("imagesToPdf needs at least one page");
  const doc = await createPdf();
  const writer = new TextLayerWriter(doc);

  for (const [i, spec] of pages.entries()) {
    if (!spec || !spec.image) throw invalidArg(`Page ${i + 1} has no image`);
    const img = await embedImage(doc, spec.image);
    const dpi = spec.image.dpi && spec.image.dpi > 0 ? spec.image.dpi : (img.fileDpi ?? 300);
    let imgW = (img.displayWidth / dpi) * 72;
    let imgH = (img.displayHeight / dpi) * 72;
    const tooBig = Math.max(imgW, imgH) / MAX_PAGE_PT;
    if (tooBig > 1) {
      imgW /= tooBig;
      imgH /= tooBig;
    }
    let pageW: number, pageH: number;
    let place: Rect;
    const size = spec.size ?? "fit";
    if (size === "fit") {
      pageW = imgW;
      pageH = imgH;
      place = { x0: 0, y0: 0, x1: imgW, y1: imgH };
    } else {
      if (size !== "A4" && size !== "Letter") throw invalidArg(`Unknown page size ${String(size)}`);
      [pageW, pageH] = paperSizePt(size, imgW > imgH);
      const scale = Math.min(1, pageW / imgW, pageH / imgH);
      const w = imgW * scale;
      const h = imgH * scale;
      const x0 = (pageW - w) / 2;
      const y0 = (pageH - h) / 2;
      place = { x0, y0, x1: x0 + w, y1: y0 + h };
    }
    const page = doc.addPage([pageW, pageH]);
    drawImageXObject(doc, page, img.ref, place, img.orientation);
    if (spec.words && spec.words.length > 0) {
      writer.addToPage(page, placeWords(spec.words, place), { x0: 0, y0: 0, x1: pageW, y1: pageH });
    }
  }
  writer.finish();

  const title = opts.title ?? opts.meta?.title;
  if (title) doc.setTitle(title, { showInWindowTitleBar: true });
  if (opts.author) doc.setAuthor(opts.author);
  const language = opts.language ?? opts.meta?.language;
  if (language) doc.setLanguage(language);
  if (opts.meta) await applyDocumentMeta(doc, opts.meta);
  return savePdf(doc, { gc: false });
}
