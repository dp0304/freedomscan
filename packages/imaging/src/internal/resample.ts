import type { RgbaImage } from "../types.ts";
import { hasTransparency } from "./util.ts";

/**
 * Separable resampling plan for one axis: output sample i is
 * Σ_k wt[off[i] + k] · src[idx[off[i] + k]] for k < cnt[i].
 * Downscaling uses exact area coverage (box filter), upscaling uses bilinear (triangle) weights.
 * Source indices outside [0, srcN) are clamped (edge replication).
 */
interface AxisPlan {
  off: Int32Array;
  cnt: Int32Array;
  idx: Int32Array;
  wt: Float32Array;
}

function planAxis(srcN: number, dstN: number, start: number, len: number): AxisPlan {
  const scale = len / dstN;
  const off = new Int32Array(dstN);
  const cnt = new Int32Array(dstN);
  const idx: number[] = [];
  const wt: number[] = [];
  const clampIdx = (j: number) => (j < 0 ? 0 : j >= srcN ? srcN - 1 : j);
  for (let i = 0; i < dstN; i++) {
    const o = idx.length;
    off[i] = o;
    if (scale > 1) {
      const a = start + i * scale;
      const b = a + scale;
      const j0 = Math.floor(a);
      const j1 = Math.ceil(b);
      let sum = 0;
      for (let j = j0; j < j1; j++) {
        const ov = Math.min(b, j + 1) - Math.max(a, j);
        if (ov <= 1e-9) continue;
        const jj = clampIdx(j);
        if (idx.length > o && idx[idx.length - 1] === jj) wt[wt.length - 1] += ov;
        else {
          idx.push(jj);
          wt.push(ov);
        }
        sum += ov;
      }
      for (let k = o; k < idx.length; k++) wt[k] /= sum;
    } else {
      const c = start + (i + 0.5) * scale - 0.5;
      const j0 = Math.floor(c);
      const f = c - j0;
      const a = clampIdx(j0);
      const b = clampIdx(j0 + 1);
      if (a === b || f < 1e-6) {
        idx.push(f > 1 - 1e-6 ? b : a);
        wt.push(1);
      } else {
        idx.push(a, b);
        wt.push(1 - f, f);
      }
    }
    cnt[i] = idx.length - o;
  }
  return { off, cnt, idx: Int32Array.from(idx), wt: Float32Array.from(wt) };
}

/**
 * Resample the (possibly fractional, possibly out-of-bounds) source rectangle
 * [sx, sx+sw) × [sy, sy+sh) to an outW × outH image. Out-of-bounds areas replicate edges.
 * Transparent images are resampled in premultiplied alpha (no color bleeding).
 */
export function resampleRect(
  img: RgbaImage,
  sx: number,
  sy: number,
  sw: number,
  sh: number,
  outW: number,
  outH: number,
): RgbaImage {
  const W = img.width;
  const d = img.data;
  const premul = hasTransparency(img);
  const inside = sx >= 0 && sy >= 0 && sx + sw <= W && sy + sh <= img.height;
  if (!premul && inside && sw >= outW && sh >= outH) return shrinkOpaque(img, sx, sy, sw, sh, outW, outH);
  const px = planAxis(W, outW, sx, sw);
  const py = planAxis(img.height, outH, sy, sh);
  let yMin = Infinity;
  let yMax = -1;
  for (let k = 0; k < py.idx.length; k++) {
    const v = py.idx[k];
    if (v < yMin) yMin = v;
    if (v > yMax) yMax = v;
  }
  const rows = yMax - yMin + 1;
  const rowLen = outW * 4;
  const tmp = new Float32Array(rows * rowLen);
  const { off: xo, cnt: xc, idx: xi, wt: xw } = px;
  for (let y = yMin; y <= yMax; y++) {
    const srow = y * W * 4;
    let t = (y - yMin) * rowLen;
    for (let i = 0; i < outW; i++, t += 4) {
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      const o = xo[i];
      const c = xc[i];
      if (premul) {
        for (let k = 0; k < c; k++) {
          const p = srow + xi[o + k] * 4;
          const al = d[p + 3] * xw[o + k];
          r += d[p] * al;
          g += d[p + 1] * al;
          b += d[p + 2] * al;
          a += al;
        }
      } else {
        for (let k = 0; k < c; k++) {
          const p = srow + xi[o + k] * 4;
          const wv = xw[o + k];
          r += d[p] * wv;
          g += d[p + 1] * wv;
          b += d[p + 2] * wv;
          a += d[p + 3] * wv;
        }
      }
      tmp[t] = r;
      tmp[t + 1] = g;
      tmp[t + 2] = b;
      tmp[t + 3] = a;
    }
  }
  const out = new Uint8ClampedArray(outW * outH * 4);
  const acc = new Float32Array(rowLen);
  for (let j = 0; j < outH; j++) {
    acc.fill(0);
    const o = py.off[j];
    const c = py.cnt[j];
    for (let k = 0; k < c; k++) {
      const base = (py.idx[o + k] - yMin) * rowLen;
      const wv = py.wt[o + k];
      for (let i = 0; i < rowLen; i++) acc[i] += tmp[base + i] * wv;
    }
    const ob = j * rowLen;
    if (premul) {
      for (let i = 0; i < rowLen; i += 4) {
        const a = acc[i + 3];
        if (a > 1e-3) {
          out[ob + i] = acc[i] / a;
          out[ob + i + 1] = acc[i + 1] / a;
          out[ob + i + 2] = acc[i + 2] / a;
        }
        out[ob + i + 3] = a;
      }
    } else {
      for (let i = 0; i < rowLen; i++) out[ob + i] = acc[i];
    }
  }
  return { width: outW, height: outH, data: out };
}

