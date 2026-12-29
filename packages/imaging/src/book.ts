/**
 * Book mode (§8.2.2, §8.6 書本連拍): remove fingers holding the page, split a two-page spread
 * at the gutter.
 */
import type { Rect, RgbaImage } from "./types.ts";
import { crop } from "./basics.ts";
import { boxBlur, maxFilter } from "./internal/channel.ts";
import { labelComponents } from "./internal/components.ts";
import { fingersOn } from "./internal/fingers.ts";
import { native } from "./internal/native.ts";
import { PAGE_PAPER, paperOf, rememberPaper } from "./internal/paper.ts";
import { fastDownscale } from "./internal/resample.ts";
import { between, uncover } from "./internal/uncover.ts";
import { assertImage, median } from "./internal/util.ts";

export interface FingerDetection {
  /** Per-pixel coverage 0..255 at full resolution (feathered edge). */
  mask: Uint8Array;
  /** Finger regions in full-resolution pixels. */
  boxes: Rect[];
}

/** Fewer pixels than a finger needs to look round would be left of it on a till receipt, were the length alone to count. */
const fingerSide = (w: number, h: number): number => Math.round(400 * Math.min(3, Math.max(1, Math.max(w, h) / Math.min(w, h) / 1.5)));

/**
 * Fingers holding the page: regions with the colour of skin that reach in from the border of the image, lie
 * on paper and are round (internal/fingers.ts). A photograph has none: what a finger hides there no paper can fill,
 * and most of what looks like one is part of the picture.
 */
export function detectFingers(img: RgbaImage): FingerDetection {
  assertImage(img, "detectFingers");
  const done = native()?.fingers(img);
  if (done) return done;
  const W = img.width;
  const H = img.height;
  const mask = new Uint8Array(W * H);
  const boxes: Rect[] = [];
  const page = paperOf(img);
  if (page.photo || page.paperFraction < PAGE_PAPER) return { mask, boxes };
  const { image: small, sx, sy } = fastDownscale(img, fingerSide(W, H));
  const w = small.width;
  const h = small.height;
  const m = fingersOn(small, page);
  if (!m) return { mask, boxes };
  // Grow over the finger's soft edge / shadow, then feather while upsampling.
  const comps = labelComponents(m, w, h, true);
  const soft = boxBlur(maxFilter(m, w, h, 2), w, h, 1);
  // Upsample only around the fingers (the mask is 0 elsewhere).
  const by = { w, h, sx, sy };
  const v1 = new Float32Array(1);
  const mx = Math.ceil(4 / sx);
  const my = Math.ceil(4 / sy);
  for (let l = 1; l <= comps.count; l++) {
    const b = { x: comps.minX[l] / sx, y: comps.minY[l] / sy, width: (comps.maxX[l] - comps.minX[l] + 1) / sx, height: (comps.maxY[l] - comps.minY[l] + 1) / sy };
    boxes.push(b);
    for (let y = Math.max(0, Math.floor(b.y) - my); y < Math.min(H, Math.ceil(b.y + b.height) + my); y++) {
      for (let x = Math.max(0, Math.floor(b.x) - mx); x < Math.min(W, Math.ceil(b.x + b.width) + mx); x++) {
        between(soft, by, x, y, v1, 1);
        const v = (v1[0] - 40) * (255 / 175); // sharpen the feather a little
        mask[y * W + x] = v <= 0 ? 0 : v >= 255 ? 255 : v;
      }
    }
  }
  return { mask, boxes };
}

/**
 * Remove fingers holding the page at the edges (`detectFingers`). The paper right beside a finger goes on in its
 * place, with its grain, and the shadow it throws on the paper around it (up to 4 % of the image size away) is
 * lifted; print in the shadow keeps its contrast, shaded rows and columns of a table stay shaded. What is under the
 * finger cannot be recovered.
 */
