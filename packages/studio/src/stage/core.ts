/** State and frame loop of the stage. The tools (`tools.ts`) change it, `stage.ts` wires it to a page. */
import type { Source } from "../paint/canvas.ts";
import { pageUnitsHigh, type Pt, type Rect } from "../paint/geometry.ts";
import { isEmptyMask, type MaskStroke } from "../paint/mask.ts";
import type { InkLayer, InkStroke, Layer, LayerAssets, LayerId, MaskDrawing, PageArea, StageEvent, StageState } from "../types.ts";
import { Camera, clampView, fitView, reveal, type Frame, type View } from "./camera.ts";
import { drawGuides, drawPill, drawSelection, Knobs, type Style } from "./chrome.ts";
import { isDark, onPaper } from "./colors.ts";
import { apply, duplicate, tidy, type Change } from "./edit.ts";
import { onSelection, selectionBounds, selectionOf, toPage, toView, type HandleId, type Selection } from "./handles.ts";
import { drawBefore, drawBrush, drawMaskBox, drawSides, drawSplit, Hotspots, pageOnScreen, splitAt, Veil } from "./overlays.ts";
import type { Picture } from "./picture.ts";
import { Scene, type Shot } from "./scene.ts";
import type { Guide } from "./snap.ts";
import type { Sprite } from "./sprites.ts";

export type LayersReason = Extract<StageEvent, { type: "layers" }>["reason"];
export type HapticKind = Extract<StageEvent, { type: "haptic" }>["kind"];
export type MaskBox = MaskDrawing["boxes"][number];
/** What lies on the page picture and changes with it. */
type OnPage = Pick<StageState, "layers" | "mask" | "hotspots">;

export const EMPTY: StageState = {
  image: { uri: "", width: 1000, height: 1414 },
  layers: [],
  selected: null,
  tool: { tool: "select" },
  assets: {},
  insets: { top: 0, right: 0, bottom: 0, left: 0 },
  theme: { background: "#F4F5F7", accent: "#2E5BFF", handle: "#FFFFFF" },
  page: { title: "", page: 1, pages: 1, date: "" },
};

/** Numbers of one gesture, for the developer page. */
export interface StagePerf {
  what: string;
  frames: number;
  /** Time between frames, ms. */
  p50: number;
  p95: number;
  max: number;
  /** Script time per frame, ms. */
  work50: number;
  work95: number;
  workMax: number;
}

/** A value that runs to its goal in a fixed time. */
class Fade {
  value: number;
  private goal: number;
  private from: number;
  private t0 = 0;
  constructor(
    v: number,
    private readonly ms: number,
  ) {
    this.value = this.goal = this.from = v;
  }
  to(goal: number, now: number): void {
    if (goal === this.goal) return;
    this.from = this.value;
    this.goal = goal;
    this.t0 = now;
  }
  set(v: number): void {
    this.value = this.goal = this.from = v;
  }
  /** True while it moves. */
  step(now: number): boolean {
    if (this.value === this.goal) return false;
    const t = Math.min(1, (now - this.t0) / this.ms);
    this.value = t >= 1 ? this.goal : this.from + (this.goal - this.from) * (1 - (1 - t) ** 3);
    return this.value !== this.goal;
  }
}

/** The page counts as resting this long after its last move: fingers often come down again at once. */
const REST = 110;
const VIEW_EVERY = 80;

const sorted = (a: number[]): number[] => a.slice().sort((x, y) => x - y);
const at = (a: number[], q: number): number => Math.round((a[Math.min(a.length - 1, Math.floor(a.length * q))] ?? 0) * 10) / 10;

export class Core {
  state: StageState = EMPTY;
  frame: Frame = { w: 1, h: 1, dpr: 1, insets: EMPTY.insets, high: 1414, native: 1 };
  readonly cam = new Camera();
  readonly scene: Scene;
  readonly knobs = new Knobs();
  readonly spots = new Hotspots();
  readonly veil = new Veil();
  before: Picture | null = null;
  assets: LayerAssets = {};
  /** The pointer of a stylus was seen: fingers move the page, they don't draw. */
  stylus = false;
  still = false;

