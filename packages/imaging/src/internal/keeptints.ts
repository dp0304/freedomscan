/**
 * Pale printed tints (the pink heads of a table, an orange frame, a highlighter's line) on a photographed screen.
 *
 * What takes a screen's pattern off a page works on a small window at a time and sees no difference between a broad band
 * of the pattern and a pale tint: it spreads and weakens both, and the paper is evened out over them. So the tints are
 * looked for on the page as it was.
 *
 * In 4 × 4 px blocks of the measuring copy: a tint is an area whose colour, averaged over the pattern, differs from the
 * paper around it by more than the paper does from itself. Its edge lies where the colour is half of that.
 */
import type { RgbaImage } from "../types.ts";
import { labelComponents } from "./components.ts";
import { dilate8, gaussFromBoxes } from "./paper.ts";
import { clamp } from "./util.ts";

const BLOCK = 4;
/** Only pixels at least this bright against the brightest around tell of a tint: print is darker. */
const LIGHT = 0.7;
/** The paper around, in blocks. */
const AROUND = 24;
/** A tint differs from the paper by at least this many levels of colour. */
const LEAST = 6;
/** Stripes and dots of a pattern lie at most twice as many blocks apart. */
const GAP = 3;
/** No side of an area shorter than this many blocks. */
const SPOT = 9;

export interface Tints {
  /** Blocks across and down. */
  w: number;
  h: number;
  /** How much of each block is tinted, 0 … 1. */
  share: Float32Array;
}

interface Sums {
  count: Float32Array;
  red: Float32Array;
  blue: Float32Array;
}

const smooth = (t: number): number => {
  const c = clamp(t, 0, 1);
  return c * c * (3 - 2 * c);
};

const luma = (d: Uint8ClampedArray, p: number): number => 77 * d[p] + 150 * d[p + 1] + 29 * d[p + 2];

/** The brightest pixels around each block. */
function lightOf({ width, height, data }: RgbaImage, w: number, h: number): Uint8Array {
  const top = new Uint8Array(w * h);
  for (let y = 0; y < height; y++) {
    const o = Math.floor(y / BLOCK) * w;
    for (let x = 0, p = 4 * y * width; x < width; x++, p += 4) {
      const l = luma(data, p) >> 8;
      const i = o + Math.floor(x / BLOCK);
      if (l > top[i]) top[i] = l;
    }
  }
  return dilate8(dilate8(top, w, h, 8), w, h, 8, true);
}

/** Sums of red − luma and blue − luma of `img` in the blocks, for paper at full white; only where `page` is light. */
function sumsOf(page: RgbaImage, light: Uint8Array, img: RgbaImage, w: number): Sums {
  const { width, height, data: d } = page;
  const e = img.data;
  const n = light.length;
  const [count, red, blue] = [new Float32Array(n), new Float32Array(n), new Float32Array(n)];
  for (let y = 0; y < height; y++) {
    const o = Math.floor(y / BLOCK) * w;
    for (let x = 0, p = 4 * y * width; x < width; x++, p += 4) {
      const i = o + Math.floor(x / BLOCK);
      if (light[i] <= 40 || luma(d, p) <= LIGHT * 256 * light[i]) continue;
      const l = luma(e, p) / 256;
      count[i]++;
      red[i] += e[p] - l;
      blue[i] += e[p + 2] - l;
    }
  }
  for (let i = 0; i < n; i++) {
    const k = count[i] < 3 ? 0 : 255 / light[i]; // (print, or its edges)
    if (!k) count[i] = 0;
    red[i] *= k;
    blue[i] *= k;
  }
  return { count, red, blue };
}

/** Averages of the colour over σ = `sigma` blocks: sums of weights, red and blue. */
function mean({ count, red, blue }: Sums, share: Float32Array | null, sigma: number, w: number, h: number): Float32Array[] {
  const [c, r, b] = [count, red, blue].map((v) => gaussFromBoxes(share ? v.map((q, i) => q * share[i]) : v, w, h, sigma));
  for (let i = 0; i < c.length; i++) {
    const k = c[i] > 1e-2 ? 1 / c[i] : 0;
    r[i] *= k;
    b[i] *= k;
  }
  return [c, r, b];
}

