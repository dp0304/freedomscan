/** What gestures do to layers: pure functions, page units in and out. */
import { newId, shapeSize } from "../create.ts";
import { fromBox, normAngle, pageUnitsHigh, rad, toBox, type Pt, type Rect } from "../paint/geometry.ts";
import { boxOf, layerBounds } from "../paint/layers.ts";
import { isLinear, isMark } from "../paint/shapes.ts";
import type { InkLayer, Layer, LayerBox, ShapeLayer, ShapeName, StageTool, TextLayer } from "../types.ts";

const round = (v: number, k = 1000): number => Math.round(v * k) / k;

/** Shorter numbers for storage: a thousandth of a page unit is far below a pixel. */
export function tidy<L extends Layer>(l: L): L {
  if (l.kind === "ink") return l;
  if (!("cx" in l)) return l;
  const out = { ...l, cx: round(l.cx), cy: round(l.cy), w: round(l.w), h: round(l.h), rotation: round(normAngle(l.rotation), 100) };
  if (out.kind === "text") out.size = round(out.size);
  return out;
}

// ---------------------------------------------------------------------------------------------
// Move, scale, rotate
// ---------------------------------------------------------------------------------------------

/** Scale and turn around (ax, ay), then shift. */
export interface Change {
  ax: number;
  ay: number;
  k: number;
  /** Degrees. */
  turn: number;
  dx: number;
  dy: number;
}

export const move = (dx: number, dy: number): Change => ({ ax: 0, ay: 0, k: 1, turn: 0, dx, dy });

/** Matrix of a change, for drawing a cached picture of a layer while it moves: [a, b, c, d, e, f]. */
export function matrixOf(c: Change): [number, number, number, number, number, number] {
  const cos = Math.cos(rad(c.turn)) * c.k;
  const sin = Math.sin(rad(c.turn)) * c.k;
  return [cos, sin, -sin, cos, c.ax - cos * c.ax + sin * c.ay + c.dx, c.ay - sin * c.ax - cos * c.ay + c.dy];
}

export function apply<L extends Layer>(l: L, c: Change): L {
  const [a, b, cc, d, e, f] = matrixOf(c);
  const at = (x: number, y: number): Pt => ({ x: a * x + cc * y + e, y: b * x + d * y + f });
  if (l.kind === "ink") {
    const strokes = (l as InkLayer).strokes.map((s) => {
      const points = s.points.slice();
      for (let i = 0; i + 1 < points.length; i += 3) {
        const p = at(points[i] as number, points[i + 1] as number);
        points[i] = round(p.x);
        points[i + 1] = round(p.y);
      }
      return { ...s, points, width: round(s.width * c.k) };
    });
    return { ...l, strokes };
  }
  if (!("cx" in l)) return l;
  const p = at(l.cx, l.cy);
  const out = { ...l, cx: p.x, cy: p.y, w: l.w * c.k, h: l.h * c.k, rotation: l.rotation + c.turn };
  if (out.kind === "text") out.size *= c.k;
  // Marks are drawn with a pen as wide as they are big; frames and lines keep their line width.
  else if (out.kind === "shape" && isMark(out)) out.strokeWidth *= c.k;
  return out;
}

/** Smallest and largest factor a layer may be scaled by. */
export function scaleRange(l: Layer): [number, number] {
  const b = boxOf(l);
  if (!b) return [1, 1];
  const long = Math.max(b.w, b.h, 1);
  const short = Math.max(Math.min(b.w, b.h), 0.01);
  if (l.kind === "text") return [7 / l.size, Math.max(1, 480 / l.size)];
  return [Math.min(1, Math.max(18 / long, 3 / short)), Math.max(1, 3000 / long)];
}

/** Resize a free box so that the corner or side under the finger follows it; the opposite one stays. */
export function resizeBox(b: LayerBox, side: { x: -1 | 0 | 1; y: -1 | 0 | 1 }, to: Pt, min = 8): LayerBox {
  const p = toBox(b, to.x, to.y);
  // Fixed point, in the box's own axes.
  const fx = (-side.x * b.w) / 2;
  const fy = (-side.y * b.h) / 2;
  const w = side.x === 0 ? b.w : Math.max(min, (p.x - fx) * side.x);
  const h = side.y === 0 ? b.h : Math.max(min, (p.y - fy) * side.y);
  const c = fromBox(b, side.x === 0 ? 0 : fx + (side.x * w) / 2, side.y === 0 ? 0 : fy + (side.y * h) / 2);
  return { cx: c.x, cy: c.y, w, h, rotation: b.rotation };
}

