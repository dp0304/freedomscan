/** What fingers do with each tool. Every function makes the drag for one press. */
import { newId } from "../create.ts";
import { clamp, deg, fromBox, normAngle, type Pt, type Rect } from "../paint/geometry.ts";
import { strokeBounds } from "../paint/ink.ts";
import { boxOf } from "../paint/layers.ts";
import type { MaskStroke } from "../paint/mask.ts";
import { isLinear } from "../paint/shapes.ts";
import type { InkLayer, InkStroke, Layer, LayerBox, LayerId, MaskDrawing, ShapeLayer, StageTool, TextLayer } from "../types.ts";
import { bandView, clampView, fitView, limits, maxScale, minScale, onGrid, type View } from "./camera.ts";
import type { Core, LayersReason, MaskBox } from "./core.ts";
import { apply, draggedShape, keepOnPage, lineBox, move as shift, resizeBox, resizeText, scaleRange, tidy, type Change } from "./edit.ts";
import type { Drag, Pair, Point } from "./gestures.ts";
import { freeArea, isFree, toPage, toView, type Handle, type HandleId } from "./handles.ts";
import { InkInput, strokesTouch } from "./ink-input.ts";
import { pageOnScreen } from "./overlays.ts";
import { snapAngle, snapBox, snapEdge, snapLines, tight, type Guide } from "./snap.ts";

/** Snap distance in CSS px: closer than IN catches, OUT lets go. */
const IN = 6;
const OUT = 10;
/** Faster than this (px/ms) nobody aims: no snapping. */
const HASTE = 0.3;

/** Longer drags of a layer near the edge move the page along. */
function followEdges(c: Core, at: () => Point | null, again: () => void): void {
  c.follow = (_now, dt) => {
    const p = at();
    if (!p) return false;
    const free = freeArea(c.frame);
    const pull = (v: number, lo: number, hi: number): number => (v < lo + 34 ? Math.min(1, (lo + 34 - v) / 34) : v > hi - 34 ? -Math.min(1, (v - hi + 34) / 34) : 0);
    const vx = pull(p.x, free.x, free.x + free.w) * 0.55 * dt;
    const vy = pull(p.y, free.y, free.y + free.h) * 0.55 * dt;
    if (vx === 0 && vy === 0) return false;
    const l = limits(c.frame, c.view.s);
    const x = vx === 0 ? c.view.x : clamp(c.view.x + vx, Math.min(l.x0, c.view.x), Math.max(l.x1, c.view.x));
    const y = vy === 0 ? c.view.y : clamp(c.view.y + vy, Math.min(l.y0, c.view.y), Math.max(l.y1, c.view.y));
    if (x === c.view.x && y === c.view.y) return false;
    c.setView({ s: c.view.s, x, y });
    again();
    return true;
  };
}

/** Is the finger slow enough to aim at something? */
class Aim {
  private last: Point | null = null;
  private speed = 0;
  slow(p: Point): boolean {
    const l = this.last;
    // A frame may ask twice for the same point when the page moves below it.
    if (l && p.t > l.t) this.speed += (Math.hypot(p.x - l.x, p.y - l.y) / (p.t - l.t) - this.speed) * 0.4;
    this.last = p;
    return this.speed < HASTE && !p.alt;
  }
}

/** Counts crossings, so the motor ticks once per line and not on every frame. */
class Ticker {
  private key = "";
  constructor(private readonly c: Core) {}
  private static keyOf(g: readonly Guide[]): string {
    return g.map((l) => `${l.axis}${Math.round(l.at)}`).join();
  }
  /** Lines it already lies on: no tick for those. */
  start(g: readonly Guide[]): void {
    this.key = Ticker.keyOf(g);
  }
  guides(g: readonly Guide[]): void {
    this.mark(Ticker.keyOf(g));
  }
  mark(key: string): void {
    if (key !== this.key && key !== "" && !this.key.includes(key)) this.c.haptic("snap");
    this.key = key;
  }
}

// ---------------------------------------------------------------------------------------------
// The page
// ---------------------------------------------------------------------------------------------

