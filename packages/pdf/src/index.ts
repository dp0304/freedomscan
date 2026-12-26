/**
 * @freedomscan/pdf — the PDF toolbox (§8.4) and the Freedomscan file format (§8.9.2, App. C).
 * Must run in browsers (web app, SEO tools, portal) and Node (server); RN via JS where possible.
 * Rasterizing (pdf.js / native) and image encoding (canvas / native) are injected, so the core
 * stays platform-neutral. Adapters: `@freedomscan/pdf/pdfjs` (Rasterizer),
 * `@freedomscan/pdf/canvas-codec` (browser ImageCodec), `@freedomscan/pdf/js-codec` (pure JS).
 *
 * The names exported here are what the other packages and the apps rely on: change one together with its users.
 * Every tool returns NEW bytes; originals are never modified. Page numbers are 1-based.
 * Failures throw `PdfError` with a stable `code` (see errors.ts).
 */
export type * from "./types.ts";
export { PdfError, isPdfError, type PdfErrorCode } from "./errors.ts";

// Create & the file format
export { imagesToPdf, paperSizePt, type ImagesToPdfOptions } from "./create.ts";
export {
  embedDocumentMeta,
  readDocumentMeta,
  readDocumentMetaDetailed,
  readDocumentId,
  parseDocumentJson,
  DOCUMENT_JSON_NAME,
  DOCUMENT_JSON_MIME,
  XMP_NAMESPACE,
  INFO_KEYS,
  type DocumentMetaReadResult,
} from "./meta.ts";
export { getPdfInfo } from "./info.ts";

// Configuration (fonts for non-Latin text, pdf.js asset URLs)
export { isWinAnsiText } from "./fonts.ts";
export { setFontLoader } from "./setup.ts";
export { setPdfjs, type PdfjsConfig, type PdfjsModule } from "./pdfjs.ts";

// Toolbox (§8.4)
export { mergePdfs, splitPdf, editPages, encryptPdf, decryptPdf } from "./toolbox/pages.ts";

// ---------------------------------------------------------------------------
// Lazily loaded features: each lives in its own chunk (dynamic import), so apps that only create
// PDFs (imagesToPdf) do not download text layout, compression, redaction or Office writers.
// ---------------------------------------------------------------------------

export type { TextToPdfInput } from "./text-to-pdf.ts";
export type { ExtractTextOptions } from "./extract.ts";
export type { PageImage } from "./convert/images.ts";
export type { PdfDocumentOptions, PdfSource } from "./convert/pdf-document.ts";

type TextToPdfModule = typeof import("./text-to-pdf.ts");
type ExtractModule = typeof import("./extract.ts");
type DecorateModule = typeof import("./toolbox/decorate.ts");
type FormsModule = typeof import("./toolbox/forms.ts");
type CompressModule = typeof import("./toolbox/compress.ts");
type RedactModule = typeof import("./toolbox/redact.ts");
type CompareModule = typeof import("./convert/compare.ts");
type OfficeModule = typeof import("./convert/office.ts");
type ImagesModule = typeof import("./convert/images.ts");
type Result<F extends (...args: never[]) => unknown> = Promise<Awaited<ReturnType<F>>>;

/** Text/Markdown → simple paginated PDF (used by MCP `save_document`, AI outputs, notes). CJK-capable. */
export async function textToPdf(...args: Parameters<TextToPdfModule["textToPdf"]>): Result<TextToPdfModule["textToPdf"]> {
  return (await import("./text-to-pdf.ts")).textToPdf(...args);
}

/** Text + word boxes per page via pdf.js (Freedomscan text layers, real text, foreign PDFs). */
export async function extractText(...args: Parameters<ExtractModule["extractText"]>): Result<ExtractModule["extractText"]> {
  return (await import("./extract.ts")).extractText(...args);
}

/** Text or image watermark, centered or tiled; marked as an artifact (not extracted as text). */
export async function addWatermark(...args: Parameters<DecorateModule["addWatermark"]>): Result<DecorateModule["addWatermark"]> {
  return (await import("./toolbox/decorate.ts")).addWatermark(...args);
}