  // What the running gesture shows.
  /** Change of the layer with this id, on top of `draft` when there is one. */
  change: { id: LayerId; by: Change } | null = null;
  /** Stands in for the layer with the same id, or lies on top when there is none. */
  draft: Layer | null = null;
  stroke: { s: InkStroke; into: InkLayer | null } | null = null;
  erased: { from: number; sprites: Map<LayerId, Sprite> } | null = null;
  maskStroke: MaskStroke | null = null;
  /** Mask box that can be changed, and its new shape while it is. */
  box: { index: number; now: MaskBox | null } | null = null;
  guides: Guide[] = [];
  badge: { text: string; x: number; y: number } | null = null;
  held: HandleId | null = null;
  brush: { x: number; y: number; w: number } | null = null;
  /** Share of the page that shows the picture before the change. */
  split = 0.5;
  splitHeld = false;
  /**
   * A new picture is being decoded: what came with it (`to`) waits, the screen shows what was there (`from`).
   * Otherwise the text that was just erased would show again, without its veil, until the new picture is there.
   */
  waiting: { from: OnPage; to: OnPage } | null = null;
  /** Veil that fades out together with the old picture. */
  private leaving: MaskDrawing | null = null;
  /** View to return to when the keyboard goes. */
  parked: View | null = null;
  private parkedInsets: StageState["insets"] = EMPTY.insets;

  private readonly enter = new Fade(1, 200);
  private readonly quiet = new Fade(0, 110);
  private readonly peeking = new Fade(0, 120);
  private raf = 0;
  private restAt = 0;
  private restTimer = 0;
  private idleTimer = 0;
  private viewTimer = 0;
  private viewAt = 0;
  private lastView = "";
  private ready = false;
  private painted = false;
  /** Called every frame while a finger drags near an edge. */
  follow: ((now: number, dt: number) => boolean) | null = null;
  private lastFrame = 0;
  private perf: { what: string; gaps: number[]; work: number[]; last: number } | null = null;
  onPerf: ((p: StagePerf) => void) | null = null;

  constructor(
    readonly canvas: HTMLCanvasElement,
    readonly g: CanvasRenderingContext2D,
    readonly send: (e: StageEvent) => void,
    /** The GPU can't be trusted (`gpu.ts`). */
    careful = false,
  ) {
    this.scene = new Scene(careful);
    // A smaller veil: it goes from the CPU to the GPU on every frame of a brush stroke.
    if (careful) this.veil.cap = 1.2e6;
  }

  // -------------------------------------------------------------------------------------------
  // Reading
  // -------------------------------------------------------------------------------------------

  get view(): View {
    return this.cam.view;
  }
  get style(): Style {
    const { accent, handle, background } = this.state.theme;
    return { accent: onPaper(accent), handle, dark: isDark(background), dpr: this.frame.dpr };
  }
  page(p: { x: number; y: number }): Pt {
    return toPage(this.view, p.x, p.y);
  }
  /** CSS px → page units. */
  units(px: number): number {
    return px / this.view.s;
  }
  layer(id: LayerId | null): Layer | null {
    return id === null ? null : (this.state.layers.find((l) => l.id === id) ?? null);
  }
  get picked(): Layer | null {
    return this.layer(this.state.selected);
  }
  /** Tools in which the selected layer has its frame. */
  get choosing(): boolean {
    const t = this.state.tool.tool;
    return t === "select" || t === "shape";
  }
  get comparing(): boolean {
    return Boolean(this.state.compare);
  }

