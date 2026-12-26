/**
 * Where the frame and the handles of the selected layer are, in CSS px. Pure geometry.
 *
 * Every handle has a touch area of 44 px. Around a small layer the handles move outwards until those
 * areas no longer overlap; the frame itself stays close to the layer.
 */
import { boundsOf, fromBox, rad, type Pt, type Rect } from "../paint/geometry.ts";
import { boxOf, layerBounds } from "../paint/layers.ts";
import { isLinear, isMark } from "../paint/shapes.ts";
import type { Layer, LayerBox, PageInfo } from "../types.ts";
import type { Frame, View } from "./camera.ts";

export type HandleId = "delete" | "copy" | "scale" | "scale2" | "rotate" | "left" | "right" | "top" | "bottom" | "start" | "end";

export interface Handle {
  id: HandleId;
  x: number;
  y: number;
}

export interface Selection {
  /** Middle, half size and angle of the frame. */
  x: number;
  y: number;
  hw: number;
  hh: number;
  rotation: number;
  /** A line or an arrow: no frame, a handle at each end. */
  line: [Pt, Pt] | null;
  handles: Handle[];
}

/** Side of a touch area. */
export const TOUCH = 44;
/** Space between a layer and its frame. */
export const PAD = 8;
/** Half a side of the smallest square that has room for four corner handles, with a gap. */
const CORNER = 31;
const ROTATE = 36;
const LINE_OUT = 15;

const FREE = new Set(["rect", "oval", "redact", "mosaic", "highlight", "underline", "strikeout"]);
const TEXT_MARK = new Set(["highlight", "underline", "strikeout"]);

/** Boxes whose width and height change separately. */
export const isFree = (l: Layer): boolean => l.kind === "shape" && FREE.has(l.shape);

/** Which sides can be pulled: `h` left and right, `v` top and bottom; "must" even when that needs more room. */
function sidesOf(l: Layer): { h: "must" | "room" | null; v: "must" | "room" | null } {
  if (l.kind === "text" && (l.wrap || l.role === "cell")) return l.vertical ? { h: null, v: "must" } : { h: "must", v: null };
  if (l.kind === "shape" && TEXT_MARK.has(l.shape)) return { h: "must", v: null };
  if (isFree(l)) return { h: "room", v: "room" };
  return { h: null, v: null };
}

export const toView = (v: View, x: number, y: number): Pt => ({ x: v.x + x * v.s, y: v.y + y * v.s });
export const toPage = (v: View, x: number, y: number): Pt => ({ x: (x - v.x) / v.s, y: (y - v.y) / v.s });

/** Part of the canvas that no bar covers. */
export const freeArea = (f: Frame): Rect => ({ x: f.insets.left, y: f.insets.top, w: Math.max(0, f.w - f.insets.left - f.insets.right), h: Math.max(0, f.h - f.insets.top - f.insets.bottom) });

const inside = (r: Rect, p: Pt, margin: number): boolean => p.x >= r.x + margin && p.x <= r.x + r.w - margin && p.y >= r.y + margin && p.y <= r.y + r.h - margin;

export function selectionOf(l: Layer, v: View, f: Frame, page?: PageInfo): Selection | null {
  if (l.kind === "watermark") return null;
  if (l.kind === "margin") {
    const b = layerBounds(l, { high: f.high, ...(page ? { page } : {}) });
    if (!b) return null;
    const c = toView(v, b.x + b.w / 2, b.y + b.h / 2);
    const hw = (b.w * v.s) / 2 + 4;
    const hh = (b.h * v.s) / 2 + 4;
    return { x: c.x, y: c.y, hw, hh, rotation: 0, line: null, handles: [{ id: "delete", x: c.x - hw, y: c.y - hh }] };
  }
  const b = boxOf(l);
  if (!b) return null;
  if (l.kind === "shape" && isLinear(l)) return lineSelection(b, v, f);
  return boxSelection(b, sidesOf(l), v, f, !(l.kind === "shape" && l.shape === "dot"));
}

