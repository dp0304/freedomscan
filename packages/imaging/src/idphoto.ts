/**
 * ID photos (§8.7 證件照製作, App. E) — background replacement, spec crop, compliance checks,
 * print sheets. No beautification, ever: pixels of the person are only resampled, never edited
 * (except color decontamination of the background spill at the hair/shoulder edge).
 *
 * Face detection / person segmentation are ML models injected by the app (`FaceDetector`,
 * `PersonSegmenter`); `estimateForegroundMask` is a heuristic fallback for plain backgrounds.
 */
import type { IdPhotoSpec } from "@freedomscan/schema";
import type { Point, Rect, Rgb, RgbaImage } from "./types.ts";
import { fillRgba, rotate } from "./basics.ts";
import { forEachBackgroundRow, type PaperBackground } from "./internal/background.ts";
import { boxBlur, gaussianBlur, maxFilter, minFilter } from "./internal/channel.ts";
import { labelComponents } from "./internal/components.ts";
import { native } from "./internal/native.ts";
import { fastDownscale, resamplePlane, resampleRect, upsamplePlane } from "./internal/resample.ts";
import { assertImage, clamp, fail, median, mmToPx } from "./internal/util.ts";

export interface FaceBox {
  box: Rect;
  leftEye?: Point;
  rightEye?: Point;
  /** Top of head (hair) and chin, when the detector provides landmarks. */
  crown?: Point;
  chin?: Point;
  confidence: number;
}
export interface FaceDetector {
  detect(img: RgbaImage): Promise<FaceBox[]>;
}
export interface PersonSegmenter {
  /** Per-pixel foreground alpha 0..255 (length = width * height). */
  segment(img: RgbaImage): Promise<Uint8Array>;
}

export type BackgroundColor = "white" | "off_white" | "light_gray" | "light" | "blue" | "red";
export const BACKGROUND_RGB: Record<BackgroundColor, [number, number, number]> = {
  white: [255, 255, 255],
  off_white: [245, 245, 240],
  light_gray: [220, 220, 220],
  light: [240, 240, 240],
  blue: [67, 142, 219],
  red: [210, 40, 40],
};

// ---------------------------------------------------------------------------
// Foreground mask (heuristic)
// ---------------------------------------------------------------------------

export interface ForegroundMaskOptions {
  /** Working resolution for region growing (default 384). */
  maxSide?: number;
}

const toY = (r: number, g: number, b: number) => 0.299 * r + 0.587 * g + 0.114 * b;
const toCb = (r: number, g: number, b: number) => -0.168736 * r - 0.331264 * g + 0.5 * b;
const toCr = (r: number, g: number, b: number) => 0.5 * r - 0.418688 * g - 0.081312 * b;

/** Least-squares plane v ≈ a + b·x + c·y over selected samples. */
function fitPlane(xs: number[], ys: number[], vs: number[]): [number, number, number] {
  let n = 0;
  let sx = 0;
  let sy = 0;
  let sxx = 0;
  let syy = 0;
  let sxy = 0;
  let sv = 0;
  let sxv = 0;
  let syv = 0;
  for (let i = 0; i < vs.length; i++) {
    const x = xs[i];
    const y = ys[i];
    const v = vs[i];
    n++;
    sx += x;
    sy += y;
    sxx += x * x;
    syy += y * y;
    sxy += x * y;
    sv += v;
    sxv += x * v;
    syv += y * v;
  }
  // Solve [[n,sx,sy],[sx,sxx,sxy],[sy,sxy,syy]]·[a,b,c] = [sv,sxv,syv] by Cramer's rule.
  const m = [n, sx, sy, sx, sxx, sxy, sy, sxy, syy];
  const rhs = [sv, sxv, syv];
  const det3 = (a: number[]) =>
    a[0] * (a[4] * a[8] - a[5] * a[7]) - a[1] * (a[3] * a[8] - a[5] * a[6]) + a[2] * (a[3] * a[7] - a[4] * a[6]);
  const D = det3(m);
  if (!n || Math.abs(D) < 1e-9 * Math.max(1, n * n * n)) return [n ? sv / n : 0, 0, 0];
  const withCol = (col: number) => m.map((v, i) => (i % 3 === col ? rhs[(i / 3) | 0] : v));
  return [det3(withCol(0)) / D, det3(withCol(1)) / D, det3(withCol(2)) / D];
}

interface BgModel {
  /** Plane coefficients for Y, Cb, Cr (in working-resolution pixel coordinates). */
  y: [number, number, number];
  cb: [number, number, number];
  cr: [number, number, number];
  sY: number;
  sC: number;
}

function modelAt(m: BgModel, x: number, y: number): [number, number, number] {
  return [
    m.y[0] + m.y[1] * x + m.y[2] * y,
    m.cb[0] + m.cb[1] * x + m.cb[2] * y,
    m.cr[0] + m.cr[1] * x + m.cr[2] * y,
  ];
}

function ycc2rgb(Y: number, cb: number, cr: number): [number, number, number] {
  return [Y + 1.402 * cr, Y - 0.344136 * cb - 0.714136 * cr, Y + 1.772 * cb];
}