  /** Layers, mask or hotspots as they are on the screen, see `waiting`. What a finger changes shows at once. */
  on<K extends keyof OnPage>(key: K): OnPage[K] {
    const w = this.waiting;
    const now: OnPage = this.state;
    const busy = this.change || this.draft || this.stroke || this.erased || this.maskStroke || this.box?.now;
    return w && !busy && now[key] === w.to[key] ? w.from[key] : now[key];
  }

  /** Layers as shown: with the one that is being changed. */
  shown(): readonly Layer[] {
    const d = this.draft;
    const layers = this.on("layers");
    if (!d) return layers;
    return layers.some((l) => l.id === d.id) ? layers.map((l) => (l.id === d.id ? d : l)) : [...layers, d];
  }

  /** What of the page lies between the app's bars, in page units. */
  visible(): PageArea {
    const r = pageOnScreen(this.view, this.frame);
    const p = toPage(this.view, r.x, r.y);
    const r1 = (n: number): number => Math.round(n * 10) / 10;
    return [r1(p.x), r1(p.y), r1(r.w / this.view.s), r1(r.h / this.view.s)];
  }

  /** The changed layer as it would be saved. */
  result(id: LayerId): Layer | null {
    const l = this.draft?.id === id ? this.draft : this.layer(id);
    if (!l) return null;
    return this.change?.id === id ? tidy(apply(l, this.change.by)) : l;
  }

  selection(): Selection | null {
    if (!this.choosing || this.comparing) return null;
    const id = this.draft?.id ?? this.state.selected;
    const l = id === null ? null : this.result(id);
    return l && !l.hidden ? selectionOf(l, this.view, this.frame, this.state.page) : null;
  }

  onSelected(p: { x: number; y: number }): boolean {
    const s = this.selection();
    return s !== null && onSelection(s, p.x, p.y);
  }

  // -------------------------------------------------------------------------------------------
  // Changing
  // -------------------------------------------------------------------------------------------

  haptic(kind: HapticKind): void {
    const now = performance.now();
    // Lines close to each other would make the motor rattle.
    if (kind === "snap" && now - this.buzzed < 90) return;
    this.buzzed = now;
    this.send({ type: "haptic", kind });
  }
  private buzzed = 0;

  select(id: LayerId | null, now = performance.now()): void {
    if (id === this.state.selected) return;
    this.state = { ...this.state, selected: id };
    this.appear(now);
    this.send({ type: "select", id });
    if (id !== null) this.haptic("select");
    this.invalidate();
  }

  /** Let the handles spring in. */
  appear(now: number): void {
    this.enter.set(this.still ? 1 : 0);
    this.enter.to(1, now);
  }

  setLayers(layers: Layer[], reason: LayersReason): void {
    this.state = { ...this.state, layers };
    this.keepSprites();
    this.send({ type: "layers", layers, reason });
    this.invalidate();
  }

  /** Forget the pictures of layers that are gone. */
  keepSprites(): void {
    this.scene.sprites.keep(new Set([...this.on("layers"), ...this.state.layers].map((l) => l.id)));
  }

  setMask(mask: MaskDrawing): void {
    this.state = { ...this.state, mask };
    this.send({ type: "mask", mask });
    this.invalidate();
  }

  /** End of a gesture: the changed layer becomes the real one. */
  finish(reason: LayersReason): void {
    const id = this.change?.id ?? this.draft?.id;
    const l = id === undefined ? null : this.result(id);
    this.clearDrag();
    if (!l) return;
    const old = this.layer(l.id);
    if (old === l) return;
    this.setLayers(old ? this.state.layers.map((k) => (k.id === l.id ? l : k)) : [...this.state.layers, l], reason);
  }

  clearDrag(): void {
    this.change = null;
    this.draft = null;
    this.guides = [];
    this.badge = null;
    this.held = null;
    this.follow = null;
    this.invalidate();
  }

