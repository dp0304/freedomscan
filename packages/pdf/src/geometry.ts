/**
 * Page geometry. Every public API takes boxes normalized to the page *as displayed*
 * ([x0, y0, x1, y1], 0..1, origin top-left, App. C) — i.e. after CropBox and /Rotate.
 * Internally we draw in "display space": points, origin bottom-left of the displayed page,
 * y up — and map it to PDF user space with `displayToUser`.
 */
import { PDFArray, PDFDict, PDFName, PDFNumber, type PDFPage } from "@cantoo/pdf-lib";
import type { Box } from "@freedomscan/schema";
import { invalidArg } from "./errors.ts";
import { applyMatrix, clamp01, type Matrix } from "./util/num.ts";

export interface Rect {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export interface PageFrame {
  /** Visible area in user space (CropBox ∩ MediaBox). */
  crop: Rect;
  /** Normalized /Rotate: 0, 90, 180 or 270 (clockwise). */
  rotation: 0 | 90 | 180 | 270;
  /** Displayed size in points. */
  width: number;
  height: number;
  /** Display space (origin bottom-left of displayed page, y up) → user space. */
  displayToUser: Matrix;
}

export function normalizeRotation(deg: number): 0 | 90 | 180 | 270 {
  const r = ((Math.round(deg / 90) * 90) % 360 + 360) % 360;
  return r as 0 | 90 | 180 | 270;
}

function readBox(page: PDFPage, key: "MediaBox" | "CropBox"): Rect | null {
  // Inherited attributes (MediaBox/CropBox can live on the page tree).
  let node: PDFDict | undefined = page.node;
  for (let depth = 0; node && depth < 32; depth++) {
    const v = node.lookup(PDFName.of(key));
    if (v instanceof PDFArray && v.size() >= 4) {
      const n = [0, 1, 2, 3].map((i) => {
        const x = v.lookup(i);
        return x instanceof PDFNumber ? x.asNumber() : 0;
      });
      return {
        x0: Math.min(n[0]!, n[2]!),
        y0: Math.min(n[1]!, n[3]!),
        x1: Math.max(n[0]!, n[2]!),
        y1: Math.max(n[1]!, n[3]!),
      };
    }
    const parent: unknown = node.lookup(PDFName.of("Parent"));
    node = parent instanceof PDFDict ? parent : undefined;
  }
  return null;
}

export function pageFrame(page: PDFPage): PageFrame {
  const media = readBox(page, "MediaBox") ?? { x0: 0, y0: 0, x1: 612, y1: 792 };
  const cropRaw = readBox(page, "CropBox");
  let crop = media;
  if (cropRaw) {
    const c = {
      x0: Math.max(media.x0, cropRaw.x0),
      y0: Math.max(media.y0, cropRaw.y0),
      x1: Math.min(media.x1, cropRaw.x1),
      y1: Math.min(media.y1, cropRaw.y1),
    };
    if (c.x1 > c.x0 && c.y1 > c.y0) crop = c;
  }
  const rotation = normalizeRotation(page.getRotation().angle);
  const w = crop.x1 - crop.x0;
  const h = crop.y1 - crop.y0;
  let m: Matrix;
  switch (rotation) {
    case 0:
      m = [1, 0, 0, 1, crop.x0, crop.y0];
      break;
    case 90:
      m = [0, 1, -1, 0, crop.x1, crop.y0];
      break;
    case 180:
      m = [-1, 0, 0, -1, crop.x1, crop.y1];
      break;
    case 270:
      m = [0, -1, 1, 0, crop.x0, crop.y1];
      break;
  }
  const swap = rotation === 90 || rotation === 270;
  return { crop, rotation, width: swap ? h : w, height: swap ? w : h, displayToUser: m };
}

/** Validate & order a normalized box; clamps to 0..1. Throws on NaN or empty boxes. */
export function normalizeBox(box: Box, what = "box"): Box {
  if (!Array.isArray(box) || box.length !== 4 || box.some((v) => typeof v !== "number" || !Number.isFinite(v))) {
    throw invalidArg(`${what} must be [x0, y0, x1, y1] with numbers 0..1`, { box });
  }
  const x0 = clamp01(Math.min(box[0], box[2]));
  const x1 = clamp01(Math.max(box[0], box[2]));
  const y0 = clamp01(Math.min(box[1], box[3]));
  const y1 = clamp01(Math.max(box[1], box[3]));
  if (x1 - x0 <= 0 || y1 - y0 <= 0) throw invalidArg(`${what} has no area`, { box });
  return [x0, y0, x1, y1];
}

/** Normalized (top-left) box → display-space rect (points, bottom-left origin). */
export function boxToDisplayRect(frame: PageFrame, box: Box): Rect {
  return {
    x0: box[0] * frame.width,
    x1: box[2] * frame.width,
    y0: (1 - box[3]) * frame.height,
    y1: (1 - box[1]) * frame.height,
  };
}

/** Normalized box → axis-aligned rect in user space. */
export function boxToUserRect(frame: PageFrame, box: Box): Rect {
  const d = boxToDisplayRect(frame, box);
  const a = applyMatrix(frame.displayToUser, d.x0, d.y0);
  const b = applyMatrix(frame.displayToUser, d.x1, d.y1);
  return { x0: Math.min(a[0], b[0]), y0: Math.min(a[1], b[1]), x1: Math.max(a[0], b[0]), y1: Math.max(a[1], b[1]) };
}

/** Axis-aligned user-space rect → normalized display box (clamped). */
export function userRectToBox(frame: PageFrame, r: Rect): Box {
  const pts = [
    [r.x0, r.y0],
    [r.x1, r.y0],
    [r.x0, r.y1],
    [r.x1, r.y1],
  ].map(([x, y]) => userToNormalized(frame, x!, y!));
  const xs = pts.map((p) => p[0]);
  const ys = pts.map((p) => p[1]);
  return [clamp01(Math.min(...xs)), clamp01(Math.min(...ys)), clamp01(Math.max(...xs)), clamp01(Math.max(...ys))];
}

/** User-space point → normalized display coordinates (top-left origin), unclamped. */
export function userToNormalized(frame: PageFrame, x: number, y: number): [number, number] {
  const { crop, rotation } = frame;
  const w = crop.x1 - crop.x0;
  const h = crop.y1 - crop.y0;
  // unrotated top-left coordinates
  const ux = x - crop.x0;
  const uy = crop.y1 - y;
  let dx: number, dy: number;
  switch (rotation) {
    case 0:
      dx = ux;
      dy = uy;
      break;
    case 90:
      dx = h - uy;
      dy = ux;
      break;
    case 180:
      dx = w - ux;
      dy = h - uy;
      break;
    case 270:
      dx = uy;
      dy = w - ux;
      break;
  }
  return [dx / frame.width, dy / frame.height];
}

export function rectsIntersect(a: Rect, b: Rect, minOverlap = 0): boolean {
  const ix = Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0);
  const iy = Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0);
  return ix > minOverlap && iy > minOverlap;
}

export function boxesIntersect(a: Box, b: Box): boolean {
  return Math.min(a[2], b[2]) > Math.max(a[0], b[0]) && Math.min(a[3], b[3]) > Math.max(a[1], b[1]);
}