/** Exact area coverage of one axis when shrinking: first / last source sample and their weights. */
function coverage(n: number, outN: number, start: number, len: number): { first: Int32Array; last: Int32Array; wFirst: Float64Array; wLast: Float64Array } {
  const scale = len / outN;
  const first = new Int32Array(outN);
  const last = new Int32Array(outN);
  const wFirst = new Float64Array(outN);
  const wLast = new Float64Array(outN);
  for (let i = 0; i < outN; i++) {
    const a = start + i * scale;
    const b = a + scale;
    const j0 = Math.min(n - 1, Math.floor(a + 1e-9));
    // the sample b falls into, unless b sits on its border
    const j1 = Math.min(n - 1, Math.max(j0, Math.ceil(b - 1e-9) - 1));
    first[i] = j0;
    last[i] = j1;
    wFirst[i] = j1 === j0 ? b - a : j0 + 1 - a;
    wLast[i] = j1 === j0 ? 0 : b - j1;
  }
  return { first, last, wFirst, wLast };
}

/**
 * `resampleRect` for the usual case, shrinking an opaque image: the same exact area average, with
 * the fully covered pixels of a cell summed as packed lanes and only its two rim pixels weighted.
 */
function shrinkOpaque(img: RgbaImage, sx: number, sy: number, sw: number, sh: number, outW: number, outH: number): RgbaImage {
  const W = img.width;
  const u = packedPixels(img.data);
  const cx = coverage(W, outW, sx, sw);
  const cy = coverage(img.height, outH, sy, sh);
  const { first, last, wFirst, wLast } = cx;
  const out = new Uint8ClampedArray(outW * outH * 4);
  const row = new Float64Array(outW * 3);
  const acc = new Float64Array(outW * 3);
  const norm = (outW / sw) * (outH / sh);
  let have = -1; // source row held in `row`
  const load = (y: number): void => {
    const b = y * W;
    for (let i = 0, o = 0; i < outW; i++, o += 3) {
      const x0 = b + first[i];
      const x1 = b + last[i];
      let v = u[x0];
      let k = wFirst[i];
      let r = (v & 255) * k;
      let g = ((v >>> 8) & 255) * k;
      let bl = ((v >>> 16) & 255) * k;
      if (x1 > x0) {
        v = u[x1];
        k = wLast[i];
        r += (v & 255) * k;
        g += ((v >>> 8) & 255) * k;
        bl += ((v >>> 16) & 255) * k;
        for (let x = x0 + 1; x < x1; ) {
          // ≤ 128 pixels per batch keep both 16-bit lanes below the sign bit
          let p = 0;
          let q = 0;
          for (const e = x + 128 < x1 ? x + 128 : x1; x < e; x++) {
            v = u[x];
            p += v & 0xff00ff;
            q += (v >>> 8) & 255;
          }
          r += p & 0xffff;
          g += q;
          bl += p >>> 16;
        }
      }
      row[o] = r;
      row[o + 1] = g;
      row[o + 2] = bl;
    }
    have = y;
  };
  const n3 = outW * 3;
  for (let j = 0; j < outH; j++) {
    acc.fill(0);
    const y0 = cy.first[j];
    const y1 = cy.last[j];
    for (let y = y0; y <= y1; y++) {
      if (have !== y) load(y);
      const k = y === y0 ? cy.wFirst[j] : y === y1 ? cy.wLast[j] : 1;
      if (k === 1) for (let i = 0; i < n3; i++) acc[i] += row[i];
      else for (let i = 0; i < n3; i++) acc[i] += row[i] * k;
    }
    for (let i = 0, q = j * outW * 4; i < n3; i += 3, q += 4) {
      out[q] = acc[i] * norm;
      out[q + 1] = acc[i + 1] * norm;
      out[q + 2] = acc[i + 2] * norm;
      out[q + 3] = 255;
    }
  }
  return { width: outW, height: outH, data: out };
}

