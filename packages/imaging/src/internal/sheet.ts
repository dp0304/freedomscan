/**
 * A part of a page at full resolution, seen relative to its paper — and new paper for the holes in
 * it: the local paper colour (light and shadows go on), its grain, and the rules that cross.
 */
import { largePictures } from "../looks.ts";
import type { RgbaImage } from "../types.ts";
import { connectedRuns } from "./components.ts";
import { dilatePacked, maxRect, opening } from "./morph.ts";
import { paperDivider, type PaperGain, paperGain, type PaperModel, paperOf } from "./paper.ts";
import { fillUnknown } from "./pullpush.ts";
import { packedPixels } from "./resample.ts";
import { type Rule, ruleAt } from "./rules.ts";
import { sparsePage } from "./sparse.ts";
import { clamp } from "./util.ts";

/** Pixel rectangle, right / bottom exclusive. */
export interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export interface Sheet {
  img: RgbaImage;
  box: Box;
  w: number;
  h: number;
  /** Pixels relative to the background (packed RGBA, background = 255). */
  rel: Int32Array;
  /** Darkness relative to the background, by the darkest channel. */
  dark: Uint8Array;
  /** Median darkness of the blank background, and the darkness from which a pixel is ink. */
  base: number;
  level: number;
  /** Longest side of the whole page. */
  side: number;
  model: PaperModel;
  /** Large pictures and fills, on the model's grid (255 = inside). */
  fills: Uint8Array;
}

/** Background per model: the paper, and inside fills and large pictures their own local colour. */
const grounds = new WeakMap<PaperModel, { gain: PaperGain; fills: Uint8Array }>();

export function groundOf(img: RgbaImage): { model: PaperModel; gain: PaperGain; fills: Uint8Array } {
  const model = paperOf(img);
  const known = grounds.get(model);
  if (known) return { model, ...known };
  const { gw, gh } = model;
  const fills = largePictures(sparsePage(img, model));
  const gain = paperGain(model);
  // light fills of any size (table headers, highlighted cells) are background, too; dark ones that
  // are not large may just as well be thick strokes
  const other = new Uint8Array(gw * gh);
  for (let i = 0; i < other.length; i++) other[i] = model.paper[i] ? 0 : 255;
  const local = maxRect(opening(other, gw, gh, 2), gw, gh, 1, 1);
  if (local.includes(255)) {
    const r = Math.max(2, Math.round(Math.max(gw, gh) / 110));
    const closed = dilatePacked(dilatePacked(packedPixels(model.small.data), gw, gh, r), gw, gh, r, true);
    const light = 0.5 * (model.level[0] + 2 * model.level[1] + model.level[2]);
    const k = 4096 * 255;
    for (let i = 0; i < closed.length; i++) {
      const c = closed[i];
      if (!fills[i] && (!local[i] || (c & 255) + 2 * ((c >>> 8) & 255) + ((c >>> 16) & 255) < light)) continue;
      gain.r[i] = k / Math.max(1, closed[i] & 255);
      gain.g[i] = k / Math.max(1, (closed[i] >>> 8) & 255);
      gain.b[i] = k / Math.max(1, (closed[i] >>> 16) & 255);
    }
  }
  grounds.set(model, { gain, fills });
  return { model, gain, fills };
}

/**
 * The sheet of a box. `area` (≠ 0 inside the target, one byte per pixel of the box): a dark patch that
 * the target covers — a blot, a sticker, a black box — is not background, however large it is.
 */
export function sheetOf(img: RgbaImage, box: Box, area: Uint8Array | null = null): Sheet {
  const ground = groundOf(img);
  const { model } = ground;
  const w = box.x1 - box.x0;
  const h = box.y1 - box.y0;
  const { gain, fills } = area ? uncovered(img, ground, box, area) : ground;
  const rel = new Int32Array(w * h);
  const dark = new Uint8Array(w * h);
  const divider = paperDivider(img, gain);
  const hist = new Uint32Array(256);
  for (let y = 0, i = 0; y < h; y++) {
    const Y = y + box.y0;
    if (y === 0 || Y % divider.group === 0) divider.prepare(Y, box.x0, box.x1);
    divider.row(Y, box.x0, box.x1, rel, y * w, null, 0);
    for (const e = i + w; i < e; i++) {
      const p = rel[i];
      const r = p & 255;
      const g = (p >>> 8) & 255;
      const b = (p >>> 16) & 255;
      const m = r < g ? (r < b ? r : b) : g < b ? g : b;
      dark[i] = 255 - m;
      hist[255 - m]++;
    }
  }
  // blank background: the peak of light values; its spread upwards is noise
  let blank = 0;
  for (let v = 0; v < 48; v++) blank += hist[v];
  const at = (q: number): number => {
    let acc = 0;
    for (let v = 0; v < 48; v++) if ((acc += hist[v]) >= q * blank) return v;
    return 0;
  };
  const base = at(0.5);
  const level = clamp(base + Math.max(9, 3.5 * (at(0.8) - base)), 10, 48);
  return { img, box, w, h, rel, dark, base, level, side: Math.max(img.width, img.height), model, fills };
}

