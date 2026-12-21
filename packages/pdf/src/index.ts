/**
 * @freedomscan/pdf — the PDF toolbox (§8.4) and the Freedomscan file format (§8.9.2, App. C).
 * Must run in browsers (web app, SEO tools, portal) and Node (server); RN via JS where possible.
 * Rasterizing (pdf.js / native) and image encoding (canvas / native) are injected, so the core
 * stays platform-neutral.
 *
 * CONTRACT: the exported names and signatures below are relied on by other workstreams.
 * Implement them (you may add optional params and new exports; do not break signatures).
 */
import type { Box, DocumentMeta, PaperSize } from "@freedomscan/schema";

const todo = (name: string): never => {
  throw new Error(`@freedomscan/pdf: ${name} is not implemented yet`);
};

export type PdfBytes = Uint8Array;

export interface RasterImage {
  width: number;
  height: number;
  /** RGBA, row-major (same layout as DOM ImageData). */
  data: Uint8ClampedArray;
}

export interface ImageInput {
  bytes: Uint8Array;
  mimeType: "image/jpeg" | "image/png";
  width: number;
  height: number;
  /** Used to compute physical page size when `size: "fit"`. Default 300. */
  dpi?: number;
}

/** A word for the invisible OCR text layer; box is normalized to the page (App. C). */
export interface TextLayerWord {
  text: string;
  box: Box;
}

export interface PageSpec {
  image: ImageInput;
  words?: TextLayerWord[];
  /** "fit" = page matches the image at its DPI; A4/Letter = image centered on that paper. */
  size?: "fit" | PaperSize;
}

/** Injected renderer: pdf.js in browsers/Node, native PDFKit/PdfRenderer on mobile. */
export interface Rasterizer {
  pageCount(pdf: PdfBytes): Promise<number>;
  renderPage(pdf: PdfBytes, pageIndex: number, opts: { dpi: number }): Promise<RasterImage>;
}

/** Injected codec: canvas in browsers, a pure-JS or native codec elsewhere. */
export interface ImageCodec {
  encodeJpeg(img: RasterImage, quality: number): Promise<Uint8Array>;
  encodePng(img: RasterImage): Promise<Uint8Array>;
  decode(bytes: Uint8Array, mimeType: string): Promise<RasterImage>;
}

export interface RenderDeps {
  rasterizer: Rasterizer;
  codec: ImageCodec;
}

// ---------------------------------------------------------------------------
// Create & the file format
// ---------------------------------------------------------------------------

/** Scanned pages → PDF with an invisible, searchable text layer; embeds `meta` when given. */
export async function imagesToPdf(
  pages: PageSpec[],
  opts?: { meta?: DocumentMeta; title?: string; author?: string; language?: string },
): Promise<PdfBytes> {
  return todo("imagesToPdf");
}

/** Text/Markdown → simple paginated PDF (used by MCP `save_document`, AI outputs, notes). CJK-capable. */
export async function textToPdf(input: {
  title: string;
  markdown: string;
  paper?: PaperSize;
  meta?: DocumentMeta;
}): Promise<PdfBytes> {
  return todo("textToPdf");
}

/** Embed document.json as a PDF file attachment + mirror title/type/id/tags in XMP and the Info dict. */
export async function embedDocumentMeta(pdf: PdfBytes, meta: DocumentMeta): Promise<PdfBytes> {
  return todo("embedDocumentMeta");
}

/** Read the embedded document.json (validated) or null for foreign PDFs. */
export async function readDocumentMeta(pdf: PdfBytes): Promise<DocumentMeta | null> {
  return todo("readDocumentMeta");
}

export interface PdfInfo {
  pageCount: number;
  pages: { widthPt: number; heightPt: number; rotation: number }[];
  encrypted: boolean;
  title?: string;
  hasDocumentMeta: boolean;
  byteLength: number;
}

export async function getPdfInfo(pdf: PdfBytes): Promise<PdfInfo> {
  return todo("getPdfInfo");
}

// ---------------------------------------------------------------------------
// Toolbox (§8.4). Every tool returns NEW bytes; originals are never modified.
// Page numbers are 1-based everywhere.
// ---------------------------------------------------------------------------

export async function mergePdfs(inputs: (PdfBytes | { pdf: PdfBytes; pages?: number[] })[]): Promise<PdfBytes> {
  return todo("mergePdfs");
}

export type SplitSpec = { ranges: [number, number][] } | { everyN: number } | { groups: number[][] };

export async function splitPdf(pdf: PdfBytes, spec: SplitSpec): Promise<PdfBytes[]> {
  return todo("splitPdf");
}

export type PageOp =
  | { op: "rotate"; pages: number[]; degrees: 90 | 180 | 270 }
  | { op: "delete"; pages: number[] }
  | { op: "reorder"; order: number[] }
  | { op: "insert_blank"; after: number; size?: PaperSize }
  | { op: "insert_pdf"; after: number; pdf: PdfBytes; pages?: number[] }
  | { op: "crop"; pages: number[]; box: Box };