export function panPage(c: Core, slop = 6): Drag {
  let v0: View = c.view;
  let p0: Point | null = null;
  return {
    slop,
    start(p) {
      c.measure("pan");
      v0 = c.view;
      p0 = p;
    },
    move(p) {
      if (!p0) return;
      c.setView(bandView(c.frame, { s: v0.s, x: v0.x + p.x - p0.x, y: v0.y + p.y - p0.y }, p.x, p.y));
    },
    end(_p, vx, vy) {
      c.measured();
      const v = c.view;
      const inside = clampView(c.frame, v);
      const off = Math.abs(inside.x - v.x) + Math.abs(inside.y - v.y) > 0.5 || Math.abs(inside.s / v.s - 1) > 1e-6;
      if (Math.hypot(vx, vy) > 0.12 && Math.abs(inside.s / v.s - 1) < 1e-6 && !c.still) {
        const l = limits(c.frame, v.s);
        // An axis along which the page can't move gets no push.
        c.cam.fling(l.x0 === l.x1 ? 0 : clamp(vx, -5, 5), l.y0 === l.y1 ? 0 : clamp(vy, -5, 5), performance.now());
        c.touchView();
      } else if (off) c.settle();
      else c.setView(onGrid(v, c.frame.dpr));
    },
    cancel() {
      c.measured();
      c.settle();
    },
    second: () => "keep",
  };
}

const mid = (a: Pt, b: Pt): Pt => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
const dist = (a: Pt, b: Pt): number => Math.max(1, Math.hypot(a.x - b.x, a.y - b.y));

export function pinchPage(c: Core, a0: Point, b0: Point): Pair {
  const v0 = c.view;
  const m0 = mid(a0, b0);
  const d0 = dist(a0, b0);
  c.parked = null;
  c.measure("pinch");
  let limit = false;
  return {
    move(a, b) {
      const m = mid(a, b);
      const s = (v0.s * dist(a, b)) / d0;
      const out = s > maxScale(c.frame) * 1.02 || s < minScale(c.frame) * 0.98;
      if (out && !limit) c.haptic("limit");
      limit = out;
      c.setView(bandView(c.frame, { s, x: m.x - ((m0.x - v0.x) / v0.s) * s, y: m.y - ((m0.y - v0.y) / v0.s) * s }, m.x, m.y));
    },
    end() {
      c.measured();
      const s = c.view.s;
      if (s < minScale(c.frame) * 1.03 || s > maxScale(c.frame)) {
        c.settle();
        return null;
      }
      return panPage(c, 0);
    },
    cancel() {
      c.measured();
      c.settle();
    },
  };
}

export function dragSplit(c: Core): Drag {
  let from = 0;
  let x0 = 0;
  return {
    slop: 0,
    start(p) {
      from = c.split;
      x0 = p.x;
      c.splitHeld = true;
      c.invalidate();
    },
    move(p) {
      const r = pageOnScreen(c.view, c.frame);
      const v = from + (p.x - x0) / Math.max(1, r.w);
      const edge = v <= 0 || v >= 1;
      if (edge && c.split > 0 && c.split < 1) c.haptic("limit");
      c.split = clamp(v, 0, 1);
      c.invalidate();
    },
    end() {
      c.splitHeld = false;
      c.invalidate();
    },
    cancel() {
      c.split = from;
      c.splitHeld = false;
      c.invalidate();
    },
    second: () => "undo",
  };
}

// ---------------------------------------------------------------------------------------------
// Layers
// ---------------------------------------------------------------------------------------------

