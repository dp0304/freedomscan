/** Shapes: boxes, arrows, form marks, highlight and underline, redaction. Drawn around their centre in page units. */
import type { Ctx, InkStroke, ShapeLayer } from "../types.ts";
import { MARKER_ALPHA, strokePath } from "./ink.ts";

/** Colour of shapes that got neither a stroke nor a fill. */
const INK = "#101828";
export const shapeColor = (l: ShapeLayer): string => l.stroke ?? l.fill ?? INK;

/** Lines run along the box's horizontal axis; the box height only gives them a grip. */
export const isLinear = (l: { shape: string }): boolean => l.shape === "line" || l.shape === "arrow";
/** Marks keep their proportions: a stretched tick looks broken. */
export const isMark = (l: { shape: string }): boolean => l.shape === "check" || l.shape === "cross" || l.shape === "dot";

const pen = (points: number[], width: number): InkStroke => ({ tool: "pen", color: INK, width, points });

/** Ticks and crosses are written, not constructed: pen strokes with pressure, in a 0..1 box. */
const TICK = [0.07, 0.56, 0.42, 0.2, 0.66, 0.55, 0.36, 0.86, 0.82, 0.36, 0.86, 0.82, 0.48, 0.6, 0.62, 0.68, 0.32, 0.45, 0.94, 0.1, 0.2];
const CROSS = [
  [0.12, 0.13, 0.5, 0.45, 0.47, 0.62, 0.88, 0.87, 0.34],
  [0.88, 0.12, 0.5, 0.52, 0.5, 0.62, 0.13, 0.88, 0.34],
];
/** Hand-drawn straight line: a little thinner where the pen lands and leaves. */
const RULE = [0, 0.1, 0.34, 0.12, -0.06, 0.5, 0.5, 0.05, 0.52, 0.86, -0.04, 0.5, 1, 0.06, 0.3];

const marks = new WeakMap<ShapeLayer, Path2D>();
function markPath(l: ShapeLayer): Path2D {
  let p = marks.get(l);
  if (p) return p;
  p = new Path2D();
  const at = (pts: readonly number[], map: (x: number, y: number) => [number, number]) => {
    const out: number[] = [];
    for (let i = 0; i < pts.length; i += 3) out.push(...map(pts[i] as number, pts[i + 1] as number), pts[i + 2] as number);
    (p as Path2D).addPath(strokePath(pen(out, l.strokeWidth)));
  };
  const box = (x: number, y: number): [number, number] => [(x - 0.5) * l.w, (y - 0.5) * l.h];
  if (l.shape === "check") at(TICK, box);
  else if (l.shape === "cross") for (const s of CROSS) at(s, box);
  else {
    const y0 = l.shape === "underline" ? l.h / 2 - l.strokeWidth / 2 : 0;
    at(RULE, (x, y) => [(x - 0.5) * l.w, y0 + y * l.strokeWidth]);
  }
  marks.set(l, p);
  return p;
}

/** Long tapered arrow with a swept-back head, one outline. */
export function arrowPath(length: number, stroke: number): Path2D {
  const p = new Path2D();
  // A stubby arrow gets a thinner shaft, so it still reads as an arrow.
  const width = Math.min(stroke, length * 0.13);
  const half = length / 2;
  const head = Math.min(width * 4.6, length * 0.6);
  const wing = head * 0.44;
  const back = half - head;
  const neck = half - head * 0.78;
  const t0 = width * 0.28;
  const t1 = width * 0.5;
  const r = Math.min(width * 0.3, head * 0.12);
  p.moveTo(-half + t0, -t0);
  p.lineTo(neck, -t1);
  p.arcTo(back, -wing, half, 0, r);
  p.arcTo(half, 0, back, wing, r * 0.8);
  p.arcTo(back, wing, neck, t1, r);
  p.lineTo(neck, t1);
  p.lineTo(-half + t0, t0);
  p.arc(-half + t0, 0, t0, Math.PI / 2, Math.PI * 1.5);
  p.closePath();
  return p;
}

