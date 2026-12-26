/** Printed pages: real sizes in millimetres, canvases that phones can hold. */
import type { Canvas, Millimetres, Orientation, PaperId, Sheet } from "../types.ts";
import { contextOf, makeCanvas } from "./canvas.ts";

const IN = 25.4;
export const PAPERS: Readonly<Record<PaperId, Millimetres>> = {
  a4: { widthMm: 210, heightMm: 297 },
  a3: { widthMm: 297, heightMm: 420 },
  a5: { widthMm: 148, heightMm: 210 },
  letter: { widthMm: 215.9, heightMm: 279.4 },
  "4x6": { widthMm: 101.6, heightMm: 152.4 },
  "5x7": { widthMm: 127, heightMm: 177.8 },
  "3.5x5": { widthMm: 88.9, heightMm: 127 },
  square: { widthMm: 200, heightMm: 200 },
};

/** Size of a paper, turned if asked. */
export function paperSize(paper: PaperId | Millimetres | undefined, orientation?: Orientation): Millimetres {
  const p = typeof paper === "object" ? paper : (PAPERS[paper ?? "a4"] ?? PAPERS.a4);
  const w = Math.min(Math.max(p.widthMm, 10), 1200);
  const h = Math.min(Math.max(p.heightMm, 10), 1200);
  if (!orientation) return { widthMm: w, heightMm: h };
  const [short, long] = w < h ? [w, h] : [h, w];
  return orientation === "portrait" ? { widthMm: short, heightMm: long } : { widthMm: long, heightMm: short };
}

/** iOS gives no canvas above 16 777 216 pixels. */
export const MAX_PIXELS = 16_777_216;

/** The wanted resolution, or what the largest possible canvas allows (A3 at 300 dpi is just too much). */
export function safeDpi(size: Millimetres, dpi: number): number {
  const wanted = Math.min(Math.max(dpi, 30), 1200);
  const px = ((size.widthMm * size.heightMm) / (IN * IN)) * wanted * wanted;
  return px <= MAX_PIXELS ? wanted : wanted * Math.sqrt(MAX_PIXELS / px) * 0.999;
}

/** White page with a context scaled to millimetres. */
export function mmPage(size: Millimetres, dpi: number, background: string | null = "#ffffff"): { canvas: Canvas; ctx: OffscreenCanvasRenderingContext2D; dpi: number } {
  const real = safeDpi(size, dpi);
  const canvas = makeCanvas((size.widthMm / IN) * real, (size.heightMm / IN) * real);
  const ctx = contextOf(canvas);
  if (background) {
    ctx.fillStyle = background;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  }
  ctx.scale(canvas.width / size.widthMm, canvas.height / size.heightMm);
  return { canvas, ctx, dpi: real };
}

export const sheetOf = (canvas: Canvas, size: Millimetres, index: number, count: number): Sheet => ({ canvas, widthMm: size.widthMm, heightMm: size.heightMm, index, count });

/** Everything an async generator gives, as a list. */
export async function collect<T>(from: AsyncIterable<T>): Promise<T[]> {
  const out: T[] = [];
  for await (const v of from) out.push(v);
  return out;
}

