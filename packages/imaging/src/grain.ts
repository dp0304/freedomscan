/**
 * Grain on a page (雜訊): what a camera adds where there is little light. On the photo one hardly sees it,
 * ±4 levels on paper of 70. But a look makes this paper white and takes the grain along: ±15 then, and
 * the page is full of specks. Worse, the light on the paper is told from its bright places, and in grain
 * they lie above it: the dark corner keeps a grey veil.
 *
 * So it is measured on blank paper, for each brightness and each part of the page by itself, and taken off
 * (internal/dct.ts) only where it would show once the paper is white. A well lit page, or the well lit part
 * of one, stays as it is to the pixel; print is made of few large coefficients and keeps its edges.
 *
 * It is for the eye: whoever reads the text (OCR) reads it from the photo as it is.
 */
import { crop } from "./basics.ts";
import { blockAt, shrink } from "./internal/dct.ts";
import { native } from "./internal/native.ts";
import { fingerprint, luma8, type PaperModel, paperOf, Upsampler } from "./internal/paper.ts";
import { assertImage, imax, imin, median, smoothstep } from "./internal/util.ts";
import { moireAnalysis, SCREEN_TEXTURE } from "./moire.ts";
import { cleanColour, compose } from "./photohd.ts";
import type { RgbaImage } from "./types.ts";

export interface PaperGrain {
  /** Standard deviation of the grain as it will be on white paper (0 … 255), where it is strong: a tenth of the paper has more. From about 4 on it shows. */
  level: number;
  /** Share of the paper where it shows. */
  share: number;
}

interface Measured extends PaperGrain {
  /** Per pixel, by the light on the paper (0 … 255). */
  byLight: Float32Array;
  /** How much of it is to go, by the light on the paper (0 … 1). */
  strength: Float32Array;
  /** How much stronger than that it is in each part of the page: a grid of w × h. */
  parts: { w: number; h: number; factor: Float32Array };
  /** Standard deviation of the coefficients where that of the pixels is 1: brightness, and both colours at half the size. */
  sigma: Float64Array;
  blue: Float64Array;
  red: Float64Array;
}

/** Grain (levels on white paper) that is left alone, because the looks make it white with the paper, and from which on all of it goes. */
const SHOWS = [3, 5] as const;
/** What is smaller than so many standard deviations of the grain is taken for grain; where there is print, only this share of it: thin strokes hardly differ from grain. */
const PER_GRAIN = 2.5;
const PER_COLOUR = 3;
const AT_PRINT = 0.6;
/** Blocks looked at, at most; and how many of one brightness (of 16) it takes to tell. */
const BLOCKS = 3000;
const ENOUGH = 24;
/** Paper is blank where it is no darker than this share of its light. */
const BLANK = 0.75;
/**
 * The corners of a photo get less light through the lens. The camera brightens them, and their grain with them: at the same
 * brightness it is up to twice as strong there. So many parts along the longer side of the page, blocks it takes to tell of
 * a part, least and greatest factor.
 */
const PARTS = 8;
const TELL = 6;
const FACTOR = [0.85, 2] as const;
/** Pages are worked on in tiles of at most so many pixels, with a margin that is thrown away. */
const TILE = 384;
const MARGIN = 16;

const lumaOf = (r: number, g: number, b: number): number => 0.299 * r + 0.587 * g + 0.114 * b;

/** Grain of that deviation on paper of brightness `v`, once this paper is white. */
const onWhite = (deviation: number, v: number): number => (255 * deviation) / Math.max(16, v);

/** How much of it is to go (0 … 1). */
const shown = (deviation: number, v: number): number => smoothstep(SHOWS[0], SHOWS[1], onWhite(deviation, v));

/** Coefficients of frequency (row + column) 1 … 3: coarse; 4 … 8: fine (33 of them). The rest a photo has mostly lost. */
const FINE = Uint8Array.from({ length: 64 }, (_, k) => ((k >> 3) + (k & 7) < 4 ? 0 : (k >> 3) + (k & 7) < 9 ? 1 : 2));

