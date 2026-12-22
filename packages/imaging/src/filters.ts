/**
 * Page cleanup filters (§8.3 step 1, §8.2.2): shadow removal by background division,
 * auto/color/grayscale/bw filters (Sauvola), whiteboard enhancement, ruled-line fading.
 */
import type { RgbaImage } from "./types.ts";
import { histogram256, histPercentile, maxFilter, minFilter, sauvolaMask } from "./internal/channel.ts";
import { cbOf, crOf } from "./internal/color.ts";
import { estimatePaperBackground, forEachBackgroundRow, type PaperBackground } from "./internal/background.ts";
import { fastDownscale } from "./internal/resample.ts";
import { assertImage, clamp, newImage } from "./internal/util.ts";

export type FilterMode = "auto" | "color" | "grayscale" | "bw";
export type ResolvedFilter = Exclude<FilterMode, "auto">;

export { estimatePaperBackground, type PaperBackground } from "./internal/background.ts";

/**
 * Divide each channel by the estimated local paper color → even white paper, no shadows or
 * color cast; ink keeps its hue. Large dark areas are protected by a floor on the estimate.
 */
export function removeShadows(img: RgbaImage, opts: { whitePoint?: number } = {}): RgbaImage {
  assertImage(img, "removeShadows");
  return normalizeWith(img, estimatePaperBackground(img), opts.whitePoint ?? 0.94);
}

function normalizeWith(img: RgbaImage, bg: PaperBackground, whitePoint: number): RgbaImage {
  const out = newImage(img.width, img.height);
  const s = img.data;
  const o = out.data;
  const W = img.width;
  forEachBackgroundRow(bg, (y, R, G, B) => {
    let p = y * W * 4;
    for (let x = 0; x < W; x++, p += 4) {
      o[p] = (s[p] * 255) / Math.max(1, R[x] * whitePoint);
      o[p + 1] = (s[p + 1] * 255) / Math.max(1, G[x] * whitePoint);
      o[p + 2] = (s[p + 2] * 255) / Math.max(1, B[x] * whitePoint);
      o[p + 3] = s[p + 3];
    }
  });
  return out;
}

export interface AutoFilterAnalysis {
  mode: ResolvedFilter;
  /** Fraction of the page with saturated color (stamps, highlights, photos). */
  colorFraction: number;
  /** Fraction of the page in solid mid-gray areas (photos, shading, fills). */
  midtoneFraction: number;
}

/** Decide bw / grayscale / color by content (§8.2.2 document mode). */
export function analyzeFilter(img: RgbaImage): AutoFilterAnalysis {
  assertImage(img, "analyzeFilter");
  const { image: small } = fastDownscale(img, 512);
  // Large-radius background: corrects shading but leaves photos / fills intact.
  const norm = normalizeWith(small, estimatePaperBackground(small, { radius: 24 }), 0.94);
  const w = norm.width;
  const h = norm.height;
  const n = w * h;
  const d = norm.data;
  const colored = new Uint8Array(n);
  const mid = new Uint8Array(n);
  for (let i = 0, p = 0; i < n; i++, p += 4) {
    const r = d[p];
    const g = d[p + 1];
    const b = d[p + 2];
    const y = 0.299 * r + 0.587 * g + 0.114 * b;
    const cb = cbOf(r, g, b);
    const cr = crOf(r, g, b);
    const chroma = Math.sqrt(cb * cb + cr * cr);
    if (chroma >= 22 && y < 248) colored[i] = 1;
    else if (y >= 60 && y <= 205) mid[i] = 1;
  }
  // Solid areas only: text anti-aliasing produces isolated midtones / color fringes.
  const midSolid = minFilter(mid, w, h, 2);
  const colSolid = minFilter(colored, w, h, 1);
  let c = 0;
  let m = 0;
  for (let i = 0; i < n; i++) {
    c += colSolid[i];
    m += midSolid[i];
  }
  const colorFraction = c / n;
  const midtoneFraction = m / n;
  const mode: ResolvedFilter = colorFraction >= 0.003 ? "color" : midtoneFraction >= 0.02 ? "grayscale" : "bw";
  return { mode, colorFraction, midtoneFraction };
}

/** Resolve "auto" to a concrete filter. */
export function chooseAutoFilter(img: RgbaImage): ResolvedFilter {
  return analyzeFilter(img).mode;
}

