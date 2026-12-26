/**
 * Ink: strokes with a width that follows pressure, drawn as one filled outline.
 *
 * The points are smoothed with quadratic curves through their midpoints and cut into short straight
 * pieces, fine enough for any resolution; the outline is the band around them, with round ends and
 * a disc at every sharp corner. All parts turn the same way, so one non-zero fill paints every
 * pixel once: a translucent marker has no dark spots where it crosses itself.
 */
import type { Ctx, InkStroke } from "../types.ts";
import type { Rect } from "./geometry.ts";

/** Share of its colour a marker leaves on white paper. */
export const MARKER_ALPHA = 0.5;
/** Width at pressure 0, 0.5 and 1: 40 %, 100 % and 160 % of the stroke's width. */
export const penWidth = (width: number, pressure: number): number => width * (0.4 + 1.2 * pressure);

/** Flattened centre line: x, y, radius triples. */
function flatten(s: InkStroke): Float64Array {
  const p = s.points;
  const n = Math.floor(p.length / 3);
  const pen = s.tool === "pen";
  const rOf = (i: number): number => (pen ? penWidth(s.width, p[i * 3 + 2] as number) : s.width) / 2;
  if (n === 0) return new Float64Array(0);
  const out: number[] = [p[0] as number, p[1] as number, rOf(0)];
  const line = (x: number, y: number, r: number) => {
    const k = out.length;
    if (Math.abs(x - (out[k - 3] as number)) + Math.abs(y - (out[k - 2] as number)) > 1e-3) out.push(x, y, r);
    else out[k - 1] = Math.max(out[k - 1] as number, r);
  };
  for (let i = 1; i < n - 1; i++) {
    const cx = p[i * 3] as number;
    const cy = p[i * 3 + 1] as number;
    const cr = rOf(i);
    const k = out.length;
    // The first piece starts at the first point, the others at the previous midpoint.
    const ax = i === 1 ? (p[0] as number) : (out[k - 3] as number);
    const ay = i === 1 ? (p[1] as number) : (out[k - 2] as number);
    const ar = i === 1 ? rOf(0) : (out[k - 1] as number);
    const end = i === n - 2;
    const bx = end ? (p[(n - 1) * 3] as number) : (cx + (p[(i + 1) * 3] as number)) / 2;
    const by = end ? (p[(n - 1) * 3 + 1] as number) : (cy + (p[(i + 1) * 3 + 1] as number)) / 2;
    const br = end ? rOf(n - 1) : (cr + rOf(i + 1)) / 2;
    // Deviation of the curve from its chord decides how many pieces: at most 0.03 units off.
    const bend = Math.hypot(ax - 2 * cx + bx, ay - 2 * cy + by) / 4;
    const swell = Math.abs(ar - 2 * cr + br) / 4;
    const steps = Math.min(48, Math.max(1, Math.ceil(Math.sqrt(Math.max(bend, swell) / 0.03))));
    for (let j = 1; j <= steps; j++) {
      const t = j / steps;
      const u = 1 - t;
      line(u * u * ax + 2 * u * t * cx + t * t * bx, u * u * ay + 2 * u * t * cy + t * t * by, u * u * ar + 2 * u * t * cr + t * t * br);
    }
  }
  if (n === 2) line(p[3] as number, p[4] as number, rOf(1));
  return Float64Array.from(out);
}

interface Pen {
  moveTo(x: number, y: number): void;
  lineTo(x: number, y: number): void;
  arc(x: number, y: number, r: number, a: number, b: number, ccw?: boolean): void;
  closePath(): void;
}