function measure(img: RgbaImage, model: PaperModel): Measured | null {
  const { width: w, height: h, data } = img;
  const { gw, gh, paper, tints, small } = model;
  if (Math.min(w, h) < 64) return null;
  const light = new Uint8Array(gw * gh);
  const blank = new Uint8Array(gw * gh);
  for (let i = 0, p = 0; i < light.length; i++, p += 4) {
    light[i] = lumaOf(model.r[i], model.g[i], model.b[i]) + 0.5;
    if (paper[i] && !tints?.[i] && lumaOf(small.data[p], small.data[p + 1], small.data[p + 2]) >= BLANK * light[i]) blank[i] = 1;
  }
  const kx = gw / w;
  const ky = gh / h;
  /** Whether nothing is printed on the square of `side` pixels at (x, y). */
  const isBlank = (x: number, y: number, side: number): boolean => {
    const [x1, y1] = [imin(gw - 1, ((x + side - 1) * kx) | 0), imin(gh - 1, ((y + side - 1) * ky) | 0)];
    for (let j = (y * ky) | 0; j <= y1; j++) for (let i = (x * kx) | 0; i <= x1; i++) if (!blank[j * gw + i]) return false;
    return true;
  };
  // (off the grid of JPEG blocks at 0, 8, 16 …, on which rounded coefficients look free of grain)
  const step = 8 * imax(1, Math.ceil(Math.sqrt((w * h) / 64 / BLOCKS)));
  const at: number[] = [];
  const on: number[] = [];
  const low: number[] = [];
  const high: number[] = [];
  const Y = new Uint8Array(64);
  const b = new Float64Array(64);
  const read = (x: number, y: number): void => {
    for (let r = 0, k = 0; r < 8; r++) {
      for (let c = 0, p = 4 * ((y + r) * w + x); c < 8; c++, k++, p += 4) Y[k] = (77 * data[p] + 150 * data[p + 1] + 29 * data[p + 2] + 128) >> 8;
    }
    blockAt(Y, 8, 0, 0, b);
  };
  for (let y = 3; y + 8 <= h; y += step) {
    for (let x = 5; x + 8 <= w; x += step) {
      if (!isBlank(x, y, 8)) continue;
      read(x, y);
      let lo = 0;
      let hi = 0;
      for (let k = 1; k < 64; k++) {
        if (FINE[k] === 0) lo += b[k] * b[k];
        else if (FINE[k] === 1) hi += b[k] * b[k];
      }
      at.push(y * w + x);
      on.push(light[imin(gh - 1, ((y + 4) * ky) | 0) * gw + imin(gw - 1, ((x + 4) * kx) | 0)]);
      low.push(lo);
      high.push(hi);
    }
  }
  /** The calmer half of some blocks: no print that was missed. Judged by the coarse coefficients for the fine ones, and the other way round, so that grain isn't taken for smaller than it is. */
  const calm = (blocks: number[], by: number[]): number[] => blocks.sort((p, q) => by[p] - by[q]).slice(0, imax(ENOUGH, blocks.length >> 1));
  const classes: number[][] = Array.from({ length: 16 }, () => []);
  for (let q = 0; q < at.length; q++) classes[on[q] >> 4].push(q);
  const known: { v: number; g: number }[] = [];
  for (const blocks of classes) {
    if (blocks.length < ENOUGH) continue;
    known.push({ v: median(blocks.map((q) => on[q])), g: median(calm(blocks, low).map((q) => Math.sqrt(high[q] / 33))) });
  }
  if (!known.length) return null;
  const byLight = new Float32Array(256);
  const strength = new Float32Array(256);
  for (let v = 0, k = 0; v < 256; v++) {
    while (k < known.length - 2 && v > known[k + 1].v) k++;
    const [p, q] = [known[k], known[imin(known.length - 1, k + 1)]];
    const t = q === p ? 0 : imin(256, imax(0, Math.round((256 * (v - p.v)) / (q.v - p.v)))) / 256;
    byLight[v] = p.g + (q.g - p.g) * t;
    strength[v] = shown(byLight[v], v);
  }
  if (!on.some((v) => strength[v] > 0.1)) return null;
  const parts = partsOf(w, h, at, (q) => (strength[on[q]] > 0.1 ? Math.sqrt(high[q] / 33) / byLight[on[q]] : 0));
  const levels = Float32Array.from(on, (v) => onWhite(byLight[v], v)).sort();
  let [shows, all] = [0, 0];
  for (let i = 0; i < light.length; i++) if (paper[i]) (all++, (shows += strength[light[i]] > 0.5 ? 1 : 0));

  // How it is spread over the frequencies, from the blocks it shows in: fine where they are calm in the coarse ones, and the other way round.
  const noisy = at.map((_, q) => q).filter((q) => strength[on[q]] > 0.1);
  const few = (blocks: number[]): number[] => blocks.filter((_, k) => k % Math.ceil(blocks.length / 400) === 0);
  const forFine = few(calm(noisy.slice(), low));
  const forCoarse = few(calm(noisy.slice(), high));
  const spread = (blocks: number[], load: (q: number) => void): Float32Array[] => {
    const seen = Array.from({ length: 64 }, () => new Float32Array(blocks.length));
    blocks.forEach((q, n) => {
      load(q);
      for (let k = 1; k < 64; k++) seen[k][n] = Math.abs(b[k]) / Math.max(0.05, byLight[on[q]]);
    });
    return seen;
  };
  const sigmaOf = (load: (q: number) => void): Float64Array => {
    const [fine, coarse] = [spread(forFine, load), spread(forCoarse, load)];
    const sigma = Float64Array.from({ length: 64 }, (_, k) => (k ? median((FINE[k] ? fine : coarse)[k]) / 0.6745 : 0));
    // the light can still change across a block: its slope is no grain
    for (const [k, by] of [[1, 9], [8, 9], [2, 10], [16, 17], [9, 18]] as const) sigma[k] = Math.min(sigma[k], 1.6 * Math.max(sigma[by], sigma[18]));
    return sigma;
  };
  /** Colour difference (red or blue against the brightness) at half the size, as `cleanColour` makes it. */
  const colour = (channel: 0 | 2, scale: number) => (q: number): void => {
    const x0 = imax(0, imin(w - 16, (at[q] % w) - 4));
    const y0 = imax(0, imin(h - 16, ((at[q] / w) | 0) - 4));
    for (let r = 0, k = 0; r < 8; r++) {
      for (let c = 0; c < 8; c++, k++) {
        let s = 0;
        for (let d = 0; d < 4; d++) {
          const p = 4 * ((y0 + 2 * r + (d >> 1)) * w + x0 + 2 * c + (d & 1));
          s += data[p + channel] - ((77 * data[p] + 150 * data[p + 1] + 29 * data[p + 2] + 128) >> 8);
        }
        b[k] = s / 4 / scale;
      }
    }
    blockAt(b.slice(), 8, 0, 0, b);
  };
  return {
    level: levels[Math.floor(0.9 * (levels.length - 1))],
    share: shows / Math.max(1, all),
    byLight,
    strength,
    parts,
    sigma: sigmaOf((q) => read(at[q] % w, (at[q] / w) | 0)),
    red: sigmaOf(colour(0, 1.402)),
    blue: sigmaOf(colour(2, 1.773)),
  };
}