/** Drag a layer; `picked`: go on with a change that two fingers began. */
export function moveLayer(c: Core, id: LayerId, slop: number, goOn: LayersReason | null = null): Drag {
  let from: Pt = { x: 0, y: 0 };
  let box: Rect | null = null;
  let lines = snapLines([], id, c.frame.high, c.state.page);
  let last: Point | null = null;
  const aim = new Aim();
  let onX = false;
  let onY = false;
  let limited = false;
  const tick = new Ticker(c);
  const go = (p: Point): void => {
    if (!box) return;
    const q = c.page(p);
    let dx = q.x - from.x;
    let dy = q.y - from.y;
    if (p.shift) {
      if (Math.abs(dx) > Math.abs(dy)) dy = 0;
      else dx = 0;
    }
    const keep = keepOnPage({ ...box, x: box.x + dx, y: box.y + dy }, c.frame.high);
    const stop = keep.dx !== 0 || keep.dy !== 0;
    if (stop && !limited) c.haptic("limit");
    limited = stop;
    dx += keep.dx;
    dy += keep.dy;
    c.guides = [];
    if (aim.slow(p)) {
      const s = snapBox({ ...box, x: box.x + dx, y: box.y + dy }, lines, c.units(onX ? OUT : IN), c.units(onY ? OUT : IN));
      onX = s.guides.some((g) => g.axis === "x");
      onY = s.guides.some((g) => g.axis === "y");
      dx += s.dx;
      dy += s.dy;
      c.guides = s.guides;
    } else onX = onY = false;
    tick.guides(c.guides);
    c.change = { id, by: shift(dx, dy) };
    c.emitView();
    c.invalidate();
  };
  return {
    slop,
    start(p) {
      c.measure("move layer");
      c.select(id);
      if (goOn) {
        c.draft = c.result(id);
        c.change = null;
      }
      const l = c.result(id);
      from = c.page(p);
      box = l ? tight(l, c.frame.high, c.state.page) : null;
      lines = snapLines(c.state.layers, id, c.frame.high, c.state.page);
      if (box) tick.start(snapBox(box, lines, c.units(1), c.units(1)).guides);
      followEdges(
        c,
        () => last,
        () => last && go(last),
      );
      c.invalidate();
    },
    move(p) {
      last = p;
      go(p);
    },
    end() {
      c.measured();
      const by = c.change?.by;
      if (!goOn && by && by.dx === 0 && by.dy === 0) c.clearDrag();
      else c.finish(goOn ?? "move");
    },
    cancel() {
      c.measured();
      c.clearDrag();
    },
    second: () => "keep",
  };
}

/** Two fingers on the selected layer: move, scale and turn at once. */
export function pinchLayer(c: Core, id: LayerId, a0: Point, b0: Point): Pair | null {
  // What a first finger did already stays.
  const base = c.result(id);
  if (!base) return null;
  c.draft = base === c.layer(id) ? null : base;
  c.change = null;
  c.follow = null;
  c.guides = [];
  c.measure("turn layer");
  const v = c.view;
  const m0 = toPage(v, mid(a0, b0).x, mid(a0, b0).y);
  const d0 = dist(a0, b0);
  const ang0 = Math.atan2(b0.y - a0.y, b0.x - a0.x);
  const rot0 = boxOf(base)?.rotation ?? 0;
  const [lo, hi] = scaleRange(base);
  const tick = new Ticker(c);
  let dead = 0;
  let straight = false;
  let used: LayersReason = "resize";
  return {
    move(a, b) {
      const m = toPage(c.view, mid(a, b).x, mid(a, b).y);
      const k = clamp(dist(a, b) / d0, lo, hi);
      let turn = normAngle(deg(Math.atan2(b.y - a.y, b.x - a.x) - ang0));
      // Fingers never keep their angle exactly while they pinch: turning has to be meant.
      if (dead === 0 && Math.abs(turn) > 7) dead = Math.sign(turn) * 7;
      turn = dead === 0 ? 0 : turn - dead;
      if (dead !== 0) {
        used = "rotate";
        const s = snapAngle(rot0 + turn, straight ? 4.5 : 3);
        straight = s.snapped;
        turn = normAngle(s.angle - rot0);
        tick.mark(s.snapped ? `${s.angle}` : "");
      }
      let by: Change = { ax: m0.x, ay: m0.y, k, turn, dx: m.x - m0.x, dy: m.y - m0.y };
      const now = tight(apply(base, by), c.frame.high, c.state.page);
      if (now) {
        const keep = keepOnPage(now, c.frame.high);
        by = { ...by, dx: by.dx + keep.dx, dy: by.dy + keep.dy };
      }
      c.change = { id, by };
      c.badge = dead === 0 ? null : angleBadge(c, id, rot0 + turn);
      c.emitView();
      c.invalidate();
    },
    end() {
      c.measured();
      c.badge = null;
      return moveLayer(c, id, 0, used);
    },
    cancel() {
      c.measured();
      c.clearDrag();
    },
  };
}

/** The angle, above the layer; inside it when there is no room. */
function angleBadge(c: Core, id: LayerId, angle: number): Core["badge"] {
  const l = c.result(id);
  const b = l ? tight(l, c.frame.high, c.state.page) : null;
  if (!b) return null;
  const top = toView(c.view, b.x + b.w / 2, b.y);
  const free = freeArea(c.frame);
  const a = Math.round(normAngle(angle));
  return { text: `${a < 0 ? "−" : ""}${Math.abs(a)}°`, x: clamp(top.x, free.x + 30, free.x + free.w - 30), y: clamp(top.y - 32, free.y + 18, free.y + free.h - 18) };
}