/** Heuristic fallback when no ML segmenter is available (assumes a plain-ish background). */
export function estimateForegroundMask(img: RgbaImage, face?: FaceBox, opts: ForegroundMaskOptions = {}): Uint8Array {
  assertImage(img, "estimateForegroundMask");
  const done = native()?.person(img, face?.box, opts.maxSide ?? 384);
  if (done) return done;
  const { image: small, sx, sy } = fastDownscale(img, opts.maxSide ?? 384);
  const w = small.width;
  const h = small.height;
  const n = w * h;
  const d = small.data;
  const Y0 = new Float32Array(n);
  const Cb0 = new Float32Array(n);
  const Cr0 = new Float32Array(n);
  for (let i = 0, p = 0; i < n; i++, p += 4) {
    Y0[i] = toY(d[p], d[p + 1], d[p + 2]);
    Cb0[i] = toCb(d[p], d[p + 1], d[p + 2]);
    Cr0[i] = toCr(d[p], d[p + 1], d[p + 2]);
  }
  const Y = gaussianBlur(Y0, w, h, 0.8);
  const Cb = gaussianBlur(Cb0, w, h, 0.8);
  const Cr = gaussianBlur(Cr0, w, h, 0.8);

  // Face prior (working resolution).
  const fb = face
    ? { x: face.box.x * sx, y: face.box.y * sy, w: face.box.width * sx, h: face.box.height * sy }
    : null;
  const protect = new Uint8Array(n);
  if (fb) {
    const px0 = Math.max(0, Math.floor(fb.x + 0.12 * fb.w));
    const px1 = Math.min(w, Math.ceil(fb.x + 0.88 * fb.w));
    const py0 = Math.max(0, Math.floor(fb.y + 0.1 * fb.h));
    const py1 = Math.min(h, Math.ceil(fb.y + fb.h));
    for (let y = py0; y < py1; y++) {
      // the lower half of a face is a half ellipse: beside the chin there is background
      const t = Math.max(0, (y + 0.5 - (fb.y + 0.55 * fb.h)) / (0.45 * fb.h));
      const half = 0.38 * fb.w * Math.sqrt(Math.max(0, 1 - t * t));
      const mid = fb.x + fb.w / 2;
      protect.fill(1, y * w + Math.max(px0, Math.floor(mid - half)), y * w + Math.min(px1, Math.ceil(mid + half)));
    }
    // neck / chest column down to the bottom edge
    const nx0 = Math.max(0, Math.floor(fb.x + 0.3 * fb.w));
    const nx1 = Math.min(w, Math.ceil(fb.x + 0.7 * fb.w));
    for (let y = py1; y < h; y++) protect.fill(1, y * w + nx0, y * w + nx1);
  }

  // Seeds: top band, and side bands down to chin level (shoulders usually reach the sides).
  const bandH = Math.max(2, Math.round(0.03 * h));
  const bandW = Math.max(2, Math.round(0.03 * w));
  const yLimit = fb ? Math.min(h, Math.round(fb.y + fb.h)) : Math.round(0.55 * h);
  const isSeedPos = (x: number, y: number) => y < bandH || ((x < bandW || x >= w - bandW) && y < yLimit);
  const xs: number[] = [];
  const ys: number[] = [];
  const vy: number[] = [];
  const vcb: number[] = [];
  const vcr: number[] = [];
  const step = Math.max(1, Math.round(Math.sqrt((2 * bandH * w) / 3000)));
  for (let y = 0; y < h; y += step) {
    for (let x = 0; x < w; x += step) {
      if (!isSeedPos(x, y)) continue;
      const i = y * w + x;
      if (protect[i]) continue;
      xs.push(x);
      ys.push(y);
      vy.push(Y[i]);
      vcb.push(Cb[i]);
      vcr.push(Cr[i]);
    }
  }
  const fitRobust = (vals: number[]): { coef: [number, number, number]; sigma: number } => {
    let coef = fitPlane(xs, ys, vals);
    let res = vals.map((v, k) => Math.abs(v - (coef[0] + coef[1] * xs[k] + coef[2] * ys[k])));
    let mad = median(res);
    const keep = res.map((r) => r <= Math.max(2.5 * 1.4826 * mad, 3));
    const kx: number[] = [];
    const ky: number[] = [];
    const kv: number[] = [];
    keep.forEach((k, i) => {
      if (k) {
        kx.push(xs[i]);
        ky.push(ys[i]);
        kv.push(vals[i]);
      }
    });
    if (kv.length >= 8) {
      coef = fitPlane(kx, ky, kv);
      res = kv.map((v, k) => Math.abs(v - (coef[0] + coef[1] * kx[k] + coef[2] * ky[k])));
      mad = median(res);
    }
    return { coef, sigma: 1.4826 * mad };
  };
  const fy = fitRobust(vy);
  const fcb = fitRobust(vcb);
  const fcr = fitRobust(vcr);
  const model: BgModel = {
    y: fy.coef,
    cb: fcb.coef,
    cr: fcr.coef,
    sY: Math.max(4, fy.sigma),
    sC: Math.max(2.5, fcb.sigma, fcr.sigma),
  };

  // Region growing from seeds that match the model.
  const distBg = (i: number, x: number, y: number) => {
    const [my, mcb, mcr] = modelAt(model, x, y);
    const dy = (Y[i] - my) / model.sY;
    const dcb = (Cb[i] - mcb) / model.sC;
    const dcr = (Cr[i] - mcr) / model.sC;
    return Math.sqrt(0.5 * dy * dy + dcb * dcb + dcr * dcr);
  };
  const T = 4;
  const bg = new Uint8Array(n);
  const stack = new Int32Array(n);
  let sp = 0;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (!isSeedPos(x, y)) continue;
      const i = y * w + x;
      if (protect[i] || bg[i]) continue;
      if (distBg(i, x, y) < T) {
        bg[i] = 1;
        stack[sp++] = i;
      }
    }
  }
  while (sp > 0) {
    const i = stack[--sp];
    const x = i % w;
    const y = (i - x) / w;
    for (let k = 0; k < 4; k++) {
      const nx = k === 0 ? x - 1 : k === 1 ? x + 1 : x;
      const ny = k === 2 ? y - 1 : k === 3 ? y + 1 : y;
      if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
      const j = ny * w + nx;
      if (bg[j] || protect[j]) continue;
      // stop at edges: neighbors must be similar, and the pixel must fit the model
      if (Math.abs(Y[j] - Y[i]) > 12) continue;
      if (Math.abs(Cb[j] - Cb[i]) + Math.abs(Cr[j] - Cr[i]) > 9) continue;
      if (distBg(j, nx, ny) >= T) continue;
      bg[j] = 1;
      stack[sp++] = j;
    }
  }

  // Foreground = not background; keep the component(s) holding the face, else the largest.
  let fg: Uint8Array = new Uint8Array(n);
  for (let i = 0; i < n; i++) fg[i] = bg[i] ? 0 : 1;
  fg = minFilter(maxFilter(fg, w, h, 1), w, h, 1); // close small gaps
  fg = maxFilter(minFilter(fg, w, h, 1), w, h, 1); // open: drop specks / thin spurs
  const comps = labelComponents(fg, w, h, true);
  const keep = new Uint8Array(comps.count + 1);
  let anyProtected = false;
  for (let i = 0; i < n; i++) {
    if (protect[i] && comps.labels[i]) {
      keep[comps.labels[i]] = 1;
      anyProtected = true;
    }
  }
  if (!anyProtected) {
    let best = 0;
    for (let l = 1; l <= comps.count; l++) if (!best || comps.area[l] > comps.area[best]) best = l;
    if (best) keep[best] = 1;
  }
  for (let i = 0; i < n; i++) fg[i] = keep[comps.labels[i]] ? 1 : 0;

  // Soft edge: blur the low-res mask, upsample, then refine the transition band with a
  // color-line alpha between the local background model and the local foreground color.
  const soft = new Float32Array(n);
  for (let i = 0; i < n; i++) soft[i] = fg[i] * 255;
  const softB = boxBlur(soft, w, h, 1);
  const W = img.width;
  const H = img.height;
  const alphaUp = upsamplePlane(softB, w, h, W, H);
  // local foreground color (definite fg, eroded), low res → used in the band
  const core = minFilter(fg, w, h, 1);
  const fr = new Float32Array(n);
  const fgc = new Float32Array(n);
  const fbb = new Float32Array(n);
  const wgt = new Float32Array(n);
  for (let i = 0, p = 0; i < n; i++, p += 4) {
    if (!core[i]) continue;
    wgt[i] = 1;
    fr[i] = d[p];
    fgc[i] = d[p + 1];
    fbb[i] = d[p + 2];
  }
  const rad = Math.max(2, Math.round(Math.max(w, h) / 60));
  const sw = boxBlur(wgt, w, h, rad);
  const sr = boxBlur(fr, w, h, rad);
  const sg = boxBlur(fgc, w, h, rad);
  const sb = boxBlur(fbb, w, h, rad);
  const fgGrid: PaperBackground = {
    gw: w,
    gh: h,
    r: new Float32Array(n),
    g: new Float32Array(n),
    b: new Float32Array(n),
    fullW: W,
    fullH: H,
    level: [255, 255, 255],
  };
  for (let i = 0; i < n; i++) {
    const k = sw[i] > 1e-3 ? 1 / sw[i] : 0;
    fgGrid.r[i] = sr[i] * k;
    fgGrid.g[i] = sg[i] * k;
    fgGrid.b[i] = sb[i] * k;
  }
  const out = new Uint8Array(W * H);
  const s = img.data;
  forEachBackgroundRow(fgGrid, (yy, FR, FG, FB) => {
    const ys = (yy + 0.5) * sy - 0.5;
    for (let x = 0; x < W; x++) {
      const i = yy * W + x;
      const au = alphaUp[i] / 255;
      if (au <= 0.004 || au >= 0.996) {
        out[i] = au >= 0.5 ? 255 : 0;
        continue;
      }
      const [my, mcb, mcr] = modelAt(model, (x + 0.5) * sx - 0.5, ys);
      const [br, bgc, bb] = ycc2rgb(my, mcb, mcr);
      const p = i * 4;
      const fR = FR[x] - br;
      const fG = FG[x] - bgc;
      const fB = FB[x] - bb;
      const den = fR * fR + fG * fG + fB * fB;
      let a = au;
      if (den > 900) {
        const ac = ((s[p] - br) * fR + (s[p + 1] - bgc) * fG + (s[p + 2] - bb) * fB) / den;
        a = clamp(ac, Math.max(0, au - 0.5), Math.min(1, au + 0.5));
      }
      out[i] = Math.round(clamp(a, 0, 1) * 255);
    }
  });
  return out;
}

