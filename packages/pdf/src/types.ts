/**
 * Public types of @freedomscan/pdf. The names/shapes from the original stub are the contract
 * other workstreams code against — only additive (optional) changes here.
 */
import type { Box, PaperSize } from "@freedomscan/schema";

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

/**
 * A word for the invisible OCR text layer; box is normalized [x0, y0, x1, y1], origin top-left (App. C).
 * In `PageSpec.words` the box is relative to the page image (identical to the page for `size: "fit"`).
 */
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
  /**
   * Render one page (0-based `pageIndex`) as displayed: CropBox, /Rotate applied, white background,
   * annotations with appearances included. Must not detach or modify `pdf`.
   */
  renderPage(pdf: PdfBytes, pageIndex: number, opts: { dpi: number }): Promise<RasterImage>;
}

/** Injected codec: canvas in browsers, a pure-JS or native codec elsewhere. */
export interface ImageCodec {
  /** `quality` is 0..1. Transparent pixels must be composited on white (JPEG has no alpha). */
  encodeJpeg(img: RasterImage, quality: number): Promise<Uint8Array>;
  encodePng(img: RasterImage): Promise<Uint8Array>;
  decode(bytes: Uint8Array, mimeType: string): Promise<RasterImage>;
}

export interface RenderDeps {
  rasterizer: Rasterizer;
  codec: ImageCodec;
}

export interface PdfInfo {
  pageCount: number;
  /** Unrotated visible size (CropBox) in points; `rotation` is the page's /Rotate (0/90/180/270). */
  pages: { widthPt: number; heightPt: number; rotation: number }[];
  encrypted: boolean;
  title?: string;
  hasDocumentMeta: boolean;
  byteLength: number;
}

export type SplitSpec = { ranges: [number, number][] } | { everyN: number } | { groups: number[][] };

export type PageOp =
  | { op: "rotate"; pages: number[]; degrees: 90 | 180 | 270 }
  | { op: "delete"; pages: number[] }
  | { op: "reorder"; order: number[] }
  | { op: "insert_blank"; after: number; size?: PaperSize }
  | { op: "insert_pdf"; after: number; pdf: PdfBytes; pages?: number[] }
  | { op: "crop"; pages: number[]; box: Box };

export type CompressTarget = { preset: "high" | "balanced" | "smallest" } | { maxBytes: number };

export interface CompressResult {
  pdf: PdfBytes;
  bytes: number;
  /** False when the target could not be reached — `reason` + `suggestions` explain (§8.4). */
  achieved: boolean;
  /** English explanation; translate via `reasonCode`. */
  reason?: string;
  /** English suggestions; translate via `suggestionCodes` (same order). */
  suggestions?: string[];
  reasonCode?: CompressReasonCode;
  suggestionCodes?: CompressSuggestionCode[];
  dpi?: number;
  quality?: number;
}

/**
 * - `target_unreachable`: even the lowest usable quality is above the limit
 * - `nothing_to_compress`: no images (or rasterizable pages) to shrink
 * - `pages_rasterized`: target reached, but some vector/text pages were converted to images
 */
export type CompressReasonCode = "target_unreachable" | "nothing_to_compress" | "pages_rasterized";
export type CompressSuggestionCode = "larger_limit" | "split" | "remove_pages" | "grayscale";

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
  /** Unicode font (TTF/OTF bytes, or a fallback chain) for non-Latin text; see `setFontLoader`. */
  font?: FontSource;
}

export type Annotation =
  | { kind: "highlight"; page: number; boxes: Box[]; color?: [number, number, number] }
  | { kind: "text"; page: number; box: Box; text: string; fontSizePt?: number; color?: [number, number, number] }
  | { kind: "ink"; page: number; paths: { x: number; y: number }[][]; widthPt?: number; color?: [number, number, number] }
  | { kind: "stamp"; page: number; box: Box; label: string; color?: [number, number, number] };

export interface FormField {
  name: string;
  kind: "text" | "checkbox" | "radio" | "dropdown" | "signature" | "button";
  value?: string | boolean;
  options?: string[];
  page?: number;
  box?: Box;
}

export interface ExtractedPage {
  page: number;
  text: string;
  words: TextLayerWord[];
}

export interface TextDiffChunk {
  op: "equal" | "insert" | "delete";
  text: string;
}

// ---------------------------------------------------------------------------
// Additions (not in the original stub)
// ---------------------------------------------------------------------------

/** Font file bytes (TTF/OTF, or a TTC/collection) or several, tried in order per character. */
export type FontSource = Uint8Array | Uint8Array[];

export interface FontRequest {
  /** The text that needs a font beyond the built-in Latin (WinAnsi) fonts. */
  text: string;
  /** What the font is for (lets apps pick e.g. a lighter font for watermarks). */
  purpose: "text" | "watermark" | "annotation" | "form";
  /** BCP-47 hint when known (e.g. "ja" vs "zh-Hant" pick different CJK glyph styles). */
  language?: string;
}

/** Supplies fonts on demand (e.g. fetch Noto Sans CJK from the app bundle or a CDN). */
export type FontLoader = (request: FontRequest) => Promise<FontSource | null | undefined>;