/** By how much the grain of a part of the page is stronger than usual at its brightness. `at`: where the blocks are, `ratio`: what one tells (0: nothing). */
function partsOf(W: number, H: number, at: readonly number[], ratio: (q: number) => number): Measured["parts"] {
  const side = Math.max(W, H) / PARTS;
  const [w, h] = [Math.max(1, Math.round(W / side)), Math.max(1, Math.round(H / side))];
  const told: number[][] = Array.from({ length: w * h }, () => []);
  for (let q = 0; q < at.length; q++) {
    const r = ratio(q);
    if (r) told[Math.floor((((at[q] / W) | 0) * h) / H) * w + Math.floor(((at[q] % W) * w) / W)].push(r);
  }
  // (a little below the middle: some blocks have print that was missed)
  const own = told.map((v) => (v.length < TELL ? 0 : Math.min(FACTOR[1], Math.max(FACTOR[0], v.sort((a, b) => a - b)[Math.floor(0.4 * v.length)]))));
  const factor = new Float32Array(w * h);
  for (let y = 0, i = 0; y < h; y++) {
    for (let x = 0; x < w; x++, i++) {
      let [sum, all] = [0.5, 0.5]; // (where nothing tells it is as usual)
      for (let v = Math.max(0, y - 1); v <= Math.min(h - 1, y + 1); v++) {
        for (let u = Math.max(0, x - 1); u <= Math.min(w - 1, x + 1); u++) {
          const f = own[v * w + u];
          const k = (u === x ? 2 : 1) * (v === y ? 2 : 1);
          if (f) (sum += k * f), (all += k);
        }
      }
      factor[i] = sum / all;
    }
  }
  return { w, h, factor };
}