  remove(id: LayerId): void {
    if (this.layer(id)?.locked) return;
    const layers = this.state.layers.filter((l) => l.id !== id);
    if (layers.length === this.state.layers.length) return;
    if (this.state.selected === id) {
      this.state = { ...this.state, selected: null };
      this.send({ type: "select", id: null });
    }
    this.setLayers(layers, "delete");
  }

  copy(id: LayerId): void {
    const l = this.layer(id);
    if (!l) return;
    const next = duplicate(l, this.frame.high);
    const i = this.state.layers.indexOf(l);
    this.setLayers([...this.state.layers.slice(0, i + 1), next, ...this.state.layers.slice(i + 1)], "duplicate");
    this.select(next.id);
  }

  peek(on: boolean): void {
    if (this.still) this.peeking.set(on ? 1 : 0);
    else this.peeking.to(on ? 1 : 0, performance.now());
    this.invalidate();
  }

  // -------------------------------------------------------------------------------------------
  // Camera
  // -------------------------------------------------------------------------------------------

  get atFit(): boolean {
    const f = fitView(this.frame);
    const v = this.view;
    return Math.abs(v.s / f.s - 1) < 1e-3 && Math.abs(v.x - f.x) < 1 && Math.abs(v.y - f.y) < 1;
  }

  /** Factor against the whole page being visible. */
  get zoom(): number {
    return this.view.s / fitView(this.frame).s;
  }

  setView(v: View): void {
    this.cam.jump(v);
    this.touchView();
  }

  go(v: View, ms = 300): void {
    this.cam.go(v, performance.now(), this.still ? 0 : ms);
    this.touchView();
  }

  /** The page moved: paint fast now, sharp when it rests. */
  touchView(): void {
    this.restAt = performance.now() + REST;
    this.emitView();
    this.invalidate();
  }

  /** Bring the page back inside its limits after a gesture. */
  settle(ms = 260): void {
    const v = clampView(this.frame, this.view);
    const f = fitView(this.frame);
    this.go(Math.abs(v.s / f.s - 1) < 0.03 ? f : v, ms);
  }

  /** Page height follows the picture; keeps the view when the shape stays. */
  setImageSize(image: StageState["image"]): void {
    const high = pageUnitsHigh(image);
    const was = this.frame.high;
    this.frame = { ...this.frame, high, native: image.width / 1000 / this.frame.dpr };
    if (high !== was) this.scene.invalidate();
    if (Math.abs(high / was - 1) >= 0.002) {
      this.parked = null;
      this.cam.jump(fitView(this.frame));
      this.restAt = 0;
    }
    // Not `touchView`: a page that counts as moving would cut the fade to its new picture short.
    this.emitView();
    this.invalidate();
  }

  setFrame(size: { w: number; h: number; dpr: number }): void {
    const was = this.frame;
    const fit = this.atFit || was.w <= 1;
    const mid = toPage(this.view, was.w / 2, was.h / 2);
    this.frame = { ...was, ...size, native: this.state.image.width / 1000 / size.dpr };
    const px = size.w * size.h * size.dpr * size.dpr;
    this.scene.sprites.cap = px * 1.25;
    this.scene.sprites.budget = px * 6;
    if (fit) this.cam.jump(fitView(this.frame));
    else this.cam.jump(clampView(this.frame, { s: this.view.s, x: size.w / 2 - mid.x * this.view.s, y: size.h / 2 - mid.y * this.view.s }));
    this.touchView();
    // Straight to the sharp picture: a resized canvas is empty.
    this.restAt = 0;
  }

