/**
 * Metrics. Every output that keeps the page geometry is compared with an "ideal" image: the
 * ground-truth target resampled into the output's own pixel grid through the exact geometric
 * chain (output px → working image → scene → document), so detection errors do not need any
 * image registration and resolution is compared like for like.
 */
import type { GroundTruth } from "./gt.ts";
import type { Img } from "./img.ts";
import { buildMips, buildMips1, type Mip, type Mip1, sample1, sampleTex } from "./mips.ts";

export interface DocResources {
  gt: GroundTruth;
  target: Mip[];
  masks: Record<string, Mip1[]>;
  extra: Record<string, Mip[]>;
}

export function docResources(gt: GroundTruth): DocResources {
  const masks: Record<string, Mip1[]> = {};
  for (const [k, m] of Object.entries(gt.masks)) masks[k] = buildMips1(m.data, m.width, m.height, 1 / 255);
  const extra: Record<string, Mip[]> = {};
  for (const [k, e] of Object.entries(gt.extra)) extra[k] = buildMips(e);
  return { gt, target: buildMips(gt.target), masks, extra };
}

export interface Ideal {
  w: number;
  h: number;
  valid: Uint8Array;
  r: Float32Array;
  g: Float32Array;
  b: Float32Array;
  luma: Float32Array;
  masks: Record<string, Float32Array>;
  /** Paper pixels well away from any ink. */
  bg: Uint8Array;
  /** Union of all layers (any ink), dilated. */
  inkNear: Uint8Array;
  paperLuma: number;
  /** Fraction of the output that lies outside the document (background included by the crop). */
  outsideFrac: number;
  /** Fraction of the document area that is missing from the output (cut off). */
  coverage: number;
}

/** map(x, y) for pixel centres → writes doc px into uv[0..1]; returns false if unmapped. */
export type Mapper = (x: number, y: number, uv: Float64Array) => boolean;

function dilate(src: Uint8Array, w: number, h: number, r: number): Uint8Array {
  if (r <= 0) return src.slice();
  const tmp = new Uint8Array(w * h);
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    const row = y * w;
    let last = -1e9;
    for (let x = 0; x < w; x++) {
      if (src[row + x]) last = x;
      if (x - last <= r) tmp[row + x] = 1;
    }
    last = 1e9;
    for (let x = w - 1; x >= 0; x--) {
      if (src[row + x]) last = x;
      if (last - x <= r) tmp[row + x] = 1;
    }
  }
  for (let x = 0; x < w; x++) {
    let last = -1e9;
    for (let y = 0; y < h; y++) {
      if (tmp[y * w + x]) last = y;
      if (y - last <= r) out[y * w + x] = 1;
    }
    last = 1e9;
    for (let y = h - 1; y >= 0; y--) {
      if (tmp[y * w + x]) last = y;
      if (last - y <= r) out[y * w + x] = 1;
    }
  }
  return out;
}

export function buildIdeal(res: DocResources, w: number, h: number, map: Mapper, opts: { extra?: string; docArea?: number } = {}): Ideal {
  const n = w * h;
  const U = new Float32Array(n).fill(NaN);
  const V = new Float32Array(n).fill(NaN);
  const uv = new Float64Array(2);
  const Wd = res.gt.target.width;
  const Hd = res.gt.target.height;
  let inside = 0;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (!map(x + 0.5, y + 0.5, uv)) continue;
      const i = y * w + x;
      U[i] = uv[0];
      V[i] = uv[1];
    }
  }
  const valid = new Uint8Array(n);
  const r = new Float32Array(n);
  const g = new Float32Array(n);
  const b = new Float32Array(n);
  const luma = new Float32Array(n);
  const layers = Object.keys(res.masks);
  const masks: Record<string, Float32Array> = {};
  for (const l of layers) masks[l] = new Float32Array(n);
  const tex = opts.extra ? res.extra[opts.extra] : res.target;
  const smp = new Float32Array(4);
  let docPixels = 0;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const u = U[i];
      const v = V[i];
      if (Number.isNaN(u) || u < 0 || v < 0 || u >= Wd || v >= Hd) continue;
      const iu = x + 1 < w && !Number.isNaN(U[i + 1]) ? i + 1 : x > 0 ? i - 1 : i;
      const iv = y + 1 < h && !Number.isNaN(U[i + w]) ? i + w : y > 0 ? i - w : i;
      let rho = Math.max(Math.hypot(U[iu] - u, V[iu] - v), Math.hypot(U[iv] - u, V[iv] - v));
      if (!Number.isFinite(rho) || rho <= 0) rho = 1;
      sampleTex(tex, u, v, rho, smp);
      const a = smp[3] / 255;
      if (a < 0.5) continue; // transparent card corner
      valid[i] = 1;
      inside++;
      docPixels += 1;
      const rr = smp[0] / a;
      const gg = smp[1] / a;
      const bb = smp[2] / a;
      r[i] = rr;
      g[i] = gg;
      b[i] = bb;
      luma[i] = 0.299 * rr + 0.587 * gg + 0.114 * bb;
      for (const l of layers) masks[l][i] = sample1(res.masks[l], u, v, rho);
    }
  }
  const paper = res.gt.spec.paper;
  const paperLuma = 0.299 * paper[0] + 0.587 * paper[1] + 0.114 * paper[2];
  const any = new Uint8Array(n);
  for (const l of layers) {
    const m = masks[l];
    for (let i = 0; i < n; i++) if (m[i] > 0.03) any[i] = 1;
  }
  const near = dilate(any, w, h, Math.max(2, Math.round(Math.max(w, h) / 600)));
  // Background statistics skip a thin band along the page outline (image border and any
  // off-document area): a detected quad 1–2 px outside the paper turns the table into a
  // black dash there, which is cropping, not paper noise.
  const band = Math.max(3, Math.round(0.005 * Math.max(w, h)));
  const outside = new Uint8Array(n);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (!valid[i] || x === 0 || y === 0 || x === w - 1 || y === h - 1) outside[i] = 1;
    }
  }
  const edge = dilate(outside, w, h, band);
  const bg = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    if (!valid[i] || near[i] || edge[i]) continue;
    if (Math.abs(luma[i] - paperLuma) > 7) continue;
    bg[i] = 1;
  }
  // coverage of the doc: expected doc pixel count ~ opts.docArea (output px), else from bbox
  const coverage = opts.docArea ? Math.min(1, docPixels / opts.docArea) : NaN;
  return { w, h, valid, r, g, b, luma, masks, bg, inkNear: near, paperLuma, outsideFrac: 1 - inside / n, coverage };
}

