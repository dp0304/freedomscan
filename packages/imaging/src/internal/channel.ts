/**
 * Single-channel (plane) operations on typed arrays: blur, morphology, histograms,
 * thresholds. Everything is O(pixels) or O(pixels · kernel) with no per-pixel allocation.
 */

/** Separable box blur with radius r (window 2r+1), edges replicated. */
export function boxBlur(input: ArrayLike<number>, w: number, h: number, r: number): Float32Array {
  const n = w * h;
  const src = input instanceof Float32Array ? input : Float32Array.from(input);
  if (r <= 0) return src === input ? src.slice() : src;
  const out = new Float32Array(n);
  const tmp = new Float32Array(n);
  const inv = 1 / (2 * r + 1);
  for (let y = 0; y < h; y++) {
    const row = y * w;
    let acc = 0;
    for (let k = -r; k <= r; k++) acc += src[row + (k < 0 ? 0 : k >= w ? w - 1 : k)];
    for (let x = 0; x < w; x++) {
      tmp[row + x] = acc * inv;
      const add = x + r + 1;
      const sub = x - r;
      acc += src[row + (add >= w ? w - 1 : add)] - src[row + (sub < 0 ? 0 : sub)];
    }
  }
  const acc = new Float64Array(w);
  for (let k = -r; k <= r; k++) {
    const yy = k < 0 ? 0 : k >= h ? h - 1 : k;
    const base = yy * w;
    for (let x = 0; x < w; x++) acc[x] += tmp[base + x];
  }
  for (let y = 0; y < h; y++) {
    const row = y * w;
    const addY = y + r + 1;
    const subY = y - r;
    const addRow = (addY >= h ? h - 1 : addY) * w;
    const subRow = (subY < 0 ? 0 : subY) * w;
    for (let x = 0; x < w; x++) {
      out[row + x] = acc[x] * inv;
      acc[x] += tmp[addRow + x] - tmp[subRow + x];
    }
  }
  return out;
}

/** Separable Gaussian blur (kernel radius ⌈2.5σ⌉), edges replicated. */
export function gaussianBlur(input: ArrayLike<number>, w: number, h: number, sigma: number): Float32Array {
  const n = w * h;
  const src = input instanceof Float32Array ? input : Float32Array.from(input);
  if (sigma <= 0.01) return src === input ? src.slice() : src;
  const r = Math.max(1, Math.ceil(sigma * 2.5));
  const ks = 2 * r + 1;
  const k = new Float32Array(ks);
  let sum = 0;
  for (let j = 0; j < ks; j++) {
    const t = j - r;
    k[j] = Math.exp((-t * t) / (2 * sigma * sigma));
    sum += k[j];
  }
  for (let j = 0; j < ks; j++) k[j] /= sum;
  const tmp = new Float32Array(n);
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      let acc = 0;
      if (x >= r && x < w - r) {
        const base = row + x - r;
        for (let j = 0; j < ks; j++) acc += k[j] * src[base + j];
      } else {
        for (let j = 0; j < ks; j++) {
          let xx = x - r + j;
          if (xx < 0) xx = 0;
          else if (xx >= w) xx = w - 1;
          acc += k[j] * src[row + xx];
        }
      }
      tmp[row + x] = acc;
    }
  }
  const out = new Float32Array(n);
  for (let y = 0; y < h; y++) {
    const orow = y * w;
    for (let j = 0; j < ks; j++) {
      let yy = y - r + j;
      if (yy < 0) yy = 0;
      else if (yy >= h) yy = h - 1;
      const kj = k[j];
      const srow = yy * w;
      for (let x = 0; x < w; x++) out[orow + x] += kj * tmp[srow + x];
    }
  }
  return out;
}

/**
 * Fast Gaussian approximation: three successive box blurs whose sizes match σ
 * (Kutskir / Jarosz "boxes for Gauss"). O(1) per pixel regardless of σ.
 */
