/** Small 2-D helpers for text boxes: convex hull, minimum-area rectangle, quads. */
import type { Bounds, Pt, Rotation, TextQuad } from "./types.ts";

/** Oriented rectangle: centre, unit axis `u` (width direction) and size. */
export interface RotRect {
  cx: number;
  cy: number;
  /** Unit vector along `w`. */
  ux: number;
  uy: number;
  w: number;
  h: number;
}

/** Convex hull (monotone chain), counter-clockwise, no duplicate end point. */
export function convexHull(points: Pt[]): Pt[] {
  if (points.length < 3) return points.slice();
  const p = points.slice().sort((a, b) => a.x - b.x || a.y - b.y);
  const cross = (o: Pt, a: Pt, b: Pt) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const half = (list: Pt[]) => {
    const out: Pt[] = [];
    for (const q of list) {
      while (out.length >= 2 && cross(out[out.length - 2]!, out[out.length - 1]!, q) <= 0) out.pop();
      out.push(q);
    }
    out.pop();
    return out;
  };
  return [...half(p), ...half(p.reverse())];
}

/** Smallest-area rectangle around a convex polygon (one side lies on a hull edge). */
export function minAreaRect(hull: Pt[]): RotRect {
  if (hull.length === 0) return { cx: 0, cy: 0, ux: 1, uy: 0, w: 0, h: 0 };
  if (hull.length === 1) return { cx: hull[0]!.x, cy: hull[0]!.y, ux: 1, uy: 0, w: 0, h: 0 };
  let best: RotRect | null = null;
  let bestArea = Infinity;
  for (let i = 0; i < hull.length; i++) {
    const a = hull[i]!;
    const b = hull[(i + 1) % hull.length]!;
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    if (len < 1e-6) continue;
    const ux = (b.x - a.x) / len;
    const uy = (b.y - a.y) / len;
    let u0 = Infinity;
    let u1 = -Infinity;
    let v0 = Infinity;
    let v1 = -Infinity;
    for (const p of hull) {
      const u = p.x * ux + p.y * uy;
      const v = -p.x * uy + p.y * ux;
      if (u < u0) u0 = u;
      if (u > u1) u1 = u;
      if (v < v0) v0 = v;
      if (v > v1) v1 = v;
    }
    const area = (u1 - u0) * (v1 - v0);
    if (area < bestArea) {
      bestArea = area;
      const cu = (u0 + u1) / 2;
      const cv = (v0 + v1) / 2;
      best = { cx: cu * ux - cv * uy, cy: cu * uy + cv * ux, ux, uy, w: u1 - u0, h: v1 - v0 };
    }
  }
  return best ?? { cx: hull[0]!.x, cy: hull[0]!.y, ux: 1, uy: 0, w: 0, h: 0 };
}

/**
 * Corners for reading: `u` runs along the side closest to horizontal and points right, so an
 * upright line reads left to right; tall boxes keep their height and are read top to bottom.
 */
export function readingQuad(r: RotRect): TextQuad {
  let { ux, uy, w, h } = r;
  if (Math.abs(uy) > Math.abs(ux)) {
    // width axis is closer to vertical: use the other side as the width
    [ux, uy] = [-uy, ux];
    [w, h] = [h, w];
  }
  if (ux < 0) {
    ux = -ux;
    uy = -uy;
  }
  const vx = -uy;
  const vy = ux;
  const hx = (ux * w) / 2;
  const hy = (uy * w) / 2;
  const gx = (vx * h) / 2;
  const gy = (vy * h) / 2;
  return [
    { x: r.cx - hx - gx, y: r.cy - hy - gy },
    { x: r.cx + hx - gx, y: r.cy + hy - gy },
    { x: r.cx + hx + gx, y: r.cy + hy + gy },
    { x: r.cx - hx + gx, y: r.cy - hy + gy },
  ];
}

export const dist = (a: Pt, b: Pt): number => Math.hypot(a.x - b.x, a.y - b.y);

export function boundsOf(q: TextQuad): Bounds {
  return [
    Math.min(q[0].x, q[1].x, q[2].x, q[3].x),
    Math.min(q[0].y, q[1].y, q[2].y, q[3].y),
    Math.max(q[0].x, q[1].x, q[2].x, q[3].x),
    Math.max(q[0].y, q[1].y, q[2].y, q[3].y),
  ];
}

export const quadOf = ([x0, y0, x1, y1]: Bounds): TextQuad => [
  { x: x0, y: y0 },
  { x: x1, y: y0 },
  { x: x1, y: y1 },
  { x: x0, y: y1 },
];

export const unionBounds = (list: readonly Bounds[]): Bounds =>
  list.reduce<Bounds>((a, b) => [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])], [Infinity, Infinity, -Infinity, -Infinity]);

const lerp = (a: Pt, b: Pt, t: number): Pt => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });

/** The part of a quad between two fractions (0..1) along its reading direction (down when vertical). */
export function sliceQuad(q: TextQuad, f0: number, f1: number, vertical = false): TextQuad {
  if (vertical) return [lerp(q[0], q[3], f0), lerp(q[1], q[2], f0), lerp(q[1], q[2], f1), lerp(q[0], q[3], f1)];
  return [lerp(q[0], q[1], f0), lerp(q[0], q[1], f1), lerp(q[3], q[2], f1), lerp(q[3], q[2], f0)];
}

/** Turn a quad drawn on a page of `w`×`h` px clockwise with the page. */
export function rotateQuad(q: TextQuad, degrees: Rotation, w: number, h: number): TextQuad {
  if (degrees === 0) return q;
  const turn = (p: Pt): Pt =>
    degrees === 90 ? { x: h - p.y, y: p.x } : degrees === 180 ? { x: w - p.x, y: h - p.y } : { x: p.y, y: w - p.x };
  return q.map(turn) as TextQuad;
}
