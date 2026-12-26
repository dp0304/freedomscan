/**
 * Text recognition: line boxes → text (PP-OCRv6 recognizer, CTC decoding).
 *
 * Lines are sampled straight from the page at the network's 48 px height (upright, tall boxes
 * turned by 90° counter-clockwise like the training data), sorted by width and run in batches.
 * CTC time steps are 8 px wide, which also places every character on the page. The functions here
 * are the reference for native runtimes: `lineWidth`, `lineBatch` (sampling, normalization) and
 * `decodeCtc` (what the returned ids and steps mean).
 */
import { resize, type RgbaImage } from "@freedomscan/imaging";
import { dist } from "./geometry.ts";
import type { ArgmaxOutput, LineTokens, Tensor, TextQuad } from "./types.ts";

export const LINE_HEIGHT = 48;
/** Network pixels per output step. */
export const STEP = 8;
/** Longest line, px at 48 px height (≈ 66 em). Longer lines are squeezed. */
export const MAX_LINE_WIDTH = 3200;
/** Pads never cost much: lines are sorted by width, and a batch holds at most this many pixels. */
const MAX_BATCH_PIXELS = LINE_HEIGHT * 1280 * 8;
const MAX_BATCH = 8;
/** Boxes this much taller than wide are read top to bottom. */
export const VERTICAL_RATIO = 1.5;

/** (v/255 − 0.5) / 0.5 */
const NORM = Float32Array.from({ length: 256 }, (_, v) => v / 127.5 - 1);

/** Page and its half, quarter … sizes, built on demand: large print is sampled from a smaller one. */
export class Pyramid {
  private readonly levels: RgbaImage[];
  constructor(img: RgbaImage) {
    this.levels = [img];
  }
  /** Level whose pixels are at most `maxStep` page pixels per output pixel apart. */
  forStep(step: number, maxStep = 1.6): { img: RgbaImage; scale: number } {
    let k = 0;
    while (step / 2 ** k > maxStep && k < 5) k++;
    for (let i = this.levels.length; i <= k; i++) {
      const prev = this.levels[i - 1]!;
      if (prev.width < 64 || prev.height < 64) {
        k = i - 1;
        break;
      }
      this.levels.push(resize(prev, Math.max(1, prev.width >> 1), Math.max(1, prev.height >> 1)));
    }
    const img = this.levels[k]!;
    return { img, scale: img.width / this.levels[0]!.width };
  }
}

const made = new WeakMap<RgbaImage, Pyramid>();
/** The sizes of a picture, made once for all who look at it. */
export function pyramidOf(img: RgbaImage): Pyramid {
  const known = made.get(img) ?? new Pyramid(img);
  made.set(img, known);
  return known;
}

/** A line to read: corners in sampling order (reading direction along the first edge). */
export interface LineCrop {
  sample: TextQuad;
  /** Width at 48 px height, px. */
  width: number;
}

/** Width of a sampling quad at 48 px height, px. */
export function lineWidth(sample: TextQuad): number {
  const len = dist(sample[0], sample[1]);
  const thick = dist(sample[0], sample[3]);
  return Math.max(STEP, Math.min(MAX_LINE_WIDTH, Math.ceil((LINE_HEIGHT * len) / Math.max(thick, 1))));
}

/** `flip`: read the box upside down. `vertical`: which way it is read, when its shape does not tell. */
export function lineCrop(quad: TextQuad, flip = false, vertical = dist(quad[0], quad[3]) >= dist(quad[0], quad[1]) * VERTICAL_RATIO): LineCrop & { vertical: boolean } {
  let sample: TextQuad = vertical ? [quad[1], quad[2], quad[3], quad[0]] : quad;
  if (flip) sample = [sample[2], sample[3], sample[0], sample[1]];
  return { sample, width: lineWidth(sample), vertical };
}

/** Group lines of similar width into batches. `items` are indices into `widths`; `width` is padded. */
export function lineBatches(widths: readonly number[]): { items: number[]; width: number }[] {
  const order = widths.map((_, i) => i).sort((a, b) => widths[a]! - widths[b]!);
  const out: { items: number[]; width: number }[] = [];
  for (let s = 0; s < order.length; ) {
    let e = s + 1;
    // Widths only grow along `order`, so the last line decides the padded width.
    while (e < order.length && e - s < MAX_BATCH && (e - s + 1) * LINE_HEIGHT * widths[order[e]!]! <= MAX_BATCH_PIXELS) e++;
    out.push({ items: order.slice(s, e), width: Math.ceil(widths[order[e - 1]!]! / STEP) * STEP });
    s = e;
  }
  return out;
}

