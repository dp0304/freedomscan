/** Boxes, rotation and bounds in page units (the page is 1000 wide). Pure maths, shared by the painter and the stage. */
import type { LayerBox } from "../types.ts";

export interface Pt {
  x: number;
  y: number;
}
export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export const rad = (deg: number): number => (deg * Math.PI) / 180;
export const deg = (r: number): number => (r * 180) / Math.PI;
export const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);
export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;

/** Angle in (−180, 180]. */
export function normAngle(a: number): number {
  const r = ((a % 360) + 360) % 360;
  return r > 180 ? r - 360 : r;
}

/** Height of a page in page units. */
export const pageUnitsHigh = (page: { width: number; height: number }): number => (1000 * page.height) / Math.max(1, page.width);

/** Point in a box's own axes (origin in its centre, before rotation) → page. */
export function fromBox(b: LayerBox, x: number, y: number): Pt {
  if (b.rotation === 0) return { x: b.cx + x, y: b.cy + y };
  const c = Math.cos(rad(b.rotation));
  const s = Math.sin(rad(b.rotation));
  return { x: b.cx + x * c - y * s, y: b.cy + x * s + y * c };
}

/** Page point → a box's own axes. */
export function toBox(b: LayerBox, x: number, y: number): Pt {
  const dx = x - b.cx;
  const dy = y - b.cy;
  if (b.rotation === 0) return { x: dx, y: dy };
  const c = Math.cos(rad(b.rotation));
  const s = Math.sin(rad(b.rotation));
  return { x: dx * c + dy * s, y: -dx * s + dy * c };
}

/** Corners clockwise from the top left. */
export function cornersOf(b: LayerBox, grow = 0): [Pt, Pt, Pt, Pt] {
  const w = b.w / 2 + grow;
  const h = b.h / 2 + grow;
  return [fromBox(b, -w, -h), fromBox(b, w, -h), fromBox(b, w, h), fromBox(b, -w, h)];
}

export function boundsOf(pts: readonly Pt[]): Rect {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const p of pts) {
    if (p.x < x0) x0 = p.x;
    if (p.x > x1) x1 = p.x;
    if (p.y < y0) y0 = p.y;
    if (p.y > y1) y1 = p.y;
  }
  return x0 > x1 ? { x: 0, y: 0, w: 0, h: 0 } : { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

export const boxBounds = (b: LayerBox, grow = 0): Rect => boundsOf(cornersOf(b, grow));

export const grow = (r: Rect, by: number): Rect => ({ x: r.x - by, y: r.y - by, w: r.w + by * 2, h: r.h + by * 2 });

export function intersect(a: Rect, b: Rect): Rect | null {
  const x = Math.max(a.x, b.x);
  const y = Math.max(a.y, b.y);
  const r = Math.min(a.x + a.w, b.x + b.w);
  const t = Math.min(a.y + a.h, b.y + b.h);
  return r > x && t > y ? { x, y, w: r - x, h: t - y } : null;
}

export function union(a: Rect | null, b: Rect | null): Rect | null {
  if (!a) return b;
  if (!b) return a;
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y };
}

/** Distance from a point to a segment. */
export function segmentDistance(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax;
  const dy = by - ay;
  const n = dx * dx + dy * dy;
  const t = n === 0 ? 0 : clamp(((px - ax) * dx + (py - ay) * dy) / n, 0, 1);
  return Math.hypot(px - ax - dx * t, py - ay - dy * t);
}

/** Inside a convex quad given clockwise (page axes: y down)? */
export function inQuad(q: readonly number[], x: number, y: number): boolean {
  let sign = 0;
  for (let i = 0; i < 8; i += 2) {
    const ax = q[i] as number;
    const ay = q[i + 1] as number;
    const bx = q[(i + 2) % 8] as number;
    const by = q[(i + 3) % 8] as number;
    const c = (bx - ax) * (y - ay) - (by - ay) * (x - ax);
    if (c === 0) continue;
    if (sign === 0) sign = Math.sign(c);
    else if (Math.sign(c) !== sign) return false;
  }
  return true;
}
