/**
 * The ink of a page as connected pieces: frames snap to it, and formulas are complete with it even
 * where nothing was read. Works on a photo with shadows as well as on a clean scan.
 */
import { type RgbaImage, toLuma } from "@freedomscan/imaging";

/** Fractions of the page. */
export type Box = [x0: number, y0: number, x1: number, y1: number];

/** A connected piece of ink, in pixels. */
export interface Mark {
  x: number;
  y: number;
  w: number;
  h: number;
  /** Pixels. */
  n: number;
}

/** Dark on its surroundings: works on a photo with shadows as well as on a clean scan. */
export function inkOf(luma: Uint8Array, width: number, height: number): Uint8Array {
  const sum = new Float64Array((width + 1) * (height + 1));
  for (let y = 0; y < height; y++) {
    let row = 0;
    for (let x = 0; x < width; x++) {
      row += luma[y * width + x]!;
      sum[(y + 1) * (width + 1) + x + 1] = sum[y * (width + 1) + x + 1]! + row;
    }
  }
  const r = Math.max(8, Math.round(width / 45));
  const out = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    const y0 = Math.max(0, y - r), y1 = Math.min(height, y + r + 1);
    for (let x = 0; x < width; x++) {
      const x0 = Math.max(0, x - r), x1 = Math.min(width, x + r + 1);
      const mean = (sum[y1 * (width + 1) + x1]! - sum[y0 * (width + 1) + x1]! - sum[y1 * (width + 1) + x0]! + sum[y0 * (width + 1) + x0]!) / ((y1 - y0) * (x1 - x0));
      const v = luma[y * width + x]!;
      if (v < mean * 0.86 && mean - v > 16) out[y * width + x] = 1;
    }
  }
  return out;
}

/** Connected pieces (8 neighbours), found run by run. */
export function marksOf(ink: Uint8Array, width: number, height: number): Mark[] {
  const parent: number[] = [];
  const box: Mark[] = [];
  const find = (i: number): number => {
    while (parent[i] !== i) i = parent[i] = parent[parent[i]!]!;
    return i;
  };
  let above: { a: number; b: number; id: number }[] = [];
  for (let y = 0; y < height; y++) {
    const runs: { a: number; b: number; id: number }[] = [];
    let k = 0;
    for (let x = 0; x < width; x++) {
      if (!ink[y * width + x]) continue;
      const a = x;
      while (x + 1 < width && ink[y * width + x + 1]) x++;
      let id = -1;
      while (k < above.length && above[k]!.b < a - 1) k++;
      for (let j = k; j < above.length && above[j]!.a <= x + 1; j++) {
        const other = find(above[j]!.id);
        if (id < 0) id = other;
        else if (other !== id) {
          const [keep, drop] = other < id ? [other, id] : [id, other];
          parent[drop] = keep;
          const p = box[keep]!, q = box[drop]!;
          const x1 = Math.max(p.x + p.w, q.x + q.w), y1 = Math.max(p.y + p.h, q.y + q.h);
          p.x = Math.min(p.x, q.x);
          p.y = Math.min(p.y, q.y);
          p.w = x1 - p.x;
          p.h = y1 - p.y;
          p.n += q.n;
          id = keep;
        }
      }
      if (id < 0) {
        id = parent.length;
        parent.push(id);
        box.push({ x: a, y, w: x - a + 1, h: 1, n: x - a + 1 });
      } else {
        const p = box[id]!;
        const x1 = Math.max(p.x + p.w, x + 1);
        p.x = Math.min(p.x, a);
        p.w = x1 - p.x;
        p.h = y + 1 - p.y;
        p.n += x - a + 1;
      }
      runs.push({ a, b: x, id });
    }
    above = runs;
  }
  return box.filter((_b, i) => parent[i] === i);
}

/** Longest side the ink is looked at in, px: a dot of a small "i" is still two pixels then. */
export const INK_SIDE = 1800;
/** More than that is a photo, not writing. */
const MOST = 9000;
const round = (v: number): number => Math.round(v * 1e4) / 1e4;

/** Every piece of ink on a picture (`INK_SIDE` at most). */
export function inkPieces(img: RgbaImage): Box[] {
  const { width: w, height: h } = img;
  const marks = marksOf(inkOf(toLuma(img), w, h), w, h).filter((m) => m.n >= 3);
  return marks.length > MOST ? [] : marks.map((m) => [round(m.x / w), round(m.y / h), round((m.x + m.w) / w), round((m.y + m.h) / h)]);
}

/** Those that are writing when the picture is a page: what is large there are frames of tables, and pictures. */
export const writing = (pieces: readonly Box[]): Box[] => pieces.filter((m) => m[3] - m[1] < 0.2 && m[2] - m[0] < 0.9);

export const inkMarks = (page: RgbaImage): Box[] => writing(inkPieces(page));