// ---------------------------------------------------------------------------
// Background replacement
// ---------------------------------------------------------------------------

/** Low-res estimate of the old background color around each pixel (mask < 16 = background). */
function oldBackground(img: RgbaImage, mask: Uint8Array): PaperBackground {
  const { image: small } = fastDownscale(img, 256);
  const w = small.width;
  const h = small.height;
  const n = w * h;
  const m = resamplePlane(mask, img.width, img.height, w, h);
  const d = small.data;
  const wr = new Float32Array(n);
  const r = new Float32Array(n);
  const g = new Float32Array(n);
  const b = new Float32Array(n);
  let tr = 0;
  let tg = 0;
  let tb = 0;
  let tc = 0;
  for (let i = 0, p = 0; i < n; i++, p += 4) {
    if (m[i] >= 16) continue;
    wr[i] = 1;
    r[i] = d[p];
    g[i] = d[p + 1];
    b[i] = d[p + 2];
    tr += d[p];
    tg += d[p + 1];
    tb += d[p + 2];
    tc++;
  }
  let gr = 255;
  let gg = 255;
  let gb = 255;
  if (tc) {
    gr = tr / tc;
    gg = tg / tc;
    gb = tb / tc;
  } else {
    // no clear background: use the frame border
    let c = 0;
    gr = gg = gb = 0;
    for (let x = 0; x < w; x++) {
      for (const y of [0, h - 1]) {
        const p = (y * w + x) * 4;
        gr += d[p];
        gg += d[p + 1];
        gb += d[p + 2];
        c++;
      }
    }
    gr /= c;
    gg /= c;
    gb /= c;
  }
  const rad = Math.max(3, Math.round(Math.max(w, h) / 24));
  const sw = boxBlur(wr, w, h, rad);
  const sr = boxBlur(r, w, h, rad);
  const sg = boxBlur(g, w, h, rad);
  const sb = boxBlur(b, w, h, rad);
  const R = new Float32Array(n);
  const G = new Float32Array(n);
  const B = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const k = sw[i];
    // blend toward the global mean where local evidence is weak
    const t = Math.min(1, k / 0.15);
    R[i] = k > 1e-4 ? (sr[i] / k) * t + gr * (1 - t) : gr;
    G[i] = k > 1e-4 ? (sg[i] / k) * t + gg * (1 - t) : gg;
    B[i] = k > 1e-4 ? (sb[i] / k) * t + gb * (1 - t) : gb;
  }
  return { gw: w, gh: h, r: R, g: G, b: B, fullW: img.width, fullH: img.height, level: [gr, gg, gb] };
}

