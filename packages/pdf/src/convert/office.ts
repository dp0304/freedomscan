/**
 * PDFs with text → Word, Excel, PowerPoint (§8.4 PDF 轉 Word/Excel/PPT), on the device: the PDF is
 * read into an `OcrDocument` and written by the same writers as scans (`@freedomscan/pdf/office`).
 */
import { invalidArg } from "../errors.ts";
import type { ImageCodec, PdfBytes, Rasterizer, RenderDeps } from "../types.ts";
import { documentToDocx, type DocxOptions } from "./docx/index.ts";
import { openPdfDocument, type PdfDocumentOptions, type PdfSource } from "./pdf-document.ts";
import { documentToPptx, type PptxOptions } from "./pptx.ts";
import { documentToXlsx, type XlsxOptions } from "./xlsx.ts";

export { tablesToXlsx } from "./xlsx.ts";
export { openPdfDocument, pdfToDocument } from "./pdf-document.ts";

async function using<T>(pdf: PdfBytes, opts: PdfDocumentOptions, work: (src: PdfSource) => Promise<T>): Promise<T> {
  const src = await openPdfDocument(pdf, opts);
  try {
    return await work(src);
  } finally {
    await src.close();
  }
}

/** What the reading of the PDF takes out of a writer's options. */
const reading = (o: PdfDocumentOptions): PdfDocumentOptions => ({
  ...(o.password !== undefined ? { password: o.password } : {}),
  ...(o.pages ? { pages: o.pages } : {}),
  ...(o.signal ? { signal: o.signal } : {}),
  ...(o.onProgress ? { onProgress: o.onProgress } : {}),
});

export interface PdfToDocxOptions extends PdfDocumentOptions, Omit<DocxOptions, "images" | "codec"> {
  /** Needed for drawings (charts, logos made of lines); pictures are taken from the PDF without it. */
  rasterizer?: Rasterizer;
  codec?: ImageCodec;
}

/** Text-based PDF → .docx: headings, paragraphs, lists, tables and pictures; scans come out as pictures. */
export function pdfToDocx(pdf: PdfBytes, opts: PdfToDocxOptions = {}): Promise<Uint8Array> {
  return using(pdf, reading(opts), (src) => {
    const { rasterizer, codec, password: _p, pages: _n, signal: _s, onProgress: _o, ...docx } = opts;
    return documentToDocx(src.document, { ...(src.title ? { title: src.title } : {}), ...docx, images: src.images(rasterizer ? { rasterizer } : undefined), ...(codec ? { codec } : {}) });
  });
}

/** Text-based PDF → .xlsx: one sheet per table, or one per page when the PDF has no tables. */
export function pdfToXlsx(pdf: PdfBytes, opts: PdfDocumentOptions & XlsxOptions = {}): Promise<Uint8Array> {
  return using(pdf, reading(opts), (src) => {
    const { password: _p, pages: _n, signal: _s, onProgress: _o, ...xlsx } = opts;
    return documentToXlsx(src.document, { ...(src.title ? { title: src.title } : {}), ...xlsx });
  });
}

/** One slide per page: the page as background, its text in real text boxes. */
export function pdfToPptx(pdf: PdfBytes, deps: RenderDeps, opts: PdfDocumentOptions & Omit<PptxOptions, "images" | "codec"> & { dpi?: number } = {}): Promise<Uint8Array> {
  if (!deps?.rasterizer || !deps.codec) throw invalidArg("pdfToPptx needs a rasterizer and an image codec (deps)");
  return using(pdf, reading(opts), (src) => {
    const { password: _p, pages: _n, signal: _s, onProgress: _o, dpi, ...pptx } = opts;
    return documentToPptx(src.document, { ...(src.title ? { title: src.title } : {}), ...pptx, images: src.images({ rasterizer: deps.rasterizer, whole: true, ...(dpi ? { dpi } : {}) }), codec: deps.codec });
  });
}
