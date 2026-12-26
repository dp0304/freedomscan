/**
 * Zoom and position of the page: limits, rubber band, inertia, animated moves.
 *
 * A view maps page units to CSS px: `px = view.x + unit * view.s`.
 */
import { clamp } from "../paint/geometry.ts";
import { fitPage, PAGE_MARGIN, type Insets } from "./fit.ts";

export interface View {
  s: number;
  x: number;
  y: number;
}

export interface Frame {
  /** Size of the canvas in CSS px. */
  w: number;
  h: number;
  dpr: number;
  insets: Insets;
  /** Page height in page units (the width is 1000). */
  high: number;
  /** CSS px per page unit at which one picture pixel is one screen pixel. */
  native: number;
}

/** Distance shown when content is pulled `d` past an edge; `size` = length of the view (iOS formula). */
export const rubber = (d: number, size: number): number => (d === 0 ? 0 : Math.sign(d) * (1 - 1 / ((Math.abs(d) * 0.55) / size + 1)) * size);

const band = (v: number, lo: number, hi: number, size: number): number => (v < lo ? lo + rubber(v - lo, size) : v > hi ? hi + rubber(v - hi, size) : v);

export const easeOut = (t: number): number => 1 - (1 - t) ** 4;

export function fitView(f: Frame): View {
  const r = fitPage(f.w, f.h, f.insets, { width: 1000, height: f.high });
  // Whole device pixels: a sharp page edge, and layers at rest land on the pixel grid.
  const s = Math.max(1, Math.round(r.w * f.dpr)) / (1000 * f.dpr);
  return onGrid({ s, x: r.x + (r.w - 1000 * s) / 2, y: r.y + (r.h - f.high * s) / 2 }, f.dpr);
}

export const onGrid = (v: View, dpr: number): View => ({ s: v.s, x: Math.round(v.x * dpr) / dpr, y: Math.round(v.y * dpr) / dpr });

export const minScale = (f: Frame): number => fitView(f).s;
/** Deep enough to see single pixels, and always a good step closer than the whole page. */
export const maxScale = (f: Frame): number => Math.max(fitView(f).s * 6, f.native * 3);

/** Where the page's top left corner may be at a zoom, per axis. A page smaller than the view is centred. */
export function limits(f: Frame, s: number): { x0: number; x1: number; y0: number; y1: number } {
  const axis = (size: number, before: number, after: number, len: number): [number, number] => {
    const lo = before + PAGE_MARGIN;
    const hi = size - after - PAGE_MARGIN;
    if (len <= hi - lo) {
      const c = lo + (hi - lo - len) / 2;
      return [c, c];
    }
    return [hi - len, lo];
  };
  const [x0, x1] = axis(f.w, f.insets.left, f.insets.right, 1000 * s);
  const [y0, y1] = axis(f.h, f.insets.top, f.insets.bottom, f.high * s);
  return { x0, x1, y0, y1 };
}

export function clampView(f: Frame, v: View): View {
  const s = clamp(v.s, minScale(f), maxScale(f));
  const l = limits(f, s);
  return { s, x: clamp(v.x, l.x0, l.x1), y: clamp(v.y, l.y0, l.y1) };
}

/** Same page point under (px, py) at another scale. */
export const zoomAround = (v: View, s: number, px: number, py: number): View => ({ s, x: px - ((px - v.x) / v.s) * s, y: py - ((py - v.y) / v.s) * s });

/** The view a finger pulls to: free inside the limits, stiffer outside. */
export function bandView(f: Frame, v: View, fx: number, fy: number): View {
  const lo = minScale(f);
  const hi = maxScale(f);
  let s = v.s;
  // Zoom gives way logarithmically past its limits.
  if (s < lo) s = lo * Math.exp(-rubber(Math.log(lo / s), 0.6));
  else if (s > hi) s = hi * Math.exp(rubber(Math.log(s / hi), 0.6));
  const z = s === v.s ? v : zoomAround(v, s, fx, fy);
  const l = limits(f, s);
  return { s, x: band(z.x, l.x0, l.x1, f.w), y: band(z.y, l.y0, l.y1, f.h) };
}

