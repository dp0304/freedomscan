/** What is drawn around a selected layer: frame, handles, guide lines and small labels. Units: CSS px. */
import { context, dropCanvas, makeCanvas, type Canvas } from "../paint/canvas.ts";
import { rad } from "../paint/geometry.ts";
import type { Ctx } from "../types.ts";
import type { View } from "./camera.ts";
import type { HandleId, Selection } from "./handles.ts";
import type { Guide } from "./snap.ts";

export interface Style {
  accent: string;
  handle: string;
  dark: boolean;
  dpr: number;
}

export const UI_FONT = `system-ui, -apple-system, "Segoe UI", Roboto, "PingFang TC", "Microsoft JhengHei", "Noto Sans CJK TC", sans-serif`;
const DANGER = "#E5372B";
const INK = "#101828";

type Look = "delete" | "copy" | "scale" | "knob" | "rotate" | "pill-v" | "pill-h" | "split";

const LOOKS: Record<HandleId, Look> = { delete: "delete", copy: "copy", scale: "scale", scale2: "knob", rotate: "rotate", left: "pill-v", right: "pill-v", top: "pill-h", bottom: "pill-h", start: "knob", end: "knob" };

export function roundedRect(g: Ctx, x: number, y: number, w: number, h: number, r: number): void {
  const k = Math.max(0, Math.min(r, w / 2, h / 2));
  g.beginPath();
  g.moveTo(x + k, y);
  g.arcTo(x + w, y, x + w, y + h, k);
  g.arcTo(x + w, y + h, x, y + h, k);
  g.arcTo(x, y + h, x, y, k);
  g.arcTo(x, y, x + w, y, k);
  g.closePath();
}

// ---------------------------------------------------------------------------------------------
// Knobs
// ---------------------------------------------------------------------------------------------

const BOX = 60;

function lines(g: Ctx, width: number, ...paths: number[][]): void {
  g.lineWidth = width;
  g.lineCap = "round";
  g.lineJoin = "round";
  g.beginPath();
  for (const p of paths) for (let i = 0; i < p.length; i += 2) (i === 0 ? g.moveTo : g.lineTo).call(g, p[i] as number, p[i + 1] as number);
  g.stroke();
}

function plate(g: Ctx, dpr: number, fill: string, shape: () => void, ring: string | null, width = 2): void {
  g.save();
  g.shadowColor = "rgba(16,24,40,0.32)";
  g.shadowBlur = 5 * dpr;
  g.shadowOffsetY = 1.5 * dpr;
  g.fillStyle = fill;
  shape();
  g.fill();
  g.restore();
  // A hairline keeps a white knob visible on white paper.
  shape();
  g.strokeStyle = ring ?? "rgba(16,24,40,0.10)";
  g.lineWidth = ring ? width : 0.75;
  g.stroke();
}

