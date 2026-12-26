/** Snapping to the page's middle, edges and margins, to other layers and to straight angles. */
import { normAngle, type Rect } from "../paint/geometry.ts";
import { layerBounds } from "../paint/layers.ts";
import type { Layer, PageInfo } from "../types.ts";

/** Text of a printed page usually starts about here (page units). */
export const MARGIN = 60;

export interface SnapLine {
  /** Coordinate across the line. */
  at: number;
  kind: "center" | "edge" | "margin" | "layer";
  /** Extent of the thing it belongs to, along the line. */
  from: number;
  to: number;
}
export interface SnapLines {
  /** Vertical lines (x is fixed). */
  x: SnapLine[];
  y: SnapLine[];
}
export interface Guide extends SnapLine {
  axis: "x" | "y";
}

/** Everything a layer can snap to. */
export function snapLines(layers: readonly Layer[], skip: string, high: number, page: PageInfo): SnapLines {
  const x: SnapLine[] = [{ at: 500, kind: "center", from: 0, to: high }];
  const y: SnapLine[] = [{ at: high / 2, kind: "center", from: 0, to: 1000 }];
  for (const at of [0, 1000]) x.push({ at, kind: "edge", from: 0, to: high });
  for (const at of [0, high]) y.push({ at, kind: "edge", from: 0, to: 1000 });
  for (const at of [MARGIN, 1000 - MARGIN]) x.push({ at, kind: "margin", from: 0, to: high });
  for (const at of [MARGIN, high - MARGIN]) y.push({ at, kind: "margin", from: 0, to: 1000 });
  for (const l of layers) {
    if (l.id === skip || l.hidden || l.kind === "watermark" || l.kind === "ink") continue;
    const b = tight(l, high, page);
    if (!b) continue;
    for (const at of [b.x, b.x + b.w / 2, b.x + b.w]) x.push({ at, kind: "layer", from: b.y, to: b.y + b.h });
    for (const at of [b.y, b.y + b.h / 2, b.y + b.h]) y.push({ at, kind: "layer", from: b.x, to: b.x + b.w });
  }
  return { x, y };
}

/** Bounds without the extra room for italics and line ends. */
export function tight(l: Layer, high: number, page: PageInfo): Rect | null {
  if ("cx" in l) {
    const r = (Math.abs(l.rotation % 180) * Math.PI) / 180;
    const w = Math.abs(l.w * Math.cos(r)) + Math.abs(l.h * Math.sin(r));
    const h = Math.abs(l.w * Math.sin(r)) + Math.abs(l.h * Math.cos(r));
    return { x: l.cx - w / 2, y: l.cy - h / 2, w, h };
  }
  return layerBounds(l, { high, page });
}

const RANK: Record<SnapLine["kind"], number> = { center: 0, layer: 1, margin: 2, edge: 3 };

/** Best shift along one axis for edges and middle of a box. */
function best(lines: readonly SnapLine[], points: readonly number[], tol: number): number | null {
  let shift: number | null = null;
  let cost = Infinity;
  for (const l of lines) {
    for (const p of points) {
      const d = l.at - p;
      if (Math.abs(d) > tol) continue;
      // Nearly as close: prefer the page's middle, then other layers.
      const c = Math.abs(d) + RANK[l.kind] * tol * 0.12;
      if (c < cost) {
        cost = c;
        shift = d;
      }
    }
  }
  return shift;
}

function matching(axis: "x" | "y", lines: readonly SnapLine[], points: readonly number[], from: number, to: number): Guide[] {
  const out: Guide[] = [];
  for (const l of lines) {
    if (!points.some((p) => Math.abs(l.at - p) < 0.01)) continue;
    const same = out.find((g) => Math.abs(g.at - l.at) < 0.01);
    if (same) {
      same.from = Math.min(same.from, l.from);
      same.to = Math.max(same.to, l.to);
    } else out.push({ ...l, axis, from: Math.min(l.from, from), to: Math.max(l.to, to) });
  }
  return out;
}

export interface Snapped {
  dx: number;
  dy: number;
  guides: Guide[];
}

/** Shift that snaps a moving box, and the lines to show. Tolerances in page units, per direction. */
export function snapBox(b: Rect, lines: SnapLines, tolX: number, tolY = tolX): Snapped {
  const px = [b.x, b.x + b.w / 2, b.x + b.w];
  const py = [b.y, b.y + b.h / 2, b.y + b.h];
  const sx = best(lines.x, px, tolX);
  const sy = best(lines.y, py, tolY);
  const dx = sx ?? 0;
  const dy = sy ?? 0;
  const guides: Guide[] = [];
  if (sx !== null) guides.push(...matching("x", lines.x, px.map((p) => p + dx), b.y + dy, b.y + dy + b.h));
  if (sy !== null) guides.push(...matching("y", lines.y, py.map((p) => p + dy), b.x + dx, b.x + dx + b.w));
  return { dx, dy, guides };
}

/** Snap a single moving edge (resizing). */
export function snapEdge(axis: "x" | "y", at: number, lines: SnapLines, tol: number, from: number, to: number): { shift: number; guides: Guide[] } {
  const s = best(lines[axis], [at], tol);
  return s === null ? { shift: 0, guides: [] } : { shift: s, guides: matching(axis, lines[axis], [at + s], from, to) };
}

/** Straight angles pull within `tol` degrees. */
export function snapAngle(angle: number, tol: number, step = 45): { angle: number; snapped: boolean } {
  const near = Math.round(angle / step) * step;
  return Math.abs(angle - near) <= tol ? { angle: normAngle(near), snapped: true } : { angle: normAngle(angle), snapped: false };
}