function boxSelection(b: LayerBox, sides: ReturnType<typeof sidesOf>, v: View, f: Frame, turns: boolean): Selection {
  const c = toView(v, b.cx, b.cy);
  const hw = (b.w * v.s) / 2 + PAD;
  const hh = (b.h * v.s) / 2 + PAD;
  // Pills need a full touch area between two corners.
  const gx = Math.max(hw, sides.v === "must" ? TOUCH : CORNER);
  const gy = Math.max(hh, sides.h === "must" ? TOUCH : CORNER);
  const at = (id: HandleId, x: number, y: number): Handle => {
    const p = fromBox({ cx: c.x, cy: c.y, w: 0, h: 0, rotation: b.rotation }, x, y);
    return { id, x: p.x, y: p.y };
  };
  const handles = [at("delete", -gx, -gy), at("copy", gx, -gy), at("scale", gx, gy)];
  // The fourth corner has the same use as the third: away from the frame it would only be in the way.
  if (gx - hw < 12 && gy - hh < 12) handles.push(at("scale2", -gx, gy));
  // Sides that are not needed only show where their knobs sit on the frame.
  if (sides.h === "must" || (sides.h === "room" && gy >= TOUCH && gx - hw < 4)) handles.push(at("left", -gx, 0), at("right", gx, 0));
  // As close to the frame as the corners allow.
  const stem = Math.hypot(gx, gy - hh - ROTATE) >= TOUCH ? hh + ROTATE : gy + ROTATE;
  let turn = stem;
  if (sides.v === "must" || (sides.v === "room" && gx >= TOUCH && gy - hh < 4)) {
    handles.push(at("top", 0, -gy), at("bottom", 0, gy));
    turn = gy + TOUCH + 2;
  }
  if (turns) {
    const free = freeArea(f);
    const low = at("rotate", 0, turn);
    const high = at("rotate", 0, -turn);
    handles.push(!inside(free, low, 14) && inside(free, high, 14) ? high : low);
  }
  return { x: c.x, y: c.y, hw, hh, rotation: b.rotation, line: null, handles };
}

function lineSelection(b: LayerBox, v: View, f: Frame): Selection {
  const c = toView(v, b.cx, b.cy);
  const half = (b.w * v.s) / 2;
  const ux = Math.cos(rad(b.rotation));
  const uy = Math.sin(rad(b.rotation));
  // The two buttons sit beside the middle; the ends keep clear of them.
  const reach = Math.max(half + LINE_OUT, 48);
  const free = freeArea(f);
  const buttons = (side: 1 | -1): Handle[] => {
    const nx = -uy * side * 40;
    const ny = ux * side * 40;
    return [
      { id: "delete", x: c.x + nx - ux * 24, y: c.y + ny - uy * 24 },
      { id: "copy", x: c.x + nx + ux * 24, y: c.y + ny + uy * 24 },
    ];
  };
  // Above the line where there is room (a line has no upper side by itself: its direction may point left).
  const up: 1 | -1 = ux >= 0 ? -1 : 1;
  const first = buttons(up);
  const other = buttons(up === 1 ? -1 : 1);
  const pair = first.every((h) => inside(free, h, 14)) || !other.every((h) => inside(free, h, 14)) ? first : other;
  return {
    x: c.x,
    y: c.y,
    hw: half,
    hh: (b.h * v.s) / 2,
    rotation: b.rotation,
    line: [
      { x: c.x - ux * half, y: c.y - uy * half },
      { x: c.x + ux * half, y: c.y + uy * half },
    ],
    handles: [{ id: "start", x: c.x - ux * reach, y: c.y - uy * reach }, { id: "end", x: c.x + ux * reach, y: c.y + uy * reach }, ...pair],
  };
}

/** The handle under a finger: the nearest one whose touch area contains the point. */
export function handleAt(s: Selection, x: number, y: number, reach = TOUCH / 2 + 2): Handle | null {
  let best: Handle | null = null;
  let d = reach;
  for (const h of s.handles) {
    const e = Math.hypot(h.x - x, h.y - y);
    if (e <= d) {
      d = e;
      best = h;
    }
  }
  return best;
}

/** Is a point on the selected layer, or close enough to grab it? */
export function onSelection(s: Selection, x: number, y: number, slack = 6): boolean {
  const dx = x - s.x;
  const dy = y - s.y;
  const c = Math.cos(rad(s.rotation));
  const n = Math.sin(rad(s.rotation));
  const px = Math.abs(dx * c + dy * n);
  const py = Math.abs(-dx * n + dy * c);
  // A thin or tiny layer can still be grabbed with a thumb.
  return px <= Math.max(s.hw + slack, TOUCH / 2) && py <= Math.max(s.hh + slack, TOUCH / 2);
}

/** Upright rectangle around frame and handles. */
export function selectionBounds(s: Selection): Rect {
  const b: LayerBox = { cx: s.x, cy: s.y, w: s.hw * 2, h: s.hh * 2, rotation: s.rotation };
  return boundsOf([fromBox(b, -s.hw, -s.hh), fromBox(b, s.hw, -s.hh), fromBox(b, s.hw, s.hh), fromBox(b, -s.hw, s.hh)]);
}

export const keepsProportions = (l: Layer): boolean => !isFree(l) || (l.kind === "shape" && isMark(l));
