/** Things over the page that are not part of it: tappable areas, the veil over what will be erased, comparison. */
import { context, dropCanvas, makeCanvas, type Canvas } from "../paint/canvas.ts";
import { boundsOf, clamp, inQuad, intersect, segmentDistance, type Pt, type Rect } from "../paint/geometry.ts";
import { fillMask, traceMask, type MaskStroke } from "../paint/mask.ts";
import type { Ctx, Hotspot, MaskDrawing } from "../types.ts";
import type { Frame, View } from "./camera.ts";
import { drawPill, Knobs, spring, UI_FONT, type Style } from "./chrome.ts";
import { freeArea, toView } from "./handles.ts";
import type { Picture } from "./picture.ts";
import { whole } from "./scene.ts";

const TONES = { good: "#12A150", bad: "#E5372B", warn: "#E07B00" } as const;
const toneOf = (h: Hotspot, s: Style): string => (h.tone && h.tone !== "accent" ? TONES[h.tone] : s.accent);

const corners = (h: Hotspot): Pt[] => [0, 2, 4, 6].map((i) => ({ x: h.quad[i] as number, y: h.quad[i + 1] as number }));
const middle = (h: Hotspot): Pt => ({ x: (h.quad[0] + h.quad[2] + h.quad[4] + h.quad[6]) / 4, y: (h.quad[1] + h.quad[3] + h.quad[5] + h.quad[7]) / 4 });

/** The hotspot at a page point; the smallest wins where they overlap, a near miss within `tol` still counts. */
export function hotspotAt(spots: readonly Hotspot[], x: number, y: number, tol: number): Hotspot | null {
  let best: Hotspot | null = null;
  let score = Infinity;
  for (const h of spots) {
    const b = boundsOf(corners(h));
    if (h.look === "dot") {
      const c = middle(h);
      const d = Math.hypot(c.x - x, c.y - y);
      if (d <= Math.max(tol * 1.4, Math.min(b.w, b.h) / 2) && d < score) {
        score = d;
        best = h;
      }
      continue;
    }
    if (inQuad(h.quad, x, y)) {
      // Inside always beats a near miss: negative scores, larger areas closer to zero.
      const s = -1 / Math.max(1, b.w * b.h);
      if (s < score) {
        score = s;
        best = h;
      }
      continue;
    }
    if (x < b.x - tol || x > b.x + b.w + tol || y < b.y - tol || y > b.y + b.h + tol) continue;
    let d = Infinity;
    for (let i = 0; i < 8; i += 2) d = Math.min(d, segmentDistance(x, y, h.quad[i] as number, h.quad[i + 1] as number, h.quad[(i + 2) % 8] as number, h.quad[(i + 3) % 8] as number));
    if (d <= tol && d < score) {
      score = d;
      best = h;
    }
  }
  return best;
}

/** Closed path through the corners with small rounded turns, `out` px outside. */
function quadPath(g: Ctx, p: readonly Pt[], out: number, radius: number): void {
  const cx = (p[0]!.x + p[1]!.x + p[2]!.x + p[3]!.x) / 4;
  const cy = (p[0]!.y + p[1]!.y + p[2]!.y + p[3]!.y) / 4;
  const q = p.map((c) => ({ x: c.x + Math.sign(c.x - cx) * out, y: c.y + Math.sign(c.y - cy) * out }));
  const side = (a: Pt, b: Pt): number => Math.hypot(a.x - b.x, a.y - b.y);
  const r = Math.min(radius, side(q[0]!, q[1]!) / 2, side(q[1]!, q[2]!) / 2);
  g.beginPath();
  g.moveTo((q[0]!.x + q[1]!.x) / 2, (q[0]!.y + q[1]!.y) / 2);
  for (let i = 1; i <= 4; i++) {
    const a = q[i % 4] as Pt;
    const b = q[(i + 1) % 4] as Pt;
    g.arcTo(a.x, a.y, b.x, b.y, r);
  }
  g.closePath();
}

/** Remembers when hotspots appeared and were tapped, to animate them. */
export class Hotspots {
  private readonly born = new Map<string, number>();
  private pulse: { id: string; t0: number } | null = null;
  pressed: string | null = null;

  tap(id: string, now: number): void {
    this.pulse = { id, t0: now };
  }

