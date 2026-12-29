/**
 * Photo HD (照片高清): an old, small, noisy or much forwarded photo made as good as its own pixels
 * allow. Grain and JPEG blocks are cleaned away (internal/dct.ts), soft edges are made steeper
 * without halos, and small pictures are doubled in size with clean edges (internal/upscale.ts).
 *
 * Everything is measured first and only what is there is treated: a clean, sharp photo comes back
 * nearly as it was. Nothing is made up: faces, letters and textures that the picture doesn't hold
 * don't appear.
 */
import { boxBlur } from "./internal/channel.ts";
import { type Grain, grainOf, jpegGrid, jpegQuality, jpegSteps, shrink } from "./internal/dct.ts";
import { native } from "./internal/native.ts";
import { luma8, smooth8 } from "./internal/paper.ts";
import { packedPixels } from "./internal/resample.ts";
import { twice } from "./internal/upscale.ts";
import { assertImage, clamp, imax, imin, smoothstep } from "./internal/util.ts";
import { unsharpLuma } from "./sharpen.ts";
import type { RgbaImage } from "./types.ts";

export interface PhotoHdOptions {
  /** 2 doubles width and height, 1 keeps them. Default: 2 for pictures up to 2.5 megapixels. */
  scale?: 1 | 2;
  /** Strength of cleaning, 0 (off) … 2. Default 1: as much as was measured. */
  denoise?: number;
  /** Strength of sharpening, 0 (off) … 2. Default 1. */
  sharpen?: number;
}

export type PhotoHdStep = "deblock" | "denoise" | "upscale" | "sharpen";

export interface PhotoHdResult {
  image: RgbaImage;
  /** What was done, in order. */
  steps: PhotoHdStep[];
  /** Grain: standard deviation of the brightness in even parts (0…255). From about 2 one sees it. */
  noise: number;
  /** Quality the picture was once saved with as a JPEG; null if there is no trace of it. */
  jpegQuality: number | null;
  /** Softness: standard deviation (px) of the blur of its edges; about 0.5 is sharp, 0: no edges. */
  blur: number;
}

/** Grain below the first is left alone (it is hardly seen, and fur or sand looks the same to the measure); from the second on all of it goes. */
const NOISE = [2.5, 6] as const;
/** JPEGs saved better than this show no blocks. */
const GOOD_JPEG = 88;
/** How many standard deviations of the noise, and how much of a JPEG step, are taken for damage. */
const PER_NOISE = 2.3;
const PER_STEP = 0.42;

/** Colour table of the JPEG standard. */
const COLOUR_TABLE = [17, 18, 24, 47, 99, 99, 99, 99, 18, 21, 26, 66, 99, 99, 99, 99, 24, 26, 56, 99, 99, 99, 99, 99, 47, 66, 99, 99, 99, 99, 99, 99];

