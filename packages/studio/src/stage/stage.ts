/** Wires the stage to a page: canvas, pictures, gestures, keyboard, state. */
import { newId } from "../create.ts";
import { paintOnCpu, type Source } from "../paint/canvas.ts";
import { hitTest, layerBounds } from "../paint/layers.ts";
import type { Layer, LayerAssets, PageArea, StageEvent, StageState, ZoomTarget } from "../types.ts";
import { clampView, fitView, limits, maxScale, minScale, onGrid, zoomAround } from "./camera.ts";
import { Core, maskHandles, type StagePerf } from "./core.ts";
import { apply, keepOnPage, move, tappedShape, tidy } from "./edit.ts";
import { Gestures, type Drag, type GestureHost, type Pair, type Point } from "./gestures.ts";
import { gpuIsSound } from "./gpu.ts";
import { handleAt, onSelection } from "./handles.ts";
import { closePicture, loadPicture, pagePixelLimit } from "./load.ts";
import { hotspotAt, splitAt } from "./overlays.ts";
import { Picture } from "./picture.ts";
import { tight } from "./snap.ts";
import { dragMaskBox, dragSplit, drawInk, drawShape, eraseInk, moveLayer, paintMask, panPage, pinchLayer, pinchPage, pullHandle, zoomTap } from "./tools.ts";

export interface StageOptions {
  /** Frame times after every gesture (developer page). */
  onPerf?: (p: StagePerf) => void;
}

export interface Stage {
  /** Change some of the state. Layers are compared by reference: unchanged ones should be the same objects. */
  update(partial: Partial<StageState>): void;
  /** Zoom to a layer, an area or a factor. */
  zoomTo(target: ZoomTarget, animated?: boolean): void;
  /** Show the whole page. */
  fit(animated?: boolean): void;
  /** `compare.mode: "hold"`: show the page before the change while a button of the app is held. */
  peek(on: boolean): void;
  /** The part of the page between the app's bars, in page units: where new layers go (`placeLayer`). */
  visible(): PageArea;
  /** Page and layers as they would be saved, `width` px wide (default: as wide as the picture, at most 2048). */
  snapshot(options?: { width?: number }): HTMLCanvasElement;
  destroy(): void;
}

/** Long enough to tell a tap from the first half of a double tap. */
const TAP_WAIT = 230;

class StageApp implements Stage, GestureHost {
  readonly palm = 95;
  private readonly core: Core;
  private readonly el: HTMLElement;
  private readonly gestures: Gestures;
  private readonly cleanup: (() => void)[] = [];
  private tapTimer = 0;
  private swallow = false;
  private editedAt = -1e9;
  /** What was asked for last; answers to older requests are dropped. */
  private pageUri = "";
  private beforeUri = "";
  private readonly pictures = new Map<string, { uri: string; source: Source | null }>();
  private nudge = 0;
  private nudged = false;