export interface BinarizeOptions {
  /** Sauvola window in px (default ≈ page size / 40). */
  window?: number;
  /** Sauvola k (default 0.25). */
  k?: number;
}

/** Black & white: shadow removal + Sauvola adaptive threshold + speckle cleanup. */
export function binarize(img: RgbaImage, opts: BinarizeOptions = {}): RgbaImage {
  assertImage(img, "binarize");
  const norm = removeShadows(img);
  return bwFromNormalized(norm, opts);
}

function bwFromNormalized(norm: RgbaImage, opts: BinarizeOptions): RgbaImage {
  const w = norm.width;
  const h = norm.height;
  const n = w * h;
  const d = norm.data;
  const gray = new Uint8Array(n);
  for (let i = 0, p = 0; i < n; i++, p += 4) gray[i] = (77 * d[p] + 150 * d[p + 1] + 29 * d[p + 2] + 128) >> 8;
  const ink = sauvolaMask(gray, w, h, { window: opts.window, k: opts.k ?? 0.25 });
  // Drop isolated single-pixel specks (no 8-neighbor ink).
  const out = newImage(w, h);
  const o = out.data;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      let v = ink[i];
      if (v && x > 0 && y > 0 && x < w - 1 && y < h - 1) {
        const s =
          ink[i - w - 1] + ink[i - w] + ink[i - w + 1] + ink[i - 1] + ink[i + 1] + ink[i + w - 1] + ink[i + w] + ink[i + w + 1];
        if (s === 0) v = 0;
      }
      const c = v ? 0 : 255;
      const p = i * 4;
      o[p] = c;
      o[p + 1] = c;
      o[p + 2] = c;
      o[p + 3] = 255;
    }
  }
  return out;
}

/** "auto" picks bw / grayscale / color by content (§8.2.2 document mode). */
export function applyFilter(img: RgbaImage, mode: FilterMode, opts: BinarizeOptions = {}): RgbaImage {
  assertImage(img, "applyFilter");
  const resolved: ResolvedFilter = mode === "auto" ? chooseAutoFilter(img) : mode;
  const norm = removeShadows(img);
  const n = img.width * img.height;
  const d = norm.data;
  if (resolved === "bw") return bwFromNormalized(norm, opts);
  if (resolved === "grayscale") {
    const gray = new Uint8Array(n);
    for (let i = 0, p = 0; i < n; i++, p += 4) gray[i] = (77 * d[p] + 150 * d[p + 1] + 29 * d[p + 2] + 128) >> 8;
    const black = Math.min(60, histPercentile(histogram256(gray), 0.005));
    const k = 255 / Math.max(1, 255 - black);
    for (let i = 0, p = 0; i < n; i++, p += 4) {
      const v = (gray[i] - black) * k;
      d[p] = v;
      d[p + 1] = v;
      d[p + 2] = v;
    }
    return norm;
  }
  // color ("magic color"): white paper, slightly deeper ink, a touch more saturation.
  for (let p = 0; p < d.length; p += 4) {
    const r = d[p];
    const g = d[p + 1];
    const b = d[p + 2];
    const y = 0.299 * r + 0.587 * g + 0.114 * b;
    const ny = clamp((y - 12) * (255 / 243), 0, 255);
    const sat = 1.15;
    for (let c = 0; c < 3; c++) {
      const v = d[p + c];
      d[p + c] = ny + (v - y) * sat;
    }
  }
  return norm;
}

/** Whiteboard: remove glare, deepen marker colors. */
export function enhanceWhiteboard(img: RgbaImage, opts: { gain?: number } = {}): RgbaImage {
  assertImage(img, "enhanceWhiteboard");
  const gain = opts.gain ?? 2;
  const bg = estimatePaperBackground(img, { floor: 0.3 });
  const out = newImage(img.width, img.height);
  const s = img.data;
  const o = out.data;
  const W = img.width;
  const t0 = 0.08;
  forEachBackgroundRow(bg, (y, R, G, B) => {
    let p = y * W * 4;
    for (let x = 0; x < W; x++, p += 4) {
      const ir = 1 - Math.min(1, s[p] / Math.max(1, R[x]));
      const ig = 1 - Math.min(1, s[p + 1] / Math.max(1, G[x]));
      const ib = 1 - Math.min(1, s[p + 2] / Math.max(1, B[x]));
      const m = ir > ig ? (ir > ib ? ir : ib) : ig > ib ? ig : ib;
      // board texture / ghosting / glare → pure white; strokes → deeper, more saturated
      const f = m <= t0 ? 0 : m >= t0 + 0.1 ? gain : (gain * (m - t0)) / 0.1;
      o[p] = 255 * (1 - Math.min(1, ir * f));
      o[p + 1] = 255 * (1 - Math.min(1, ig * f));
      o[p + 2] = 255 * (1 - Math.min(1, ib * f));
      o[p + 3] = s[p + 3];
    }
  });
  return out;
}

