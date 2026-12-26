/**
 * The paper under a finger: what lies right beside it goes on there, with its grain. And the shadow that the finger
 * throws on the paper around it is lifted, along a hard edge as well as a soft one; print in it keeps its contrast.
 */
import type { Rect, RgbaImage } from "../types.ts";
import { boxBlur, maxFilter, minFilter } from "./channel.ts";
import { opened, paperOn } from "./fingers.ts";
import type { PaperModel } from "./paper.ts";
import { fillUnknown } from "./pullpush.ts";
import { fastDownscale } from "./resample.ts";
import { median } from "./util.ts";

/** Shadows are lifted this far around a finger (share of the longer side) … */
const SHADOW = 0.04;
/** … where the paper beyond is up to this many times as light. What is darker than that is print. */
const DARKEST = 1.6;
/** Ink is darker than this share of the paper around it. */
const INK = 0.88;
/** Strokes of print are no thicker than twice this (pixels of the reduced page). */
const STROKE = 3;

/** A reduced page: its size, and what one of its pixels is to one of the page. */
export interface Reduced {
  w: number;
  h: number;
  sx: number;
  sy: number;
}

const lumaAt = (rgb: ArrayLike<number>, p: number): number => 0.299 * rgb[p] + 0.587 * rgb[p + 1] + 0.114 * rgb[p + 2];

/** What a plane over the reduced page (`k` values per pixel, interleaved) has at the pixel (x, y) of the page. */
export function between(plane: Float32Array, { w, h, sx, sy }: Reduced, x: number, y: number, out: Float32Array, k = 3): void {
  const u = Math.min(w - 1, Math.max(0, (x + 0.5) * sx - 0.5));
  const v = Math.min(h - 1, Math.max(0, (y + 0.5) * sy - 0.5));
  const x0 = u | 0;
  const y0 = v | 0;
  const right = x0 + 1 < w ? k : 0;
  const below = y0 + 1 < h ? k * w : 0;
  const a = k * (y0 * w + x0);
  const fx = u - x0;
  const fy = v - y0;
  for (let c = 0; c < k; c++) {
    out[c] = (plane[a + c] * (1 - fx) + plane[a + right + c] * fx) * (1 - fy) + (plane[a + below + c] * (1 - fx) + plane[a + below + right + c] * fx) * fy;
  }
}

/** Every channel closed over what is not hidden, r, g, b interleaved: strokes are gone, the edge of a shadow stays where it is. */
function lightOn(d: Uint8ClampedArray, hidden: Uint8Array, w: number, h: number): Float32Array {
  const out = new Float32Array(3 * w * h);
  for (let c = 0; c < 3; c++) {
    const plane = new Uint8Array(w * h);
    for (let i = 0; i < plane.length; i++) plane[i] = hidden[i] ? 0 : d[4 * i + c];
    const wide = maxFilter(plane, w, h, STROKE).map((v) => v || 255); // where all is hidden, nothing is known
    const closed = minFilter(wide, w, h, STROKE);
    for (let i = 0; i < closed.length; i++) out[3 * i + c] = closed[i];
  }
  return out;
}

/**
 * A shaded row or column of a table is no shadow: where one comes into the ring around a finger (even for `reach`
 * pixels before it), `lit` gets its colour there, as far as nothing lighter lies in between.
 */