  /** True while something moves. */
  draw(g: Ctx, spots: readonly Hotspot[], v: View, f: Frame, s: Style, now: number, still: boolean): boolean {
    let more = false;
    if (this.born.size > spots.length * 2 + 50) this.born.clear();
    const first = this.born.size === 0;
    const seen: Rect = { x: -20, y: -20, w: f.w + 40, h: f.h + 40 };
    let number = 0;
    const dots: { p: Pt; h: Hotspot; n: string; r: number; age: number }[] = [];
    for (const h of spots) {
      if (h.look === "dot") number++;
      let t0 = this.born.get(h.id);
      if (t0 === undefined) {
        // The first set ripples in from the top; later ones pop up at once.
        t0 = first ? now + clamp(h.quad[1] / f.high, 0, 1) * 220 : now;
        this.born.set(h.id, t0);
      }
      const age = still ? 1 : clamp((now - t0) / 220, 0, 1);
      if (age < 1) more = true;
      if (age === 0) continue;
      const p = corners(h).map((c) => toView(v, c.x, c.y));
      const b = boundsOf(p);
      if (!intersect(b.w === 0 || b.h === 0 ? { ...b, w: b.w + 1, h: b.h + 1 } : b, seen)) continue;
      const tone = toneOf(h, s);
      const pressed = this.pressed === h.id;
      if (h.look === "dot") {
        const c = middle(h);
        dots.push({ p: toView(v, c.x, c.y), h, n: h.label ?? String(number), r: clamp(Math.min(b.w, b.h) * 0.42, 8, 12.5), age });
        continue;
      }
      g.save();
      g.fillStyle = tone;
      g.strokeStyle = tone;
      if (h.look === "line") {
        quadPath(g, p, 2, 4);
        g.globalAlpha = age * (pressed ? 0.34 : h.selected ? 0.24 : 0.11);
        g.fill();
        g.globalAlpha = age * (h.selected || pressed ? 1 : 0.38);
        g.lineWidth = h.selected ? 1.75 : 1;
        g.stroke();
      } else {
        this.area(g, h, p, age, pressed, s);
      }
      g.restore();
      if (this.pulse?.id === h.id && this.ripple(g, p, tone, now)) more = true;
    }
    for (const d of dots) {
      const tone = toneOf(d.h, s);
      const pressed = this.pressed === d.h.id;
      const r = d.r * (still ? 1 : spring(d.age)) * (pressed ? 0.88 : d.h.selected ? 1.15 : 1);
      g.save();
      g.globalAlpha = Math.min(1, d.age * 2);
      if (d.h.selected) {
        g.beginPath();
        g.arc(d.p.x, d.p.y, r + 5, 0, Math.PI * 2);
        g.fillStyle = tone;
        g.globalAlpha *= 0.28;
        g.fill();
        g.globalAlpha = Math.min(1, d.age * 2);
      }
      g.beginPath();
      g.arc(d.p.x, d.p.y, r + 1.5, 0, Math.PI * 2);
      g.fillStyle = "#FFFFFF";
      g.fill();
      g.beginPath();
      g.arc(d.p.x, d.p.y, r, 0, Math.PI * 2);
      g.fillStyle = tone;
      g.fill();
      const size = Math.min(r * 1.05, (r * 2.7) / Math.max(1.6, d.n.length));
      if (size >= 5) {
        g.fillStyle = "#FFFFFF";
        g.font = `700 ${size}px ${UI_FONT}`;
        g.textAlign = "center";
        g.textBaseline = "alphabetic";
        g.fillText(d.n, d.p.x, d.p.y + size * 0.36);
      }
      g.restore();
      if (this.pulse?.id === d.h.id && this.ripple(g, null, tone, now, d.p, r)) more = true;
    }
    return more;
  }

