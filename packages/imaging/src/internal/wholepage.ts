/**
 * Is the picture the page already: a screenshot, a scan from another app, a page somebody cut
 * before? Then the outline that was found is a thing ON the page — a table, a portrait, a framed
 * block — and cutting along it would throw the rest of the page away.
 *
 * Told by three signs together: the rim of the picture is paper all the way round, there is print
 * outside the outline, and the outline is faint or has no perspective (what is printed on a page is
 * as straight as the page). A page photographed on a plain white table has the first sign, and
 * rarely another.
 */
import type { Quad } from "../types.ts";
import { histogram256, maxFilter } from "./channel.ts";
import { connectedRuns } from "./components.ts";
import { dist, interiorAngles, pointInConvex } from "./geometry.ts";

/** Pieces of the rim that are looked at, on every side. */
const PIECES = 14;

/** Is the rim of the picture smooth, light and of one tone, all the way round? `closed`: luma without letters and lines. */
export function isPaperRim(closed: Uint8Array, chroma: Uint8Array, w: number, h: number): boolean {
  const deep = Math.max(4, Math.round(0.02 * Math.min(w, h)));
  const tones: number[] = [];
  const colours: number[] = [];
  let smooth = 0;
  const bins = new Int32Array(256);
  const hue = new Int32Array(256);
  const piece = (x0: number, y0: number, x1: number, y1: number) => {
    bins.fill(0);
    hue.fill(0);
    let n = 0;
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++, n++) {
        bins[closed[y * w + x]]++;
        hue[chroma[y * w + x]]++;
      }
    }
    const middle = (b: Int32Array) => {
      let v = 0;
      for (let seen = b[0]; seen * 2 < n && v < 255; ) seen += b[++v];
      return v;
    };
    const m = middle(bins);
    let near = 0;
    for (let v = Math.max(0, m - 9); v <= Math.min(255, m + 9); v++) near += bins[v];
    if (near >= 0.92 * n) smooth++;
    tones.push(m);
    colours.push(middle(hue));
  };
  // Clockwise, so that neighbours in the list are neighbours in the picture.
  const at = (i: number, from: number, to: number) => Math.round(from + ((to - from) * i) / PIECES);
  for (let i = 0; i < PIECES; i++) piece(at(i, 1, w - 1), 1, at(i + 1, 1, w - 1), 1 + deep);
  for (let i = 0; i < PIECES; i++) piece(w - 1 - deep, at(i, 1, h - 1), w - 1, at(i + 1, 1, h - 1));
  for (let i = PIECES; i > 0; i--) piece(at(i - 1, 1, w - 1), h - 1 - deep, at(i, 1, w - 1), h - 1);
  for (let i = PIECES; i > 0; i--) piece(1, at(i - 1, 1, h - 1), 1 + deep, at(i, 1, h - 1));
  const all = tones.length;
  const steps = tones.filter((t, i) => Math.abs(t - tones[(i + 1) % all]) > 10).length;
  const lo = Math.min(...tones);
  const hi = Math.max(...tones);
  const tint = Math.max(...colours) - Math.min(...colours);
  // The two pieces at every corner may show what lies behind the round corner of a card.
  return smooth >= all - 10 && steps <= 0.08 * all && lo >= 110 && lo >= 0.62 * hi && tint <= 26;
}

/** Paper is at least so light, against the lightest part of the picture. A shadow on it may be darker. */
const PAPER = 0.62;

/** The level that a tenth of the picture reaches. */
function lightest(closed: Uint8Array): number {
  const bins = histogram256(closed);
  let v = 255;
  for (let seen = bins[255]; seen * 10 < closed.length && v > 0; ) seen += bins[--v];
  return v;
}

/** Letters and other small print of the picture: the middle of each. */
export interface Print {
  n: number;
  x: Float32Array;
  y: Float32Array;
}

/** Print is so much darker than its ground, and than the grain of it: granite and coarse cloth are full of dark specks. */
const INK = 28;
const GRAIN = 2.5;
const BLOCK = 24;

