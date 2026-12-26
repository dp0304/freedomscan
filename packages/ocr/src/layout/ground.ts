/** Background colours: title rows, coloured boxes, zebra stripes. */
import type { Bounds, Rgb, RgbaImage } from "../types.ts";
import type { Grid } from "./grid.ts";
import type { Analysis, OnWhite } from "./pixels.ts";

const luma = (r: number, g: number, b: number): number => 0.299 * r + 0.587 * g + 0.114 * b;

/** Darker than the paper or of another colour. A scanned page is never quite even, so faint tints are left out. */
const isFill = (c: Rgb, paper: number): boolean => paper - luma(...c) > 11 || Math.max(...c) - Math.min(...c) > 16;

/**
 * The colour most of an area has, when it is not the colour of the paper around it. `paper` is the
 * brightness of blank paper there, for a page whose paper colour is not known (`onWhite`).
 */
export function groundOf(img: RgbaImage, toImage: number, box: Bounds, paper: number, onWhite: OnWhite | null): Rgb | undefined {
  const [x0, y0, x1, y1] = box.map((v) => v * toImage) as Bounds;
  const w = x1 - x0;
  const h = y1 - y0;
  if (w < 6 || h < 6) return undefined;
  const nx = Math.min(40, Math.max(6, Math.round(w / 4)));
  const ny = Math.min(14, Math.max(5, Math.round(h / 4)));
  // Printed borders stay outside.
  const ix = Math.min(0.12 * w, 4 * toImage + 2);
  const iy = Math.min(0.15 * h, 4 * toImage + 2);
  const bins = new Uint16Array(33);
  const list = new Float32Array(nx * ny * 4);
  let n = 0;
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const x = Math.round(x0 + ix + ((w - 2 * ix) * i) / (nx - 1));
    const y = Math.round(y0 + iy + ((h - 2 * iy) * j) / (ny - 1));
    if (x < 0 || y < 0 || x >= img.width || y >= img.height) continue;
    const [r, g, b] = colorAt(img, x, y, onWhite);
    const v = luma(r, g, b);
    bins[(v / 8) | 0]!++;
    list.set([v, r, g, b], 4 * n++);
  }
  if (!n) return undefined;
  // Two neighbouring bins, so that a colour on the border between them is not halved.
  let best = 0;
  for (let k = 0; k < 32; k++) if (bins[k]! + bins[k + 1]! > bins[best]! + bins[best + 1]!) best = k;
  const lo = best * 8;
  let m = 0;
  const c = [0, 0, 0];
  for (let k = 0; k < n; k++) {
    if (list[4 * k]! < lo || list[4 * k]! >= lo + 16) continue;
    m++;
    for (let q = 0; q < 3; q++) c[q]! += list[4 * k + 1 + q]!;
  }
  if (m < 0.4 * n) return undefined;
  const color = c.map((v) => Math.round(v / m)) as Rgb;
  return isFill(color, onWhite ? 255 : paper) ? color : undefined;
}

function colorAt(img: RgbaImage, x: number, y: number, onWhite: OnWhite | null): Rgb {
  const o = (y * img.width + x) * 4;
  const c: Rgb = [img.data[o]!, img.data[o + 1]!, img.data[o + 2]!];
  return onWhite ? onWhite(x, y, c) : c;
}

/**
 * The colour right around a text. Inside its box heavy letters can cover more than the ground does,
 * so only a narrow ring is looked at.
 */
export function groundAround(img: RgbaImage, toImage: number, box: Bounds, paper: number, onWhite: OnWhite | null): Rgb | undefined {
  const [x0, y0, x1, y1] = box.map((v) => v * toImage) as Bounds;
  const d = Math.max(2, 0.16 * Math.min(x1 - x0, y1 - y0));
  const found: Rgb[] = [];
  const at = (x: number, y: number) => {
    const [px, py] = [Math.round(x), Math.round(y)];
    if (px < 0 || py < 0 || px >= img.width || py >= img.height) return;
    found.push(colorAt(img, px, py, onWhite));
  };
  for (let i = 0; i <= 24; i++) {
    const x = x0 + ((x1 - x0) * i) / 24;
    at(x, y0 - d);
    at(x, y1 + d);
    if (i % 4 === 0) {
      const y = y0 + ((y1 - y0) * i) / 24;
      at(x0 - d, y);
      at(x1 + d, y);
    }
  }
  if (found.length < 20) return undefined;
  found.sort((p, q) => luma(...p) - luma(...q));
  const mid = found[found.length >> 1]!;
  const near = found.filter((c) => Math.abs(luma(...c) - luma(...mid)) < 16);
  if (near.length < 0.6 * found.length) return undefined;
  const color = [0, 1, 2].map((c) => Math.round(near.reduce((s, v) => s + v[c]!, 0) / near.length)) as Rgb;
  return isFill(color, onWhite ? 255 : paper) ? color : undefined;
}

/** Shade of a narrow upright strip between y0 and y1: the usual value, so that letters do not count. */
function stripShade(a: Analysis, x: number, y0: number, y1: number): number {
  const v: number[] = [];
  const n = 9;
  for (let i = 0; i < n; i++) v.push(a.gray[Math.round(y0 + ((y1 - y0) * (i + 0.5)) / n) * a.width + x]!);
  return v.sort((p, q) => p - q)[n >> 1]!;
}

/** Coloured rows of a table without lines run to its real edges, farther than its text. */
export function stretchToFill(g: Grid, a: Analysis, paper: (x: number, y: number) => number): void {
  const last = g.xs.length - 1;
  let [left, right] = [g.xs[0]!, g.xs[last]!];
  for (let r = 0; r + 1 < g.ys.length; r++) {
    const y0 = Math.max(0, (0.8 * g.ys[r]! + 0.2 * g.ys[r + 1]!) * a.k);
    const y1 = Math.min(a.height - 1, (0.2 * g.ys[r]! + 0.8 * g.ys[r + 1]!) * a.k);
    if (y1 - y0 < 4) continue;
    for (const side of [-1, 1] as const) {
      let x = Math.round((side < 0 ? g.xs[0]! : g.xs[last]!) * a.k) - 2 * side;
      if (x < 1 || x >= a.width - 1) continue;
      const shade = stripShade(a, x, y0, y1);
      if (paper(x, (y0 + y1) / 2) - shade < 11) continue;
      while (x > 0 && x < a.width - 1 && Math.abs(stripShade(a, x + side, y0, y1) - shade) < 12) x += side;
      if (x <= 1 || x >= a.width - 2) continue; // the picture ends before the colour does
      if (side < 0) left = Math.min(left, x / a.k);
      else right = Math.max(right, (x + 1) / a.k);
    }
  }
  g.xs[0] = left;
  g.xs[last] = right;
}