export function fastGaussianBlur(input: ArrayLike<number>, w: number, h: number, sigma: number): Float32Array {
  if (sigma < 0.8) return gaussianBlur(input, w, h, sigma);
  const nBoxes = 3;
  const wIdeal = Math.sqrt((12 * sigma * sigma) / nBoxes + 1);
  let wl = Math.floor(wIdeal);
  if (wl % 2 === 0) wl--;
  const wu = wl + 2;
  const m = Math.round((12 * sigma * sigma - nBoxes * wl * wl - 4 * nBoxes * wl - 3 * nBoxes) / (-4 * wl - 4));
  let cur: ArrayLike<number> = input;
  for (let i = 0; i < nBoxes; i++) cur = boxBlur(cur, w, h, ((i < m ? wl : wu) - 1) / 2);
  return cur as Float32Array;
}

// ---------------------------------------------------------------------------
// Morphology: van Herk / Gil-Werman running max, O(1) per pixel for any radius.
// Erosion reuses the max filter on inverted values (x ^ 255 = 255 − x), applied while
// reading/writing, so there are no per-pixel branches.
// ---------------------------------------------------------------------------

function maxRows(src: Uint8Array, w: number, h: number, r: number, inv: number): Uint8Array {
  const out = new Uint8Array(w * h);
  const k = 2 * r + 1;
  const n = w + 2 * r;
  const buf = new Uint8Array(n); // padding stays 0 = identity for max
  const g = new Uint8Array(n);
  const hh = new Uint8Array(n);
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) buf[r + x] = src[row + x] ^ inv;
    for (let b = 0; b < n; b += k) {
      const e = Math.min(n, b + k);
      let m = 0;
      for (let i = b; i < e; i++) {
        const v = buf[i];
        if (v > m) m = v;
        g[i] = m;
      }
      m = 0;
      for (let i = e - 1; i >= b; i--) {
        const v = buf[i];
        if (v > m) m = v;
        hh[i] = m;
      }
    }
    const r2 = 2 * r;
    for (let x = 0; x < w; x++) {
      const a = hh[x];
      const c = g[x + r2];
      out[row + x] = (a > c ? a : c) ^ inv;
    }
  }
  return out;
}

function maxCols(src: Uint8Array, w: number, h: number, r: number, inv: number): Uint8Array {
  const k = 2 * r + 1;
  const H = h + 2 * r;
  const g = new Uint8Array(H * w);
  const hh = new Uint8Array(H * w);
  // padded row Y ↔ source row Y − r; rows outside the source are 0 (identity for max)
  for (let b = 0; b < H; b += k) {
    const e = Math.min(H, b + k);
    for (let Y = b; Y < e; Y++) {
      const sy = Y - r;
      const gb = Y * w;
      const inside = sy >= 0 && sy < h;
      const sb = sy * w;
      if (Y === b) {
        if (inside) for (let x = 0; x < w; x++) g[gb + x] = src[sb + x] ^ inv;
        // else stays 0
      } else {
        const pb = gb - w;
        if (inside) {
          for (let x = 0; x < w; x++) {
            const v = src[sb + x] ^ inv;
            const p = g[pb + x];
            g[gb + x] = v > p ? v : p;
          }
        } else g.copyWithin(gb, pb, gb);
      }
    }
    for (let Y = e - 1; Y >= b; Y--) {
      const sy = Y - r;
      const hb = Y * w;
      const inside = sy >= 0 && sy < h;
      const sb = sy * w;
      if (Y === e - 1) {
        if (inside) for (let x = 0; x < w; x++) hh[hb + x] = src[sb + x] ^ inv;
      } else {
        const nb = hb + w;
        if (inside) {
          for (let x = 0; x < w; x++) {
            const v = src[sb + x] ^ inv;
            const p = hh[nb + x];
            hh[hb + x] = v > p ? v : p;
          }
        } else hh.copyWithin(hb, nb, nb + w);
      }
    }
  }
  const out = new Uint8Array(w * h);
  const r2 = 2 * r * w;
  for (let y = 0; y < h; y++) {
    const ob = y * w;
    for (let x = 0; x < w; x++) {
      const a = hh[ob + x];
      const c = g[ob + r2 + x];
      out[ob + x] = (a > c ? a : c) ^ inv;
    }
  }
  return out;
}

