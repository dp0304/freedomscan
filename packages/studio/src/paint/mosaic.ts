/**
 * Mosaic: the page below in coarse tiles.
 *
 * Tiles lie on a grid fixed to the page and take their colour from the page at one fixed
 * resolution, so they look the same in the editor and in the saved page, and don't swim while the
 * box is dragged.
 */
import type { Ctx, ShapeLayer } from "../types.ts";
import { context, dropCanvas, makeCanvas, shrink, type Canvas, type Source } from "./canvas.ts";
import { clamp } from "./geometry.ts";

/** Tile sizes to choose from: in steps, so the pattern doesn't boil while the box is resized. */
const STEPS = [14, 17, 20, 24, 29, 35, 42, 50, 60, 72, 80];

/** Tile size in page units: `strokeWidth` when set, else from the box, never fine enough to read through. */
export function tileSize(l: ShapeLayer): number {
  if (l.strokeWidth > 0) return clamp(l.strokeWidth, 14, 80);
  const want = Math.min(l.w, l.h) / 4;
  return STEPS.reduce((a, b) => (Math.abs(b - want) < Math.abs(a - want) ? b : a));
}

/** The page in tiles, one pixel each. `reference` shows the page and the layers below. */
export function tilesOf(reference: Canvas, high: number, size: number): Canvas {
  const cols = Math.max(1, Math.round(1000 / size));
  const rows = Math.max(1, Math.round(high / size));
  return shrink(reference as Source, cols, rows);
}

/** The page picture at one pixel per page unit. */
export function referenceOf(under: Source, high: number): Canvas {
  // An own copy even when the size already fits: layers are painted on it.
  if (under.width <= 1000) {
    const c = makeCanvas(1000, high);
    const g = context(c);
    g.imageSmoothingQuality = "high";
    g.drawImage(under, 0, 0, c.width, c.height);
    return c;
  }
  return shrink(under, 1000, high);
}

/** Paint in page coordinates (not moved to the layer's centre). */
export function paintTiles(ctx: Ctx, tiles: Canvas, high: number, clip: (ctx: Ctx) => void): void {
  ctx.save();
  clip(ctx);
  ctx.imageSmoothingEnabled = false;
  ctx.globalAlpha = 1;
  ctx.drawImage(tiles as CanvasImageSource, 0, 0, 1000, high);
  ctx.restore();
}

export { dropCanvas };
