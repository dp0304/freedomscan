/**
 * imagesToPdf — scanned pages → one PDF: page image + invisible searchable text layer + metadata
 * + embedded document.json (§8.9.2, §14.2 "產生 PDF：文字層、中繼資料、內嵌 document.json").
 */
import type { PDFDocument, PDFName, PDFPage } from "@cantoo/pdf-lib";
import type { DocumentMeta } from "@freedomscan/schema";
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
import { MAX_PAGE_PT, paperSizePt, placePicture } from "./photos.ts";

export { MAX_PAGE_PT, paperSizePt };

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
    const size = spec.size ?? "fit";
    if (size !== "fit" && size !== "A4" && size !== "Letter") throw invalidArg(`Unknown page size ${String(size)}`);
    const { page: pageSize, place } = placePicture(img.displayWidth, img.displayHeight, dpi, size);
    const page = doc.addPage(pageSize);
    drawImageXObject(doc, page, img.ref, place, img.orientation);
    if (spec.words && spec.words.length > 0) {
      writer.addToPage(page, placeWords(spec.words, place), { x0: 0, y0: 0, x1: pageSize[0], y1: pageSize[1] });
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