  constructor(target: HTMLElement, send: (e: StageEvent) => void, options: StageOptions) {
    let canvas: HTMLCanvasElement;
    if (target instanceof HTMLCanvasElement) canvas = target;
    else {
      canvas = document.createElement("canvas");
      canvas.style.cssText = "position:absolute;inset:0;width:100%;height:100%;display:block";
      if (getComputedStyle(target).position === "static") target.style.position = "relative";
      target.append(canvas);
      this.cleanup.push(() => canvas.remove());
    }
    this.el = canvas;
    canvas.style.visibility = "hidden";
    canvas.style.touchAction = "none";
    canvas.style.userSelect = "none";
    canvas.style.setProperty("-webkit-user-select", "none");
    canvas.style.setProperty("-webkit-touch-callout", "none");
    canvas.style.setProperty("-webkit-tap-highlight-color", "transparent");
    canvas.style.outline = "none";
    if (canvas.tabIndex < 0) canvas.tabIndex = 0;
    const g = canvas.getContext("2d", { alpha: false });
    if (!g) throw new Error("2D canvas is not available");
    const sound = gpuIsSound();
    if (!sound) paintOnCpu(true);
    this.core = new Core(canvas, g, send, !sound);
    this.core.onPerf = options.onPerf ?? null;

    const calm = window.matchMedia("(prefers-reduced-motion: reduce)");
    const setCalm = (): void => void (this.core.still = calm.matches);
    setCalm();
    calm.addEventListener("change", setCalm);
    this.cleanup.push(() => calm.removeEventListener("change", setCalm));

    const resize = (): void => this.measure();
    const watcher = new ResizeObserver(resize);
    watcher.observe(canvas);
    window.addEventListener("resize", resize);
    const key = (e: KeyboardEvent): void => this.key(e);
    const keyUp = (e: KeyboardEvent): void => this.keyUp(e);
    const blur = (): void => {
      this.gestures.setSpace(false);
      this.endNudge();
    };
    canvas.addEventListener("keydown", key);
    canvas.addEventListener("keyup", keyUp);
    canvas.addEventListener("blur", blur);
    // A page in the background may lose its canvas; and the first frame after it must be a full one.
    const seen = (): void => {
      if (document.visibilityState === "visible") {
        this.core.scene.invalidate();
        this.core.invalidate();
      } else this.gestures.cancel();
    };
    document.addEventListener("visibilitychange", seen);
    this.cleanup.push(
      () => watcher.disconnect(),
      () => window.removeEventListener("resize", resize),
      () => canvas.removeEventListener("keydown", key),
      () => canvas.removeEventListener("keyup", keyUp),
      () => canvas.removeEventListener("blur", blur),
      () => document.removeEventListener("visibilitychange", seen),
    );
    this.gestures = new Gestures(canvas, this);
    this.measure();
  }

  private measure(): void {
    const r = this.el.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    const { frame } = this.core;
    if (r.width < 1 || r.height < 1 || (frame.w === r.width && frame.h === r.height && frame.dpr === dpr)) return;
    this.core.setFrame({ w: r.width, h: r.height, dpr });
  }

  // -------------------------------------------------------------------------------------------
  // State
  // -------------------------------------------------------------------------------------------

  update(partial: Partial<StageState>): void {
    const c = this.core;
    const old = c.state;
    const next = { ...old, ...partial };
    const { image } = next;
    // Read before the state changes: what is on the screen now may itself be waiting for a picture.
    const from = { layers: c.on("layers"), mask: c.on("mask"), hotspots: c.on("hotspots") };
    // Optional parts may be taken away with undefined; the others stay as they were.
    for (const k of ["image", "layers", "selected", "tool", "assets", "insets", "theme", "page"] as const) if (next[k] === undefined) (next as Record<string, unknown>)[k] = old[k];
    c.state = next;
    if (image && image.uri !== old.image.uri && image.uri !== "" && c.scene.picture) c.waiting = { from, to: next };
    if (next.tool.tool !== old.tool.tool) {
      this.gestures.cancel();
      c.brush = null;
      c.box = null;
      this.cursor(null);
      if (c.choosing) c.appear(performance.now());
    }
    if (next.image !== old.image && (next.image.uri !== old.image.uri || next.image.width !== old.image.width || next.image.height !== old.image.height)) this.loadPage();
    if (next.assets !== old.assets) this.loadAssets();
    if (next.compare !== old.compare) this.loadBefore(old.compare?.mode !== next.compare?.mode);
    if (next.layers !== old.layers) {
      c.keepSprites();
      const busy = c.change?.id ?? c.draft?.id;
      // The layer under the finger is gone, or the app put another one in its place.
      if (busy && old.layers.some((l) => l.id === busy) && !next.layers.some((l) => l.id === busy)) this.gestures.cancel();
    }
    if (next.mask !== old.mask && c.box && !next.mask?.boxes[c.box.index]) c.box = null;
    if (next.selected !== old.selected && next.selected !== null) c.appear(performance.now());
    if (next.insets !== old.insets && JSON.stringify(next.insets) !== JSON.stringify(old.insets)) c.setInsets(next.insets);
    else if (c.parked && next.layers !== old.layers) c.showSelected();
    c.emitView();
    c.invalidate();
  }