export async function editPages(pdf: PdfBytes, ops: PageOp[]): Promise<PdfBytes> {
  return todo("editPages");
}

export type CompressTarget = { preset: "high" | "balanced" | "smallest" } | { maxBytes: number };

export interface CompressResult {
  pdf: PdfBytes;
  bytes: number;
  /** False when the target could not be reached — `reason` + `suggestions` explain (§8.4). */
  achieved: boolean;
  reason?: string;
  suggestions?: string[];
  dpi?: number;
  quality?: number;
}

/** Re-encode page images (DPI/quality search) until ≤ maxBytes, preserving the text layer. */
export async function compressPdf(pdf: PdfBytes, target: CompressTarget, deps: RenderDeps): Promise<CompressResult> {
  return todo("compressPdf");
}

export async function encryptPdf(pdf: PdfBytes, opts: { userPassword: string; ownerPassword?: string }): Promise<PdfBytes> {
  return todo("encryptPdf");
}

/** Remove the password from a PDF the user knows the password for. */
export async function decryptPdf(pdf: PdfBytes, password: string): Promise<PdfBytes> {
  return todo("decryptPdf");
}

export interface WatermarkOptions {
  /** e.g. "For rental application only · 2026-12-21" (CJK-capable). */
  text?: string;
  image?: ImageInput;
  opacity?: number;
  angleDeg?: number;
  fontSizePt?: number;
  color?: [number, number, number];
  pages?: number[];
  tiled?: boolean;
}

export async function addWatermark(pdf: PdfBytes, wm: WatermarkOptions): Promise<PdfBytes> {
  return todo("addWatermark");
}

/** Place an image (signature with transparency, stamp) at a normalized box. */
export async function stampImage(pdf: PdfBytes, stamp: { image: ImageInput; page: number; box: Box }): Promise<PdfBytes> {
  return todo("stampImage");
}

export type Annotation =
  | { kind: "highlight"; page: number; boxes: Box[]; color?: [number, number, number] }
  | { kind: "text"; page: number; box: Box; text: string; fontSizePt?: number; color?: [number, number, number] }
  | { kind: "ink"; page: number; paths: { x: number; y: number }[][]; widthPt?: number; color?: [number, number, number] }
  | { kind: "stamp"; page: number; box: Box; label: string; color?: [number, number, number] };

/** Draw annotations into page content (flattened, so every viewer shows them). */
export async function annotate(pdf: PdfBytes, annotations: Annotation[]): Promise<PdfBytes> {
  return todo("annotate");
}

/** TRUE redaction: burn black boxes into page rasters and drop any text/objects under them. */
export async function redact(pdf: PdfBytes, regions: { page: number; box: Box }[], deps: RenderDeps): Promise<PdfBytes> {
  return todo("redact");
}

export interface FormField {
  name: string;
  kind: "text" | "checkbox" | "radio" | "dropdown" | "signature" | "button";
  value?: string | boolean;
  options?: string[];
  page?: number;
  box?: Box;
}

export async function listFormFields(pdf: PdfBytes): Promise<FormField[]> {
  return todo("listFormFields");
}

export async function fillForm(
  pdf: PdfBytes,
  values: Record<string, string | boolean>,
  opts?: { flatten?: boolean },
): Promise<PdfBytes> {
  return todo("fillForm");
}

export interface ExtractedPage {
  page: number;
  text: string;
  words: TextLayerWord[];
}

/** Text + word boxes from the text layer (ours or any PDF's). */
export async function extractText(pdf: PdfBytes): Promise<ExtractedPage[]> {
  return todo("extractText");
}

export interface TextDiffChunk {
  op: "equal" | "insert" | "delete";
  text: string;
}

export async function comparePdfText(a: PdfBytes, b: PdfBytes): Promise<TextDiffChunk[]> {
  return todo("comparePdfText");
}

// ---------------------------------------------------------------------------
// Conversions (on-device quality; cloud "high quality" is an AI task)
// ---------------------------------------------------------------------------

export async function pdfToDocx(pdf: PdfBytes): Promise<Uint8Array> {
  return todo("pdfToDocx");
}

/** Tables (rows × cells) → .xlsx, one sheet per table. */
export async function tablesToXlsx(tables: string[][][], opts?: { sheetNames?: string[] }): Promise<Uint8Array> {
  return todo("tablesToXlsx");
}

export async function pdfToXlsx(pdf: PdfBytes): Promise<Uint8Array> {
  return todo("pdfToXlsx");
}

/** One slide per page (page image + notes text). */
export async function pdfToPptx(pdf: PdfBytes, deps: RenderDeps): Promise<Uint8Array> {
  return todo("pdfToPptx");
}

export async function pdfToImages(
  pdf: PdfBytes,
  opts: { dpi?: number; format?: "jpeg" | "png"; quality?: number; pages?: number[] },
  deps: RenderDeps,
): Promise<{ page: number; bytes: Uint8Array; mimeType: "image/jpeg" | "image/png"; width: number; height: number }[]> {
  return todo("pdfToImages");
}