/** Width handle of a text: wrap width, or the distance of the characters in a form line. */
export function resizeText(l: TextLayer, side: -1 | 1, to: Pt): TextLayer {
  const along = l.vertical ? { x: 0 as const, y: side } : { x: side, y: 0 as const };
  if (l.role === "cell") {
    const n = Math.max(1, Array.from(l.text).length);
    const b = resizeBox(l, along, to, l.size * 0.4 * n);
    const len = l.vertical ? b.h : b.w;
    return { ...l, ...b, letterSpacing: len / n / l.size - 1 };
  }
  // One character must fit.
  return { ...l, ...resizeBox(l, along, to, l.size * 1.2), wrap: true };
}

/** A line or arrow between two points. */
export function lineBox(a: Pt, b: Pt, h: number): LayerBox {
  return { cx: (a.x + b.x) / 2, cy: (a.y + b.y) / 2, w: Math.max(1, Math.hypot(b.x - a.x, b.y - a.y)), h, rotation: (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI };
}

/** Shift that keeps enough of a layer on the page to grab it again. */
export function keepOnPage(b: Rect, high: number): { dx: number; dy: number } {
  const axis = (at: number, len: number, size: number): number => {
    const keep = Math.min(44, len / 2);
    if (at + len < keep) return keep - at - len;
    if (at > size - keep) return size - keep - at;
    return 0;
  };
  return { dx: axis(b.x, b.w, 1000), dy: axis(b.y, b.h, high) };
}

/** A copy next to the original, on the side where there is room. */
export function duplicate(l: Layer, high: number): Layer {
  const b = layerBounds(l, { high });
  const step = 28;
  const dx = b && b.x + b.w + step > 1000 ? -step : step;
  const dy = b && b.y + b.h + step > high ? -step : step;
  return tidy({ ...apply(l, move(dx, dy)), id: newId(l.kind) });
}

// ---------------------------------------------------------------------------------------------
// New shapes
// ---------------------------------------------------------------------------------------------

type ShapeTool = Extract<StageTool, { tool: "shape" }>;

/** Drawn along a line of text: a flat drag keeps a line's height. */
const TEXT_MARKS = new Set<ShapeName>(["highlight", "underline", "strikeout"]);

export function shapeAt(t: ShapeTool, b: LayerBox, id: string): ShapeLayer {
  return { id, kind: "shape", shape: t.shape, stroke: t.stroke, strokeWidth: t.strokeWidth, fill: t.fill, ...b };
}

/** Tap: the shape in a handy size around the finger. */
export function tappedShape(t: ShapeTool, at: Pt, id: string): ShapeLayer {
  const [w, h] = shapeSize(t.shape);
  return shapeAt(t, { cx: at.x, cy: at.y, w, h, rotation: 0 }, id);
}

/** Drag from `a` to `b`. */
export function draggedShape(t: ShapeTool, a: Pt, b: Pt, id: string, flat: number): ShapeLayer {
  if (isLinear(t)) return shapeAt(t, lineBox(a, b, shapeSize(t.shape)[1]), id);
  let w = Math.abs(b.x - a.x);
  let h = Math.abs(b.y - a.y);
  let cx = (a.x + b.x) / 2;
  let cy = (a.y + b.y) / 2;
  if (isMark(t)) {
    w = h = Math.max(w, h, 8);
    cx = a.x + (Math.sign(b.x - a.x) || 1) * (w / 2);
    cy = a.y + (Math.sign(b.y - a.y) || 1) * (h / 2);
  } else if (TEXT_MARKS.has(t.shape) && h < flat) {
    h = shapeSize(t.shape)[1];
    cy = a.y;
  }
  return shapeAt(t, { cx, cy, w: Math.max(4, w), h: Math.max(4, h), rotation: 0 }, id);
}

export { pageUnitsHigh };
