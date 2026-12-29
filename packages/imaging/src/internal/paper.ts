/**
 * Shared core of the scan-look filters (filters v2, sharpen, show-through, moiré, autoFix):
 *
 *  - `estimatePaper` — paper/illumination model at ≈ 640 px. Unlike the dilation-only estimate
 *    in `background.ts` it uses a per-channel morphological *closing* (max then min filter): ink
 *    narrower than the window is filled, but smooth ramps — shading and the penumbra of a cast
 *    shadow — are reproduced without the outward bias a plain max filter has (that bias is what
 *    leaves a grey band along shadow edges). Paper cells are grown from blank seeds through
 *    gradual changes only; photos, fills and dark blocks are filled from the surrounding paper.
 *    Where little light makes the photo grainy the closing follows the lightest grains: `settle`
 *    takes that off again. On a photographed screen it makes a white of its own from the lightest red, green and
 *    blue: `usualWhite` (pixels.ts) takes that back.
 *  - `paperOf` — the same model, remembered for the last images (one page is usually analysed,
 *    then filtered several times).
 *  - `normalizeToPaper` / `paperDivider` — divide by the model → paper ≈ 255, shading and colour
 *    cast removed; for the whole page or row by row.
 *  - Integer helpers on Uint8 planes: separable Gaussian, luma, local min/max.
 */
import type { RgbaImage } from "../types.ts";
import type { PaperBackground } from "./background.ts";
import { boxBlur } from "./channel.ts";
import { dilatePacked, maxRect } from "./morph.ts";
import { native } from "./native.ts";
import { type Light, noPaper, rimLight } from "./photograph.ts";
import { usualWhite } from "./pixels.ts";
import { fillFromPaper } from "./pullpush.ts";
import { type DownscaleCells, downscaleWithCells, LITTLE_ENDIAN, packedPixels, unpackedPixels } from "./resample.ts";
import { underShadow } from "./shadow.ts";
import { dropTints } from "./tints.ts";
import { imax, imin } from "./util.ts";

export { LITTLE_ENDIAN };

export interface PaperModel extends PaperBackground {
  /** Grid mask (gw × gh): 1 = paper (blank or sparse ink), 0 = filled from surrounding paper. */
  paper: Uint8Array;
  /** Cells as light and even as paper, but printed on it: pale boxes and bands (1); null when there are none. */
  tints: Uint8Array | null;
  /** Fraction of grid cells classified as paper, with these boxes and bands. */
  paperFraction: number;
  /** The downscaled working image (gw × gh) the model was estimated from. */
  small: RgbaImage;
  /** The full-size pixels each grid cell covers, and the darkest green among them. */
  cells: DownscaleCells;
  /**
   * Set when this is a photograph and no page: the "paper" is part of the picture. `light`: the light on its
   * blank border, if it has one. `photoModel` makes the model to work with.
   */
  photo: { light: Light | null } | null;
  /** How much darker than white (of 255) the pattern of a photographed screen makes its paper in one channel or another (`usualWhite`); 0 when it is none. */
  pattern: number;
}

/** Below this share of paper an image is a photo, not a page: its light is part of the picture. */
export const PAGE_PAPER = 0.35;

export interface PaperOptions {
  /** Working resolution (longest side). Default 640. */
  maxSide?: number;
  /** Closing radius in working pixels. Default max(2, round(maxSide / 100)). */
  radius?: number;
  /** Floor of the estimate as a fraction of the paper level (default DARKEST). */
  floor?: number;
  /** Max relative luma step between neighbouring paper cells while growing (default 0.03). */
  maxStep?: number;
  /** Max chroma step between neighbouring paper cells (default 0.035, normalized chroma). */
  maxChromaStep?: number;
}

/** The last models made by `paperOf`, by image buffer; `recent` lists the buffers, newest last. */
const models = new WeakMap<Uint8ClampedArray, { sum: number; model: PaperModel }>();
const recent: WeakRef<Uint8ClampedArray>[] = [];

/** Fingerprint of the pixels (one per 8 × 8 block, all of a small image): shows edits in place. */
export function fingerprint(img: RgbaImage): number {
  const { width: w, height: h } = img;
  const u = packedPixels(img.data);
  const step = Math.max(w, h) > 256 ? 8 : 1;
  const first = step >> 1;
  let sum = (w * 65537 + h) | 0;
  for (let y = first; y < h; y += step) for (let i = y * w + first, e = (y + 1) * w; i < e; i += step) sum = (Math.imul(sum, 31) + u[i]) | 0;
  return sum;
}

/**
 * `estimatePaper` with the default options, remembered for the last two images: choosing a filter
 * and applying it, or flipping through the filters of a page, needs the same model every time.
 * (Held weakly by the pixel buffer, so a page that is gone takes its model along.)
 */
export function paperOf(img: RgbaImage): PaperModel {
  const hit = models.get(img.data);
  if (hit && hit.model.fullW === img.width && hit.sum === fingerprint(img)) return hit.model;
  return rememberPaper(img, estimatePaper(img));
}

/** Let `paperOf` know the model of an image (e.g. of an unchanged copy). */
export function rememberPaper(img: RgbaImage, model: PaperModel): PaperModel {
  if (!models.has(img.data)) {
    recent.push(new WeakRef(img.data));
    if (recent.length > 2) {
      const old = recent.shift()?.deref();
      if (old) models.delete(old);
    }
  }
  models.set(img.data, { sum: fingerprint(img), model });
  return model;
}

/** The growth of the paper compares the colour of a cell with that LEG to 2 · LEG cells back; more than this is an edge. */
const LEG = 12;
const EDGE_COLOUR = 0.1;
/** Where luma or colour changes this much from one side of the way to the other, it goes along an edge. */
const ACROSS = 0.08;
/** Paper has the colour of the brightest paper, give or take this much … */
const TINT = 0.25;
/** … or, between a window and a lamp, this much of the colour that the light has there; from which drift across the page on. */
const NEAR_LIGHT = 0.14;
const DRIFT = 0.12;
/** Paper gets at least this much of the light that its brightest part gets: a page lit by a flashlight or a table lamp only. */
const DARKEST = 0.12;
/** … and no more than this of its light is gained or lost from one cell to the next (counts where it is dark, `maxStep` elsewhere). */
const DIM_STEP = 0.1;
/** Whether it is a page at all is told by the paper that gets more light than that: the dark parts of a photograph are as smooth as paper. */
const TELLING = 0.3;

export function estimatePaper(img: RgbaImage, opts?: PaperOptions): PaperModel {
  return (opts ? null : native()?.paper(img)) ?? paperIn(img, opts ?? {});
}

