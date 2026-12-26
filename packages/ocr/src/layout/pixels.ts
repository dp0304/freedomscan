/**
 * A small upright copy of the page for looking at things the recognizer does not report: printed
 * lines, pictures, colours, how heavy the type is. Everything runs on typed arrays in a few passes.
 */
import { paperColor } from "@freedomscan/imaging";
import type { Rgb, RgbaImage } from "../types.ts";
import { type Bend, bendOf } from "./bend.ts";
import { bentFrame, type Frame, frameOf } from "./frame.ts";

/**
 * The colour found at a point of the picture (its px) as it would be on white paper: a pink form and a
 * letter under a warm lamp have no coloured cells.
 */
export type OnWhite = (x: number, y: number, color: Rgb) => Rgb;

export interface Analysis {
  width: number;
  height: number;
  /** Analysis px per frame px. */
  k: number;
  gray: Uint8Array;
  /** RGBA at half the size of `gray`, as on white paper. */
  rgba: Uint8ClampedArray;
  colorWidth: number;
  colorHeight: number;
  /** Local paper brightness per tile of `TILE` px. */
  paper: Uint8Array;
  tilesX: number;
  tilesY: number;
  /** null: hardly any paper shows, colours stay as they are. */
  onWhite: OnWhite | null;
}

export const TILE = 24;
const LONG_SIDE = 1600;

/** The frame with its exact skew and without the curl of the paper, and the page picture in it. */
export function analyse(img: RgbaImage, page: { width: number; height: number }, vertical: boolean, skew: number): { frame: Frame; analysis: Analysis } {
  const toImage = img.width / page.width;
  const scale = Math.min(1, LONG_SIDE / Math.max(img.width, img.height));
  const k = toImage * scale;
  const small = shrink(img, scale);
  const color: RgbaImage = { width: small.colorWidth, height: small.colorHeight, data: small.rgba };
  const paper = paperColor(color, LONG_SIDE / 4);
  let flat = frameOf(page.width, page.height, vertical, exactSkew(small.gray, small.width, small.height, vertical, skew));
  const w = Math.max(1, Math.round(flat.width * k));
  const h = Math.max(1, Math.round(flat.height * k));
  const lay = () => {
    const gray = straighten(small.gray, small.width, small.height, w, h, k, flat);
    const tiles = paperTiles(gray, w, h);
    return { gray, tiles, bend: bendOf(gray, w, h, (x, y) => paperAt(tiles, x, y)) };
  };
  let { gray, tiles, bend } = lay();
  // The rows on one slope of a curl may have given the angle. Bent back they are straight, but the columns of a table lean.
  const lean = bend ? leanOf(gray, w, h) : 0;
  if (lean) {
    flat = frameOf(page.width, page.height, vertical, flat.angle + lean);
    ({ gray, tiles, bend } = lay());
  }
  const frame = bend ? bentFrame(flat, (x, y) => bend!.at(x * k, y * k) / k) : flat;
  if (bend) {
    gray = straighten(small.gray, small.width, small.height, w, h, k, flat, bend);
    tiles = paperTiles(gray, w, h);
  }
  const cw = Math.ceil(w / 2);
  const ch = Math.ceil(h / 2);
  const packed = (d: Uint8ClampedArray) => new Uint32Array(d.buffer, d.byteOffset, d.length >> 2);
  const rgba = new Uint8ClampedArray(straighten(packed(paper ? paper.onWhite().data : color.data), color.width, color.height, cw, ch, k / 2, flat, bend, 2).buffer);
  const onWhite: OnWhite | null = paper && ((x, y, c) => {
    const at = paper.at(x / img.width, y / img.height);
    return c.map((v, i) => Math.min(255, Math.round((255 * v) / Math.max(1, at[i]!)))) as Rgb;
  });
  return { frame, analysis: { width: w, height: h, k, gray, rgba, colorWidth: cw, colorHeight: ch, ...tiles, onWhite } };
}

/** Rows as thick as this (px each way) still count as one row while the angle is searched: paper is never quite flat. */
const BEND = 4;