  /** Outline with strong corners, like the frame of the scanner, and the name on top. */
  private area(g: Ctx, h: Hotspot, p: Pt[], age: number, pressed: boolean, s: Style): void {
    quadPath(g, p, 0, 6);
    g.globalAlpha = age * (pressed ? 0.2 : h.selected ? 0.14 : 0.05);
    g.fill();
    g.globalAlpha = age * (h.selected ? 1 : 0.55);
    g.lineWidth = h.selected ? 2 : 1.25;
    g.stroke();
    g.globalAlpha = age;
    g.lineWidth = 3;
    g.lineCap = "round";
    g.lineJoin = "round";
    for (let i = 0; i < 4; i++) {
      const c = p[i] as Pt;
      const a = p[(i + 3) % 4] as Pt;
      const b = p[(i + 1) % 4] as Pt;
      const la = Math.hypot(a.x - c.x, a.y - c.y);
      const lb = Math.hypot(b.x - c.x, b.y - c.y);
      const arm = Math.min(16, la * 0.3, lb * 0.3);
      if (arm < 3) continue;
      g.beginPath();
      g.moveTo(c.x + ((a.x - c.x) / la) * arm, c.y + ((a.y - c.y) / la) * arm);
      g.arcTo(c.x, c.y, c.x + ((b.x - c.x) / lb) * arm, c.y + ((b.y - c.y) / lb) * arm, Math.min(6, arm * 0.7));
      g.lineTo(c.x + ((b.x - c.x) / lb) * arm, c.y + ((b.y - c.y) / lb) * arm);
      g.stroke();
    }
    if (h.label) {
      const b = boundsOf(p);
      const top = b.y - 30 >= 4 ? b.y - 30 : b.y + 6;
      drawPill(g, h.label, Math.max(6, b.x - 1), top, { at: "corner", size: 12, fill: h.tone && h.tone !== "accent" ? TONES[h.tone] : s.accent, color: "#FFFFFF" });
    }
  }

  private ripple(g: Ctx, p: Pt[] | null, tone: string, now: number, c?: Pt, r = 0): boolean {
    const t = this.pulse ? (now - this.pulse.t0) / 320 : 1;
    if (t >= 1) {
      this.pulse = null;
      return false;
    }
    const e = 1 - (1 - t) ** 3;
    g.save();
    g.strokeStyle = tone;
    g.globalAlpha = 0.6 * (1 - t);
    g.lineWidth = 2;
    if (p) quadPath(g, p, 2 + e * 9, 4 + e * 6);
    else if (c) {
      g.beginPath();
      g.arc(c.x, c.y, r + e * 14, 0, Math.PI * 2);
    }
    g.stroke();
    g.restore();
    return true;
  }
}

// ---------------------------------------------------------------------------------------------
// Mask
// ---------------------------------------------------------------------------------------------

const VEIL = 0.42;

/** The strokes and boxes of a mask in one flat colour: overlaps don't get darker. */
export class Veil {
  private c: Canvas | null = null;
  private k = 0;
  private color = "";
  private done: { strokes: readonly MaskStroke[]; boxes: string } = { strokes: [], boxes: "" };
  /** Points of the stroke being painted that are already on the canvas. */
  private live = 0;
  /** Most pixels of the canvas. */
  cap = 3e6;

  /** `alpha`: 1, less while the veil goes away together with what it covered. */
  draw(g: Ctx, mask: MaskDrawing, live: MaskStroke | null, v: View, f: Frame, color: string, moving: boolean, alpha = 1): void {
    const k = Math.min(v.s * f.dpr, Math.sqrt(this.cap / (1000 * f.high)));
    // While zooming the old one is good enough.
    const fresh = !this.c || this.color !== color || (!moving && Math.abs(this.k / k - 1) > 0.01);
    const boxes = JSON.stringify(mask.boxes);
    const old = this.done.strokes;
    const grown = !fresh && boxes === this.done.boxes && mask.strokes.length >= old.length && old.every((s, i) => s === mask.strokes[i]);
    if (fresh) {
      dropCanvas(this.c);
      this.c = makeCanvas(1000 * k, f.high * k);
      this.k = k;
      this.color = color;
    }
    const m = context(this.c as Canvas);
    m.setTransform(this.k, 0, 0, this.k, 0, 0);
    m.strokeStyle = color;
    if (!grown || (!live && this.live > 0 && mask.strokes.length === old.length)) {
      m.clearRect(0, 0, 1001, f.high + 1);
      fillMask(m, mask, { width: 1000, color });
      this.live = 0;
    } else for (const s of mask.strokes.slice(old.length)) traceMask(m, s);
    this.done = { strokes: mask.strokes, boxes };
    if (live) {
      traceMask(m, live, Math.max(0, this.live - 1));
      this.live = live.points.length / 2;
    } else this.live = 0;
    g.save();
    g.beginPath();
    g.rect(v.x, v.y, 1000 * v.s, f.high * v.s);
    g.clip();
    g.globalAlpha = VEIL * alpha;
    g.imageSmoothingEnabled = true;
    g.imageSmoothingQuality = "low";
    g.drawImage(this.c as CanvasImageSource, v.x, v.y, 1000 * v.s, f.high * v.s);
    g.restore();
  }