/** One sweep of a felt tip: slanted ends with soft corners. */
function highlightPath(w: number, h: number): Path2D {
  const p = new Path2D();
  const s = Math.min(h * 0.1, w * 0.1);
  const r = Math.min(h * 0.12, w * 0.2);
  const x = w / 2;
  const y = h / 2;
  const bow = h * 0.018;
  p.moveTo(0, -y - bow);
  p.arcTo(x + s, -y, x - s, y, r);
  p.arcTo(x - s, y, -x - s, y, r);
  p.lineTo(0, y + bow);
  p.arcTo(-x - s, y, -x + s, -y, r);
  p.arcTo(-x + s, -y, 0, -y - bow, r);
  p.closePath();
  return p;
}

function roundRect(ctx: Ctx, x: number, y: number, w: number, h: number, r: number): void {
  const k = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + k, y);
  ctx.arcTo(x + w, y, x + w, y + h, k);
  ctx.arcTo(x + w, y + h, x, y + h, k);
  ctx.arcTo(x, y + h, x, y, k);
  ctx.arcTo(x, y, x + w, y, k);
  ctx.closePath();
}

/** Does the shape paint pixels twice, so that opacity needs a group? */
export const shapeOverlaps = (l: ShapeLayer): boolean => (l.shape === "rect" || l.shape === "oval") && l.stroke !== null && l.strokeWidth > 0 && l.fill !== null;

export const shapeMultiplies = (l: ShapeLayer): boolean => l.shape === "highlight";

/** Paint around the origin; the caller has moved and turned the context. `px` = size of a device pixel in page units. */
export function paintShape(ctx: Ctx, l: ShapeLayer, px: number): void {
  const sw = l.strokeWidth;
  switch (l.shape) {
    case "rect":
    case "oval": {
      const line = l.stroke !== null && sw > 0 ? Math.min(sw, l.w, l.h) : 0;
      const w = Math.max(0, l.w - line);
      const h = Math.max(0, l.h - line);
      if (l.shape === "rect") roundRect(ctx, -w / 2, -h / 2, w, h, line * 0.9);
      else {
        ctx.beginPath();
        ctx.ellipse(0, 0, w / 2, h / 2, 0, 0, Math.PI * 2);
      }
      if (l.fill !== null) {
        ctx.fillStyle = l.fill;
        ctx.fill();
      }
      if (line > 0) {
        ctx.strokeStyle = l.stroke as string;
        ctx.lineWidth = line;
        ctx.lineJoin = "round";
        ctx.stroke();
      }
      return;
    }
    case "line":
      ctx.strokeStyle = shapeColor(l);
      ctx.lineWidth = sw;
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(-Math.max(0, l.w - sw) / 2, 0);
      ctx.lineTo(Math.max(0, l.w - sw) / 2, 0);
      ctx.stroke();
      return;
    case "arrow":
      ctx.fillStyle = shapeColor(l);
      ctx.fill(arrowPath(l.w, sw));
      return;
    case "check":
    case "cross":
    case "underline":
    case "strikeout":
      ctx.fillStyle = shapeColor(l);
      ctx.fill(markPath(l), "nonzero");
      return;
    case "dot":
      ctx.fillStyle = l.fill ?? shapeColor(l);
      ctx.beginPath();
      ctx.ellipse(0, 0, l.w / 2, l.h / 2, 0, 0, Math.PI * 2);
      ctx.fill();
      return;
    case "highlight":
      ctx.globalAlpha *= MARKER_ALPHA;
      ctx.fillStyle = l.fill ?? shapeColor(l);
      ctx.fill(highlightPath(l.w, l.h));
      return;
    case "redact":
      // A pixel wider than the box: no grey seam where something could shine through.
      ctx.fillStyle = l.fill ?? "#000000";
      ctx.fillRect(-l.w / 2 - px / 2, -l.h / 2 - px / 2, l.w + px, l.h + px);
      return;
    case "mosaic":
      // Needs the page below: see `mosaic.ts`.
      return;
  }
}