/** Packed-pixel fast paths assume little-endian RGBA (every current JS engine / CPU); checked once. */
export const LITTLE_ENDIAN = new Uint8Array(new Uint32Array([1]).buffer)[0] === 1;

/**
 * The pixels as Int32 words with R in the low byte: a view when the buffer allows it, else a copy.
 * (Int32, not Uint32: loads stay in integer registers instead of going through doubles.)
 */
export function packedPixels(data: Uint8ClampedArray): Int32Array {
  const n = data.length >> 2;
  if (LITTLE_ENDIAN && data.byteOffset % 4 === 0) return new Int32Array(data.buffer, data.byteOffset, n);
  const out = new Int32Array(n);
  for (let i = 0, p = 0; i < n; i++, p += 4) out[i] = data[p] | (data[p + 1] << 8) | (data[p + 2] << 16) | (data[p + 3] << 24);
  return out;
}

export interface Downscaled {
  image: RgbaImage;
  /** outW / inW and outH / inH (≤ 1). Map small continuous coords back with x / sx. */
  sx: number;
  sy: number;
}

/** The source pixels behind each output pixel of a block average. */
export interface DownscaleCells {
  /** First source column / row after output column c / row r (cells are contiguous, ≥ 1 px each). */
  colEnd: Int32Array;
  rowEnd: Int32Array;
  /** Darkest green value per cell: thin dark or coloured strokes that the average hides. */
  darkest: Uint8Array;
}

/** Contiguous runs of source samples per output sample: run i ends before `ends[i]`. */
function runEnds(n: number, outN: number): Int32Array {
  const ends = new Int32Array(outN);
  for (let x = 0; x < n; x++) ends[Math.min(outN - 1, Math.floor(((x + 0.5) * outN) / n))] = x + 1;
  return ends;
}

/** The size of `fastDownscale`'s copy. */
export function downscaledSize(w: number, h: number, maxSide: number): [number, number] {
  const s = Math.min(1, maxSide / Math.max(w, h));
  return [Math.max(1, Math.min(w, Math.round(w * s))), Math.max(1, Math.min(h, Math.round(h * s)))];
}

/**
 * Fast analysis downscale: integer block averaging so the longest side is ≤ maxSide.
 * Returns the input itself (scale 1) when it is already small enough. Used for detection and
 * statistics, not for user-visible output (use `resize` for that).
 */
export function fastDownscale(img: RgbaImage, maxSide: number): Downscaled {
  const w = img.width;
  const h = img.height;
  if (Math.max(w, h) <= maxSide) return { image: img, sx: 1, sy: 1 };
  const [ow, oh] = downscaledSize(w, h, maxSide);
  const image = blockAverage(img, ow, oh, runEnds(w, ow), runEnds(h, oh), null);
  return { image, sx: ow / w, sy: oh / h };
}

/** `fastDownscale` that also reports what each output pixel covers and its darkest green. */
export function downscaleWithCells(img: RgbaImage, maxSide: number): Downscaled & { cells: DownscaleCells } {
  const w = img.width;
  const h = img.height;
  const m = Math.max(w, h);
  const s = m > maxSide ? maxSide / m : 1;
  const ow = Math.max(1, Math.min(w, Math.round(w * s)));
  const oh = Math.max(1, Math.min(h, Math.round(h * s)));
  const cells = { colEnd: runEnds(w, ow), rowEnd: runEnds(h, oh), darkest: new Uint8Array(ow * oh) };
  if (s === 1) {
    const d = img.data;
    for (let i = 0, p = 1; i < w * h; i++, p += 4) cells.darkest[i] = d[p];
    return { image: img, sx: 1, sy: 1, cells };
  }
  const image = blockAverage(img, ow, oh, cells.colEnd, cells.rowEnd, cells.darkest);
  return { image, sx: ow / w, sy: oh / h, cells };
}