export function removeFingers(img: RgbaImage): RgbaImage {
  assertImage(img, "removeFingers");
  const done = native()?.withoutFingers(img);
  if (done) return done;
  const { mask, boxes } = detectFingers(img);
  const page = paperOf(img);
  if (boxes.length) return uncover(img, mask, boxes, page, Math.round(1.28 * fingerSide(img.width, img.height)));
  const out = { width: img.width, height: img.height, data: new Uint8ClampedArray(img.data) };
  rememberPaper(out, page);
  return out;
}

export interface GutterEstimate {
  /** Split column in full-resolution pixels. */
  x: number;
  /** 0..1 — how clearly a gutter (shadow valley / empty band) was found. */
  confidence: number;
}

/**
 * Find the gutter of a two-page spread: the column between 30% and 70% of the width that is
 * darkest (binding shadow) and emptiest (no text), with a mild preference for the center.
 */
export function findBookGutter(img: RgbaImage): GutterEstimate {
  assertImage(img, "findBookGutter");
  const done = native()?.gutter(img);
  if (done) return done;
  const { image: small, sx } = fastDownscale(img, 600);
  const w = small.width;
  if (w < 3) return { x: Math.round(img.width / 2), confidence: 0 };
  const h = small.height;
  const d = small.data;
  const y0 = Math.floor(h * 0.05);
  const y1 = Math.max(y0 + 1, Math.ceil(h * 0.95));
  const lum = new Float32Array(w);
  const ink = new Float32Array(w);
  const L = new Float32Array(w * h);
  for (let i = 0, p = 0; i < w * h; i++, p += 4) L[i] = 0.299 * d[p] + 0.587 * d[p + 1] + 0.114 * d[p + 2];
  for (let y = y0; y < y1; y++) {
    const row = y * w;
    for (let x = 1; x < w - 1; x++) {
      lum[x] += L[row + x];
      ink[x] += Math.abs(L[row + x + 1] - L[row + x - 1]);
    }
  }
  const rows = y1 - y0;
  for (let x = 0; x < w; x++) {
    lum[x] /= rows;
    ink[x] /= rows;
  }
  lum[0] = lum[1];
  lum[w - 1] = lum[w - 2];
  const r = Math.max(1, Math.round(w * 0.01));
  const sLum = boxBlur(lum, w, 1, r);
  const sInk = boxBlur(ink, w, 1, Math.max(2, Math.round(w * 0.02)));
  const a = Math.floor(w * 0.3);
  const b = Math.ceil(w * 0.7);
  let lMin = Infinity;
  let lMax = -Infinity;
  let iMax = 1e-6;
  for (let x = a; x < b; x++) {
    lMin = Math.min(lMin, sLum[x]);
    lMax = Math.max(lMax, sLum[x]);
    iMax = Math.max(iMax, sInk[x]);
  }
  const range = Math.max(1e-6, lMax - lMin);
  let best = (a + b) >> 1;
  let bestScore = -Infinity;
  for (let x = a; x < b; x++) {
    const shadow = (lMax - sLum[x]) / range;
    const empty = 1 - sInk[x] / iMax;
    const center = 1 - Math.abs(x - w / 2) / (0.2 * w);
    const score = 0.5 * shadow + 0.35 * empty + 0.15 * center;
    if (score > bestScore) {
      bestScore = score;
      best = x;
    }
  }
  const depth = Math.min(1, range / 30); // a 30-level shadow valley = clear gutter
  const emptiness = 1 - sInk[best] / iMax;
  const confidence = Math.max(0, Math.min(1, 0.6 * depth + 0.4 * emptiness));
  return { x: Math.round((best + 0.5) / sx), confidence };
}

/**
 * Lift the gutter shadow of a book spread (and other vertical shading bands) to the page's own
 * paper tone. Per column and channel, the paper level is the 85th percentile over the rows (text
 * covers far less than 15 % of a column); columns darker than the bright paper get a gain
 * `paper / column` (1…maxGain, never darkened). Unlike `removeShadows` the paper keeps its color
 * (cream stays cream) and nothing outside the shadow changes. Background columns (much darker
 * than paper, e.g. the table beside the book) are left alone.
 */