/** The ground without the fills that lie mostly under the target. */
function uncovered(img: RgbaImage, g: { model: PaperModel; gain: PaperGain; fills: Uint8Array }, box: Box, area: Uint8Array): { gain: PaperGain; fills: Uint8Array } {
  const { model } = g;
  const { gw, gh } = model;
  const other = new Uint8Array(gw * gh);
  for (let i = 0; i < other.length; i++) other[i] = model.paper[i] ? 0 : 1;
  const runs = connectedRuns(opening(other, gw, gh, 1), gw, gh, false);
  const total = new Int32Array(runs.count + 1);
  const under = new Int32Array(runs.count + 1);
  const w = box.x1 - box.x0;
  const touched = (x: number, y: number): boolean => {
    const X = Math.floor(((x + 0.5) * img.width) / gw) - box.x0;
    const Y = Math.floor(((y + 0.5) * img.height) / gh) - box.y0;
    return X >= 0 && Y >= 0 && X < w && Y < box.y1 - box.y0 && area[Y * w + X] !== 0;
  };
  for (let y = 0; y < gh; y++) {
    for (let k = runs.start[y]; k < runs.start[y + 1]; k++) {
      total[runs.component[k]] += runs.to[k] - runs.from[k];
      for (let x = runs.from[k]; x < runs.to[k]; x++) if (touched(x, y)) under[runs.component[k]]++;
    }
  }
  if (!under.some((n, c) => n > 0.6 * total[c])) return g;
  const plain = paperGain(model);
  const gain: PaperGain = { gw, gh, r: g.gain.r.slice(), g: g.gain.g.slice(), b: g.gain.b.slice() };
  const fills = g.fills.slice();
  const gone = new Uint8Array(gw * gh);
  for (let y = 0; y < gh; y++) {
    for (let k = runs.start[y]; k < runs.start[y + 1]; k++) if (under[runs.component[k]] > 0.6 * total[runs.component[k]]) gone.fill(1, y * gw + runs.from[k], y * gw + runs.to[k]);
  }
  const wide = maxRect(gone, gw, gh, 2, 2);
  for (let i = 0; i < wide.length; i++) {
    if (!wide[i]) continue;
    fills[i] = 0;
    gain.r[i] = plain.r[i];
    gain.g[i] = plain.g[i];
    gain.b[i] = plain.b[i];
  }
  return { gain, fills };
}

/** The colour of blank background everywhere on the sheet, on a grid of 4-pixel cells. */
export interface Ground {
  gw: number;
  gh: number;
  rgb: Float32Array;
}

const CELL = 4;

/** Background colour from the pixels where `blank` is 1, interpolated smoothly elsewhere. */
export function groundUnder(s: Sheet, blank: Uint8Array): Ground | null {
  const { w, h, box } = s;
  const src = packedPixels(s.img.data);
  const W = s.img.width;
  const gw = Math.ceil(w / CELL);
  const gh = Math.ceil(h / CELL);
  const rgb = new Float32Array(3 * gw * gh);
  const count = new Uint8Array(gw * gh);
  for (let y = 0; y < h; y++) {
    const o = (y >> 2) * gw;
    const at = (y + box.y0) * W + box.x0;
    for (let x = 0, i = y * w; x < w; x++, i++) {
      if (!blank[i]) continue;
      const c = o + (x >> 2);
      const p = src[at + x];
      rgb[3 * c] += p & 255;
      rgb[3 * c + 1] += (p >>> 8) & 255;
      rgb[3 * c + 2] += (p >>> 16) & 255;
      count[c]++;
    }
  }
  for (let c = 0; c < count.length; c++) {
    const n = count[c];
    if (n < 5) {
      count[c] = 0;
      continue;
    }
    rgb[3 * c] /= n;
    rgb[3 * c + 1] /= n;
    rgb[3 * c + 2] /= n;
    count[c] = 1;
  }
  const known = count.slice();
  if (!fillUnknown(rgb, count, gw, gh)) return null;
  // a few pixels per cell are still noisy: smooth (1 2 1)², twice where the colour is made up
  smooth(rgb, gw, gh);
  if (known.includes(0)) {
    const again = rgb.slice();
    smooth(again, gw, gh);
    for (let c = 0; c < known.length; c++) if (!known[c]) for (let k = 0; k < 3; k++) rgb[3 * c + k] = again[3 * c + k];
  }
  return { gw, gh, rgb };
}