// ---------------------------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------------------------

function lumaOf(img: Img): Float32Array {
  const n = img.width * img.height;
  const o = new Float32Array(n);
  const d = img.data;
  for (let i = 0, p = 0; i < n; i++, p += 4) o[i] = 0.299 * d[p] + 0.587 * d[p + 1] + 0.114 * d[p + 2];
  return o;
}

function gauss(src: Float32Array, w: number, h: number, sigma: number): Float32Array {
  const r = Math.max(1, Math.ceil(sigma * 3));
  const k = new Float32Array(2 * r + 1);
  let s = 0;
  for (let i = -r; i <= r; i++) {
    k[i + r] = Math.exp((-i * i) / (2 * sigma * sigma));
    s += k[i + r];
  }
  for (let i = 0; i < k.length; i++) k[i] /= s;
  const tmp = new Float32Array(w * h);
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      let acc = 0;
      for (let i = -r; i <= r; i++) {
        let xx = x + i;
        xx = xx < 0 ? 0 : xx >= w ? w - 1 : xx;
        acc += src[row + xx] * k[i + r];
      }
      tmp[row + x] = acc;
    }
  }
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let acc = 0;
      for (let i = -r; i <= r; i++) {
        let yy = y + i;
        yy = yy < 0 ? 0 : yy >= h ? h - 1 : yy;
        acc += tmp[yy * w + x] * k[i + r];
      }
      out[y * w + x] = acc;
    }
  }
  return out;
}

/** Mean SSIM (Gaussian σ = 1.5) over pixels where `mask` is set. */
export function ssim(a: Float32Array, b: Float32Array, w: number, h: number, mask: Uint8Array): number {
  const n = w * h;
  const aa = new Float32Array(n);
  const bb = new Float32Array(n);
  const ab = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    aa[i] = a[i] * a[i];
    bb[i] = b[i] * b[i];
    ab[i] = a[i] * b[i];
  }
  const ma = gauss(a, w, h, 1.5);
  const mb = gauss(b, w, h, 1.5);
  const saa = gauss(aa, w, h, 1.5);
  const sbb = gauss(bb, w, h, 1.5);
  const sab = gauss(ab, w, h, 1.5);
  const C1 = (0.01 * 255) ** 2;
  const C2 = (0.03 * 255) ** 2;
  let s = 0;
  let c = 0;
  for (let i = 0; i < n; i++) {
    if (!mask[i]) continue;
    const va = saa[i] - ma[i] * ma[i];
    const vb = sbb[i] - mb[i] * mb[i];
    const cov = sab[i] - ma[i] * mb[i];
    s += ((2 * ma[i] * mb[i] + C1) * (2 * cov + C2)) / ((ma[i] * ma[i] + mb[i] * mb[i] + C1) * (va + vb + C2));
    c++;
  }
  return c ? s / c : NaN;
}

function chromaOf(d: Uint8ClampedArray, p: number): [number, number] {
  const r = d[p];
  const g = d[p + 1];
  const b = d[p + 2];
  return [-0.168736 * r - 0.331264 * g + 0.5 * b, 0.5 * r - 0.418688 * g - 0.081312 * b];
}

