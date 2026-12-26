/** Shapes, light and texture. Everything takes lengths in the units of the current transform. */
import type { Box, Ctx } from "../types.ts";
import { contextOf, deviceScale, makeCanvas } from "./canvas.ts";
import { alpha } from "./color.ts";
import { clamp, seeded, TAU } from "./math.ts";

export type Paint = string | CanvasGradient | CanvasPattern;
export type Stops = readonly (readonly [number, string])[];

const paths = new Map<string, Path2D>();
/** SVG path data as a reusable path. */
export function svg(d: string): Path2D {
  let p = paths.get(d);
  if (!p) paths.set(d, (p = new Path2D(d)));
  return p;
}

export type Radii = number | readonly [number, number, number, number];
/** Adds a rounded rectangle to the current path (`roundRect` is missing in older WebViews). */
export function roundRect(ctx: Ctx | Path2D, b: Box, r: Radii): void {
  const max = Math.min(b.w, b.h) / 2;
  const [tl, tr, br, bl] = (typeof r === "number" ? [r, r, r, r] : r).map((v) => clamp(v, 0, max)) as [number, number, number, number];
  const { x, y, w, h } = b;
  ctx.moveTo(x + tl, y);
  ctx.lineTo(x + w - tr, y);
  if (tr) ctx.arcTo(x + w, y, x + w, y + tr, tr);
  ctx.lineTo(x + w, y + h - br);
  if (br) ctx.arcTo(x + w, y + h, x + w - br, y + h, br);
  ctx.lineTo(x + bl, y + h);
  if (bl) ctx.arcTo(x, y + h, x, y + h - bl, bl);
  ctx.lineTo(x, y + tl);
  if (tl) ctx.arcTo(x, y, x + tl, y, tl);
  ctx.closePath();
}

export function fillBox(ctx: Ctx, b: Box, fill: Paint, r: Radii = 0): void {
  ctx.fillStyle = fill;
  if (!r) {
    ctx.fillRect(b.x, b.y, b.w, b.h);
    return;
  }
  ctx.beginPath();
  roundRect(ctx, b, r);
  ctx.fill();
}

export function strokeBox(ctx: Ctx, b: Box, stroke: Paint, width: number, r: Radii = 0): void {
  ctx.strokeStyle = stroke;
  ctx.lineWidth = width;
  ctx.beginPath();
  roundRect(ctx, b, r);
  ctx.stroke();
}

export function disc(ctx: Ctx, x: number, y: number, r: number, fill: Paint): void {
  ctx.fillStyle = fill;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, TAU);
  ctx.fill();
}

export function ring(ctx: Ctx, x: number, y: number, r: number, stroke: Paint, width: number): void {
  ctx.strokeStyle = stroke;
  ctx.lineWidth = width;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, TAU);
  ctx.stroke();
}

export function rule(ctx: Ctx, x0: number, y0: number, x1: number, y1: number, stroke: Paint, width: number, dash?: readonly number[]): void {
  ctx.save();
  ctx.strokeStyle = stroke;
  ctx.lineWidth = width;
  if (dash) ctx.setLineDash([...dash]);
  ctx.beginPath();
  ctx.moveTo(x0, y0);
  ctx.lineTo(x1, y1);
  ctx.stroke();
  ctx.restore();
}

export function linear(ctx: Ctx, x0: number, y0: number, x1: number, y1: number, stops: Stops): CanvasGradient {
  const g = ctx.createLinearGradient(x0, y0, x1, y1);
  for (const [at, c] of stops) g.addColorStop(at, c);
  return g;
}
export function radial(ctx: Ctx, x: number, y: number, r0: number, r1: number, stops: Stops): CanvasGradient {
  const g = ctx.createRadialGradient(x, y, r0, x, y, r1);
  for (const [at, c] of stops) g.addColorStop(at, c);
  return g;
}

/** Shadow for everything drawn until `restore`. Canvas shadows ignore the transform, so scale them here. */
export function shadow(ctx: Ctx, color: string, blur: number, dx = 0, dy = 0): void {
  const k = deviceScale(ctx);
  ctx.shadowColor = color;
  ctx.shadowBlur = blur * k;
  ctx.shadowOffsetX = dx * k;
  ctx.shadowOffsetY = dy * k;
}
export function noShadow(ctx: Ctx): void {
  ctx.shadowColor = "transparent";
  ctx.shadowBlur = 0;
  ctx.shadowOffsetX = 0;
  ctx.shadowOffsetY = 0;
}

/** save → paint → restore. */
export function scoped(ctx: Ctx, paint: () => void): void {
  ctx.save();
  paint();
  ctx.restore();
}

/** Draw in a coordinate system moved to (`x`, `y`), turned and scaled. */
export function at(ctx: Ctx, x: number, y: number, o: { rotate?: number; scale?: number; flip?: boolean }, paint: () => void): void {
  ctx.save();
  ctx.translate(x, y);
  if (o.rotate) ctx.rotate(o.rotate);
  if (o.scale !== undefined || o.flip) ctx.scale((o.scale ?? 1) * (o.flip ? -1 : 1), o.scale ?? 1);
  paint();
  ctx.restore();
}

