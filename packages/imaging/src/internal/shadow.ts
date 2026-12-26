/**
 * Nothing grows across the hard edge of a shadow (the phone over the page, in the sun): for the paper model it is as good as the
 * edge of a printed box. But a shadow comes in from the rim of the page, and
 *
 *  - its edge is soft. Neither the sun nor a lamp is a point, and what is a hand's breadth above the page throws an edge of a
 *    millimetre; that of a printed area is as sharp as the print beside it.
 *  - there is one paper in it, under one light, which takes the same share of red, green and blue everywhere. A photograph has
 *    many colours.
 *  - the page goes on in it: black print is darker in it by as much as the paper is, and runs through its edge. In a printed box it
 *    is as black as anywhere, and keeps its distance from the edge.
 *
 * What light is left has the colour of the page, or lies between that of a window (blue) and that of a lamp (orange). A shadow with a
 * colour of its own has to have a soft edge. In doubt it is printed: rather a shadow that stays than a coloured box that vanishes.
 */
import type { RgbaImage } from "../types.ts";
import { inRows, ROWS } from "./photograph.ts";
import type { DownscaleCells } from "./resample.ts";
import { imax, imin } from "./util.ts";

/** The paper model while the paper grows: planes with a frame of one cell around w × h cells. */
export interface Growth {
  w: number;
  h: number;
  /** The picture closed over its print (packed), and the luma of that. */
  C: Int32Array;
  L: Float32Array;
  /** 0 no paper, 1 paper, 2 looks like paper, but nothing has grown there. */
  state: Uint8Array;
  /** The rest without the frame. At most half of the surroundings is print; the picture and the closed one; what a cell covers of the photo. */
  sparse: Uint8Array;
  px: Int32Array;
  closed: Int32Array;
  cells: DownscaleCells;
  /** Colour of the paper, and the luma from which on something may be paper. */
  level: readonly [number, number, number];
  least: number;
}

/** It covers so much of the page, and reaches its rim along so many cells. */
const SIZE = 0.015;
const RIM = 0.04;
/** Of a page that lies in the shadow at least so much is in the light; more than this, and there need not be rows of print. */
const LEAST_LIT = 0.05;
const MOSTLY_LIT = 0.35;
/** Light of the page's own colour: at least so much of it is left, at least that when no print tells, and at most that; its colour differs by no more than GREY, and there is so much print, but no more than in other places. */
const GREY_LIGHT = [0.12, 0.25, 0.92];
const GREY = 0.08;
const INK = [0.004, 0.2];
/** Light with a colour of its own: so much of it is left; blue is to red at most so many times what it is beside it, or red to blue (more, and it is a finger); green lies between them, or that near. */
const OWN_LIGHT = [0.15, 0.8];
const BLUISH = 1.65;
const WARM = 1.2;
const BETWEEN = 0.05;
/** One paper under one light: what has the luma that most of it has (from, to) and its blue ÷ red, or that near. At least so much of what is dark there is like that; of a photograph it is less. */
const ALIKE = [0.72, 1.25];
const SAME_HUE = 0.1;
const ONE = 0.7;
/** The edge is so many times as wide as those of the print: that of a shadow; that of a shadow if print runs through it; less, that of a printed area (from 0.7 to 1.5 in pictures of 1000 pixels and more). */
const SOFT = 1.8;
const SOFTER = 1.6;
const SHARP = 1.5;
/** With fewer pixels to a cell that cannot be told. */
const PIXELS = 1.4;
/** Print runs through the edge in at least so many places. */
const THROUGH = 3;
/** It may be a printed box if so much of its outline runs along the upright box around it. */
const BOXED = 0.5;
/** So many cells to both sides of the edge there may be to the full light and the full shadow. */
const REACH = 16;

const middle = (v: number[]): number => v.sort((a, b) => a - b)[v.length >> 1];
const channels = (p: number): [number, number, number] => [p & 255, (p >>> 8) & 255, (p >>> 16) & 255];