/** Block means of the output luma over GT-background pixels (shading residual / local paper level). */
function blockGrid(lum: Float32Array, bg: Uint8Array, w: number, h: number): { bs: number; gw: number; gh: number; mean: Float32Array; ok: Uint8Array } {
  const bs = Math.max(8, Math.round(Math.min(w, h) / 24));
  const gw = Math.ceil(w / bs);
  const gh = Math.ceil(h / bs);
  const sum = new Float64Array(gw * gh);
  const cnt = new Float64Array(gw * gh);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (!bg[i]) continue;
      const k = ((y / bs) | 0) * gw + ((x / bs) | 0);
      sum[k] += lum[i];
      cnt[k]++;
    }
  }
  const mean = new Float32Array(gw * gh);
  const ok = new Uint8Array(gw * gh);
  for (let k = 0; k < gw * gh; k++) {
    if (cnt[k] >= 0.35 * bs * bs) {
      mean[k] = sum[k] / cnt[k];
      ok[k] = 1;
    }
  }
  return { bs, gw, gh, mean, ok };
}

function localBg(grid: ReturnType<typeof blockGrid>, x: number, y: number, fallback: number): number {
  const gx = Math.min(grid.gw - 1, (x / grid.bs) | 0);
  const gy = Math.min(grid.gh - 1, (y / grid.bs) | 0);
  // nearest valid block in a small neighbourhood
  for (let r = 0; r <= 3; r++) {
    let s = 0;
    let c = 0;
    for (let yy = gy - r; yy <= gy + r; yy++) {
      if (yy < 0 || yy >= grid.gh) continue;
      for (let xx = gx - r; xx <= gx + r; xx++) {
        if (xx < 0 || xx >= grid.gw) continue;
        const k = yy * grid.gw + xx;
        if (grid.ok[k]) {
          s += grid.mean[k];
          c++;
        }
      }
    }
    if (c) return s / c;
  }
  return fallback;
}

export type Metrics = Record<string, number>;

export interface EvalCfg {
  /** Legibility groups: name → layers (keys become `${name}Contrast`, `${name}Dark`, …). */
  text: Record<string, string[]>;
  stamp?: string;
  /** Coloured-ink layers (pens, markers): chroma retention over strongly coloured ideal pixels. */
  color?: string[];
}