/** Mark runs of 1s with length ≥ minLen along rows (horizontal) of a mask. */
function longRuns(mask: Uint8Array, w: number, h: number, minLen: number): Uint8Array {
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    const row = y * w;
    let x = 0;
    while (x < w) {
      if (!mask[row + x]) {
        x++;
        continue;
      }
      let e = x;
      while (e < w && mask[row + e]) e++;
      if (e - x >= minLen) out.fill(1, row + x, row + e);
      x = e;
    }
  }
  return out;
}

function transpose(src: Uint8Array, w: number, h: number): Uint8Array {
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) out[x * h + y] = src[y * w + x];
  return out;
}

export interface RuledLineOptions {
  /** 0..1, how much of each ruled line to remove (default 0.85 — faded, not erased). */
  strength?: number;
  /** Also fade vertical lines (margins, grid paper). Default true. */
  vertical?: boolean;
}

/**
 * Handwritten notes: fade ruled lines. Lines = long thin horizontal (and vertical) ink runs that
 * are lighter than handwriting; pixels where darker ink crosses a line are kept.
 */
export function fadeRuledLines(img: RgbaImage, opts: RuledLineOptions = {}): RgbaImage {
  assertImage(img, "fadeRuledLines");
  const strength = clamp(opts.strength ?? 0.85, 0, 1);
  const w = img.width;
  const h = img.height;
  const n = w * h;
  const bg = estimatePaperBackground(img);
  const s = img.data;
  const dark = new Uint8Array(n); // darkness relative to local paper, 0..255
  forEachBackgroundRow(bg, (y, R, G, B) => {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const p = i * 4;
      const l = 0.299 * s[p] + 0.587 * s[p + 1] + 0.114 * s[p + 2];
      const lb = 0.299 * R[x] + 0.587 * G[x] + 0.114 * B[x];
      dark[i] = clamp(255 * (1 - l / Math.max(1, lb)), 0, 255);
    }
  });
  const ink = new Uint8Array(n);
  for (let i = 0; i < n; i++) ink[i] = dark[i] > 22 ? 1 : 0;

  // Horizontal: tolerate ±1 px tilt and 2 px gaps, then keep only long runs.
  const minH = Math.max(40, Math.round(0.12 * w));
  const hBand = maxFilter(ink, w, h, 2, 1);
  const hLines = longRuns(hBand, w, h, minH);
  const line = new Uint8Array(n);
  for (let i = 0; i < n; i++) line[i] = hLines[i] & ink[i];
  if (opts.vertical ?? true) {
    const t = transpose(ink, w, h);
    const minV = Math.max(40, Math.round(0.12 * h));
    const vBand = maxFilter(t, h, w, 2, 1);
    const vLines = transpose(longRuns(vBand, h, w, minV), h, w);
    for (let i = 0; i < n; i++) line[i] |= vLines[i] & ink[i];
  }
  let count = 0;
  for (let i = 0; i < n; i++) count += line[i];
  if (count === 0) return { width: w, height: h, data: new Uint8ClampedArray(s) };
  // Typical line darkness; much darker ink crossing a line is handwriting → keep.
  const hist = histogram256(dark, line);
  const typical = histPercentile(hist, 0.5);
  const keepAbove = Math.min(250, typical * 1.6 + 20);
  // include the anti-aliased fringe (1 px) around line pixels
  const fringe = maxFilter(line, w, h, 0, 1);
  const out = new Uint8ClampedArray(s);
  const keep = 1 - strength;
  forEachBackgroundRow(bg, (y, R, G, B) => {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (!fringe[i] || dark[i] > keepAbove) continue;
      if (!line[i] && dark[i] < 4) continue;
      const p = i * 4;
      out[p] = R[x] + (s[p] - R[x]) * keep;
      out[p + 1] = G[x] + (s[p + 1] - G[x]) * keep;
      out[p + 2] = B[x] + (s[p + 2] - B[x]) * keep;
    }
  });
  return { width: w, height: h, data: out };
}
