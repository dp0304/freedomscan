import type { FaceBox, RgbaImage } from "@freedomscan/imaging";

/** Pure helpers used by the islands (unit-tested; no DOM). */

/** Move the item with `id` up (-1) or down (+1); out-of-range moves are no-ops. */
export function moveItem<T extends { id: string }>(list: readonly T[], id: string, delta: -1 | 1): T[] {
  const i = list.findIndex((x) => x.id === id);
  const j = i + delta;
  if (i < 0 || j < 0 || j >= list.length) return [...list];
  const out = [...list];
  const [item] = out.splice(i, 1);
  out.splice(j, 0, item as T);
  return out;
}

// ---------------------------------------------------------------------------
// ID photo guides (§8.7): the user marks top of head, eyes, chin and face center on the photo.
// No ML needed; the marks become the FaceBox @freedomscan/imaging uses to crop to the spec.
// ---------------------------------------------------------------------------

/** Positions as fractions of the image (0 = top/left, 1 = bottom/right). */
export interface Guides {
  top: number;
  eyes: number;
  chin: number;
  center: number;
}

export const DEFAULT_GUIDES: Guides = { top: 0.18, eyes: 0.4, chin: 0.62, center: 0.5 };
const MIN_GAP = 0.02;

/** Keep top < eyes < chin (with a small gap) and everything inside the image. */
export function clampGuides(g: Guides, moved?: keyof Guides): Guides {
  const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
  const out = { ...g, center: clamp(g.center, 0.05, 0.95) };
  out.top = clamp(out.top, 0, 1 - 2 * MIN_GAP);
  out.eyes = clamp(out.eyes, MIN_GAP, 1 - MIN_GAP);
  out.chin = clamp(out.chin, 2 * MIN_GAP, 1);
  if (moved === "top") {
    out.eyes = Math.max(out.eyes, out.top + MIN_GAP);
    out.chin = Math.max(out.chin, out.eyes + MIN_GAP);
  } else if (moved === "chin") {
    out.eyes = Math.min(out.eyes, out.chin - MIN_GAP);
    out.top = Math.min(out.top, out.eyes - MIN_GAP);
  } else {
    out.top = Math.min(out.top, out.eyes - MIN_GAP);
    out.chin = Math.max(out.chin, out.eyes + MIN_GAP);
  }
  return out;
}

/**
 * Guides → FaceBox in pixel coordinates. The box spans crown to chin; the face is assumed ~0.72× as
 * wide as it is tall (typical adult proportions); eyes sit on the marked line, ±0.17 head heights from
 * the center line. `confidence: 1` because a person placed the marks.
 */
export function guidesToFace(g: Guides, width: number, height: number): FaceBox {
  const crownY = g.top * height;
  const chinY = g.chin * height;
  const eyeY = g.eyes * height;
  const cx = g.center * width;
  const headH = Math.max(1, chinY - crownY);
  const faceW = headH * 0.72;
  return {
    box: { x: cx - faceW / 2, y: crownY, width: faceW, height: headH },
    leftEye: { x: cx - headH * 0.17, y: eyeY },
    rightEye: { x: cx + headH * 0.17, y: eyeY },
    crown: { x: cx, y: crownY },
    chin: { x: cx, y: chinY },
    confidence: 1,
  };
}

/**
 * Map a FaceBox from source-image pixels into the cropped photo (`IdPhotoCropPlan.source/scale`),
 * so @freedomscan/imaging `checkIdPhoto` can measure head size and eye line on the result.
 */
export function faceInCrop(face: FaceBox, plan: { source: { x: number; y: number }; scale: number }): FaceBox {
  const s = plan.scale;
  const map = (p: { x: number; y: number }) => ({ x: (p.x - plan.source.x) * s, y: (p.y - plan.source.y) * s });
  const out: FaceBox = {
    box: { ...map(face.box), width: face.box.width * s, height: face.box.height * s },
    confidence: face.confidence,
  };
  if (face.leftEye) out.leftEye = map(face.leftEye);
  if (face.rightEye) out.rightEye = map(face.rightEye);
  if (face.crown) out.crown = map(face.crown);
  if (face.chin) out.chin = map(face.chin);
  return out;
}

/** Move a guide by keyboard: arrows 0.5 %, Shift+arrows 2 %, PageUp/PageDown 5 %. Returns null for other keys. */
export function guideKeyDelta(key: string, shift: boolean, axis: "x" | "y"): number | null {
  const step = shift ? 0.02 : 0.005;
  const back = axis === "y" ? ["ArrowUp", "ArrowLeft"] : ["ArrowLeft", "ArrowDown"];
  const fwd = axis === "y" ? ["ArrowDown", "ArrowRight"] : ["ArrowRight", "ArrowUp"];
  if (back.includes(key)) return -step;
  if (fwd.includes(key)) return step;
  if (key === "PageUp") return -0.05;
  if (key === "PageDown") return 0.05;
  return null;
}

// ---------------------------------------------------------------------------
// Transparent images (signature PNGs): trim empty margins.
// ---------------------------------------------------------------------------

export interface Bounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Bounding box of pixels with alpha > threshold, padded; null when fully transparent. */
export function alphaBounds(img: RgbaImage, pad = 0, threshold = 8): Bounds | null {
  let minX = img.width;
  let minY = img.height;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < img.height; y++) {
    for (let x = 0; x < img.width; x++) {
      if ((img.data[(y * img.width + x) * 4 + 3] as number) > threshold) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX < 0) return null;
  const x = Math.max(0, minX - pad);
  const y = Math.max(0, minY - pad);
  return { x, y, width: Math.min(img.width, maxX + pad + 1) - x, height: Math.min(img.height, maxY + pad + 1) - y };
}

export function cropRgba(img: RgbaImage, b: Bounds): RgbaImage {
  const out = new Uint8ClampedArray(b.width * b.height * 4);
  for (let y = 0; y < b.height; y++) {
    const from = ((b.y + y) * img.width + b.x) * 4;
    out.set(img.data.subarray(from, from + b.width * 4), y * b.width * 4);
  }
  return { width: b.width, height: b.height, data: out };
}

/** Trim transparent margins, keeping `pad` px around the ink. */
export function trimTransparent(img: RgbaImage, pad = 8): RgbaImage {
  const b = alphaBounds(img, pad);
  return b ? cropRgba(img, b) : img;
}

// ---------------------------------------------------------------------------
// Image → PDF page sizing
// ---------------------------------------------------------------------------

const PAPER_IN = { A4: { w: 8.27, h: 11.69 }, Letter: { w: 8.5, h: 11 } } as const;
/** Printable area used when fitting an image on paper (≈ 0.4 in margins). */
const MARGIN_IN = 0.4;

/**
 * DPI to declare for an image so it lands at a sensible physical size:
 * on A4/Letter it fits inside the margins (centered by @freedomscan/pdf); for "fit" the long side
 * becomes the A4 long side. Clamped to 72–600 dpi.
 */
export function imageDpiForPaper(width: number, height: number, paper: "A4" | "Letter" | "fit"): number {
  let dpi: number;
  if (paper === "fit") dpi = Math.max(width, height) / PAPER_IN.A4.h;
  else {
    const p = PAPER_IN[paper];
    const portrait = height >= width;
    const pw = (portrait ? p.w : p.h) - 2 * MARGIN_IN;
    const ph = (portrait ? p.h : p.w) - 2 * MARGIN_IN;
    dpi = Math.max(width / pw, height / ph);
  }
  return Math.round(Math.min(600, Math.max(72, dpi)));
}