  /** Bars or a keyboard cover other parts of the canvas now. */
  setInsets(insets: StageState["insets"]): void {
    const fit = this.atFit;
    const before = this.frame.insets;
    this.frame = { ...this.frame, insets };
    const goal = fitView(this.frame);
    const sel = this.selection();
    if (this.parked) {
      if (goal.s >= fitView({ ...this.frame, insets: this.parkedInsets }).s * 0.98) {
        const back = this.parked;
        this.parked = null;
        this.go(back, 260);
      } else this.showSelected();
      return;
    }
    if (sel && goal.s < this.view.s * 0.75) {
      this.parked = this.view;
      this.parkedInsets = before;
      this.showSelected();
    } else if (fit) this.go(goal, this.ready ? 260 : 0);
    else this.settle();
  }
  /** Move the page so that the selected layer is in the free part. */
  showSelected(): void {
    const sel = this.selection();
    if (!sel) return;
    const { dx, dy } = reveal(this.frame, selectionBounds(sel), 20);
    if (dx !== 0 || dy !== 0) this.go({ s: this.view.s, x: this.view.x + dx, y: this.view.y + dy }, 260);
  }

  /** Zoom to a part of the page. */
  zoomToArea(r: Rect, most: number, ms: number): void {
    const { insets, w, h } = this.frame;
    const fw = Math.max(40, w - insets.left - insets.right - 48);
    const fh = Math.max(40, h - insets.top - insets.bottom - 48);
    const s = Math.min(fw / Math.max(1, r.w), fh / Math.max(1, r.h), fitView(this.frame).s * most);
    const x = insets.left + 24 + fw / 2 - (r.x + r.w / 2) * s;
    const y = insets.top + 24 + fh / 2 - (r.y + r.h / 2) * s;
    this.go(clampView(this.frame, { s, x, y }), ms);
  }

  emitView(): void {
    const now = performance.now();
    if (this.viewTimer) return;
    const wait = this.viewAt + VIEW_EVERY - now;
    const fire = (): void => {
      this.viewTimer = 0;
      this.viewAt = performance.now();
      const sel = this.selection();
      const b = sel ? selectionBounds(sel) : null;
      const r = (n: number): number => Math.round(n * 10) / 10;
      const e = { type: "view" as const, scale: Math.round(this.zoom * 1000) / 1000, selection: b ? { x: r(b.x), y: r(b.y), w: r(b.w), h: r(b.h) } : null, visible: this.visible() };
      const key = JSON.stringify(e);
      if (key === this.lastView) return;
      this.lastView = key;
      this.send(e);
    };
    this.viewTimer = window.setTimeout(fire, Math.max(0, wait));
  }

  // -------------------------------------------------------------------------------------------
  // Frames
  // -------------------------------------------------------------------------------------------

  invalidate(): void {
    if (!this.raf) this.raf = requestAnimationFrame((t) => this.tick(t));
  }

  /** The new page picture is decoded: show it, faded over what is there, with what came with it. */
  showPicture(p: Picture, fade: boolean): void {
    const veil = this.on("mask");
    const now = performance.now();
    // The first one: straight to the sharp picture.
    if (!this.scene.picture) this.restAt = 0;
    // What would fade out is the last frame at rest: in a page that moves it lies somewhere else.
    const moves = this.cam.moving || now < this.restAt;
    this.release();
    this.scene.setPicture(p, now, fade && !this.still && !moves);
    this.leaving = veil && !isEmptyMask(veil) && isEmptyMask(this.state.mask) ? veil : null;
    this.ready = false;
    this.invalidate();
  }

  /** Nothing waits for a picture any more. */
  release(): void {
    if (!this.waiting) return;
    this.waiting = null;
    this.keepSprites();
    this.invalidate();
  }

  shot(moving: boolean): Shot {
    const layers = this.shown();
    const { theme, page } = this.state;
    let from = layers.length;
    if (this.erased) from = this.erased.from;
    else if (this.stroke) from = this.stroke.into ? layers.indexOf(this.stroke.into) + 1 : layers.length;
    else {
      const id = this.change?.id ?? this.draft?.id ?? (this.choosing ? this.state.selected : null);
      const i = id === null ? -1 : layers.findIndex((l) => l.id === id);
      if (i >= 0) from = i;
    }
    return {
      frame: this.frame,
      view: this.view,
      moving,
      background: theme.background,
      dark: isDark(theme.background),
      layers,
      assets: this.assets,
      page,
      from,
      change: this.change,
      draft: this.draft?.id ?? null,
      stroke: this.stroke ? { s: this.stroke.s, opacity: this.stroke.into?.opacity ?? 1 } : null,
      erased: this.erased?.sprites ?? null,
    };
  }

