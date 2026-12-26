/**
 * From raw touch points to a stroke.
 *
 * Touch panels report jittery points; a filter whose strength falls with speed (One Euro) calms slow
 * lines and stays close behind fast ones. The line on screen always reaches the finger: the last
 * piece runs from the filtered point to the raw one. Fingers and mice have no pressure, so the
 * width follows the speed, like ink that runs out faster from a slow pen.
 */
import { clamp, segmentDistance } from "../paint/geometry.ts";
import type { InkStroke } from "../types.ts";

/** A pointer sample: CSS px, ms, pressure 0..1. */
export interface InkPoint {
  x: number;
  y: number;
  t: number;
  pressure: number;
}

export interface InkInputOptions {
  tool: InkStroke["tool"];
  /** Page units. */
  width: number;
  color: string;
  /** The pointer reports real pressure (a stylus). */
  stylus: boolean;
  /** CSS px → page units. */
  toPage(x: number, y: number): { x: number; y: number };
}

/** Points closer than this (CSS px) say nothing new. */
const STEP = 1.3;
const TAU = Math.PI * 2;

/** Low-pass filter for a point; both axes share one strength, or a slanted line would bend. */
class Smooth {
  x = 0;
  y = 0;
  private speed = 0;
  private any = false;
  /** `calm`: cut-off in Hz for a resting finger, `eager`: how much it rises per px/s. */
  constructor(
    private readonly calm: number,
    private readonly eager: number,
  ) {}
  /** `dt` in seconds. */
  next(x: number, y: number, dt: number): void {
    if (!this.any) {
      this.any = true;
      this.x = x;
      this.y = y;
      return;
    }
    const part = (hz: number): number => 1 / (1 + 1 / (TAU * hz * dt));
    const v = Math.hypot(x - this.x, y - this.y) / dt;
    this.speed += (v - this.speed) * part(12);
    const k = part(this.calm + this.eager * this.speed);
    this.x += (x - this.x) * k;
    this.y += (y - this.y) * k;
  }
}

export class InkInput {
  /** x, y in CSS px, pressure. */
  private pts: number[] = [];
  private readonly at = new Smooth(5, 0.03);
  private last: InkPoint | null = null;
  private speed = 0;
  private pressure = 0.45;
  /** Length so far, in CSS px. */
  length = 0;
  /** Straightened: only the two ends count. */
  private line: { x: number; y: number } | null = null;

  constructor(private readonly o: InkInputOptions) {}

  get count(): number {
    return this.pts.length / 3;
  }

  add(p: InkPoint): void {
    const prev = this.last;
    this.last = p;
    if (!prev) {
      const start = this.o.stylus ? this.force(p.pressure) : 0.34;
      this.pressure = start;
      this.at.next(p.x, p.y, 0.01);
      this.pts.push(p.x, p.y, start);
      return;
    }
    // Several events may carry the same time.
    const dt = clamp((p.t - prev.t) / 1000, 0.001, 0.1);
    this.at.next(p.x, p.y, dt);
    const { x, y } = this.at;
    const n = this.pts.length;
    const dx = x - (this.pts[n - 3] as number);
    const dy = y - (this.pts[n - 2] as number);
    const d = Math.hypot(dx, dy);
    const v = Math.hypot(p.x - prev.x, p.y - prev.y) / (dt * 1000);
    this.speed += (v - this.speed) * clamp(dt / 0.045, 0, 1);
    const want = this.o.stylus ? this.force(p.pressure) : 0.74 - 0.54 * clamp(this.speed / 2.1, 0, 1) ** 0.75;
    this.pressure += (want - this.pressure) * (this.o.stylus ? 0.55 : clamp(d / 14, 0.04, 0.5));
    if (d < STEP) return;
    this.length += d;
    this.pts.push(x, y, this.pressure);
  }

  /** The finger left. Its event repeats the last place; only a pause before it means that the line had stopped. */
  lift(t: number): void {
    const pause = this.last ? t - this.last.t : 0;
    if (pause > 32) this.speed *= Math.exp(-pause / 40);
  }

  /** Light touches still leave a line, hard ones don't blow it up. */
  private readonly force = (p: number): number => clamp(p, 0, 1) ** 0.75 * 0.85;

  /** Most of a stroke is one straight move: draw it as a line from here on. */
  straighten(): boolean {
    const p = this.pts;
    if (this.line || this.length < 60 || !this.last) return false;
    const ax = p[0] as number;
    const ay = p[1] as number;
    const bx = this.last.x;
    const by = this.last.y;
    const len = Math.hypot(bx - ax, by - ay);
    if (len < 50 || this.length > len * 1.25) return false;
    for (let i = 0; i < p.length; i += 3) if (segmentDistance(p[i] as number, p[i + 1] as number, ax, ay, bx, by) > Math.max(5, len * 0.06)) return false;
    this.line = { x: ax, y: ay };
    return true;
  }

