/**
 * Public types of @freedomscan/pdf. The other packages and the apps rely on them: change one together
 * with its users.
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

/** Text as a picture; `em` = pixels of the font size it was written in. */
export interface PaintedText extends ImageInput {
  em: number;
}

/**
 * Writes text with the fonts of the platform, for scripts that no embedded font covers
 * (`@freedomscan/pdf/canvas-text` in browsers). Lines are broken at `maxWidth`, in multiples of the font size.
 */
export type TextPainter = (text: string, opts?: { color?: [number, number, number]; maxWidth?: number }) => Promise<PaintedText>;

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
   * `whole`: the picture will take the page's place, so it is an error (`unsupported_image`) when something on the
   * page can't be drawn: nobody would notice what is missing until the paper is needed.
   */
  renderPage(pdf: PdfBytes, pageIndex: number, opts: { dpi: number; whole?: boolean }): Promise<RasterImage>;
}

/** Injected codec: canvas in browsers, a pure-JS or native codec elsewhere. */
export interface ImageCodec {
  /** `quality` is 0..1. Transparent pixels must be composited on white (JPEG has no alpha). */
  encodeJpeg(img: RasterImage, quality: number): Promise<Uint8Array>;
  encodePng(img: RasterImage): Promise<Uint8Array>;
  decode(bytes: Uint8Array, mimeType: string): Promise<RasterImage>;
  /** Scale down, when the platform can do that faster than plain JavaScript. */
  resize?(img: RasterImage, width: number, height: number): RasterImage | Promise<RasterImage>;
}

export interface RenderDeps {
  rasterizer: Rasterizer;
  codec: ImageCodec;
  /** 0..1; long jobs only. */
  onProgress?: (fraction: number) => void;
  /** Called between pictures; throw to stop (cancelled). */
  checkpoint?: () => void | Promise<void>;
}

export interface PdfInfo {
  /** 0 when they can't be counted without the password. */
  pageCount: number;
  /** Unrotated visible size (CropBox) in points; `rotation` is the page's /Rotate (0/90/180/270). */
  pages: { widthPt: number; heightPt: number; rotation: number }[];
  /** Locked with a password. It may be the empty one: such a file opens for everybody and only forbids things. */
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
  /** Without a font for the text: draws it as a picture instead of failing with `font_required`. */
  paint?: TextPainter;
}

export type Annotation =
  | { kind: "highlight"; page: number; boxes: Box[]; color?: [number, number, number] }
  | { kind: "text"; page: number; box: Box; text: string; fontSizePt?: number; color?: [number, number, number] }
  | { kind: "ink"; page: number; paths: { x: number; y: number }[][]; widthPt?: number; color?: [number, number, number] }
  | { kind: "stamp"; page: number; box: Box; label: string; color?: [number, number, number] };

export interface FormField {
  name: string;
  /** What the form calls it for people (its tooltip); `name` is often one for programs. */
  label?: string;
  kind: "text" | "checkbox" | "radio" | "dropdown" | "signature" | "button";
  value?: string | boolean;
  options?: string[];
  /** The first place of the field. */
  page?: number;
  box?: Box;
  /** Every place it is shown at. A radio field has one for each option. */
  places?: { page: number; box: Box; option?: string }[];
  multiline?: boolean;
  maxLength?: number;
  /** One character in each of `maxLength` small cells. */
  cells?: boolean;
  required?: boolean;
  readOnly?: boolean;
}

export interface ExtractedPage {
  page: number;
  text: string;
  words: TextLayerWord[];
  /** Share of characters (0..1) whose font doesn't say what they are; missing: none. */
  unreadable?: number;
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