/** Generic page metrics. `out` must have the ideal's size. */
export function evalImage(out: Img, ideal: Ideal, cfg: EvalCfg): Metrics {
  const { w, h } = ideal;
  if (out.width !== w || out.height !== h) throw new Error(`evalImage: size mismatch ${out.width}×${out.height} vs ${w}×${h}`);
  const n = w * h;
  const L = lumaOf(out);
  const d = out.data;
  const m: Metrics = {};
  m.ssim = ssim(L, ideal.luma, w, h, ideal.valid);
  let se = 0;
  let c = 0;
  for (let i = 0; i < n; i++) {
    if (!ideal.valid[i]) continue;
    const e = L[i] - ideal.luma[i];
    se += e * e;
    c++;
  }
  m.psnr = c ? 10 * Math.log10((255 * 255) / Math.max(1e-6, se / c)) : NaN;
  // background
  let bs = 0;
  let bss = 0;
  let bc = 0;
  let white = 0;
  let cb = 0;
  let cr = 0;
  let icb = 0;
  let icr = 0;
  for (let i = 0; i < n; i++) {
    if (!ideal.bg[i]) continue;
    const v = L[i];
    bs += v;
    bss += v * v;
    bc++;
    if (v >= 250) white++;
    const [ccb, ccr] = chromaOf(d, i * 4);
    cb += ccb;
    cr += ccr;
    icb += -0.168736 * ideal.r[i] - 0.331264 * ideal.g[i] + 0.5 * ideal.b[i];
    icr += 0.5 * ideal.r[i] - 0.418688 * ideal.g[i] - 0.081312 * ideal.b[i];
  }
  const bgMean = bc ? bs / bc : NaN;
  m.bgMean = bgMean;
  m.bgStd = bc ? Math.sqrt(Math.max(0, bss / bc - bgMean * bgMean)) : NaN;
  m.bgWhite = bc ? white / bc : NaN;
  m.castCb = bc ? cb / bc : NaN;
  m.castCr = bc ? cr / bc : NaN;
  // From the colour the paper has, and from no colour at all: cream paper may come out white.
  m.castErr = bc ? Math.hypot((cb - icb) / bc, (cr - icr) / bc) : NaN;
  m.castWhite = bc ? Math.hypot(cb / bc, cr / bc) : NaN;
  const grid = blockGrid(L, ideal.bg, w, h);
  {
    const vals: number[] = [];
    for (let k = 0; k < grid.mean.length; k++) if (grid.ok[k]) vals.push(grid.mean[k]);
    if (vals.length >= 4) {
      const mu = vals.reduce((a, b) => a + b, 0) / vals.length;
      m.shadowStd = Math.sqrt(vals.reduce((a, b) => a + (b - mu) ** 2, 0) / vals.length);
      vals.sort((a, b) => a - b);
      m.shadowRange = vals[Math.floor(vals.length * 0.98)] - vals[Math.floor(vals.length * 0.02)];
    }
  }
  // text legibility, per group (e.g. text = printed text, carbon = carbon copy, mrz = MRZ)
  for (const [group, layers] of Object.entries(cfg.text)) {
    const tl = layers.filter((t) => ideal.masks[t]);
    if (!tl.length) continue;
    let ts = 0;
    let tc = 0;
    let tis = 0;
    let strong = 0;
    let dark = 0;
    let contrastOut = 0;
    let contrastIdeal = 0;
    for (let i = 0; i < n; i++) {
      if (!ideal.valid[i]) continue;
      let cov = 0;
      for (const t of tl) cov = Math.max(cov, ideal.masks[t][i]);
      if (cov < 0.5) continue;
      ts += L[i];
      tis += ideal.luma[i];
      tc++;
      if (cov >= 0.75) {
        strong++;
        if (L[i] < 128) dark++;
      }
      const lb = localBg(grid, i % w, (i / w) | 0, bgMean);
      contrastOut += lb - L[i];
      contrastIdeal += ideal.paperLuma - ideal.luma[i];
    }
    m[`${group}Contrast`] = tc ? (bgMean - ts / tc) / 255 : NaN;
    m[`${group}ContrastIdeal`] = tc ? (ideal.paperLuma - tis / tc) / 255 : NaN;
    m[`${group}ContrastRatio`] = tc && contrastIdeal > 0 ? contrastOut / contrastIdeal : NaN;
    m[`${group}Dark`] = strong ? dark / strong : NaN;
    // glyph shape fidelity: F1 of "ink" pixels (below their own local paper by 40 % of the mean stroke
    // contrast) near this group's strokes, divided by the same F1 of the ideal itself → 1.0 = strokes
    // as complete and as thin as the ideal; broken (over-thresholded) or bloated / faded strokes score
    // lower. Writing that comes out darker than the original (faint carbon text) is measured by its
    // own contrast: by the original's, every soft rim would count as ink ("ShapeFixed", the rule
    // until 24 December, kept for comparison).
    if (tc) {
      const thr = Math.max(12, (0.4 * contrastIdeal) / tc);
      const thrOut = Math.max(thr, (0.4 * contrastOut) / tc);
      const any = new Uint8Array(n);
      for (let i = 0; i < n; i++) {
        let cov = 0;
        for (const t of tl) cov = Math.max(cov, ideal.masks[t][i]);
        if (cov > 0.03) any[i] = 1;
      }
      const near = dilate(any, w, h, 2);
      let tp = 0;
      let fp = 0;
      let fn = 0;
      let tpFixed = 0;
      let fpFixed = 0;
      let fnFixed = 0;
      let itp = 0;
      let ifp = 0;
      let ifn = 0;
      const others = Object.keys(ideal.masks)
        .filter((l) => !tl.includes(l))
        .map((l) => ideal.masks[l]);
      for (let i = 0; i < n; i++) {
        if (!near[i] || !ideal.valid[i]) continue;
        // other layers' ink (e.g. print under a carbon stroke) is not judged
        let other = 0;
        for (const om of others) if (om[i] > other) other = om[i];
        if (other > 0.1) continue;
        let cov = 0;
        for (const t of tl) cov = Math.max(cov, ideal.masks[t][i]);
        const gtInk = cov >= 0.5;
        const lb = localBg(grid, i % w, (i / w) | 0, bgMean);
        const outInk = lb - L[i] >= thrOut;
        const outFixed = lb - L[i] >= thr;
        const idInk = ideal.paperLuma - ideal.luma[i] >= thr;
        if (gtInk && outInk) tp++;
        else if (outInk) fp++;
        else if (gtInk) fn++;
        if (gtInk && outFixed) tpFixed++;
        else if (outFixed) fpFixed++;
        else if (gtInk) fnFixed++;
        if (gtInk && idInk) itp++;
        else if (idInk) ifp++;
        else if (gtInk) ifn++;
      }
      const f1 = (2 * tp) / Math.max(1, 2 * tp + fp + fn);
      const if1 = (2 * itp) / Math.max(1, 2 * itp + ifp + ifn);
      m[`${group}F1`] = f1;
      m[`${group}Shape`] = if1 > 0 ? f1 / if1 : NaN;
      m[`${group}ShapeFixed`] = if1 > 0 ? (2 * tpFixed) / Math.max(1, 2 * tpFixed + fpFixed + fnFixed) / if1 : NaN;
    }
  }
  // stamp colour
  if (cfg.stamp && ideal.masks[cfg.stamp]) {
    const sm = ideal.masks[cfg.stamp];
    const pm = ideal.masks.print;
    let sc = 0;
    let oc = 0;
    let ic = 0;
    let ox = 0;
    let oy = 0;
    let ix = 0;
    let iy = 0;
    let dark = 0;
    for (let i = 0; i < n; i++) {
      if (!ideal.valid[i] || sm[i] < 0.6 || (pm && pm[i] > 0.1)) continue;
      const [ccb, ccr] = chromaOf(d, i * 4);
      const icb2 = -0.168736 * ideal.r[i] - 0.331264 * ideal.g[i] + 0.5 * ideal.b[i];
      const icr2 = 0.5 * ideal.r[i] - 0.418688 * ideal.g[i] - 0.081312 * ideal.b[i];
      oc += Math.hypot(ccb, ccr);
      ic += Math.hypot(icb2, icr2);
      ox += ccb;
      oy += ccr;
      ix += icb2;
      iy += icr2;
      if (L[i] < 170) dark++;
      sc++;
    }
    if (sc > 20) {
      m.stampChroma = oc / sc;
      m.stampChromaIdeal = ic / sc;
      m.stampRetention = oc / Math.max(1e-6, ic);
      const ho = Math.atan2(oy, ox);
      const hi = Math.atan2(iy, ix);
      let dh = Math.abs(ho - hi) * (180 / Math.PI);
      if (dh > 180) dh = 360 - dh;
      m.stampHueErr = dh;
      m.stampDark = dark / sc;
    }
  }
  // coloured ink (blue pen, markers): does the output keep the colour?
  if (cfg.color?.length) {
    const cl = cfg.color.filter((t) => ideal.masks[t]);
    let oc = 0;
    let ic = 0;
    let ox = 0;
    let oy = 0;
    let ix = 0;
    let iy = 0;
    let cc = 0;
    for (let i = 0; i < n; i++) {
      if (!ideal.valid[i]) continue;
      let cov = 0;
      for (const t of cl) cov = Math.max(cov, ideal.masks[t][i]);
      if (cov < 0.6) continue;
      const icb2 = -0.168736 * ideal.r[i] - 0.331264 * ideal.g[i] + 0.5 * ideal.b[i];
      const icr2 = 0.5 * ideal.r[i] - 0.418688 * ideal.g[i] - 0.081312 * ideal.b[i];
      if (Math.hypot(icb2, icr2) < 25) continue;
      const [ccb, ccr] = chromaOf(d, i * 4);
      oc += Math.hypot(ccb, ccr);
      ic += Math.hypot(icb2, icr2);
      ox += ccb;
      oy += ccr;
      ix += icb2;
      iy += icr2;
      cc++;
    }
    if (cc > 20) {
      m.colorRetention = oc / Math.max(1e-6, ic);
      let dh = Math.abs(Math.atan2(oy, ox) - Math.atan2(iy, ix)) * (180 / Math.PI);
      if (dh > 180) dh = 360 - dh;
      m.colorHueErr = dh;
    }
  }
  // sharpness: gradient energy at strong ideal edges
  {
    let og = 0;
    let ig = 0;
    let cnt = 0;
    const gi = new Float32Array(n);
    let maxG = 0;
    for (let y = 1; y < h - 1; y++) {
      for (let x = 1; x < w - 1; x++) {
        const i = y * w + x;
        if (!ideal.valid[i]) continue;
        const gx = ideal.luma[i + 1] - ideal.luma[i - 1];
        const gy = ideal.luma[i + w] - ideal.luma[i - w];
        gi[i] = Math.hypot(gx, gy);
        if (gi[i] > maxG) maxG = gi[i];
      }
    }
    const thr = 0.35 * maxG;
    for (let y = 1; y < h - 1; y++) {
      for (let x = 1; x < w - 1; x++) {
        const i = y * w + x;
        if (gi[i] < thr) continue;
        og += Math.hypot(L[i + 1] - L[i - 1], L[i + w] - L[i - w]);
        ig += gi[i];
        cnt++;
      }
    }
    if (cnt > 50) m.edgeRatio = og / Math.max(1e-6, ig);
  }
  // binarization F-measure (DIBCO style) vs the ideal's ink
  {
    let bin = 0;
    for (let i = 0; i < n; i++) if (L[i] < 40 || L[i] > 215) bin++;
    m.binaryFrac = bin / n;
    let tp = 0;
    let fp = 0;
    let fn = 0;
    // ideal ink threshold: midway between paper and the darkest 1% of the ideal
    const hist = new Float64Array(256);
    for (let i = 0; i < n; i++) if (ideal.valid[i]) hist[Math.max(0, Math.min(255, Math.round(ideal.luma[i])))]++;
    let acc = 0;
    let dark1 = 0;
    for (let v = 0; v < 256; v++) {
      acc += hist[v];
      if (acc >= 0.01 * c) {
        dark1 = v;
        break;
      }
    }
    const thr = (ideal.paperLuma + dark1) / 2;
    for (let i = 0; i < n; i++) {
      if (!ideal.valid[i]) continue;
      const gtInk = ideal.luma[i] < thr;
      const outInk = L[i] < 128;
      if (gtInk && outInk) tp++;
      else if (!gtInk && outInk) fp++;
      else if (gtInk && !outInk) fn++;
    }
    const p = tp / Math.max(1, tp + fp);
    const r = tp / Math.max(1, tp + fn);
    m.inkF = p + r > 0 ? (2 * p * r) / (p + r) : 0;
    m.inkPrecision = p;
    m.inkRecall = r;
  }
  m.outsideFrac = ideal.outsideFrac;
  return m;
}