  private loadPage(): void {
    const c = this.core;
    const { image } = c.state;
    const { uri } = image;
    if (!uri) return;
    const known = this.pageUri === uri && c.scene.picture !== null;
    this.pageUri = uri;
    if (known) {
      c.release();
      c.setImageSize(image);
      return;
    }
    // Before the first picture the empty sheet already has the right shape.
    if (!c.scene.picture) c.setImageSize(image);
    void loadPicture(uri, { size: image, maxPixels: pagePixelLimit() }).then(
      (s) => {
        if (this.pageUri !== uri) {
          closePicture(s);
          return;
        }
        const old = c.scene.picture;
        const same = Math.abs((image.height * 1000) / image.width / c.frame.high - 1) < 0.002;
        // The first one just appears: nobody waits for a fade from an empty sheet.
        c.showPicture(new Picture(s), same && old !== null);
        old?.drop();
        c.setImageSize(image);
      },
      (e: unknown) => {
        if (this.pageUri !== uri) return;
        c.release();
        c.send({ type: "error", message: e instanceof Error ? e.message : String(e) });
      },
    );
  }

  private loadBefore(modeChanged: boolean): void {
    const c = this.core;
    const now = c.state.compare;
    if (modeChanged) {
      c.split = 0.5;
      c.peek(false);
    }
    if (!now) {
      this.beforeUri = "";
      const old = c.before;
      c.before = null;
      old?.drop();
      return;
    }
    if (now.uri === this.beforeUri) return;
    const { uri } = now;
    this.beforeUri = uri;
    void loadPicture(uri, { size: c.state.image, maxPixels: pagePixelLimit() / 2 }).then(
      (s) => {
        if (this.beforeUri !== uri) {
          closePicture(s);
          return;
        }
        c.before?.drop();
        c.before = new Picture(s);
        c.before.prepare(1000 * fitView(c.frame).s * c.frame.dpr);
        c.invalidate();
      },
      (e: unknown) => {
        if (this.beforeUri === uri) c.send({ type: "error", message: e instanceof Error ? e.message : String(e) });
      },
    );
  }

  private loadAssets(): void {
    const c = this.core;
    const want = c.state.assets;
    for (const [key, uri] of Object.entries(want)) {
      if (this.pictures.get(key)?.uri === uri) continue;
      const entry = { uri, source: null as Source | null };
      this.pictures.set(key, entry);
      void loadPicture(uri, { maxPixels: 4e6 }).then(
        (s) => {
          if (this.pictures.get(key) !== entry) {
            closePicture(s);
            return;
          }
          entry.source = s;
          this.publishAssets();
        },
        (e: unknown) => c.send({ type: "error", message: e instanceof Error ? e.message : String(e) }),
      );
    }
    for (const [key, entry] of this.pictures) {
      if (want[key] !== undefined) continue;
      this.pictures.delete(key);
      closePicture(entry.source);
    }
    this.publishAssets();
  }

  private publishAssets(): void {
    const out: LayerAssets = {};
    for (const [key, { source }] of this.pictures) if (source) out[key] = source as LayerAssets[string];
    this.core.assets = out;
    this.core.invalidate();
  }

  // -------------------------------------------------------------------------------------------
  // Public
  // -------------------------------------------------------------------------------------------

  zoomTo(target: ZoomTarget, animated = true): void {
    const c = this.core;
    const ms = animated ? 320 : 0;
    if ("scale" in target) {
      const { insets, w, h } = c.frame;
      const s = fitView(c.frame).s * target.scale;
      c.go(clampView(c.frame, zoomAround(c.view, s, insets.left + (w - insets.left - insets.right) / 2, insets.top + (h - insets.top - insets.bottom) / 2)), ms);
      return;
    }
    if ("area" in target) {
      const [x, y, w, h] = target.area;
      c.zoomToArea({ x, y, w, h }, 6, ms);
      return;
    }
    const l = c.layer(target.layer);
    const b = l ? layerBounds(l, { high: c.frame.high, page: c.state.page }) : null;
    // Handles need room around the layer.
    if (b) c.zoomToArea({ x: b.x - b.w * 0.15, y: b.y - b.h * 0.25, w: b.w * 1.3, h: b.h * 1.5 }, 3, ms);
  }