/** The tints of a page (its measuring copy) that lies under a pattern of the given period (px); null without any. */
export function printedTints(page: RgbaImage, period: number): Tints | null {
  const w = Math.ceil(page.width / BLOCK);
  const h = Math.ceil(page.height / BLOCK);
  if (w < 40 || h < 40) return null;
  const n = w * h;
  const sums = sumsOf(page, lightOf(page, w, h), page, w);
  // broad enough for the pattern to cancel out, and as fine as it may be
  const wide = clamp(period / 8, 2, 5);
  const [bw, br, bb] = mean(sums, null, wide, w, h);
  const [fw, fr, fb] = mean(sums, null, Math.max(0.8, wide / 3), w, h);
  const paper = new Float32Array(n).fill(1);
  const far = new Float32Array(n);
  let [pr, pb]: Float32Array[] = [];
  let limit = LEAST;
  for (let round = 0; round < 3; round++) {
    [, pr, pb] = mean(sums, paper, AROUND, w, h);
    const typical: number[] = [];
    for (let i = 0; i < n; i++) {
      far[i] = bw[i] > 0.5 ? Math.hypot(br[i] - pr[i], bb[i] - pb[i]) : 0;
      if (sums.count[i] >= 8 && paper[i] > 0.5 && i % 7 === 0) typical.push(far[i]);
    }
    if (typical.length < 50) return null;
    typical.sort((a, b) => a - b);
    limit = Math.max(LEAST, 3 * typical[typical.length >> 1]);
    for (let i = 0; i < n; i++) paper[i] = 1 - smooth((far[i] - 0.6 * limit) / (0.4 * limit));
  }
  const strongest = dilate8(Uint8Array.from(far, (v) => Math.min(255, v)), w, h, Math.ceil(wide));
  const other = opposite(fr.map((v, i) => (fw[i] < 1e-2 ? 0 : v - pr[i])), fb.map((v, i) => (fw[i] < 1e-2 ? 0 : v - pb[i])), br.map((v, i) => v - pr[i]), bb.map((v, i) => v - pb[i]), w, h);
  const share = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const m = strongest[i];
    if (m < limit || !far[i] || fw[i] < 1e-2) continue;
    const along = ((fr[i] - pr[i]) * (br[i] - pr[i]) + (fb[i] - pb[i]) * (bb[i] - pb[i])) / far[i];
    share[i] = smooth((m - limit) / (0.3 * limit)) * smooth((along / m - 0.35) / 0.3) * smooth((0.2 - other[i]) / 0.12);
  }
  return onlyAreas(share, sums.count, w, h) ? { w, h, share } : null;
}

/** Drops what is no printed area (in place): stripes and dots close to each other, and single spots. Whether anything is left. */
function onlyAreas(share: Float32Array, count: Float32Array, w: number, h: number): boolean {
  const mask = Uint8Array.from(share, (v) => (v > 0.4 ? 255 : 0));
  const closed = dilate8(dilate8(mask, w, h, GAP), w, h, GAP, true);
  const [is, whole] = [new Float32Array(share.length), new Float32Array(share.length)];
  for (let i = 0; i < share.length; i++) {
    if (!count[i]) continue; // (print tells nothing)
    if (mask[i]) is[i] = 1;
    if (closed[i]) whole[i] = 1;
  }
  const [a, b] = [gaussFromBoxes(is, w, h, GAP), gaussFromBoxes(whole, w, h, GAP)];
  for (let i = 0; i < share.length; i++) {
    share[i] *= b[i] > 1e-3 ? smooth((a[i] / b[i] - 0.65) / 0.15) : 0;
    mask[i] = share[i] > 0.4 ? 1 : 0;
  }
  const { labels, count: found, minX, maxX, minY, maxY } = labelComponents(dilate8(mask, w, h, 1), w, h);
  let some = false;
  for (let i = 0; i < share.length; i++) {
    const l = labels[i];
    if (l > 0 && l <= found && Math.max(maxX[l] - minX[l], maxY[l] - minY[l]) >= SPOT) some = true;
    else share[i] = 0;
  }
  return some;
}

/**
 * How much of the colour around a block is the opposite of its own (`red`, `blue`: differences from the paper; `r`, `b`:
 * averaged, for the direction), against what is like it: next to 0 around a tint on paper, 1 among a pattern's bands.
 */
function opposite(red: Float32Array, blue: Float32Array, r: Float32Array, b: Float32Array, w: number, h: number): Float32Array {
  const AXES = 4;
  const out = new Float32Array(red.length);
  for (let k = 0; k < AXES; k++) {
    const [cos, sin] = [Math.cos((Math.PI * k) / AXES), Math.sin((Math.PI * k) / AXES)];
    const [plus, minus] = [new Float32Array(red.length), new Float32Array(red.length)];
    for (let i = 0; i < red.length; i++) {
      const v = cos * red[i] + sin * blue[i];
      if (v > 0) plus[i] = v * v;
      else minus[i] = v * v;
    }
    const [p, m] = [gaussFromBoxes(plus, w, h, 6), gaussFromBoxes(minus, w, h, 6)];
    for (let i = 0; i < red.length; i++) {
      const [along, across] = [cos * r[i] + sin * b[i], cos * b[i] - sin * r[i]];
      if (Math.abs(across) > Math.abs(along) * Math.tan(Math.PI / (2 * AXES)) + 1e-6) continue;
      out[i] = along > 0 ? m[i] / Math.max(1e-3, p[i]) : p[i] / Math.max(1e-3, m[i]);
    }
  }
  return out;
}

/**
 * What the tints lost on the way from `before` to `after` (measuring copies) against the paper around them: planes to add
 * to red − luma and blue − luma where a pixel is as bright as paper, by the tints' share.
 */
export function lostColour({ w, h, share }: Tints, before: RgbaImage, after: RgbaImage): Float32Array[] {
  const light = lightOf(before, w, h);
  const paper = share.map((v) => 1 - v);
  const [was, is] = [before, after].map((img) => {
    const sums = sumsOf(before, light, img, w);
    const [, pr, pb] = mean(sums, paper, AROUND, w, h);
    const [, r, b] = mean(sums, share, 2, w, h);
    return [r.map((v, i) => (v ? v - pr[i] : 0)), b.map((v, i) => (v ? v - pb[i] : 0))];
  });
  return was.map((plane, c) => plane.map((v, i) => share[i] * (v - is[c][i])));
}
