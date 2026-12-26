/**
 * The white of a photographed screen. Its red, green and blue dots lie side by side, and so do the places where a photo
 * of it is lightest in red, in green and in blue: a fine coloured pattern, a few cells of the paper model wide. The
 * closing behind the model follows the lightest of every channel by itself, up to a white that the paper has nowhere, and
 * divided by it the paper comes out pale green: half of a camera's pixels are green, so green swings least.
 *
 * `usualWhite` gives the model the colour most of the paper has and leaves its light (looks reckon with that). What is
 * printed as finely, the pattern of a certificate or squared paper, has to keep its colour. It gives itself away: ink takes
 * light from all channels in the same place, while the pattern of a screen moves on from red to blue.
 */
import { boxBlur } from "./channel.ts";
import { upsamplePlane } from "./resample.ts";

/** The page is looked at in so many places across and down; it takes so many cells of bare paper to tell what is usual in one. */
const PLACES = 20;
const CELLS = 100;
/** Bare paper has at least so much of the light of the model: ink and its soft rims have less. */
const BARE = 0.85;
/** Its ratios to the model are counted in so many classes, from 0.7 to 1.3. */
const CLASSES = 200;
const CLASS = 0.6 / CLASSES;
/** So much (of the light) the channels of the usual paper differ from each other where the model has a wrong colour; of less, nothing is taken off up to the first. */
const TINTED = [4 / 255, 6 / 255];
/** … and so much green is ahead of the others. */
const GREEN = 2 / 255;
/** A screen: the share of such places, the share of the page that is paper (a card with a fine pattern is mostly printed), and how far red and blue lie apart there (`apart`). */
const MANY = 0.25;
const PAGE = 0.75;
const APART = 0.006;
/** Most that a channel of the model is moved. */
const MOST = 0.12;

/**
 * Corrects the model (`planes`, w × h) of a photographed screen. Returns how much darker than white, of 255, the pattern makes
 * its paper in one channel or another; 0 when it is no screen, and then nothing has changed.
 */
export function usualWhite(px: Int32Array, paper: Uint8Array, tints: Uint8Array | null, paperFraction: number, planes: readonly [Float32Array, Float32Array, Float32Array], w: number, h: number): number {
  if (paperFraction < PAGE) return 0;
  const [r, g, b] = planes;
  const n = PLACES * PLACES;
  const hist = new Int32Array(3 * n * CLASSES);
  const cells = new Int32Array(n);
  for (let y = 0, i = 0; y < h; y++) {
    const row = Math.floor((y * PLACES) / h) * PLACES;
    for (let x = 0; x < w; x++, i++) {
      if (!paper[i] || tints?.[i] || !isBare(px[i], r[i], g[i], b[i])) continue;
      const k = row + (((x * PLACES) / w) | 0);
      const at = 3 * k * CLASSES;
      const p = px[i];
      cells[k]++;
      count(hist, at, (p & 255) / r[i]);
      count(hist, at + CLASSES, ((p >>> 8) & 255) / g[i]);
      count(hist, at + 2 * CLASSES, ((p >>> 16) & 255) / b[i]);
    }
  }
  const factors = planes.map(() => new Float32Array(n).fill(1));
  const green: number[] = [];
  const depths: number[] = [];
  for (let k = 0; k < n; k++) {
    if (cells[k] < CELLS) continue;
    const usual = [0, 1, 2].map((c) => median(hist, (3 * k + c) * CLASSES));
    const [most, least] = [Math.max(...usual), Math.min(...usual)];
    depths.push(255 * (1 - least));
    if (most - least <= TINTED[0]) continue;
    if (usual[1] - Math.max(usual[0], usual[2]) >= GREEN) green.push(k);
    const light = 0.299 * usual[0] + 0.587 * usual[1] + 0.114 * usual[2];
    const share = Math.min(1, (most - least - TINTED[0]) / (TINTED[1] - TINTED[0]));
    usual.forEach((v, c) => (factors[c][k] = 1 + share * Math.min(MOST, Math.max(-MOST, v / light - 1))));
  }
  if (green.length < MANY * depths.length || !depths.length || middle(shifts(green, px, paper, tints, planes, w, h)) < APART) return 0;

  // (a place that cannot tell is like those around it)
  const say = Float32Array.from(cells, (c) => (c < CELLS ? 0 : c));
  const around = boxBlur(say, PLACES, PLACES, 1);
  factors.forEach((f, c) => {
    const sum = boxBlur(f.map((v, k) => (v - 1) * say[k]), PLACES, PLACES, 1);
    const by = upsamplePlane(sum.map((v, k) => 1 + v / Math.max(1, around[k])), PLACES, PLACES, w, h);
    const plane = planes[c];
    for (let i = 0; i < plane.length; i++) plane[i] *= by[i];
  });
  return Math.min(255 * MOST, middle(depths));
}