/** Drag one of the handles of the selected layer. */
export function pullHandle(c: Core, h: Handle, l: Layer): Drag | null {
  const b = boxOf(l);
  if (!b) return null;
  const act = { rotate: turnLayer, scale: scaleLayer, scale2: scaleLayer, left: pullSide, right: pullSide, top: pullSide, bottom: pullSide, start: pullEnd, end: pullEnd } as const;
  if (h.id === "delete" || h.id === "copy") return null;
  let p0: Point | null = null;
  let step: ((p: Point) => void) | null = null;
  const reason: LayersReason = h.id === "rotate" ? "rotate" : "resize";
  return {
    slop: 0,
    start(p) {
      c.measure(reason);
      c.held = h.id;
      p0 = p;
      step = act[h.id as keyof typeof act](c, l, b, h.id, p);
      c.invalidate();
    },
    move(p) {
      if (!p0 || !step) return;
      step(p);
      c.emitView();
      c.invalidate();
    },
    end() {
      c.measured();
      if (c.change || c.draft) c.finish(reason);
      else c.clearDrag();
    },
    cancel() {
      c.measured();
      c.clearDrag();
    },
    second: () => "undo",
  };
}

type Step = (p: Point) => void;

function turnLayer(c: Core, l: Layer, b: LayerBox, _id: HandleId, p0: Point): Step {
  const m = toView(c.view, b.cx, b.cy);
  const a0 = Math.atan2(p0.y - m.y, p0.x - m.x);
  const tick = new Ticker(c);
  let straight = false;
  return (p) => {
    const raw = b.rotation + deg(Math.atan2(p.y - m.y, p.x - m.x) - a0);
    const s = p.shift ? snapAngle(raw, 8, 15) : snapAngle(raw, straight ? 4.5 : 2.6);
    straight = s.snapped;
    tick.mark(s.snapped ? `${s.angle}` : "");
    c.change = { id: l.id, by: { ax: b.cx, ay: b.cy, k: 1, turn: normAngle(s.angle - b.rotation), dx: 0, dy: 0 } };
    c.badge = angleBadge(c, l.id, s.angle);
  };
}

function scaleLayer(c: Core, l: Layer, b: LayerBox, id: HandleId, p0: Point): Step {
  const sx = id === "scale" ? 1 : -1;
  const from = c.page(p0);
  const corner = fromBox(b, (sx * b.w) / 2, b.h / 2);
  const lines = snapLines(c.state.layers, l.id, c.frame.high, c.state.page);
  const tick = new Ticker(c);
  const aim = new Aim();
  let on = false;
  const upright = Math.abs(normAngle(b.rotation)) < 0.01;
  if (isFree(l)) {
    return (p) => {
      const q = c.page(p);
      let x = corner.x + q.x - from.x;
      let y = corner.y + q.y - from.y;
      c.guides = [];
      if (aim.slow(p) && upright) {
        const tol = c.units(on ? OUT : IN);
        const ex = snapEdge("x", x, lines, tol, b.cy - b.h / 2, y);
        const ey = snapEdge("y", y, lines, tol, b.cx - b.w / 2, x);
        x += ex.shift;
        y += ey.shift;
        c.guides = [...ex.guides, ...ey.guides];
        on = c.guides.length > 0;
      }
      tick.guides(c.guides);
      let next = resizeBox(b, { x: sx, y: 1 }, { x, y }, 6);
      if (p.shift) {
        // Keep the proportions, like everywhere else on a desktop.
        const k = Math.max(next.w / b.w, next.h / b.h);
        const far = fromBox(b, (-sx * b.w) / 2, -b.h / 2);
        next = resizeBox(b, { x: sx, y: 1 }, fromBox({ ...b, cx: far.x, cy: far.y }, sx * b.w * k, b.h * k), 6);
      }
      c.draft = { ...(l as ShapeLayer), ...next };
    };
  }
  const far = fromBox(b, (-sx * b.w) / 2, -b.h / 2);
  const vx = corner.x - far.x;
  const vy = corner.y - far.y;
  const [lo, hi] = scaleRange(l);
  let limited = false;
  return (p) => {
    const q = c.page(p);
    const raw = ((vx + q.x - from.x) * vx + (vy + q.y - from.y) * vy) / (vx * vx + vy * vy);
    let k = clamp(raw, lo, hi);
    if (k !== raw && !limited) c.haptic("limit");
    limited = k !== raw;
    c.guides = [];
    if (aim.slow(p) && upright) {
      const tol = c.units(on ? OUT : IN);
      const x = far.x + vx * k;
      const y = far.y + vy * k;
      const ex = snapEdge("x", x, lines, tol, far.y, y);
      const ey = snapEdge("y", y, lines, tol, far.x, x);
      const kx = ex.guides.length > 0 ? (x + ex.shift - far.x) / vx : Infinity;
      const ky = ey.guides.length > 0 ? (y + ey.shift - far.y) / vy : Infinity;
      // Only one edge can sit on a line when the proportions are kept.
      if (Math.abs(kx - k) <= Math.abs(ky - k) && Number.isFinite(kx)) {
        k = kx;
        c.guides = ex.guides;
      } else if (Number.isFinite(ky)) {
        k = ky;
        c.guides = ey.guides;
      }
      on = c.guides.length > 0;
    }
    tick.guides(c.guides);
    c.change = { id: l.id, by: { ax: far.x, ay: far.y, k: clamp(k, lo, hi), turn: 0, dx: 0, dy: 0 } };
  };
}

