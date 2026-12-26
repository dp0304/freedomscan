/**
 * Puts a frame together: background, page, layers.
 *
 * At rest the page and all layers that don't change lie in one bitmap, the base; a frame is the
 * base plus the layer under the finger. While the page moves, frames are made from the page picture
 * and the layers' sprites. Both end in the same pixels as `paintLayers`, apart from rounding.
 *
 * On a GPU that forgets parts of a canvas (`gpu.ts`) the CPU paints the sprites, and base and screen get
 * only finished pictures. When one of them multiplies, the frame is put together on a canvas of its own:
 * handles painted on the screen after a `multiply` would take away everything around them.
 */
import { context, dropCanvas, gpuContext, makeCanvas, type Canvas } from "../paint/canvas.ts";
import { fillStroke, MARKER_ALPHA } from "../paint/ink.ts";
import { alphaOf, multiplies, paintEnv, paintLayer, paintLayers, type PaintEnv } from "../paint/layers.ts";
import type { Rect } from "../paint/geometry.ts";
import type { Ctx, InkLayer, InkStroke, Layer, LayerAssets, LayerId, PageInfo } from "../types.ts";
import type { Frame, View } from "./camera.ts";
import { apply, matrixOf, type Change } from "./edit.ts";
import { Paper } from "./paper.ts";
import type { Picture } from "./picture.ts";
import { dropSprite, makeSprite, Sprites, type Sprite } from "./sprites.ts";

export interface Shot {
  frame: Frame;
  view: View;
  /** The page is being zoomed or panned: fast before sharp. */
  moving: boolean;
  background: string;
  dark: boolean;
  layers: readonly Layer[];
  assets: LayerAssets;
  page: PageInfo;
  /** Layers from this index on are painted on every frame, those below are in the base. */
  from: number;
  /** A layer being moved, scaled or turned. */
  change: { id: LayerId; by: Change } | null;
  /** A layer that is another one on every frame (a box that is being pulled): not worth a sprite. */
  draft: LayerId | null;
  /** Ink being drawn right now, on top of the layers below `from`. */
  stroke: { s: InkStroke; opacity: number } | null;
  /** Ink layers that an eraser is working on, as pictures it has already bitten into. */
  erased: ReadonlyMap<LayerId, Sprite> | null;
}

/** Undo the noise of `x / dpr * dpr`: whole pixels are drawn without resampling. */
export const whole = (v: number): number => (Math.abs(v - Math.round(v)) < 1e-6 ? Math.round(v) : v);

const isMosaic = (l: Layer): boolean => l.kind === "shape" && l.shape === "mosaic";
/** Ink with more points than this is moved as a picture. */
const HEAVY_INK = 1500;
const heavy = (l: Layer): boolean => l.kind === "ink" && (l as InkLayer).strokes.reduce((n, s) => n + s.points.length / 3, 0) > HEAVY_INK;

const sameView = (a: View, b: View): boolean => a.s === b.s && a.x === b.x && a.y === b.y;
const sameList = (a: readonly Layer[], b: readonly Layer[], n: number): boolean => {
  if (a.length !== n) return false;
  for (let i = 0; i < n; i++) if (a[i] !== b[i]) return false;
  return true;
};

interface Key {
  view: View;
  layers: readonly Layer[];
  assets: LayerAssets;
  page: PageInfo;
  picture: Picture | null;
  background: string;
  w: number;
  h: number;
}

const FADE = 160;

/** `c`, or a new canvas when it has another size. */
function sized(c: Canvas | null, w: number, h: number): Canvas {
  if (c && c.width === w && c.height === h) return c;
  dropCanvas(c);
  return makeCanvas(w, h);
}

export class Scene {
  readonly sprites = new Sprites();
  private readonly paper = new Paper();
  private base: Canvas | null = null;
  private key: Key | null = null;
  private ghost: { c: Canvas; t0: number } | null = null;
  private shown: Picture | null = null;
  /** Only when the GPU can't be trusted: the frame before it goes to the screen, and the stroke being drawn. */
  private mix: Canvas | null = null;
  private wet: Canvas | null = null;
  /** Times the base was painted, for tests and the developer page. */
  repaints = 0;

  /** `careful`: the GPU can't be trusted, see the top of this file. */
  constructor(private readonly careful = false) {}

  get picture(): Picture | null {
    return this.shown;
  }

  /** The old picture is still visible through the new one. */
  get fading(): boolean {
    return this.ghost !== null;
  }

  /** How much of the old picture is left, 1 → 0. */
  ghostly(now: number): number {
    return this.ghost ? Math.max(0, 1 - (now - this.ghost.t0) / FADE) : 0;
  }