/** Sample lines into one [n, 3, 48, padWidth] tensor (B, G, R planes; padding is mid grey). */
export function lineBatch(page: Pyramid, crops: readonly LineCrop[], padWidth: number): Tensor {
  const n = crops.length;
  const plane = LINE_HEIGHT * padWidth;
  const data = new Float32Array(n * 3 * plane);
  for (let i = 0; i < n; i++) {
    const { sample: q, width } = crops[i]!;
    const step = dist(q[0], q[3]) / LINE_HEIGHT;
    const { img, scale } = page.forStep(step);
    const { width: W, height: H, data: d } = img;
    const ox = q[0].x * scale - 0.5;
    const oy = q[0].y * scale - 0.5;
    const ux = ((q[1].x - q[0].x) * scale) / width;
    const uy = ((q[1].y - q[0].y) * scale) / width;
    const vx = ((q[3].x - q[0].x) * scale) / LINE_HEIGHT;
    const vy = ((q[3].y - q[0].y) * scale) / LINE_HEIGHT;
    const base = i * 3 * plane;
    for (let y = 0; y < LINE_HEIGHT; y++) {
      const o = base + y * padWidth;
      const rx = ox + vx * (y + 0.5) + ux * 0.5;
      const ry = oy + vy * (y + 0.5) + uy * 0.5;
      for (let x = 0; x < width; x++) {
        let fx = rx + ux * x;
        let fy = ry + uy * x;
        fx = fx < 0 ? 0 : fx > W - 1 ? W - 1 : fx;
        fy = fy < 0 ? 0 : fy > H - 1 ? H - 1 : fy;
        const x0 = fx | 0;
        const y0 = fy | 0;
        const ax = fx - x0;
        const ay = fy - y0;
        const p = (y0 * W + x0) * 4;
        const dx = x0 + 1 < W ? 4 : 0;
        const dy = y0 + 1 < H ? W * 4 : 0;
        const w00 = (1 - ax) * (1 - ay);
        const w01 = ax * (1 - ay);
        const w10 = (1 - ax) * ay;
        const w11 = ax * ay;
        const r = d[p]! * w00 + d[p + dx]! * w01 + d[p + dy]! * w10 + d[p + dy + dx]! * w11;
        const g = d[p + 1]! * w00 + d[p + dx + 1]! * w01 + d[p + dy + 1]! * w10 + d[p + dy + dx + 1]! * w11;
        const b = d[p + 2]! * w00 + d[p + dx + 2]! * w01 + d[p + dy + 2]! * w10 + d[p + dy + dx + 2]! * w11;
        data[o + x] = NORM[(b + 0.5) | 0]!;
        data[o + plane + x] = NORM[(g + 0.5) | 0]!;
        data[o + 2 * plane + x] = NORM[(r + 0.5) | 0]!;
      }
    }
  }
  return { data, dims: [n, 3, LINE_HEIGHT, padWidth] };
}

/** Arg-max over the last axis in JS (runtimes without a native reduction). */
export function argmaxLastAxis(t: Tensor): ArgmaxOutput {
  const c = t.dims[t.dims.length - 1]!;
  const n = t.data.length / c;
  const ids = new Int32Array(n);
  const probs = new Float32Array(n);
  const d = t.data;
  for (let i = 0; i < n; i++) {
    let o = i * c;
    const end = o + c;
    let best = 0;
    let v = d[o]!;
    for (let k = 1, p = o + 1; p < end; p++, k++) {
      if (d[p]! > v) {
        v = d[p]!;
        best = k;
      }
    }
    ids[i] = best;
    probs[i] = v;
    o = end;
  }
  return { ids, probs, dims: t.dims.slice(0, -1) };
}

const CJK = /[\u2e80-\u9fff\uf900-\ufaff\uff00-\uff60\uffe0-\uffe6\u3000-\u30ff]/;

/** A line of a passport's or an identity card's machine-readable zone: widely spaced, but it has no blanks. */
const isMachineReadable = (text: string): boolean => {
  const solid = text.replaceAll(" ", "");
  return solid.length >= 28 && /^[A-Z0-9<]+$/.test(solid) && solid.split("<").length > 3;
};

/** One decoded line: characters with their extent (fractions of the line). */
export interface Decoded {
  text: string;
  confidence: number;
  /** start, end per character */
  spans: number[];
  scores: number[];
}

/**
 * Greedy CTC: collapse repeats, drop blanks (id 0). `charset[0]` is the blank. `lineWidth` is the
 * sampled width in network px (the last step may be cut off).
 */
export function decodeCtc(tokens: LineTokens, charset: readonly string[], lineWidth = tokens.steps * STEP): Decoded {
  const { ids, probs, at } = tokens;
  const picks: { text: string; from: number; to: number; score: number }[] = [];
  let prevId = 0;
  let prevStep = -2;
  for (let i = 0; i < ids.length; i++) {
    const id = ids[i]!;
    const step = at ? at[i]! : i;
    if (id === 0) {
      prevId = 0;
      continue;
    }
    const last = picks[picks.length - 1];
    if (last && id === prevId && step - prevStep <= 1) {
      last.to = step;
      last.score = Math.max(last.score, probs[i]!);
    } else picks.push({ text: charset[id] ?? "", from: step, to: step, score: probs[i]! });
    prevId = id;
    prevStep = step;
  }
  let visible = picks.filter((p) => p.text !== "");
  if (isMachineReadable(visible.map((p) => p.text).join(""))) visible = visible.filter((p) => p.text !== " ");
  // Trim spaces at the ends; keep single spaces inside.
  let a = 0;
  let b = visible.length;
  while (a < b && visible[a]!.text === " ") a++;
  while (b > a && visible[b - 1]!.text === " ") b--;
  const kept = visible.slice(a, b);
  const em = LINE_HEIGHT / lineWidth;
  const center = (p: (typeof kept)[number]) => (((p.from + p.to) / 2 + 0.5) * STEP) / lineWidth;
  const round = (v: number) => Math.round(v * 1e4) / 1e4;
  const spans: number[] = [];
  const scores: number[] = [];
  let sum = 0;
  let n = 0;
  kept.forEach((p, i) => {
    const c = center(p);
    const half = (CJK.test(p.text) ? 0.55 : 0.32) * em;
    const left = i > 0 ? (center(kept[i - 1]!) + c) / 2 : 0;
    const right = i + 1 < kept.length ? (c + center(kept[i + 1]!)) / 2 : 1;
    spans.push(round(Math.max(0, left, c - half)), round(Math.min(1, right, c + half)));
    scores.push(Math.round(p.score * 1e3) / 1e3);
    if (p.text !== " ") {
      sum += p.score;
      n++;
    }
  });
  return { text: kept.map((p) => p.text).join(""), confidence: n ? sum / n : 0, spans, scores };
}