function pullSide(c: Core, l: Layer, b: LayerBox, id: HandleId, p0: Point): Step {
  const x = id === "left" ? -1 : id === "right" ? 1 : 0;
  const y = id === "top" ? -1 : id === "bottom" ? 1 : 0;
  const from = c.page(p0);
  const edge = fromBox(b, (x * b.w) / 2, (y * b.h) / 2);
  const lines = snapLines(c.state.layers, l.id, c.frame.high, c.state.page);
  const tick = new Ticker(c);
  const aim = new Aim();
  let on = false;
  const upright = Math.abs(normAngle(b.rotation)) < 0.01;
  return (p) => {
    const q = c.page(p);
    const to = { x: edge.x + q.x - from.x, y: edge.y + q.y - from.y };
    c.guides = [];
    if (aim.slow(p) && upright) {
      const axis = x !== 0 ? "x" : "y";
      const s = snapEdge(axis, to[axis], lines, c.units(on ? OUT : IN), x !== 0 ? b.cy - b.h / 2 : b.cx - b.w / 2, x !== 0 ? b.cy + b.h / 2 : b.cx + b.w / 2);
      to[axis] += s.shift;
      c.guides = s.guides;
      on = s.guides.length > 0;
    }
    tick.guides(c.guides);
    c.draft = l.kind === "text" ? resizeText({ ...(l as TextLayer), ...b }, (x || y) as -1 | 1, to) : { ...(l as ShapeLayer), ...resizeBox(b, { x, y } as { x: -1 | 0 | 1; y: -1 | 0 | 1 }, to, 6) };
  };
}

/** One end of a line or arrow. */
function pullEnd(c: Core, l: Layer, b: LayerBox, id: HandleId, p0: Point): Step {
  const own = fromBox(b, ((id === "start" ? -1 : 1) * b.w) / 2, 0);
  const other = fromBox(b, ((id === "start" ? 1 : -1) * b.w) / 2, 0);
  const from = c.page(p0);
  const tick = new Ticker(c);
  let straight = false;
  return (p) => {
    const q = c.page(p);
    let to = { x: own.x + q.x - from.x, y: own.y + q.y - from.y };
    const len = Math.max(12, Math.hypot(to.x - other.x, to.y - other.y));
    const s = snapAngle(deg(Math.atan2(to.y - other.y, to.x - other.x)), p.shift ? 23 : straight ? 3.2 : 1.8);
    straight = s.snapped;
    tick.mark(s.snapped ? `${s.angle}` : "");
    if (s.snapped || len === 12) {
      const r = s.snapped ? (s.angle * Math.PI) / 180 : Math.atan2(to.y - other.y, to.x - other.x);
      to = { x: other.x + Math.cos(r) * len, y: other.y + Math.sin(r) * len };
    }
    c.draft = { ...(l as ShapeLayer), ...(id === "start" ? lineBox(to, other, b.h) : lineBox(other, to, b.h)) };
  };
}

