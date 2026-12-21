/**
 * @freedomscan/imaging — on-device image processing (§8.2, §8.3 step 1, §8.6, §8.7).
 * Pure TypeScript over RGBA buffers (DOM ImageData layout) so the same code runs in browsers,
 * Node tests, web workers, and React Native (via a pixel bridge). ML models (face detection,
 * person segmentation) are injected through interfaces; apps plug MediaPipe / Vision / ML Kit.
 *
 * CONTRACT: the exported names and signatures below are relied on by other workstreams.
 * Implement them (you may add optional params and new exports; do not break signatures).
 */
import type { IdPhotoSpec, PaperSize } from "@freedomscan/schema";

const todo = (name: string): never => {
  throw new Error(`@freedomscan/imaging: ${name} is not implemented yet`);
};

export interface RgbaImage {
  width: number;
  height: number;
  /** RGBA row-major, length = width * height * 4 (compatible with ImageData). */
  data: Uint8ClampedArray;
}
export interface Point {
  x: number;
  y: number;
}
/** Corners in pixel coordinates: top-left, top-right, bottom-right, bottom-left. */
export type Quad = [Point, Point, Point, Point];
export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

// ---------------------------------------------------------------------------
// Basics
// ---------------------------------------------------------------------------
export function createImage(width: number, height: number, fill?: [number, number, number, number]): RgbaImage {
  return todo("createImage");
}
export function resize(img: RgbaImage, width: number, height: number): RgbaImage {
  return todo("resize");
}
export function crop(img: RgbaImage, rect: Rect): RgbaImage {
  return todo("crop");
}
export function rotate(img: RgbaImage, degrees: 90 | 180 | 270): RgbaImage {
  return todo("rotate");
}
/** Luma (Rec. 601) per pixel. */
export function toLuma(img: RgbaImage): Uint8Array {
  return todo("toLuma");
}

// ---------------------------------------------------------------------------
// Capture: edge detection, perspective, quality hints (§8.2.1)
// ---------------------------------------------------------------------------
export interface QuadDetection {
  quad: Quad;
  /** 0..1 — used to lock the frame (turns primary-500) and auto-capture after 0.5s stable. */
  confidence: number;
}

/** Find the document's four corners. Works on downscaled frames (maxSide default 640). */
export function detectDocument(img: RgbaImage, opts?: { maxSide?: number }): QuadDetection | null {
  return todo("detectDocument");
}

/** Compare successive detections: stable when corners moved < tolerance (px, default 2% of size). */
export function isStable(prev: Quad | null, next: Quad | null, tolerance?: number): boolean {
  return todo("isStable");
}

/** Homography warp of `quad` to a rectangle (output size inferred from edge lengths if omitted). */
export function warpPerspective(img: RgbaImage, quad: Quad, out?: { width?: number; height?: number }): RgbaImage {
  return todo("warpPerspective");
}

export type CaptureHint =
  | "too_dark"
  | "glare"
  | "blurry"
  | "finger"
  | "out_of_frame_left"
  | "out_of_frame_right"
  | "out_of_frame_top"
  | "out_of_frame_bottom"
  | "no_document";

export interface QualityReport {
  brightness: number;
  /** Variance of Laplacian; lower = blurrier. */
  sharpness: number;
  glareRatio: number;
  hints: CaptureHint[];
  /** Suggest turning the flash off (glare detected). */
  suggestFlashOff: boolean;
}

export function assessQuality(img: RgbaImage, quad?: Quad | null): QualityReport {
  return todo("assessQuality");
}

// ---------------------------------------------------------------------------
// Cleanup & filters (§8.3 step 1)
// ---------------------------------------------------------------------------
export type FilterMode = "auto" | "color" | "grayscale" | "bw";

/** "auto" picks bw / grayscale / color by content (§8.2.2 document mode). */
export function applyFilter(img: RgbaImage, mode: FilterMode): RgbaImage {
  return todo("applyFilter");
}
export function removeShadows(img: RgbaImage): RgbaImage {
  return todo("removeShadows");
}
/** Whiteboard: remove glare, deepen marker colors. */
export function enhanceWhiteboard(img: RgbaImage): RgbaImage {
  return todo("enhanceWhiteboard");
}
/** Handwritten notes: fade ruled lines. */
export function fadeRuledLines(img: RgbaImage): RgbaImage {
  return todo("fadeRuledLines");
}
/** Remove fingers holding the page at the edges (skin-tone regions touching the border). */
export function removeFingers(img: RgbaImage): RgbaImage {
  return todo("removeFingers");
}
/** Book mode: split a two-page spread at the gutter. */
export function splitBookSpread(img: RgbaImage): [RgbaImage, RgbaImage] {
  return todo("splitBookSpread");
}
/** Long receipts captured in segments → one image (overlap matching). */
export function stitchVertical(images: RgbaImage[]): RgbaImage {
  return todo("stitchVertical");
}
/** 64-bit difference hash (16 hex chars) for duplicate photos. */
export function differenceHash(img: RgbaImage): string {
  return todo("differenceHash");
}