/**
 * The angle at which the ink falls into rows. The boxes of short lines are only exact to a pixel, which
 * is half a degree; the whole page together is good to a few hundredths. On flat paper the sharpest rows
 * tell. On paper that curls a little, though, those are the rows of one slope of the curl, a degree or
 * more off: there the angle counts that parts thick rows best. The paper is flat when the sharpest rows
 * are much sharper than those at the other angle and thick rows are parted (almost) as well by them.
 */
function exactSkew(gray: Uint8Array, w: number, h: number, vertical: boolean, start: number): number {
  const rows = rowsOf(gray, w, h, vertical);
  if (!rows) return start;
  const { energy, search } = rows;
  const thick = search(search(start, 1.6, 0.16, BEND, 1.01), 0.16, 0.03, BEND, 1);
  const curled = search(thick, 0.12, 0.03, 0, 1.15);
  const sharp = search(search(start, 1.6, 0.16, 0, 1.01), 0.16, 0.03, 0, 1);
  if (Math.abs(sharp - curled) < 0.02 * DEGREE) return sharp;
  const lost = Math.max(0, 1 - energy(sharp, BEND) / energy(thick, BEND));
  return (energy(sharp, 0) / energy(curled, 0)) * (1 - 4 * lost) > 1.05 ? sharp : curled;
}

/** The angle by which printed vertical lines and straight edges lean, where there are enough of them to tell; else 0. */
function leanOf(gray: Uint8Array, w: number, h: number): number {
  const columns = rowsOf(gray, w, h, true);
  if (!columns) return 0;
  const lean = columns.search(columns.search(0, 1.6, 0.16, 0, 1.01), 0.16, 0.03, 0, 1);
  return Math.abs(lean) > 0.15 * DEGREE && columns.energy(lean, 0) > 1.3 * columns.energy(0, 0) ? lean : 0;
}

const DEGREE = Math.PI / 180;

interface Rows {
  /** How much the ink of neighbouring rows differs at an angle, for rows of 2 × `bend` + 1 px. */
  energy(angle: number, bend: number): number;
  /** The best angle around `center`; `gain`: how much better than there it has to be. */
  search(center: number, range: number, inc: number, bend: number, gain: number): number;
}

/** The ink of a picture as rows (or as columns, `vertical`); null when there is too little or too much of it to tell. */
function rowsOf(gray: Uint8Array, w: number, h: number, vertical: boolean): Rows | null {
  const { paper, tilesX } = paperTiles(gray, w, h);
  const along: number[] = [];
  const across: number[] = [];
  // Every row and column is sampled equally often: a regular grid would look like perfect rows at 0°.
  const step = Math.max(3, Math.round((w * h) / 400_000));
  for (let y = 0; y < h; y++) {
    const row = Math.floor(y / TILE) * tilesX;
    for (let x = (y * 7) % step; x < w; x += step) {
      if (gray[y * w + x]! < paper[row + Math.floor(x / TILE)]! * 0.72) {
        along.push(vertical ? y - h / 2 : x - w / 2);
        across.push(vertical ? w / 2 - x : y - h / 2);
      }
    }
  }
  if (along.length < 300 || along.length > 120_000) return null;
  const bins = 2 * Math.ceil(Math.hypot(w, h)) + 4;
  const hist = new Float32Array(bins);
  const energy = (a: number, bend: number): number => {
    hist.fill(0);
    const t = Math.tan(a);
    const mid = bins / 2;
    for (let i = 0; i < along.length; i++) {
      const v = across[i]! - along[i]! * t + mid;
      const j = v | 0;
      const f = v - j;
      hist[j]! += 1 - f;
      hist[j + 1]! += f;
    }
    const n = 2 * bend + 1;
    let d = 0;
    for (let i = 0; i < n; i++) d += hist[i + n]! - hist[i]!;
    let e = 0;
    for (let i = 0; i + 2 * n < bins; i++) {
      e += d * d;
      d += hist[i + 2 * n]! - 2 * hist[i + n]! + hist[i]!;
    }
    return e;
  };
  const search = (center: number, range: number, inc: number, bend: number, gain: number): number => {
    let best = center;
    let top = energy(center, bend) * gain;
    for (let d = -range; d <= range + 1e-9; d += inc) {
      const e = energy(center + d * DEGREE, bend);
      if (e > top) {
        top = e;
        best = center + d * DEGREE;
      }
    }
    return best;
  };
  return { energy, search };
}