/** What is dark on paper, which is about as light as the lightest part of the picture: the grain of a wooden desk is no print. */
function inkOf(luma: Uint8Array, closed: Uint8Array, w: number, h: number): Uint8Array {
  const ground = PAPER * lightest(closed);
  const across = Math.ceil(w / BLOCK);
  const down = Math.ceil(h / BLOCK);
  // The grain of a place: how much darker than the lightest spots around it the middle one of its pixels is.
  const grain = new Uint8Array(across * down);
  const bins = new Int32Array(256);
  for (let v = 0; v < down; v++) {
    for (let u = 0; u < across; u++) {
      bins.fill(0);
      let n = 0;
      for (let y = v * BLOCK; y < Math.min(h, (v + 1) * BLOCK); y++) {
        for (let i = y * w + u * BLOCK, end = y * w + Math.min(w, (u + 1) * BLOCK); i < end; i++, n++) bins[closed[i] - luma[i]]++;
      }
      let g = 0;
      for (let seen = bins[0]; seen * 2 < n; ) seen += bins[++g];
      grain[v * across + u] = g;
    }
  }
  // A place at the edge of a page is half desk: the coarsest of its neighbours counts.
  const coarse = maxFilter(grain, across, down, 1);
  const ink = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    const row = ((y / BLOCK) | 0) * across;
    for (let x = 0, i = y * w; x < w; x++, i++) {
      if (closed[i] >= ground && closed[i] - luma[i] >= Math.max(INK, GRAIN * coarse[row + ((x / BLOCK) | 0)])) ink[i] = 1;
    }
  }
  return ink;
}

/** The small print of a picture. */
export function printOf(luma: Uint8Array, closed: Uint8Array, w: number, h: number): Print {
  const ink = inkOf(luma, closed, w, h);
  const { start, from, to, component, count } = connectedRuns(ink, w, h);
  const x0 = new Int32Array(count + 1).fill(w);
  const x1 = new Int32Array(count + 1);
  const y0 = new Int32Array(count + 1).fill(h);
  const y1 = new Int32Array(count + 1);
  const size = new Int32Array(count + 1);
  for (let y = 0; y < h; y++) {
    for (let r = start[y]; r < start[y + 1]; r++) {
      const c = component[r];
      if (from[r] < x0[c]) x0[c] = from[r];
      if (to[r] > x1[c]) x1[c] = to[r];
      if (y < y0[c]) y0[c] = y;
      y1[c] = y + 1;
      size[c] += to[r] - from[r];
    }
  }
  const most = 0.09 * Math.max(w, h);
  const print: Print = { n: 0, x: new Float32Array(count), y: new Float32Array(count) };
  for (let c = 1; c <= count; c++) {
    const tall = y1[c] - y0[c];
    if (size[c] < 4 || tall < 2 || tall > most || x1[c] - x0[c] > 3 * most) continue;
    print.x[print.n] = (x0[c] + x1[c] - 1) / 2;
    print.y[print.n++] = (y0[c] + y1[c] - 1) / 2;
  }
  return print;
}

/** How much of the print lies outside `q`, and inside `within` when that is given. */
export function printOutside(print: Print, q: Quad | null, within?: Quad): number {
  let n = 0;
  const p = { x: 0, y: 0 };
  for (let i = 0; i < print.n; i++) {
    p.x = print.x[i];
    p.y = print.y[i];
    if ((!q || !pointInConvex(p, q, 0)) && (!within || pointInConvex(p, within, 0))) n++;
  }
  return n;
}

/** No perspective and square corners, up to what a scanner's feed or a hand with scissors does. */
export function isSquare(q: Quad): boolean {
  const [top, right, bottom, left] = [dist(q[0], q[1]), dist(q[1], q[2]), dist(q[2], q[3]), dist(q[3], q[0])];
  const near = (a: number, b: number) => Math.abs(a - b) <= 2.5 + 0.012 * Math.max(a, b);
  return near(top, bottom) && near(left, right) && interiorAngles(q).every((a) => Math.abs(a - 90) <= 1.6);
}