function paperIn(img: RgbaImage, opts: PaperOptions): PaperModel {
  const { image: small, cells } = downscaleWithCells(img, opts.maxSide ?? 640);
  const w = small.width;
  const h = small.height;
  const n = w * h;
  const r = opts.radius ?? Math.max(2, Math.round(Math.max(w, h) / 100));
  const px = packedPixels(small.data);
  const closed = withoutColour(px, dilatePacked(dilatePacked(px, w, h, r), w, h, r, true), w, h, r);

  // Luma and colour of the closed image on grids with a one-cell frame, so that the growth below
  // needs no border tests.
  const W = w + 2;
  const L = new Float32Array(W * (h + 2));
  const C = new Int32Array(W * (h + 2));
  const near = new Uint8Array(n); // about as bright as the paper around: not ink
  const hist = new Int32Array(256);
  for (let y = 0, i = 0; y < h; y++) {
    for (let x = 0, j = (y + 1) * W + 1; x < w; x++, i++, j++) {
      const c = closed[i];
      const l = 0.299 * (c & 255) + 0.587 * ((c >>> 8) & 255) + 0.114 * ((c >>> 16) & 255);
      C[j] = c;
      L[j] = l;
      hist[l | 0]++;
      const p = px[i];
      near[i] = 0.299 * (p & 255) + 0.587 * ((p >>> 8) & 255) + 0.114 * ((p >>> 16) & 255) >= 0.75 * l ? 1 : 0;
    }
  }
  const sparse = mostlySet(near, w, h, r + 1); // at most half of the surroundings is ink

  // Global paper colour: median closed colour among the brightest cells.
  let p90 = 0;
  for (let acc = hist[0]; acc < 0.9 * n && p90 < 255; ) acc += hist[++p90];
  const tone = new Int32Array(768);
  let bright = 0;
  for (let i = 0, step = Math.max(1, Math.floor(n / 20000)); i < n; i += step) {
    const y = (i / w) | 0;
    if (L[i + (y + 1) * W + 1 - y * w] < p90) continue;
    const c = closed[i];
    tone[c & 255]++;
    tone[256 + ((c >>> 8) & 255)]++;
    tone[512 + ((c >>> 16) & 255)]++;
    bright++;
  }
  const levelOf = (c: number) => (bright ? Math.max(1, countedMedian(tone, 256 * c, bright)) : 255);
  const level: [number, number, number] = [levelOf(0), levelOf(1), levelOf(2)];
  const pY = 0.299 * level[0] + 0.587 * level[1] + 0.114 * level[2];
  // chroma relative to the luma, (R − Y) / Y and (B − Y) / Y: independent of brightness
  const pr = level[0] / Math.max(1, pY);
  const pb = level[2] / Math.max(1, pY);

  // Candidates look like paper; paper is grown from clearly blank cells.
  const NOT = 0;
  const PAPER = 1;
  const CANDIDATE = 2;
  const state = new Uint8Array(W * (h + 2));
  for (let y = 0, i = 0; y < h; y++) {
    for (let x = 0, j = (y + 1) * W + 1; x < w; x++, i++, j++) {
      const l = L[j];
      const tint = Math.abs(((C[j] >>> 16) & 255) - l * pb) + Math.abs((C[j] & 255) - l * pr);
      state[j] = !sparse[i] || l < DARKEST * pY || tint > TINT * l ? NOT : l >= 0.95 * pY ? PAPER : CANDIDATE;
    }
  }
  // (frame: luma repeated, so that the two-cell test below passes where there is no second cell)
  for (let y = 1; y <= h; y++) {
    L[y * W] = L[y * W + 1];
    L[y * W + w + 1] = L[y * W + w];
  }
  L.copyWithin(0, W, 2 * W);
  L.copyWithin((h + 1) * W, h * W, (h + 1) * W);
  // Growth is limited per cell (maxStep) and over two cells (a sharp printed edge that straddles
  // two cells shows up as two half steps; a shadow penumbra spreads over many cells). And no paper
  // changes its colour within a few cells, as at the outline of a face: the closing above smears
  // such an edge where something narrow and dark runs along it, hair for example.
  const maxStep = (opts.maxStep ?? 0.03) * pY;
  const maxCStep = opts.maxChromaStep ?? 0.035;
  const chromaStep = (a: number, b: number): number => {
    const s = 1 / Math.max(1, L[a]);
    const t = 1 / Math.max(1, L[b]);
    return Math.abs(((C[b] >>> 16) & 255) * t - ((C[a] >>> 16) & 255) * s) + Math.abs((C[b] & 255) * t - (C[a] & 255) * s);
  };
  const queue = new Int32Array(n);
  // where the growth came from: a cell up to LEG steps back, the one LEG before it, and the steps since
  const from = new Int32Array(W * (h + 2));
  const before = new Int32Array(W * (h + 2));
  const steps = new Uint8Array(W * (h + 2));
  let end = 0;
  const grow = (i: number, d: number): void => {
    const j = i + d;
    const l = L[j];
    const most = Math.min(maxStep, DIM_STEP * l);
    if (Math.abs(l - L[i]) > most || Math.abs(l - L[i - d]) > 1.33 * most) return;
    if (chromaStep(i, j) > maxCStep || chromaStep(before[i], j) > EDGE_COLOUR) return;
    state[j] = PAPER;
    // (the edge of a dark bar that is not quite level is a ramp for who walks along it)
    const e = d === 1 || d === -1 ? W : 1;
    if (Math.abs(L[j - e] - L[j + e]) > ACROSS * pY || (C[j - e] && C[j + e] && chromaStep(j - e, j + e) > ACROSS)) return;
    if (steps[i] < LEG) (from[j] = from[i]), (before[j] = before[i]), (steps[j] = steps[i] + 1);
    else (from[j] = i), (before[j] = from[i]), (steps[j] = 1);
    queue[end++] = j;
  };
  for (let round = 0; ; round++) {
    end = 0;
    for (let y = 1; y <= h; y++) {
      for (let j = y * W + 1, e = j + w; j < e; j++) {
        // only the rim of the paper can grow
        if (state[j] === PAPER && (state[j - 1] === CANDIDATE || state[j + 1] === CANDIDATE || state[j - W] === CANDIDATE || state[j + W] === CANDIDATE)) {
          if (!from[j]) from[j] = before[j] = j;
          queue[end++] = j;
        }
      }
    }
    for (let at = 0; at < end; at++) {
      const i = queue[at];
      if (state[i - 1] === CANDIDATE) grow(i, -1);
      if (state[i + 1] === CANDIDATE) grow(i, 1);
      if (state[i - W] === CANDIDATE) grow(i, -W);
      if (state[i + W] === CANDIDATE) grow(i, W);
    }
    // Between a window and a lamp the paper goes from blue to orange, farther than any tint is trusted to
    // be paper. But then its colour changes evenly across the page, and what has the colour to expect there
    // may be paper.
    const light = round < 3 ? lightAcross(C, L, state, w, h) : null;
    if (!light || !expect(light, C, L, state, sparse, DARKEST * pY, w, h)) break;
  }
  const shadows = underShadow({ w, h, C, L, state, sparse, px, closed, cells, level, least: DARKEST * pY }, img);

  const paper = new Uint8Array(n);
  const telling = new Uint8Array(n);
  let paperCount = 0;
  for (let y = 0, i = 0; y < h; y++) {
    for (let j = (y + 1) * W + 1, e = j + w; j < e; j++, i++) {
      paperCount += paper[i] = state[j] & 1;
      telling[i] = L[j] >= TELLING * pY ? paper[i] : 0;
    }
  }
  const paperFraction = paperCount / n;
  const light = rimLight(px, closed, w, h);
  const tints = dropTints(closed, paper, w, h, level, shadows);
  if (tints) for (let i = 0; i < n; i++) paperCount -= tints[i];
  // colour planes packed for the blur below: red and blue in one word, green in another
  const rb = new Int32Array(n);
  const g = new Int32Array(n);
  if (paperCount === 0) {
    rb.fill(Math.round(level[0]) | (Math.round(level[2]) << 16));
    g.fill(Math.round(level[1]));
  } else {
    if (paperCount < n) fillFromPaper(closed, paper, w, h);
    const floor = opts.floor ?? DARKEST;
    const [fr, fg, fb] = level.map((v) => Math.round(v * floor));
    for (let i = 0; i < n; i++) {
      const c = closed[i];
      rb[i] = imax(c & 255, fr) | (imax((c >>> 16) & 255, fb) << 16);
      g[i] = imax((c >>> 8) & 255, fg);
    }
  }
  const [r8, b8] = binomial7(rb, w, h);
  const [g8] = binomial7(g, w, h);
  const photo = light || (paperFraction >= PAGE_PAPER && noPaper(px, closed, telling, r8, g8, b8, w, h)) ? { light } : null;
  settle(px, near, paper, tints, [r8, g8, b8], w);
  if (shadows.length) edgesOf(shadows, [r8, g8, b8], w, h);
  const pattern = photo ? 0 : usualWhite(px, paper, tints, paperFraction, [r8, g8, b8], w, h);
  return { gw: w, gh: h, r: r8, g: g8, b: b8, fullW: img.width, fullH: img.height, level, paper, tints, paperFraction, small, cells, photo, pattern };
}