export function photoHd(img: RgbaImage, opts: PhotoHdOptions = {}): PhotoHdResult {
  assertImage(img, "photoHd");
  const done = native()?.photoHd(img, opts);
  if (done) return done;
  const w = img.width;
  const h = img.height;
  const scale = opts.scale ?? (w * h <= 2.5e6 ? 2 : 1);
  const clean = clamp(opts.denoise ?? 1, 0, 2);
  const crisp = clamp(opts.sharpen ?? 1, 0, 2);
  const Y = luma8(img.data, w * h);
  const grain = grainOf(Y, w, h);
  const grid = jpegGrid(Y, w, h);
  const quality = jpegQuality(Y, w, h, grid.strength ? grid : { x: 0, y: 0 });
  const steps: PhotoHdStep[] = [];
  const deblock = clean > 0 && quality !== null && quality < GOOD_JPEG;
  const part = clean * smoothstep(NOISE[0], NOISE[1], grain.level);
  const denoise = part > 0.05;
  if (deblock) steps.push("deblock");
  if (denoise) steps.push("denoise");
  const rounding = deblock ? jpegSteps(quality) : null;
  const worn = rounding ? rounding[9] : 0; // (ripples that remain near print are not sharpened)
  let L = Y;
  let colour: Colour | null = null;
  if (deblock || denoise) {
    L = shrink(Y, w, h, limits(denoise ? grain : null, part, rounding, clean), denoise ? grain.gain : null);
    const worst = quality !== null && deblock ? jpegSteps(quality, COLOUR_TABLE) : null;
    // (the grain of the colours is coarser than that of the brightness)
    colour = cleanColour(img, Y, L, (C, cw, ch) => limits(denoise ? grainOf(C, cw, ch) : null, 1.3 * (denoise ? part : 0), worst, 1.3 * clean));
  } else if (scale === 2) {
    colour = colourOf(img, Y);
  }
  // (what cleaning leaves of the grain is not worth sharpening either)
  const left = grain.level * (1 - 0.75 * Math.min(1, part));
  const blur = edgeBlur(L, w, h, left);
  let W = w;
  let H = h;
  if (scale === 2) {
    L = twice(L, w, h, left);
    W *= 2;
    H *= 2;
    steps.push("upscale");
  }
  const need = crisp * (scale === 2 ? 1 : smoothstep(0.7, 1, blur));
  if (need > 0.05) {
    // (halos are clamped, so the amount may be large; measured best at a radius a little above the blur)
    const s = 1.2 * scale * Math.max(0.6, blur);
    const amount = need * clamp(0.7 + 1.5 * (blur - 0.5), 0.7, 2.2);
    L = unsharpLuma(L, W, H, { amount, radius: clamp(s, 0.9, 8), threshold: Math.max(1.5, 1.5 * left, 0.25 * worn), overshoot: 2, window: Math.round(clamp(s, 1, 4)) });
    steps.push("sharpen");
  }
  return { image: compose(img, Y, L, W, H, colour), steps, noise: grain.level, jpegQuality: quality, blur };
}

/** Smallest coefficient worth keeping, from the noise and from what JPEG rounding does. */
function limits(grain: Grain | null, ofNoise: number, rounding: ArrayLike<number> | null, ofSteps: number): Float64Array {
  return Float64Array.from({ length: 64 }, (_, k) => Math.hypot(grain ? ofNoise * PER_NOISE * grain.sigma[k] : 0, rounding ? ofSteps * PER_STEP * rounding[k] : 0));
}

/**
 * Blur of the edges as the standard deviation of a Gaussian, in pixels: blurring once more (by a
 * known amount) flattens a sharp edge a lot and a soft one hardly.
 */
export function edgeBlur(Y: Uint8Array, w: number, h: number, noise: number): number {
  const B = smooth8(Y, w, h, 1);
  const least = Math.max(14, 7 * noise);
  const step = imax(1, Math.floor(Math.sqrt((w * h) / 6e5)));
  const hist = new Uint32Array(64);
  let n = 0;
  for (let y = 2; y < h - 2; y += step) {
    for (let x = 2, i = y * w + 2; x < w - 2; x++, i++) {
      // across the steeper direction, at the steepest place of an edge that rises all the way
      const gx = Y[i + 1] - Y[i - 1];
      const gy = Y[i + w] - Y[i - w];
      const d = Math.abs(gx) > Math.abs(gy) ? 1 : w;
      const g = d === 1 ? gx : gy;
      if (g < least && g > -least) continue;
      const up = g > 0 ? 1 : -1;
      const a = up * Y[i - 2 * d];
      const b = up * Y[i - d];
      const c = up * Y[i + d];
      const e = up * Y[i + 2 * d];
      if (b < a || e < c || up * Y[i] - a > up * g || e - up * Y[i] > up * g) continue;
      const soft = Math.max(1, up * (B[i + d] - B[i - d]));
      const r = (g / soft) ** 2;
      // (the difference over two pixels blurs too, by about 0.45 px² for edges this sharp)
      const s = r > 1.02 ? 1.1 * Math.sqrt(Math.max(0, 1 / (r - 1) - 0.45)) : 7;
      hist[imin(63, (16 * s) | 0)]++;
      n++;
    }
  }
  if (n < 60) return 0;
  let acc = 0;
  for (let k = 0; k < 64; k++) {
    acc += hist[k];
    if (acc > 0.5 * n) return (k + 0.5) / 16;
  }
  return 4;
}