function morph(src: Uint8Array, w: number, h: number, rx: number, ry: number, inv: number): Uint8Array {
  let cur = src;
  if (rx > 0) cur = maxRows(cur, w, h, rx, inv);
  if (ry > 0) cur = maxCols(cur, w, h, ry, inv);
  return cur === src ? src.slice() : cur;
}

/** Grayscale dilation over a (2rx+1) × (2ry+1) rectangle. Works on 0/1 masks too. */
export function maxFilter(src: Uint8Array, w: number, h: number, rx: number, ry = rx): Uint8Array {
  return morph(src, w, h, rx, ry, 0);
}
/** Grayscale erosion over a (2rx+1) × (2ry+1) rectangle. Works on 0/1 masks too (as 0/1). */
export function minFilter(src: Uint8Array, w: number, h: number, rx: number, ry = rx): Uint8Array {
  return morph(src, w, h, rx, ry, 255);
}

// ---------------------------------------------------------------------------
// Histograms & thresholds
// ---------------------------------------------------------------------------

export function histogram256(src: ArrayLike<number>, mask?: Uint8Array): Float64Array {
  const hist = new Float64Array(256);
  const n = src.length;
  if (mask) {
    for (let i = 0; i < n; i++) if (mask[i]) hist[src[i] | 0]++;
  } else {
    for (let i = 0; i < n; i++) hist[src[i] | 0]++;
  }
  return hist;
}

/** Otsu's threshold: values ≤ t form the dark class. */
export function otsuThreshold(hist: ArrayLike<number>): number {
  let total = 0;
  let sum = 0;
  for (let i = 0; i < 256; i++) {
    total += hist[i];
    sum += i * hist[i];
  }
  let wB = 0;
  let sumB = 0;
  let best = -1;
  let t = 127;
  for (let i = 0; i < 256; i++) {
    wB += hist[i];
    if (wB === 0) continue;
    const wF = total - wB;
    if (wF === 0) break;
    sumB += i * hist[i];
    const mB = sumB / wB;
    const mF = (sum - sumB) / wF;
    const v = wB * wF * (mB - mF) * (mB - mF);
    if (v > best) {
      best = v;
      t = i;
    }
  }
  return t;
}

/** Value at cumulative fraction p (0..1) of a 256-bin histogram. */
export function histPercentile(hist: ArrayLike<number>, p: number): number {
  let total = 0;
  for (let i = 0; i < 256; i++) total += hist[i];
  if (total === 0) return 0;
  const target = p * total;
  let acc = 0;
  for (let i = 0; i < 256; i++) {
    acc += hist[i];
    if (acc >= target) return i;
  }
  return 255;
}

/** Mean of histogram values in [lo, hi]. */
export function histMean(hist: ArrayLike<number>, lo = 0, hi = 255): number {
  let s = 0;
  let c = 0;
  for (let i = lo; i <= hi; i++) {
    s += i * hist[i];
    c += hist[i];
  }
  return c ? s / c : NaN;
}

export interface SauvolaOptions {
  /** Window size in pixels (default: max(w,h)/40, clamped to 15..151). */
  window?: number;
  /** Sensitivity k (default 0.25; higher = less ink). */
  k?: number;
  /** Dynamic range of the standard deviation (default 128). */
  r?: number;
}

/**
 * Sauvola adaptive threshold → mask (1 = ink, i.e. value ≤ T). Local mean/std are computed from
 * block sums (exact Σx, Σx² per b×b block) over a summed-area table of blocks, then the threshold
 * surface is interpolated bilinearly — O(pixels) time and tiny memory even for 12 MP pages.
 */