/** Coloured ink: one channel nearly as light as the paper, another one much darker. With so little of it (share of the page) nothing changes. */
const INK = [0.9, 0.7];
const SPOT = 2e-4;
/** Side of the squares, in cells, for which the colour of the paper is told by what is as light as paper in them and around them. */
const SQUARE = 16;
/** Ink and its soft rims are what differs so much from that colour (red and blue compared to green, on the mean of 3 × 3 pixels). */
const COLOURED = 0.06;
/** What is left without them has at least so much of the light: it is paper, and not the gap between two printed areas. */
const SAME_PAPER = 0.93;

/**
 * To a camera red ink can be redder than the white paper it is on, in warm light above all: it sends back more of the one channel
 * than the paper does. The closing takes the lightest of every channel, so between the strokes of a stamp the paper would count as
 * reddish and come out cyan. There it gets the colour that the picture has when it is closed without its coloured ink.
 */
function withoutColour(px: Int32Array, closed: Int32Array, w: number, h: number, r: number): Int32Array {
  const ink = new Uint8Array(w * h);
  let inked = 0;
  for (let i = 0; i < ink.length; i++) {
    const p = px[i];
    const c = closed[i];
    const red = (p & 255) / imax(1, c & 255);
    const green = ((p >>> 8) & 255) / imax(1, (c >>> 8) & 255);
    const blue = ((p >>> 16) & 255) / imax(1, (c >>> 16) & 255);
    if ((red >= INK[0] || green >= INK[0] || blue >= INK[0]) && (red <= INK[1] || green <= INK[1] || blue <= INK[1])) inked += ink[i] = 1;
  }
  if (inked < SPOT * w * h) return closed;
  const plain = dilatePacked(dilatePacked(greyInk(px, closed, w, h), w, h, r), w, h, r, true);
  const near = maxRect(ink, w, h, 2 * r, 2 * r);
  const out = closed.slice();
  for (let i = 0; i < out.length; i++) {
    if (!near[i]) continue;
    const p = plain[i];
    const c = closed[i];
    if (lumaPacked(p) < SAME_PAPER * lumaPacked(c)) continue;
    // (as light as it was in the channel that the ink has least of)
    const light = Math.min((c & 255) / (p & 255), ((c >>> 8) & 255) / ((p >>> 8) & 255), ((c >>> 16) & 255) / ((p >>> 16) & 255));
    out[i] = (c & 0xff000000) | (imin(255, ((p >>> 16) & 255) * light + 0.5) << 16) | (imin(255, ((p >>> 8) & 255) * light + 0.5) << 8) | imin(255, (p & 255) * light + 0.5);
  }
  return out;
}

const lumaPacked = (p: number): number => 77 * (p & 255) + 150 * ((p >>> 8) & 255) + 29 * ((p >>> 16) & 255);

/** The picture with black in place of everything that has not the colour of the paper around it. */
function greyInk(px: Int32Array, closed: Int32Array, w: number, h: number): Int32Array {
  const gw = Math.ceil(w / SQUARE);
  const gh = Math.ceil(h / SQUARE);
  // Red and blue of a hundred parts of green, counted by squares.
  const bins = [new Uint16Array(gw * gh * 256), new Uint16Array(gw * gh * 256)];
  for (let y = 0, i = 0; y < h; y++) {
    const row = ((y / SQUARE) | 0) * gw;
    for (let x = 0; x < w; x++, i++) {
      const p = px[i];
      if (lumaPacked(p) < 0.9 * lumaPacked(closed[i])) continue;
      const at = (row + ((x / SQUARE) | 0)) * 256;
      const over = 100 / imax(1, (p >>> 8) & 255);
      bins[0][at + imin(255, ((p & 255) * over) | 0)]++;
      bins[1][at + imin(255, (((p >>> 16) & 255) * over) | 0)]++;
    }
  }
  const [reds, blues] = bins.map((b) => {
    const out = new Float32Array(gw * gh);
    const sum = new Int32Array(256);
    for (let y = 0; y < gh; y++) {
      for (let x = 0; x < gw; x++) {
        sum.fill(0);
        let all = 0;
        for (let v = Math.max(0, y - 1); v <= Math.min(gh - 1, y + 1); v++) {
          for (let u = Math.max(0, x - 1); u <= Math.min(gw - 1, x + 1); u++) for (let k = 0, q = (v * gw + u) * 256; k < 256; k++, q++) (sum[k] += b[q]), (all += b[q]);
        }
        out[y * gw + x] = (countedMedian(sum, 0, all) + 0.5) / 100;
      }
    }
    return out;
  });
  const out = px.slice();
  const sums = new Int32Array(3 * (w + 2)); // of three rows, by column, with a column at each side
  for (let y = 0; y < h; y++) {
    const [up, mid, down] = [Math.max(0, y - 1) * w, y * w, Math.min(h - 1, y + 1) * w];
    const row = ((y / SQUARE) | 0) * gw;
    for (let x = 0, o = 3; x < w; x++, o += 3) {
      const [a, b, c] = [px[up + x], px[mid + x], px[down + x]];
      sums[o] = (a & 255) + (b & 255) + (c & 255);
      sums[o + 1] = ((a >>> 8) & 255) + ((b >>> 8) & 255) + ((c >>> 8) & 255);
      sums[o + 2] = ((a >>> 16) & 255) + ((b >>> 16) & 255) + ((c >>> 16) & 255);
    }
    for (let c = 0; c < 3; c++) (sums[c] = sums[3 + c]), (sums[3 * w + 3 + c] = sums[3 * w + c]);
    for (let x = 0, o = 3; x < w; x++, o += 3) {
      const at = row + ((x / SQUARE) | 0);
      const g = sums[o - 2] + sums[o + 1] + sums[o + 4];
      const off = Math.abs(sums[o - 3] + sums[o] + sums[o + 3] - reds[at] * g) + Math.abs(sums[o - 1] + sums[o + 2] + sums[o + 5] - blues[at] * g);
      if (off > COLOURED * g) out[mid + x] = 0;
    }
  }
  return out;
}