/** Draw a new shape by dragging over the place it should cover. */
export function drawShape(c: Core, t: Extract<StageTool, { tool: "shape" }>): Drag {
  let a: Pt = { x: 0, y: 0 };
  const id = newId("shape");
  const lines = snapLines(c.state.layers, id, c.frame.high, c.state.page);
  const tick = new Ticker(c);
  const aim = new Aim();
  let straight = false;
  const inPage = (p: Pt): Pt => ({ x: clamp(p.x, 0, 1000), y: clamp(p.y, 0, c.frame.high) });
  return {
    slop: 7,
    start(p) {
      c.measure("draw shape");
      if (c.state.selected !== null) c.select(null);
      a = inPage(c.page(p));
    },
    move(p) {
      let q = inPage(c.page(p));
      c.guides = [];
      if (isLinear(t)) {
        const s = snapAngle(deg(Math.atan2(q.y - a.y, q.x - a.x)), p.shift ? 23 : straight ? 3.2 : 1.8);
        straight = s.snapped;
        tick.mark(s.snapped ? `${s.angle}` : "");
        if (s.snapped) {
          const len = Math.hypot(q.x - a.x, q.y - a.y);
          const r = (s.angle * Math.PI) / 180;
          q = { x: a.x + Math.cos(r) * len, y: a.y + Math.sin(r) * len };
        }
      } else if (aim.slow(p)) {
        const ex = snapEdge("x", q.x, lines, c.units(IN), a.y, q.y);
        const ey = snapEdge("y", q.y, lines, c.units(IN), a.x, q.x);
        q = { x: q.x + ex.shift, y: q.y + ey.shift };
        c.guides = [...ex.guides, ...ey.guides];
        tick.guides(c.guides);
      }
      if (p.shift && !isLinear(t)) {
        const side = Math.max(Math.abs(q.x - a.x), Math.abs(q.y - a.y));
        q = { x: a.x + Math.sign(q.x - a.x || 1) * side, y: a.y + Math.sign(q.y - a.y || 1) * side };
      }
      c.draft = draggedShape(t, a, q, id, c.units(14));
      c.held = "scale";
      c.invalidate();
    },
    end() {
      c.measured();
      const l = c.draft;
      c.clearDrag();
      if (!l) return;
      c.setLayers([...c.state.layers, tidy(l)], "draw");
      c.select(id);
    },
    cancel() {
      c.measured();
      c.clearDrag();
    },
    second: (ms, travel) => (ms < 350 || travel < 24 ? "undo" : "ignore"),
  };
}

// ---------------------------------------------------------------------------------------------
// Ink
// ---------------------------------------------------------------------------------------------

/** Later than this, or after a longer way, a second finger is a palm and not the start of a pinch. */
const secondFinger = (ms: number, travel: number): "undo" | "ignore" => (ms < 320 || travel < 24 ? "undo" : "ignore");

/** The layer new strokes go to: the selected ink, or the topmost layer when it is ink. */
function inkTarget(c: Core): InkLayer | null {
  const ok = (l: Layer | null | undefined): InkLayer | null => (l?.kind === "ink" && !l.locked && !l.hidden ? l : null);
  return ok(c.picked) ?? ok(c.state.layers[c.state.layers.length - 1]);
}

const STRAIGHTEN = 430;