function fieldsGoOn(lit: Float32Array, light: Float32Array, ring: Uint8Array, hidden: Uint8Array, w: number, h: number, reach: number): void {
  const luma = new Float32Array(w * h);
  for (let i = 0; i < luma.length; i++) luma[i] = lumaAt(light, 3 * i);
  const field = lit.slice();
  const found = new Uint8Array(w * h);
  // Along a line of `length` pixels, `step` apart, from `at` on. `from` lies outside of the ring, the next one in it.
  const along = (at: number, step: number, length: number): void => {
    for (let from = reach - 1; from < length - 1; from++) {
      if (ring[at + from * step] || !ring[at + (from + 1) * step]) continue;
      let [low, high] = [Infinity, 0];
      const mean = [0, 0, 0];
      for (let k = from - reach + 1; k <= from; k++) {
        const i = at + k * step;
        low = ring[i] ? 0 : Math.min(low, luma[i]);
        high = Math.max(high, luma[i]);
        for (let c = 0; c < 3; c++) mean[c] += light[3 * i + c] / reach;
      }
      if (high > 1.04 * low) continue;
      const level = lumaAt(mean, 0);
      for (let k = from + 1; k < length; k++) {
        const i = at + k * step;
        if (!ring[i] || hidden[i] || luma[i] > 1.04 * level) break;
        if (level >= 0.97 * lumaAt(lit, 3 * i) || level >= lumaAt(field, 3 * i)) continue;
        found[i] = 1;
        for (let c = 0; c < 3; c++) field[3 * i + c] = mean[c];
      }
    }
  };
  for (let y = 0; y < h; y++) {
    along(y * w, 1, w);
    along(y * w + w - 1, -1, w);
  }
  for (let x = 0; x < w; x++) {
    along(x, w, h);
    along((h - 1) * w + x, -w, h);
  }
  // What is only a line or two wide is a part of a long shadow that happens to be even.
  const wide = opened(found, w, h, 2);
  for (let i = 0; i < wide.length; i++) if (wide[i]) for (let c = 0; c < 3; c++) lit[3 * i + c] = field[3 * i + c];
}

/** How much lighter the page has to be made at its pixels, by its reduced picture. */
interface Lift {
  gain: Float32Array;
  light: Float32Array;
  /** 1 where the gain is the same all around. */
  even: Uint8Array;
}

/**
 * The gain for a pixel of the page. It jumps at the edge of a hard shadow, where the reduced page has a pixel that is
 * half of each: there it is that of the pixels around that are as light as this one.
 */
function liftAt({ gain, light, even }: Lift, by: Reduced, x: number, y: number, luma: number, out: Float32Array): void {
  const { w, h, sx, sy } = by;
  const u = Math.min(w - 1, Math.max(0, (x + 0.5) * sx - 0.5));
  const v = Math.min(h - 1, Math.max(0, (y + 0.5) * sy - 0.5));
  const cx = Math.round(u);
  const cy = Math.round(v);
  if (even[cy * w + cx]) return between(gain, by, x, y, out);
  let [sum, r, g, b] = [0, 0, 0, 0];
  for (let j = Math.max(0, cy - 1); j <= Math.min(h - 1, cy + 1); j++) {
    for (let i = Math.max(0, cx - 1); i <= Math.min(w - 1, cx + 1); i++) {
      const p = 3 * (j * w + i);
      const l = Math.max(1, lumaAt(light, p));
      const off = (luma - l) / (0.04 * l);
      const alike = 1 / (1 + off * off);
      const k = (1.6 - Math.abs(u - i)) * (1.6 - Math.abs(v - j)) * alike * alike;
      sum += k;
      r += k * gain[p];
      g += k * gain[p + 1];
      b += k * gain[p + 2];
    }
  }
  out[0] = r / sum;
  out[1] = g / sum;
  out[2] = b / sum;
}

/** What lies around the fingers, in the reduced picture of the page. */
interface Around extends Lift {
  /** The colour of the paper, also where a finger is. */
  fill: Float32Array;
  /** 1 on a finger and right beside it, where its blurred edge is mixed into the paper; falling to 0. */
  soft: Float32Array;
  /** So far from a finger its shadow is lifted. */
  reach: number;
}

