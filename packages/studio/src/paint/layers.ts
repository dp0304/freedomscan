/**
 * Paints layers on a page. The editor and the step that saves a page call the same code, so what is
 * seen is what is saved.
 *
 *   ctx.drawImage(page, 0, 0, w, h);
 *   paintLayers(ctx, layers, { width: w, height: h, assets, page: info, under: page });
 *
 * Draw the page first: marker and stamp multiply with what is on the canvas. `under` is the page
 * picture alone, which a mosaic takes its colours from.
 *
 * To save a page, get the context with `{ willReadFrequently: true }`: its pixels are read back anyway, and
 * some GPUs lose parts of a canvas (see `stage/gpu.ts`), which nobody would notice until it is printed.
 * Leave `alpha` alone: on an opaque canvas Chrome gives text coloured edges, which the editor doesn't show.
 */
import type { Ctx, ImageLayer, InkLayer, InkStroke, Layer, LayerAssets, LayerBox, MarginLayer, PageInfo, ShapeLayer, TextLayer } from "../types.ts";
import { context, dropCanvas, likeTarget, makeCanvas, type Canvas, type Source } from "./canvas.ts";
import { boundsOf, boxBounds, clamp, grow, intersect, rad, segmentDistance, toBox, union, type Rect } from "./geometry.ts";
import { fillStroke, MARKER_ALPHA, penWidth, strokeBounds } from "./ink.ts";
import { layoutMargin, paintMargin, paintWatermark } from "./marks.ts";
import { paintTiles, referenceOf, tileSize, tilesOf } from "./mosaic.ts";
import { isLinear, paintShape, shapeMultiplies, shapeOverlaps } from "./shapes.ts";
import { drawText, layoutLayer, settleText } from "./text.ts";

export interface PaintOptions {
  /** Size of the page on the canvas, in the context's current unit (pixels, when the canvas is the page). */
  width: number;
  height: number;
  /** Decoded pictures by key. Layers whose picture is missing are left out. */
  assets?: LayerAssets;
  /** Values for `{title}`, `{page}`, `{pages}` and `{date}`. */
  page?: PageInfo;
  /** The page picture, for `mosaic`. Without it the mosaic reads the canvas itself. */
  under?: Source;
}

const NO_PAGE: PageInfo = { title: "", page: 1, pages: 1, date: "" };

/** Everything a layer needs to paint itself. */
export interface PaintEnv {
  /** Page height in page units. */
  high: number;
  /** Device pixels per page unit. */
  scale: number;
  /** Part of the page that is on the canvas, in page units. */
  visible: Rect;
  assets: LayerAssets;
  page: PageInfo;
  /** Visible margin layers on the same edge: they share its width. */
  onEdge(l: MarginLayer): number;
  /** The page and all layers below `l`, in tiles. */
  tiles(l: ShapeLayer): Canvas | null;
}

/** Part of a layer that is blended as one. An ink layer has several when pen and marker alternate. */
export interface Plane {
  op: "source-over" | "multiply";
  /** Must be painted on its own canvas first (an eraser takes away, opacity applies to the whole). */
  apart: boolean;
  /** Paints pixels more than once: needs its own canvas when translucent. */
  overlaps: boolean;
  /** Draws in page units, at full opacity. */
  paint(g: Ctx): void;
}

// ---------------------------------------------------------------------------------------------
// Layer kinds
// ---------------------------------------------------------------------------------------------

/** Tints of an asset; a colour slider makes many, so only the last few are kept. */
const tints = new WeakMap<object, Map<string, Canvas>>();
function tinted(img: Source, tint: string): Canvas {
  let m = tints.get(img);
  if (!m) tints.set(img, (m = new Map()));
  let c = m.get(tint);
  if (!c) {
    const k = Math.min(1, 2048 / Math.max(img.width, img.height));
    c = makeCanvas(img.width * k, img.height * k);
    const g = context(c);
    g.imageSmoothingQuality = "high";
    g.drawImage(img, 0, 0, c.width, c.height);
    g.globalCompositeOperation = "source-in";
    g.fillStyle = tint;
    g.fillRect(0, 0, c.width, c.height);
    for (const [key, old] of m) {
      if (m.size < 3) break;
      dropCanvas(old);
      m.delete(key);
    }
    m.set(tint, c);
  }
  return c;
}