/**
 * Alpha-blend the person over a new background color. Edge pixels are color-decontaminated:
 * F = (C − (1−α)·B_old)/α removes the old background's spill before blending with the new one.
 */
export function replaceBackground(
  img: RgbaImage,
  mask: Uint8Array,
  color: BackgroundColor | [number, number, number],
): RgbaImage {
  assertImage(img, "replaceBackground");
  if (mask.length !== img.width * img.height) fail("replaceBackground", "mask length must be width × height");
  const nb = typeof color === "string" ? BACKGROUND_RGB[color] : color;
  if (!nb) fail("replaceBackground", `unknown background color ${String(color)}`);
  const done = native()?.personOn(img, mask, nb);
  if (done) return done;
  const old = oldBackground(img, mask);
  const W = img.width;
  const s = img.data;
  const out = new Uint8ClampedArray(s.length);
  forEachBackgroundRow(old, (y, R, G, B) => {
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      const p = i * 4;
      const a = mask[i] / 255;
      if (a <= 0.02) {
        out[p] = nb[0];
        out[p + 1] = nb[1];
        out[p + 2] = nb[2];
      } else if (a >= 0.98) {
        out[p] = s[p];
        out[p + 1] = s[p + 1];
        out[p + 2] = s[p + 2];
      } else {
        const ia = 1 / a;
        const fr = clamp((s[p] - (1 - a) * R[x]) * ia, 0, 255);
        const fg = clamp((s[p + 1] - (1 - a) * G[x]) * ia, 0, 255);
        const fb = clamp((s[p + 2] - (1 - a) * B[x]) * ia, 0, 255);
        out[p] = a * fr + (1 - a) * nb[0];
        out[p + 1] = a * fg + (1 - a) * nb[1];
        out[p + 2] = a * fb + (1 - a) * nb[2];
      }
      out[p + 3] = 255;
    }
  });
  return { width: img.width, height: img.height, data: out };
}

// ---------------------------------------------------------------------------
// Head geometry & spec crop
// ---------------------------------------------------------------------------

export interface HeadGeometry {
  /** Top of the head including hair. */
  crownY: number;
  chinY: number;
  /** Eye line (mean of the pupils). */
  eyeY: number;
  /** Horizontal face center (between the eyes). */
  centerX: number;
  /** Roll angle from the eye line in degrees (when both eyes are known). */
  tilt?: number;
  /** How the crown was found. */
  crownSource: "landmark" | "mask" | "estimate";
}

/**
 * Head measurements from a face detection. Assumptions when landmarks are missing (documented
 * in the README): chin = bottom of the face box; eyes at 40% of the box height; crown estimated
 * anthropometrically as eye line − (chin − eye line) (eyes ≈ middle of the head), or measured
 * from the person mask when one is given.
 */
export function estimateHeadGeometry(
  face: FaceBox,
  mask?: Uint8Array | null,
  imageWidth?: number,
  imageHeight?: number,
): HeadGeometry {
  const b = face.box;
  const chinY = face.chin?.y ?? b.y + b.height;
  let eyeY: number;
  let centerX: number;
  let tilt: number | undefined;
  if (face.leftEye && face.rightEye) {
    eyeY = (face.leftEye.y + face.rightEye.y) / 2;
    centerX = (face.leftEye.x + face.rightEye.x) / 2;
    const [l, r] = face.leftEye.x <= face.rightEye.x ? [face.leftEye, face.rightEye] : [face.rightEye, face.leftEye];
    tilt = (Math.atan2(r.y - l.y, r.x - l.x) * 180) / Math.PI;
  } else {
    eyeY = face.leftEye?.y ?? face.rightEye?.y ?? b.y + 0.4 * b.height;
    centerX = b.x + b.width / 2;
  }
  if (face.crown) return { crownY: face.crown.y, chinY, eyeY, centerX, tilt, crownSource: "landmark" };
  const estimate = eyeY - (chinY - eyeY);
  if (mask && imageWidth && imageHeight && mask.length === imageWidth * imageHeight) {
    const span = chinY - eyeY;
    const x0 = Math.max(0, Math.floor(centerX - 0.25 * b.width));
    const x1 = Math.min(imageWidth, Math.ceil(centerX + 0.25 * b.width));
    const yTop = Math.max(0, Math.floor(eyeY - 2 * span));
    const yBottom = Math.min(imageHeight, Math.floor(eyeY - 0.4 * span));
    for (let y = yTop; y < yBottom; y++) {
      let c = 0;
      for (let x = x0; x < x1; x++) if (mask[y * imageWidth + x] >= 128) c++;
      if (x1 > x0 && c >= 0.3 * (x1 - x0)) {
        return { crownY: y, chinY, eyeY, centerX, tilt, crownSource: y === 0 ? "estimate" : "mask" };
      }
    }
  }
  return { crownY: estimate, chinY, eyeY, centerX, tilt, crownSource: "estimate" };
}

/** Output pixel size for a spec: its digital pixel size, else mm × dpi / 25.4. */
export function idPhotoPixelSize(spec: IdPhotoSpec, dpi?: number): { width: number; height: number } {
  if (spec.pixels) return { width: spec.pixels.width, height: spec.pixels.height };
  const d = dpi ?? spec.dpi ?? 300;
  return { width: Math.round(mmToPx(spec.widthMm, d)), height: Math.round(mmToPx(spec.heightMm, d)) };
}

/** Default head-height range when a spec has none: 50–80% of the photo height (ICAO-like). */
const DEFAULT_HEAD = { min: 0.5, max: 0.8 };
/** Default eye-line range (from the bottom) when a spec has none: 50–72% of the height. */
const DEFAULT_EYE = { min: 0.5, max: 0.72 };

export interface IdPhotoCropPlan {
  width: number;
  height: number;
  /** Source rectangle (may be fractional and extend past the image; edges are replicated). */
  source: Rect;
  /** Output pixels per source pixel (> 1 means the face was enlarged). */
  scale: number;
  pxPerMm: number;
  /** Head landmarks in output pixels (for guide overlays). */
  head: { crownY: number; chinY: number; eyeY: number; centerX: number };
}

