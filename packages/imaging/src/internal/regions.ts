/**
 * Sheets as pieces of even tone. The other finders of `detect.ts` look for straight, strong edges, and a real page often has none on
 * one side: it bows, a shadow crosses it, a hand holds it, the table is as white as it is.
 *
 *  1. Every pixel goes to the bottom of the valley it lies in, in the map of slopes (a watershed): a bit of table, a column of the
 *     page, the shade along its edge.
 *  2. The two neighbours with the weakest border between them become one piece, again and again, until all is one. A sheet is one
 *     piece at some point on the way, whatever is on it. Every piece that comes up is a candidate, the best ones are those that fill
 *     their own outline, have four corners and stand out until late.
 */
import type { Point, Quad } from "../types.ts";
import { clipToFrame, convexHull, intersectLines, isConvex, type Line, lineThrough, orderQuad, polygonArea, reducePolygon } from "./geometry.ts";
import type { Tones } from "./tones.ts";

/** Pieces below this share of the picture are joined early: crumbs, letters, the shade between two things. */
const CRUMB = 0.004;
/** A sheet takes at least this share of the picture. */
const LEAST = 0.05;

/** The bottoms of the slope map (plateaus included) and the pixels that run down to each: a number per pixel, and how many there are. */
function valleys(T: Tones): { of: Int32Array; count: number } {
  const { w, h, slope } = T;
  const n = w * h;
  const level = new Uint8Array(n);
  for (let i = 0; i < n; i++) level[i] = Math.min(255, slope[i] * 4);
  const of = new Int32Array(n).fill(-1);
  const step = [-1, 1, -w, w];
  /** The neighbour in direction k, or −1 beyond the frame. */
  const next = (i: number, k: number) => {
    if ((k === 0 && i % w === 0) || (k === 1 && i % w === w - 1)) return -1;
    const j = i + step[k];
    return j < n ? j : -1;
  };
  let count = 0;
  const seen = new Uint8Array(n);
  const flat = new Int32Array(n);
  for (let from = 0; from < n; from++) {
    if (seen[from]) continue;
    seen[from] = 1;
    flat[0] = from;
    let size = 1;
    let runsDown = false;
    for (let k = 0; k < size; k++) {
      for (let dir = 0; dir < 4; dir++) {
        const j = next(flat[k], dir);
        if (j < 0) continue;
        if (level[j] < level[from]) runsDown = true;
        else if (level[j] === level[from] && !seen[j]) {
          seen[j] = 1;
          flat[size++] = j;
        }
      }
    }
    if (runsDown) continue;
    for (let k = 0; k < size; k++) of[flat[k]] = count;
    count++;
  }
  // Water rises from all bottoms at once; one queue per level, as linked lists.
  const after = new Int32Array(n).fill(-1);
  const first = new Int32Array(256).fill(-1);
  const last = new Int32Array(256).fill(-1);
  const push = (i: number, at: number) => {
    if (last[at] < 0) first[at] = i;
    else after[last[at]] = i;
    last[at] = i;
  };
  for (let i = 0; i < n; i++) if (of[i] >= 0) push(i, level[i]);
  for (let at = 0; at < 256; at++) {
    for (let i = first[at]; i >= 0; i = after[i]) {
      for (let dir = 0; dir < 4; dir++) {
        const j = next(i, dir);
        if (j < 0 || of[j] >= 0) continue;
        of[j] = of[i];
        push(j, Math.max(at, level[j]));
      }
    }
  }
  return { of, count };
}