/** So many cells to both sides of the edge of a shadow, … */
const EDGE = 3;

/**
 * … the smoothed model is lighter than the paper on the dark side, and a thin grey line would stay there. It gets the least light
 * of the cells around.
 */
function edgesOf(shadows: readonly (readonly number[])[], planes: readonly Float32Array[], w: number, h: number): void {
  const under = new Uint8Array(w * h);
  for (const cells of shadows) for (const i of cells) under[i] = 1;
  const [some, all] = [maxRect(under, w, h, EDGE, EDGE), maxRect(under, w, h, EDGE, EDGE, true)];
  for (const plane of planes) {
    const soft = plane.slice();
    for (let y = 1; y < h - 1; y++) {
      for (let x = 1, i = y * w + 1; x < w - 1; x++, i++) {
        if (some[i] === all[i]) continue;
        for (const k of [i - w - 1, i - w, i - w + 1, i - 1, i + 1, i + w - 1, i + w, i + w + 1]) if (soft[k] < plane[i]) plane[i] = soft[k];
      }
    }
  }
}

/** The light in so many classes; cells of one it takes to tell; the ratios of paper to model (0.7 … 1.3) in so many; what is no more than usual. */
const LIGHTS = 16;
const TELLS = 200;
const RATIOS = 200;
const USUAL = 0.985;
/** Light that changes by so much of itself over four cells, across and down together, is the edge of a shadow. */
const STEEP = 0.2;

/**
 * Where there is little light the grain of a photo is stronger, compared to it, than elsewhere, and the closing follows its
 * lightest grains: the model lies above the paper, the farther the darker it is, and a dark corner would keep a grey veil.
 * Takes off what it lies above it more than in the lightest places. (Not all of it: the pattern of a photographed screen lifts
 * the model everywhere, and looks reckon with that.)
 */
function settle(px: Int32Array, near: Uint8Array, paper: Uint8Array, tints: Uint8Array | null, planes: readonly [Float32Array, Float32Array, Float32Array], w: number): void {
  const [r, g, b] = planes;
  const n = px.length;
  const step = 256 / LIGHTS;
  const hist = new Int32Array(3 * LIGHTS * RATIOS);
  const cells = new Int32Array(LIGHTS);
  for (let i = 0; i < n; i++) {
    if (!paper[i] || !near[i] || tints?.[i]) continue;
    // (there the model is too smooth to tell anything)
    if (Math.abs(g[i + 2] - g[i - 2]) + Math.abs(g[i + 2 * w] - g[i - 2 * w]) > STEEP * g[i]) continue;
    const v = imin(LIGHTS - 1, ((0.299 * r[i] + 0.587 * g[i] + 0.114 * b[i]) / step) | 0);
    const p = px[i];
    const at = 3 * v * RATIOS;
    cells[v]++;
    count(hist, at, (p & 255) / r[i]);
    count(hist, at + RATIOS, ((p >>> 8) & 255) / g[i]);
    count(hist, at + 2 * RATIOS, ((p >>> 16) & 255) / b[i]);
  }
  // Where most of the paper lies, by light and channel; and, from the lightest class down, what it lies lower than in the best one.
  const factor = new Float64Array(3 * LIGHTS).fill(1);
  let any = false;
  for (let c = 0; c < 3; c++) {
    let best = 0;
    for (let v = LIGHTS - 1; v >= 0; v--) {
      if (cells[v] < TELLS) continue;
      const usual = peakOf(hist, (3 * v + c) * RATIOS);
      best = Math.max(best, usual);
      if (usual < USUAL * best) (factor[3 * v + c] = usual / best), (any = true);
    }
  }
  if (!any) return;
  // (a class with too few cells to tell is like the nearest one that has enough)
  const known = [...cells.keys()].filter((v) => cells[v] >= TELLS);
  for (let v = 0; v < LIGHTS; v++) {
    if (cells[v] >= TELLS) continue;
    const like = known.reduce((a, k) => (Math.abs(k - v) < Math.abs(a - v) ? k : a));
    for (let c = 0; c < 3; c++) factor[3 * v + c] = factor[3 * like + c];
  }
  for (let i = 0; i < n; i++) {
    const t = Math.min(LIGHTS - 1, Math.max(0, (0.299 * r[i] + 0.587 * g[i] + 0.114 * b[i]) / step - 0.5));
    const v = imin(LIGHTS - 2, t | 0);
    const f = t - v;
    const o = 3 * v;
    r[i] *= factor[o] + (factor[o + 3] - factor[o]) * f;
    g[i] *= factor[o + 1] + (factor[o + 4] - factor[o + 1]) * f;
    b[i] *= factor[o + 2] + (factor[o + 5] - factor[o + 2]) * f;
  }
}

function count(hist: Int32Array, at: number, ratio: number): void {
  const q = ((ratio - 0.7) * (RATIOS / 0.6)) | 0;
  if (q >= 0 && q < RATIOS) hist[at + q]++;
}

/** The ratio most cells have: the mean around the peak of a histogram that starts at `at`. */
function peakOf(hist: Int32Array, at: number): number {
  let [most, peak, sum] = [-1, 0, 0];
  for (let q = 0; q < RATIOS; q++) {
    sum += hist[at + q] - (q >= 9 ? hist[at + q - 9] : 0);
    if (sum > most) (most = sum), (peak = q - 4);
  }
  let [mean, all] = [0, 0];
  for (let q = imax(0, peak - 14), end = imin(RATIOS - 1, peak + 14); q <= end; q++) (mean += hist[at + q] * q), (all += hist[at + q]);
  return 0.7 + (0.6 / RATIOS) * (mean / imax(1, all) + 0.5);
}

/**
 * How the colour of the paper found so far changes across the page when two lights of different colour
 * fall on it: red ÷ luma and blue ÷ luma as planes over the cells, [r0, rx, ry, b0, bx, by]. null when
 * the light has one colour, or when it changes in another way than from bluish to orange.
 */