/** Compute the crop that puts head height and eye line at the middle of the spec's ranges. */
export function planIdPhotoCrop(
  imageWidth: number,
  imageHeight: number,
  face: FaceBox,
  spec: IdPhotoSpec,
  opts: { dpi?: number; mask?: Uint8Array | null } = {},
): IdPhotoCropPlan {
  const { width: outW, height: outH } = idPhotoPixelSize(spec, opts.dpi);
  const pxPerMm = outH / spec.heightMm;
  const g = estimateHeadGeometry(face, opts.mask, imageWidth, imageHeight);
  const headSrc = g.chinY - g.crownY;
  if (!(headSrc > 1)) fail("cropIdPhoto", "face box too small to measure the head");
  const headRange = spec.headHeightMm ?? { min: DEFAULT_HEAD.min * spec.heightMm, max: DEFAULT_HEAD.max * spec.heightMm };
  const targetHead = ((headRange.min + headRange.max) / 2) * pxPerMm;
  const s = targetHead / headSrc;
  const crownToEye = (g.eyeY - g.crownY) * s;
  const eyeToChin = (g.chinY - g.eyeY) * s;
  let eyeOut: number;
  if (spec.eyeLineFromBottomMm) {
    const { min, max } = spec.eyeLineFromBottomMm;
    eyeOut = outH - ((min + max) / 2) * pxPerMm;
    const minTop = 0.03 * outH;
    if (eyeOut - crownToEye < minTop) eyeOut = Math.min(outH - min * pxPerMm, eyeOut + (minTop - (eyeOut - crownToEye)));
    if (eyeOut + eyeToChin > 0.98 * outH) eyeOut = Math.max(outH - max * pxPerMm, eyeOut - (eyeOut + eyeToChin - 0.98 * outH));
  } else {
    const topMargin = clamp((outH - targetHead) * 0.3, 0.04 * outH, 0.12 * outH);
    eyeOut = topMargin + crownToEye;
    const eyeFromBottom = (outH - eyeOut) / outH;
    // nudge into the default eye-line range
    if (eyeFromBottom < DEFAULT_EYE.min) eyeOut = outH * (1 - DEFAULT_EYE.min);
    if (eyeFromBottom > DEFAULT_EYE.max) eyeOut = outH * (1 - DEFAULT_EYE.max);
  }
  const source: Rect = {
    x: g.centerX - outW / 2 / s,
    y: g.eyeY - eyeOut / s,
    width: outW / s,
    height: outH / s,
  };
  return {
    width: outW,
    height: outH,
    source,
    scale: s,
    pxPerMm,
    head: {
      crownY: eyeOut - crownToEye,
      chinY: eyeOut + eyeToChin,
      eyeY: eyeOut,
      centerX: outW / 2,
    },
  };
}

/** Crop/scale so head height and eye line match the spec at the spec's pixel size or DPI. */
export function cropIdPhoto(
  img: RgbaImage,
  face: FaceBox,
  spec: IdPhotoSpec,
  opts?: { dpi?: number; mask?: Uint8Array | null },
): RgbaImage {
  assertImage(img, "cropIdPhoto");
  const plan = planIdPhotoCrop(img.width, img.height, face, spec, opts);
  const r = plan.source;
  return native()?.resampled(img, r, plan.width, plan.height) ?? resampleRect(img, r.x, r.y, r.width, r.height, plan.width, plan.height);
}

// ---------------------------------------------------------------------------
// Checks
// ---------------------------------------------------------------------------

export type IdPhotoCheckId =
  | "head_height"
  | "eye_position"
  | "background_uniform"
  | "shadow"
  | "glasses"
  | "centered"
  | "resolution";

export interface IdPhotoCheck {
  id: IdPhotoCheckId;
  status: "pass" | "warn" | "unknown";
  /** e.g. "shadow on the left side". UI adds: acceptance is decided by the receiving office. */
  detail?: string;
}

export interface IdPhotoCheckOptions {
  /** Result of an injected glasses classifier; omitted → "unknown" when glasses are not allowed. */
  glasses?: boolean | null;
  /** `IdPhotoCropPlan.scale` — warns when the face was enlarged a lot (low source resolution). */
  sourceScale?: number;
  /** DPI for specs without a pixel size (default spec.dpi ?? 300). */
  dpi?: number;
}

const fmt = (v: number) => (Math.round(v * 10) / 10).toFixed(1);

function backgroundMatches(c: BackgroundColor, rgb: [number, number, number]): boolean {
  const [r, g, b] = rgb;
  const Yv = toY(r, g, b);
  const chroma = Math.hypot(toCb(r, g, b), toCr(r, g, b));
  switch (c) {
    case "white":
      return Yv >= 225 && chroma <= 12;
    case "off_white":
      return Yv >= 212 && chroma <= 18;
    case "light_gray":
      return Yv >= 175 && Yv <= 238 && chroma <= 12;
    case "light":
      return Yv >= 190 && chroma <= 30;
    default: {
      const t = BACKGROUND_RGB[c];
      return Math.hypot(r - t[0], g - t[1], b - t[2]) <= 70;
    }
  }
}

const BG_LABEL: Record<BackgroundColor, string> = {
  white: "white",
  off_white: "off-white",
  light_gray: "light gray",
  light: "plain light",
  blue: "blue",
  red: "red",
};

/** Light and colour of a part of a photo. */
export interface PhotoPart {
  cells: number;
  /** Mean brightness, how much it differs, and how much the colours do. */
  light: number;
  uneven: number;
  colored: number;
  rgb: Rgb;
}

/** What the checks look at, on a small copy of the photo. */
export interface MeasuredPhoto {
  cells: number;
  /** null where too little of it shows; then nothing is said of its halves and of what is beside the person, either. */
  background: PhotoPart | null;
  /** Left and right half of the background, its upper and lower one. */
  halves: readonly (PhotoPart | null)[];
  /** Left and right half of the face. */
  face: readonly (PhotoPart | null)[];
  /** The background just beside the person and farther away, and the left and the right part of what is beside them. */
  beside: readonly (PhotoPart | null)[];
}