/** A heap of pairs, the cheapest on top. Pairs are never taken out: those that are no longer true are dropped when they come up. */
class Pairs {
  private readonly cost: number[] = [];
  private readonly a: number[] = [];
  private readonly b: number[] = [];
  get size(): number {
    return this.cost.length;
  }
  private swap(i: number, j: number): void {
    for (const list of [this.cost, this.a, this.b]) [list[i], list[j]] = [list[j], list[i]];
  }
  push(cost: number, a: number, b: number): void {
    let i = this.cost.push(cost) - 1;
    this.a.push(a);
    this.b.push(b);
    while (i > 0) {
      const up = (i - 1) >> 1;
      if (this.cost[up] <= this.cost[i]) break;
      this.swap(i, up);
      i = up;
    }
  }
  pop(): [cost: number, a: number, b: number] {
    const top: [number, number, number] = [this.cost[0], this.a[0], this.b[0]];
    this.swap(0, this.cost.length - 1);
    this.cost.pop();
    this.a.pop();
    this.b.pop();
    for (let i = 0; ; ) {
      let down = 2 * i + 1;
      if (down >= this.cost.length) break;
      if (down + 1 < this.cost.length && this.cost[down + 1] < this.cost[down]) down++;
      if (this.cost[i] <= this.cost[down]) break;
      this.swap(i, down);
      i = down;
    }
    return top;
  }
}

/** What is known of a piece: sums over its pixels, its border, its hull. */
interface Pieces {
  area: Float64Array;
  /** Sums of the three tones. */
  y: Float64Array;
  u: Float64Array;
  v: Float64Array;
  hull: Point[][];
  /** The neighbours, and the number of the border to each. */
  next: Map<number, number>[];
  /** Per border: pixel pairs along it, and the slope there, summed. */
  length: number[];
  slope: number[];
}

function piecesOf(T: Tones, of: Int32Array, count: number): Pieces {
  const { w, h, Y, U, V, slope } = T;
  const room = 2 * count;
  const P: Pieces = { area: new Float64Array(room), y: new Float64Array(room), u: new Float64Array(room), v: new Float64Array(room), hull: [], next: [], length: [], slope: [] };
  const rim: Point[][] = [];
  for (let k = 0; k < count; k++) {
    rim.push([]);
    P.next.push(new Map());
  }
  const meet = (a: number, b: number, s: number) => {
    let border = P.next[a].get(b);
    if (border === undefined) {
      border = P.length.push(0) - 1;
      P.slope.push(0);
      P.next[a].set(b, border);
      P.next[b].set(a, border);
    }
    P.length[border]++;
    P.slope[border] += s;
  };
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const a = of[i];
      P.area[a]++;
      P.y[a] += Y[i];
      P.u[a] += U[i];
      P.v[a] += V[i];
      if (x === 0 || x === w - 1 || of[i - 1] !== a || of[i + 1] !== a) rim[a].push({ x, y });
      if (x < w - 1 && of[i + 1] !== a) meet(a, of[i + 1], Math.max(slope[i], slope[i + 1]));
      if (y < h - 1 && of[i + w] !== a) meet(a, of[i + w], Math.max(slope[i], slope[i + w]));
    }
  }
  for (const points of rim) P.hull.push(convexHull(points));
  return P;
}

/** The four of the main sides of a hull that close around it best; the frame's own border counts a little less. It finds a card that runs out of the picture, and a page with a dog's ear, where the four main corners are the wrong ones. */
function fourSides(hull: Point[], w: number, h: number): Quad | null {
  const p = reducePolygon(hull, Math.min(8, hull.length));
  if (!p) return null;
  const n = p.length;
  const area = polygonArea(hull);
  const sides = p.map((a, i): { line: Line; frame: boolean } => {
    const b = p[(i + 1) % n];
    return { line: lineThrough(a, b), frame: (a.x <= 1.5 && b.x <= 1.5) || (a.y <= 1.5 && b.y <= 1.5) || (a.x >= w - 2.5 && b.x >= w - 2.5) || (a.y >= h - 2.5 && b.y >= h - 2.5) };
  });
  let best: Quad | null = null;
  let most = 0.85;
  const tryFour = (four: number[]) => {
    const q: Point[] = [];
    for (let i = 0; i < 4; i++) {
      const c = intersectLines(sides[four[(i + 3) % 4]].line, sides[four[i]].line);
      if (!c || c.x < -0.6 * w || c.y < -0.6 * h || c.x > 1.6 * w || c.y > 1.6 * h) return;
      q.push(c);
    }
    if (!isConvex(q) || polygonArea(q) <= 0) return;
    const full = area / Math.max(area, polygonArea(clipToFrame(q, w, h))) - 0.02 * four.filter((k) => sides[k].frame).length;
    if (full <= most) return;
    most = full;
    best = orderQuad(q);
  };
  for (let a = 0; a < n; a++) for (let b = a + 1; b < n; b++) for (let c = b + 1; c < n; c++) for (let d = c + 1; d < n; d++) tryFour([a, b, c, d]);
  return best;
}