/** Area average of the whole picture in one pass: brightness at `scale`, colour at half of it. */
function shrink(img: RgbaImage, scale: number): { gray: Uint8Array; width: number; height: number; rgba: Uint8ClampedArray; colorWidth: number; colorHeight: number } {
  const { data, width: iw, height: ih } = img;
  const w = Math.max(1, Math.round(iw * scale));
  const h = Math.max(1, Math.round(ih * scale));
  const cw = (w + 1) >> 1;
  const ch = (h + 1) >> 1;
  const gray = new Uint8Array(w * h);
  const rgba = new Uint8ClampedArray(cw * ch * 4).fill(255);
  const column = new Uint16Array(iw);
  for (let x = 0; x < iw; x++) column[x] = Math.min(w - 1, Math.floor((x * w) / iw));
  const sum = new Uint32Array(w);
  const count = new Uint32Array(w);
  const color = new Uint32Array(cw * 4);
  let ty = 0;
  let rows = 0;
  let colorRows = 0;
  const flushGray = () => {
    const o = ty * w;
    for (let x = 0; x < w; x++) {
      const n = count[x]!;
      gray[o + x] = n ? sum[x]! / (n * 256) : gray[o + x - 1]!;
      sum[x] = count[x] = 0;
    }
  };
  const flushColor = (cy: number) => {
    for (let x = 0, o = cy * cw * 4; x < cw; x++, o += 4) {
      const n = color[x * 4 + 3]! || 1;
      rgba[o] = color[x * 4]! / n;
      rgba[o + 1] = color[x * 4 + 1]! / n;
      rgba[o + 2] = color[x * 4 + 2]! / n;
    }
    color.fill(0);
  };
  for (let y = 0; y < ih; y++) {
    const t = Math.min(h - 1, Math.floor((y * h) / ih));
    if (t !== ty) {
      if (rows) flushGray();
      if (t >> 1 !== ty >> 1 && colorRows) {
        flushColor(ty >> 1);
        colorRows = 0;
      }
      ty = t;
      rows = 0;
    }
    rows++;
    // Colour needs no more than every other source row and pixel.
    const withColor = (y & 1) === 0 || colorRows === 0;
    let p = y * iw * 4;
    if (withColor) {
      colorRows++;
      for (let x = 0; x < iw; x++, p += 4) {
        const r = data[p]!;
        const g = data[p + 1]!;
        const b = data[p + 2]!;
        const c = column[x]!;
        sum[c]! += r * 77 + g * 150 + b * 29;
        count[c]!++;
        const q = (c >> 1) * 4;
        color[q]! += r;
        color[q + 1]! += g;
        color[q + 2]! += b;
        color[q + 3]!++;
      }
    } else {
      for (let x = 0; x < iw; x++, p += 4) {
        const c = column[x]!;
        sum[c]! += data[p]! * 77 + data[p + 1]! * 150 + data[p + 2]! * 29;
        count[c]!++;
      }
    }
  }
  if (rows) flushGray();
  if (colorRows) flushColor(ty >> 1);
  return { gray, width: w, height: h, rgba, colorWidth: cw, colorHeight: ch };
}

/**
 * Page → frame, nearest pixel (the steps of a skewed line are one pixel high, which every later step
 * tolerates). `bend` was measured in a picture `finer` times as large as this one.
 */