function lightAcross(C: Int32Array, L: Float32Array, state: Uint8Array, w: number, h: number): number[] | null {
  const W = w + 2;
  // sums of 1, x, y, xx, xy, yy, and of red and blue with 1, x, y (x and y from the middle of the page)
  const m = new Float64Array(6);
  const v = new Float64Array(6);
  let squares = 0;
  const [cx, cy] = [w / 2, h / 2];
  const each = (visit: (x: number, y: number, r: number, b: number) => void): void => {
    for (let y = 2; y < h; y += 4) {
      for (let x = 2, j = (y + 1) * W + 3; x < w; x += 4, j += 4) {
        if (state[j] === 1) visit(x - cx, y - cy, (C[j] & 255) / L[j], ((C[j] >>> 16) & 255) / L[j]);
      }
    }
  };
  each((x, y, r, b) => {
    m[0]++;
    m[1] += x;
    m[2] += y;
    m[3] += x * x;
    m[4] += x * y;
    m[5] += y * y;
    v[0] += r;
    v[1] += r * x;
    v[2] += r * y;
    v[3] += b;
    v[4] += b * x;
    v[5] += b * y;
  });
  if (m[0] < 100) return null;
  const [one, x1, y1, xx, xy, yy] = m;
  const det = one * (xx * yy - xy * xy) - x1 * (x1 * yy - xy * y1) + y1 * (x1 * xy - xx * y1);
  if (Math.abs(det) < 1e-6 * one * one * one) return null;
  const solve = (a: number, b: number, c: number): [number, number, number] => [
    (a * (xx * yy - xy * xy) - x1 * (b * yy - xy * c) + y1 * (b * xy - xx * c)) / det,
    (one * (b * yy - c * xy) - a * (x1 * yy - xy * y1) + y1 * (x1 * c - b * y1)) / det,
    (one * (xx * c - xy * b) - x1 * (x1 * c - b * y1) + a * (x1 * xy - xx * y1)) / det,
  ];
  const [r0, rx, ry] = solve(v[0], v[1], v[2]);
  const [b0, bx, by] = solve(v[3], v[4], v[5]);
  // From one corner of the page to the other
  const across = (gx: number, gy: number): number => Math.abs(gx) * w + Math.abs(gy) * h;
  if (across(rx, ry) + across(bx, by) < DRIFT || rx * bx + ry * by >= 0) return null;
  each((x, y, r, b) => (squares += (r - r0 - rx * x - ry * y) ** 2 + (b - b0 - bx * x - by * y) ** 2));
  if (Math.sqrt(squares / one) > 0.25 * (across(rx, ry) + across(bx, by))) return null;
  return [r0 - rx * cx - ry * cy, rx, ry, b0 - bx * cx - by * cy, bx, by];
}

/** Makes candidates (2) of the cells that have the colour of the paper in that light; false when there are hardly any. */
function expect(light: number[], C: Int32Array, L: Float32Array, state: Uint8Array, sparse: Uint8Array, least: number, w: number, h: number): boolean {
  let found = 0;
  for (let y = 0, i = 0; y < h; y++) {
    for (let x = 0, j = (y + 1) * (w + 2) + 1; x < w; x++, i++, j++) {
      const l = L[j];
      if (state[j] || !sparse[i] || l < least) continue;
      const r = light[0] + light[1] * x + light[2] * y;
      const b = light[3] + light[4] * x + light[5] * y;
      if (Math.abs((C[j] & 255) - l * r) + Math.abs(((C[j] >>> 16) & 255) - l * b) > NEAR_LIGHT * l) continue;
      state[j] = 2;
      found++;
    }
  }
  return found > 0.002 * w * h;
}

/** Median of values counted in 256 bins from `at` (mean of the two middle ones for an even count). */
function countedMedian(bins: Int32Array, at: number, total: number): number {
  let low = -1;
  for (let v = 0, acc = 0; v < 256; v++) {
    acc += bins[at + v];
    if (low < 0 && acc > (total - 1) >> 1) low = v;
    if (acc > total >> 1) return (low + v) / 2;
  }
  return 255;
}

/** 1 where more than half of the (2r + 1)² neighbourhood of a 0 / 1 mask is set (edges replicated). */
function mostlySet(m: Uint8Array, w: number, h: number, r: number): Uint8Array {
  const rows = new Uint8Array(w * h); // sums over ±r along the rows
  for (let y = 0; y < h; y++) {
    const b = y * w;
    let acc = (r + 1) * m[b];
    for (let j = 1; j <= r; j++) acc += m[b + Math.min(j, w - 1)];
    for (let x = 0; x < w; x++) {
      rows[b + x] = acc;
      acc += m[b + Math.min(x + r + 1, w - 1)] - m[b + Math.max(x - r, 0)];
    }
  }
  const acc = new Int32Array(w);
  for (let j = -r; j <= r; j++) {
    const b = clampRow(j, h) * w;
    for (let x = 0; x < w; x++) acc[x] += rows[b + x];
  }
  const out = new Uint8Array(w * h);
  const half = ((2 * r + 1) * (2 * r + 1)) >> 1;
  for (let y = 0; y < h; y++) {
    const b = y * w;
    const add = clampRow(y + r + 1, h) * w;
    const sub = clampRow(y - r, h) * w;
    for (let x = 0; x < w; x++) {
      const v = acc[x];
      out[b + x] = v > half ? 1 : 0;
      acc[x] = v + rows[add + x] - rows[sub + x];
    }
  }
  return out;
}

const clampRow = (y: number, h: number): number => (y < 0 ? 0 : y >= h ? h - 1 : y);

/**
 * Grey dilation (max) of a Uint8 plane over a (2r+1)² square, or erosion when `erode`. Outside
 * the image counts as identity (the window shrinks at the borders).
 */
export function dilate8(src: Uint8Array, w: number, h: number, r: number, erode = false): Uint8Array {
  return maxRect(src, w, h, r, r, erode);
}

/**
 * 7-tap binomial blur (σ ≈ 1.22) of two byte planes at once, packed in the 16-bit halves of a word
 * (edges replicated). Two fractional bits survive the first pass, eight the second.
 */