/** The outlines of the `most` pieces that look most like a sheet, best first. */
export function sheetsAmong(T: Tones, most: number): Quad[] {
  const { w, h } = T;
  const n = w * h;
  const { of, count } = valleys(T);
  const P = piecesOf(T, of, count);
  const room = 2 * count;
  const alive = new Uint8Array(room).fill(1, 0, count);
  /** What it cost to join a piece to its neighbour: how clearly it stands out. */
  const stood = new Float64Array(room).fill(Infinity);
  const cost = (a: number, b: number, border: number) => {
    const edge = P.slope[border] / P.length[border];
    const tone = Math.hypot(P.y[a] / P.area[a] - P.y[b] / P.area[b], P.u[a] / P.area[a] - P.u[b] / P.area[b], P.v[a] / P.area[a] - P.v[b] / P.area[b]);
    return (edge + 0.5 * Math.min(tone, 2 * edge)) * Math.sqrt(Math.min(1, Math.min(P.area[a], P.area[b]) / (CRUMB * n)));
  };
  const pairs = new Pairs();
  for (let a = 0; a < count; a++) for (const [b, border] of P.next[a]) if (a < b) pairs.push(cost(a, b, border), a, b);
  let made = count;
  while (pairs.size) {
    const [was, a, b] = pairs.pop();
    if (!alive[a] || !alive[b]) continue;
    const border = P.next[a].get(b)!;
    const m = made++;
    alive[a] = alive[b] = 0;
    alive[m] = 1;
    stood[a] = stood[b] = was;
    for (const sum of [P.area, P.y, P.u, P.v]) sum[m] = sum[a] + sum[b];
    P.hull[m] = convexHull(P.hull[a].concat(P.hull[b]));
    // The one with more neighbours takes in the other's.
    const [big, small] = P.next[a].size >= P.next[b].size ? [a, b] : [b, a];
    const next = P.next[big];
    next.delete(small);
    P.next[m] = next;
    for (const [o, e] of next) {
      P.next[o].delete(big);
      P.next[o].set(m, e);
    }
    for (const [o, e] of P.next[small]) {
      if (o === big) continue;
      P.next[o].delete(small);
      const both = next.get(o);
      if (both === undefined) {
        next.set(o, e);
        P.next[o].set(m, e);
      } else {
        P.length[both] += P.length[e];
        P.slope[both] += P.slope[e];
      }
    }
    P.length[border] = 0;
    for (const [o, e] of next) pairs.push(cost(m, o, e), m, o);
  }
  const found: { q: Quad; hull: Point[]; worth: number }[] = [];
  for (let k = 0; k < made; k++) {
    if (P.area[k] < LEAST * n || P.area[k] > 0.995 * n) continue;
    const four = reducePolygon(P.hull[k], 4);
    if (!four || !isConvex(four)) continue;
    const [hull, quad] = [polygonArea(P.hull[k]), polygonArea(four)];
    const shape = (P.area[k] / hull) * (Math.min(hull, quad) / Math.max(hull, quad));
    found.push({ q: orderQuad(four), hull: P.hull[k], worth: shape * shape * Math.min(stood[k], 60) * Math.sqrt(Math.min(1, P.area[k] / (0.3 * n))) });
  }
  found.sort((a, b) => b.worth - a.worth);
  return found.slice(0, most).flatMap((r) => {
    const sides = fourSides(r.hull, w, h);
    return sides ? [r.q, sides] : [r.q];
  });
}