  /** Show another page picture; what is on screen fades into it. */
  setPicture(p: Picture | null, now: number, fade: boolean): void {
    if (fade && this.base && this.key) {
      const c = this.ghost?.c ?? makeCanvas(this.base.width, this.base.height);
      const g = gpuContext(c);
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.globalAlpha = 1;
      g.drawImage(this.base as CanvasImageSource, 0, 0);
      this.ghost = { c, t0: now };
    }
    this.shown = p;
    this.key = null;
  }

  invalidate(): void {
    this.key = null;
  }

  private env(g: Ctx, s: Shot, layers: readonly Layer[] = s.layers, loose = false): PaintEnv {
    return paintEnv(g, layers, { width: 1000, height: s.frame.high, assets: s.assets, page: s.page, ...(this.shown ? { under: this.shown.full } : {}) }, loose);
  }

  /** Page rectangle in device px. */
  private rect(s: Shot): { k: number; x: number; y: number; w: number; h: number } {
    const { dpr, high } = s.frame;
    const k = s.view.s * dpr;
    return { k, x: whole(s.view.x * dpr), y: whole(s.view.y * dpr), w: whole(1000 * k), h: high * k };
  }

  /** Paint the frame. True while a fade runs. */
  paint(screen: Ctx, shot: Shot, now: number): boolean {
    const r = this.rect(shot);
    const s = this.careful ? this.settled(shot, r) : shot;
    if (!this.careful || !this.mixes(s)) return this.frame(screen, s, r, now);
    const { width, height } = screen.canvas;
    this.mix = sized(this.mix, width, height);
    const more = this.frame(gpuContext(this.mix), s, r, now);
    screen.setTransform(1, 0, 0, 1, 0, 0);
    screen.globalAlpha = 1;
    screen.globalCompositeOperation = "source-over";
    screen.drawImage(this.mix as CanvasImageSource, 0, 0);
    return more;
  }

  /** Does anything that is painted on every frame multiply? */
  private mixes(s: Shot): boolean {
    if (s.stroke?.s.tool === "marker") return true;
    for (let i = s.moving ? 0 : s.from; i < s.layers.length; i++) {
      const l = s.layers[i] as Layer;
      if (!l.hidden && multiplies(l)) return true;
    }
    return false;
  }

  /** A selected layer that is too large for one sprite stays in the base until it is moved. */
  private settled(s: Shot, r: { k: number; x: number; y: number }): Shot {
    if (s.moving || s.change || s.draft || s.stroke || s.erased || s.from >= s.layers.length) return s;
    const env = this.measure(s, r);
    return s.layers.slice(s.from).every((l) => l.hidden || isMosaic(l) || this.sprites.fits(l, r.k, env)) ? s : { ...s, from: s.layers.length };
  }

  private frame(g: Ctx, s: Shot, r: { k: number; x: number; y: number; w: number; h: number }, now: number): boolean {
    let more = false;
    if (s.moving) {
      this.ground(g, s, r, false);
      if (this.ghost) this.endFade();
    } else {
      this.paintBase(s, r);
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.globalAlpha = 1;
      g.globalCompositeOperation = "source-over";
      g.drawImage(this.base as unknown as CanvasImageSource, 0, 0);
      if (this.ghost) {
        const t = (now - this.ghost.t0) / FADE;
        if (t >= 1) this.endFade();
        else {
          g.globalAlpha = 1 - t;
          g.drawImage(this.ghost.c as CanvasImageSource, 0, 0);
          g.globalAlpha = 1;
          more = true;
        }
      }
    }
    if (!s.moving && s.from >= s.layers.length && !s.stroke) return more;
    g.save();
    this.clip(g, r);
    if (s.moving) for (let i = 0; i < Math.min(s.from, s.layers.length); i++) this.layer(g, s.layers[i] as Layer, s, r);
    if (s.stroke) this.stroke(g, s, r);
    for (let i = s.from; i < s.layers.length; i++) this.layer(g, s.layers[i] as Layer, s, r);
    g.restore();
    return more;
  }

  private endFade(): void {
    dropCanvas(this.ghost?.c);
    this.ghost = null;
  }

  private clip(g: Ctx, r: { x: number; y: number; w: number; h: number }): void {
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.beginPath();
    g.rect(r.x, r.y, r.w, r.h);
    g.clip();
  }

  /** Background, shadow and page. */
  private ground(g: Ctx, s: Shot, r: { x: number; y: number; w: number; h: number }, still: boolean): void {
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.globalAlpha = 1;
    g.globalCompositeOperation = "source-over";
    g.fillStyle = s.background;
    g.fillRect(0, 0, g.canvas.width, g.canvas.height);
    this.paper.draw(g, r.x, r.y, r.x + r.w, r.y + r.h, s.frame.dpr, s.dark);
    if (this.shown) this.shown.draw(g, r.x, r.y, r.w, r.h, still);
    else {
      g.fillStyle = "#FFFFFF";
      g.fillRect(r.x, r.y, r.w, r.h);
    }
  }

