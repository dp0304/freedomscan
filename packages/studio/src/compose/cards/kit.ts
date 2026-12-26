/** What all greeting cards share: a 1000 units wide canvas, cleaned texts, photo frames, stacks of type. */
import { drawPicture, fillWithPicture } from "../kit/canvas.ts";
import { formatDate, moment, type Moment, two } from "../kit/date.ts";
import { goldFill, noShadow, roundRect, type Radii, scoped, shadow } from "../kit/draw.ts";
import { type Face, type Fill, hasHan, put, type TypeBlock, typeFit } from "../kit/type.ts";
import type { Box, CardAspect, CardContent, Ctx, Lang, Picture } from "../types.ts";

export type Words = { readonly [K in keyof Required<CardContent>]: string };

export interface Card {
  ctx: Ctx;
  /** Always 1000. */
  w: number;
  h: number;
  lang: Lang;
  en: boolean;
  aspect: CardAspect;
  tall: boolean;
  square: boolean;
  t: Words;
  photo: Picture | null;
}
export type Draw = (c: Card) => void;

const KEYS = ["title", "message", "to", "from", "date", "name", "name2", "time", "place", "award", "contact", "year"] as const;
export function wordsOf(content: CardContent): Words {
  const out: Record<string, string> = {};
  for (const k of KEYS) out[k] = String(content[k] ?? "").trim();
  return out as unknown as Words;
}

/** Pick by shape: portrait 3:4, square, 9:16. */
export const by = <T>(c: Card, portrait: T, square: T, tall: T): T => (c.square ? square : c.tall ? tall : portrait);

export const dateOf = (c: Card, style: Parameters<typeof formatDate>[1]): string => formatDate(c.t.date, style, c.lang);
export const momentOf = (c: Card): Moment | null => (c.t.date ? moment(c.t.date) : null);
export { two };

// ---------------------------------------------------------------------------------------------
// Photos
// ---------------------------------------------------------------------------------------------

export function pathOf(b: Box, r: Radii = 0): Path2D {
  const p = new Path2D();
  roundRect(p, b, r);
  return p;
}
export function circle(x: number, y: number, r: number): Path2D {
  const p = new Path2D();
  p.arc(x, y, r, 0, Math.PI * 2);
  return p;
}
export function oval(b: Box): Path2D {
  const p = new Path2D();
  p.ellipse(b.x + b.w / 2, b.y + b.h / 2, b.w / 2, b.h / 2, 0, 0, Math.PI * 2);
  return p;
}
/** Straight sides, round top. `flat` < 1 makes the arch lower. */
export function arch(b: Box, flat = 1): Path2D {
  const p = new Path2D();
  const ry = (b.w / 2) * flat;
  p.moveTo(b.x, b.y + b.h);
  p.lineTo(b.x, b.y + ry);
  p.ellipse(b.x + b.w / 2, b.y + ry, b.w / 2, ry, 0, Math.PI, 0);
  p.lineTo(b.x + b.w, b.y + b.h);
  p.closePath();
  return p;
}

/** Faces are in the upper half of most photos. */
const FOCUS = { x: 0.5, y: 0.38 };
export function photoIn(c: Card, path: Path2D, box: Box, focus = FOCUS): void {
  if (!c.photo) return;
  const photo = c.photo;
  scoped(c.ctx, () => {
    c.ctx.clip(path);
    fillWithPicture(c.ctx, photo, box, focus);
  });
}
/** A photo print: white border, soft shadow. `foot`: wider lower edge, as on instant film. */
export function print(c: Card, b: Box, o: { border?: number; foot?: number; paper?: string; radius?: number; tone?: string } = {}): void {
  const { ctx } = c;
  const m = o.border ?? 18;
  scoped(ctx, () => {
    shadow(ctx, o.tone ?? "rgba(30,20,20,0.32)", 34, 0, 12);
    ctx.fillStyle = o.paper ?? "#FFFFFF";
    ctx.fill(pathOf(b, o.radius ?? 5));
  });
  const inner = { x: b.x + m, y: b.y + m, w: b.w - m * 2, h: b.h - m - (o.foot ?? m) };
  photoIn(c, pathOf(inner, 1), inner);
  scoped(ctx, () => {
    ctx.strokeStyle = "rgba(0,0,0,0.12)";
    ctx.lineWidth = 1;
    ctx.stroke(pathOf(inner, 1));
  });
}

/** Shade falling onto what lies in a cut-out. */
export function innerShadow(ctx: Ctx, path: Path2D, color: string, blur: number, dx = 0, dy = 0): void {
  scoped(ctx, () => {
    ctx.clip(path);
    shadow(ctx, color, blur, dx, dy);
    // Everything outside the cut-out. Not a rectangle: around a rectangular hole, Chrome would take its way
    // for frames and blur the whole huge area (2 s instead of 10 ms).
    const ring = new Path2D("M500 -9000 L9500 600 L500 10200 L-8500 600 Z");
    ring.addPath(path);
    ctx.fillStyle = "#000";
    ctx.fill(ring, "evenodd");
  });
}
/** A sheet of paper with a shadow. */
export function sheet(ctx: Ctx, path: Path2D, fill: string | CanvasGradient, o: { shade?: string; blur?: number; dx?: number; dy?: number } = {}): void {
  scoped(ctx, () => {
    shadow(ctx, o.shade ?? "rgba(20,10,20,0.28)", o.blur ?? 26, o.dx ?? 0, o.dy ?? 9);
    ctx.fillStyle = fill;
    ctx.fill(path);
  });
}
export { drawPicture };

// ---------------------------------------------------------------------------------------------
// Type
// ---------------------------------------------------------------------------------------------