function place(g: Ctx, b: LayerBox): void {
  g.translate(b.cx, b.cy);
  if (b.rotation !== 0) g.rotate(rad(b.rotation));
}

function paintImage(g: Ctx, l: ImageLayer, img: Source): void {
  g.save();
  place(g, l);
  g.imageSmoothingEnabled = true;
  g.imageSmoothingQuality = "high";
  g.drawImage(l.tint ? (tinted(img, l.tint) as Source) : img, -l.w / 2, -l.h / 2, l.w, l.h);
  g.restore();
}

/** How far a text's background reaches beyond its box, in em. */
export const TEXT_PAD = { x: 0.16, y: 0.02 };

function paintText(g: Ctx, l: TextLayer): void {
  const t = layoutLayer(l);
  g.save();
  place(g, l);
  if (l.background) {
    const px = l.size * TEXT_PAD.x;
    const py = l.size * TEXT_PAD.y;
    const r = l.size * 0.12;
    const x = -l.w / 2 - px;
    const y = -l.h / 2 - py;
    const w = l.w + px * 2;
    const h = l.h + py * 2;
    g.fillStyle = l.background;
    g.beginPath();
    g.moveTo(x + r, y);
    g.arcTo(x + w, y, x + w, y + h, r);
    g.arcTo(x + w, y + h, x, y + h, r);
    g.arcTo(x, y + h, x, y, r);
    g.arcTo(x, y, x + w, y, r);
    g.closePath();
    g.fill();
  }
  drawText(g, t, -l.w / 2, -l.h / 2, { color: l.color, ...(l.underline ? { underline: true } : {}), ...(l.strike ? { strike: true } : {}) });
  g.restore();
}

const touch = (a: Rect | null, b: Rect | null): boolean => a !== null && b !== null && intersect(a, b) !== null;

/** Which plane each stroke belongs to: marker (multiply) and pen can't share one where they overlap. */
function inkPlanes(l: InkLayer, visible: Rect): Plane[] {
  const planes: { op: Plane["op"]; box: Rect | null; strokes: Set<InkStroke> }[] = [];
  const erases = l.strokes.some((s) => s.tool === "eraser");
  for (const s of l.strokes) {
    if (s.tool === "eraser" || s.points.length < 3) continue;
    const op = s.tool === "marker" ? "multiply" : "source-over";
    const box = strokeBounds(s);
    // Zoomed in on a page full of notes: only what can be seen.
    if (!touch(box, visible)) continue;
    let to: (typeof planes)[number] | undefined;
    for (let i = planes.length - 1; i >= 0; i--) {
      const p = planes[i] as (typeof planes)[number];
      if (p.op === op) {
        to = p;
        break;
      }
      if (touch(p.box, box)) break;
    }
    if (!to) planes.push((to = { op, box: null, strokes: new Set() }));
    to.strokes.add(s);
    to.box = union(to.box, box);
  }
  return planes.map((p) => ({
    op: p.op,
    apart: erases,
    overlaps: p.strokes.size > 1,
    paint(g) {
      let any = false;
      for (const s of l.strokes) {
        if (s.tool === "eraser") {
          if (!any) continue;
          g.save();
          g.globalCompositeOperation = "destination-out";
          fillStroke(g, s, "#000");
          g.restore();
        } else if (p.strokes.has(s)) {
          any = true;
          if (s.tool === "marker") {
            g.save();
            g.globalCompositeOperation = "multiply";
            g.globalAlpha *= MARKER_ALPHA;
            fillStroke(g, s);
            g.restore();
          } else fillStroke(g, s);
        }
      }
    },
  }));
}

/** What a layer draws, bottom to top. Empty for a mosaic (`paintLayer` handles it) and missing pictures. */
export function planesOf(layer: Layer, env: PaintEnv): Plane[] {
  const one = (paint: (g: Ctx) => void, o: Partial<Plane> = {}): Plane[] => [{ op: "source-over", apart: false, overlaps: false, paint, ...o }];
  switch (layer.kind) {
    case "image": {
      const img = env.assets[layer.asset];
      return img && img.width > 0 ? one((g) => paintImage(g, layer, img), { op: layer.blend === "multiply" ? "multiply" : "source-over" }) : [];
    }
    case "text": {
      const l = settleText(layer);
      return l.text === "" && !l.background ? [] : one((g) => paintText(g, l), { overlaps: Boolean(l.background || l.underline || l.strike) });
    }
    case "ink":
      return inkPlanes(layer, env.visible);
    case "shape":
      if (layer.shape === "mosaic") return [];
      return one(
        (g) => {
          g.save();
          place(g, layer);
          paintShape(g, layer, 1 / env.scale);
          g.restore();
        },
        { op: shapeMultiplies(layer) ? "multiply" : "source-over", overlaps: shapeOverlaps(layer) },
      );
    case "watermark":
      return one((g) => paintWatermark(g, layer, env.high, env.visible));
    case "margin":
      return one((g) => paintMargin(g, layer, env.page, env.high, env.onEdge(layer)));
  }
}