  private paintBase(s: Shot, r: { k: number; x: number; y: number; w: number; h: number }): void {
    const w = Math.round(s.frame.w * s.frame.dpr);
    const h = Math.round(s.frame.h * s.frame.dpr);
    const n = Math.min(s.from, s.layers.length);
    const old = this.key;
    if (old && old.w === w && old.h === h && sameView(old.view, s.view) && old.picture === this.shown && old.assets === s.assets && old.page === s.page && old.background === s.background && sameList(old.layers, s.layers, n)) return;
    if (!this.base) this.base = makeCanvas(w, h);
    else if (this.base.width !== w || this.base.height !== h) {
      this.base.width = w;
      this.base.height = h;
      if (this.ghost) this.endFade();
    }
    const g = gpuContext(this.base);
    g.save();
    this.ground(g, s, r, true);
    this.clip(g, r);
    for (let i = 0; i < n; i++) this.layer(g, s.layers[i] as Layer, { ...s, change: null, draft: null }, r);
    g.restore();
    this.repaints++;
    this.key = { view: s.view, layers: s.layers.slice(0, n), assets: s.assets, page: s.page, picture: this.shown, background: s.background, w, h };
  }

  /**
   * A finished stroke: paint it into the base instead of painting all ink again. `after`: the layers
   * with it, of which the base shows the first `n`.
   */
  addToBase(s: Shot, stroke: InkStroke, opacity: number, after: readonly Layer[], n: number): void {
    const k = this.key;
    if (!k || !this.base || !sameView(k.view, s.view) || opacity < 1) return;
    const g = gpuContext(this.base);
    const r = this.rect(s);
    g.save();
    this.clip(g, r);
    this.stroke(g, { ...s, stroke: { s: stroke, opacity } }, r);
    g.restore();
    k.layers = after.slice(0, n);
  }

  private stroke(g: Ctx, s: Shot, r: { k: number; x: number; y: number }): void {
    const live = s.stroke;
    if (!live) return;
    const marker = live.s.tool === "marker";
    g.save();
    g.globalCompositeOperation = marker ? "multiply" : "source-over";
    g.globalAlpha = live.opacity * (marker ? MARKER_ALPHA : 1);
    if (this.careful) {
      const { width, height } = g.canvas;
      this.wet = sized(this.wet, width, height);
      const w = gpuContext(this.wet);
      w.setTransform(1, 0, 0, 1, 0, 0);
      w.clearRect(0, 0, width, height);
      w.setTransform(r.k, 0, 0, r.k, r.x, r.y);
      fillStroke(w, live.s);
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.drawImage(this.wet as CanvasImageSource, 0, 0);
    } else {
      g.setTransform(r.k, 0, 0, r.k, r.x, r.y);
      fillStroke(g, live.s);
    }
    g.restore();
  }

  /** What layers need to know to be measured, without painting. */
  private measure(s: Shot, r: { k: number; x: number; y: number }): PaintEnv {
    this.ruler ??= makeCanvas(1, 1);
    const g = context(this.ruler);
    g.setTransform(r.k, 0, 0, r.k, r.x, r.y);
    return this.env(g, s, s.layers, true);
  }
  private ruler: Canvas | null = null;

  private layer(g: Ctx, l: Layer, s: Shot, r: { k: number; x: number; y: number }): void {
    if (l.hidden) return;
    const bitten = s.erased?.get(l.id);
    if (bitten) {
      this.blit(g, bitten, l, r, null, s.moving);
      return;
    }
    const by = s.change?.id === l.id ? s.change.by : null;
    const direct = (layer: Layer, list: readonly Layer[], m: Change | null): void => {
      g.save();
      g.setTransform(r.k, 0, 0, r.k, r.x, r.y);
      if (m) g.transform(...matrixOf(m));
      paintLayer(g, layer, this.env(g, s, list, m !== null));
      g.restore();
    };
    if (isMosaic(l)) {
      // Its tiles belong to the page, so it can't be moved as a picture.
      const now = by ? apply(l, by) : l;
      direct(now, by ? s.layers.map((k) => (k === l ? now : k)) : s.layers, null);
      return;
    }
    const shift = by !== null && by.k === 1 && by.turn === 0;
    if (!this.careful && ((by && !shift && !heavy(l)) || (!by && s.draft === l.id))) {
      // Painted anew, so it stays sharp while it grows.
      direct(l, s.layers, by);
      return;
    }
    const env = this.measure(s, r);
    const ready = s.moving ? this.sprites.peek(l, env) : null;
    // A sprite that is blown up looks soft: paint it again now and then while the layer grows.
    const grown = this.careful && by && by.k > 1.15 ? 2 ** (Math.ceil(Math.log2(by.k) * 2) / 2) : 1;
    const sprite = ready ?? (s.moving || by || this.sprites.fits(l, r.k, env) ? this.sprites.get(l, r.k * grown, env) : null);
    if (sprite && (s.moving || by || Math.abs(sprite.k / r.k - 1) < 1e-9)) {
      this.blit(g, sprite, l, r, by, s.moving);
      return;
    }
    // Too large for a sprite at this zoom: paint the part that is visible.
    if (!this.careful) {
      direct(l, s.layers, by);
      return;
    }
    const part = makeSprite(l, r.k, env, this.seen(g, r));
    if (part) this.blit(g, part, l, r, by, s.moving);
    dropSprite(part);
  }