/**
 * Block averages of packed pixels: R | B and G | A are summed as two 16-bit lanes per word (exact
 * up to 257 pixels per cell), two source rows per pass so that a load and a loop step cover more
 * than one sum. `darkest` (optional) receives the smallest green value per cell.
 */
function blockAverage(img: RgbaImage, ow: number, oh: number, colEnd: Int32Array, rowEnd: Int32Array, darkest: Uint8Array | null): RgbaImage {
  const w = img.width;
  const u = packedPixels(img.data);
  if (longestRun(colEnd) * longestRun(rowEnd) > 257) return blockAverageWide(u, w, ow, oh, colEnd, rowEnd, darkest);
  const data = new Uint8ClampedArray(ow * oh * 4); // (rounds half to even: no brightness bias)
  const lo = new Int32Array(ow);
  const hi = new Int32Array(ow);
  const mn = darkest ? new Int32Array(ow) : null;
  for (let r = 0, y0 = 0; r < oh; y0 = rowEnd[r++]) {
    const y1 = rowEnd[r];
    lo.fill(0);
    hi.fill(0);
    mn?.fill(255);
    let y = y0;
    for (; y + 1 < y1; y += 2) sumRowPair(u, y * w, w, ow, colEnd, lo, hi, mn);
    if (y < y1) sumRow(u, y * w, ow, colEnd, lo, hi, mn);
    const o = r * ow;
    for (let c = 0, x0 = 0, p = 4 * o; c < ow; x0 = colEnd[c++], p += 4) {
      const inv = 1 / ((y1 - y0) * (colEnd[c] - x0));
      const a = lo[c];
      const b = hi[c];
      data[p] = (a & 0xffff) * inv;
      data[p + 1] = (b & 0xffff) * inv;
      data[p + 2] = (a >>> 16) * inv;
      data[p + 3] = (b >>> 16) * inv;
    }
    if (darkest && mn) for (let c = 0; c < ow; c++) darkest[o + c] = mn[c];
  }
  return { width: ow, height: oh, data };
}

function longestRun(ends: Int32Array): number {
  let m = 0;
  for (let i = 0, a = 0; i < ends.length; a = ends[i++]) m = Math.max(m, ends[i] - a);
  return m;
}

/** `blockAverage` for cells of more than 257 pixels (a huge image to a tiny copy): full-width sums. */
function blockAverageWide(u: Int32Array, w: number, ow: number, oh: number, colEnd: Int32Array, rowEnd: Int32Array, darkest: Uint8Array | null): RgbaImage {
  const data = new Uint8ClampedArray(ow * oh * 4);
  const acc = new Float64Array(4 * ow);
  for (let r = 0, y0 = 0; r < oh; y0 = rowEnd[r++]) {
    acc.fill(0);
    const o = r * ow;
    darkest?.fill(255, o, o + ow);
    for (let y = y0; y < rowEnd[r]; y++) {
      for (let c = 0, x = 0; c < ow; c++) {
        for (const e = colEnd[c]; x < e; x++) {
          const v = u[y * w + x];
          const g = (v >>> 8) & 255;
          acc[4 * c] += v & 255;
          acc[4 * c + 1] += g;
          acc[4 * c + 2] += (v >>> 16) & 255;
          acc[4 * c + 3] += v >>> 24;
          if (darkest && g < darkest[o + c]) darkest[o + c] = g;
        }
      }
    }
    for (let c = 0, x0 = 0; c < ow; x0 = colEnd[c++]) {
      const inv = 1 / ((rowEnd[r] - y0) * (colEnd[c] - x0));
      for (let k = 0; k < 4; k++) data[4 * (o + c) + k] = acc[4 * c + k] * inv;
    }
  }
  return { width: ow, height: oh, data };
}

/** RGBA bytes of packed pixels: the same buffer on every little-endian machine. */
export function unpackedPixels(u: Int32Array): Uint8ClampedArray {
  if (LITTLE_ENDIAN) return new Uint8ClampedArray(u.buffer, u.byteOffset, u.length * 4);
  const d = new Uint8ClampedArray(u.length * 4);
  for (let i = 0, p = 0; i < u.length; i++, p += 4) {
    const v = u[i];
    d[p] = v & 255;
    d[p + 1] = (v >>> 8) & 255;
    d[p + 2] = (v >>> 16) & 255;
    d[p + 3] = v >>> 24;
  }
  return d;
}