  drop(): void {
    dropCanvas(this.c);
    this.c = null;
    this.done = { strokes: [], boxes: "" };
    this.live = 0;
  }
}

/** Outline of a mask box; the one that can be changed has a full frame. */
export function drawMaskBox(g: Ctx, b: readonly [number, number, number, number], v: View, s: Style, active: boolean): void {
  const p = toView(v, b[0], b[1]);
  g.save();
  g.strokeStyle = "rgba(255,255,255,0.8)";
  g.lineWidth = active ? 3.25 : 2.5;
  g.beginPath();
  g.rect(p.x, p.y, b[2] * v.s, b[3] * v.s);
  g.stroke();
  g.strokeStyle = s.accent;
  g.lineWidth = active ? 1.75 : 1.25;
  g.stroke();
  g.restore();
}

/** Ring at the finger that shows how wide the brush or eraser is. */
export function drawBrush(g: Ctx, x: number, y: number, width: number, s: Style): void {
  g.save();
  g.beginPath();
  g.arc(x, y, Math.max(2, width / 2), 0, Math.PI * 2);
  g.strokeStyle = "rgba(255,255,255,0.9)";
  g.lineWidth = 3;
  g.stroke();
  g.strokeStyle = s.dark ? "rgba(16,24,40,0.9)" : "rgba(16,24,40,0.7)";
  g.lineWidth = 1.25;
  g.stroke();
  g.restore();
}

// ---------------------------------------------------------------------------------------------
// Before and after
// ---------------------------------------------------------------------------------------------

/** Part of the page that can be seen, in CSS px. */
export function pageOnScreen(v: View, f: Frame): Rect {
  const page: Rect = { x: v.x, y: v.y, w: 1000 * v.s, h: f.high * v.s };
  return intersect(page, freeArea(f)) ?? page;
}

/** Position of the divider, kept away from the very edge so it can always be grabbed again. */
export function splitAt(v: View, f: Frame, share: number): number {
  const r = pageOnScreen(v, f);
  return r.x + clamp(share, 0, 1) * r.w;
}

export function drawBefore(g: Ctx, before: Picture, v: View, f: Frame, still: boolean, alpha: number, right: number | null): void {
  if (alpha <= 0) return;
  const { dpr } = f;
  g.save();
  g.setTransform(1, 0, 0, 1, 0, 0);
  if (right !== null) {
    g.beginPath();
    g.rect(0, 0, Math.round(right * dpr), g.canvas.height);
    g.clip();
  }
  g.globalAlpha = alpha;
  before.draw(g, whole(v.x * dpr), whole(v.y * dpr), whole(1000 * v.s * dpr), f.high * v.s * dpr, still);
  g.restore();
}

export function drawSplit(g: Ctx, v: View, f: Frame, x: number, knobs: Knobs, s: Style, held: boolean): void {
  const r = pageOnScreen(v, f);
  g.save();
  g.shadowColor = "rgba(16,24,40,0.35)";
  g.shadowBlur = 5 * f.dpr;
  g.fillStyle = "#FFFFFF";
  g.fillRect(x - 1, r.y, 2, r.h);
  g.restore();
  knobs.draw(g, "split", x, r.y + r.h / 2, s, held ? 1.08 : 1);
}

/** Names of the two sides at the top of the page; a side that is nearly closed loses its name. */
export function drawSides(g: Ctx, v: View, f: Frame, labels: { before: string; after: string }, x: number | null, alpha: number): void {
  const r = pageOnScreen(v, f);
  const o = { at: "corner", size: 12.5, fill: "rgba(16,24,40,0.72)" } as const;
  const width = (t: string): number => {
    g.font = `600 12.5px ${UI_FONT}`;
    return Math.max(24.4, g.measureText(t).width + 18.75);
  };
  g.save();
  if (x === null) {
    g.globalAlpha = alpha;
    drawPill(g, labels.before, r.x + 10, r.y + 10, o);
  } else {
    const a = width(labels.before);
    const b = width(labels.after);
    g.globalAlpha = alpha * clamp((x - r.x - a - 14) / 16, 0, 1);
    if (g.globalAlpha > 0.01) drawPill(g, labels.before, r.x + 10, r.y + 10, o);
    g.globalAlpha = alpha * clamp((r.x + r.w - x - b - 14) / 16, 0, 1);
    if (g.globalAlpha > 0.01) drawPill(g, labels.after, r.x + r.w - 10 - b, r.y + 10, o);
  }
  g.restore();
}
