/** Mip-mapped texture sampling (premultiplied RGBA and single-channel planes), trilinear. */
import type { Img } from "./img.ts";

export interface Mip {
  w: number;
  h: number;
  d: Float32Array; // RGBA premultiplied
}

export function buildMips(tex: Img): Mip[] {
  const n = tex.width * tex.height;
  const d0 = new Float32Array(n * 4);
  for (let p = 0; p < n * 4; p += 4) {
    const a = tex.data[p + 3] / 255;
    d0[p] = tex.data[p] * a;
    d0[p + 1] = tex.data[p + 1] * a;
    d0[p + 2] = tex.data[p + 2] * a;
    d0[p + 3] = tex.data[p + 3];
  }
  const mips: Mip[] = [{ w: tex.width, h: tex.height, d: d0 }];
  while (mips.length < 8) {
    const prev = mips[mips.length - 1];
    if (prev.w <= 8 || prev.h <= 8) break;
    const w = Math.max(1, prev.w >> 1);
    const h = Math.max(1, prev.h >> 1);
    const d = new Float32Array(w * h * 4);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const o = (y * w + x) * 4;
        const a = (2 * y * prev.w + 2 * x) * 4;
        const b = a + 4;
        const c = a + prev.w * 4;
        const e = c + 4;
        for (let k = 0; k < 4; k++) d[o + k] = (prev.d[a + k] + prev.d[b + k] + prev.d[c + k] + prev.d[e + k]) / 4;
      }
    }
    mips.push({ w, h, d });
  }
  return mips;
}

function sampleLevel(m: Mip, u: number, v: number, out: Float32Array, wgt: number): void {
  let fx = u - 0.5;
  let fy = v - 0.5;
  if (fx < 0) fx = 0;
  if (fy < 0) fy = 0;
  if (fx > m.w - 1) fx = m.w - 1;
  if (fy > m.h - 1) fy = m.h - 1;
  const x0 = fx | 0;
  const y0 = fy | 0;
  const x1 = x0 + 1 < m.w ? x0 + 1 : x0;
  const y1 = y0 + 1 < m.h ? y0 + 1 : y0;
  const tx = fx - x0;
  const ty = fy - y0;
  const d = m.d;
  const a = (y0 * m.w + x0) * 4;
  const b = (y0 * m.w + x1) * 4;
  const c = (y1 * m.w + x0) * 4;
  const e = (y1 * m.w + x1) * 4;
  const w00 = (1 - tx) * (1 - ty) * wgt;
  const w10 = tx * (1 - ty) * wgt;
  const w01 = (1 - tx) * ty * wgt;
  const w11 = tx * ty * wgt;
  out[0] += d[a] * w00 + d[b] * w10 + d[c] * w01 + d[e] * w11;
  out[1] += d[a + 1] * w00 + d[b + 1] * w10 + d[c + 1] * w01 + d[e + 1] * w11;
  out[2] += d[a + 2] * w00 + d[b + 2] * w10 + d[c + 2] * w01 + d[e + 2] * w11;
  out[3] += d[a + 3] * w00 + d[b + 3] * w10 + d[c + 3] * w01 + d[e + 3] * w11;
}

/** Trilinear sample at level-0 coords (u, v) with footprint rho (texels per screen pixel). */
export function sampleTex(mips: Mip[], u: number, v: number, rho: number, out: Float32Array): void {
  out[0] = out[1] = out[2] = out[3] = 0;
  const lod = rho > 1 ? Math.log2(rho) : 0;
  let l0 = lod | 0;
  if (l0 >= mips.length - 1) {
    const m = mips[mips.length - 1];
    const s = m.w / mips[0].w;
    sampleLevel(m, u * s, v * s, out, 1);
    return;
  }
  const t = lod - l0;
  const s0 = 1 / (1 << l0);
  sampleLevel(mips[l0], u * s0, v * s0, out, 1 - t);
  if (t > 0.001) sampleLevel(mips[l0 + 1], u * s0 * 0.5, v * s0 * 0.5, out, t);
}


/** Single-channel mip pyramid (e.g. 0..255 coverage masks or luma). */
export interface Mip1 {
  w: number;
  h: number;
  d: Float32Array;
}

export function buildMips1(src: ArrayLike<number>, width: number, height: number, scale = 1): Mip1[] {
  const d0 = new Float32Array(width * height);
  for (let i = 0; i < d0.length; i++) d0[i] = src[i] * scale;
  const mips: Mip1[] = [{ w: width, h: height, d: d0 }];
  while (mips.length < 8) {
    const prev = mips[mips.length - 1];
    if (prev.w <= 8 || prev.h <= 8) break;
    const w = Math.max(1, prev.w >> 1);
    const h = Math.max(1, prev.h >> 1);
    const d = new Float32Array(w * h);
    for (let y = 0; y < h; y++) {
      const r0 = 2 * y * prev.w;
      const r1 = r0 + prev.w;
      for (let x = 0; x < w; x++) d[y * w + x] = (prev.d[r0 + 2 * x] + prev.d[r0 + 2 * x + 1] + prev.d[r1 + 2 * x] + prev.d[r1 + 2 * x + 1]) / 4;
    }
    mips.push({ w, h, d });
  }
  return mips;
}

function level1(m: Mip1, u: number, v: number): number {
  let fx = u - 0.5;
  let fy = v - 0.5;
  if (fx < 0) fx = 0;
  if (fy < 0) fy = 0;
  if (fx > m.w - 1) fx = m.w - 1;
  if (fy > m.h - 1) fy = m.h - 1;
  const x0 = fx | 0;
  const y0 = fy | 0;
  const x1 = x0 + 1 < m.w ? x0 + 1 : x0;
  const y1 = y0 + 1 < m.h ? y0 + 1 : y0;
  const tx = fx - x0;
  const ty = fy - y0;
  const d = m.d;
  const a = d[y0 * m.w + x0] + (d[y0 * m.w + x1] - d[y0 * m.w + x0]) * tx;
  const b = d[y1 * m.w + x0] + (d[y1 * m.w + x1] - d[y1 * m.w + x0]) * tx;
  return a + (b - a) * ty;
}

export function sample1(mips: Mip1[], u: number, v: number, rho: number): number {
  const lod = rho > 1 ? Math.log2(rho) : 0;
  const l0 = lod | 0;
  if (l0 >= mips.length - 1) {
    const m = mips[mips.length - 1];
    const s = m.w / mips[0].w;
    return level1(m, u * s, v * s);
  }
  const t = lod - l0;
  const s0 = 1 / (1 << l0);
  const a = level1(mips[l0], u * s0, v * s0);
  if (t <= 0.001) return a;
  return a * (1 - t) + level1(mips[l0 + 1], u * s0 * 0.5, v * s0 * 0.5) * t;
}