export interface Line {
  text: string;
  size: number;
  face?: Face;
  weight?: number;
  color: Fill;
  /** Space above, 0 for the first one. */
  gap?: number;
  tracking?: number;
  lineHeight?: number;
  maxLines?: number;
  /** Narrower than the box. */
  width?: number;
  italic?: boolean;
  breaks?: "phrase" | "fill";
  /** Smallest size, as a part of `size`. */
  min?: number;
  /** Metal: a dark edge below, a soft shadow. */
  foil?: string;
  /** Drawn around or beside the block. */
  decorate?: (b: { x: number; y: number; w: number; h: number; size: number }) => void;
}

export interface Stacked {
  top: number;
  bottom: number;
  /** Widest block. */
  w: number;
  boxes: Box[];
}

/** Text or nothing: `line("", …)` is left out of a stack. */
export function measure(c: Card, l: Line, width: number, k: number): TypeBlock {
  const w = l.width ?? width;
  return typeFit(l.text, {
    face: l.face ?? "sans",
    size: l.size * k,
    weight: l.weight ?? 400,
    lang: c.lang,
    lineHeight: l.lineHeight ?? 1.6,
    maxWidth: w,
    maxLines: l.maxLines ?? 1,
    min: l.size * k * (l.min ?? 0.6),
    ...(l.tracking ? { tracking: l.tracking } : {}),
    ...(l.italic ? { italic: true } : {}),
    ...(l.breaks ? { breaks: l.breaks } : {}),
  });
}

/**
 * Blocks of type below each other in a box. Too much text makes everything a little smaller, so
 * nothing ever leaves the box.
 */
export function stack(c: Card, box: Box, lines: readonly (Line | null | false | "")[], o: { align?: "left" | "center" | "right"; valign?: "top" | "middle" | "bottom" } = {}): Stacked {
  const list = lines.filter((l): l is Line => Boolean(l) && (l as Line).text.trim() !== "");
  const align = o.align ?? "center";
  let blocks: TypeBlock[] = [];
  let total = 0;
  let k = 1;
  for (; k > 0.45; k -= 0.04) {
    blocks = list.map((l) => {
      const b = measure(c, l, box.w, k);
      return align === "left" ? b : realign(c, l, box.w, align, b);
    });
    total = blocks.reduce((a, b, i) => a + b.h + (i ? (list[i]?.gap ?? 0) * k : 0), 0);
    if (total <= box.h + 0.5) break;
  }
  const x = align === "center" ? box.x + box.w / 2 : align === "right" ? box.x + box.w : box.x;
  let y = o.valign === "middle" ? box.y + (box.h - total) / 2 : o.valign === "bottom" ? box.y + box.h - total : box.y;
  const top = y;
  const boxes: Box[] = [];
  blocks.forEach((b, i) => {
    const l = list[i] as Line;
    if (i) y += (l.gap ?? 0) * k;
    const left = align === "center" ? x - b.w / 2 : align === "right" ? x - b.w : x;
    l.decorate?.({ x: left, y, w: b.w, h: b.h, size: b.size });
    ink(c.ctx, b, x, y, l.color, align, l.foil);
    boxes.push({ x: left, y, w: b.w, h: b.h });
    y += b.h;
  });
  return { top, bottom: y, w: Math.max(0, ...blocks.map((b) => b.w)), boxes };
}
function realign(c: Card, l: Line, width: number, align: "center" | "right", b: TypeBlock): TypeBlock {
  if (b.lines === 1) return b;
  // Same size as found before, now with the lines centred on each other.
  return typeFit(l.text, { face: l.face ?? "sans", size: b.size, weight: l.weight ?? 400, lang: c.lang, lineHeight: l.lineHeight ?? 1.6, maxWidth: l.width ?? width, maxLines: l.maxLines ?? 1, min: b.size * 0.98, align, ...(l.tracking ? { tracking: l.tracking } : {}), ...(l.italic ? { italic: true } : {}), ...(l.breaks ? { breaks: l.breaks } : {}) });
}
function ink(ctx: Ctx, b: TypeBlock, x: number, y: number, color: Fill, anchor: "left" | "center" | "right", foil?: string): void {
  if (foil) {
    scoped(ctx, () => {
      shadow(ctx, foil, b.size * 0.09, 0, b.size * 0.05);
      put(ctx, b, x, y + b.size * 0.012, foil, { anchor });
      noShadow(ctx);
    });
  }
  put(ctx, b, x, y, color, { anchor });
}

/** Chinese title from top to bottom; `x` is the centre of the (first) column. Falls back to horizontal words for Latin text. */
export function columnType(c: Card, text: string, o: { x: number; y: number; h: number; size: number; face?: Face; weight?: number; color: Fill; tracking?: number; foil?: string; pitch?: number; maxLines?: number }): Box {
  const b = typeFit(text, { face: o.face ?? "serif", size: o.size, weight: o.weight ?? 700, lang: c.lang, vertical: true, maxWidth: o.h, maxLines: o.maxLines ?? 1, lineHeight: o.pitch ?? 1.4, min: o.size * 0.4, ...(o.tracking ? { tracking: o.tracking } : {}) });
  ink(c.ctx, b, o.x, o.y, o.color, "center", o.foil);
  return { x: o.x - b.w / 2, y: o.y, w: b.w, h: b.h };
}
export const isHan = hasHan;
export { goldFill };

/** Weekday, time and place of an event as short parts. */
export function whenWhere(c: Card): { date: string; time: string; place: string } {
  return { date: dateOf(c, "plain"), time: c.t.time, place: c.t.place };
}