/** Marks the cells of shadows as paper (1), and returns them (without the frame), shadow by shadow. */
export function underShadow(g: Growth, img: RgbaImage): number[][] {
  const { w, h, L, state, px, closed } = g;
  const W = w + 2;
  const paper: number[] = [];
  for (let y = 1; y <= h; y++) for (let j = y * W + 1, e = j + w; j < e; j++) if (state[j] === 1) paper.push(j);
  // Dark on hardly any paper is a picture, unless there are rows of print all over it.
  const few = paper.length < MOSTLY_LIT * w * h;
  if (few && (paper.length < LEAST_LIT * w * h || inRows(px, closed, w, h) < ROWS)) return [];
  const found: number[][] = [];
  const take = ({ cells }: Region): void => {
    for (const j of cells) state[j] = 1;
    found.push(cells.map((j) => (((j / W) | 0) - 1) * w + (j % W) - 1));
  };
  // By its soft edge, whatever the colour of its light.
  if (img.width >= PIXELS * w) for (const dark of regions(g, ownLight(g))) {
    for (const r of onePaper(g, dark)) {
      const edge = edgeOf(g, r);
      if (!edge || edge.light < OWN_LIGHT[0] || edge.light > OWN_LIGHT[1] || !ofALight(...edge.left, BETWEEN)) continue;
      const runs = edge.through >= THROUGH;
      if ((!runs && boxed(g, r)) || !(softness(g, img, r, edge) >= (runs ? SOFTER : SOFT))) continue;
      // (its edge is paper, too)
      for (const { dark: from, lit, step } of edge.ways) for (let j = from + step; j !== lit; j += step) if (L[j] >= L[from] && L[j] <= L[lit]) state[j] = 1;
      take(r);
    }
  }
  // By the print in it, if its light has the colour of the page.
  let outside: Print | null = null;
  for (const r of regions(g, state.map((s) => (s === 2 ? 1 : 0)))) {
    const light = greyLight(g, r);
    if (!light) continue;
    const inside = printIn(g, r.cells);
    if (inside.share > INK[1]) continue;
    outside ??= printIn(g, paper);
    const tells = Math.min(inside.share, outside.share) >= INK[0];
    const box = boxed(g, r);
    if (tells ? inside.black > (light + 0.1) * outside.black : few || light < GREY_LIGHT[1] || box) continue;
    // An edge as sharp as print is that of a printed area; of a shadow only if print runs through it, no paler inside against its ground.
    const edge = edgeOf(g, r);
    if (edge && softness(g, img, r, edge) < SHARP && (box || edge.through < THROUGH || darkest(g, r.cells) > PALER * darkest(g, paper))) continue;
    take(r);
  }
  return found;
}

interface Region {
  cells: number[];
  own: Uint8Array;
}

/**
 * The paper in a dark region: without the printed boxes that lie in the same shadow, and those in the light that touch it. None in
 * a photograph, where no colour is that of most of it.
 */
function* onePaper(g: Growth, { cells }: Region): Generator<Region> {
  const { C, L } = g;
  const hue = (j: number): number => ((C[j] >>> 16) & 255) / imax(1, C[j] & 255);
  // The most frequent luma and hue, counted in classes of 6 % (100 × 60, from 1 and from 1/6).
  const classes = new Int32Array(6000);
  for (const j of cells) classes[60 * imin(98, imax(1, Math.round(Math.log(L[j]) / 0.06))) + imin(58, imax(1, 30 + Math.round(Math.log(hue(j)) / 0.06)))]++;
  let [most, peak] = [0, 0];
  for (let k = 61; k < 5939; k++) {
    let sum = 0;
    for (const q of [k - 60, k, k + 60]) sum += classes[q - 1] + classes[q] + classes[q + 1];
    if (sum > most) (most = sum), (peak = k);
  }
  const luma = Math.exp(0.06 * Math.floor(peak / 60));
  const tone = Math.exp(0.06 * ((peak % 60) - 30));
  const like = new Uint8Array(L.length);
  let [alike, dark] = [0, 0];
  for (const j of cells) {
    if (L[j] > ALIKE[1] * luma) continue;
    dark++;
    if (L[j] >= ALIKE[0] * luma && Math.abs(hue(j) / tone - 1) <= SAME_HUE) (like[j] = 1), alike++;
  }
  if (alike >= ONE * dark) yield* regions(g, like);
}

/** Connected cells for which `is` holds, of the size of a shadow and at the rim of the page. */
function* regions({ w, h }: Growth, is: Uint8Array): Generator<Region> {
  const W = w + 2;
  const seen = new Uint8Array(is.length);
  for (let y0 = 1; y0 <= h; y0++) {
    for (let x0 = 1; x0 <= w; x0++) {
      const first = y0 * W + x0;
      if (!is[first] || seen[first]) continue;
      const cells = [first];
      seen[first] = 1;
      let rim = 0;
      for (let k = 0; k < cells.length; k++) {
        const j = cells[k];
        const [x, y] = [j % W, (j / W) | 0];
        if (x === 4 || y === 4 || x === w - 3 || y === h - 3) rim++;
        for (const n of [j - 1, j + 1, j - W, j + W]) if (is[n] && !seen[n]) (seen[n] = 1), cells.push(n);
      }
      if (cells.length < SIZE * w * h || rim < RIM * (w + h)) continue;
      const own = new Uint8Array(is.length);
      for (const j of cells) own[j] = 1;
      yield { cells, own };
    }
  }
}