function lookAround(img: RgbaImage, mask: Uint8Array, page: PaperModel, small: RgbaImage, by: Reduced): Around {
  const { width: W, height: H } = img;
  const { w, h, sx, sy } = by;
  const d = small.data;
  const n = w * h;
  const hidden = new Uint8Array(n);
  for (let y = 0; y < h; y++) {
    const row = Math.min(H - 1, Math.floor((y + 0.5) / sy)) * W;
    for (let x = 0; x < w; x++) if (mask[row + Math.min(W - 1, Math.floor((x + 0.5) / sx))]) hidden[y * w + x] = 1;
  }
  const reach = Math.max(3, Math.round(SHADOW * Math.max(w, h)));
  const ring = maxFilter(hidden, w, h, reach);
  const light = lightOn(d, hidden, w, h);
  const isPaper = paperOn(page, W, H);
  const paper = new Uint8Array(n);
  const beyond = new Uint8Array(n);
  for (let i = 0, p = 0; i < n; i++, p += 4) {
    if (hidden[i] || lumaAt(d, p) < INK * lumaAt(light, 3 * i) || !isPaper((i % w) / sx, Math.floor(i / w) / sy, d[p], d[p + 1], d[p + 2])) continue;
    paper[i] = 1;
    if (!ring[i]) beyond[i] = 1;
  }
  const lit = light.slice(); // the paper beyond the shadow, going on into it
  fillUnknown(lit, beyond, w, h);
  fieldsGoOn(lit, light, ring, hidden, w, h, reach);
  fillUnknown(light, hidden.map((v) => 1 - v), w, h);

  const gain = new Float32Array(3 * n).fill(1);
  const near = boxBlur(paper, w, h, 4);
  const steps = new Uint8Array(n);
  for (let i = 0, p = 0; i < n; i++, p += 3) {
    if (!ring[i]) continue;
    const k = lumaAt(lit, p) / Math.max(1, lumaAt(light, p));
    if (k > DARKEST) paper[i] = 0;
    // Where no paper is near (a coloured field), nothing tells.
    const t = Math.min(1, Math.max(0, (k - 1.005) / 0.015), Math.max(0, (DARKEST + 0.1 - k) / 0.1)) * Math.min(1, near[i] / 0.15);
    for (let c = 0; c < 3; c++) gain[p + c] = 1 + t * (Math.min(DARKEST + 0.1, Math.max(1, lit[p + c] / Math.max(1, light[p + c]))) - 1);
    steps[i] = 100 * (gain[p + 1] - 1);
  }
  const [most, least] = [maxFilter(steps, w, h, 1), minFilter(steps, w, h, 1)];
  const even = most.map((v, i) => (v - least[i] <= 1 ? 1 : 0));

  // The paper right beside the finger, less its shadow: further off it can have another colour.
  const rim = maxFilter(hidden, w, h, 2);
  for (let i = 0; i < n; i++) if (rim[i]) paper[i] = 0;
  const fill = new Float32Array(3 * n);
  const share = boxBlur(paper, w, h, 1);
  for (let c = 0; c < 3; c++) {
    const sum = boxBlur(Float32Array.from(paper, (v, i) => v * d[4 * i + c] * gain[3 * i + c]), w, h, 1);
    for (let i = 0; i < n; i++) if (paper[i]) fill[3 * i + c] = sum[i] / share[i];
  }
  if (!fillUnknown(fill, paper, w, h)) fill.set(lit);
  return { gain, light, even, fill, soft: boxBlur(rim, w, h, 2), reach };
}

/**
 * What the paper around a finger has beyond its smooth colour, in square tiles without print. As tiles, because pixel
 * by pixel it would be finer than the grain of a photo is.
 */