// ---------------------------------------------------------------------------------------------
// Painting
// ---------------------------------------------------------------------------------------------

/** Does a layer mix with what is below it, like ink on paper? */
export function multiplies(l: Layer): boolean {
  if (l.kind === "image") return l.blend === "multiply";
  if (l.kind === "ink") return l.strokes.some((s) => s.tool === "marker");
  return l.kind === "shape" && shapeMultiplies(l);
}

/** Opacity of a layer; a redaction is always solid. */
export const alphaOf = (l: Layer): number => (l.kind === "shape" && (l.shape === "redact" || l.shape === "mosaic") ? 1 : clamp(l.opacity ?? 1, 0, 1));

/** Paint `draw` on a canvas of its own and lay that over `ctx`, pixel for pixel. */
function apart(ctx: Ctx, env: PaintEnv, area: Rect, op: Plane["op"], alpha: number, draw: (g: Ctx) => void): void {
  const r = intersect(area, env.visible);
  if (!r) return;
  const m = ctx.getTransform();
  const straight = Math.abs(m.b) < 1e-9 && Math.abs(m.c) < 1e-9;
  const s = env.scale;
  const ox = straight ? m.e : 0;
  const oy = straight ? m.f : 0;
  const x0 = Math.floor(ox + r.x * s);
  const y0 = Math.floor(oy + r.y * s);
  const c = makeCanvas(Math.ceil(ox + (r.x + r.w) * s) - x0, Math.ceil(oy + (r.y + r.h) * s) - y0);
  const g = context(c);
  g.setTransform(s, 0, 0, s, ox - x0, oy - y0);
  draw(g);
  ctx.save();
  if (straight) ctx.setTransform(1, 0, 0, 1, 0, 0);
  else ctx.scale(1 / s, 1 / s);
  ctx.globalAlpha = alpha;
  ctx.globalCompositeOperation = op;
  ctx.drawImage(c as CanvasImageSource, x0, y0);
  ctx.restore();
  dropCanvas(c);
}

/** Paint one layer; the context is in page units. */
export function paintLayer(ctx: Ctx, layer: Layer, env: PaintEnv): void {
  if (layer.hidden) return;
  const bounds = layerBounds(layer, env);
  if (!bounds || !intersect(bounds, env.visible)) return;
  if (layer.kind === "shape" && layer.shape === "mosaic") {
    const tiles = env.tiles(layer);
    if (tiles) paintTiles(ctx, tiles, env.high, (g) => clipBox(g, layer));
    return;
  }
  const alpha = alphaOf(layer);
  if (alpha === 0) return;
  for (const p of planesOf(layer, env)) {
    if (p.apart || (alpha < 1 && p.overlaps)) apart(ctx, env, bounds, p.op, alpha, p.paint);
    else {
      ctx.save();
      ctx.globalCompositeOperation = p.op;
      ctx.globalAlpha = alpha;
      p.paint(ctx);
      ctx.restore();
    }
  }
}

function clipBox(g: Ctx, b: LayerBox): void {
  g.beginPath();
  const c = Math.cos(rad(b.rotation));
  const s = Math.sin(rad(b.rotation));
  const w = b.w / 2;
  const h = b.h / 2;
  for (const [x, y] of [
    [-w, -h],
    [w, -h],
    [w, h],
    [-w, h],
  ] as const)
    g.lineTo(b.cx + x * c - y * s, b.cy + x * s + y * c);
  g.closePath();
  g.clip();
}

/** Last mosaic background per page picture: dragging a mosaic must not redraw the page every frame. */
const references = new WeakMap<object, { below: Layer[]; assets: LayerAssets; page: PageInfo; canvas: Canvas; tiles: Map<number, Canvas> }>();