function measure(img: RgbaImage, mask: Uint8Array, face: Rect | undefined): MeasuredPhoto {
  const { image: small, sx, sy } = fastDownscale(img, 256);
  const w = small.width;
  const h = small.height;
  const n = w * h;
  const d = small.data;
  const cover = resamplePlane(mask, img.width, img.height, w, h);
  const bare = Uint8Array.from(cover, (v) => (v < 32 ? 1 : 0));
  const part = (is: (i: number, x: number, y: number) => boolean): PhotoPart | null => {
    let [c, y1, y2, b1, b2, r1, r2] = [0, 0, 0, 0, 0, 0, 0];
    const rgb: Rgb = [0, 0, 0];
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        if (!is(i, x, y)) continue;
        const [r, g, b] = [d[4 * i], d[4 * i + 1], d[4 * i + 2]];
        const Yv = toY(r, g, b);
        const cb = toCb(r, g, b);
        const cr = toCr(r, g, b);
        c++;
        y1 += Yv;
        y2 += Yv * Yv;
        b1 += cb;
        b2 += cb * cb;
        r1 += cr;
        r2 += cr * cr;
        rgb[0] += r;
        rgb[1] += g;
        rgb[2] += b;
      }
    }
    if (!c) return null;
    const spread = (sum: number, squares: number): number => Math.max(0, squares / c - (sum / c) ** 2);
    return { cells: c, light: y1 / c, uneven: Math.sqrt(spread(y1, y2)), colored: Math.sqrt(spread(b1, b2) + spread(r1, r2)), rgb: [rgb[0] / c, rgb[1] / c, rgb[2] / c] };
  };
  let halves: (PhotoPart | null)[] = [null, null];
  if (face) {
    const x0 = Math.max(0, Math.floor((face.x + 0.2 * face.width) * sx));
    const x1 = Math.min(w, Math.ceil((face.x + 0.8 * face.width) * sx));
    const y0 = Math.max(0, Math.floor((face.y + 0.25 * face.height) * sy));
    const y1 = Math.min(h, Math.ceil((face.y + 0.9 * face.height) * sy));
    const mid = (x0 + x1) / 2;
    halves = [part((_i, x, y) => x >= x0 && x < mid && y >= y0 && y < y1), part((_i, x, y) => x >= mid && x < x1 && y >= y0 && y < y1)];
  }
  if (bare.reduce((s, v) => s + v, 0) < 0.02 * n) return { cells: n, background: null, halves: [], face: halves, beside: [] };
  const person = Uint8Array.from(cover, (v) => (v >= 128 ? 1 : 0));
  const r1 = Math.max(1, Math.round(0.02 * w));
  const close = maxFilter(person, w, h, r1);
  const near = maxFilter(person, w, h, Math.max(r1 + 2, Math.round(0.1 * w)));
  const beside = (i: number): boolean => bare[i] === 1 && near[i] === 1 && close[i] === 0;
  return {
    cells: n,
    background: part((i) => bare[i] === 1),
    halves: [part((i, x) => bare[i] === 1 && x < w / 2), part((i, x) => bare[i] === 1 && x >= w / 2), part((i, _x, y) => bare[i] === 1 && y < h / 2), part((i, _x, y) => bare[i] === 1 && y >= h / 2)],
    face: halves,
    beside: [part(beside), part((i) => bare[i] === 1 && near[i] === 0), part((i, x) => beside(i) && x < w / 2), part((i, x) => beside(i) && x >= w / 2)],
  };
}

/**
 * Compliance checks on a finished (cropped) photo. `face` must be in this image's coordinates.
 * Each check is "pass", "warn" (with a plain-language detail) or "unknown" (can't tell).
 * Acceptance is always decided by the receiving office (§8.7) — the UI says so.
 */
