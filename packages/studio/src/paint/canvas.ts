/** Off-screen canvases that work in a page and in a worker. */
import type { Ctx } from "../types.ts";

export type Canvas = OffscreenCanvas | HTMLCanvasElement;
export type Source = CanvasImageSource & { width: number; height: number };

export function makeCanvas(width: number, height: number): Canvas {
  const w = Math.max(1, Math.round(width));
  const h = Math.max(1, Math.round(height));
  if (typeof OffscreenCanvas !== "undefined") return new OffscreenCanvas(w, h);
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  return c;
}

/** Canvases made now are painted by the CPU. Painting never waits for anything, so one switch is enough. */
let cpu = false;

/** Should the canvases of the painter be painted by the CPU from now on? Returns the old answer. */
export function paintOnCpu(on: boolean): boolean {
  const was = cpu;
  cpu = on;
  return was;
}

/**
 * Run `draw` with helper canvases of the same kind as `target`: laying a canvas of the GPU over one of the
 * CPU means waiting for the GPU every time. (`willReadFrequently` is how a page asks for the CPU.)
 */
export function likeTarget<T>(target: Ctx, draw: () => T): T {
  const was = cpu;
  // Older browsers can't tell; then the switch stays as it is.
  cpu ||= (target as CanvasRenderingContext2D).getContextAttributes?.()?.willReadFrequently === true;
  try {
    return draw();
  } finally {
    cpu = was;
  }
}

export function context(c: Canvas): Ctx {
  const g = c.getContext("2d", cpu ? { willReadFrequently: true } : undefined) as Ctx | null;
  if (!g) throw new Error("2D canvas is not available");
  return g;
}

/** A canvas of the GPU, whatever the switch says: for those that only get finished pictures. */
export function gpuContext(c: Canvas): Ctx {
  const g = c.getContext("2d") as Ctx | null;
  if (!g) throw new Error("2D canvas is not available");
  return g;
}

/** Give the pixels back at once: Safari keeps dead canvases until the next garbage collection. */
export function dropCanvas(c: Canvas | null | undefined): void {
  if (!c) return;
  c.width = 0;
  c.height = 0;
}

/**
 * Shrink a picture by halves, so every source pixel counts. One big step of the built-in scaler
 * skips pixels in some browsers, which makes thin strokes flicker and mosaics noisy.
 */
export function shrink(src: Source, width: number, height: number, open: (c: Canvas) => Ctx = context): Canvas {
  const tw = Math.max(1, Math.round(width));
  const th = Math.max(1, Math.round(height));
  let from: Source = src;
  let w = src.width;
  let h = src.height;
  let own: Canvas | null = null;
  for (;;) {
    const nw = Math.max(tw, Math.ceil(w / 2));
    const nh = Math.max(th, Math.ceil(h / 2));
    const c = makeCanvas(nw, nh);
    const g = open(c);
    g.imageSmoothingEnabled = true;
    g.imageSmoothingQuality = "high";
    g.drawImage(from, 0, 0, w, h, 0, 0, nw, nh);
    dropCanvas(own);
    if (nw === tw && nh === th) return c;
    own = c;
    from = c;
    w = nw;
    h = nh;
  }
}