const sameList = (a: readonly Layer[], b: readonly Layer[]): boolean => a.length === b.length && a.every((l, i) => l === b[i]);

/**
 * The environment for painting `layers` with the context's current transform (page units already
 * applied). `loose`: the transform also moves the layer, so what lies off the page may come into view.
 */
export function paintEnv(ctx: Ctx, layers: readonly Layer[], o: PaintOptions, loose = false): PaintEnv {
  const high = (1000 * o.height) / Math.max(1, o.width);
  const m = ctx.getTransform();
  const scale = Math.hypot(m.a, m.b) || 1;
  const inv = m.inverse();
  const { width: cw, height: ch } = ctx.canvas;
  const at = (x: number, y: number) => ({ x: inv.a * x + inv.c * y + inv.e, y: inv.b * x + inv.d * y + inv.f });
  const seen = boundsOf([at(0, 0), at(cw, 0), at(cw, ch), at(0, ch)]);
  const env: PaintEnv = {
    high,
    scale,
    visible: loose ? seen : (intersect(seen, { x: 0, y: 0, w: 1000, h: high }) ?? { x: 0, y: 0, w: 0, h: 0 }),
    assets: o.assets ?? {},
    page: o.page ?? NO_PAGE,
    onEdge: (l) => {
      const edge = l.at.slice(0, 3);
      return layers.filter((k) => k.kind === "margin" && !k.hidden && k.at.slice(0, 3) === edge).length;
    },
    tiles(l) {
      const at0 = layers.indexOf(l);
      const below = layers.slice(0, at0 < 0 ? layers.length : at0).filter((k) => !k.hidden);
      const size = tileSize(l);
      let ref = o.under ? references.get(o.under) : undefined;
      if (!ref || !sameList(ref.below, below) || ref.assets !== env.assets || ref.page !== env.page) {
        const canvas = o.under ? referenceOf(o.under, high) : copyPage(ctx, high);
        // The canvas already shows the layers below; the page picture does not.
        if (o.under) {
          const g = context(canvas);
          paintLayers(g, below, { width: canvas.width, height: canvas.height, assets: env.assets, page: env.page, under: o.under });
        }
        ref = { below, assets: env.assets, page: env.page, canvas, tiles: new Map() };
        if (o.under) references.set(o.under, ref);
      }
      let t = ref.tiles.get(size);
      if (!t) {
        for (const old of ref.tiles.values()) if (ref.tiles.size > 3) dropCanvas(old);
        if (ref.tiles.size > 3) ref.tiles.clear();
        ref.tiles.set(size, (t = tilesOf(ref.canvas, high, size)));
      }
      return t;
    },
  };
  return env;
}

/** What is on the canvas where the page is, at one pixel per page unit. */
function copyPage(ctx: Ctx, high: number): Canvas {
  const c = makeCanvas(1000, high);
  const g = context(c);
  const m = ctx.getTransform().inverse();
  g.imageSmoothingQuality = "high";
  g.setTransform(m.a, m.b, m.c, m.d, m.e, m.f);
  g.drawImage(ctx.canvas as CanvasImageSource, 0, 0);
  return c;
}

export function paintLayers(ctx: Ctx, layers: readonly Layer[], o: PaintOptions): void {
  const high = (1000 * o.height) / Math.max(1, o.width);
  ctx.save();
  ctx.scale(o.width / 1000, o.width / 1000);
  ctx.beginPath();
  ctx.rect(0, 0, 1000, high);
  ctx.clip();
  likeTarget(ctx, () => {
    const env = paintEnv(ctx, layers, o);
    for (const l of layers) paintLayer(ctx, l, env);
  });
  ctx.restore();
}

// ---------------------------------------------------------------------------------------------
// Where layers are
// ---------------------------------------------------------------------------------------------

const inkBoxes = new WeakMap<InkLayer, Rect | null>();
function inkBounds(l: InkLayer): Rect | null {
  let r = inkBoxes.get(l);
  if (r === undefined) {
    r = null;
    for (const s of l.strokes) if (s.tool !== "eraser") r = union(r, strokeBounds(s));
    inkBoxes.set(l, r);
  }
  return r;
}

/** The box a layer is selected and moved by; null for layers that belong to the whole page. */
export function boxOf(l: Layer): LayerBox | null {
  switch (l.kind) {
    case "text":
      return settleText(l);
    case "image":
    case "shape":
      return l;
    case "ink": {
      const r = inkBounds(l);
      return r ? { cx: r.x + r.w / 2, cy: r.y + r.h / 2, w: r.w, h: r.h, rotation: 0 } : null;
    }
    default:
      return null;
  }
}

