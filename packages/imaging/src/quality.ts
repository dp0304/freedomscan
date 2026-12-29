/**
 * Live capture hints (§8.2.1, §12.6 camera UI): too dark, glare (→ suggest flash off), blurry,
 * finger in frame, page out of frame (per side), no document.
 * Brightness, glare and fingers run on a downscaled copy (maxSide 512 by default), the blur
 * estimate on edge profiles at up to 1600 px (blur that matters at the resolution the app keeps
 * vanishes in a small copy) — together a few tens of ms on a 1600 px capture.
 */
import type { Point, Quad, RgbaImage } from "./types.ts";
import { boxBlur, histogram256, histPercentile, maxFilter, minFilter } from "./internal/channel.ts";
import { isSkin } from "./internal/color.ts";
import { labelComponents } from "./internal/components.ts";
import { polygonMask } from "./internal/geometry.ts";
import { native } from "./internal/native.ts";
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
  /**
   * Edge spread of the page as a Gaussian σ in px of the analysed frame (≤ `sigmaMaxSide`,
   * default 1600): measured across its sharpest print and across its outline, so it does not
   * depend on how much text there is. ≈ 0.4 is a perfectly sharp edge (the pixel grid's floor);
   * good photos of real phones lie between 0.44 and 0.65, their print is crisp to the eye and is
   * read without more mistakes than at 0.45. Soft print and more mistakes begin at 0.7, and so does
   * "blurry" (docs/qa/real-photos.md). With motion blur, the value in the smeared direction.
   * Undefined when the page has too few strong edges to judge.
   */
  blurSigma?: number;
  /**
   * The same across the page's outline alone, in the direction where it is wider. A sheet's edge is sharp
   * whatever is printed on it: below 0.6 the photo is sharp, and what looks soft on the page is soft itself
   * (a photograph, a painting), so it is not "blurry". Undefined when the outline does not stand out against
   * the background in both directions; a picture may then be called blurry for what is in it.
   */
  outlineSigma?: number;
}

export interface QualityOptions {
  /** Working resolution (longest side) for brightness/glare/finger. Default 512. */
  maxSide?: number;
  /** Working resolution for `sharpness` / `blurRatio`. Default 1024. */
  blurMaxSide?: number;
  /** Working resolution for `blurSigma` (blur in px of what the app keeps). Default 1600. */
  sigmaMaxSide?: number;
}

/** @internal */
export const HINT_ORDER: readonly CaptureHint[] = [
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
  const done = native()?.quality(img, quad, opts);
  if (done) return done;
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
  const blur = estimateBlur(img, quad ?? null, opts.sigmaMaxSide ?? 1600);
  const sharp = blur?.outline !== undefined && blur.outline < SHARP_OUTLINE;
  if (!sharp && ((blurRatio !== undefined && blurRatio > 0.5) || blur?.blurry)) hints.add("blurry");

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
    blurSigma: blur ? Math.round(blur.sigma * 100) / 100 : undefined,
    outlineSigma: blur?.outline === undefined ? undefined : Math.round(blur.outline * 100) / 100,
  };
}

/**
 * Finger: a skin-tone blob that crosses the page border — it reaches into the page from the
 * border (a fingertip holding it) and continues outside (the rest of the finger) or into the frame
 * edge. Printed content (a face on an ID photo, a red stamp, an emblem) stays inside the page; a
 * skin-coloured table only touches the page from outside; a coloured band along the edge is long
 * and shallow, not finger-shaped.
 */
function fingerInBand(small: RgbaImage, region: Uint8Array, regionArea: number): boolean {
  const w = small.width;
  const h = small.height;
  const n = w * h;
  const d = small.data;
  const k = Math.max(2, Math.round(0.025 * Math.max(w, h)));
  const grown = maxFilter(region, w, h, k);
  // in-page analysis keeps 2 px off the outline (an outline a little too large must not turn a
  // skin-coloured table into a strip of "skin on the page"); the next 3 px are the contact zone
  const core = minFilter(region, w, h, 2);
  const deep = minFilter(region, w, h, 5);
  const skin = new Uint8Array(n);
  const inSkin = new Uint8Array(n);
  let any = 0;
  for (let i = 0, p = 0; i < n; i++, p += 4) {
    if (!grown[i] || !isSkin(d[p], d[p + 1], d[p + 2])) continue;
    skin[i] = 1;
    if (core[i]) {
      inSkin[i] = 1;
      any++;
    }
  }
  if (any < 0.002 * regionArea) return false;
  const comps = labelComponents(inSkin, w, h, true);
  const zone = new Int32Array(comps.count + 1);
  const frame = new Int32Array(comps.count + 1);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const l = comps.labels[i];
      if (!l) continue;
      if (!deep[i]) zone[l]++;
      if (x <= 1 || y <= 1 || x >= w - 2 || y >= h - 2) frame[l]++;
    }
  }
  const side = Math.sqrt(regionArea);
  for (let l = 1; l <= comps.count; l++) {
    const a = comps.area[l];
    if (a < Math.max(12, 0.002 * regionArea) || a > 0.1 * regionArea) continue;
    const len = zone[l] / 3; // the contact zone is 3 px wide
    if (len < 2) continue; // does not reach the page border
    // continues outside the page: skin just outside, next to the blob
    const x0 = Math.max(0, comps.minX[l] - k - 3);
    const x1 = Math.min(w - 1, comps.maxX[l] + k + 3);
    const y0 = Math.max(0, comps.minY[l] - k - 3);
    const y1 = Math.min(h - 1, comps.maxY[l] + k + 3);
    let out = 0;
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) if (skin[y * w + x] && !region[y * w + x]) out++;
    if (len > 0.35 * side) continue; // a band along the edge, not a finger
    if (a < 4 * len) continue; // too shallow to be a fingertip
    // a solid blob, not strokes (red marker or stamp ink blends to skin tones when downscaled)
    if (a < 0.25 * (comps.maxX[l] - comps.minX[l] + 1) * (comps.maxY[l] - comps.minY[l] + 1)) continue;
    if (out < 0.3 * k * len && !frame[l]) continue; // does not continue outside the page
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