/** Removal metrics for one handwriting/ink layer (exam, notes, show-through, ghosting). */
export function layerResidual(out: Img, ideal: Ideal, layer: string, protect: string[]): Metrics {
  const { w, h } = ideal;
  const n = w * h;
  const L = lumaOf(out);
  const d = out.data;
  const lm = ideal.masks[layer];
  if (!lm) return {};
  const prot = new Uint8Array(n);
  for (const p of protect) {
    const pm = ideal.masks[p];
    if (!pm) continue;
    for (let i = 0; i < n; i++) if (pm[i] > 0.05) prot[i] = 1;
  }
  const protNear = dilate(prot, w, h, 2);
  const grid = blockGrid(L, ideal.bg, w, h);
  let fallback = 0;
  let fc = 0;
  for (let i = 0; i < n; i++)
    if (ideal.bg[i]) {
      fallback += L[i];
      fc++;
    }
  fallback = fc ? fallback / fc : 255;
  let cnt = 0;
  let removed = 0;
  let ghost = 0;
  let keptContrast = 0;
  let idealContrast = 0;
  for (let i = 0; i < n; i++) {
    if (!ideal.valid[i] || lm[i] < 0.5 || protNear[i]) continue;
    const x = i % w;
    const y = (i / w) | 0;
    const lb = localBg(grid, x, y, fallback);
    const [cb, cr] = chromaOf(d, i * 4);
    const diff = lb - L[i];
    if (diff < 18 && Math.hypot(cb, cr) < 14) removed++;
    ghost += Math.max(0, diff);
    keptContrast += diff;
    idealContrast += ideal.paperLuma - ideal.luma[i];
    cnt++;
  }
  if (!cnt) return {};
  return {
    pixels: cnt,
    removed: removed / cnt,
    ghost: ghost / cnt,
    keptRatio: idealContrast > 0 ? keptContrast / idealContrast : NaN,
  };
}