/** One coordinate that glides after a fling and springs back from beyond an edge. */
class Glide {
  x = 0;
  v = 0;
  private spring = false;
  start(x: number, v: number): void {
    this.x = x;
    this.v = v;
    this.spring = false;
  }
  /** Advance `dt` ms; false when at rest. */
  step(dt: number, lo: number, hi: number, bounce: boolean): boolean {
    const goal = clamp(this.x, lo, hi);
    if (this.x !== goal || this.spring) {
      if (!bounce) {
        this.x = goal;
        this.v = 0;
        return false;
      }
      // Critically damped spring to the edge.
      this.spring = true;
      const w = 0.016;
      const to = this.v > 0 && this.x >= hi ? hi : this.v < 0 && this.x <= lo ? lo : goal;
      const d = this.x - to;
      const b = this.v + w * d;
      const e = Math.exp(-w * dt);
      this.x = to + (d + b * dt) * e;
      this.v = (this.v - w * b * dt) * e;
      if (Math.abs(this.x - to) < 0.3 && Math.abs(this.v) < 0.01) {
        this.x = to;
        this.v = 0;
        this.spring = false;
        return false;
      }
      return true;
    }
    if (Math.abs(this.v) < 0.015) {
      this.v = 0;
      return false;
    }
    const tau = 325;
    const e = Math.exp(-dt / tau);
    this.x += this.v * tau * (1 - e);
    this.v *= e;
    return true;
  }
}

interface Tween {
  from: View;
  to: View;
  t0: number;
  ms: number;
}

export class Camera {
  view: View = { s: 1, x: 0, y: 0 };
  private tween: Tween | null = null;
  private gliding = false;
  private readonly gx = new Glide();
  private readonly gy = new Glide();
  private last = 0;

  get moving(): boolean {
    return this.tween !== null || this.gliding;
  }

  stop(): void {
    this.tween = null;
    this.gliding = false;
  }

  jump(v: View): void {
    this.stop();
    this.view = v;
  }

  /** The page rests: put it on whole device pixels, or everything on it is painted between two of them. */
  rest(dpr: number): void {
    if (this.moving) return;
    const v = onGrid(this.view, dpr);
    if (v.x !== this.view.x || v.y !== this.view.y) this.view = v;
  }

  /** Animated move; `ms` 0 jumps. */
  go(to: View, now: number, ms = 300): void {
    this.gliding = false;
    const a = this.view;
    if (ms <= 0 || (Math.abs(a.s / to.s - 1) < 1e-4 && Math.abs(a.x - to.x) < 0.3 && Math.abs(a.y - to.y) < 0.3)) {
      this.jump(to);
      return;
    }
    this.tween = { from: a, to, t0: now, ms };
  }

  /** Let go of the page with a speed in px/ms. */
  fling(vx: number, vy: number, now: number): void {
    this.tween = null;
    this.gx.start(this.view.x, vx);
    this.gy.start(this.view.y, vy);
    this.gliding = true;
    this.last = now;
  }

  /** Advance to `now`. True while there is more to come. */
  step(now: number, f: Frame, bounce: boolean): boolean {
    if (this.tween) {
      const { from: a, to: b, t0, ms } = this.tween;
      const t = clamp((now - t0) / ms, 0, 1);
      const e = easeOut(t);
      if (t >= 1) {
        this.view = b;
        this.tween = null;
        return false;
      }
      const s = a.s * (b.s / a.s) ** e;
      // Zoom around the point that both views share, so the page doesn't swing sideways.
      const same = Math.abs(a.s / b.s - 1) < 0.01;
      const u = same ? e : (s - a.s) / (b.s - a.s);
      this.view = { s, x: a.x + (b.x - a.x) * u, y: a.y + (b.y - a.y) * u };
      return true;
    }
    if (this.gliding) {
      const dt = clamp(now - this.last, 1, 40);
      this.last = now;
      const l = limits(f, this.view.s);
      const mx = this.gx.step(dt, l.x0, l.x1, bounce);
      const my = this.gy.step(dt, l.y0, l.y1, bounce);
      this.view = { s: this.view.s, x: this.gx.x, y: this.gy.x };
      if (mx || my) return true;
      this.gliding = false;
      this.view = onGrid(this.view, f.dpr);
    }
    return false;
  }
}

/** Smallest move that brings a rectangle (CSS px) into the free part of the view, centred when it does not fit. */
export function reveal(f: Frame, r: { x: number; y: number; w: number; h: number }, margin = 24): { dx: number; dy: number } {
  const axis = (at: number, len: number, lo: number, hi: number): number => {
    if (len > hi - lo) return (lo + hi - len) / 2 - at;
    if (at < lo) return lo - at;
    if (at + len > hi) return hi - at - len;
    return 0;
  };
  return {
    dx: axis(r.x, r.w, f.insets.left + margin, f.w - f.insets.right - margin),
    dy: axis(r.y, r.h, f.insets.top + margin, f.h - f.insets.bottom - margin),
  };
}