/** The factor at a place (x and y as shares of the page), between the middles of the parts. */
function factorAt({ w, h, factor }: Measured["parts"], x: number, y: number): number {
  const u = Math.min(w - 1, Math.max(0, x * w - 0.5));
  const v = Math.min(h - 1, Math.max(0, y * h - 0.5));
  const [i, j] = [Math.min(Math.max(0, w - 2), Math.floor(u)), Math.min(Math.max(0, h - 2), Math.floor(v))];
  const [s, t] = [u - i, v - j];
  const [right, down] = [w > 1 ? 1 : 0, h > 1 ? w : 0];
  const o = j * w + i;
  return (factor[o] * (1 - s) + factor[o + right] * s) * (1 - t) + (factor[o + down] * (1 - s) + factor[o + down + right] * s) * t;
}

/** The grain found on a page, and the page without it once somebody has asked for that. */
interface Known {
  sum: number;
  grain: PaperGrain | null;
  /** Everything about it, once this file has measured it. */
  measured?: Measured | null;
  image: RgbaImage | null;
}

const NONE: Known = { sum: 0, grain: null, image: null };
const pages = new WeakMap<Uint8ClampedArray, Known>();

/** `screen`: whether it is a photographed screen, whose pattern looks like grain; left out, it is looked for where there is something to tell apart. */
function known(img: RgbaImage, model: PaperModel, screen?: boolean): Known {
  if (model.photo || screen) return NONE;
  const sum = fingerprint(img);
  const had = pages.get(img.data);
  if (had?.sum === sum) return had;
  const told = native()?.grain(img);
  const measured = told ? undefined : measure(img, model);
  let grain: PaperGrain | null = told ? told.found : measured ? { level: measured.level, share: measured.share } : null;
  if (grain && screen === undefined) {
    const a = moireAnalysis(img, 8);
    if (a.score >= 0.5 || a.texture >= SCREEN_TEXTURE) grain = null;
  }
  const page: Known = { sum, grain, measured, image: null };
  pages.set(img.data, page);
  return page;
}

/** @internal The grain on a page (see `analyzeGrain`), remembered with its image; `model`: what is paper on it. */
export function paperGrain(img: RgbaImage, model: PaperModel = paperOf(img), screen?: boolean): PaperGrain | null {
  const { grain } = known(img, model, screen);
  return grain && { ...grain };
}

/** @internal The grain is off this page: nobody looks for any on it again. */
export function noteCalm(page: RgbaImage): void {
  pages.set(page.data, { sum: fingerprint(page), grain: null, image: null });
}

/** @internal The page without its grain, `img` itself when there is none that would show; remembered, so that all looks of a page share it. */
export function calmPage(img: RgbaImage, model: PaperModel = paperOf(img), screen?: boolean): RgbaImage {
  const page = known(img, model, screen);
  if (!page.grain) return img;
  if (!page.image) {
    const measured = (): Measured | null => (page.measured === undefined ? (page.measured = measure(img, model)) : page.measured);
    page.image = native()?.calm(img) ?? without(img, model, measured() as Measured);
    noteCalm(page.image);
  }
  return page.image;
}