function smooth(p: Float32Array, w: number, h: number): void {
  const t = new Float32Array(p.length);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = 3 * (y * w + x);
      const l = x > 0 ? 3 : 0;
      const r = x + 1 < w ? 3 : 0;
      for (let c = 0; c < 3; c++) t[i + c] = 0.25 * (p[i - l + c] + 2 * p[i + c] + p[i + r + c]);
    }
  }
  for (let y = 0; y < h; y++) {
    const u = y > 0 ? 3 * w : 0;
    const d = y + 1 < h ? 3 * w : 0;
    for (let i = 3 * y * w, e = i + 3 * w; i < e; i++) p[i] = 0.25 * (t[i - u] + 2 * t[i] + t[i + d]);
  }
}

/** Background colour at pixel (x, y) of the sheet. */
export function groundAt(g: Ground, x: number, y: number, out: Float32Array): void {
  const u = clamp((x + 0.5) / CELL - 0.5, 0, g.gw - 1);
  const v = clamp((y + 0.5) / CELL - 0.5, 0, g.gh - 1);
  const x0 = Math.floor(u);
  const y0 = Math.floor(v);
  const fx = u - x0;
  const fy = v - y0;
  const a = 3 * (y0 * g.gw + x0);
  const r = x0 + 1 < g.gw ? 3 : 0;
  const d = y0 + 1 < g.gh ? 3 * g.gw : 0;
  const { rgb } = g;
  for (let c = 0; c < 3; c++) {
    const t = rgb[a + c] + (rgb[a + r + c] - rgb[a + c]) * fx;
    const b = rgb[a + d + c] + (rgb[a + d + r + c] - rgb[a + d + c]) * fx;
    out[c] = t + (b - t) * fy;
  }
}

/** Blank pixels: no ink within `r` pixels and outside `hole`. */
export function blankOf(s: Sheet, hole: Uint8Array | null, r: number): Uint8Array {
  const ink = new Uint8Array(s.w * s.h);
  for (let i = 0; i < ink.length; i++) ink[i] = (s.level - 1 - s.dark[i]) >>> 31;
  const near = maxRect(ink, s.w, s.h, r, r);
  for (let i = 0; i < near.length; i++) near[i] = near[i] || hole?.[i] ? 0 : 1;
  return near;
}

/**
 * Grain: what the camera, the paper and JPEG add to the smooth background, taken from the blank
 * blocks closest to the hole and dealt out in small randomly placed pieces, so that nothing repeats.
 */
class Grain {
  private readonly blocks: Int16Array[] = [];
  private static readonly B = 24;
  /** RMS of the grain. */
  rms = 0;

  constructor(s: Sheet, ground: Ground, blank: Uint8Array, cx: number, cy: number) {
    const B = Grain.B;
    const { w, h } = s;
    const spots: [distance: number, x: number, y: number][] = [];
    // blank blocks, by a summed area table on an 8-pixel lattice
    const sums = new Int32Array((w + 1) * (h + 1));
    for (let y = 0; y < h; y++) {
      let row = 0;
      for (let x = 0; x < w; x++) {
        row += blank[y * w + x];
        sums[(y + 1) * (w + 1) + x + 1] = sums[y * (w + 1) + x + 1] + row;
      }
    }
    for (let y = 0; y + B <= h; y += 8) {
      for (let x = 0; x + B <= w; x += 8) {
        const n = sums[(y + B) * (w + 1) + x + B] - sums[y * (w + 1) + x + B] - sums[(y + B) * (w + 1) + x] + sums[y * (w + 1) + x];
        if (n === B * B) spots.push([Math.abs(x + B / 2 - cx) + Math.abs(y + B / 2 - cy), x, y]);
      }
    }
    spots.sort((a, b) => a[0] - b[0]);
    const src = packedPixels(s.img.data);
    const rgb = new Float32Array(3);
    let sum = 0;
    let n = 0;
    const taken: [number, number][] = [];
    for (const [, x0, y0] of spots) {
      if (taken.length >= 12) break;
      if (taken.some(([a, b]) => Math.abs(a - x0) < B && Math.abs(b - y0) < B)) continue;
      taken.push([x0, y0]);
      const block = new Int16Array(3 * B * B); // 4 fractional bits
      const mean = [0, 0, 0];
      for (let y = 0, k = 0; y < B; y++) {
        for (let x = 0; x < B; x++, k += 3) {
          const p = src[(y + y0 + s.box.y0) * s.img.width + x + x0 + s.box.x0];
          groundAt(ground, x + x0, y + y0, rgb);
          for (let c = 0; c < 3; c++) {
            const d = 16 * (((p >>> (8 * c)) & 255) - rgb[c]);
            block[k + c] = clamp(d, -640, 640);
            mean[c] += d / (B * B);
          }
        }
      }
      for (let k = 0; k < block.length; k++) {
        block[k] -= mean[k % 3];
        sum += (block[k] / 16) ** 2;
        n++;
      }
      this.blocks.push(block);
    }
    this.rms = n ? Math.sqrt(sum / n) : 0;
  }