/** Is a cell (packed pixel) as light as paper with this model? */
const isBare = (p: number, r: number, g: number, b: number): boolean =>
  0.299 * (p & 255) + 0.587 * ((p >>> 8) & 255) + 0.114 * ((p >>> 16) & 255) >= BARE * (0.299 * r + 0.587 * g + 0.114 * b);

function count(hist: Int32Array, at: number, ratio: number): void {
  const q = ((ratio - 0.7) / CLASS) | 0;
  if (q >= 0 && q < CLASSES) hist[at + q]++;
}

/** Median of the ratios counted from `at` on. */
function median(hist: Int32Array, at: number): number {
  let all = 0;
  for (let q = 0; q < CLASSES; q++) all += hist[at + q];
  let q = 0;
  let below = 0;
  while (q < CLASSES - 1 && below + hist[at + q] < all / 2) below += hist[at + q++];
  return 0.7 + CLASS * (q + (all / 2 - below) / Math.max(1, hist[at + q]));
}

const middle = (v: number[]): number => v.sort((p, q) => p - q)[v.length >> 1];

/** How far apart red and blue lie in each of the given places. */
function shifts(places: readonly number[], px: Int32Array, paper: Uint8Array, tints: Uint8Array | null, [r, g, b]: readonly [Float32Array, Float32Array, Float32Array], w: number, h: number): number[] {
  const red = new Float32Array(w * h); // (0: not bare)
  const blue = new Float32Array(w * h);
  for (let i = 0; i < red.length; i++) {
    if (!paper[i] || tints?.[i] || !isBare(px[i], r[i], g[i], b[i])) continue;
    red[i] = (px[i] & 255) / r[i];
    blue[i] = ((px[i] >>> 16) & 255) / b[i];
  }
  return places.map((k) => {
    const [x, y] = [k % PLACES, Math.floor(k / PLACES)];
    return apart(red, blue, w, Math.max(1, Math.ceil((x * w) / PLACES)), Math.max(1, Math.ceil((y * h) / PLACES)), Math.min(w - 1, Math.ceil(((x + 1) * w) / PLACES)), Math.min(h - 1, Math.ceil(((y + 1) * h) / PLACES)));
  });
}

/**
 * How far apart the patterns of red and blue lie in cells x0 … x1 − 1 of rows y0 … y1 − 1: the correlation of red with the
 * rise of blue from the cell before to the cell after, squared, across and down together, less what chance makes of so few
 * cells. Where both are dark in the same cells blue rises as much before as after them: 0.
 */
function apart(red: Float32Array, blue: Float32Array, w: number, x0: number, y0: number, x1: number, y1: number): number {
  let sum = 0;
  for (const step of [1, w]) {
    let [n, v, vv, e, ee, ve] = [0, 0, 0, 0, 0, 0];
    for (let y = y0; y < y1; y++) {
      for (let i = y * w + x0, end = y * w + x1; i < end; i++) {
        if (!red[i] || !red[i - step] || !red[i + step]) continue;
        const rise = blue[i + step] - blue[i - step];
        n++;
        v += red[i];
        vv += red[i] * red[i];
        e += rise;
        ee += rise * rise;
        ve += red[i] * rise;
      }
    }
    if (n < 2) continue;
    const both = ve - (v * e) / n;
    sum += (both * both) / Math.max(1e-9, (vv - (v * v) / n) * (ee - (e * e) / n)) - 1 / n;
  }
  return sum;
}
