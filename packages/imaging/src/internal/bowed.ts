/**
 * The corners of a sheet whose sides bow: a page from a pad, a receipt off the roll, a letter that was folded. One straight line per
 * side runs through the middle of the bow and misses the corner by a finger's width. Where a side bows, only the end of it that
 * meets the corner counts.
 */
import type { Quad } from "../types.ts";
import { dist, fitLine, intersectLines, isConvex, type Line } from "./geometry.ts";
import { follow, type Side, sidesOf } from "./side.ts";
import type { Tones } from "./tones.ts";

/** So far (as a share of its length) a side may stray from the straight line. */
const REACH = 0.05;
/** The share of a bowed side that tells where its corner is. */
const END = 0.22;
/** A side is straight when nine tenths of its points are so near one line (in pixels, for a side of a third of the picture). */
const STRAIGHT = 0.8;

/** The edge along a side, point by point, and how clear it is there. */
interface Trace {
  n: number;
  x: Float32Array;
  y: Float32Array;
  e: Float32Array;
}

function trace(T: Tones, s: Side): Trace {
  const { n, off, clear } = follow(T, s, 160, REACH);
  const along = (k: number) => (k + 0.5) / n;
  return { n, x: off.map((d, i) => s.a.x + (s.b.x - s.a.x) * along(i) + s.ox * d), y: off.map((d, i) => s.a.y + (s.b.y - s.a.y) * along(i) + s.oy * d), e: clear };
}

/** The straight line through the clear points from … to of a trace, strays dropped; null when there are too few. */
function lineOf(t: Trace, from: number, to: number): Line | null {
  const all = to - from;
  let some: number[] = [];
  for (let i = from; i < to; i++) if (t.e[i] > 0.25) some.push(i);
  if (some.length < Math.max(4, 0.45 * all)) return null;
  let line: Line | null = null;
  for (let round = 0; round < 3; round++) {
    line = fitLine(t.x, t.y, t.e, some, some.length);
    if (!line) return null;
    const { nx, ny, c } = line;
    const off = some.map((i) => Math.abs(nx * t.x[i] + ny * t.y[i] - c));
    const most = Math.max(0.8, 2.5 * off.slice().sort((a, b) => a - b)[off.length >> 1]);
    const near = some.filter((_, k) => off[k] <= most);
    if (near.length === some.length || near.length < Math.max(4, 0.35 * all)) break;
    some = near;
  }
  return line;
}

/** The whole side as one line, if it is straight. */
function straightLine(t: Trace): Line | null {
  const skip = Math.max(1, Math.round(0.04 * t.n));
  const line = lineOf(t, skip, t.n - skip);
  if (!line) return null;
  const off: number[] = [];
  for (let i = skip; i < t.n - skip; i++) if (t.e[i] > 0.25) off.push(Math.abs(line.nx * t.x[i] + line.ny * t.y[i] - line.c));
  off.sort((a, b) => a - b);
  return off[Math.floor(0.9 * off.length)] <= STRAIGHT * Math.max(1, t.n / 110) ? line : null;
}

/** `q` with its corners where the sides really meet; null when all four sides are straight (a straight fit on the larger picture is finer then). */
export function cornersOfBowed(T: Tones, q: Quad): Quad | null {
  const traces = sidesOf(q).map((s) => trace(T, s));
  const straight = traces.map(straightLine);
  if (straight.every(Boolean)) return null;
  const out = q.map((corner, i) => {
    const k = (i + 3) % 4;
    const [before, after] = [traces[k], traces[i]];
    const one = straight[k] ?? lineOf(before, Math.floor(before.n * (1 - END)), before.n - 1);
    const other = straight[i] ?? lineOf(after, 1, Math.ceil(after.n * END));
    const p = one && other && intersectLines(one, other);
    // Farther than that, and one of the two has followed something else.
    return p && dist(p, corner) <= 0.12 * Math.min(dist(corner, q[(i + 1) % 4]), dist(corner, q[k])) ? p : corner;
  }) as Quad;
  return isConvex(out) ? out : null;
}