/** Print damage: strong print pixels (away from handwriting) that lost most of their contrast. */
export function printDamage(out: Img, ideal: Ideal, exclude: string[]): Metrics {
  const { w, h } = ideal;
  const n = w * h;
  const L = lumaOf(out);
  const pm = ideal.masks.print;
  if (!pm) return {};
  const ex = new Uint8Array(n);
  for (const e of exclude) {
    const em = ideal.masks[e];
    if (!em) continue;
    for (let i = 0; i < n; i++) if (em[i] > 0.05) ex[i] = 1;
  }
  const exNear = dilate(ex, w, h, 2);
  const grid = blockGrid(L, ideal.bg, w, h);
  let cnt = 0;
  let lost = 0;
  for (let i = 0; i < n; i++) {
    if (!ideal.valid[i] || pm[i] < 0.75 || exNear[i]) continue;
    const lb = localBg(grid, i % w, (i / w) | 0, 255);
    const idealC = ideal.paperLuma - ideal.luma[i];
    if (lb - L[i] < 0.35 * idealC) lost++;
    cnt++;
  }
  return cnt ? { printPixels: cnt, printLost: lost / cnt } : {};
}

/**
 * How clean a region looks (e.g. where a finger was): over region pixels whose ideal is plain
 * paper, mean |output − local paper level| and the fraction within ±12 levels of it.
 */
export function regionResidual(out: Img, ideal: Ideal, region: Uint8Array): Metrics {
  const { w, h } = ideal;
  const n = w * h;
  const L = lumaOf(out);
  const grid = blockGrid(L, ideal.bg, w, h);
  let fallback = 0;
  let fc = 0;
  for (let i = 0; i < n; i++)
    if (ideal.bg[i]) {
      fallback += L[i];
      fc++;
    }
  fallback = fc ? fallback / fc : 255;
  let c = 0;
  let s = 0;
  let clean = 0;
  for (let i = 0; i < n; i++) {
    if (!region[i] || !ideal.valid[i] || ideal.inkNear[i]) continue;
    const lb = localBg(grid, i % w, (i / w) | 0, fallback);
    const d = Math.abs(L[i] - lb);
    s += d;
    if (d <= 12) clean++;
    c++;
  }
  return c > 50 ? { regionPixels: c, regionDiff: s / c, regionClean: clean / c } : {};
}

/** Periodic / high-frequency residue on the paper (moiré, noise): DoG band energy + chroma RMS. */
export function moireMetrics(out: Img, ideal: Ideal): Metrics {
  const { w, h } = ideal;
  const n = w * h;
  const L = lumaOf(out);
  const g1 = gauss(L, w, h, 0.7);
  const g2 = gauss(L, w, h, 3.5);
  const bgE = dilate(
    (() => {
      const nb = new Uint8Array(n);
      for (let i = 0; i < n; i++) nb[i] = ideal.bg[i] ? 0 : 1;
      return nb;
    })(),
    w,
    h,
    3,
  );
  let e = 0;
  let c = 0;
  let cs = 0;
  let mcb = 0;
  let mcr = 0;
  const d = out.data;
  for (let i = 0; i < n; i++) {
    if (bgE[i]) continue;
    const v = g1[i] - g2[i];
    e += v * v;
    const [cb, cr] = chromaOf(d, i * 4);
    mcb += cb;
    mcr += cr;
    c++;
  }
  if (c < 100) return {};
  mcb /= c;
  mcr /= c;
  for (let i = 0; i < n; i++) {
    if (bgE[i]) continue;
    const [cb, cr] = chromaOf(d, i * 4);
    cs += (cb - mcb) ** 2 + (cr - mcr) ** 2;
  }
  return { bandRms: Math.sqrt(e / c), chromaRms: Math.sqrt(cs / c) };
}