  private tick(now: number): void {
    this.raf = 0;
    // Nothing to show before the first state: the canvas is still hidden.
    if (this.state === EMPTY) return;
    const t0 = performance.now();
    const dt = this.lastFrame ? Math.min(50, now - this.lastFrame) : 16;
    let more = false;
    if (this.cam.moving) {
      const goes = this.cam.step(now, this.frame, !this.still);
      this.restAt = goes ? now + REST : now;
      this.emitView();
      more = true;
    }
    if (this.follow?.(now, dt)) more = true;
    const moving = now < this.restAt;
    if (moving) {
      window.clearTimeout(this.restTimer);
      this.restTimer = window.setTimeout(() => this.invalidate(), this.restAt - now + 4);
    } else this.cam.rest(this.frame.dpr);
    if (this.paint(now, moving)) more = true;
    if (!this.ready && this.scene.picture && !moving && !this.scene.fading) {
      this.ready = true;
      this.send({ type: "ready" });
    }
    this.lastFrame = more ? now : 0;
    const t1 = performance.now();
    if (this.perf) {
      if (this.perf.last) this.perf.gaps.push(now - this.perf.last);
      this.perf.last = now;
      this.perf.work.push(t1 - t0);
    }
    if (more || this.perf) this.invalidate();
    else if (!moving) this.idle();
  }

  /** Nothing moves: get ready for the next zoom, a little at a time. */
  private idle(): void {
    window.clearTimeout(this.idleTimer);
    this.idleTimer = window.setTimeout(() => {
      if (this.raf || this.stroke || this.erased || this.change || this.draft) return;
      if (this.scene.prepare(this.shot(false))) this.idle();
    }, 60);
  }

