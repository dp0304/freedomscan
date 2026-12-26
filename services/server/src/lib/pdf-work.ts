import { documentDateFor, processCapture } from "@freedomscan/core";
import { asDocument, isPicture, readDocumentFields, toOcrPages } from "@freedomscan/ocr/documents";
import * as pdf from "@freedomscan/pdf";
import type { ExtractedPage, FormField, PageSpec, WatermarkOptions } from "@freedomscan/pdf";
import { openPdfDocument } from "@freedomscan/pdf/document";
import { createJsCodec } from "@freedomscan/pdf/js-codec";
import { createPdfjsRasterizer, openWithPdfjs } from "@freedomscan/pdf/pdfjs";
import { samePages } from "@freedomscan/pdf/same";
import type { Box, DocumentMeta, DocumentType, Field, Locale, PaperSize, RegionCode } from "@freedomscan/schema";

/**
 * What the server does with PDFs. It runs in threads of their own (`pdf-worker.ts`, `pdf-thread.ts`): half a second of
 * drawing would be half a second in which the server answers nobody, and a file made to hold somebody up holds up a
 * thread. Everything here takes and gives plain data. The sources run as they are: nothing that Node can't strip.
 */

// ------------------------------------------------------------------------------------ a small picture

/** As wide as a list shows a page, twice over for screens that have two pixels where others have one. */
const WIDTH = 400;
/** Of a long receipt the lists show the upper end, of a strip of paper (one question of an exam) the beginning. */
const TALLEST = 1050;
const WIDEST = 1.7;
const QUALITY = 75;

interface Drawn {
  canvas: HTMLCanvasElement & { encode(format: "webp", quality: number): Promise<Uint8Array> };
  context: { fillStyle: string; fillRect(x: number, y: number, w: number, h: number): void };
}

/**
 * The first page as a small WebP. Null when it can't be drawn here: the file opens only with a password, is damaged, or
 * uses fonts that it doesn't bring along.
 */
async function firstPicture(bytes: Uint8Array): Promise<Uint8Array | null> {
  const doc = await openWithPdfjs(bytes, { own: true });
  try {
    const page = await doc.getPage(1);
    const whole = page.getViewport({ scale: 1 });
    const viewport = page.getViewport({ scale: WIDTH / Math.min(whole.width, WIDEST * whole.height) });
    const height = Math.max(1, Math.min(TALLEST, Math.round(viewport.height)));
    const { canvas, context } = (doc.canvasFactory as { create(w: number, h: number): Drawn }).create(WIDTH, height);
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, WIDTH, height);
    await page.render({ canvas, viewport, background: "#ffffff" }).promise;
    // A font that is neither in the file nor here: other letters would stand there, or boxes. A browser has more fonts.
    for (const [, thing] of page.commonObjs) if ((thing as { missingFile?: boolean } | null)?.missingFile) return null;
    return await canvas.encode("webp", QUALITY);
  } finally {
    await doc.loadingTask.destroy();
  }
}

// ------------------------------------------------------------------------------------ what a paper says

/** Whose paper it is, and how many pages it has. */
export interface PaperQuestion {
  pages: number;
  /** Which kind was asked for: then the fields of that kind are looked for, whatever the paper looks like. */
  type?: DocumentType;
  locale: Locale;
  region: RegionCode;
  today: string;
}

/** What its text says about a paper. */
export interface PaperReading {
  /** Some of its pages are only pictures: nobody can read them here. */
  pictures: boolean;
  type: DocumentType;
  typeConfidence: number;
  fields: Field[];
  documentDate: string | null;
  language?: string;
}

/** Name, type and fields stand on the first pages; the apps look no further either. */
const TELLING_PAGES = 8;

/** Type, fields and date as the apps find them, from the text that the file has. */
async function readPaper(bytes: Uint8Array, { pages, locale, region, today, type: asked }: PaperQuestion): Promise<PaperReading> {
  const nothing: PaperReading = { pictures: false, type: asked ?? "other", typeConfidence: asked ? 1 : 0, fields: [], documentDate: null };
  const source = await openPdfDocument(bytes, { pages: Array.from({ length: Math.min(pages, TELLING_PAGES) }, (_, i) => i + 1) }).catch((err: unknown) => {
    if (pdf.isPdfError(err, "encrypted")) return null;
    throw err;
  });
  // (behind a password there is nothing that an app could read, either)
  if (!source) return nothing;
  await source.close();
  const doc = asDocument(source.document);
  const pictures = doc.pages.some(isPicture);
  const words = toOcrPages(doc.pages.filter((p) => !isPicture(p)));
  if (!words.some((p) => p.text.trim())) return { ...nothing, pictures };
  // (core asks the clock which day it is: noon of the owner's day)
  const about = { locale, region, now: new Date(`${today}T12:00:00`) };
  const { meta, classification } = processCapture({ ...about, pages: words, readFields: (type: DocumentType) => readDocumentFields({ ...about, doc, type: asked ?? type }).fields });
  return {
    pictures,
    type: asked ?? meta.type,
    typeConfidence: asked ? 1 : classification.confidence,
    fields: meta.fields,
    documentDate: (asked ? documentDateFor(asked, meta.fields) : meta.documentDate) ?? null,
    ...(meta.language ? { language: meta.language } : {}),
  };
}

