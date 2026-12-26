/**
 * A mask (what the user painted or boxed to have it erased) as pixels. The editor's veil is made of the same
 * strokes, so what was covered on the screen is what the engine erases.
 *
 *   const g = new OffscreenCanvas(w, h).getContext("2d", { willReadFrequently: true });
 *   fillMask(g, mask, { width: w });            // white where something goes, transparent elsewhere
 *   const { data } = g.getImageData(0, 0, w, h);  // alpha > 127: erase
 */
import type { Ctx, MaskDrawing } from "../types.ts";
import { boundsOf, intersect, union, type Rect } from "./geometry.ts";

export type MaskStroke = MaskDrawing["strokes"][number];

export const isEmptyMask = (m: MaskDrawing | null | undefined): boolean => !m || (m.strokes.length === 0 && m.boxes.length === 0);

/** One brush stroke from its point `from` on, in the context's stroke colour and in page units. */
export function traceMask(g: Ctx, s: MaskStroke, from = 0, grow = 0): void {
  const p = s.points;
  const n = p.length / 2;
  if (n === 0) return;
  g.lineWidth = s.width + grow * 2;
  g.lineCap = "round";
  g.lineJoin = "round";
  g.beginPath();
  g.moveTo(p[from * 2] as number, p[from * 2 + 1] as number);
  // A tap is a dot.
  if (n - from <= 1) g.lineTo((p[from * 2] as number) + 0.01, p[from * 2 + 1] as number);
  for (let i = from + 1; i < n; i++) g.lineTo(p[i * 2] as number, p[i * 2 + 1] as number);
  g.stroke();
}

export interface MaskOptions {
  /** Width of the whole page on the canvas, in the context's current unit (pixels, when nothing is transformed). */
  width: number;
  /** Default white. */
  color?: string;
  /** Page units added on every side: soft edges of print reach a little further than one aims. */
  grow?: number;
}

/** Fill everything a mask covers in one flat colour. For a part of the page, translate the context first. */
export function fillMask(ctx: Ctx, mask: MaskDrawing, o: MaskOptions): void {
  const { color = "#FFFFFF", grow = 0 } = o;
  ctx.save();
  ctx.scale(o.width / 1000, o.width / 1000);
  ctx.fillStyle = color;
  ctx.strokeStyle = color;
  for (const [x, y, w, h] of mask.boxes) ctx.fillRect(x - grow, y - grow, w + grow * 2, h + grow * 2);
  for (const s of mask.strokes) traceMask(ctx, s, 0, grow);
  ctx.restore();
}

/** The part of the page a mask touches, in page units, to crop to; null when it is empty. `high`: page height in page units. */
export function maskBounds(mask: MaskDrawing, high: number, grow = 0): Rect | null {
  let r: Rect | null = null;
  for (const [x, y, w, h] of mask.boxes) r = union(r, { x: x - grow, y: y - grow, w: w + grow * 2, h: h + grow * 2 });
  for (const s of mask.strokes) {
    if (s.points.length < 2) continue;
    const by = s.width / 2 + grow;
    const b = boundsOf(Array.from({ length: s.points.length >> 1 }, (_, i) => ({ x: s.points[i * 2] as number, y: s.points[i * 2 + 1] as number })));
    r = union(r, { x: b.x - by, y: b.y - by, w: b.w + by * 2, h: b.h + by * 2 });
  }
  return r && intersect(r, { x: 0, y: 0, w: 1000, h: high });
}