  /** Adds the grain of pixel (x, y) to `rgb`. */
  add(x: number, y: number, rgb: Float32Array): void {
    const n = this.blocks.length;
    if (!n) return;
    const B = Grain.B;
    // 12-pixel pieces, each from a random place (and mirrored at random) in one of the blocks
    let r = Math.imul((x / 12) | 0, 0x2545f491) ^ Math.imul((y / 12) | 0, 0x6c8e9cf5);
    r = Math.imul(r ^ (r >>> 15), 0x2c1b3c6d);
    r ^= r >>> 13;
    const block = this.blocks[(r >>> 4) % n];
    let u = (x % 12) + ((r >>> 12) % (B - 11));
    let v = (y % 12) + ((r >>> 18) % (B - 11));
    if (r & 1) u = B - 1 - u;
    if (r & 2) v = B - 1 - v;
    const k = 3 * (v * B + u);
    rgb[0] += block[k] / 16;
    rgb[1] += block[k + 1] / 16;
    rgb[2] += block[k + 2] / 16;
  }
}

/** Colours across a rule relative to the paper, in quarter pixels from its centre. */
interface Profile {
  reach: number;
  rgb: Float32Array;
}

/** Pixels on each side of a rule's centre that belong to it (with its soft edge). */
export const ruleReach = (r: Rule): number => Math.ceil(r.thick / 2 + 1.5);

/** What a rule looks like, measured where nothing touches it. */
function profileOf(s: Sheet, rule: Rule, hole: Uint8Array): Profile {
  const K = ruleReach(rule);
  const bins = 8 * K + 1;
  const sum = new Float64Array(3 * bins);
  const count = new Float64Array(bins);
  const { w, h, rel, dark, level } = s;
  const along = rule.horizontal ? 1 : w;
  const across = rule.horizontal ? w : 1;
  const breadth = rule.horizontal ? h : w;
  const take = (strict: boolean): void => {
    for (let t = rule.from; t <= rule.to; t++) {
      const c = ruleAt(rule, t);
      const m = Math.round(c);
      if (m - K - 1 < 0 || m + K + 1 >= breadth) continue;
      const i = m * across + t * along;
      let ok = !hole[i];
      if (strict) for (let d = K; ok && d <= K + 1; d++) ok = dark[i - d * across] < level && dark[i + d * across] < level && !hole[i - d * across] && !hole[i + d * across];
      if (!ok) continue;
      for (let d = -K; d <= K; d++) {
        const q = Math.round(4 * (m + d - c)) + 4 * K;
        if (q < 0 || q >= bins) continue;
        const p = rel[i + d * across];
        sum[3 * q] += p & 255;
        sum[3 * q + 1] += (p >>> 8) & 255;
        sum[3 * q + 2] += (p >>> 16) & 255;
        count[q]++;
      }
    }
  };
  take(true);
  if (count.reduce((a, b) => a + b, 0) < 12 * bins * 0.25) take(false);
  const rgb = new Float32Array(3 * bins).fill(255);
  const known = Array.from({ length: bins }, (_, q) => q).filter((q) => count[q] > 0);
  for (let q = 0; known.length && q < bins; q++) {
    // nearest measured bins on both sides
    let a = known[0];
    let b = known[known.length - 1];
    for (const k of known) {
      if (k <= q) a = k;
      if (k >= q) {
        b = k;
        break;
      }
    }
    const f = b > a ? clamp((q - a) / (b - a), 0, 1) : 0;
    for (let c = 0; c < 3; c++) rgb[3 * q + c] = (sum[3 * a + c] / count[a]) * (1 - f) + (sum[3 * b + c] / count[b]) * f;
  }
  return { reach: K, rgb };
}

