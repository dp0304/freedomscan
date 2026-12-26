/**
 * Which of many outlines is the sheet? The rules of `detect.ts` were made for simulated photos: straight sides, strong edges, a page
 * in full view. On real ones (receipts in a hand, a curling page on a pale desk, half of it in the shade) they took a part of the page
 * or its shadow in a third of all cases, and said they were sure. So of a photo that has been taken
 *
 *  1. many outlines are collected: those that the straight edges give, the pieces of even tone (`regions.ts`), the picture's own
 *     frame, and around the best of them every other place where one of the sides could be (`otherSides`);
 *  2. each gets its numbers (`evidence.ts`), and a weighted sum of them says how much it looks like a sheet;
 *  3. of the outlines near the winner the most precise one is taken, and where the sides bow the corners are looked up at their ends;
 *  4. how far the winner is ahead, and what it looks like, tells how sure the answer is.
 *
 * The weights of 2 and 4 were fitted on 755 real photos and 45 scenes of the bench, those of 4 also on 394 pictures of tables with no page
 * on them, and tested on 372 and 151 others (docs/qa/real-photos.md).
 */
import type { Point, Quad } from "../types.ts";
import { cornersOfBowed } from "./bowed.ts";
import { type Evidence, evidenceOf, type Lines } from "./evidence.ts";
import { applyHomography, clipToFrame, computeHomography, dist, isConvex, orderQuad, polygonArea } from "./geometry.ts";
import { sheetsAmong } from "./regions.ts";
import { pixelAt } from "./side.ts";
import { edgeBetween, type Tones } from "./tones.ts";
import type { Print } from "./wholepage.ts";

const WEIGHTS: Evidence = {
  cover: 3.04, coverSq: 4.68, leastTight: -1.92, cut1: -0.942, cut2: -2, cut3: -5.19, cut4: -7.37, colour: 1.54, light: 2.15,
  bow: -5.72, rough: -14.89, on: -5.87, over: -2.84, same: -5.75, shadow: -2.27, size: 3.92, skew: -3.98, centre: -7.38,
  shape: -6.72, spread: -0.821, printOut: -3.94, printIn: 0.606, crowd: -1.21, first: 1.28, strong: 2.18, fine: 4.93,
};

/** One outline that was looked at (corners in pixels of the tones). */
export interface Candidate {
  quad: Quad;
  e: Evidence;
  support: [number, number, number, number];
  score: number;
  /** Its corners come from the ends of bowed sides. */
  bowed: boolean;
}

export interface Verdict {
  quad: Quad;
  support: [number, number, number, number];
  /** How likely it is right (all corners within 4 % of the page's diagonal), 0 … 1. */
  sure: number;
}

const UNIT: readonly Point[] = [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }];

/** The farthest corner between two outlines, however they are named. */
function apart(a: Quad, b: Quad): number {
  let least = Infinity;
  for (let turn = 0; turn < 4; turn++) least = Math.min(least, Math.max(...a.map((p, i) => dist(p, b[(i + turn) % 4]))));
  return least;
}
const diagonal = (q: Quad): number => (dist(q[0], q[2]) + dist(q[1], q[3])) / 2;

