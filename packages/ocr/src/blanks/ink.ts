/** Where the page is dark, and the patches of paper that print encloses. */
import { type Analysis, paperAt, TILE } from "../layout/pixels.ts";

export interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export interface Ink {
  w: number;
  h: number;
  /** 1 where the page is darker than its paper. */
  on: Uint8Array;
  /** Dark pixels above and left of each point, (w + 1) × (h + 1). */
  sum: Uint32Array;
}

/** The page with some places painted over as paper: letters stand on the same line as the rule beside them and would pull it out of place. */
export function without(a: Analysis, boxes: readonly Box[]): Analysis {
  const gray = a.gray.slice();
  for (const b of boxes) {
    const [x0, x1] = [Math.max(0, Math.round(b.x0)), Math.min(a.width, Math.round(b.x1))];
    for (let y = Math.max(0, Math.round(b.y0)); y < Math.min(a.height, Math.round(b.y1)); y++) gray.fill(paperAt(a, (x0 + x1) / 2, y), y * a.width + x0, y * a.width + x1);
  }
  return { ...a, gray };
}

/** How much of the page has to be specks before it is smoothed: on a clean scan there are hardly any. */
const GRAINY = 0.005;

/**
 * A photo from a dark room comes out grainy: specks all over the paper, and lines that are rows of dots. Taken together
 * with its neighbours a speck fades and a line closes. Other pages stay as they are.
 */
export function calm(a: Analysis): Analysis {
  const { width: w, height: h, gray } = a;
  let specks = 0;
  for (let y = 2; y < h - 2; y += 2) for (let x = 2; x < w - 2; x += 2) {
    const i = y * w + x;
    const level = paperAt(a, x, y) * PRINT;
    if (gray[i]! >= level) continue;
    let near = 0;
    for (const d of [-w - 1, -w, -w + 1, -1, 1, w - 1, w, w + 1]) if (gray[i + d]! < level) near++;
    if (near < 3) specks++;
  }
  const share = (specks * 4) / (w * h);
  if (share < GRAINY) return a;
  const out = gray.slice();
  const row = new Float32Array(w * h);
  for (let pass = share > 2 * GRAINY ? 2 : 1; pass > 0; pass--) {
    for (let y = 0; y < h; y++) for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      row[i] = (out[i - 1]! + out[i]! + out[i + 1]!) / 3;
    }
    for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      out[i] = (row[i - w]! + row[i]! + row[i + w]!) / 3;
    }
  }
  return { ...a, gray: out };
}

/** Darker than this share of the paper is print. A shaded cell (up to a tenth darker) is still paper; a hair line that a photo made grey is not. */
const PRINT = 0.84;

export function inkOf(a: Analysis): Ink {
  const { width: w, height: h, gray } = a;
  const on = new Uint8Array(w * h);
  for (let ty = 0; ty < h; ty += TILE) for (let tx = 0; tx < w; tx += TILE) {
    const level = paperAt(a, tx, ty) * PRINT;
    for (let y = ty; y < Math.min(h, ty + TILE); y++) for (let x = tx, i = y * w + tx; x < Math.min(w, tx + TILE); x++, i++) if (gray[i]! < level) on[i] = 1;
  }
  const sum = new Uint32Array((w + 1) * (h + 1));
  for (let y = 0; y < h; y++) {
    let row = 0;
    for (let x = 0; x < w; x++) {
      row += on[y * w + x]!;
      sum[(y + 1) * (w + 1) + x + 1] = sum[y * (w + 1) + x + 1]! + row;
    }
  }
  return { w, h, on, sum };
}

/** Dark pixels between two corners. */
export function inkIn(i: Ink, x0: number, y0: number, x1: number, y1: number): number {
  const [a, b, c, d] = [Math.max(0, Math.round(x0)), Math.max(0, Math.round(y0)), Math.min(i.w, Math.round(x1)), Math.min(i.h, Math.round(y1))];
  if (c <= a || d <= b) return 0;
  const n = i.w + 1;
  return i.sum[d * n + c]! - i.sum[b * n + c]! - i.sum[d * n + a]! + i.sum[b * n + a]!;
}

/** Stretches without print between x0 and x1 in a band of the page, at least `min` wide. A speck of a few pixels doesn't count. */
export function freeRuns(i: Ink, x0: number, x1: number, y0: number, y1: number, min: number): [number, number][] {
  const out: [number, number][] = [];
  const [from, to] = [Math.max(0, Math.round(x0)), Math.min(i.w, Math.round(x1))];
  let start = from;
  for (let x = from; x <= to; x++) {
    if (x < to && inkIn(i, x, y0, x + 1, y1) < 2) continue;
    if (x - start >= min) out.push([start, x]);
    start = x + 1;
  }
  return out;
}

export interface Patch extends Box {
  /** px */
  area: number;
}

export interface Patches {
  list: Patch[];
  /** The patch a pixel belongs to. */
  at(x: number, y: number): Patch | undefined;
}

/** Connected parts: of the print (`value` 1, also across corners) or of the paper (0). */
export function patchesOf(on: Uint8Array, w: number, h: number, value: 0 | 1): Patches {
  const x0s: number[] = [];
  const x1s: number[] = [];
  const parent: number[] = [];
  const first = new Int32Array(h + 1);
  const root = (i: number): number => {
    while (parent[i] !== i) i = parent[i] = parent[parent[i]!]!;
    return i;
  };
  for (let y = 0; y < h; y++) {
    first[y] = x0s.length;
    let k = y ? first[y - 1]! : 0;
    const end = x0s.length;
    for (let x = 0, o = y * w; x < w; ) {
      if (on[o + x] !== value) {
        x++;
        continue;
      }
      const s = x;
      while (x < w && on[o + x] === value) x++;
      const id = x0s.length;
      x0s.push(s);
      x1s.push(x);
      parent.push(id);
      while (k < end && x1s[k]! + value <= s) k++;
      for (let j = k; j < end && x0s[j]! < x + value; j++) {
        const [p, q] = [root(j), root(id)];
        if (p !== q) parent[Math.max(p, q)] = Math.min(p, q);
      }
    }
  }
  first[h] = x0s.length;
  const own = new Map<number, Patch>();
  for (let y = 0; y < h; y++) for (let i = first[y]!; i < first[y + 1]!; i++) {
    const r = root(i);
    const p = own.get(r);
    if (!p) own.set(r, { x0: x0s[i]!, y0: y, x1: x1s[i]!, y1: y + 1, area: x1s[i]! - x0s[i]! });
    else {
      if (x0s[i]! < p.x0) p.x0 = x0s[i]!;
      if (x1s[i]! > p.x1) p.x1 = x1s[i]!;
      p.y1 = y + 1;
      p.area += x1s[i]! - x0s[i]!;
    }
  }
  return {
    list: [...own.values()],
    at: (x, y) => {
      if (y < 0 || y >= h) return undefined;
      let [a, b] = [first[y]!, first[y + 1]! - 1];
      while (a <= b) {
        const m = (a + b) >> 1;
        if (x1s[m]! <= x) a = m + 1;
        else if (x0s[m]! > x) b = m - 1;
        else return own.get(root(m));
      }
      return undefined;
    },
  };
}

/** The print one pixel fatter: closes the small holes a photo leaves in hair lines. */
export function fatter(i: Ink): Uint8Array {
  const { w, h, on } = i;
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (!on[y * w + x]) continue;
    for (let b = Math.max(0, y - 1); b <= Math.min(h - 1, y + 1); b++) for (let a = Math.max(0, x - 1); a <= Math.min(w - 1, x + 1); a++) out[b * w + a] = 1;
  }
  return out;
}