export function sauvolaMask(gray: Uint8Array, w: number, h: number, opts: SauvolaOptions = {}): Uint8Array {
  const win = opts.window ?? Math.min(151, Math.max(15, Math.round(Math.max(w, h) / 40)));
  const k = opts.k ?? 0.25;
  const R = opts.r ?? 128;
  const b = Math.max(1, Math.floor(win / 8));
  const gw = Math.ceil(w / b);
  const gh = Math.ceil(h / b);
  const s1 = new Float64Array(gw * gh);
  const s2 = new Float64Array(gw * gh);
  const cnt = new Float64Array(gw * gh);
  const colBlock = new Int32Array(w);
  for (let x = 0; x < w; x++) colBlock[x] = (x / b) | 0;
  for (let y = 0; y < h; y++) {
    const rb = ((y / b) | 0) * gw;
    const row = y * w;
    for (let x = 0; x < w; x++) {
      const v = gray[row + x];
      const bi = rb + colBlock[x];
      s1[bi] += v;
      s2[bi] += v * v;
      cnt[bi]++;
    }
  }
  const IW = gw + 1;
  const I1 = new Float64Array(IW * (gh + 1));
  const I2 = new Float64Array(IW * (gh + 1));
  const IC = new Float64Array(IW * (gh + 1));
  for (let y = 0; y < gh; y++) {
    let a1 = 0;
    let a2 = 0;
    let ac = 0;
    for (let x = 0; x < gw; x++) {
      const bi = y * gw + x;
      a1 += s1[bi];
      a2 += s2[bi];
      ac += cnt[bi];
      const ii = (y + 1) * IW + x + 1;
      I1[ii] = I1[ii - IW] + a1;
      I2[ii] = I2[ii - IW] + a2;
      IC[ii] = IC[ii - IW] + ac;
    }
  }
  const rb = Math.max(1, Math.round(win / (2 * b)));
  const T = new Float32Array(gw * gh);
  for (let by = 0; by < gh; by++) {
    const y0 = Math.max(0, by - rb);
    const y1 = Math.min(gh, by + rb + 1);
    for (let bx = 0; bx < gw; bx++) {
      const x0 = Math.max(0, bx - rb);
      const x1 = Math.min(gw, bx + rb + 1);
      const A = y0 * IW + x0;
      const B = y0 * IW + x1;
      const C = y1 * IW + x0;
      const D = y1 * IW + x1;
      const N = IC[D] - IC[B] - IC[C] + IC[A];
      const S1 = I1[D] - I1[B] - I1[C] + I1[A];
      const S2 = I2[D] - I2[B] - I2[C] + I2[A];
      const m = S1 / N;
      const v = S2 / N - m * m;
      const s = v > 0 ? Math.sqrt(v) : 0;
      T[by * gw + bx] = m * (1 + k * (s / R - 1));
    }
  }
  const out = new Uint8Array(w * h);
  const gx0 = new Int32Array(w);
  const gx1 = new Int32Array(w);
  const gfx = new Float32Array(w);
  for (let x = 0; x < w; x++) {
    let u = (x + 0.5) / b - 0.5;
    if (u < 0) u = 0;
    if (u > gw - 1) u = gw - 1;
    const i0 = Math.floor(u);
    gx0[x] = i0;
    gx1[x] = Math.min(gw - 1, i0 + 1);
    gfx[x] = u - i0;
  }
  const trow = new Float32Array(gw);
  for (let y = 0; y < h; y++) {
    let v = (y + 0.5) / b - 0.5;
    if (v < 0) v = 0;
    if (v > gh - 1) v = gh - 1;
    const j0 = Math.floor(v);
    const j1 = Math.min(gh - 1, j0 + 1);
    const fy = v - j0;
    for (let i = 0; i < gw; i++) trow[i] = T[j0 * gw + i] * (1 - fy) + T[j1 * gw + i] * fy;
    const row = y * w;
    for (let x = 0; x < w; x++) {
      const t = trow[gx0[x]] * (1 - gfx[x]) + trow[gx1[x]] * gfx[x];
      out[row + x] = gray[row + x] <= t ? 1 : 0;
    }
  }
  return out;
}
