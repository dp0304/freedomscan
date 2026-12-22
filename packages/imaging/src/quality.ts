/**
 * Live capture hints (§8.2.1, §12.6 camera UI): too dark, glare (→ suggest flash off), blurry,
 * finger in frame, page out of frame (per side), no document.
 * Runs on a downscaled copy (maxSide 512 by default) — a few ms per preview frame.
 */
import type { Point, Quad, RgbaImage } from "./types.ts";
import { boxBlur, histogram256, histPercentile, maxFilter, minFilter } from "./internal/channel.ts";
import { isSkin } from "./internal/color.ts";
import { labelComponents } from "./internal/components.ts";
import { polygonMask } from "./internal/geometry.ts";
import { fastDownscale } from "./internal/resample.ts";
import { assertImage } from "./internal/util.ts";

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
  /** Mean luma (0..255) of the page region (whole frame when no quad). */
  brightness: number;
  /** Variance of Laplacian (at ≤ 1024 px, page interior); lower = blurrier. */
  sharpness: number;
  /** Fraction (0..1) of the page region covered by specular highlights. */
  glareRatio: number;
  /** Hints in display priority order. */
  hints: CaptureHint[];
  /** Suggest turning the flash off (glare detected). */
  suggestFlashOff: boolean;
  /**
   * Re-blur ratio 0..1 (variance of Laplacian after a 3×3 box blur ÷ before), measured at
   * ≤ 1024 px. Content-independent: sharp text ≈ 0.1–0.3, "blurry" above 0.5. Undefined on blank
   * regions (nothing to judge).
   */
  blurRatio?: number;
}

export interface QualityOptions {
  /** Working resolution (longest side) for brightness/glare/finger. Default 512. */
  maxSide?: number;
  /** Working resolution for the sharpness / blur measure. Default 1024. */
  blurMaxSide?: number;
}

const HINT_ORDER: CaptureHint[] = [
  "no_document",
  "out_of_frame_left",
  "out_of_frame_right",
  "out_of_frame_top",
  "out_of_frame_bottom",
  "too_dark",
  "glare",
  "blurry",
  "finger",
];

/**
 * `quad` semantics: `undefined` = not provided (judge the whole frame); `null` = detection ran
 * and found nothing (adds "no_document").
 */
export function assessQuality(img: RgbaImage, quad?: Quad | null, opts: QualityOptions = {}): QualityReport {
  assertImage(img, "assessQuality");
  const { image: small, sx, sy } = fastDownscale(img, opts.maxSide ?? 512);
  const w = small.width;
  const h = small.height;
  const n = w * h;
  const d = small.data;
  const hints = new Set<CaptureHint>();

  // Region of interest (page) at working resolution.
  let region: Uint8Array;
  if (quad) {
    const sq: Point[] = quad.map((p) => ({ x: p.x * sx, y: p.y * sy }));
    region = polygonMask(sq, w, h);
  } else {
    region = new Uint8Array(n).fill(1);
  }
  let regionArea = 0;
  for (let i = 0; i < n; i++) regionArea += region[i];
  if (regionArea < 16) {
    region = new Uint8Array(n).fill(1);
    regionArea = n;
  }

  const luma = new Uint8Array(n);
  for (let i = 0, p = 0; i < n; i++, p += 4) luma[i] = (77 * d[p] + 150 * d[p + 1] + 29 * d[p + 2] + 128) >> 8;

  // Brightness.
  const hist = histogram256(luma, region);
  let sum = 0;
  for (let v = 0; v < 256; v++) sum += v * hist[v];
  const brightness = sum / regionArea;
  const p90 = histPercentile(hist, 0.9);
  if (p90 < 100 || brightness < 60) hints.add("too_dark");

  // Sharpness on a finer copy (blur that matters for OCR vanishes at 512 px).
  const { sharpness, blurRatio } = measureSharpness(img, quad ?? null, opts.blurMaxSide ?? 1024);
  if (blurRatio !== undefined && blurRatio > 0.5) hints.add("blurry");

  // Glare: near-white, low-saturation blobs clearly brighter than their surroundings.
  const localMean = boxBlur(luma, w, h, Math.max(4, Math.round(Math.max(w, h) / 20)));
  const glare = new Uint8Array(n);
  for (let i = 0, p = 0; i < n; i++, p += 4) {
    if (!region[i]) continue;
    const r = d[p];
    const g = d[p + 1];
    const b = d[p + 2];
    const mx = r > g ? (r > b ? r : b) : g > b ? g : b;
    const mn = r < g ? (r < b ? r : b) : g < b ? g : b;
    if (luma[i] >= 245 && mx - mn <= 30 && luma[i] >= localMean[i] + 8) glare[i] = 1;
  }
  const gc = labelComponents(glare, w, h, true);
  const minBlob = Math.max(6, 0.0015 * regionArea);
  let glareArea = 0;
  for (let l = 1; l <= gc.count; l++) if (gc.area[l] >= minBlob) glareArea += gc.area[l];
  const glareRatio = glareArea / regionArea;
  if (glareRatio >= 0.003) hints.add("glare");

  // Out of frame: page corners touching/beyond the frame edges.
  if (quad) {
    const mX = 0.006 * img.width;
    const mY = 0.006 * img.height;
    for (const p of quad) {
      if (p.x <= mX) hints.add("out_of_frame_left");
      if (p.x >= img.width - mX) hints.add("out_of_frame_right");
      if (p.y <= mY) hints.add("out_of_frame_top");
      if (p.y >= img.height - mY) hints.add("out_of_frame_bottom");
    }
  } else if (quad === null) {
    hints.add("no_document");
  }

  // Finger: skin-tone blob overlapping the page border band (not a whole skin-colored surface).
  if (fingerInBand(small, region, regionArea)) hints.add("finger");

  const ordered = HINT_ORDER.filter((hnt) => hints.has(hnt));
  return {
    brightness: Math.round(brightness * 10) / 10,
    sharpness: Math.round(sharpness * 10) / 10,
    glareRatio: Math.round(glareRatio * 10000) / 10000,
    hints: ordered,
    suggestFlashOff: hints.has("glare"),
    blurRatio: blurRatio === undefined ? undefined : Math.round(blurRatio * 1000) / 1000,
  };
}

