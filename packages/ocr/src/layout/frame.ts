/**
 * The reading frame: the page turned so that text runs exactly left to right and lines follow each
 * other downwards. A slight skew is taken out, the curl of the paper too, and vertical writing is laid
 * on its side (its columns, read from right to left, become rows from top to bottom), so every later
 * step handles one case.
 */
import { boundsOf } from "../geometry.ts";
import type { Bounds, Pt, TextLine, TextQuad } from "../types.ts";

export interface Frame {
  width: number;
  height: number;
  vertical: boolean;
  /** Skew that was removed, radians. */
  angle: number;
  to(p: Pt): Pt;
  from(p: Pt): Pt;
  /** Box of the frame → axis-parallel box on the page. */
  bounds(b: Bounds): Bounds;
}

/** The same frame for a page that is not flat: `bend` says how much too low the print at a point of the frame stands. */
export function bentFrame(flat: Frame, bend: (x: number, y: number) => number): Frame {
  const from = (p: Pt): Pt => flat.from({ x: p.x, y: p.y + bend(p.x, p.y) });
  return {
    ...flat,
    to: (p) => {
      const q = flat.to(p);
      return { x: q.x, y: q.y - bend(q.x, q.y) };
    },
    from,
    // A wide box hangs through between its corners.
    bounds: ([x0, y0, x1, y1]) => {
      const pts = [y0, y1].flatMap((y) => [0, 0.25, 0.5, 0.75, 1].map((t) => from({ x: x0 + t * (x1 - x0), y })));
      const [xs, ys] = [pts.map((p) => p.x), pts.map((p) => p.y)];
      return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
    },
  };
}

/** Median of values with weights. */
export function weightedMedian(v: { v: number; w: number }[]): number {
  if (!v.length) return 0;
  v.sort((a, b) => a.v - b.v);
  const half = v.reduce((s, x) => s + x.w, 0) / 2;
  let s = 0;
  for (const x of v) {
    s += x.w;
    if (s >= half) return x.v;
  }
  return v[v.length - 1]!.v;
}

/** Most text runs top to bottom. */
export function isVerticalPage(lines: readonly TextLine[]): boolean {
  let v = 0;
  let total = 0;
  for (const l of lines) {
    const n = l.text.length;
    total += n;
    if (l.vertical && !isTurned(l)) v += n;
  }
  return total > 0 && v / total > 0.6;
}

/** Latin text that runs down the page is a turned line, not vertical writing. A single digit is just narrow. */
export const isTurned = (l: TextLine): boolean => l.vertical && l.text.length > 1 && !/[\u2e80-\u9fff\u3040-\u30ff\uac00-\ud7a3]/.test(l.text);

/** Skew of the text, radians, from the boxes of the lines. Good to about a degree when lines are short. */
export function skewOf(lines: readonly TextLine[], vertical = isVerticalPage(lines)): number {
  const angles: { v: number; w: number }[] = [];
  for (const l of lines) {
    if (l.vertical !== vertical) continue;
    const [a, b, , d] = l.quad;
    const [dx, dy] = vertical ? [d.y - a.y, a.x - d.x] : [b.x - a.x, b.y - a.y];
    const len = Math.hypot(dx, dy);
    // Lines turned on purpose are not skew.
    if (len > 0 && dx > 0 && Math.abs(dy) < 0.27 * dx) angles.push({ v: Math.atan2(dy, dx), w: len * len });
  }
  return weightedMedian(angles);
}

export function frameOf(width: number, height: number, vertical: boolean, skew: number): Frame {
  const angle = Math.abs(skew) < 0.0006 ? 0 : skew;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const cx = width / 2;
  const cy = height / 2;
  const straight = (p: Pt): Pt => ({ x: cos * (p.x - cx) + sin * (p.y - cy) + cx, y: -sin * (p.x - cx) + cos * (p.y - cy) + cy });
  const skewed = (p: Pt): Pt => ({ x: cos * (p.x - cx) - sin * (p.y - cy) + cx, y: sin * (p.x - cx) + cos * (p.y - cy) + cy });
  const to = vertical ? (p: Pt): Pt => { const q = straight(p); return { x: q.y, y: width - q.x }; } : straight;
  const from = vertical ? (p: Pt): Pt => skewed({ x: width - p.y, y: p.x }) : skewed;
  return {
    width: vertical ? height : width,
    height: vertical ? width : height,
    vertical,
    angle,
    to,
    from,
    bounds: ([x0, y0, x1, y1]) => {
      const q = [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }].map(from) as TextQuad;
      return boundsOf(q);
    },
  };
}