// ---------------------------------------------------------------------------
// ID cards on one page, 1:1 (§8.7)
// ---------------------------------------------------------------------------
export const ID1_CARD_MM = { width: 85.6, height: 53.98 } as const;

/** Front + back at true size on A4/Letter (print at 100% → 1:1), optional diagonal watermark. */
export function layoutIdCard(
  front: RgbaImage,
  back: RgbaImage | null,
  opts: { paper: PaperSize; dpi?: number; watermark?: string },
): RgbaImage {
  return todo("layoutIdCard");
}

// ---------------------------------------------------------------------------
// ID photos (§8.7, App. E) — no beautification, ever.
// ---------------------------------------------------------------------------
export interface FaceBox {
  box: Rect;
  leftEye?: Point;
  rightEye?: Point;
  /** Top of head (hair) and chin, when the detector provides landmarks. */
  crown?: Point;
  chin?: Point;
  confidence: number;
}
export interface FaceDetector {
  detect(img: RgbaImage): Promise<FaceBox[]>;
}
export interface PersonSegmenter {
  /** Per-pixel foreground alpha 0..255 (length = width * height). */
  segment(img: RgbaImage): Promise<Uint8Array>;
}

/** Heuristic fallback when no ML segmenter is available (assumes a plain-ish background). */
export function estimateForegroundMask(img: RgbaImage, face?: FaceBox): Uint8Array {
  return todo("estimateForegroundMask");
}

export type BackgroundColor = "white" | "off_white" | "light_gray" | "light" | "blue" | "red";
export const BACKGROUND_RGB: Record<BackgroundColor, [number, number, number]> = {
  white: [255, 255, 255],
  off_white: [245, 245, 240],
  light_gray: [220, 220, 220],
  light: [240, 240, 240],
  blue: [67, 142, 219],
  red: [210, 40, 40],
};

export function replaceBackground(
  img: RgbaImage,
  mask: Uint8Array,
  color: BackgroundColor | [number, number, number],
): RgbaImage {
  return todo("replaceBackground");
}

/** Crop/scale so head height and eye line match the spec at the spec's pixel size or DPI. */
export function cropIdPhoto(img: RgbaImage, face: FaceBox, spec: IdPhotoSpec, opts?: { dpi?: number }): RgbaImage {
  return todo("cropIdPhoto");
}

export type IdPhotoCheckId =
  | "head_height"
  | "eye_position"
  | "background_uniform"
  | "shadow"
  | "glasses"
  | "centered"
  | "resolution";

export interface IdPhotoCheck {
  id: IdPhotoCheckId;
  status: "pass" | "warn" | "unknown";
  /** e.g. "shadow on the left side". UI adds: acceptance is decided by the receiving office. */
  detail?: string;
}

export function checkIdPhoto(
  img: RgbaImage,
  face: FaceBox | null,
  mask: Uint8Array | null,
  spec: IdPhotoSpec,
): IdPhotoCheck[] {
  return todo("checkIdPhoto");
}

/** Tile the photo on 4×6 in (or 5×7 / 5 in) print paper with cut lines. */
export function layoutPrintSheet(
  photo: RgbaImage,
  spec: IdPhotoSpec,
  opts?: { sheet?: "4x6" | "5x7" | "5in"; dpi?: number; cutLines?: boolean },
): RgbaImage {
  return todo("layoutPrintSheet");
}

// ---------------------------------------------------------------------------
// Exam papers & signatures (§8.6, §8.4)
// ---------------------------------------------------------------------------
/** Separate handwriting from print. "answers_only" keeps red-pen grading marks. */
export function removeHandwriting(
  img: RgbaImage,
  opts: { mode: "all" | "answers_only" },
): { image: RgbaImage; mask: Uint8Array } {
  return todo("removeHandwriting");
}

export interface BrushStroke {
  points: Point[];
  radius: number;
  /** erase = force-clean these pixels; restore = bring the original back. */
  action: "erase" | "restore";
}

export function applyBrush(original: RgbaImage, cleaned: RgbaImage, strokes: BrushStroke[]): RgbaImage {
  return todo("applyBrush");
}

/** Photo of a signature on paper → ink on transparent background (PNG-ready RGBA). */
export function removeSignatureBackground(
  img: RgbaImage,
  opts?: { threshold?: number; inkColor?: [number, number, number] },
): RgbaImage {
  return todo("removeSignatureBackground");
}