function straighten<T extends Uint8Array | Uint32Array>(src: T, sw: number, sh: number, w: number, h: number, k: number, frame: Frame, bend: Bend | null = null, finer = 1): T {
  if (!frame.angle && !frame.vertical && !bend && w === sw && h === sh) return src;
  const at = (x: number, y: number) => {
    const p = frame.from({ x: x / k, y: y / k });
    return { x: p.x * k, y: p.y * k };
  };
  const o = at(0.5, 0.5);
  const px = at(1.5, 0.5);
  const py = at(0.5, 1.5);
  const [ax, ay, bx, by] = [px.x - o.x, px.y - o.y, py.x - o.x, py.y - o.y];
  const out = (src instanceof Uint8Array ? new Uint8Array(w * h) : new Uint32Array(w * h)) as T;
  const off = bend && new Float32Array(w * finer);
  for (let y = 0, i = 0; y < h; y++) {
    let u = o.x + bx * y;
    let v = o.y + by * y;
    if (!off) {
      for (let x = 0; x < w; x++, u += ax, v += ay) {
        const sx = u < 0 ? 0 : u >= sw ? sw - 1 : u | 0;
        const sy = v < 0 ? 0 : v >= sh ? sh - 1 : v | 0;
        out[i++] = src[sy * sw + sx]!;
      }
      continue;
    }
    bend.row(y * finer, off);
    // The curl changes slowly: one value does for a few pixels.
    for (let x = 0; x < w; ) {
      const d = off[x * finer]! / finer;
      const [dx, dy] = [bx * d, by * d];
      for (const end = Math.min(w, x + 4); x < end; x++, u += ax, v += ay) {
        const p = u + dx;
        const q = v + dy;
        const sx = p < 0 ? 0 : p >= sw ? sw - 1 : p | 0;
        const sy = q < 0 ? 0 : q >= sh ? sh - 1 : q | 0;
        out[i++] = src[sy * sw + sx]!;
      }
    }
  }
  return out;
}

/** Brightness that a fifth of the pixels of each tile exceed, lifted to the brightest neighbour (print must not look like dark paper). */
function paperTiles(gray: Uint8Array, w: number, h: number): Pick<Analysis, "paper" | "tilesX" | "tilesY"> {
  const tilesX = Math.ceil(w / TILE);
  const tilesY = Math.ceil(h / TILE);
  const raw = new Uint8Array(tilesX * tilesY);
  const hist = new Uint16Array(64);
  for (let ty = 0; ty < tilesY; ty++) {
    for (let tx = 0; tx < tilesX; tx++) {
      hist.fill(0);
      let n = 0;
      for (let y = ty * TILE; y < Math.min(h, (ty + 1) * TILE); y += 2) {
        const row = y * w;
        for (let x = tx * TILE; x < Math.min(w, (tx + 1) * TILE); x += 2) {
          hist[gray[row + x]! >> 2]!++;
          n++;
        }
      }
      let left = n * 0.2;
      let v = 63;
      while (v > 0 && (left -= hist[v]!) > 0) v--;
      raw[ty * tilesX + tx] = v * 4 + 2;
    }
  }
  const paper = new Uint8Array(raw.length);
  for (let ty = 0; ty < tilesY; ty++) {
    for (let tx = 0; tx < tilesX; tx++) {
      let m = 0;
      for (let y = Math.max(0, ty - 1); y <= Math.min(tilesY - 1, ty + 1); y++) for (let x = Math.max(0, tx - 1); x <= Math.min(tilesX - 1, tx + 1); x++) m = Math.max(m, raw[y * tilesX + x]!);
      paper[ty * tilesX + tx] = m;
    }
  }
  return { paper, tilesX, tilesY };
}

export const paperAt = (a: Pick<Analysis, "paper" | "tilesX" | "tilesY">, x: number, y: number): number => a.paper[Math.min(a.tilesY - 1, Math.max(0, Math.floor(y / TILE))) * a.tilesX + Math.min(a.tilesX - 1, Math.max(0, Math.floor(x / TILE)))]!;

/** Brightness at height y between x0 and x1 (frame px): a fifth of the row is darker than the first value, a fifth is brighter than the second. */
export function rowShade(a: Analysis, x0: number, x1: number, y: number): [number, number] {
  const row = Math.min(a.height - 1, Math.max(0, Math.round(y * a.k))) * a.width;
  const from = Math.max(0, x0 * a.k);
  const step = (Math.min(a.width - 1, x1 * a.k) - from) / 62;
  const v = new Uint8Array(63);
  for (let i = 0; i < 63; i++) v[i] = a.gray[row + Math.round(from + step * i)]!;
  v.sort();
  return [v[12]!, v[50]!];
}