// ---------------------------------------------------------------------------------------------
// Texture
// ---------------------------------------------------------------------------------------------

const TILE = 256;
const tiles = new Map<string, OffscreenCanvas>();

/** Grey noise tile: `soft` for paper fibres (blurred), otherwise fine grain. */
function noiseTile(soft: boolean): OffscreenCanvas {
  const key = soft ? "soft" : "fine";
  const found = tiles.get(key);
  if (found) return found;
  const c = makeCanvas(TILE, TILE);
  const g = contextOf(c);
  const img = g.createImageData(TILE, TILE);
  const rnd = seeded(soft ? 77 : 21);
  const v = new Float32Array(TILE * TILE);
  for (let i = 0; i < v.length; i++) v[i] = rnd() - 0.5;
  if (soft) {
    // Two passes of a wrapped box blur along x, one along y: short horizontal fibres.
    blurWrap(v, 5, 1);
    blurWrap(v, 3, 1);
    blurWrap(v, 2, TILE);
    let max = 0;
    for (const x of v) max = Math.max(max, Math.abs(x));
    for (let i = 0; i < v.length; i++) v[i] = (v[i] as number) / (2 * max);
  }
  for (let i = 0; i < v.length; i++) {
    const s = v[i] as number;
    const o = i * 4;
    const tone = s > 0 ? 255 : 0;
    img.data[o] = tone;
    img.data[o + 1] = tone;
    img.data[o + 2] = tone;
    img.data[o + 3] = Math.min(255, Math.abs(s) * 510);
  }
  g.putImageData(img, 0, 0);
  tiles.set(key, c);
  return c;
}

function blurWrap(v: Float32Array, r: number, step: number): void {
  const src = v.slice();
  const row = step === 1;
  for (let a = 0; a < TILE; a++) {
    for (let b = 0; b < TILE; b++) {
      let sum = 0;
      for (let d = -r; d <= r; d++) {
        const p = (b + d + TILE) % TILE;
        sum += (row ? src[a * TILE + p] : src[p * TILE + a]) as number;
      }
      v[row ? a * TILE + b : b * TILE + a] = sum / (2 * r + 1);
    }
  }
}

/** Paper: a hint of fibres and grain over `b`. `amount` about 0.03–0.12. */
export function paperTexture(ctx: Ctx, b: Box, amount: number, unit = 1.6): void {
  ctx.save();
  ctx.beginPath();
  ctx.rect(b.x, b.y, b.w, b.h);
  ctx.clip();
  for (const [soft, a] of [
    [true, amount],
    [false, amount * 0.55],
  ] as const) {
    const p = ctx.createPattern(noiseTile(soft), "repeat");
    if (!p) continue;
    ctx.save();
    ctx.translate(b.x, b.y);
    ctx.scale(unit, unit);
    ctx.globalAlpha = a;
    ctx.fillStyle = p;
    ctx.fillRect(0, 0, b.w / unit, b.h / unit);
    ctx.restore();
  }
  ctx.restore();
}

/** Darker towards the corners. */
export function vignette(ctx: Ctx, b: Box, color: string, strength: number): void {
  const r = Math.hypot(b.w, b.h) / 2;
  fillBox(
    ctx,
    b,
    radial(ctx, b.x + b.w / 2, b.y + b.h / 2, r * 0.45, r, [
      [0, alpha(color, 0)],
      [1, alpha(color, strength)],
    ]),
  );
}

// ---------------------------------------------------------------------------------------------
// Metal
// ---------------------------------------------------------------------------------------------

export const GOLD: Stops = [
  [0, "#E9C987"],
  [0.18, "#FBEBC2"],
  [0.36, "#D9AE63"],
  [0.55, "#F7E3B0"],
  [0.74, "#C8964B"],
  [1, "#EFD49A"],
];
/** Quieter gold for thin lines and small type. */
export const GOLD_SOFT: Stops = [
  [0, "#E7C98C"],
  [0.5, "#F3DFB0"],
  [1, "#D3A75F"],
];

/** Gold foil across a box, slightly diagonal. */
export const gold = (ctx: Ctx, b: Box, stops: Stops = GOLD): CanvasGradient => linear(ctx, b.x, b.y, b.x + b.w, b.y + b.h * 0.6 + b.w * 0.15, stops);

/** The same as a text fill for `put`. */
export const goldFill =
  (stops: Stops = GOLD) =>
  (ctx: Ctx, w: number, h: number): CanvasGradient =>
    linear(ctx, 0, 0, w, h * 0.8, stops);
export const fillDown =
  (stops: Stops) =>
  (ctx: Ctx, _w: number, h: number): CanvasGradient =>
    linear(ctx, 0, 0, 0, h, stops);
export const fillAcross =
  (stops: Stops) =>
  (ctx: Ctx, w: number, _h: number): CanvasGradient =>
    linear(ctx, 0, 0, w, 0, stops);
