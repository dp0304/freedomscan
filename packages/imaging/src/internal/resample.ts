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
  const premul = hasTransparency(img);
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

const LITTLE_ENDIAN = new Uint8Array(new Uint32Array([1]).buffer)[0] === 1;

export interface Downscaled {
  image: RgbaImage;
  /** outW / inW and outH / inH (≤ 1). Map small continuous coords back with x / sx. */
  sx: number;
  sy: number;
}

/**
 * Fast analysis downscale: integer block averaging so the longest side is ≤ maxSide.
 * Returns the input itself (scale 1) when it is already small enough. Used for detection and
 * statistics, not for user-visible output (use `resize` for that).
 */
export function fastDownscale(img: RgbaImage, maxSide: number): Downscaled {
  const w = img.width;
  const h = img.height;
  const m = Math.max(w, h);
  if (m <= maxSide) return { image: img, sx: 1, sy: 1 };
  const s = maxSide / m;
  const ow = Math.max(1, Math.min(w, Math.round(w * s)));
  const oh = Math.max(1, Math.min(h, Math.round(h * s)));
  const colMap = new Int32Array(w);
  const colCnt = new Int32Array(ow);
  for (let x = 0; x < w; x++) {
    const c = Math.min(ow - 1, Math.floor(((x + 0.5) * ow) / w));
    colMap[x] = c * 4;
    colCnt[c]++;
  }
  const rowMap = new Int32Array(h);
  const rowCnt = new Int32Array(oh);
  for (let y = 0; y < h; y++) {
    const r = Math.min(oh - 1, Math.floor(((y + 0.5) * oh) / h));
    rowMap[y] = r;
    rowCnt[r]++;
  }
  const acc = new Uint32Array(ow * oh * 4);
  const d = img.data;
  if (LITTLE_ENDIAN && d.byteOffset % 4 === 0) {
    // one 32-bit load per pixel instead of four byte loads
    const u = new Uint32Array(d.buffer, d.byteOffset, w * h);
    for (let y = 0; y < h; y++) {
      const base = rowMap[y] * ow * 4;
      let i = y * w;
      for (let x = 0; x < w; x++, i++) {
        const v = u[i];
        const q = base + colMap[x];
        acc[q] += v & 255;
        acc[q + 1] += (v >>> 8) & 255;
        acc[q + 2] += (v >>> 16) & 255;
        acc[q + 3] += v >>> 24;
      }
    }
  } else {
    for (let y = 0; y < h; y++) {
      const base = rowMap[y] * ow * 4;
      let p = y * w * 4;
      for (let x = 0; x < w; x++, p += 4) {
        const q = base + colMap[x];
        acc[q] += d[p];
        acc[q + 1] += d[p + 1];
        acc[q + 2] += d[p + 2];
        acc[q + 3] += d[p + 3];
      }
    }
  }
  const out = new Uint8ClampedArray(ow * oh * 4);
  for (let r = 0; r < oh; r++) {
    for (let c = 0; c < ow; c++) {
      const inv = 1 / (rowCnt[r] * colCnt[c]);
      const q = (r * ow + c) * 4;
      out[q] = acc[q] * inv;
      out[q + 1] = acc[q + 1] * inv;
      out[q + 2] = acc[q + 2] * inv;
      out[q + 3] = acc[q + 3] * inv;
    }
  }
  return { image: { width: ow, height: oh, data: out }, sx: ow / w, sy: oh / h };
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
