/**
 * Book mode (§8.2.2, §8.6 書本連拍): remove fingers holding the page, split a two-page spread
 * at the gutter.
 */
import type { Rect, RgbaImage } from "./types.ts";
import { crop } from "./basics.ts";
import { boxBlur, maxFilter, minFilter } from "./internal/channel.ts";
import { isSkin } from "./internal/color.ts";
import { labelComponents } from "./internal/components.ts";
import { fastDownscale, upsamplePlane } from "./internal/resample.ts";
import { assertImage, median } from "./internal/util.ts";

export interface FingerDetection {
  /** Per-pixel coverage 0..255 at full resolution (feathered edge). */
  mask: Uint8Array;
  /** Finger regions in full-resolution pixels. */
  boxes: Rect[];
}

/**
 * Skin-tone regions touching the image border (fingers holding the page). Large skin-colored
 * areas (> 15% of the image, e.g. a wooden desk) are ignored.
 */
export function detectFingers(img: RgbaImage): FingerDetection {
  assertImage(img, "detectFingers");
  const { image: small, sx, sy } = fastDownscale(img, 400);
  const w = small.width;
  const h = small.height;
  const n = w * h;
  const d = small.data;
  let skin: Uint8Array = new Uint8Array(n);
  for (let i = 0, p = 0; i < n; i++, p += 4) skin[i] = isSkin(d[p], d[p + 1], d[p + 2]) ? 1 : 0;
  skin = maxFilter(minFilter(skin, w, h, 1), w, h, 1); // opening: drop specks
  const comps = labelComponents(skin, w, h, true);
  const keep = new Uint8Array(comps.count + 1);
  const boxes: Rect[] = [];
  for (let l = 1; l <= comps.count; l++) {
    const a = comps.area[l];
    if (a < 0.001 * n || a > 0.15 * n) continue;
    const touches = comps.minX[l] === 0 || comps.minY[l] === 0 || comps.maxX[l] === w - 1 || comps.maxY[l] === h - 1;
    if (!touches) continue;
    keep[l] = 1;
    boxes.push({
      x: comps.minX[l] / sx,
      y: comps.minY[l] / sy,
      width: (comps.maxX[l] - comps.minX[l] + 1) / sx,
      height: (comps.maxY[l] - comps.minY[l] + 1) / sy,
    });
  }
  const m = new Uint8Array(n);
  for (let i = 0; i < n; i++) if (keep[comps.labels[i]]) m[i] = 255;
  // Grow over the finger's soft edge / shadow, then feather while upsampling.
  const grown = maxFilter(m, w, h, 2);
  const soft = boxBlur(grown, w, h, 1);
  const full = upsamplePlane(soft, w, h, img.width, img.height);
  const mask = new Uint8Array(img.width * img.height);
  for (let i = 0; i < mask.length; i++) {
    const v = (full[i] - 40) * (255 / 175); // sharpen the feather a little
    mask[i] = v <= 0 ? 0 : v >= 255 ? 255 : v;
  }
  return { mask, boxes };
}

/** Remove fingers holding the page at the edges (skin-tone regions touching the border). */
export function removeFingers(img: RgbaImage): RgbaImage {
  assertImage(img, "removeFingers");
  const { mask, boxes } = detectFingers(img);
  const out = { width: img.width, height: img.height, data: new Uint8ClampedArray(img.data) };
  if (!boxes.length) return out;
  const W = img.width;
  const H = img.height;
  const s = img.data;
  const o = out.data;
  // Paper color: median of bright non-skin pixels in a ring around each finger.
  for (const b of boxes) {
    const pad = Math.max(4, Math.round(0.03 * Math.max(W, H)));
    const x0 = Math.max(0, Math.floor(b.x - pad));
    const y0 = Math.max(0, Math.floor(b.y - pad));
    const x1 = Math.min(W, Math.ceil(b.x + b.width + pad));
    const y1 = Math.min(H, Math.ceil(b.y + b.height + pad));
    const rs: number[] = [];
    const gs: number[] = [];
    const bs: number[] = [];
    const step = Math.max(1, Math.round(Math.sqrt(((x1 - x0) * (y1 - y0)) / 4000)));
    for (let y = y0; y < y1; y += step) {
      for (let x = x0; x < x1; x += step) {
        const i = y * W + x;
        if (mask[i] > 0) continue;
        const p = i * 4;
        if (isSkin(s[p], s[p + 1], s[p + 2])) continue;
        rs.push(s[p]);
        gs.push(s[p + 1]);
        bs.push(s[p + 2]);
      }
    }
    if (rs.length < 8) continue;
    // brightest half = paper (not text)
    const lum = rs.map((r, k) => 0.299 * r + 0.587 * gs[k] + 0.114 * bs[k]);
    const cut = median(lum);
    const pr: number[] = [];
    const pg: number[] = [];
    const pb: number[] = [];
    for (let k = 0; k < lum.length; k++) {
      if (lum[k] >= cut) {
        pr.push(rs[k]);
        pg.push(gs[k]);
        pb.push(bs[k]);
      }
    }
    const paper = [median(pr), median(pg), median(pb)];
    for (let y = Math.max(0, Math.floor(b.y - 2)); y < Math.min(H, Math.ceil(b.y + b.height + 2)); y++) {
      for (let x = Math.max(0, Math.floor(b.x - 2)); x < Math.min(W, Math.ceil(b.x + b.width + 2)); x++) {
        const i = y * W + x;
        const a = mask[i] / 255;
        if (a <= 0) continue;
        const p = i * 4;
        o[p] = s[p] * (1 - a) + paper[0] * a;
        o[p + 1] = s[p + 1] * (1 - a) + paper[1] * a;
        o[p + 2] = s[p + 2] * (1 - a) + paper[2] * a;
      }
    }
  }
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
  const { image: small, sx } = fastDownscale(img, 600);
  const w = small.width;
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