/** Colour differences, at the size of the picture or `half` of it, with the brightness there. */
export interface Colour {
  blue: Uint8Array;
  red: Uint8Array;
  guide: Uint8Array;
  w: number;
  h: number;
  half: boolean;
}

function colourOf(img: RgbaImage, Y: Uint8Array): Colour {
  const n = Y.length;
  const px = packedPixels(img.data);
  const blue = new Uint8Array(n);
  const red = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const p = px[i];
    blue[i] = (256 * (((p >>> 16) & 255) - Y[i])) / 454 + 128.5; // 454 / 256 = 1.773
    red[i] = (256 * ((p & 255) - Y[i])) / 359 + 128.5; // 359 / 256 = 1.402
  }
  return { blue, red, guide: Y, w: img.width, h: img.height, half: false };
}

/** Colour at half the size, without its grain and blocks: what is smaller than `limitsOf` says of a plane. `L`: the brightness without them. */
export function cleanColour(img: RgbaImage, Y: Uint8Array, L: Uint8Array, limitsOf: (plane: Uint8Array, w: number, h: number, red: boolean) => Float64Array): Colour {
  const W = img.width;
  const H = img.height;
  const w = (W + 1) >> 1;
  const h = (H + 1) >> 1;
  const px = packedPixels(img.data);
  const blue = new Uint8Array(w * h);
  const red = new Uint8Array(w * h);
  const guide = new Uint8Array(w * h);
  for (let y = 0, i = 0; y < h; y++) {
    const a = 2 * y * W;
    const b = imin(H - 1, 2 * y + 1) * W;
    for (let x = 0; x < w; x++, i++) {
      const u = 2 * x;
      const v = imin(W - 1, u + 1);
      const p = px[a + u];
      const q = px[a + v];
      const r = px[b + u];
      const s = px[b + v];
      const l = 64 * (Y[a + u] + Y[a + v] + Y[b + u] + Y[b + v]);
      blue[i] = (64 * (((p >>> 16) & 255) + ((q >>> 16) & 255) + ((r >>> 16) & 255) + ((s >>> 16) & 255)) - l) / 454 + 128.5;
      red[i] = (64 * ((p & 255) + (q & 255) + (r & 255) + (s & 255)) - l) / 359 + 128.5;
      guide[i] = (L[a + u] + L[a + v] + L[b + u] + L[b + v] + 2) >> 2;
    }
  }
  return { blue: shrink(blue, w, h, limitsOf(blue, w, h, false)), red: shrink(red, w, h, limitsOf(red, w, h, true)), guide, w, h, half: true };
}

/** Colour as a line over brightness, `at` + `slope` · brightness, around each sample. */
interface Lines {
  at: Float32Array;
  slope: Float32Array;
}

/** Mean and variance of the brightness in 5×5 samples. */
interface Around {
  mean: Float32Array;
  vary: Float32Array;
}

const around = (v: ArrayLike<number>, w: number, h: number): Float32Array => boxBlur(v, w, h, 2);

/**
 * The colour is known at a lower resolution only (JPEG stores it at half, and blurred), where print
 * and paper are mixed: a red letter would come out brown with a pink fringe. But colour changes
 * together with brightness there, and that tells what it is on either side of an edge. Where such
 * a line explains the colours it is taken as it is; where it doesn't (or the samples are not `worn`),
 * it only adds to the sample.
 */
function linesOf(C: Uint8Array, G: Uint8Array, g: Around, w: number, h: number, worn: boolean): Lines {
  const n = w * h;
  const t = new Float32Array(n);
  const mean = around(C, w, h);
  for (let i = 0; i < n; i++) t[i] = C[i] * C[i];
  const square = around(t, w, h);
  for (let i = 0; i < n; i++) t[i] = C[i] * G[i];
  const cross = around(t, w, h);
  const at = new Float32Array(n);
  const slope = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const both = cross[i] - mean[i] * g.mean[i];
    const own = square[i] - mean[i] * mean[i];
    const a = clamp(both / (g.vary[i] + 40), -0.8, 0.8);
    const fits = !worn ? 0 : smoothstep(0.25, 0.65, (both * both) / ((g.vary[i] + 40) * (own + 1)));
    slope[i] = a;
    at[i] = C[i] - a * G[i] + fits * (mean[i] - C[i] - a * (g.mean[i] - G[i])) - 128;
  }
  return worn ? { at: boxBlur(at, w, h, 1), slope: boxBlur(slope, w, h, 1) } : { at, slope };
}