/** Outline of a flattened line. */
function band(f: Float64Array, to: Pen): void {
  const n = f.length / 3;
  const disc = (i: number) => {
    const x = f[i * 3] as number;
    const y = f[i * 3 + 1] as number;
    const r = f[i * 3 + 2] as number;
    to.moveTo(x + r, y);
    to.arc(x, y, r, 0, Math.PI * 2);
    to.closePath();
  };
  if (n === 0) return;
  if (n === 1) {
    disc(0);
    return;
  }
  // Unit direction of every piece.
  const dx = new Float64Array(n - 1);
  const dy = new Float64Array(n - 1);
  for (let i = 0; i < n - 1; i++) {
    const x = (f[i * 3 + 3] as number) - (f[i * 3] as number);
    const y = (f[i * 3 + 4] as number) - (f[i * 3 + 1] as number);
    const l = Math.hypot(x, y) || 1;
    dx[i] = x / l;
    dy[i] = y / l;
  }
  disc(0);
  let from = 0;
  const right: number[] = [];
  const flush = (last: number) => {
    // Left side forward, right side back: clockwise on screen, like the discs.
    right.length = 0;
    for (let i = from; i <= last; i++) {
      const a = Math.max(from, i - 1);
      const b = Math.min(last - 1, i);
      let nx = (dy[a] as number) + (dy[b] as number);
      let ny = -((dx[a] as number) + (dx[b] as number));
      const l = Math.hypot(nx, ny) || 1;
      nx /= l;
      ny /= l;
      const x = f[i * 3] as number;
      const y = f[i * 3 + 1] as number;
      const r = f[i * 3 + 2] as number;
      if (i === from) to.moveTo(x + nx * r, y + ny * r);
      else to.lineTo(x + nx * r, y + ny * r);
      right.push(x - nx * r, y - ny * r);
    }
    for (let i = right.length - 2; i >= 0; i -= 2) to.lineTo(right[i] as number, right[i + 1] as number);
    to.closePath();
  };
  for (let i = 1; i < n - 1; i++) {
    const cos = (dx[i - 1] as number) * (dx[i] as number) + (dy[i - 1] as number) * (dy[i] as number);
    const sin = Math.abs((dx[i - 1] as number) * (dy[i] as number) - (dy[i - 1] as number) * (dx[i] as number));
    const r = f[i * 3 + 2] as number;
    const reach = Math.min(Math.hypot((f[i * 3] as number) - (f[i * 3 - 3] as number), (f[i * 3 + 1] as number) - (f[i * 3 - 2] as number)), Math.hypot((f[i * 3 + 3] as number) - (f[i * 3] as number), (f[i * 3 + 4] as number) - (f[i * 3 + 1] as number)));
    // A corner whose inner side would fold over itself: end the band here and join with a disc.
    if (cos < 0.5 || r * sin > reach * 0.9 * (1 + cos)) {
      flush(i);
      disc(i);
      from = i;
    }
  }
  flush(n - 1);
  disc(n - 1);
}

const paths = new WeakMap<InkStroke, Path2D>();
/** The outline of a pen stroke as a path (fill it non-zero). Kept per stroke object. */
export function strokePath(s: InkStroke): Path2D {
  let p = paths.get(s);
  if (!p) {
    p = new Path2D();
    band(flatten(s), p);
    paths.set(s, p);
  }
  return p;
}

/** Same outline as points, for tests and tools without `Path2D`. */
export function traceStroke(s: InkStroke, to: Pen): void {
  band(flatten(s), to);
}

/** Centre line of a marker: stroked with flat ends, like the felt tip of a highlighter. */
const lines = new WeakMap<InkStroke, Path2D>();
function centreLine(s: InkStroke): Path2D {
  let p = lines.get(s);
  if (!p) {
    p = new Path2D();
    const f = flatten(s);
    const n = f.length / 3;
    if (n === 1) {
      // A tap leaves a mark as wide as the tip.
      const w = s.width * 0.3;
      p.moveTo((f[0] as number) - w, f[1] as number);
      p.lineTo((f[0] as number) + w, f[1] as number);
    } else for (let i = 0; i < n; i++) (i === 0 ? p.moveTo : p.lineTo).call(p, f[i * 3] as number, f[i * 3 + 1] as number);
    lines.set(s, p);
  }
  return p;
}

/** Paint one stroke in page units, opaque and without blending (the caller sets those). */
export function fillStroke(ctx: Ctx, s: InkStroke, color: string = s.color): void {
  if (s.tool === "marker") {
    ctx.strokeStyle = color;
    ctx.lineWidth = s.width;
    ctx.lineCap = "butt";
    ctx.lineJoin = "round";
    ctx.stroke(centreLine(s));
  } else {
    ctx.fillStyle = color;
    ctx.fill(strokePath(s), "nonzero");
  }
}

/** Area a stroke may cover. */
export function strokeBounds(s: InkStroke): Rect | null {
  const p = s.points;
  if (p.length < 3) return null;
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  let pr = 0;
  for (let i = 0; i < p.length; i += 3) {
    const x = p[i] as number;
    const y = p[i + 1] as number;
    if (x < x0) x0 = x;
    if (x > x1) x1 = x;
    if (y < y0) y0 = y;
    if (y > y1) y1 = y;
    if ((p[i + 2] as number) > pr) pr = p[i + 2] as number;
  }
  const r = (s.tool === "pen" ? penWidth(s.width, pr) : s.width) / 2;
  return { x: x0 - r, y: y0 - r, w: x1 - x0 + 2 * r, h: y1 - y0 + 2 * r };
}
