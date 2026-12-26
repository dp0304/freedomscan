/** What speaks for an outline and what against it: a list of numbers, most of them 0 … 1. `judge.ts` weighs them. */
import type { Quad } from "../types.ts";
import { estimateQuadSize } from "../warp.ts";
import { dist, interiorAngles, polygonArea } from "./geometry.ts";
import { follow, pixelAt, type Side, sidesOf } from "./side.ts";
import { edgeBetween, type Tones } from "./tones.ts";
import type { Print } from "./wholepage.ts";

export interface Evidence {
  /** The share of the sides with an edge under them (sides may bow), and its square. */
  cover: number;
  coverSq: number;
  /** The side with the least edge within a pixel of the straight line. */
  leastTight: number;
  /** One, two, three, four sides lie along the border of the picture. */
  cut1: number;
  cut2: number;
  cut3: number;
  cut4: number;
  /** The difference of colour across the sides; the share of sides that are lighter inside. */
  colour: number;
  light: number;
  /** How far the sides bow, and how they zigzag. */
  bow: number;
  rough: number;
  /** The same surface inside and outside. */
  on: number;
  /** Edges that go on beyond the corners: a shadow, a table's edge, a line of the page. */
  over: number;
  /** The worst side of all: both of its neighbours go on beyond it, on the same surface (`same`), or one of them does on a surface of the same colour (`shadow`). It cuts the page in two. */
  same: number;
  shadow: number;
  size: number;
  /** Corners far from square, an outline far from the middle, one with the wrong shape for a card. */
  skew: number;
  centre: number;
  shape: number;
  /** Lights and darks inside. */
  spread: number;
  /** Print outside, print inside, print right at a side: a page has a margin. */
  printOut: number;
  printIn: number;
  crowd: number;
  /** The outline is the one that `detect.ts` found by its straight edges; how well those support it, at full size: strong ones, and faint ones. */
  first: number;
  strong: number;
  fine: number;
}

/** What `detect.ts` adds, from the larger picture. */
export type Lines = Pick<Evidence, "first" | "strong" | "fine">;

const SHAPE: Partial<Record<string, number>> = { card: 85.6 / 53.98, passport: 125 / 88 };
/** The outline is looked into at so many places across and down. */
const GRID = 18;

/** How clearly the edge under a side goes on beyond its start and beyond its end. */
function beyond(T: Tones, s: Side): [start: number, end: number, seen: number] {
  const [ux, uy] = [(s.b.x - s.a.x) / s.len, (s.b.y - s.a.y) / s.len];
  const [near, far] = [Math.max(4, 0.03 * s.len), Math.max(12, 0.15 * s.len)];
  let seen = 0;
  const on = ([s.a, s.b] as const).map((corner, end) => {
    let [sum, n] = [0, 0];
    for (let k = 0; k <= 12; k++) {
      const d = (end ? 1 : -1) * (near + ((far - near) * k) / 12);
      const [x, y] = [corner.x + ux * d, corner.y + uy * d];
      let clear = -1;
      for (let o = -2; o <= 2; o++) {
        const [p, q] = [pixelAt(T, x + s.ox * (o - 2), y + s.oy * (o - 2)), pixelAt(T, x + s.ox * (o + 2), y + s.oy * (o + 2))];
        if (p >= 0 && q >= 0) clear = Math.max(clear, edgeBetween(T, p, q));
      }
      if (clear < 0) continue;
      sum += clear;
      n++;
    }
    seen += n;
    return n >= 4 ? sum / n : 0;
  });
  return [on[0], on[1], seen];
}

const middle = (a: Float32Array, n: number): number => (n ? a.subarray(0, n).sort()[n >> 1] : 0);