function grainAround({ data: s, width: W, height: H }: RgbaImage, around: Around, by: Reduced, box: Rect, tile: number): Float32Array[] {
  const pad = Math.max(6, Math.round(SHADOW * Math.max(W, H)));
  const [gain, fill, soft] = [new Float32Array(3), new Float32Array(3), new Float32Array(1)];
  const tiles: Float32Array[] = [];
  const one = new Float32Array(3 * tile * tile);
  const clean = (x0: number, y0: number): boolean => {
    for (let k = 0, q = 0; k < tile * tile; k++) {
      const x = x0 + (k % tile);
      const y = y0 + Math.floor(k / tile);
      const p = 4 * (y * W + x);
      between(around.soft, by, x, y, soft, 1);
      if (soft[0] > 0) return false;
      between(around.fill, by, x, y, fill);
      liftAt(around, by, x, y, lumaAt(s, p), gain);
      for (let c = 0; c < 3; c++) {
        const v = s[p + c] * gain[c] - fill[c];
        if (Math.abs(v) > 14) return false; // more than that is ink
        one[q++] = v;
      }
    }
    return true;
  };
  for (let y = Math.max(0, Math.floor(box.y - pad)); y + tile <= Math.min(H, box.y + box.height + pad); y += tile / 2) {
    for (let x = Math.max(0, Math.floor(box.x - pad)); x + tile <= Math.min(W, box.x + box.width + pad); x += tile / 2) if (clean(x, y)) tiles.push(one.slice());
  }
  // The quieter half: pale print can lie in the others.
  const power = tiles.map((v) => v.reduce((sum, q) => sum + q * q, 0));
  const middle = median(power);
  return tiles.filter((_, k) => power[k] <= middle);
}

/** An even mix of numbers, always the same one for a place. */
const scatter = (x: number, y: number): number => {
  const v = Math.imul(x + 1, 0x9e3779b1) ^ Math.imul(y + 1, 0x85ebca77);
  return Math.imul(v ^ (v >>> 15), 0x2c1b3c6d) >>> 8;
};

/** A page without the fingers that `mask` covers (0–255 per pixel) within `boxes`. It is looked at reduced to `side`. */
export function uncover(img: RgbaImage, mask: Uint8Array, boxes: Rect[], page: PaperModel, side: number): RgbaImage {
  const { width: W, height: H, data: s } = img;
  const { image: small, sx, sy } = fastDownscale(img, side);
  const by: Reduced = { w: small.width, h: small.height, sx, sy };
  const around = lookAround(img, mask, page, small, by);
  const out = new Uint8ClampedArray(s);
  const done = new Uint8Array(W * H);
  const pad = Math.ceil((around.reach + 1) / Math.min(sx, sy));
  const [gain, fill, soft] = [new Float32Array(3), new Float32Array(3), new Float32Array(1)];
  for (const box of boxes) {
    let tile = 16;
    let grain = grainAround(img, around, by, box, tile);
    if (grain.length < 6) grain = grainAround(img, around, by, box, (tile = 8));
    const x0 = Math.max(0, Math.floor(box.x - pad));
    const x1 = Math.min(W, Math.ceil(box.x + box.width + pad));
    const y1 = Math.min(H, Math.ceil(box.y + box.height + pad));
    for (let y = Math.max(0, Math.floor(box.y - pad)); y < y1; y++) {
      for (let x = x0; x < x1; x++) {
        const i = y * W + x;
        if (done[i]) continue;
        done[i] = 1;
        const p = 4 * i;
        liftAt(around, by, x, y, lumaAt(s, p), gain);
        const r = s[p] * gain[0];
        const g = s[p + 1] * gain[1];
        const b = s[p + 2] * gain[2];
        out[p] = r;
        out[p + 1] = g;
        out[p + 2] = b;
        between(around.soft, by, x, y, soft, 1);
        if (soft[0] <= 0) continue;
        between(around.fill, by, x, y, fill);
        // Right beside the finger the paper is filled in as well, but not the print.
        const pale = Math.min(1, Math.max(0, ((0.299 * r + 0.587 * g + 0.114 * b) / Math.max(1, lumaAt(fill, 0)) - 0.8) / 0.06));
        const a = Math.max(mask[i] / 255, Math.min(1, soft[0]) * pale);
        const at = grain.length ? grain[scatter(Math.floor(x / tile), Math.floor(y / tile)) % grain.length] : null;
        const k = 3 * ((y % tile) * tile + (x % tile));
        out[p] = r * (1 - a) + (fill[0] + (at ? at[k] : 0)) * a;
        out[p + 1] = g * (1 - a) + (fill[1] + (at ? at[k + 1] : 0)) * a;
        out[p + 2] = b * (1 - a) + (fill[2] + (at ? at[k + 2] : 0)) * a;
      }
    }
  }
  return { width: W, height: H, data: out };
}