/** What is left of the light in a region, from five cells inside its edge to the first paper outside; 0 if it has another colour there. */
function greyLight({ w, h, C, L, state }: Growth, { cells, own }: Region): number {
  const W = w + 2;
  const lights: number[] = [];
  const hues: number[] = [];
  for (const j of cells) {
    if (own[j - 1] && own[j + 1] && own[j - W] && own[j + W]) continue;
    const [x, y] = [j % W, (j / W) | 0];
    for (const [d, room] of [[-1, x - 1], [1, w - x], [-W, y - 1], [W, h - y]]) {
      if (room < 9 || own[j + d]) continue;
      let out = 0;
      for (let k = 9; k >= 2; k--) if (state[j + k * d] === 1) out = j + k * d;
      const inn = j - 5 * d;
      if (!out || !own[inn]) continue;
      const [a, b] = [channels(C[inn]), channels(C[out])];
      lights.push(L[inn] / L[out]);
      hues.push(Math.hypot(a[0] / L[inn] - b[0] / L[out], a[2] / L[inn] - b[2] / L[out]));
    }
  }
  if (lights.length < 24) return 0;
  const light = middle(lights);
  return light < GREY_LIGHT[0] || light > GREY_LIGHT[2] || middle(hues) > GREY ? 0 : light;
}

interface Print {
  black: number;
  share: number;
}

/** How black the print is: the darkest tenth of what is clearly darker than its surroundings; and how much of it there is. */
function printIn({ w, L, px }: Growth, cells: readonly number[]): Print {
  const W = w + 2;
  const hist = new Int32Array(256);
  let ink = 0;
  for (const j of cells) {
    const [r, green, b] = channels(px[(((j / W) | 0) - 1) * w + (j % W) - 1]);
    const l = 0.299 * r + 0.587 * green + 0.114 * b;
    if (l >= 0.7 * L[j]) continue;
    ink++;
    hist[l | 0]++;
  }
  let black = 0;
  for (let sum = hist[0]; sum < 0.1 * ink && black < 255; ) sum += hist[++black];
  return { black, share: ink / Math.max(1, cells.length) };
}

/** Does the outline of a region, away from the rim of the page, run along the upright box around it? */
function boxed({ w, h }: Growth, { cells, own }: Region): boolean {
  const W = w + 2;
  let [left, right, top, bottom] = [w, 1, h, 1];
  for (const j of cells) {
    const [x, y] = [j % W, (j / W) | 0];
    left = imin(left, x);
    right = imax(right, x);
    top = imin(top, y);
    bottom = imax(bottom, y);
  }
  let [along, all] = [0, 0];
  for (const j of cells) {
    const [x, y] = [j % W, (j / W) | 0];
    if (x < 5 || y < 5 || x > w - 4 || y > h - 4 || (own[j - 1] && own[j + 1] && own[j - W] && own[j + W])) continue;
    all++;
    if (x <= left + 2 || x >= right - 2 || y <= top + 2 || y >= bottom - 2) along++;
  }
  return along >= BOXED * all;
}

/** What may lie in a light with a colour of its own: what looks like paper, and what differs from it by no more than such a light makes. */
function ownLight({ w, h, C, L, state, sparse, level, least }: Growth): Uint8Array {
  const W = w + 2;
  const out = new Uint8Array(state.length);
  for (let y = 0, i = 0; y < h; y++) {
    for (let x = 0, j = (y + 1) * W + 1; x < w; x++, i++, j++) {
      if (state[j] === 2) out[j] = 1;
      else if (!state[j] && sparse[i] && L[j] >= least) {
        const c = C[j];
        out[j] = ofALight((c & 255) / level[0], ((c >>> 8) & 255) / level[1], ((c >>> 16) & 255) / level[2], 2 * BETWEEN) ? 1 : 0;
      }
    }
  }
  return out;
}