export function drawInk(c: Core, t: Extract<StageTool, { tool: "pen" | "marker" }>, p: Point): Drag {
  const into = inkTarget(c);
  const input = new InkInput({ tool: t.tool, color: t.color, width: t.width, stylus: p.type === "pen" && p.pressure !== 0.5, toPage: (x, y) => c.page({ x, y }) });
  let timer = 0;
  let rest: Point = p;
  const wait = (now: Point): void => {
    if (Math.hypot(now.x - rest.x, now.y - rest.y) < 3.5 && timer) return;
    rest = now;
    window.clearTimeout(timer);
    timer = window.setTimeout(() => {
      if (!input.straighten()) return;
      c.haptic("snap");
      c.stroke = { s: input.current(), into };
      c.invalidate();
    }, STRAIGHTEN);
  };
  const stop = (): void => {
    window.clearTimeout(timer);
    c.stroke = null;
    c.invalidate();
  };
  return {
    slop: 0,
    start(q) {
      c.measure(t.tool);
      input.add(q);
      c.stroke = { s: input.current(), into };
      wait(q);
      c.invalidate();
    },
    move(q, all, ahead) {
      for (const s of all) input.add(s);
      c.stroke = { s: input.current(ahead), into };
      wait(q);
      c.invalidate();
    },
    end(q) {
      c.measured();
      input.lift(q.t);
      const s = input.finish();
      const shot = c.shot(false);
      stop();
      if (s.points.length < 3) return;
      const layer: InkLayer = into ? { ...into, strokes: [...into.strokes, s] } : { id: newId("ink"), kind: "ink", strokes: [s] };
      const layers = into ? c.state.layers.map((l) => (l === into ? layer : l)) : [...c.state.layers, layer];
      c.scene.addToBase(shot, s, into?.opacity ?? 1, layers, layers.indexOf(layer) + 1);
      c.setLayers(layers, "draw");
    },
    cancel() {
      c.measured();
      stop();
    },
    second: secondFinger,
  };
}

export function eraseInk(c: Core, t: Extract<StageTool, { tool: "eraser" }>): Drag {
  const inks = c.state.layers.filter((l): l is InkLayer => l.kind === "ink" && !l.locked && !l.hidden);
  const points: number[] = [];
  const stroke = (): InkStroke => ({ tool: "eraser", color: "#000000", width: t.width, points });
  let last: Pt | null = null;
  const bite = (to: Pt): void => {
    const a = last ?? to;
    for (const sp of c.erased?.sprites.values() ?? [])
      for (const pl of sp.planes) {
        const g = pl.c.getContext("2d") as CanvasRenderingContext2D | null;
        if (!g) continue;
        g.setTransform(sp.k, 0, 0, sp.k, -sp.x, -sp.y);
        g.globalCompositeOperation = "destination-out";
        g.lineCap = "round";
        g.lineWidth = t.width;
        g.strokeStyle = "#000";
        g.beginPath();
        g.moveTo(a.x, a.y);
        g.lineTo(to.x + (a === to ? 0.01 : 0), to.y);
        g.stroke();
      }
    last = to;
  };
  const add = (p: Point): void => {
    const q = c.page(p);
    if (last && Math.hypot(q.x - last.x, q.y - last.y) < c.units(1.5)) return;
    points.push(Math.round(q.x * 100) / 100, Math.round(q.y * 100) / 100, 0.5);
    bite(q);
  };
  const ring = (p: Point): void => {
    c.brush = { x: p.x, y: p.y, w: t.width * c.view.s };
    c.invalidate();
  };
  const stop = (): void => {
    if (c.erased) c.scene.closeErase(c.erased.sprites);
    c.erased = null;
    c.brush = null;
    c.invalidate();
  };
  return {
    slop: 0,
    start(p) {
      c.measure("eraser");
      if (inks.length > 0) {
        const from = c.state.layers.indexOf(inks[0] as InkLayer);
        c.erased = { from, sprites: c.scene.openErase(c.shot(false), inks) };
      }
      add(p);
      ring(p);
    },
    move(p, all) {
      for (const q of all) add(q);
      ring(p);
    },
    end() {
      c.measured();
      const s = stroke();
      const area = strokeBounds(s);
      const hit = new Set(
        inks.filter((l) =>
          l.strokes.some((k) => {
            const b = strokeBounds(k);
            return k.tool !== "eraser" && b !== null && area !== null && b.x < area.x + area.w && area.x < b.x + b.w && b.y < area.y + area.h && area.y < b.y + b.h && strokesTouch(s, k);
          }),
        ),
      );
      if (hit.size > 0) c.setLayers(c.state.layers.map((l) => (hit.has(l as InkLayer) ? { ...(l as InkLayer), strokes: [...(l as InkLayer).strokes, s] } : l)), "draw");
      stop();
    },
    cancel() {
      c.measured();
      stop();
    },
    second: secondFinger,
  };
}

// ---------------------------------------------------------------------------------------------
// Mask
// ---------------------------------------------------------------------------------------------

const emptyMask: MaskDrawing = { strokes: [], boxes: [] };