export function removeGutterShadow(img: RgbaImage, opts: { maxGain?: number } = {}): RgbaImage {
  assertImage(img, "removeGutterShadow");
  const maxGain = opts.maxGain ?? 3;
  const done = native()?.withoutGutter(img, maxGain);
  if (done) return done;
  const { image: small } = fastDownscale(img, 640);
  const w = small.width;
  const h = small.height;
  const d = small.data;
  const y0 = Math.floor(h * 0.04);
  const y1 = Math.max(y0 + 1, Math.ceil(h * 0.96));
  const rows = y1 - y0;
  const level = [new Float32Array(w), new Float32Array(w), new Float32Array(w)];
  const hist = new Int32Array(256);
  const target = Math.floor(rows * 0.85);
  for (let c = 0; c < 3; c++) {
    for (let x = 0; x < w; x++) {
      hist.fill(0);
      for (let y = y0; y < y1; y++) hist[d[(y * w + x) * 4 + c]]++;
      let acc = 0;
      let v = 255;
      for (let k = 0; k < 256; k++) {
        acc += hist[k];
        if (acc > target) {
          v = k;
          break;
        }
      }
      level[c][x] = v;
    }
  }
  const sm = level.map((p) => boxBlur(p, w, 1, Math.max(1, Math.round(w / 300))));
  const lum = new Float32Array(w);
  for (let x = 0; x < w; x++) lum[x] = 0.299 * sm[0][x] + 0.587 * sm[1][x] + 0.114 * sm[2][x];
  const sorted = Float32Array.from(lum).sort();
  const ref = sorted[Math.floor(w * 0.9)];
  const refRgb = [0, 1, 2].map((c) => {
    const vals: number[] = [];
    for (let x = 0; x < w; x++) if (lum[x] >= ref * 0.97) vals.push(sm[c][x]);
    return vals.length ? median(vals) : 255;
  });
  const gains = [new Float32Array(w), new Float32Array(w), new Float32Array(w)];
  let any = false;
  for (let x = 0; x < w; x++) {
    // background (table, cover) far darker than paper: leave it
    const paperLike = lum[x] >= 0.3 * ref;
    for (let c = 0; c < 3; c++) {
      const g = paperLike ? Math.min(maxGain, Math.max(1, refRgb[c] / Math.max(1, sm[c][x]))) : 1;
      gains[c][x] = g;
      if (g > 1.02) any = true;
    }
  }
  const out = { width: img.width, height: img.height, data: new Uint8ClampedArray(img.data) };
  if (!any) return out;
  // Smooth the transition into background columns, then apply per full-resolution column.
  const W = img.width;
  const H = img.height;
  const gFull = gains.map((g) => {
    const sg = boxBlur(g, w, 1, 1);
    const full = new Float32Array(W);
    for (let x = 0; x < W; x++) {
      let u = ((x + 0.5) * w) / W - 0.5;
      if (u < 0) u = 0;
      if (u > w - 1) u = w - 1;
      const i0 = Math.floor(u);
      const i1 = Math.min(w - 1, i0 + 1);
      full[x] = sg[i0] + (sg[i1] - sg[i0]) * (u - i0);
    }
    return full;
  });
  const o = out.data;
  const [gr, gg, gb] = gFull;
  for (let y = 0; y < H; y++) {
    let p = y * W * 4;
    for (let x = 0; x < W; x++, p += 4) {
      o[p] = o[p] * gr[x];
      o[p + 1] = o[p + 1] * gg[x];
      o[p + 2] = o[p + 2] * gb[x];
    }
  }
  return out;
}

/** Book mode: split a two-page spread at the gutter. */
export function splitBookSpread(img: RgbaImage, opts: { gutterX?: number } = {}): [RgbaImage, RgbaImage] {
  assertImage(img, "splitBookSpread");
  if (img.width < 2) throw new RangeError("@freedomscan/imaging: splitBookSpread: image too narrow");
  const gx = opts.gutterX ?? findBookGutter(img).x;
  const x = Math.min(img.width - 1, Math.max(1, Math.round(gx)));
  return [
    crop(img, { x: 0, y: 0, width: x, height: img.height }),
    crop(img, { x, y: 0, width: img.width - x, height: img.height }),
  ];
}