/** Could the light of a window or a lamp leave so much of red, green and blue? `more`: give or take that. */
function ofALight(r: number, green: number, b: number, more: number): boolean {
  return b <= BLUISH * (1 + more) * r && r <= WARM * (1 + more) * b && green >= Math.min(r, b) * (1 - more) && green <= Math.max(r, b) * (1 + more);
}

interface Edge {
  /** Straight ways across it (`step` apart), each from a cell in the full shadow to one in the full light. */
  ways: { dark: number; lit: number; step: number }[];
  /** What is left of the light, and of red, green and blue. */
  light: number;
  left: [number, number, number];
  /** Places along it (10 × 10 cells) with print close to both ends of the way. */
  through: number;
}

/** Darkest pixel of a cell compared to the paper there: well below 1 on print. */
const print = ({ w, C, cells }: Growth, j: number): number => cells.darkest[(((j / (w + 2)) | 0) - 1) * w + (j % (w + 2)) - 1] / imax(1, (C[j] >>> 8) & 255);
const PRINT = 0.62;
/** Black on a dark ground is this much closer to it than to white. */
const PALER = 1.2;

/** … on the darkest tenth of the print in some cells. */
function darkest(g: Growth, cells: readonly number[]): number {
  const v = cells.map((j) => print(g, j)).filter((q) => q < PRINT);
  return v.length ? v.sort((a, b) => a - b)[Math.floor(0.1 * v.length)] : NaN;
}

/** The edge of a region against the paper beside it; null where there is hardly any. */
function edgeOf(g: Growth, { cells, own }: Region): Edge | null {
  const { w, h, C, L, state } = g;
  const W = w + 2;
  const ways: Edge["ways"] = [];
  const places = new Set<number>();
  const lights: number[] = [];
  const left: [number[], number[], number[]] = [[], [], []];
  for (const j of cells) {
    if (own[j - 1] && own[j + 1] && own[j - W] && own[j + W]) continue;
    const [x, y] = [j % W, (j / W) | 0];
    for (const [d, behind, ahead] of [[-1, w - x, x - 1], [1, x - 1, w - x], [-W, h - y, y - 1], [W, y - 1, h - y]]) {
      if (ahead < 4 || own[j + d]) continue;
      let k = 1;
      while (k <= imin(REACH, ahead) && state[j + k * d] !== 1) k++;
      if (k > imin(REACH, ahead)) continue;
      const out = j + k * d;
      let [low, high, deep, far] = [L[j], L[out], 0, 0];
      for (let i = 1; i <= imin(REACH, behind) && own[j - i * d]; i++) (deep = i), (low = Math.min(low, L[j - i * d]));
      for (let i = 1; i <= imin(REACH, ahead - k) && state[out + i * d] === 1; i++) (far = i), (high = Math.max(high, L[out + i * d]));
      if (deep < 3 || far < 2 || low > 0.95 * high) continue;
      const tenth = 0.1 * (high - low);
      let [a, b] = [0, 0];
      while (a < deep && L[j - a * d] > low + tenth) a++;
      while (b < far && L[out + b * d] < high - tenth) b++;
      const [dark, lit] = [j - a * d, out + b * d];
      ways.push({ dark, lit, step: d });
      lights.push(L[dark] / L[lit]);
      const [inn, beside] = [channels(C[dark]), channels(C[lit])];
      for (let c = 0; c < 3; c++) left[c].push(inn[c] / imax(1, beside[c]));
      let [here, there] = [false, false];
      for (let i = 0; i < 4; i++) {
        here ||= !!own[dark - i * d] && print(g, dark - i * d) < PRINT;
        there ||= state[lit + i * d] === 1 && print(g, lit + i * d) < PRINT;
      }
      if (here && there) places.add(((y / 10) | 0) * W + ((x / 10) | 0));
    }
  }
  return ways.length < 24 ? null : { ways, light: middle(lights), left: [middle(left[0]), middle(left[1]), middle(left[2])], through: places.size };
}

/**
 * How wide the edge of a region is, from a quarter to three quarters of its height, compared to the edges of the print on the page
 * (≈ 1 for a printed area). NaN when there is no print, or no place on the edge without any.
 */