/**
 * Grain on the paper of a page; null when there is none to speak of, no blank paper to tell by, or when it is a
 * photograph or a photographed screen.
 */
export function analyzeGrain(img: RgbaImage): PaperGrain | null {
  assertImage(img, "analyzeGrain");
  return paperGrain(img);
}

/** Takes the grain off a page where it would show on white paper (see the module comment). The rest is a copy. */
export function reduceGrain(img: RgbaImage): RgbaImage {
  assertImage(img, "reduceGrain");
  const calm = calmPage(img);
  return calm === img ? { width: img.width, height: img.height, data: new Uint8ClampedArray(img.data) } : calm;
}

function without(img: RgbaImage, model: PaperModel, grain: Measured): RgbaImage {
  const { width: W, height: H } = img;
  const { gw, gh } = model;
  const out = new Uint8ClampedArray(img.data);
  const share = new Uint8Array(gw * gh);
  for (let y = 0, i = 0; y < gh; y++) {
    for (let x = 0; x < gw; x++, i++) {
      const v = Math.min(255, Math.round(lumaOf(model.r[i], model.g[i], model.b[i])));
      share[i] = 255 * shown(grain.byLight[v] * factorAt(grain.parts, (x + 0.5) / gw, (y + 0.5) / gh), v) + 0.5;
    }
  }
  const rows = new Upsampler(share, gw, gh, W, H);
  const weight = new Uint8Array(W);
  const ofLight = grain.sigma.map((s) => PER_GRAIN * s);
  const typical = median(grain.byLight.filter((_, v) => grain.strength[v] > 0));
  const ofBlue = grain.blue.map((s) => PER_COLOUR * typical * s);
  const ofRed = grain.red.map((s) => PER_COLOUR * typical * s);
  const size = Math.max(96, Math.min(TILE, 8 * Math.ceil(Math.max(W, H) / PARTS / 8)));
  for (let y0 = 0; y0 < H; y0 += size) {
    const y1 = Math.min(H, y0 + size);
    const [j0, j1] = [Math.floor((y0 * gh) / H), Math.min(gh, Math.ceil((y1 * gh) / H) + 1)];
    for (let x0 = 0; x0 < W; x0 += size) {
      const x1 = Math.min(W, x0 + size);
      const [i0, i1] = [Math.floor((x0 * gw) / W), Math.min(gw, Math.ceil((x1 * gw) / W) + 1)];
      let any = false;
      for (let j = j0; j < j1 && !any; j++) for (let i = i0; i < i1; i++) if (share[j * gw + i]) any = true;
      if (!any) continue;
      const left = Math.max(0, x0 - MARGIN);
      const top = Math.max(0, y0 - MARGIN);
      const tile = crop(img, { x: left, y: top, width: x1 + MARGIN - left, height: y1 + MARGIN - top });
      const { width: w, height: h } = tile;
      const Y = luma8(tile.data, w * h);
      const f = factorAt(grain.parts, (x0 + x1) / 2 / W, (y0 + y1) / 2 / H);
      const L = shrink(Y, w, h, ofLight, grain.byLight.map((v) => v * f), AT_PRINT);
      const clean = compose(tile, Y, L, w, h, cleanColour(tile, Y, L, (_, __, ___, red) => (red ? ofRed : ofBlue).map((v) => v * f))).data;
      for (let y = y0; y < y1; y++) {
        if (!rows.row(y, x0, x1, weight)) continue;
        for (let x = x0, o = 4 * (y * W + x0), p = 4 * ((y - top) * w + x0 - left); x < x1; x++, o += 4, p += 4) {
          const k = weight[x];
          if (!k) continue;
          for (let c = 0; c < 3; c++) out[o + c] += ((clean[p + c] - out[o + c]) * k) / 255;
        }
      }
    }
  }
  return { width: W, height: H, data: out };
}