/** Other places for one side: wherever, in the plane of the sheet, an edge runs from the one neighbour to the other, and where the two leave the picture. */
function otherSides(T: Tones, q: Quad, side: number): Quad[] {
  const { w, h } = T;
  const H = computeHomography(UNIT, q);
  if (!H) return [];
  const [start, end, far, near] = [side, (side + 1) % 4, (side + 3) % 4, (side + 2) % 4];
  const line = (t: number): [Point, Point] => {
    const ends: [Point, Point] = side === 0 ? [{ x: 0, y: -t }, { x: 1, y: -t }] : side === 1 ? [{ x: 1 + t, y: 0 }, { x: 1 + t, y: 1 }] : side === 2 ? [{ x: 1, y: 1 + t }, { x: 0, y: 1 + t }] : [{ x: -t, y: 1 }, { x: -t, y: 0 }];
    return [applyHomography(H, ends[0]), applyHomography(H, ends[1])];
  };
  const inside = (p: Point) => p.x >= 0 && p.y >= 0 && p.x <= w - 1 && p.y <= h - 1;
  /** How much of the line has an edge under it, or −1 when most of it is out of the picture. */
  const cover = ([a, b]: [Point, Point]): number => {
    const len = dist(a, b);
    if (!(len > 6) || len > 4 * (w + h)) return -1;
    const [nx, ny] = [(a.y - b.y) / len, (b.x - a.x) / len];
    let [sum, seen] = [0, 0];
    for (let k = 0; k < 24; k++) {
      const p = { x: a.x + ((b.x - a.x) * (k + 0.5)) / 24, y: a.y + ((b.y - a.y) * (k + 0.5)) / 24 };
      if (!inside(p)) continue;
      seen++;
      let clear = 0;
      for (let o = -1; o <= 1; o++) {
        const [i, j] = [pixelAt(T, p.x + nx * (o - 2), p.y + ny * (o - 2)), pixelAt(T, p.x + nx * (o + 2), p.y + ny * (o + 2))];
        if (i >= 0 && j >= 0) clear = Math.max(clear, edgeBetween(T, i, j));
      }
      sum += clear;
    }
    return seen < 12 ? -1 : sum / seen;
  };
  const step = 1.5 / Math.max(1, Math.min(dist(q[far], q[start]), dist(q[end], q[near])));
  const places: { t: number; ends: [Point, Point]; cover: number }[] = [];
  for (let t = -0.45; t <= 3; t += step) {
    const ends = line(t);
    if (t > 0 && !inside(ends[0]) && !inside(ends[1])) break;
    places.push({ t, ends, cover: cover(ends) });
  }
  const peaks = places.filter((p, i) => p.cover >= 0.35 && Math.abs(p.t) >= 3 * step && places.slice(Math.max(0, i - 3), i + 4).every((o) => o.cover < p.cover || (o.cover === p.cover && o.t >= p.t)));
  const out: [Point, Point][] = [];
  for (const way of [-1, 1]) out.push(...peaks.filter((p) => p.t * way > 0).sort((a, b) => b.cover - a.cover).slice(0, 2).map((p) => p.ends));
  // As far as both neighbours are seen: a receipt that runs out of the picture.
  const exit = (from: Point, to: Point): { p: Point; border: number } | null => {
    const [dx, dy] = [to.x - from.x, to.y - from.y];
    const [across, down] = [dx > 0 ? (w - 1 - from.x) / dx : dx < 0 ? -from.x / dx : Infinity, dy > 0 ? (h - 1 - from.y) / dy : dy < 0 ? -from.y / dy : Infinity];
    const t = Math.min(across, down);
    return t > 1.02 && t < Infinity ? { p: { x: from.x + dx * t, y: from.y + dy * t }, border: across < down ? (dx > 0 ? 1 : 3) : dy > 0 ? 2 : 0 } : null;
  };
  const [one, other] = [exit(q[far], q[start]), exit(q[near], q[end])];
  if (one && other && one.border === other.border) out.push([one.p, other.p]);
  return out.map(([a, b]) => {
    const next = q.slice() as Quad;
    next[start] = a;
    next[end] = b;
    return next;
  }).filter((n) => isConvex(n)).map((n) => orderQuad(n));
}

/** So many pieces of even tone are looked at; so many outlines are developed further in each of two rounds. */
const PIECES = 24;
const ROUNDS = 2;
const WIDTH = 3;