function binomial7(src: Int32Array, w: number, h: number): [low: Float32Array, high: Float32Array] {
  const tmp = new Int32Array(w * h);
  const row = new Int32Array(w + 6);
  for (let y = 0; y < h; y++) {
    const b = y * w;
    row.set(src.subarray(b, b + w), 3);
    row.fill(row[3], 0, 3);
    row.fill(row[w + 2], w + 3);
    let s0 = row[0];
    let s1 = row[1];
    let s2 = row[2];
    let s3 = row[3];
    let s4 = row[4];
    let s5 = row[5];
    for (let x = 0; x < w; x++) {
      const s6 = row[x + 6];
      const v = (s0 + s6 + Math.imul(6, s1 + s5) + Math.imul(15, s2 + s4) + Math.imul(20, s3) + 0x00080008) | 0;
      tmp[b + x] = (v >>> 4) & 0x0fff0fff;
      s0 = s1;
      s1 = s2;
      s2 = s3;
      s3 = s4;
      s4 = s5;
      s5 = s6;
    }
  }
  const low = new Float32Array(w * h);
  const high = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const r3 = clampRow(y - 3, h) * w;
    const r2 = clampRow(y - 2, h) * w;
    const r1 = clampRow(y - 1, h) * w;
    const r0 = y * w;
    const s1 = clampRow(y + 1, h) * w;
    const s2 = clampRow(y + 2, h) * w;
    const s3 = clampRow(y + 3, h) * w;
    for (let x = 0; x < w; x++) {
      const v =
        (tmp[r3 + x] +
          tmp[s3 + x] +
          Math.imul(6, tmp[r2 + x] + tmp[s2 + x]) +
          Math.imul(15, tmp[r1 + x] + tmp[s1 + x]) +
          Math.imul(20, tmp[r0 + x])) |
        0;
      low[r0 + x] = (v & 0xffff) * 0.00390625;
      high[r0 + x] = (v >>> 16) * 0.00390625;
    }
  }
  return [low, high];
}

/** Gain grids (255 / (paper · whitePoint), 12-bit fixed point) of a paper model. */
export interface PaperGain {
  gw: number;
  gh: number;
  r: Float32Array;
  g: Float32Array;
  b: Float32Array;
}

export function paperGain(model: PaperBackground, whitePoint = 1): PaperGain {
  const k = (4096 * 255) / whitePoint;
  const inverse = (p: Float32Array): Float32Array => {
    const o = new Float32Array(p.length);
    for (let i = 0; i < p.length; i++) o[i] = k / (p[i] > 1 ? p[i] : 1); // (≥ 1 keeps s · gain < 2^31)
    return o;
  };
  return { gw: model.gw, gh: model.gh, r: inverse(model.r), g: inverse(model.g), b: inverse(model.b) };
}

export interface PaperDivider {
  /** Rows that share one interpolation of the gains (about half a grid cell; 1 on small images). */
  group: number;
  /** Gains for the group of rows of row y, columns a … b − 1. */
  prepare(y: number, a: number, b: number): void;
  /**
   * Pixels a … b − 1 (prepared) of row y divided by the paper: packed RGBA to `out` from `at`, and
   * their luma to `luma` (when given) from `lumaAt`.
   */
  row(y: number, a: number, b: number, out: Int32Array, at: number, luma: Uint8Array | null, lumaAt: number): void;
}

/**
 * Divides a page by its paper row by row, in any order. The gains are interpolated bilinearly from
 * the grid: reciprocals instead of a division per pixel (neighbouring cells differ by a few % at
 * most, so the difference is ≪ 1 level).
 */
export function paperDivider(img: RgbaImage, gain: PaperGain): PaperDivider {
  const W = img.width;
  const H = img.height;
  const { gw, gh } = gain;
  const src = packedPixels(img.data);
  // column x lies between cells x0 and x1, at fx / 256
  const x0 = new Int32Array(W);
  const x1 = new Int32Array(W);
  const fx = new Int32Array(W);
  for (let x = 0; x < W; x++) {
    const u = Math.min(gw - 1, Math.max(0, ((x + 0.5) * gw) / W - 0.5));
    x0[x] = Math.floor(u);
    x1[x] = Math.min(gw - 1, x0[x] + 1);
    fx[x] = Math.round((u - x0[x]) * 256);
  }
  const grids = [gain.r, gain.g, gain.b];
  const cells = grids.map(() => new Int32Array(gw)); // the grids interpolated for a group of rows …
  const gains = grids.map(() => new Int32Array(W)); // … then its columns
  const [R, G, B] = gains;
  const group = Math.max(1, Math.floor(1 + (0.54 * H) / gh));
  return {
    group,
    prepare(y, a, b) {
      const v = Math.min(gh - 1, Math.max(0, ((Math.floor(y / group) + 0.5) * group * gh) / H - 0.5));
      const j0 = Math.floor(v);
      const f = v - j0;
      const p = j0 * gw;
      const q = Math.min(gh - 1, j0 + 1) * gw;
      for (let c = 0; c < 3; c++) {
        const g = grids[c];
        const t = cells[c];
        for (let i = x0[a], e = x1[b - 1]; i <= e; i++) t[i] = g[p + i] + (g[q + i] - g[p + i]) * f + 0.5;
        const out = gains[c];
        for (let x = a; x < b; x++) {
          const l = t[x0[x]];
          out[x] = l + ((Math.imul(t[x1[x]] - l, fx[x]) + 128) >> 8);
        }
      }
    },
    row(y, a, b, out, o, luma, lo) {
      const s = y * W;
      if (!luma) {
        for (let x = a, i = o; x < b; x++, i++) {
          const p = src[s + x];
          const r = imin(255, (Math.imul(p & 255, R[x]) + 2048) >> 12);
          const g = imin(255, (Math.imul((p >>> 8) & 255, G[x]) + 2048) >> 12);
          const bl = imin(255, (Math.imul((p >>> 16) & 255, B[x]) + 2048) >> 12);
          out[i] = (p & 0xff000000) | (bl << 16) | (g << 8) | r;
        }
        return;
      }
      for (let x = a, i = o, j = lo; x < b; x++, i++, j++) {
        const p = src[s + x];
        const r = imin(255, (Math.imul(p & 255, R[x]) + 2048) >> 12);
        const g = imin(255, (Math.imul((p >>> 8) & 255, G[x]) + 2048) >> 12);
        const bl = imin(255, (Math.imul((p >>> 16) & 255, B[x]) + 2048) >> 12);
        out[i] = (p & 0xff000000) | (bl << 16) | (g << 8) | r;
        luma[j] = (77 * r + 150 * g + 29 * bl + 128) >> 8;
      }
    },
  };
}

/**
 * Divide by the paper model: N = 255 · I / (bg · whitePoint), clipped. Paper → ≈ 255 (≥ 255 for
 * whitePoint < 1), ink keeps its hue, shading and colour cast are gone. Alpha is copied. `luma`
 * (optional, one byte per pixel) receives the luma of the result.
 */
export function normalizeToPaper(img: RgbaImage, model: PaperBackground, whitePoint = 1, luma: Uint8Array | null = null): RgbaImage {
  const done = native()?.divide(img, model, whitePoint, luma);
  if (done) return done;
  const W = img.width;
  const H = img.height;
  const divider = paperDivider(img, paperGain(model, whitePoint));
  const out = new Int32Array(W * H);
  for (let y = 0; y < H; y++) {
    if (y % divider.group === 0) divider.prepare(y, 0, W);
    divider.row(y, 0, W, out, y * W, luma, y * W);
  }
  return { width: W, height: H, data: unpackedPixels(out) };
}

// ---------------------------------------------------------------------------------------------
// Uint8 plane helpers
// ---------------------------------------------------------------------------------------------