  /** What of the page is on a canvas, in page units. */
  private seen(g: Ctx, r: { k: number; x: number; y: number }): Rect {
    return { x: -r.x / r.k, y: -r.y / r.k, w: g.canvas.width / r.k, h: g.canvas.height / r.k };
  }

  private blit(g: Ctx, sp: Sprite, l: Layer, r: { k: number; x: number; y: number }, by: Change | null, moving: boolean): void {
    const z = r.k / sp.k;
    g.save();
    g.globalAlpha = alphaOf(l);
    const shift = !by || (by.k === 1 && by.turn === 0);
    if (shift && Math.abs(z - 1) < 1e-9) {
      // Whole device pixels keep it sharp.
      const dx = by ? by.dx * r.k : 0;
      const dy = by ? by.dy * r.k : 0;
      g.setTransform(1, 0, 0, 1, Math.round(r.x + sp.x + dx), Math.round(r.y + sp.y + dy));
      g.imageSmoothingEnabled = false;
    } else {
      g.setTransform(r.k, 0, 0, r.k, r.x, r.y);
      if (by) g.transform(...matrixOf(by));
      g.scale(1 / sp.k, 1 / sp.k);
      g.translate(sp.x, sp.y);
      g.imageSmoothingEnabled = true;
      g.imageSmoothingQuality = moving ? "low" : "medium";
    }
    for (const p of sp.planes) {
      g.globalCompositeOperation = p.op;
      g.drawImage(p.c as CanvasImageSource, 0, 0);
    }
    g.restore();
  }

  /** Pictures of ink layers for the eraser to work on, cut to what is visible. */
  openErase(s: Shot, layers: readonly InkLayer[]): Map<LayerId, Sprite> {
    const r = this.rect(s);
    const out = new Map<LayerId, Sprite>();
    const env = this.measure(s, r);
    const seen = this.seen(gpuContext(this.base ?? makeCanvas(1, 1)), r);
    for (const l of layers) {
      const sp = makeSprite(l, r.k, env, seen);
      if (sp) out.set(l.id, sp);
    }
    return out;
  }

  closeErase(m: ReadonlyMap<LayerId, Sprite>): void {
    for (const sp of m.values()) dropSprite(sp);
  }

  /** Make one missing sprite, so the next zoom starts at full speed. False when there is nothing to do. */
  prepare(s: Shot): boolean {
    if (!this.base) return false;
    const r = this.rect(s);
    const env = this.measure(s, r);
    for (const l of s.layers) {
      if (l.hidden || isMosaic(l) || this.sprites.peek(l, env)) continue;
      if (this.sprites.get(l, r.k, env)) return true;
    }
    return false;
  }

  /** The page with its layers, `width` px wide: exactly what saving would give. */
  snapshot(width: number, s: Pick<Shot, "frame" | "layers" | "assets" | "page">): HTMLCanvasElement {
    const c = document.createElement("canvas");
    c.width = Math.max(1, Math.round(width));
    c.height = Math.max(1, Math.round((width * s.frame.high) / 1000));
    const g = context(c);
    g.fillStyle = "#FFFFFF";
    g.fillRect(0, 0, c.width, c.height);
    this.shown?.draw(g, 0, 0, c.width, c.height, true);
    paintLayers(g, s.layers, { width: c.width, height: c.height, assets: s.assets, page: s.page, ...(this.shown ? { under: this.shown.full } : {}) });
    return c;
  }

  drop(): void {
    for (const c of [this.base, this.mix, this.wet]) dropCanvas(c);
    this.endFade();
    this.base = this.mix = this.wet = null;
    this.key = null;
    this.sprites.clear();
    this.paper.drop();
  }
}