/** Upright rectangle around everything a layer paints, in page units; null when it paints nothing. */
export function layerBounds(l: Layer, env: { high: number; page?: PageInfo; onEdge?(l: MarginLayer): number }): Rect | null {
  switch (l.kind) {
    case "image":
      return boxBounds(l, 1);
    case "text": {
      const t = settleText(l);
      // Italics, descenders and the background reach past the box.
      return boxBounds(t, t.size * 0.3);
    }
    case "ink": {
      const r = inkBounds(l);
      return r ? grow(r, 1) : null;
    }
    case "shape":
      return boxBounds(isLinear(l) ? { ...l, h: Math.max(l.h, l.strokeWidth * (l.shape === "arrow" ? 4.6 : 1)) } : l, l.shape === "highlight" || l.shape === "check" || l.shape === "cross" ? Math.max(l.strokeWidth, l.h * 0.12) : 1);
    case "watermark":
      return { x: 0, y: 0, w: 1000, h: env.high };
    case "margin":
      return grow(layoutMargin(l, env.page ?? NO_PAGE, env.high, env.onEdge?.(l) ?? 1).box, l.size * 0.3);
  }
}

export interface HitOptions {
  /** How far off a finger may be, in page units. */
  tolerance?: number;
  /** Page height in page units; needed for margin layers at the bottom. */
  high?: number;
  page?: PageInfo;
  /** Also find locked layers. */
  locked?: boolean;
}

/** Is there ink at the point? Erased parts don't count. */
function hitInk(l: InkLayer, x: number, y: number, tol: number): boolean {
  for (let i = l.strokes.length - 1; i >= 0; i--) {
    const s = l.strokes[i] as InkStroke;
    const p = s.points;
    let near = false;
    const reach = (k: number): number => (s.tool === "pen" ? penWidth(s.width, p[k + 2] as number) : s.width) / 2 + (s.tool === "eraser" ? 0 : tol);
    for (let k = 0; k + 2 < p.length && !near; k += 3) {
      const n = k + 5 < p.length ? k + 3 : k;
      near = segmentDistance(x, y, p[k] as number, p[k + 1] as number, p[n] as number, p[n + 1] as number) <= Math.max(reach(k), reach(n));
    }
    if (near) return s.tool !== "eraser";
  }
  return false;
}

/**
 * The topmost layer at a point, or null. The outline of an empty box counts before its inside, so
 * a circle drawn around some text does not keep the text from being picked. Watermarks cover the
 * whole page and are never hit.
 */
export function hitTest(layers: readonly Layer[], x: number, y: number, o: HitOptions = {}): Layer | null {
  const tol = o.tolerance ?? 0;
  let loose: Layer | null = null;
  for (let i = layers.length - 1; i >= 0; i--) {
    const l = layers[i] as Layer;
    if (l.hidden || (l.locked && !o.locked) || l.kind === "watermark") continue;
    if (l.kind === "margin") {
      if (o.high === undefined) continue;
      const { box } = layoutMargin(l, o.page ?? NO_PAGE, o.high, 1);
      if (x >= box.x - tol && x <= box.x + box.w + tol && y >= box.y - tol && y <= box.y + box.h + tol) return l;
      continue;
    }
    if (l.kind === "ink") {
      if (hitInk(l, x, y, tol)) return l;
      continue;
    }
    const b = boxOf(l) as LayerBox;
    const p = toBox(b, x, y);
    const dx = Math.abs(p.x) - b.w / 2;
    const dy = Math.abs(p.y) - (l.kind === "shape" && isLinear(l) ? Math.max(l.strokeWidth * 1.6, 4) : b.h / 2);
    if (dx > tol || dy > tol) continue;
    if (l.kind === "shape" && (l.shape === "rect" || l.shape === "oval") && l.fill === null) {
      const edge = l.shape === "rect" ? Math.max(dx, dy) : (Math.hypot(p.x / (b.w / 2), p.y / (b.h / 2)) - 1) * (Math.min(b.w, b.h) / 2);
      if (Math.abs(edge) <= l.strokeWidth + tol) return l;
      if (edge < 0) loose ??= l;
      continue;
    }
    return l;
  }
  return loose;
}