/** Rec. 601 luma plane of an RGBA buffer (integer weights 77/150/29). */
export function luma8(data: Uint8ClampedArray, n: number): Uint8Array {
  const u = packedPixels(data);
  const out = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const p = u[i];
    out[i] = (77 * (p & 255) + 150 * ((p >>> 8) & 255) + 29 * ((p >>> 16) & 255) + 128) >> 8;
  }
  return out;
}

/** Integer Gaussian kernel (radius ⌈2.5σ⌉) whose weights sum exactly to 2^bits. */
function intKernel(sigma: number, bits: number): Int32Array {
  const r = Math.max(1, Math.ceil(sigma * 2.5));
  const one = 1 << bits;
  const k = new Float64Array(2 * r + 1);
  let sum = 0;
  for (let j = -r; j <= r; j++) sum += k[j + r] = Math.exp((-j * j) / (2 * sigma * sigma));
  const out = new Int32Array(2 * r + 1);
  let acc = 0;
  for (let j = 0; j < k.length; j++) acc += out[j] = Math.round((k[j] / sum) * one);
  out[r] += one - acc; // exact unit gain
  return out;
}

/**
 * Separable Gaussian blur of a Uint8 plane, fixed point (horizontal pass keeps 8 fractional
 * bits), edges replicated. For σ > 3 it runs as three box passes (O(1) per pixel). Output is
 * rounded to Uint8.
 */
export function blur8(src: Uint8Array, w: number, h: number, sigma: number): Uint8Array {
  if (sigma <= 0.05) return src.slice();
  const n = w * h;
  if (sigma > 3) {
    const f = gaussFromBoxes(src, w, h, sigma);
    const out = new Uint8Array(n);
    for (let i = 0; i < n; i++) out[i] = f[i] + 0.5;
    return out;
  }
  const kh = intKernel(sigma, 16); // 255 · 2^16 fits easily
  const kv = intKernel(sigma, 12); // (255 · 2^8) · 2^12 < 2^31
  const r = (kh.length - 1) >> 1;
  const taps = kh.length;
  const tmp = new Uint16Array(n); // value × 256
  const row = new Int32Array(w + 2 * r);
  for (let y = 0; y < h; y++) {
    const b = y * w;
    for (let x = 0; x < w + 2 * r; x++) {
      const xx = x - r;
      row[x] = src[b + (xx < 0 ? 0 : xx >= w ? w - 1 : xx)];
    }
    for (let x = 0; x < w; x++) {
      let acc = 0;
      for (let j = 0; j < taps; j++) acc += kh[j] * row[x + j];
      tmp[b + x] = (acc + 128) >> 8;
    }
  }
  const out = new Uint8Array(n);
  const acc = new Int32Array(w);
  for (let y = 0; y < h; y++) {
    acc.fill(0);
    for (let j = 0; j < taps; j++) {
      let yy = y - r + j;
      yy = yy < 0 ? 0 : yy >= h ? h - 1 : yy;
      const kj = kv[j];
      const b = yy * w;
      for (let x = 0; x < w; x++) acc[x] += kj * tmp[b + x];
    }
    const b = y * w;
    for (let x = 0; x < w; x++) out[b + x] = (acc[x] + 524288) >> 20; // ÷ (256 · 4096)
  }
  return out;
}

/**
 * Binomial blur (≈ Gaussian) with 5, 7 or 9 taps per axis: σ = 1.0, 1.22, 1.41. Unrolled with a
 * sliding register window — about 3× faster than a generic kernel loop. Edges replicated.
 */
export function binomialBlur8(src: Uint8Array, w: number, h: number, taps: 5 | 7 | 9): Uint8Array {
  const n = w * h;
  const r = (taps - 1) >> 1;
  const H = new Uint16Array(n);
  const row = new Uint8Array(w + 2 * r);
  for (let y = 0; y < h; y++) {
    const b = y * w;
    for (let x = 0; x < r; x++) {
      row[x] = src[b];
      row[r + w + x] = src[b + w - 1];
    }
    row.set(src.subarray(b, b + w), r);
    if (taps === 5) {
      let s0 = row[0];
      let s1 = row[1];
      let s2 = row[2];
      let s3 = row[3];
      for (let x = 0; x < w; x++) {
        const s4 = row[x + 4];
        H[b + x] = s0 + s4 + 4 * (s1 + s3) + 6 * s2;
        s0 = s1;
        s1 = s2;
        s2 = s3;
        s3 = s4;
      }
    } else if (taps === 7) {
      let s0 = row[0];
      let s1 = row[1];
      let s2 = row[2];
      let s3 = row[3];
      let s4 = row[4];
      let s5 = row[5];
      for (let x = 0; x < w; x++) {
        const s6 = row[x + 6];
        H[b + x] = s0 + s6 + 6 * (s1 + s5) + 15 * (s2 + s4) + 20 * s3;
        s0 = s1;
        s1 = s2;
        s2 = s3;
        s3 = s4;
        s4 = s5;
        s5 = s6;
      }
    } else {
      let s0 = row[0];
      let s1 = row[1];
      let s2 = row[2];
      let s3 = row[3];
      let s4 = row[4];
      let s5 = row[5];
      let s6 = row[6];
      let s7 = row[7];
      for (let x = 0; x < w; x++) {
        const s8 = row[x + 8];
        H[b + x] = s0 + s8 + 8 * (s1 + s7) + 28 * (s2 + s6) + 56 * (s3 + s5) + 70 * s4;
        s0 = s1;
        s1 = s2;
        s2 = s3;
        s3 = s4;
        s4 = s5;
        s5 = s6;
        s6 = s7;
        s7 = s8;
      }
    }
  }
  const out = new Uint8Array(n);
  const shift = 2 * (taps - 1); // kernel sum 2^(taps−1) per axis
  const half = 1 << (shift - 1);
  const ro = (k: number, y: number) => {
    const yy = y + k;
    return (yy < 0 ? 0 : yy >= h ? h - 1 : yy) * w;
  };
  for (let y = 0; y < h; y++) {
    const b = y * w;
    if (taps === 5) {
      const a0 = ro(-2, y);
      const a1 = ro(-1, y);
      const a3 = ro(1, y);
      const a4 = ro(2, y);
      for (let x = 0; x < w; x++) {
        out[b + x] = (H[a0 + x] + H[a4 + x] + 4 * (H[a1 + x] + H[a3 + x]) + 6 * H[b + x] + half) >> shift;
      }
    } else if (taps === 7) {
      const a0 = ro(-3, y);
      const a1 = ro(-2, y);
      const a2 = ro(-1, y);
      const a4 = ro(1, y);
      const a5 = ro(2, y);
      const a6 = ro(3, y);
      for (let x = 0; x < w; x++) {
        out[b + x] =
          (H[a0 + x] + H[a6 + x] + 6 * (H[a1 + x] + H[a5 + x]) + 15 * (H[a2 + x] + H[a4 + x]) + 20 * H[b + x] + half) >>
          shift;
      }
    } else {
      const a0 = ro(-4, y);
      const a1 = ro(-3, y);
      const a2 = ro(-2, y);
      const a3 = ro(-1, y);
      const a5 = ro(1, y);
      const a6 = ro(2, y);
      const a7 = ro(3, y);
      const a8 = ro(4, y);
      for (let x = 0; x < w; x++) {
        out[b + x] =
          (H[a0 + x] +
            H[a8 + x] +
            8 * (H[a1 + x] + H[a7 + x]) +
            28 * (H[a2 + x] + H[a6 + x]) +
            56 * (H[a3 + x] + H[a5 + x]) +
            70 * H[b + x] +
            half) >>
          shift;
      }
    }
  }
  return out;
}