export function checkIdPhoto(
  img: RgbaImage,
  face: FaceBox | null,
  mask: Uint8Array | null,
  spec: IdPhotoSpec,
  opts: IdPhotoCheckOptions = {},
): IdPhotoCheck[] {
  assertImage(img, "checkIdPhoto");
  const W = img.width;
  const H = img.height;
  const pxPerMm = H / spec.heightMm;
  const checks: IdPhotoCheck[] = [];
  const m = mask && mask.length === W * H ? mask : estimateForegroundMask(img, face ?? undefined);
  const g = face ? estimateHeadGeometry(face, m, W, H) : null;

  // head_height
  if (!g) checks.push({ id: "head_height", status: "unknown", detail: "no face detected" });
  else {
    const range = spec.headHeightMm ?? { min: DEFAULT_HEAD.min * spec.heightMm, max: DEFAULT_HEAD.max * spec.heightMm };
    const mmv = (g.chinY - g.crownY) / pxPerMm;
    const tol = 0.5;
    if (mmv < range.min - tol)
      checks.push({ id: "head_height", status: "warn", detail: `head too small: ${fmt(mmv)} mm (needs ${fmt(range.min)}–${fmt(range.max)} mm)` });
    else if (mmv > range.max + tol)
      checks.push({ id: "head_height", status: "warn", detail: `head too large: ${fmt(mmv)} mm (needs ${fmt(range.min)}–${fmt(range.max)} mm)` });
    else checks.push({ id: "head_height", status: "pass", detail: `${fmt(mmv)} mm` });
  }

  // eye_position
  if (!g) checks.push({ id: "eye_position", status: "unknown", detail: "no face detected" });
  else {
    const range = spec.eyeLineFromBottomMm ?? { min: DEFAULT_EYE.min * spec.heightMm, max: DEFAULT_EYE.max * spec.heightMm };
    const mmv = (H - g.eyeY) / pxPerMm;
    const tol = 0.5;
    if (mmv < range.min - tol)
      checks.push({ id: "eye_position", status: "warn", detail: `eyes too low: ${fmt(mmv)} mm from the bottom (needs ${fmt(range.min)}–${fmt(range.max)} mm)` });
    else if (mmv > range.max + tol)
      checks.push({ id: "eye_position", status: "warn", detail: `eyes too high: ${fmt(mmv)} mm from the bottom (needs ${fmt(range.min)}–${fmt(range.max)} mm)` });
    else checks.push({ id: "eye_position", status: "pass", detail: `${fmt(mmv)} mm from the bottom` });
  }

  // background_uniform + shadow
  const seen = native()?.measured(img, m, face?.box) ?? measure(img, m, face?.box);
  const { cells: n, background: all } = seen;
  if (!all) checks.push({ id: "background_uniform", status: "unknown", detail: "background not visible" });
  else {
    const issues: string[] = [];
    const [left, right, top, bottom] = seen.halves;
    const sideDiff = left && right && left.cells > 0.01 * n && right.cells > 0.01 * n ? left.light - right.light : 0;
    const vertDiff = top && bottom && top.cells > 0.01 * n && bottom.cells > 0.01 * n ? top.light - bottom.light : 0;
    if (all.uneven > 12 || all.colored > 8 || Math.abs(sideDiff) > 14 || Math.abs(vertDiff) > 14) {
      if (Math.abs(sideDiff) > 14) issues.push(`background is uneven (${sideDiff < 0 ? "left" : "right"} side darker)`);
      else if (Math.abs(vertDiff) > 14) issues.push(`background is uneven (${vertDiff < 0 ? "top" : "bottom"} darker)`);
      else issues.push("background is not plain");
    }
    const allowed = spec.backgrounds as BackgroundColor[];
    if (!allowed.some((c) => backgroundMatches(c, all.rgb))) {
      issues.push(`background color should be ${allowed.map((c) => BG_LABEL[c]).join(" or ")}`);
    }
    checks.push(
      issues.length
        ? { id: "background_uniform", status: "warn", detail: issues.join("; ") }
        : { id: "background_uniform", status: "pass" },
    );
  }

  // shadow: face halves + background near the silhouette vs far
  const shadowIssues: string[] = [];
  let shadowKnown = false;
  const [L, R] = seen.face;
  if (L && R) {
    shadowKnown = true;
    const ratio = Math.min(L.light, R.light) / Math.max(1, Math.max(L.light, R.light));
    if (ratio < 0.8) shadowIssues.push(`shadow on the ${L.light < R.light ? "left" : "right"} side of the face`);
  }
  const [near, far, nl, nr] = seen.beside;
  if (near && far && near.cells > 0.005 * n && far.cells > 0.005 * n) {
    shadowKnown = true;
    if (near.light < far.light * 0.9) {
      const side = nl && nr ? (nl.light < nr.light ? "left" : "right") : null;
      shadowIssues.push(`shadow on the background${side ? ` (${side} side)` : ""}`);
    }
  }
  checks.push(
    shadowIssues.length
      ? { id: "shadow", status: "warn", detail: shadowIssues.join("; ") }
      : shadowKnown
        ? { id: "shadow", status: "pass" }
        : { id: "shadow", status: "unknown" },
  );

  // glasses — not detectable heuristically; an injected classifier may answer.
  if (spec.glassesAllowed) checks.push({ id: "glasses", status: "pass", detail: "glasses allowed by this spec" });
  else if (opts.glasses === true) checks.push({ id: "glasses", status: "warn", detail: "remove glasses" });
  else if (opts.glasses === false) checks.push({ id: "glasses", status: "pass" });
  else checks.push({ id: "glasses", status: "unknown", detail: "can't check automatically; glasses are not allowed" });

  // centered (+ head tilt)
  if (!g) checks.push({ id: "centered", status: "unknown", detail: "no face detected" });
  else {
    const off = (g.centerX - W / 2) / W;
    const issues: string[] = [];
    if (Math.abs(off) > 0.04) issues.push(`face is off-center (${off < 0 ? "left" : "right"} by ${Math.round(Math.abs(off) * 100)}%)`);
    if (g.tilt !== undefined && Math.abs(g.tilt) > 4) issues.push(`head is tilted ${Math.round(Math.abs(g.tilt))}°`);
    checks.push(issues.length ? { id: "centered", status: "warn", detail: issues.join("; ") } : { id: "centered", status: "pass" });
  }

  // resolution
  const need = idPhotoPixelSize(spec, opts.dpi);
  const resIssues: string[] = [];
  if (W < need.width - 1 || H < need.height - 1) resIssues.push(`image is ${W}×${H}; needs ${need.width}×${need.height} px`);
  else if (Math.abs(W / H - need.width / need.height) > 0.02) resIssues.push(`aspect ratio should be ${need.width}:${need.height}`);
  if (opts.sourceScale !== undefined && opts.sourceScale > 1.5) {
    resIssues.push(`face enlarged ${fmt(opts.sourceScale)}× from the original — move closer or use a sharper photo`);
  }
  checks.push(
    resIssues.length
      ? { id: "resolution", status: "warn", detail: resIssues.join("; ") }
      : { id: "resolution", status: "pass", detail: `${W}×${H} px` },
  );
  return checks;
}

// ---------------------------------------------------------------------------
// Print sheets
// ---------------------------------------------------------------------------

export type PrintSheet = "4x6" | "5x7" | "5in";
/** Sheet sizes in inches (portrait). "5in" = 3.5 × 5 in (5 吋 / 5寸 photo paper, 89 × 127 mm). */
export const PRINT_SHEETS_IN: Record<PrintSheet, { width: number; height: number }> = {
  "4x6": { width: 4, height: 6 },
  "5x7": { width: 5, height: 7 },
  "5in": { width: 3.5, height: 5 },
};

export interface PrintSheetPlan {
  sheet: { width: number; height: number };
  photo: { width: number; height: number };
  /** Photo rectangles on the (portrait) sheet. */
  cells: Rect[];
  /** Photos were laid out on the landscape sheet then the sheet rotated (more copies fit). */
  rotated: boolean;
  gapPx: number;
}

function gridFit(sheetW: number, sheetH: number, pw: number, ph: number, gap: number, margin: number) {
  const fit = (avail: number, size: number) => Math.max(0, Math.floor((avail - 2 * margin + gap) / (size + gap)));
  return { cols: fit(sheetW, pw), rows: fit(sheetH, ph) };
}