// ---------------------------------------------------------------------------------------------
// text-line straightness (image based; works for any geometry, e.g. dewarped outputs)
// ---------------------------------------------------------------------------------------------

export function lineStraightness(out: Img): Metrics {
  const w = out.width;
  const h = out.height;
  const n = w * h;
  const L = lumaOf(out);
  const mean = gauss(L, w, h, Math.max(4, Math.min(w, h) / 80));
  const ink = new Uint8Array(n);
  for (let i = 0; i < n; i++) ink[i] = L[i] < mean[i] - 22 ? 1 : 0;
  // horizontal smearing (RLSA)
  const gap = Math.max(4, Math.round(w * 0.018));
  const sm = new Uint8Array(n);
  for (let y = 0; y < h; y++) {
    let last = -1e9;
    const row = y * w;
    for (let x = 0; x < w; x++) {
      if (ink[row + x]) {
        if (x - last <= gap && last >= 0) for (let k = last + 1; k < x; k++) sm[row + k] = 1;
        sm[row + x] = 1;
        last = x;
      }
    }
  }
  // connected components (4-neighbour, union-find)
  const lab = new Int32Array(n);
  const parent: number[] = [0];
  const find = (a: number): number => {
    while (parent[a] !== a) {
      parent[a] = parent[parent[a]];
      a = parent[a];
    }
    return a;
  };
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (!sm[i]) continue;
      const l1 = x > 0 ? lab[i - 1] : 0;
      const l2 = y > 0 ? lab[i - w] : 0;
      if (!l1 && !l2) {
        parent.push(parent.length);
        lab[i] = parent.length - 1;
      } else if (l1 && l2) {
        const a = find(l1);
        const b = find(l2);
        lab[i] = Math.min(a, b);
        if (a !== b) parent[Math.max(a, b)] = Math.min(a, b);
      } else lab[i] = l1 || l2;
    }
  }
  const nl = parent.length;
  const minX = new Int32Array(nl).fill(1e9);
  const maxX = new Int32Array(nl).fill(-1);
  const minY = new Int32Array(nl).fill(1e9);
  const maxY = new Int32Array(nl).fill(-1);
  for (let i = 0; i < n; i++) {
    if (!lab[i]) continue;
    const l = find(lab[i]);
    lab[i] = l;
    const x = i % w;
    const y = (i / w) | 0;
    if (x < minX[l]) minX[l] = x;
    if (x > maxX[l]) maxX[l] = x;
    if (y < minY[l]) minY[l] = y;
    if (y > maxY[l]) maxY[l] = y;
  }
  const lines: number[] = [];
  for (let l = 1; l < nl; l++) {
    if (find(l) !== l || maxX[l] < 0) continue;
    const bw = maxX[l] - minX[l] + 1;
    const bh = maxY[l] - minY[l] + 1;
    if (bw >= 0.22 * w && bh <= 0.08 * h && bh >= 3) lines.push(l);
  }
  if (lines.length < 3) return { lines: lines.length };
  const rms: number[] = [];
  const rel: number[] = [];
  const heights: number[] = [];
  const slopes: number[] = [];
  const bows: number[] = [];
  for (const l of lines) {
    const bins = 40;
    const bw = maxX[l] - minX[l] + 1;
    const sy = new Float64Array(bins);
    const sc = new Float64Array(bins);
    for (let y = minY[l]; y <= maxY[l]; y++) {
      for (let x = minX[l]; x <= maxX[l]; x++) {
        const i = y * w + x;
        if (lab[i] !== l || !ink[i]) continue;
        const b = Math.min(bins - 1, (((x - minX[l]) / bw) * bins) | 0);
        sy[b] += y;
        sc[b]++;
      }
    }
    const xs: number[] = [];
    const ys: number[] = [];
    for (let b = 0; b < bins; b++)
      if (sc[b] >= 3) {
        xs.push(minX[l] + ((b + 0.5) / bins) * bw);
        ys.push(sy[b] / sc[b]);
      }
    if (xs.length < 8) continue;
    const mx = xs.reduce((a, b) => a + b, 0) / xs.length;
    const my = ys.reduce((a, b) => a + b, 0) / ys.length;
    let sxx = 0;
    let sxy = 0;
    for (let k = 0; k < xs.length; k++) {
      sxx += (xs[k] - mx) ** 2;
      sxy += (xs[k] - mx) * (ys[k] - my);
    }
    const a = sxy / Math.max(1e-9, sxx);
    let e = 0;
    for (let k = 0; k < xs.length; k++) e += (ys[k] - my - a * (xs[k] - mx)) ** 2;
    const r = Math.sqrt(e / xs.length);
    const lh = maxY[l] - minY[l] + 1 - Math.abs(a) * bw;
    // quadratic fit y = c0 + c1·t + c2·t² (t = x − mx, scaled) → sagitta |c2|·(half width)²
    {
      const sc = bw / 2;
      let s0 = 0, s1 = 0, s2 = 0, s3 = 0, s4 = 0, r0 = 0, r1 = 0, r2 = 0;
      for (let k = 0; k < xs.length; k++) {
        const t = (xs[k] - mx) / sc;
        const yy = ys[k] - my;
        s0 += 1;
        s1 += t;
        s2 += t * t;
        s3 += t * t * t;
        s4 += t * t * t * t;
        r0 += yy;
        r1 += t * yy;
        r2 += t * t * yy;
      }
      // solve [[s0,s1,s2],[s1,s2,s3],[s2,s3,s4]] c = r (Cramer)
      const det = s0 * (s2 * s4 - s3 * s3) - s1 * (s1 * s4 - s3 * s2) + s2 * (s1 * s3 - s2 * s2);
      if (Math.abs(det) > 1e-9) {
        const c2 = (s0 * (s2 * r2 - r1 * s3) - s1 * (s1 * r2 - r1 * s2) + r0 * (s1 * s3 - s2 * s2)) / det;
        bows.push(Math.abs(c2) / Math.max(3, lh));
      }
    }
    rms.push(r);
    heights.push(Math.max(3, lh));
    rel.push(r / Math.max(3, lh));
    slopes.push((Math.atan(a) * 180) / Math.PI);
  }
  if (!rms.length) return { lines: 0 };
  const med = (v: number[]) => v.slice().sort((p, q) => p - q)[Math.floor(v.length / 2)];
  const mu = slopes.reduce((p, q) => p + q, 0) / slopes.length;
  return {
    lines: rms.length,
    rmsPx: rms.reduce((p, q) => p + q, 0) / rms.length,
    straightRel: rel.reduce((p, q) => p + q, 0) / rel.length,
    straightRelMax: Math.max(...rel),
    lineHeight: med(heights),
    /** Line bow: sagitta of a quadratic fit to the line's centre (in line heights), median / 90th pct over lines. */
    bow: bows.length ? med(bows) : NaN,
    bowP90: bows.length ? bows.slice().sort((p, q) => p - q)[Math.floor(bows.length * 0.9)] : NaN,
    slopeStdDeg: Math.sqrt(slopes.reduce((p, q) => p + (q - mu) ** 2, 0) / slopes.length),
  };
}