export function paintMask(c: Core, t: Extract<StageTool, { tool: "mask-brush" }>): Drag {
  const s: MaskStroke = { points: [], width: t.width };
  const add = (p: Point): void => {
    const q = c.page(p);
    const n = s.points.length;
    if (n > 0 && Math.hypot(q.x - (s.points[n - 2] as number), q.y - (s.points[n - 1] as number)) < c.units(1.8)) return;
    s.points.push(Math.round(q.x * 100) / 100, Math.round(q.y * 100) / 100);
  };
  const ring = (p: Point): void => {
    c.brush = { x: p.x, y: p.y, w: t.width * c.view.s };
    c.maskStroke = s;
    c.invalidate();
  };
  const stop = (): void => {
    c.maskStroke = null;
    c.brush = null;
    c.invalidate();
  };
  return {
    slop: 0,
    start(p) {
      c.measure("mask");
      add(p);
      ring(p);
    },
    move(p, all) {
      for (const q of all) add(q);
      ring(p);
    },
    end() {
      c.measured();
      const m = c.state.mask ?? emptyMask;
      c.setMask({ ...m, strokes: [...m.strokes, s] });
      stop();
    },
    cancel() {
      c.measured();
      stop();
    },
    second: secondFinger,
  };
}

const r2 = (v: number): number => Math.round(v * 100) / 100;

/** Draw a new mask box, or move the one at `index`, or pull one of its corners. */
export function dragMaskBox(c: Core, index: number, corner: { sx: -1 | 1; sy: -1 | 1; id: HandleId } | null): Drag {
  const old = c.state.mask?.boxes[index];
  let a: Pt = { x: 0, y: 0 };
  const set = (x0: number, y0: number, x1: number, y1: number): void => {
    const cl = (v: number, hi: number): number => clamp(v, 0, hi);
    const box: MaskBox = [cl(Math.min(x0, x1), 1000), cl(Math.min(y0, y1), c.frame.high), 0, 0];
    box[2] = cl(Math.max(x0, x1), 1000) - box[0];
    box[3] = cl(Math.max(y0, y1), c.frame.high) - box[1];
    c.box = { index: old ? index : -1, now: box.map(r2) as unknown as MaskBox };
    c.invalidate();
  };
  return {
    slop: corner ? 0 : 5,
    start(p) {
      c.measure("mask box");
      a = c.page(p);
      if (corner) c.held = corner.id;
    },
    move(p) {
      const q = c.page(p);
      if (!old) set(a.x, a.y, q.x, q.y);
      else if (corner) {
        const [x, y, w, h] = old;
        const x0 = corner.sx < 0 ? x + q.x - a.x : x;
        const x1 = corner.sx > 0 ? x + w + q.x - a.x : x + w;
        const y0 = corner.sy < 0 ? y + q.y - a.y : y;
        const y1 = corner.sy > 0 ? y + h + q.y - a.y : y + h;
        set(x0, y0, x1, y1);
      } else {
        const [x, y, w, h] = old;
        const dx = clamp(q.x - a.x, -x, 1000 - x - w);
        const dy = clamp(q.y - a.y, -y, c.frame.high - y - h);
        set(x + dx, y + dy, x + dx + w, y + dy + h);
      }
    },
    end() {
      c.measured();
      c.held = null;
      const now = c.box?.now;
      const m = c.state.mask ?? emptyMask;
      const least = c.units(8);
      if (!now || (!old && (now[2] < least || now[3] < least))) {
        c.box = old ? { index, now: null } : null;
        c.invalidate();
        return;
      }
      const boxes = old ? m.boxes.map((b, i) => (i === index ? now : b)) : [...m.boxes, now];
      c.box = { index: old ? index : boxes.length - 1, now: null };
      c.setMask({ ...m, boxes });
    },
    cancel() {
      c.measured();
      c.held = null;
      c.box = old ? { index, now: null } : null;
      c.invalidate();
    },
    second: secondFinger,
  };
}

/** Double tap: closer around the finger, or back to the whole page. */
export function zoomTap(c: Core, p: { x: number; y: number }): void {
  const f = c.frame;
  const fit = fitView(f);
  if (c.view.s > fit.s * 1.35) {
    c.go(fit, 320);
    return;
  }
  const s = Math.min(maxScale(f), fit.s * 2.5);
  c.go(clampView(f, { s, x: p.x - ((p.x - c.view.x) / c.view.s) * s, y: p.y - ((p.y - c.view.y) / c.view.s) * s }), 320);
}