/** Grid layout maximizing copies; prefers larger gaps for equal counts. */
export function planPrintSheet(
  spec: IdPhotoSpec,
  opts: { sheet?: PrintSheet; dpi?: number; gapMm?: number } = {},
): PrintSheetPlan {
  const dpi = opts.dpi ?? 300;
  const inch = PRINT_SHEETS_IN[opts.sheet ?? "4x6"];
  if (!inch) fail("layoutPrintSheet", `unknown sheet ${String(opts.sheet)}`);
  const sw = Math.round(inch.width * dpi);
  const sh = Math.round(inch.height * dpi);
  let pw = Math.round(mmToPx(spec.widthMm, dpi));
  let ph = Math.round(mmToPx(spec.heightMm, dpi));
  const gaps = opts.gapMm !== undefined ? [opts.gapMm] : [3, 2, 1, 0];
  type Cand = { cols: number; rows: number; gap: number; rotated: boolean; shrink: number };
  let best: Cand | null = null;
  for (const gmm of gaps) {
    const gap = Math.round(mmToPx(gmm, dpi));
    const margin = gap;
    for (const rotated of [false, true]) {
      const [W, H] = rotated ? [sh, sw] : [sw, sh];
      // allow shrinking the photo by up to 1% (≤ 0.5 mm) when that fits another row/column
      for (const shrink of [1, 0.99]) {
        const g = gridFit(W, H, Math.floor(pw * shrink), Math.floor(ph * shrink), gap, margin);
        const count = g.cols * g.rows;
        if (!count) continue;
        const better =
          !best ||
          count > best.cols * best.rows ||
          (count === best.cols * best.rows && shrink > best.shrink) ||
          (count === best.cols * best.rows && shrink === best.shrink && gap > best.gap) ||
          (count === best.cols * best.rows && shrink === best.shrink && gap === best.gap && !rotated && best.rotated);
        if (better) best = { cols: g.cols, rows: g.rows, gap, rotated, shrink };
      }
    }
  }
  if (!best) {
    // photo larger than the sheet: one copy, scaled to fit
    const k = Math.min(sw / pw, sh / ph);
    pw = Math.floor(pw * k);
    ph = Math.floor(ph * k);
    return {
      sheet: { width: sw, height: sh },
      photo: { width: pw, height: ph },
      cells: [{ x: Math.round((sw - pw) / 2), y: Math.round((sh - ph) / 2), width: pw, height: ph }],
      rotated: false,
      gapPx: 0,
    };
  }
  pw = Math.floor(pw * best.shrink);
  ph = Math.floor(ph * best.shrink);
  const [W, H] = best.rotated ? [sh, sw] : [sw, sh];
  const gridW = best.cols * pw + (best.cols - 1) * best.gap;
  const gridH = best.rows * ph + (best.rows - 1) * best.gap;
  const ox = Math.floor((W - gridW) / 2);
  const oy = Math.floor((H - gridH) / 2);
  const cells: Rect[] = [];
  for (let r = 0; r < best.rows; r++) {
    for (let c = 0; c < best.cols; c++) {
      const x = ox + c * (pw + best.gap);
      const y = oy + r * (ph + best.gap);
      // map landscape cells back onto the portrait sheet (rotated 90° clockwise)
      cells.push(best.rotated ? { x: sw - (y + ph), y: x, width: ph, height: pw } : { x, y, width: pw, height: ph });
    }
  }
  return {
    sheet: { width: sw, height: sh },
    photo: { width: pw, height: ph },
    cells,
    rotated: best.rotated,
    gapPx: best.gap,
  };
}

/** Tile the photo on 4×6 in (or 5×7 / 5 in) print paper with cut lines. */
export function layoutPrintSheet(
  photo: RgbaImage,
  spec: IdPhotoSpec,
  opts?: { sheet?: "4x6" | "5x7" | "5in"; dpi?: number; cutLines?: boolean; gapMm?: number },
): RgbaImage {
  assertImage(photo, "layoutPrintSheet");
  const plan = planPrintSheet(spec, opts);
  const cut = opts?.cutLines ?? true;
  const done = native()?.photos(photo, plan, cut);
  if (done) return done;
  const { width: SW, height: SH } = plan.sheet;
  const sheet: RgbaImage = { width: SW, height: SH, data: new Uint8ClampedArray(SW * SH * 4) };
  fillRgba(sheet.data, [255, 255, 255, 255]);
  const tile = resampleRect(photo, 0, 0, photo.width, photo.height, plan.photo.width, plan.photo.height);
  const placed = plan.rotated ? rotate(tile, 90) : tile;
  const sd = sheet.data;
  for (const c of plan.cells) {
    for (let y = 0; y < c.height; y++) {
      const dy = c.y + y;
      if (dy < 0 || dy >= SH) continue;
      const src = placed.data.subarray(y * placed.width * 4, (y + 1) * placed.width * 4);
      const x0 = Math.max(0, c.x);
      const x1 = Math.min(SW, c.x + c.width);
      if (x1 <= x0) continue;
      sd.set(src.subarray((x0 - c.x) * 4, (x1 - c.x) * 4), (dy * SW + x0) * 4);
    }
  }
  if (cut) drawCutLines(sheet, plan.cells, plan.gapPx);
  return sheet;
}

/** Light-gray guillotine cut lines through the gaps/margins; over photo seams when gap = 0. */
function drawCutLines(sheet: RgbaImage, cells: Rect[], gap: number): void {
  const xs = new Set<number>();
  const ys = new Set<number>();
  for (const c of cells) {
    xs.add(c.x - 1);
    xs.add(c.x + c.width);
    ys.add(c.y - 1);
    ys.add(c.y + c.height);
  }
  const inside = (x: number, y: number) => cells.some((c) => x >= c.x && x < c.x + c.width && y >= c.y && y < c.y + c.height);
  const color: Rgb = [170, 170, 170];
  const set = (x: number, y: number) => {
    if (x < 0 || y < 0 || x >= sheet.width || y >= sheet.height) return;
    if (gap > 0 && inside(x, y)) return;
    const p = (y * sheet.width + x) * 4;
    sheet.data[p] = color[0];
    sheet.data[p + 1] = color[1];
    sheet.data[p + 2] = color[2];
  };
  for (const x of xs) for (let y = 0; y < sheet.height; y++) set(x, y);
  for (const y of ys) for (let x = 0; x < sheet.width; x++) set(x, y);
}