  fit(animated = true): void {
    this.core.parked = null;
    this.core.go(fitView(this.core.frame), animated ? 320 : 0);
  }

  peek(on: boolean): void {
    this.core.peek(on);
  }

  visible(): PageArea {
    return this.core.visible();
  }

  snapshot(options: { width?: number } = {}): HTMLCanvasElement {
    const c = this.core;
    const width = options.width ?? Math.min(2048, c.state.image.width);
    return c.scene.snapshot(width, { frame: c.frame, layers: c.on("layers"), assets: c.assets, page: c.state.page });
  }

  destroy(): void {
    window.clearTimeout(this.tapTimer);
    window.clearTimeout(this.nudge);
    this.gestures.destroy();
    for (const f of this.cleanup) f();
    this.pageUri = this.beforeUri = "";
    for (const p of this.pictures.values()) closePicture(p.source);
    this.pictures.clear();
    this.core.destroy();
  }

  // -------------------------------------------------------------------------------------------
  // Gestures
  // -------------------------------------------------------------------------------------------

  /** How far beside a thing a pointer may be, in page units. */
  private tolerance(p: Point): number {
    return this.core.units(p.type === "touch" ? 12 : 5);
  }

  private hit(p: Point): Layer | null {
    const c = this.core;
    const q = c.page(p);
    return hitTest(c.state.layers, q.x, q.y, { tolerance: this.tolerance(p), high: c.frame.high, page: c.state.page });
  }

  press(p: Point): Drag | null {
    const c = this.core;
    if (document.activeElement !== this.el) this.el.focus({ preventScroll: true });
    this.endNudge();
    c.brush = null;
    // A finger that stops a gliding page means only that.
    this.swallow = c.cam.moving;
    if (c.cam.moving) c.setView(c.view);
    if (p.type === "pen") c.stylus = true;
    if (p.pan) return panPage(c, 3);
    const { compare, tool } = c.state;
    if (compare) {
      if (compare.mode === "split" && c.before && Math.abs(p.x - splitAt(c.view, c.frame, c.split)) < (p.type === "touch" ? 28 : 12)) return dragSplit(c);
      return panPage(c);
    }
    // With a stylus in hand the fingers are for moving the page.
    const finger = p.type === "touch" && c.stylus;
    const slop = p.type === "mouse" ? 3 : p.type === "pen" ? 5 : 8;
    switch (tool.tool) {
      case "pen":
      case "marker":
        return finger ? panPage(c) : drawInk(c, tool, p);
      case "eraser":
        return finger ? panPage(c) : eraseInk(c, tool);
      case "mask-brush":
        return finger ? panPage(c) : paintMask(c, tool);
      case "mask-box": {
        const boxes = c.state.mask?.boxes ?? [];
        const active = c.box ? boxes[c.box.index] : undefined;
        if (c.box && active) {
          const h = maskHandles(active, c.view).find((k) => Math.hypot(k.x - p.x, k.y - p.y) < 24);
          if (h && h.id !== "delete") return dragMaskBox(c, c.box.index, h);
          if (h) return dragMaskBox(c, c.box.index, null);
        }
        const i = this.boxUnder(p);
        if (i >= 0) return { ...dragMaskBox(c, i, null), slop };
        return finger ? panPage(c) : { ...dragMaskBox(c, -1, null), slop: Math.min(slop, 5) };
      }
      case "hotspot": {
        const q = c.page(p);
        const h = hotspotAt(c.state.hotspots ?? [], q.x, q.y, this.tolerance(p));
        c.spots.pressed = h?.id ?? null;
        c.invalidate();
        const pan = panPage(c);
        return {
          ...pan,
          start(s) {
            c.spots.pressed = null;
            pan.start(s);
          },
        };
      }
      case "pan":
        return panPage(c);
      case "select":
      case "shape": {
        const sel = c.selection();
        const l = c.picked;
        if (sel && l) {
          const h = handleAt(sel, p.x, p.y, p.type === "touch" ? 24 : 15);
          const drag = h && !l.locked ? pullHandle(c, h, l) : null;
          if (drag) return drag;
          if ((h || onSelection(sel, p.x, p.y, p.type === "touch" ? 6 : 2)) && l.kind !== "margin" && !l.locked) return moveLayer(c, l.id, slop);
        }
        if (tool.tool === "shape") return finger ? panPage(c) : drawShape(c, tool);
        const under = this.hit(p);
        return under && under.kind !== "margin" ? moveLayer(c, under.id, slop) : panPage(c);
      }
    }
  }