function paintLook(g: Ctx, look: Look, s: Style): void {
  const circle = (r: number) => () => {
    g.beginPath();
    g.arc(0, 0, r, 0, Math.PI * 2);
  };
  switch (look) {
    case "delete":
      plate(g, s.dpr, s.handle, circle(13), null);
      g.strokeStyle = DANGER;
      lines(g, 2, [-3.8, -3.8, 3.8, 3.8], [3.8, -3.8, -3.8, 3.8]);
      return;
    case "copy":
      plate(g, s.dpr, s.handle, circle(13), null);
      g.strokeStyle = s.accent;
      g.lineWidth = 1.7;
      g.lineJoin = "round";
      g.lineCap = "round";
      roundedRect(g, -2.4, -2.4, 7.8, 7.8, 2);
      g.stroke();
      g.beginPath();
      g.moveTo(-5.1, 2.2);
      g.arcTo(-5.6, 2.2, -5.6, -5.6, 1);
      g.arcTo(-5.6, -5.6, 2.2, -5.6, 2);
      g.arcTo(2.2, -5.6, 2.2, -5.1, 1);
      g.stroke();
      return;
    case "rotate":
      plate(g, s.dpr, s.handle, circle(13), null);
      g.strokeStyle = s.accent;
      g.lineWidth = 1.9;
      g.lineCap = "round";
      g.lineJoin = "round";
      g.beginPath();
      g.arc(-0.2, 0.4, 5.3, rad(22), rad(327));
      g.stroke();
      lines(g, 1.9, [5.2, -6.1, 4.5, -2.5, 0.9, -3.3]);
      return;
    case "scale":
      plate(g, s.dpr, s.accent, circle(13), null);
      g.strokeStyle = s.handle;
      lines(g, 2, [-4, -4, 4, 4], [-4.4, -0.4, -4.4, -4.4, -0.4, -4.4], [4.4, 0.4, 4.4, 4.4, 0.4, 4.4]);
      return;
    case "knob":
      plate(g, s.dpr, s.handle, circle(7.5), s.accent, 2.25);
      return;
    case "pill-v":
      plate(g, s.dpr, s.handle, () => roundedRect(g, -4.5, -13, 9, 26, 4.5), s.accent, 1.75);
      return;
    case "pill-h":
      plate(g, s.dpr, s.handle, () => roundedRect(g, -13, -4.5, 26, 9, 4.5), s.accent, 1.75);
      return;
    case "split":
      plate(g, s.dpr, "#FFFFFF", circle(19), null);
      g.strokeStyle = INK;
      lines(g, 2.1, [-5, -5, -10, 0, -5, 5], [5, -5, 10, 0, 5, 5]);
  }
}

/** Knobs as pictures: soft shadows are too slow to paint on every frame. */
export class Knobs {
  private readonly map = new Map<Look, Canvas>();
  private key = "";

  draw(g: Ctx, look: Look, x: number, y: number, s: Style, size = 1, alpha = 1, angle = 0): void {
    if (alpha <= 0.01 || size <= 0.01) return;
    const key = `${s.accent} ${s.handle} ${s.dpr}`;
    if (key !== this.key) this.drop();
    this.key = key;
    let c = this.map.get(look);
    if (!c) {
      c = makeCanvas(BOX * s.dpr, BOX * s.dpr);
      const k = context(c);
      k.setTransform(s.dpr, 0, 0, s.dpr, (BOX / 2) * s.dpr, (BOX / 2) * s.dpr);
      paintLook(k, look, s);
      this.map.set(look, c);
    }
    g.save();
    g.globalAlpha *= alpha;
    g.translate(Math.round(x * s.dpr) / s.dpr, Math.round(y * s.dpr) / s.dpr);
    if (angle !== 0) g.rotate(rad(angle));
    g.scale(size, size);
    g.imageSmoothingEnabled = true;
    g.imageSmoothingQuality = "medium";
    g.drawImage(c as CanvasImageSource, -BOX / 2, -BOX / 2, BOX, BOX);
    g.restore();
  }

  drop(): void {
    for (const c of this.map.values()) dropCanvas(c);
    this.map.clear();
  }
}

// ---------------------------------------------------------------------------------------------
// Frame
// ---------------------------------------------------------------------------------------------

/** Width of the frame. */
const LINE = 1.25;

/** Overshoots a little, like something that is put down. */
export const spring = (t: number): number => (t >= 1 ? 1 : 1 + 2.4 * (t - 1) ** 3 + 1.4 * (t - 1) ** 2);

export interface ChromeState {
  /** 0..1: how far the handles have appeared. */
  enter: number;
  /** Handle under the finger; the others step back. */
  held: HandleId | null;
  /** 0..1: how far the other handles are gone. */
  quiet: number;
}

