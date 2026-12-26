/** Canvases and pictures. */
import type { Box, Canvas, Ctx, LazyPicture, Picture, PictureSource, Size } from "../types.ts";

export function makeCanvas(width: number, height: number): Canvas {
  const w = Math.max(1, Math.round(width));
  const h = Math.max(1, Math.round(height));
  if (typeof OffscreenCanvas !== "undefined") return new OffscreenCanvas(w, h);
  // Browsers without OffscreenCanvas run this in the page.
  const doc = (globalThis as { document?: { createElement(tag: "canvas"): HTMLCanvasElement } }).document;
  if (!doc) throw new Error("@freedomscan/studio: no canvas here");
  const c = doc.createElement("canvas");
  c.width = w;
  c.height = h;
  return c as unknown as Canvas;
}

/**
 * Pages are read back once they are drawn, so they stay in memory: `willReadFrequently` keeps them off the GPU,
 * where some Android devices lose parts of a large canvas.
 */
export function contextOf(canvas: Canvas, options?: CanvasRenderingContext2DSettings): OffscreenCanvasRenderingContext2D {
  const ctx = canvas.getContext("2d", { willReadFrequently: true, ...options }) as OffscreenCanvasRenderingContext2D | null;
  if (!ctx) throw new Error("@freedomscan/studio: the canvas is too large for this device");
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  return ctx;
}

/** Give the memory back now: iOS counts canvases until they are collected. */
export function freeCanvas(canvas: Canvas): void {
  canvas.width = 1;
  canvas.height = 1;
}

/** Draw on a transparent canvas of its own, then put it down in one piece (group opacity, masks, shadows). */
export function group(ctx: Ctx, size: Size, paint: (g: OffscreenCanvasRenderingContext2D) => void, put: (layer: Canvas) => void): void {
  const layer = makeCanvas(size.width, size.height);
  const g = contextOf(layer);
  g.setTransform(ctx.getTransform());
  paint(g);
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  put(layer);
  ctx.restore();
  freeCanvas(layer);
}

// ---------------------------------------------------------------------------------------------
// Pictures
// ---------------------------------------------------------------------------------------------

export const isLazy = (p: PictureSource): p is LazyPicture => typeof (p as LazyPicture).load === "function";

/** Use a picture and release it again. */
export async function withPicture<T>(source: PictureSource, use: (p: Picture) => T | Promise<T>): Promise<T> {
  if (!isLazy(source)) return use(source);
  const p = await source.load();
  try {
    return await use(p);
  } finally {
    source.free?.(p);
  }
}

export function coverRect(size: Size, box: Box, focus: { x: number; y: number } = { x: 0.5, y: 0.5 }): Box {
  const k = Math.max(box.w / size.width, box.h / size.height);
  const w = size.width * k;
  const h = size.height * k;
  return { x: box.x + (box.w - w) * focus.x, y: box.y + (box.h - h) * focus.y, w, h };
}

export function containRect(size: Size, box: Box): Box {
  const k = Math.min(box.w / size.width, box.h / size.height);
  const w = size.width * k;
  const h = size.height * k;
  return { x: box.x + (box.w - w) / 2, y: box.y + (box.h - h) / 2, w, h };
}

/**
 * Shrinking by more than half in one step skips pixels in some browsers (text turns to dust), so
 * halve first. Returns the picture itself when it is not much larger than needed.
 */
function halved(p: Picture, targetW: number, targetH: number): { image: Picture; free: () => void } {
  let image: Picture = p;
  let w = p.width;
  let h = p.height;
  let own: Canvas | null = null;
  while (w > targetW * 2 && h > targetH * 2 && w > 2 && h > 2) {
    const nw = Math.max(1, Math.ceil(w / 2));
    const nh = Math.max(1, Math.ceil(h / 2));
    const c = makeCanvas(nw, nh);
    contextOf(c).drawImage(image, 0, 0, nw, nh);
    if (own) freeCanvas(own);
    own = c;
    image = c;
    w = nw;
    h = nh;
  }
  return { image, free: () => own && freeCanvas(own) };
}

/** How many device pixels one unit of the current transform is. */
export function deviceScale(ctx: Ctx): number {
  const m = ctx.getTransform();
  return Math.sqrt(Math.abs(m.a * m.d - m.b * m.c)) || 1;
}

/** Draw a whole picture into `box`. */
export function drawPicture(ctx: Ctx, p: Picture, box: Box): void {
  const k = deviceScale(ctx);
  const { image, free } = halved(p, box.w * k, box.h * k);
  ctx.save();
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(image, box.x, box.y, box.w, box.h);
  ctx.restore();
  free();
}

/**
 * Fill `box` with a picture. A picture of a very different shape (a receipt in a square) would lose
 * most of itself when cropped: it is shown whole on a soft, blurred copy of itself instead.
 * Clip to the wanted outline before the call.
 */
export function fillWithPicture(ctx: Ctx, p: Picture, box: Box, focus?: { x: number; y: number }): void {
  const ratio = p.width / p.height / (box.w / box.h);
  if (ratio > 0.45 && ratio < 2.2) {
    drawPicture(ctx, p, coverRect(p, box, focus));
    return;
  }
  // A 24 px copy stretched over the box is a cheap, smooth blur.
  const tiny = makeCanvas(24, Math.max(4, Math.round((24 * box.h) / box.w)));
  const t = contextOf(tiny);
  const c = coverRect(p, { x: 0, y: 0, w: tiny.width, h: tiny.height });
  const { image, free } = halved(p, c.w, c.h);
  t.drawImage(image, c.x, c.y, c.w, c.h);
  free();
  ctx.save();
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(tiny, box.x, box.y, box.w, box.h);
  ctx.fillStyle = "rgba(255,255,255,0.28)";
  ctx.fillRect(box.x, box.y, box.w, box.h);
  ctx.restore();
  freeCanvas(tiny);
  const pad = Math.min(box.w, box.h) * 0.05;
  const inner = containRect(p, { x: box.x + pad, y: box.y + pad, w: box.w - pad * 2, h: box.h - pad * 2 });
  ctx.save();
  ctx.shadowColor = "rgba(20,24,40,0.28)";
  ctx.shadowBlur = Math.min(box.w, box.h) * 0.05 * deviceScale(ctx);
  ctx.shadowOffsetY = Math.min(box.w, box.h) * 0.012 * deviceScale(ctx);
  drawPicture(ctx, p, inner);
  ctx.restore();
}