// ------------------------------------------------------------------------------------ the toolbox

const isSigned = (bytes: Uint8Array): boolean => Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).includes("/ByteRange", 0, "latin1");

/** A signed file and one that opens only with a password come back as they are: the signature would no longer hold, the other can't be written. */
async function embedDocumentMeta(bytes: Uint8Array, meta: DocumentMeta): Promise<Uint8Array> {
  if (isSigned(bytes)) return bytes;
  try {
    return await pdf.embedDocumentMeta(bytes, meta);
  } catch (err) {
    if (pdf.isPdfError(err, "encrypted")) return bytes;
    throw err;
  }
}

async function redact(bytes: Uint8Array, regions: { page: number; box: Box }[]): Promise<Uint8Array> {
  const rasterizer = createPdfjsRasterizer({ cacheSize: 1 });
  try {
    return await pdf.redact(bytes, regions, { rasterizer, codec: createJsCodec() });
  } finally {
    await rasterizer.dispose();
  }
}

/** Null: neither Letter nor A4. */
async function paperOf(bytes: Uint8Array): Promise<PaperSize | null> {
  const page = (await pdf.getPdfInfo(bytes)).pages.at(-1);
  if (!page) return null;
  const [short, long] = [Math.min(page.widthPt, page.heightPt), Math.max(page.widthPt, page.heightPt)];
  const near = (w: number, h: number): boolean => Math.abs(short - w) < 6 && Math.abs(long - h) < 6;
  return near(612, 792) ? "Letter" : near(595.3, 841.9) ? "A4" : null;
}

export interface TextPage {
  title: string;
  markdown: string;
  paper?: PaperSize;
  meta?: DocumentMeta;
  language?: string;
  pageNumbers?: boolean;
}

export const pdfWork = {
  firstPicture,
  readPaper,
  readDocumentMeta: (bytes: Uint8Array): Promise<unknown> => pdf.readDocumentMeta(bytes),
  pageCount: async (bytes: Uint8Array): Promise<number> => (await pdf.getPdfInfo(bytes)).pageCount,
  extractText: (bytes: Uint8Array): Promise<ExtractedPage[]> => pdf.extractText(bytes),
  embedDocumentMeta,
  samePages: (one: Uint8Array, other: Uint8Array): Promise<boolean> => samePages(one, other),
  addWatermark: (bytes: Uint8Array, wm: WatermarkOptions): Promise<Uint8Array> => pdf.addWatermark(bytes, wm),
  selectPages: (bytes: Uint8Array, pages: number[]): Promise<Uint8Array> => pdf.mergePdfs([{ pdf: bytes, pages }]),
  reorderPages: (bytes: Uint8Array, order: number[]): Promise<Uint8Array> => pdf.editPages(bytes, [{ op: "reorder", order }]),
  async appendPages(bytes: Uint8Array, more: Uint8Array): Promise<Uint8Array> {
    const { pageCount } = await pdf.getPdfInfo(bytes);
    return pdf.editPages(bytes, [{ op: "insert_pdf", after: pageCount, pdf: more }]);
  },
  mergePdfs: (inputs: Uint8Array[]): Promise<Uint8Array> => pdf.mergePdfs(inputs),
  redact,
  listFormFields: (bytes: Uint8Array): Promise<FormField[]> => pdf.listFormFields(bytes),
  fillForm: (bytes: Uint8Array, values: Record<string, string | boolean>): Promise<Uint8Array> => pdf.fillForm(bytes, values),
  paperOf,
  textToPdf: (input: TextPage): Promise<Uint8Array> => pdf.textToPdf(input),
  imagesToPdf: (pages: PageSpec[], opts?: { meta?: DocumentMeta; title?: string }): Promise<Uint8Array> => pdf.imagesToPdf(pages, opts),
};

export type PdfWork = typeof pdfWork;