export function drawSelection(g: Ctx, sel: Selection, knobs: Knobs, s: Style, c: ChromeState): void {
  const e = Math.min(1, c.enter * 1.6);
  g.save();
  g.globalAlpha = e;
  if (!sel.line) {
    g.save();
    g.translate(sel.x, sel.y);
    g.rotate(rad(sel.rotation));
    const r = Math.min(4, sel.hw, sel.hh);
    // A light line below the accent keeps the frame readable on dark photos.
    roundedRect(g, -sel.hw, -sel.hh, sel.hw * 2, sel.hh * 2, r);
    g.strokeStyle = "rgba(255,255,255,0.75)";
    g.lineWidth = 3;
    g.stroke();
    g.strokeStyle = s.accent;
    g.lineWidth = LINE;
    g.stroke();
    g.restore();
  }
  // The stem ties the rotate knob to the frame.
  const rot = sel.handles.find((h) => h.id === "rotate");
  if (rot && !sel.line) {
    const d = Math.hypot(rot.x - sel.x, rot.y - sel.y) || 1;
    const ux = (rot.x - sel.x) / d;
    const uy = (rot.y - sel.y) / d;
    const a = sel.hh + LINE / 2;
    const b = d - 12;
    if (b > a) {
      g.globalAlpha = e * (c.held === "rotate" ? 1 : 1 - c.quiet);
      g.lineCap = "butt";
      for (const [w, color, gap] of [
        [3, "rgba(255,255,255,0.75)", 1],
        [LINE, s.accent, 0],
      ] as const) {
        g.strokeStyle = color;
        g.lineWidth = w;
        g.beginPath();
        g.moveTo(sel.x + ux * (a + gap), sel.y + uy * (a + gap));
        g.lineTo(sel.x + ux * b, sel.y + uy * b);
        g.stroke();
      }
    }
  }
  g.globalAlpha = 1;
  const size = 0.6 + 0.4 * spring(c.enter);
  for (const h of sel.handles) {
    const held = h.id === c.held;
    const alpha = e * (held ? 1 : 1 - c.quiet);
    const turn = LOOKS[h.id].startsWith("pill") || h.id === "scale" ? sel.rotation : 0;
    knobs.draw(g, LOOKS[h.id], h.x, h.y, s, held ? size * 1.18 : size, alpha, turn);
  }
  g.restore();
}

// ---------------------------------------------------------------------------------------------
// Guides and labels
// ---------------------------------------------------------------------------------------------

export function drawGuides(g: Ctx, guides: readonly Guide[], v: View, s: Style): void {
  if (guides.length === 0) return;
  g.save();
  const sharp = (p: number): number => (Math.round(p * s.dpr) + 0.5 * (Math.round(s.dpr) % 2)) / s.dpr;
  for (const w of [3, 1.25]) {
    g.strokeStyle = w > 2 ? "rgba(255,255,255,0.6)" : s.accent;
    g.lineWidth = w;
    for (const l of guides) {
      g.setLineDash(w < 2 && (l.kind === "margin" || l.kind === "layer") ? [5, 3.5] : []);
      g.lineCap = "butt";
      const out = l.kind === "layer" ? 10 : 0;
      g.beginPath();
      if (l.axis === "x") {
        const x = sharp(v.x + l.at * v.s);
        g.moveTo(x, v.y + l.from * v.s - out);
        g.lineTo(x, v.y + l.to * v.s + out);
      } else {
        const y = sharp(v.y + l.at * v.s);
        g.moveTo(v.x + l.from * v.s - out, y);
        g.lineTo(v.x + l.to * v.s + out, y);
      }
      g.stroke();
    }
  }
  g.restore();
}

export interface PillStyle {
  size?: number;
  fill?: string;
  color?: string;
  /** What (x, y) is: the pill's middle or its top left corner. */
  at?: "middle" | "corner";
}

/** A small label: angle while turning, name of an area, side of a comparison. Returns its width. */
export function drawPill(g: Ctx, text: string, x: number, y: number, o: PillStyle = {}): number {
  const size = o.size ?? 12.5;
  const h = size * 1.95;
  g.save();
  g.font = `600 ${size}px ${UI_FONT}`;
  g.textBaseline = "alphabetic";
  g.textAlign = "center";
  const w = Math.max(h, g.measureText(text).width + size * 1.5);
  const left = o.at === "corner" ? x : x - w / 2;
  const top = o.at === "corner" ? y : y - h / 2;
  g.fillStyle = o.fill ?? "rgba(16,24,40,0.86)";
  roundedRect(g, left, top, w, h, h / 2);
  g.fill();
  g.fillStyle = o.color ?? "#FFFFFF";
  g.fillText(text, left + w / 2, top + h / 2 + size * 0.36);
  g.restore();
  return w;
}