  private boxUnder(p: Point): number {
    const c = this.core;
    const q = c.page(p);
    const boxes = c.state.mask?.boxes ?? [];
    for (let i = boxes.length - 1; i >= 0; i--) {
      const [x, y, w, h] = boxes[i] as [number, number, number, number];
      if (q.x >= x && q.x <= x + w && q.y >= y && q.y <= y + h) return i;
    }
    return -1;
  }

  pair(a: Point, b: Point, _running: Drag | null): Pair | null {
    const c = this.core;
    c.spots.pressed = null;
    const l = c.picked;
    const sel = c.selection();
    // Two fingers on or around the selected layer turn and scale it; elsewhere they move the page.
    if (sel && l && !l.locked && l.kind !== "margin") {
      const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      if (c.change || c.draft || onSelection(sel, a.x, a.y, 14) || onSelection(sel, b.x, b.y, 14) || onSelection(sel, mid.x, mid.y, 14)) return pinchLayer(c, l.id, a, b);
    }
    return pinchPage(c, a, b);
  }

  tap(p: Point, count: number): void {
    const c = this.core;
    c.spots.pressed = null;
    c.invalidate();
    if (this.swallow) {
      this.swallow = false;
      return;
    }
    if (c.comparing) {
      if (count === 2) zoomTap(c, p);
      return;
    }
    const { tool } = c.state;
    switch (tool.tool) {
      case "select":
      case "shape":
        if (this.tapLayer(p, count)) return;
        break;
      case "hotspot": {
        const q = c.page(p);
        const h = hotspotAt(c.state.hotspots ?? [], q.x, q.y, this.tolerance(p));
        if (h) {
          c.spots.tap(h.id, performance.now());
          c.haptic("select");
          c.send({ type: "hotspot", id: h.id });
          return;
        }
        break;
      }
      case "mask-box": {
        const boxes = c.state.mask?.boxes ?? [];
        const active = c.box ? boxes[c.box.index] : undefined;
        const del = active && maskHandles(active, c.view).find((h) => h.id === "delete");
        if (c.box && del && Math.hypot(del.x - p.x, del.y - p.y) < 24) {
          const { index } = c.box;
          c.box = null;
          c.setMask({ ...(c.state.mask ?? { strokes: [] }), boxes: boxes.filter((_, i) => i !== index) } as NonNullable<StageState["mask"]>);
          return;
        }
        const i = this.boxUnder(p);
        c.box = i < 0 ? null : { index: i, now: null };
        if (i >= 0) return;
        break;
      }
      default:
        break;
    }
    this.tapPage(p, count);
  }