/**
 * Image-only paper uniformity (for outputs without a geometric ground truth, e.g. dewarped pages):
 * per block the 90th-percentile luma (≈ paper level, text is the dark minority) → mean / std /
 * 2–98 % range across blocks.
 */
export function paperUniformity(img: Img, border = 0.03): Metrics {
  const w = img.width;
  const h = img.height;
  const L = lumaOf(img);
  const bs = Math.max(8, Math.round(Math.min(w, h) / 20));
  const x0 = Math.round(w * border);
  const y0 = Math.round(h * border);
  const vals: number[] = [];
  const hist = new Int32Array(256);
  for (let by = y0; by + bs <= h - y0; by += bs) {
    for (let bx = x0; bx + bs <= w - x0; bx += bs) {
      hist.fill(0);
      for (let y = by; y < by + bs; y++) for (let x = bx; x < bx + bs; x++) hist[Math.max(0, Math.min(255, Math.round(L[y * w + x])))]++;
      const target = 0.9 * bs * bs;
      let acc = 0;
      for (let v = 0; v < 256; v++) {
        acc += hist[v];
        if (acc >= target) {
          vals.push(v);
          break;
        }
      }
    }
  }
  if (vals.length < 4) return {};
  const mu = vals.reduce((a, b) => a + b, 0) / vals.length;
  const sd = Math.sqrt(vals.reduce((a, b) => a + (b - mu) ** 2, 0) / vals.length);
  vals.sort((a, b) => a - b);
  return { paperMean: mu, paperStd: sd, paperRange: vals[Math.floor(vals.length * 0.98)] - vals[Math.floor(vals.length * 0.02)] };
}

/** Fraction of skin-coloured pixels (YCbCr rule) — finger residue. */
export function skinFraction(img: Img, region?: Uint8Array): number {
  const n = img.width * img.height;
  const d = img.data;
  let s = 0;
  let c = 0;
  for (let i = 0, p = 0; i < n; i++, p += 4) {
    if (region && !region[i]) continue;
    c++;
    const r = d[p];
    const g = d[p + 1];
    const b = d[p + 2];
    const y = 0.299 * r + 0.587 * g + 0.114 * b;
    const cb = 128 - 0.168736 * r - 0.331264 * g + 0.5 * b;
    const cr = 128 + 0.5 * r - 0.418688 * g - 0.081312 * b;
    if (y > 50 && cb >= 77 && cb <= 127 && cr >= 138 && cr <= 173 && r > g + 12) s++;
  }
  return c ? s / c : 0;
}