  get straight(): boolean {
    return this.line !== null;
  }

  private build(pts: readonly number[]): InkStroke {
    const flat = this.o.tool !== "pen";
    const points: number[] = [];
    for (let i = 0; i < pts.length; i += 3) {
      const q = this.o.toPage(pts[i] as number, pts[i + 1] as number);
      points.push(Math.round(q.x * 100) / 100, Math.round(q.y * 100) / 100, flat ? 0.5 : Math.round((pts[i + 2] as number) * 1000) / 1000);
    }
    return { tool: this.o.tool, color: this.o.color, width: this.o.width, points };
  }

  private straightLine(to: { x: number; y: number }): number[] {
    const a = this.line as { x: number; y: number };
    // Nearly level or upright lines are meant to be so: that is how text runs.
    const dx = to.x - a.x;
    const dy = to.y - a.y;
    const level = Math.abs(dy) < Math.abs(dx) * 0.035;
    const upright = Math.abs(dx) < Math.abs(dy) * 0.035;
    return [a.x, a.y, 0.5, upright ? a.x : to.x, level ? a.y : to.y, 0.5];
  }

  /** The stroke as it is now, up to the finger. `ahead`: where the browser expects the finger next. */
  current(ahead: InkPoint | null = null): InkStroke {
    const p = this.last;
    if (!p) return this.build([]);
    if (this.line) return this.build(this.straightLine(p));
    const tail = this.pts.slice();
    if (this.count > 1 || this.length > 0) {
      tail.push(p.x, p.y, this.pressure * 0.94);
      if (ahead) tail.push(ahead.x, ahead.y, this.pressure * 0.86);
    }
    return this.build(tail);
  }

  /** The finished stroke. A quick flick runs out into a thin end. */
  finish(): InkStroke {
    const p = this.last;
    if (!p) return this.build([]);
    if (this.line) return this.build(this.straightLine(p));
    const out = this.pts.slice();
    const n = out.length;
    if (Math.hypot(p.x - (out[n - 3] as number), p.y - (out[n - 2] as number)) > 0.4) out.push(p.x, p.y, this.pressure);
    if (this.o.tool === "pen" && !this.o.stylus && this.speed > 0.35 && this.length > 24) {
      const reach = clamp(this.speed * 26, 10, 46);
      let left = 0;
      for (let i = out.length - 3; i >= 3 && left < reach; i -= 3) {
        const k = left / reach;
        out[i + 2] = (out[i + 2] as number) * (0.1 + 0.9 * k);
        left += Math.hypot((out[i] as number) - (out[i - 3] as number), (out[i + 1] as number) - (out[i - 2] as number));
      }
    }
    return this.build(out);
  }
}

/** Do two segments cross or come closer than `reach`? */
function near(a: readonly number[], i: number, b: readonly number[], k: number, reach: number): boolean {
  const n = i + 5 < a.length ? i + 3 : i;
  const m = k + 5 < b.length ? k + 3 : k;
  const [ax, ay, bx, by] = [a[i], a[i + 1], a[n], a[n + 1]] as [number, number, number, number];
  const [cx, cy, dx, dy] = [b[k], b[k + 1], b[m], b[m + 1]] as [number, number, number, number];
  // Far apart: the usual case, and cheap to tell.
  if (Math.min(ax, bx) - reach > Math.max(cx, dx) || Math.max(ax, bx) + reach < Math.min(cx, dx) || Math.min(ay, by) - reach > Math.max(cy, dy) || Math.max(ay, by) + reach < Math.min(cy, dy)) return false;
  const side = (px: number, py: number, qx: number, qy: number, x: number, y: number): number => (qx - px) * (y - py) - (qy - py) * (x - px);
  if (side(ax, ay, bx, by, cx, cy) * side(ax, ay, bx, by, dx, dy) < 0 && side(cx, cy, dx, dy, ax, ay) * side(cx, cy, dx, dy, bx, by) < 0) return true;
  return (
    segmentDistance(ax, ay, cx, cy, dx, dy) <= reach || segmentDistance(bx, by, cx, cy, dx, dy) <= reach || segmentDistance(cx, cy, ax, ay, bx, by) <= reach || segmentDistance(dx, dy, ax, ay, bx, by) <= reach
  );
}

/** Did a stroke touch another? For the eraser: which layers it has to be added to. */
export function strokesTouch(a: InkStroke, b: InkStroke): boolean {
  const reach = (a.width + b.width * (b.tool === "pen" ? 1.6 : 1)) / 2;
  for (let i = 0; i === 0 || i + 5 < a.points.length; i += 3) for (let k = 0; k === 0 || k + 5 < b.points.length; k += 3) if (near(a.points, i, b.points, k, reach)) return true;
  return false;
}