  private paint(now: number, moving: boolean): boolean {
    const { g, frame: f, view: v, state } = this;
    const w = Math.round(f.w * f.dpr);
    const h = Math.round(f.h * f.dpr);
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
    this.scene.picture?.prepare(1000 * fitView(f).s * f.dpr);
    const s = this.style;
    let more = this.scene.paint(g, this.shot(moving), now);
    g.setTransform(f.dpr, 0, 0, f.dpr, 0, 0);
    g.globalAlpha = 1;
    g.globalCompositeOperation = "source-over";

    const mask = this.on("mask");
    if (this.maskStroke || !isEmptyMask(mask) || this.box?.now) {
      const m = mask ?? { strokes: [], boxes: [] };
      const b = this.box;
      const boxes = b?.now ? (b.index < 0 ? [...m.boxes, b.now] : m.boxes.map((k, i) => (i === b.index ? (b.now as MaskBox) : k))) : m.boxes;
      this.veil.draw(g, b?.now ? { ...m, boxes } : m, this.maskStroke, v, f, s.accent, moving);
      const active = state.tool.tool === "mask-box" ? (b ? (b.index < 0 ? boxes.length - 1 : b.index) : -1) : -1;
      boxes.forEach((k, i) => drawMaskBox(g, k, v, s, i === active));
      const k = boxes[active];
      if (k && !b?.now) for (const c of maskHandles(k, v)) this.knobs.draw(g, c.id === "delete" ? "delete" : "knob", c.x, c.y, s);
      else if (k && this.held) {
        const c = maskHandles(k, v).find((c) => c.id === this.held);
        if (c) this.knobs.draw(g, "knob", c.x, c.y, s, 1.18);
      }
    } else {
      const left = this.leaving ? this.scene.ghostly(now) : 0;
      if (this.leaving && left > 0) {
        this.veil.draw(g, this.leaving, null, v, f, s.accent, moving, left);
        g.globalAlpha = left;
        for (const k of this.leaving.boxes) drawMaskBox(g, k, v, s, false);
        g.globalAlpha = 1;
      } else {
        this.leaving = null;
        this.veil.drop();
      }
    }
    const spots = this.on("hotspots");
    if (spots && spots.length > 0 && !this.comparing) more = this.spots.draw(g, spots, v, f, s, now, this.still) || more;

    if (this.peeking.step(now)) more = true;
    const c = state.compare;
    if (c && this.before) {
      if (c.mode === "split") {
        const x = splitAt(v, f, this.split);
        drawBefore(g, this.before, v, f, !moving, 1, x);
        drawSplit(g, v, f, x, this.knobs, s, this.splitHeld);
        if (c.labels) drawSides(g, v, f, c.labels, x, 1);
      } else {
        drawBefore(g, this.before, v, f, !moving, this.peeking.value, null);
        if (c.labels && this.peeking.value > 0) drawSides(g, v, f, c.labels, null, this.peeking.value);
      }
    }

    this.quiet.to(this.change || this.draft ? 1 : 0, now);
    if (this.quiet.step(now)) more = true;
    if (this.enter.step(now)) more = true;
    const sel = this.selection();
    if (sel) {
      drawGuides(g, this.guides, v, s);
      drawSelection(g, sel, this.knobs, s, { enter: this.enter.value, held: this.held, quiet: this.quiet.value });
    }
    if (!this.painted) {
      // An opaque canvas is black until something is on it.
      this.painted = true;
      this.canvas.style.visibility = "";
    }
    if (this.badge) drawPill(g, this.badge.text, this.badge.x, this.badge.y, s.dark ? { fill: "rgba(242,244,247,0.95)", color: "#101828" } : {});
    if (this.brush) drawBrush(g, this.brush.x, this.brush.y, this.brush.w, s);
    return more;
  }

  /** Measure the frames of a gesture. */
  measure(what: string): void {
    if (!this.onPerf) return;
    this.perf = { what, gaps: [], work: [], last: 0 };
    this.invalidate();
  }

  measured(): void {
    const p = this.perf;
    this.perf = null;
    if (!p || p.gaps.length < 5) return;
    const g = sorted(p.gaps);
    const w = sorted(p.work);
    this.onPerf?.({ what: p.what, frames: g.length, p50: at(g, 0.5), p95: at(g, 0.95), max: at(g, 1), work50: at(w, 0.5), work95: at(w, 0.95), workMax: at(w, 1) });
  }

  destroy(): void {
    cancelAnimationFrame(this.raf);
    this.raf = -1;
    for (const t of [this.restTimer, this.idleTimer, this.viewTimer]) window.clearTimeout(t);
    this.scene.picture?.drop();
    this.before?.drop();
    this.scene.drop();
    this.veil.drop();
    this.knobs.drop();
  }
}

/** Handles of a mask box: four corners, one of them to delete it. */
export function maskHandles(b: MaskBox, v: View): { id: HandleId; x: number; y: number; sx: -1 | 1; sy: -1 | 1 }[] {
  const p = toView(v, b[0], b[1]);
  const w = b[2] * v.s;
  const h = b[3] * v.s;
  // Small boxes: the corners step outwards so that every one can be hit.
  const gx = Math.max(0, (50 - w) / 2);
  const gy = Math.max(0, (50 - h) / 2);
  return [
    { id: "delete", x: p.x - gx, y: p.y - gy, sx: -1, sy: -1 },
    { id: "right", x: p.x + w + gx, y: p.y - gy, sx: 1, sy: -1 },
    { id: "scale", x: p.x + w + gx, y: p.y + h + gy, sx: 1, sy: 1 },
    { id: "scale2", x: p.x - gx, y: p.y + h + gy, sx: -1, sy: 1 },
  ];
}

export type { Source };