/** Brightness and colour put together. */
export function compose(img: RgbaImage, Y: Uint8Array, L: Uint8Array, W: number, H: number, c: Colour | null): RgbaImage {
  const out = new Uint8ClampedArray(4 * W * H);
  const src = img.data;
  if (!c) {
    for (let i = 0, p = 0; i < W * H; i++, p += 4) {
      const d = L[i] - Y[i];
      out[p] = src[p] + d;
      out[p + 1] = src[p + 1] + d;
      out[p + 2] = src[p + 2] + d;
      out[p + 3] = src[p + 3];
    }
    return { width: W, height: H, data: out };
  }
  const { guide, w, h } = c;
  const n = w * h;
  const vary = new Float32Array(n);
  for (let i = 0; i < n; i++) vary[i] = guide[i] * guide[i];
  const g: Around = { mean: around(guide, w, h), vary: around(vary, w, h) };
  // (the line holds for the brightness seen around, not for any other)
  const dark = new Float32Array(n);
  const light = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    g.vary[i] = Math.max(0, g.vary[i] - g.mean[i] * g.mean[i]);
    const reach = 1.7 * Math.sqrt(g.vary[i]) + 5;
    dark[i] = g.mean[i] - reach;
    light[i] = g.mean[i] + reach;
  }
  const blue = linesOf(c.blue, guide, g, w, h, c.half);
  const red = linesOf(c.red, guide, g, w, h, c.half);
  const planes = [blue.at, blue.slope, red.at, red.slope, dark, light];
  const rows = planes.map(() => new Float32Array(w + 1));
  const [b0, b1, r0, r1, lo, hi] = rows;
  const s = W / img.width;
  const k = c.half ? 2 * s : s; // pixels per colour sample
  const at = new Int32Array(W);
  const part = new Float32Array(W);
  for (let x = 0; x < W; x++) {
    const u = clamp((x + 0.5) / k - 0.5, 0, w - 1);
    at[x] = u | 0;
    part[x] = u - at[x];
  }
  for (let y = 0, p = 0, i = 0; y < H; y++) {
    const v = clamp((y + 0.5) / k - 0.5, 0, h - 1);
    const top = (v | 0) * w;
    const low = imin(h - 1, (v | 0) + 1) * w;
    const f = v - (v | 0);
    for (let q = 0; q < planes.length; q++) {
      const from = planes[q];
      const to = rows[q];
      for (let x = 0; x < w; x++) to[x] = from[top + x] + (from[low + x] - from[top + x]) * f;
      to[w] = to[w - 1];
    }
    const alpha = 4 * (imin(img.height - 1, (y / s) | 0) * img.width) + 3;
    for (let x = 0; x < W; x++, i++, p += 4) {
      const l = L[i];
      const a = at[x];
      const t = part[x];
      const least = lo[a] + (lo[a + 1] - lo[a]) * t;
      const most = hi[a] + (hi[a + 1] - hi[a]) * t;
      const m = l < least ? least : l > most ? most : l;
      const cb = b0[a] + (b0[a + 1] - b0[a]) * t + m * (b1[a] + (b1[a + 1] - b1[a]) * t);
      const cr = r0[a] + (r0[a + 1] - r0[a]) * t + m * (r1[a] + (r1[a + 1] - r1[a]) * t);
      out[p] = l + 1.402 * cr;
      out[p + 1] = l - 0.3432 * cb - 0.7197 * cr; // (luma8 weighs 77 : 150 : 29)
      out[p + 2] = l + 1.7734 * cb;
      out[p + 3] = src[alpha + 4 * ((x / s) | 0)];
    }
  }
  return { width: W, height: H, data: out };
}