  /** Taps on layers and their buttons. True when the tap was for one. */
  private tapLayer(p: Point, count: number): boolean {
    const c = this.core;
    const sel = c.selection();
    const l = c.picked;
    if (sel && l) {
      const h = handleAt(sel, p.x, p.y, p.type === "touch" ? 24 : 15);
      if (h?.id === "delete" && !l.locked) {
        c.remove(l.id);
        return true;
      }
      if (h?.id === "copy") {
        c.copy(l.id);
        return true;
      }
    }
    const under = this.hit(p);
    if (under) {
      if (under.id !== c.state.selected) c.select(under.id);
      else if (under.kind === "text" && p.t - this.editedAt > 600) {
        this.editedAt = p.t;
        c.send({ type: "edit-text", id: under.id });
      }
      return true;
    }
    const { tool } = c.state;
    if (tool.tool === "shape" && count === 1) {
      const q = c.page(p);
      if (q.x < 0 || q.y < 0 || q.x > 1000 || q.y > c.frame.high) {
        c.select(null);
        return true;
      }
      const made = tidy(tappedShape(tool, q, newId("shape")));
      c.setLayers([...c.state.layers, made], "draw");
      c.haptic("select");
      // Form marks are placed one after another: handles would lie over the next box.
      if (made.shape === "check" || made.shape === "cross" || made.shape === "dot") c.select(null);
      else c.select(made.id);
      return true;
    }
    if (tool.tool === "shape") return true;
    if (c.state.selected !== null && count === 1) {
      c.select(null);
      return !(tool.tool === "select" && tool.place);
    }
    return false;
  }

  private tapPage(p: Point, count: number): void {
    const c = this.core;
    window.clearTimeout(this.tapTimer);
    if (count === 2) {
      zoomTap(c, p);
      return;
    }
    const q = c.page(p);
    if (q.x < 0 || q.y < 0 || q.x > 1000 || q.y > c.frame.high) return;
    // It may be the first half of a double tap.
    this.tapTimer = window.setTimeout(() => c.send({ type: "tap", x: Math.round(q.x * 10) / 10, y: Math.round(q.y * 10) / 10 }), TAP_WAIT);
  }

  hold(_p: Point): boolean {
    const c = this.core;
    if (c.state.compare?.mode !== "hold" || !c.before) return false;
    c.peek(true);
    c.haptic("select");
    return true;
  }

  letGo(): void {
    this.core.peek(false);
  }

  hover(p: Point | null): void {
    const c = this.core;
    this.cursor(p);
    const t = c.state.tool;
    const brush = p && (t.tool === "eraser" || t.tool === "mask-brush") && !c.comparing ? { x: p.x, y: p.y, w: t.width * c.view.s } : null;
    if (brush || c.brush) {
      c.brush = brush;
      c.invalidate();
    }
  }

  /** Mouse pointer for what a press would do. */
  private cursor(p: Point | null): void {
    const c = this.core;
    const t = c.state.tool.tool;
    let k = "default";
    if (p && p.type === "mouse") {
      const sel = c.selection();
      const h = sel ? handleAt(sel, p.x, p.y, 15) : null;
      if (p.pan || t === "pan") k = "grab";
      else if (c.comparing) k = c.state.compare?.mode === "split" && Math.abs(p.x - splitAt(c.view, c.frame, c.split)) < 12 ? "ew-resize" : "grab";
      else if (h && sel) {
        if (h.id === "delete" || h.id === "copy") k = "pointer";
        else if (h.id === "rotate" || h.id === "start" || h.id === "end") k = "grab";
        else {
          // The arrows follow the layer's angle in steps of 45°.
          const a = Math.round((Math.atan2(h.y - sel.y, h.x - sel.x) * 180) / Math.PI / 45);
          k = ["ew-resize", "nwse-resize", "ns-resize", "nesw-resize"][((a % 4) + 4) % 4] as string;
        }
      } else if (t === "pen" || t === "marker" || t === "shape" || t === "mask-box") k = "crosshair";
      else if (t === "eraser" || t === "mask-brush") k = "none";
      else if (t === "hotspot") {
        const q = c.page(p);
        k = hotspotAt(c.state.hotspots ?? [], q.x, q.y, this.tolerance(p)) ? "pointer" : "grab";
      } else if (sel && onSelection(sel, p.x, p.y, 2)) k = "move";
      else if (this.hit(p)) k = "pointer";
    }
    if (this.el.style.cursor !== k) this.el.style.cursor = k;
  }

  zoomBy(factor: number, x: number, y: number): void {
    const c = this.core;
    const s = Math.min(maxScale(c.frame), Math.max(minScale(c.frame), c.view.s * factor));
    c.setView(clampView(c.frame, zoomAround(c.view, s, x, y)));
  }