/** The numbers for `q` (corners in pixels of `T`), and how much of each side has an edge under it. */
export function evidenceOf(T: Tones, q: Quad, expect: string | undefined, print: Print, lines: Lines): { e: Evidence; support: [number, number, number, number] } {
  const { w, h, Y, U, V } = T;
  const sides = sidesOf(q);
  // Along the sides.
  const open: { cover: number; tight: number; colour: number; light: boolean; bow: number; rough: number }[] = [];
  const support: number[] = [];
  const [cols, lums] = [new Float32Array(128), new Float32Array(128)];
  for (const s of sides) {
    const p = follow(T, s, 110, 0.07, 2);
    let [clear, tight, cut, far, turns, m] = [0, 0, 0, 0, 0, 0];
    for (let i = 0; i < p.n; i++) {
      if (p.cut[i]) cut++;
      else {
        clear += p.clear[i];
        tight += p.straight[i];
      }
      far = Math.max(far, Math.abs(p.off[i]));
      if (i && Math.abs(p.off[i] - p.off[i - 1]) >= 0.5) turns++;
      const t = (i + 0.5) / p.n;
      const [x, y] = [s.a.x + (s.b.x - s.a.x) * t + s.ox * p.off[i], s.a.y + (s.b.y - s.a.y) * t + s.oy * p.off[i]];
      const [a, b] = [pixelAt(T, x - 4 * s.ox, y - 4 * s.oy), pixelAt(T, x + 4 * s.ox, y + 4 * s.oy)];
      if (a < 0 || b < 0) continue;
      cols[m] = Math.hypot(U[a] - U[b], V[a] - V[b]);
      lums[m++] = Y[a] - Y[b];
    }
    support.push(clear / p.n);
    if (cut >= 0.6 * p.n) continue;
    const seen = p.n - cut;
    open.push({ cover: seen > 0.15 * p.n ? clear / seen : 0, tight: seen > 0.15 * p.n ? tight / seen : 0, colour: middle(cols, m), light: middle(lums, m) > 3, bow: far / s.len, rough: turns / p.n });
  }
  const mean = (f: (s: (typeof open)[number]) => number) => (open.length ? open.reduce((sum, s) => sum + f(s), 0) / open.length : 0);
  const cover = mean((s) => s.cover);
  // Beyond the corners.
  const ends = sides.map((s) => beyond(T, s));
  const seen = ends.reduce((sum, [, , n]) => sum + n, 0);
  const over = ends.reduce((sum, [start, end, n]) => sum + ((start + end) / 2) * n, 0) / Math.max(1, seen);
  // Inside, on a grid in the plane of the picture.
  const at = (u: number, v: number) =>
    pixelAt(T, (1 - v) * ((1 - u) * q[0].x + u * q[1].x) + v * ((1 - u) * q[3].x + u * q[2].x), (1 - v) * ((1 - u) * q[0].y + u * q[1].y) + v * ((1 - u) * q[3].y + u * q[2].y));
  const inner = new Float32Array(GRID * GRID);
  let many = 0;
  for (let r = 0; r < GRID; r++) {
    for (let c = 0; c < GRID; c++) {
      const i = at((c + 0.5) / GRID, (r + 0.5) / GRID);
      if (i >= 0) inner[many++] = Y[i];
    }
  }
  const levels = inner.subarray(0, many).sort();
  // Just inside against just outside, side by side.
  let [on, all, same, shadow] = [0, 0, 0, 0];
  for (let side = 0; side < 4; side++) {
    let [alike, n] = [0, 0];
    const tone = [0, 0, 0, 0, 0, 0];
    for (let k = 0; k < 10; k++) {
      for (const d of [0.05, 0.1]) {
        const t = (k + 0.5) / 10;
        const place = (e: number) => (side === 0 ? at(t, -e) : side === 1 ? at(1 + e, t) : side === 2 ? at(t, 1 + e) : at(-e, t));
        const [out, inn] = [place(d), place(-d)];
        if (out < 0 || inn < 0) continue;
        n++;
        if (Math.hypot(Y[out] - Y[inn], U[out] - U[inn], V[out] - V[inn]) < 7) alike++;
        for (const [i, p] of [Y, U, V].entries()) {
          tone[i] += p[inn];
          tone[3 + i] += p[out];
        }
      }
    }
    on += alike;
    all += n;
    if (n < 6) continue;
    const [before, after] = [ends[(side + 3) % 4][1], ends[(side + 1) % 4][0]];
    const [a, b] = [Math.max(8 * n, tone[0]), Math.max(8 * n, tone[3])];
    const hue = Math.min(1, 5 * Math.hypot(tone[1] / a - tone[4] / b, tone[2] / a - tone[5] / b));
    same = Math.max(same, (alike / n) * Math.min(before, after));
    shadow = Math.max(shadow, (1 - hue) * Math.max(before, after));
  }
  // Print.
  const area = Math.abs(polygonArea(q));
  const diagonal = (dist(q[0], q[2]) + dist(q[1], q[3])) / 2;
  const margin = 0.022 * diagonal;
  let within = 0;
  const near = [0, 0, 0, 0];
  for (let i = 0; i < print.n; i++) {
    let [least, which] = [Infinity, 0];
    for (let k = 0; k < 4; k++) {
      const s = sides[k];
      const d = (s.a.x - print.x[i]) * s.ox + (s.a.y - print.y[i]) * s.oy;
      if (d < least) [least, which] = [d, k];
    }
    if (least < 0) continue;
    within++;
    if (least < margin) near[which]++;
  }
  const dense = Math.max(within, 8) / Math.max(1, area);
  const crowd = print.n < 12 ? 0 : Math.min(1, (within + 4) / 40) * Math.max(...near.map((n, k) => Math.min(1, n / (2 * dense * margin * sides[k].len))));
  // Shape.
  const target = SHAPE[expect ?? ""];
  let shape = 0;
  if (target) {
    const { aspect } = estimateQuadSize(q, w, h);
    shape = Math.min(1, Math.abs(Math.log((aspect >= 1 ? aspect : 1 / aspect) / target)));
  }
  const cuts = 4 - open.length;
  const e: Evidence = {
    cover,
    coverSq: cover * cover,
    leastTight: open.length ? Math.min(...open.map((s) => s.tight)) : 0,
    cut1: cuts === 1 ? 1 : 0,
    cut2: cuts === 2 ? 1 : 0,
    cut3: cuts === 3 ? 1 : 0,
    cut4: cuts === 4 ? 1 : 0,
    colour: mean((s) => Math.min(1, s.colour / 20)),
    light: mean((s) => (s.light ? 1 : 0)),
    bow: 10 * mean((s) => s.bow),
    rough: mean((s) => s.rough),
    on: all ? on / all : 0,
    over,
    same,
    shadow,
    size: Math.sqrt(area / (w * h)),
    skew: Math.max(...interiorAngles(q).map((a) => Math.abs(a - 90))) / 45,
    centre: 2 * Math.hypot((q[0].x + q[1].x + q[2].x + q[3].x) / (4 * w) - 0.5, (q[0].y + q[1].y + q[2].y + q[3].y) / (4 * h) - 0.5),
    shape,
    spread: many ? Math.min(1, (levels[Math.floor(0.9 * many)] - levels[Math.floor(0.1 * many)]) / 120) : 0,
    // A card may lie on a page of text, and has little of its own.
    printOut: target || !print.n ? 0 : Math.min(1, print.n / 60) * (1 - within / print.n),
    printIn: target ? 0 : Math.min(1, within / 60),
    crowd: target ? 0 : crowd,
    ...lines,
  };
  return { e, support: support as [number, number, number, number] };
}