function softness(g: Growth, img: RgbaImage, { own }: Region, { ways }: Edge): number {
  const { w, h, C, L, state, cells: { colEnd, rowEnd } } = g;
  const W = w + 2;
  const { width, height, data } = img;
  const green = (x: number, y: number): number => data[4 * (y * width + x) + 1];
  const from = (ends: Int32Array, k: number): number => (k ? ends[k - 1] : 0);
  /** The pixel in the middle of a cell. */
  const pixel = (j: number): [number, number] => {
    const [x, y] = [imin(w - 1, imax(0, (j % W) - 1)), imin(h - 1, imax(0, ((j / W) | 0) - 1))];
    return [(from(colEnd, x) + colEnd[x]) >> 1, (from(rowEnd, y) + rowEnd[y]) >> 1];
  };
  /** Pixels from a quarter to three quarters of the way up along `v`; NaN when it never gets there. */
  const rise = (v: readonly number[], low: number, high: number): number => {
    const three = low + 0.75 * (high - low);
    const one = low + 0.25 * (high - low);
    let k = 0;
    while (k < v.length && v[k] < three) k++;
    if (!k || k === v.length) return NaN;
    let i = k - 1;
    while (i > 0 && v[i] >= one) i--;
    return k - (v[k] - three) / Math.max(1e-6, v[k] - v[k - 1]) - i - (one - v[i]) / Math.max(1e-6, v[i + 1] - v[i]);
  };

  const edges: number[] = [];
  for (let c = 0, every = imax(1, Math.floor(ways.length / 400)); c < ways.length; c += every) {
    const { dark, lit, step } = ways[c];
    const mid = dark + (((lit - dark) / step) >> 1) * step;
    const [x, y] = [mid % W, (mid / W) | 0];
    if (x < 6 || y < 6 || x > w - 5 || y > h - 5) continue;
    // (the way is longer than the edge is wide unless it goes straight across)
    const [gx, gy] = [L[mid + 5] - L[mid - 5], L[mid + 5 * W] - L[mid - 5 * W]];
    const straight = Math.abs(step * step === 1 ? gx : gy) / Math.max(1e-6, Math.hypot(gx, gy));
    const [low, high] = [(C[dark] >>> 8) & 255, (C[lit] >>> 8) & 255];
    if (straight < 0.6 || high - low < 20) continue;
    const [[x0, y0], [x1, y1]] = [pixel(dark - 2 * step), pixel(lit + 2 * step)];
    const [sx, sy] = [Math.sign(x1 - x0), Math.sign(y1 - y0)];
    if (imin(x0, x1) < 1 || imin(y0, y1) < 1 || imax(x0, x1) > width - 2 || imax(y0, y1) > height - 2) continue;
    const line: number[] = [];
    let [top, clean] = [0, true];
    for (let k = 0, n = Math.abs(x1 - x0) + Math.abs(y1 - y0); k <= n && clean; k++) {
      const [u, v] = [x0 + k * sx, y0 + k * sy];
      line.push((green(u, v) + green(u + sy, v + sx) + green(u - sy, v - sx)) / 3);
      top = Math.max(top, line[k]);
      clean = line[k] > 0.75 * low && line[k] > top - 0.3 * (high - low); // no print on the way
    }
    const wide = clean ? rise(line, low, high) : NaN;
    if (wide > 0) edges.push(wide * straight);
  }
  if (edges.length < 12) return NaN;

  // The print: from the darkest pixel of a cell to the paper, the shortest way.
  const inked: number[] = [];
  for (let y = 1; y <= h; y++) for (let j = y * W + 1, e = j + w; j < e; j++) if ((state[j] === 1 || own[j]) && print(g, j) < 0.5) inked.push(j);
  const strokes: number[] = [];
  for (let c = 0, every = imax(1, Math.floor(inked.length / 600)); c < inked.length; c += every) {
    const [x, y] = [(inked[c] % W) - 1, ((inked[c] / W) | 0) - 1];
    let [bx, by, black] = [0, 0, 256];
    for (let v = from(rowEnd, y); v < rowEnd[y]; v++) for (let u = from(colEnd, x); u < colEnd[x]; u++) if (green(u, v) < black) (black = green(u, v)), (bx = u), (by = v);
    const white = (C[inked[c]] >>> 8) & 255;
    let best = Infinity;
    for (const [sx, sy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const line = [black];
      for (let k = 1; k <= 12; k++) {
        const [u, v] = [bx + k * sx, by + k * sy];
        if (u < 0 || v < 0 || u >= width || v >= height || green(u, v) < line[k - 1] - 0.15 * (white - black)) break;
        line.push(green(u, v));
      }
      const wide = rise(line, black, white);
      if (wide > 0) best = Math.min(best, wide);
    }
    if (best < Infinity) strokes.push(best);
  }
  return strokes.length < 30 ? NaN : middle(edges) / Math.max(0.5, middle(strokes));
}