  panBy(dx: number, dy: number): void {
    const c = this.core;
    const l = limits(c.frame, c.view.s);
    if (l.x0 === l.x1 && l.y0 === l.y1) return;
    c.setView(onGrid(clampView(c.frame, { s: c.view.s, x: c.view.x + dx, y: c.view.y + dy }), c.frame.dpr));
  }

  // -------------------------------------------------------------------------------------------
  // Keyboard
  // -------------------------------------------------------------------------------------------

  private key(e: KeyboardEvent): void {
    const c = this.core;
    const mod = e.metaKey || e.ctrlKey;
    const l = c.choosing ? c.picked : null;
    const done = (f: () => void): void => {
      e.preventDefault();
      e.stopPropagation();
      f();
    };
    const mid = (): [number, number] => [c.frame.w / 2, c.frame.h / 2];
    const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
    if (mod && k === "z") return done(() => c.send({ type: e.shiftKey ? "redo" : "undo" }));
    if (mod && k === "y") return done(() => c.send({ type: "redo" }));
    if (mod && k === "d") return done(() => l && c.copy(l.id));
    if (mod && (k === "=" || k === "+")) return done(() => this.zoomBy(1.25, ...mid()));
    if (mod && k === "-") return done(() => this.zoomBy(0.8, ...mid()));
    if (mod && k === "0") return done(() => this.fit());
    if (mod || e.altKey) return;
    if (k === " ") return done(() => this.gestures.setSpace(true));
    if (k === "Escape") {
      if (this.gestures.busy) return done(() => this.gestures.cancel());
      if (c.state.selected !== null) return done(() => c.select(null));
      return;
    }
    if ((k === "Delete" || k === "Backspace") && l) return done(() => c.remove(l.id));
    if (k === "Enter" && l?.kind === "text") return done(() => c.send({ type: "edit-text", id: l.id }));
    const way = ({ ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] } as Record<string, [number, number]>)[k];
    if (!way) return;
    done(() => {
      if (l && !l.locked && l.kind !== "margin" && l.kind !== "watermark") this.nudgeBy(l, way[0] * (e.shiftKey ? 10 : 1), way[1] * (e.shiftKey ? 10 : 1));
      else this.panBy(-way[0] * 60, -way[1] * 60);
    });
  }

  /** Arrow keys: many presses are one move, reported when the key is up for a moment. */
  private nudgeBy(l: Layer, dx: number, dy: number): void {
    const c = this.core;
    if (this.gestures.busy) return;
    const was = c.change?.id === l.id ? c.change.by : move(0, 0);
    let by = move(was.dx + dx, was.dy + dy);
    const b = tight(apply(l, by), c.frame.high, c.state.page);
    if (b) {
      const keep = keepOnPage(b, c.frame.high);
      by = move(by.dx + keep.dx, by.dy + keep.dy);
    }
    c.change = { id: l.id, by };
    this.nudged = true;
    c.emitView();
    c.invalidate();
    window.clearTimeout(this.nudge);
    this.nudge = window.setTimeout(() => this.endNudge(), 600);
  }

  private endNudge(): void {
    window.clearTimeout(this.nudge);
    if (!this.nudged) return;
    this.nudged = false;
    this.core.finish("move");
  }

  private keyUp(e: KeyboardEvent): void {
    if (e.key === " ") this.gestures.setSpace(false);
    if (e.key.startsWith("Arrow")) {
      window.clearTimeout(this.nudge);
      this.nudge = window.setTimeout(() => this.endNudge(), 250);
    }
  }
}

/**
 * Put a stage into an element (it gets a canvas that fills it) or onto a canvas.
 *
 *   const stage = createStage(div, (e) => { if (e.type === "layers") save(e.layers); });
 *   stage.update({ image, layers, assets, tool: { tool: "select" } });
 */
export function createStage(target: HTMLElement, send: (e: StageEvent) => void, options: StageOptions = {}): Stage {
  return new StageApp(target, send, options);
}