/**
 * Fills the hole (255 = hole) with paper: colour, grain and the rules that run through; written to
 * `out` (the whole image, packed). A soft seam of one pixel hides the edge.
 */
export function fillWithPaper(s: Sheet, hole: Uint8Array, rules: readonly Rule[], out: Int32Array): boolean {
  const { w, h, box } = s;
  const n = w * h;
  const r = clamp(Math.round(s.side / 1200), 1, 3);
  const blank = blankOf(s, hole, r);
  const ground = groundUnder(s, blank);
  if (!ground) return false;
  let sx = 0;
  let sy = 0;
  let m = 0;
  for (let y = 0, i = 0; y < h; y++) {
    for (let x = 0; x < w; x++, i++) {
      if (!hole[i]) continue;
      sx += x;
      sy += y;
      m++;
    }
  }
  if (!m) return true;
  const grain = new Grain(s, ground, blank, sx / m, sy / m);
  // rules: which one (if any) decides the colour of a pixel, by darkness
  const seam = maxRect(hole, w, h, 1, 1);
  const line = new Map<number, [number, number, number]>();
  for (const rule of rules) {
    let profile: Profile | null = null;
    const across = rule.horizontal ? w : 1;
    const along = rule.horizontal ? 1 : w;
    const K = ruleReach(rule);
    for (let t = Math.max(0, rule.from); t <= Math.min(rule.horizontal ? w - 1 : h - 1, rule.to); t++) {
      const c = ruleAt(rule, t);
      for (let y = Math.max(0, Math.ceil(c - K)); y <= Math.min((rule.horizontal ? h : w) - 1, Math.floor(c + K)); y++) {
        const i = y * across + t * along;
        if (!seam[i]) continue;
        profile ??= profileOf(s, rule, hole);
        const u = clamp(4 * (y - c) + 4 * profile.reach, 0, 8 * profile.reach);
        const a = Math.floor(u);
        const b = Math.min(8 * profile.reach, a + 1);
        const v = [0, 1, 2].map((k) => profile!.rgb[3 * a + k] + (profile!.rgb[3 * b + k] - profile!.rgb[3 * a + k]) * (u - a)) as [number, number, number];
        const old = line.get(i);
        line.set(i, old ? [Math.min(old[0], v[0]), Math.min(old[1], v[1]), Math.min(old[2], v[2])] : v);
      }
    }
  }
  const src = packedPixels(s.img.data);
  const W = s.img.width;
  const rgb = new Float32Array(3);
  // (the profile is relative to the paper *model*; the ground measured here differs by its offset)
  const white = 255 - s.base;
  for (let i = 0, y = 0; y < h; y++) {
    for (let x = 0; x < w; x++, i++) {
      if (!seam[i]) continue;
      groundAt(ground, x, y, rgb);
      const l = line.get(i);
      if (l) for (let c = 0; c < 3; c++) rgb[c] *= Math.min(1, l[c] / white);
      grain.add(x, y, rgb);
      const at = (y + box.y0) * W + x + box.x0;
      const p = src[at];
      const f = hole[i] ? 1 : 0.5;
      const mix = (c: number): number => {
        const v = (p >>> (8 * c)) & 255;
        return clamp(Math.round(v + (rgb[c] - v) * f), 0, 255);
      };
      out[at] = (p & 0xff000000) | (mix(2) << 16) | (mix(1) << 8) | mix(0);
    }
  }
  return n > 0;
}

/** Connected parts of a mask as boxes with their pixel counts. */
export function partsOf(mask: Uint8Array, w: number, h: number): { box: Box; area: number }[] {
  const runs = connectedRuns(mask, w, h);
  const parts = Array.from({ length: runs.count + 1 }, () => ({ box: { x0: w, y0: h, x1: 0, y1: 0 }, area: 0 }));
  for (let y = 0; y < h; y++) {
    for (let k = runs.start[y]; k < runs.start[y + 1]; k++) {
      const p = parts[runs.component[k]];
      p.area += runs.to[k] - runs.from[k];
      p.box.x0 = Math.min(p.box.x0, runs.from[k]);
      p.box.x1 = Math.max(p.box.x1, runs.to[k]);
      p.box.y0 = Math.min(p.box.y0, y);
      p.box.y1 = Math.max(p.box.y1, y + 1);
    }
  }
  return parts.slice(1);
}