/** Every outline worth a look, best first. `seeds` come from the straight edges; `lines` says how well those support an outline. */
export function candidates(T: Tones, seeds: readonly Quad[], print: Print, expect: string | undefined, lines: (q: Quad) => Lines): Candidate[] {
  const { w, h } = T;
  const all: Candidate[] = [];
  const add = (quad: Quad, bowed = false) => {
    if (!quad.every((p) => p.x > -0.6 * w && p.y > -0.6 * h && p.x < 1.6 * w && p.y < 1.6 * h) || !isConvex(quad)) return;
    if (Math.abs(polygonArea(clipToFrame(quad, w, h))) < 0.045 * w * h) return;
    if (all.some((c) => c.quad.every((p, i) => Math.abs(p.x - quad[i].x) < 1.2 && Math.abs(p.y - quad[i].y) < 1.2))) return;
    const { e, support } = evidenceOf(T, quad, expect, print, lines(quad));
    let score = 0;
    for (const k of Object.keys(WEIGHTS) as (keyof Evidence)[]) score += WEIGHTS[k] * e[k];
    all.push({ quad, e, support, score, bowed });
  };
  for (const q of seeds) add(q);
  add([{ x: 0, y: 0 }, { x: w - 1, y: 0 }, { x: w - 1, y: h - 1 }, { x: 0, y: h - 1 }]);
  for (const q of sheetsAmong(T, PIECES)) add(q);
  const done: Quad[] = [];
  for (let round = 0; round < ROUNDS; round++) {
    const next: Quad[] = [];
    for (const c of all.slice().sort((a, b) => b.score - a.score)) {
      if (next.length >= WIDTH) break;
      if (!done.concat(next).some((d) => apart(d, c.quad) < 0.03 * diagonal(c.quad))) next.push(c.quad);
    }
    for (const q of next) {
      done.push(q);
      const bowed = cornersOfBowed(T, q);
      if (bowed) add(bowed, true);
      for (let side = 0; side < 4; side++) for (const other of otherSides(T, q, side)) add(other);
    }
  }
  return all.sort((a, b) => b.score - a.score);
}

/** How well straight edges support an outline, at full size. */
const straight = (c: Candidate): number => Math.max(c.e.strong, 0.85 * c.e.fine);

/** What tells how sure the answer is, and how much each of it counts. */
const CERTAINTY = {
  base: -1.95, mass: 0.347, gap: -0.051, cover: 0.537, least: -0.691, straight: 1.86, on: -1.07, same: -35.58,
  cuts: 0.145, over: -0.065, shape: -4.93, score: 1.41, first: 0.599, printOut: -1.88, size: 1.44, rough: -2,
  spread: -1.15, bare: -1.38,
};

/** The sheet among `all` (best first), or null when there is nothing. */
export function verdict(all: readonly Candidate[], expect: string | undefined): Verdict | null {
  if (!all.length) return null;
  const top = all[0];
  const reach = diagonal(top.quad);
  // The same sheet, drawn more finely.
  let best = top;
  for (const c of all) if (straight(c) + 0.1 * c.score > straight(best) + 0.1 * best.score && apart(c.quad, top.quad) <= 0.06 * reach) best = c;
  // Cards don't bow. (They have round corners, which look a little like it.) The sides of an open book do, twice each, and straight lines fit them better.
  if (expect !== "card" && expect !== "passport" && expect !== "spread" && straight(best) < 0.8) best = all.find((c) => c.bowed && c.score >= top.score - 3 && apart(c.quad, top.quad) <= 0.08 * reach) ?? best;
  // The share of all the belief that goes to this sheet, and how far behind the next one is.
  let [here, sum] = [0, 0];
  let next = -Infinity;
  for (const c of all) {
    const belief = Math.exp(c.score - top.score);
    sum += belief;
    if (apart(c.quad, best.quad) <= 0.06 * diagonal(best.quad)) here += belief;
    else next = Math.max(next, c.score);
  }
  const e = best.e;
  const cuts = e.cut1 + 2 * e.cut2 + 3 * e.cut3 + 4 * e.cut4;
  const signs: typeof CERTAINTY = {
    base: 1,
    mass: Math.log(Math.max(here / sum, 1e-4) / Math.max(1 - here / sum, 1e-3)),
    gap: Math.min(10, top.score - next),
    cover: e.cover,
    least: Math.min(...best.support),
    straight: straight(best),
    on: e.on,
    same: e.same,
    cuts,
    over: e.over,
    shape: e.shape,
    score: best.score / 10,
    first: e.first,
    printOut: e.printOut,
    size: e.size,
    rough: e.rough,
    spread: e.spread,
    // A smooth surface that runs out of the picture: the table itself.
    bare: cuts * (1 - Math.max(e.printIn, e.spread)),
  };
  let logit = 0;
  for (const k of Object.keys(CERTAINTY) as (keyof typeof CERTAINTY)[]) logit += CERTAINTY[k] * signs[k];
  return { quad: best.quad, support: best.support, sure: 1 / (1 + Math.exp(-logit)) };
}