/** From this spread of its edges on a page is blurry, and in one direction where it is that much wider than in the other. */
const BLURRY = 0.7;
const SMEARED = 1.25;

/**
 * Up to this spread of its outline a page is sharp in the photo. Simulated photos in good and in ordinary light:
 * 0.48 … 0.59, with a shaky hand 0.65 … 1.05 (documents, photo prints, posters, cards).
 */
const SHARP_OUTLINE = 0.6;

/**
 * Blur from edge profiles. Across a blurred step of height C the steepest slope is
 * C / (σ·√(2π)), so each strong edge gives σ ≈ C / (√(2π)·slope) (thin strokes give about the
 * same); profiles are sampled every 0.5 px with bilinear interpolation, which puts a floor of
 * ≈ 0.4 px under a perfectly sharp edge. Two cues, both independent of how much text there is:
 *  - content: the 20th percentile over the page's high-contrast edges (its sharpest print);
 *  - outline: the same across the page border, a physical step whatever is printed on the page
 *    (when it contrasts with the background).
 * Per gradient direction as well: motion blur widens edges across one direction only.
 */
function estimateBlur(img: RgbaImage, quad: Quad | null, maxSide: number): { sigma: number; outline?: number; blurry: boolean } | undefined {
  const { image: small, sx, sy } = fastDownscale(img, maxSide);
  const w = small.width;
  const h = small.height;
  const n = w * h;
  const d = small.data;
  const L = new Float32Array(n);
  for (let i = 0, p = 0; i < n; i++, p += 4) L[i] = 0.299 * d[p] + 0.587 * d[p + 1] + 0.114 * d[p + 2];
  const sq = quad ? quad.map((p) => ({ x: p.x * sx, y: p.y * sy })) : null;
  // page interior, away from the outline: half-planes of the (convex) quad with a margin
  const margin = Math.max(3, Math.round(Math.max(w, h) / 100));
  const planes: number[] = [];
  if (sq) {
    const cx = (sq[0].x + sq[1].x + sq[2].x + sq[3].x) / 4;
    const cy = (sq[0].y + sq[1].y + sq[2].y + sq[3].y) / 4;
    for (let i = 0; i < 4; i++) {
      const a = sq[i];
      const b = sq[(i + 1) % 4];
      const len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
      let nx = -(b.y - a.y) / len;
      let ny = (b.x - a.x) / len;
      if ((cx - a.x) * nx + (cy - a.y) * ny < 0) {
        nx = -nx;
        ny = -ny;
      }
      planes.push(nx, ny, nx * a.x + ny * a.y + margin); // inside: nx·x + ny·y ≥ c
    }
  }
  const inside = (x: number, y: number) => {
    for (let k = 0; k < planes.length; k += 3) if (planes[k] * x + planes[k + 1] * y < planes[k + 2]) return false;
    return true;
  };
  const at = (x: number, y: number) => {
    const x0 = x | 0;
    const y0 = y | 0;
    const fx = x - x0;
    const fy = y - y0;
    const i = y0 * w + x0;
    const a = L[i] + (L[i + 1] - L[i]) * fx;
    const b = L[i + w] + (L[i + w + 1] - L[i + w]) * fx;
    return a + (b - a) * fy;
  };
  // σ from the profile through (x, y) along (ux, uy), ±r px in 0.5 px steps; NaN when the steepest
  // point is not near the centre or the step is too weak
  const profileSigma = (x: number, y: number, ux: number, uy: number, r: number, minStep: number, centred: boolean): number => {
    let mx = -Infinity;
    let mn = Infinity;
    let best = 0;
    let bi = 0;
    let prev = 0;
    const m = 2 * r;
    for (let k = -m; k <= m; k++) {
      const px = x + ux * k * 0.5;
      const py = y + uy * k * 0.5;
      if (px < 0 || py < 0 || px >= w - 1 || py >= h - 1) return NaN;
      const v = at(px, py);
      if (v > mx) mx = v;
      if (v < mn) mn = v;
      if (k > -m && Math.abs(v - prev) > best) {
        best = Math.abs(v - prev);
        bi = k;
      }
      prev = v;
    }
    if (mx - mn < minStep || best <= 0) return NaN;
    if (centred && Math.abs(bi - 0.5) > 1) return NaN;
    return (mx - mn) / (2.5066 * 2 * best);
  };
  const p20 = (v: number[]) => {
    v.sort((a, b) => a - b);
    return v[Math.floor(0.2 * v.length)];
  };
  // content: strong edges inside the page (every other pixel; at most ≈ 25k profiles, evenly spread)
  const cand: number[] = [];
  for (let y = 6; y < h - 6; y += 2) {
    for (let x = 6; x < w - 6; x += 2) {
      const i = y * w + x;
      const gx = L[i - w + 1] + 2 * L[i + 1] + L[i + w + 1] - L[i - w - 1] - 2 * L[i - 1] - L[i + w - 1];
      const gy = L[i + w - 1] + 2 * L[i + w] + L[i + w + 1] - L[i - w - 1] - 2 * L[i - w] - L[i - w + 1];
      if (gx * gx + gy * gy < 4096) continue; // ≥ 8 levels / px
      if (planes.length && !inside(x, y)) continue;
      cand.push(i);
    }
  }
  const step = Math.max(1, cand.length / 25000);
  const bins: number[][] = [[], [], [], [], [], [], [], []];
  const all: number[] = [];
  for (let c = 0; c < cand.length; c += step) {
    const i = cand[Math.floor(c)];
    const x = i % w;
    const y = (i - x) / w;
    const gx = L[i - w + 1] + 2 * L[i + 1] + L[i + w + 1] - L[i - w - 1] - 2 * L[i - 1] - L[i + w - 1];
    const gy = L[i + w - 1] + 2 * L[i + w] + L[i + w + 1] - L[i - w - 1] - 2 * L[i - w] - L[i - w + 1];
    const g = Math.sqrt(gx * gx + gy * gy);
    const ux = gx / g;
    const uy = gy / g;
    const sg = profileSigma(x, y, ux, uy, 4, 60, true);
    if (!(sg > 0)) continue;
    all.push(sg);
    const ang = Math.atan2(uy, ux);
    bins[Math.min(7, Math.floor(((ang + Math.PI) % Math.PI) / (Math.PI / 8)))].push(sg);
  }
  // outline: across the page border, upper and lower edge apart from left and right
  const border: number[] = [];
  const pairs: [number[], number[]] = [[], []];
  if (sq) {
    const cx = (sq[0].x + sq[1].x + sq[2].x + sq[3].x) / 4;
    const cy = (sq[0].y + sq[1].y + sq[2].y + sq[3].y) / 4;
    for (let i = 0; i < 4; i++) {
      const a = sq[i];
      const b = sq[(i + 1) % 4];
      const len = Math.hypot(b.x - a.x, b.y - a.y);
      if (len < 20) continue;
      let nx = -(b.y - a.y) / len;
      let ny = (b.x - a.x) / len;
      if ((a.x - cx) * nx + (a.y - cy) * ny < 0) {
        nx = -nx;
        ny = -ny;
      }
      for (let t = 0.05; t <= 0.95; t += 2 / len) {
        const sg = profileSigma(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t, nx, ny, 6, 25, false);
        if (!(sg > 0)) continue;
        border.push(sg);
        pairs[i % 2].push(sg);
      }
    }
  }
  if (all.length < 300 && border.length < 150) return undefined;
  const content = all.length >= 300 ? p20(all) : undefined;
  const outline = border.length >= 150 ? p20(border) : undefined;
  const sigma = content !== undefined && outline !== undefined ? (content + outline) / 2 : (content ?? outline)!;
  let lo = Infinity;
  let hi = 0;
  for (const b of bins) {
    if (b.length < 200) continue;
    const v = p20(b);
    if (v < lo) lo = v;
    if (v > hi) hi = v;
  }
  const motion = hi >= BLURRY && hi >= SMEARED * lo;
  const both = pairs.every((v) => v.length >= 75) ? Math.max(p20(pairs[0]), p20(pairs[1])) : undefined;
  return { sigma: motion ? Math.max(sigma, hi) : sigma, outline: both, blurry: sigma >= BLURRY || motion };
}