/** Gaussian-like blur picking the fast binomial kernel when σ is close to 1.0 / 1.22 / 1.41. */
export function smooth8(src: Uint8Array, w: number, h: number, sigma: number): Uint8Array {
  if (sigma >= 0.85 && sigma < 1.11) return binomialBlur8(src, w, h, 5);
  if (sigma >= 1.11 && sigma < 1.32) return binomialBlur8(src, w, h, 7);
  if (sigma >= 1.32 && sigma < 1.75) return binomialBlur8(src, w, h, 9);
  return blur8(src, w, h, sigma);
}

/** Local min and max over a (2r+1)² window (O(1) per pixel for any r; edges replicated). */
export function minMax8(src: Uint8Array, w: number, h: number, r: number): { lo: Uint8Array; hi: Uint8Array } {
  return { lo: maxRect(src, w, h, r, r, true), hi: maxRect(src, w, h, r, r) };
}

/**
 * Box-average downscale of a Uint8 plane by an integer factor f (partial blocks at the right /
 * bottom edge average what they cover). Pair with `upsample8(…, 1 / f, 1 / f)`.
 */
export function boxDown8(src: Uint8Array, w: number, h: number, f: number): { data: Uint8Array; sw: number; sh: number } {
  const sw = Math.ceil(w / f);
  const sh = Math.ceil(h / f);
  const out = new Uint8Array(sw * sh);
  if (f === 2) {
    // (a missing last column / row repeats the one before: the mean of what the block covers)
    for (let y = 0, o = 0; y < sh; y++, o += sw) {
      const a = 2 * y * w;
      const b = 2 * y + 1 < h ? a + w : a;
      for (let x = 0, i = 0; x < w >> 1; x++, i += 2) out[o + x] = (src[a + i] + src[a + i + 1] + src[b + i] + src[b + i + 1] + 2) >> 2;
      if (w & 1) out[o + sw - 1] = (src[a + w - 1] + src[b + w - 1] + 1) >> 1;
    }
    return { data: out, sw, sh };
  }
  const acc = new Uint32Array(sw);
  const colOf = new Int32Array(w);
  for (let x = 0; x < w; x++) colOf[x] = (x / f) | 0;
  for (let by = 0; by < sh; by++) {
    acc.fill(0);
    const y0 = by * f;
    const y1 = Math.min(h, y0 + f);
    for (let y = y0; y < y1; y++) {
      const b = y * w;
      for (let x = 0; x < w; x++) acc[colOf[x]] += src[b + x];
    }
    const rows = y1 - y0;
    const o = by * sw;
    for (let bx = 0; bx < sw; bx++) {
      const cols = Math.min(w, (bx + 1) * f) - bx * f;
      out[o + bx] = (acc[bx] + ((rows * cols) >> 1)) / (rows * cols);
    }
  }
  return { data: out, sw, sh };
}

/**
 * Bilinear upsampling of a small Uint8 plane (sw × sh, pixel centres aligned) to w × h, 8-bit
 * fixed-point weights, row by row: for soft full-resolution masks from low-resolution analysis.
 */
export class Upsampler {
  private readonly small: Uint8Array;
  private readonly sw: number;
  private readonly sh: number;
  private readonly sy: number;
  private readonly x0: Int32Array;
  private readonly x1: Int32Array;
  private readonly fx: Int32Array;
  /** The two grid rows around the current row, interpolated (× 256). */
  private readonly line: Int32Array;

  constructor(small: Uint8Array, sw: number, sh: number, w: number, h: number, sx = sw / w, sy = sh / h) {
    this.small = small;
    this.sw = sw;
    this.sh = sh;
    this.sy = sy;
    this.x0 = new Int32Array(w);
    this.x1 = new Int32Array(w);
    this.fx = new Int32Array(w);
    this.line = new Int32Array(sw);
    for (let x = 0; x < w; x++) {
      const u = Math.min(sw - 1, Math.max(0, (x + 0.5) * sx - 0.5));
      const i = Math.floor(u);
      this.x0[x] = i;
      this.x1[x] = Math.min(sw - 1, i + 1);
      this.fx[x] = Math.round((u - i) * 256);
    }
  }

  /** Columns a … b − 1 of row y to `out` (column a at out[at + a]); false when they are all 0. */
  row(y: number, a: number, b: number, out: Uint8Array, at = 0): boolean {
    const { small, sw, sh, x0, x1, fx, line } = this;
    const v = Math.min(sh - 1, Math.max(0, (y + 0.5) * this.sy - 0.5));
    const j = Math.floor(v);
    const fy = Math.round((v - j) * 256);
    const top = j * sw;
    const bot = Math.min(sh - 1, j + 1) * sw;
    let any = 0;
    for (let i = x0[a], e = x1[b - 1]; i <= e; i++) any |= line[i] = small[top + i] * (256 - fy) + small[bot + i] * fy;
    if (!any) {
      out.fill(0, at + a, at + b);
      return false;
    }
    for (let x = a; x < b; x++) {
      const l = line[x0[x]];
      out[at + x] = (l * 256 + Math.imul(line[x1[x]] - l, fx[x]) + 32768) >> 16;
    }
    return true;
  }
}

/** The whole plane upsampled (see `Upsampler`). */
export function upsample8(small: Uint8Array, sw: number, sh: number, w: number, h: number, sx = sw / w, sy = sh / h): Uint8Array {
  const up = new Upsampler(small, sw, sh, w, h, sx, sy);
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) up.row(y, 0, w, out, y * w);
  return out;
}

/** Three-box Gaussian approximation on a Uint8 plane → Float32 (O(1) per pixel). */
export function gaussFromBoxes(src: ArrayLike<number>, w: number, h: number, sigma: number): Float32Array {
  const nBoxes = 3;
  const wIdeal = Math.sqrt((12 * sigma * sigma) / nBoxes + 1);
  let wl = Math.floor(wIdeal);
  if (wl % 2 === 0) wl--;
  const wu = wl + 2;
  const m = Math.round((12 * sigma * sigma - nBoxes * wl * wl - 4 * nBoxes * wl - 3 * nBoxes) / (-4 * wl - 4));
  let cur: ArrayLike<number> = src;
  for (let i = 0; i < nBoxes; i++) cur = boxBlur(cur, w, h, ((i < m ? wl : wu) - 1) / 2);
  return cur as Float32Array;
}