function sumRowPair(u: Int32Array, b: number, w: number, ow: number, colEnd: Int32Array, lo: Int32Array, hi: Int32Array, mn: Int32Array | null): void {
  let i = b;
  if (!mn) {
    for (let c = 0; c < ow; c++) {
      const e = b + colEnd[c];
      let p = 0;
      let q = 0;
      do {
        const v = u[i];
        const z = u[i + w];
        p += (v & 0xff00ff) + (z & 0xff00ff);
        q += ((v >>> 8) & 0xff00ff) + ((z >>> 8) & 0xff00ff);
        i++;
      } while (i < e);
      lo[c] = (lo[c] + p) | 0;
      hi[c] = (hi[c] + q) | 0;
    }
    return;
  }
  for (let c = 0; c < ow; c++) {
    const e = b + colEnd[c];
    let p = 0;
    let q = 0;
    let m = mn[c];
    do {
      const v = u[i];
      const z = u[i + w];
      p += (v & 0xff00ff) + (z & 0xff00ff);
      const a = (v >>> 8) & 0xff00ff;
      const k = (z >>> 8) & 0xff00ff;
      q += a + k;
      let d = (a & 255) - m;
      m += d & (d >> 31);
      d = (k & 255) - m;
      m += d & (d >> 31);
      i++;
    } while (i < e);
    lo[c] = (lo[c] + p) | 0;
    hi[c] = (hi[c] + q) | 0;
    mn[c] = m;
  }
}

function sumRow(u: Int32Array, b: number, ow: number, colEnd: Int32Array, lo: Int32Array, hi: Int32Array, mn: Int32Array | null): void {
  let i = b;
  for (let c = 0; c < ow; c++) {
    const e = b + colEnd[c];
    let p = 0;
    let q = 0;
    let m = mn ? mn[c] : 0;
    do {
      const v = u[i];
      p += v & 0xff00ff;
      const a = (v >>> 8) & 0xff00ff;
      q += a;
      const d = (a & 255) - m;
      m += d & (d >> 31);
      i++;
    } while (i < e);
    lo[c] = (lo[c] + p) | 0;
    hi[c] = (hi[c] + q) | 0;
    if (mn) mn[c] = m;
  }
}

/** Area-average a single-channel plane to outW × outH (exact coverage). */
export function resamplePlane(src: ArrayLike<number>, w: number, h: number, outW: number, outH: number): Float32Array {
  const px = planAxis(w, outW, 0, w);
  const py = planAxis(h, outH, 0, h);
  const tmp = new Float32Array(h * outW);
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let i = 0; i < outW; i++) {
      let acc = 0;
      const o = px.off[i];
      for (let k = 0; k < px.cnt[i]; k++) acc += src[row + px.idx[o + k]] * px.wt[o + k];
      tmp[y * outW + i] = acc;
    }
  }
  const out = new Float32Array(outW * outH);
  for (let j = 0; j < outH; j++) {
    const o = py.off[j];
    for (let k = 0; k < py.cnt[j]; k++) {
      const base = py.idx[o + k] * outW;
      const wv = py.wt[o + k];
      for (let i = 0; i < outW; i++) out[j * outW + i] += tmp[base + i] * wv;
    }
  }
  return out;
}

/** Bilinear upsampling of a low-res plane (gw × gh) to W × H, grid aligned by area mapping. */
export function upsamplePlane(src: Float32Array, gw: number, gh: number, W: number, H: number): Float32Array {
  const out = new Float32Array(W * H);
  const sx = gw / W;
  const sy = gh / H;
  const x0 = new Int32Array(W);
  const x1 = new Int32Array(W);
  const fx = new Float32Array(W);
  for (let x = 0; x < W; x++) {
    let u = (x + 0.5) * sx - 0.5;
    if (u < 0) u = 0;
    if (u > gw - 1) u = gw - 1;
    const i0 = Math.floor(u);
    x0[x] = i0;
    x1[x] = Math.min(gw - 1, i0 + 1);
    fx[x] = u - i0;
  }
  const row = new Float32Array(gw);
  for (let y = 0; y < H; y++) {
    let v = (y + 0.5) * sy - 0.5;
    if (v < 0) v = 0;
    if (v > gh - 1) v = gh - 1;
    const j0 = Math.floor(v);
    const j1 = Math.min(gh - 1, j0 + 1);
    const fy = v - j0;
    const r0 = j0 * gw;
    const r1 = j1 * gw;
    for (let i = 0; i < gw; i++) row[i] = src[r0 + i] * (1 - fy) + src[r1 + i] * fy;
    const ob = y * W;
    for (let x = 0; x < W; x++) out[ob + x] = row[x0[x]] * (1 - fx[x]) + row[x1[x]] * fx[x];
  }
  return out;
}