function fingerInBand(small: RgbaImage, region: Uint8Array, regionArea: number): boolean {
  const w = small.width;
  const h = small.height;
  const n = w * h;
  const d = small.data;
  const skin = new Uint8Array(n);
  let any = 0;
  for (let i = 0, p = 0; i < n; i++, p += 4) {
    if (isSkin(d[p], d[p + 1], d[p + 2])) {
      skin[i] = 1;
      any++;
    }
  }
  if (any < 0.002 * regionArea) return false;
  const k = Math.max(2, Math.round(0.025 * Math.max(w, h)));
  const outer = maxFilter(region, w, h, k);
  const innerR = minFilter(region, w, h, k);
  // a page filling the frame has its border at the frame edge
  for (let x = 0; x < w; x++) {
    innerR[x] = 0;
    innerR[(h - 1) * w + x] = 0;
  }
  for (let y = 0; y < h; y++) {
    innerR[y * w] = 0;
    innerR[y * w + w - 1] = 0;
  }
  let bandArea = 0;
  for (let i = 0; i < n; i++) if (outer[i] && !innerR[i]) bandArea++;
  const comps = labelComponents(skin, w, h, true);
  const inBand = new Int32Array(comps.count + 1);
  const inRegion = new Int32Array(comps.count + 1);
  const inPage = new Int32Array(comps.count + 1);
  for (let i = 0; i < n; i++) {
    const l = comps.labels[i];
    if (!l) continue;
    if (outer[i]) inRegion[l]++;
    if (outer[i] && !innerR[i]) inBand[l]++;
    if (region[i]) inPage[l]++;
  }
  for (let l = 1; l <= comps.count; l++) {
    if (!inBand[l]) continue;
    const a = inRegion[l];
    if (a < 0.004 * regionArea || a > 0.25 * regionArea) continue;
    // a skin-colored table surrounding the page covers most of the band — not a finger
    if (inBand[l] > 0.4 * bandArea) continue;
    // must reach into the page, not only graze the band from outside
    if (inPage[l] < 0.002 * regionArea) continue;
    return true;
  }
  return false;
}

function measureSharpness(
  img: RgbaImage,
  quad: Quad | null,
  maxSide: number,
): { sharpness: number; blurRatio?: number } {
  const { image: small, sx, sy } = fastDownscale(img, maxSide);
  const w = small.width;
  const h = small.height;
  const n = w * h;
  const d = small.data;
  const luma = new Uint8Array(n);
  for (let i = 0, p = 0; i < n; i++, p += 4) luma[i] = (77 * d[p] + 150 * d[p + 1] + 29 * d[p + 2] + 128) >> 8;
  let inner: Uint8Array;
  if (quad) {
    const region = polygonMask(
      quad.map((p) => ({ x: p.x * sx, y: p.y * sy })),
      w,
      h,
    );
    inner = minFilter(region, w, h, Math.max(2, Math.round(Math.max(w, h) / 100)));
  } else inner = new Uint8Array(n).fill(1);
  const lapVar = (src: ArrayLike<number>) => {
    let s = 0;
    let s2 = 0;
    let c = 0;
    for (let y = 1; y < h - 1; y++) {
      for (let x = 1; x < w - 1; x++) {
        const i = y * w + x;
        if (!inner[i]) continue;
        const l = src[i - 1] + src[i + 1] + src[i - w] + src[i + w] - 4 * src[i];
        s += l;
        s2 += l * l;
        c++;
      }
    }
    if (!c) return 0;
    const m = s / c;
    return s2 / c - m * m;
  };
  const sharpness = lapVar(luma);
  if (sharpness <= 4) return { sharpness };
  const blurred = boxBlur(luma, w, h, 1);
  return { sharpness, blurRatio: Math.min(1, lapVar(blurred) / sharpness) };
}