/** Place an image (signature with transparency, stamp) at a normalized box. */
export async function stampImage(...args: Parameters<DecorateModule["stampImage"]>): Result<DecorateModule["stampImage"]> {
  return (await import("./toolbox/decorate.ts")).stampImage(...args);
}

/** Draw annotations into page content (flattened, so every viewer shows them). */
export async function annotate(...args: Parameters<DecorateModule["annotate"]>): Result<DecorateModule["annotate"]> {
  return (await import("./toolbox/decorate.ts")).annotate(...args);
}

export async function listFormFields(...args: Parameters<FormsModule["listFormFields"]>): Result<FormsModule["listFormFields"]> {
  return (await import("./toolbox/forms.ts")).listFormFields(...args);
}

export async function fillForm(...args: Parameters<FormsModule["fillForm"]>): Result<FormsModule["fillForm"]> {
  return (await import("./toolbox/forms.ts")).fillForm(...args);
}

/** Re-encode page images (DPI/quality search) until ≤ maxBytes, preserving the text layer. */
export async function compressPdf(...args: Parameters<CompressModule["compressPdf"]>): Result<CompressModule["compressPdf"]> {
  return (await import("./toolbox/compress.ts")).compressPdf(...args);
}

/** TRUE redaction: burn black boxes into page rasters and drop any text/objects under them. */
export async function redact(...args: Parameters<RedactModule["redact"]>): Result<RedactModule["redact"]> {
  return (await import("./toolbox/redact.ts")).redact(...args);
}

/** Word-level diff of two PDFs' text (CJK per character). */
export async function comparePdfText(...args: Parameters<CompareModule["comparePdfText"]>): Result<CompareModule["comparePdfText"]> {
  return (await import("./convert/compare.ts")).comparePdfText(...args);
}

/**
 * PDF with text → `OcrDocument` of @freedomscan/ocr (text, layout, tables, pictures), the input of
 * every writer in `@freedomscan/pdf/office`. Scanned pages come back without lines: recognize them.
 */
export async function pdfToDocument(...args: Parameters<OfficeModule["pdfToDocument"]>): Result<OfficeModule["pdfToDocument"]> {
  return (await import("./convert/office.ts")).pdfToDocument(...args);
}

/** The same, but kept open: it also gives the pictures that the writers cut figures out of. Call `close()` in the end. */
export async function openPdfDocument(...args: Parameters<OfficeModule["openPdfDocument"]>): Result<OfficeModule["openPdfDocument"]> {
  return (await import("./convert/office.ts")).openPdfDocument(...args);
}

/** Text-based PDF → .docx (headings, paragraphs, lists, tables, pictures, page size and margins). */
export async function pdfToDocx(...args: Parameters<OfficeModule["pdfToDocx"]>): Result<OfficeModule["pdfToDocx"]> {
  return (await import("./convert/office.ts")).pdfToDocx(...args);
}

/** Tables (rows × cells) → .xlsx, one sheet per table. */
export async function tablesToXlsx(...args: Parameters<OfficeModule["tablesToXlsx"]>): Result<OfficeModule["tablesToXlsx"]> {
  return (await import("./convert/office.ts")).tablesToXlsx(...args);
}

/** Text-based PDF → .xlsx: one sheet per table, typed cells; one sheet per page when there is none. */
export async function pdfToXlsx(...args: Parameters<OfficeModule["pdfToXlsx"]>): Result<OfficeModule["pdfToXlsx"]> {
  return (await import("./convert/office.ts")).pdfToXlsx(...args);
}

/** One slide per page: the page's picture without its text, and the text in real text boxes. */
export async function pdfToPptx(...args: Parameters<OfficeModule["pdfToPptx"]>): Result<OfficeModule["pdfToPptx"]> {
  return (await import("./convert/office.ts")).pdfToPptx(...args);
}

export async function pdfToImages(...args: Parameters<ImagesModule["pdfToImages"]>): Result<ImagesModule["pdfToImages"]> {
  return (await import("./convert/images.ts")).pdfToImages(...args);
}
