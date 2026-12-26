/**
 * Filling by example (photos, patterned backgrounds): every 7 × 7 patch that touches the hole looks
 * for its best match among the known patches (PatchMatch: random guesses, good ones spread to the
 * neighbours), the matches vote for the hole's pixels, and again — from a coarse version of the image,
 * where structures are settled, to a fine one. The matches of the finest level then copy pixels of
 * the original image, so the filling is as sharp and as grainy as its surroundings; a smooth
 * correction takes out what is left of a brightness step along the edge.
 */
import type { RgbaImage } from "../types.ts";
import { maxRect } from "./morph.ts";
import { fillUnknown } from "./pullpush.ts";
import { packedPixels } from "./resample.ts";
import { type Box, partsOf, type Sheet } from "./sheet.ts";
import { clamp } from "./util.ts";

const R = 3; // patch radius
const P = 2 * R + 1;
/** Hole pixels the matching works on, per part and altogether; larger holes are matched at a lower resolution. */
const WORK = 14000;
const WORK_ALL = 32000;
/** Patches compared for the first filling, all parts of the hole together. */
const EFFORT = 4e6;

/** `within` (1 = yes): where examples may come from, e.g. the photo but not the page around it. */
export function patchFill(s: Sheet, hole: Uint8Array, out: Int32Array, within: Uint8Array | null = null): void {
  const { w, h, box, img } = s;
  // neighbouring parts are filled together
  const parts = partsOf(maxRect(hole, w, h, 4, 4), w, h);
  let all = 0;
  for (let i = 0; i < hole.length; i++) if (hole[i]) all++;
  const least = Math.sqrt(all / WORK_ALL);
  for (const { box: b } of parts) {
    const m = clamp(Math.round(1.2 * Math.max(b.x1 - b.x0, b.y1 - b.y0)), 48, 420);
    const c: Box = {
      x0: Math.max(within ? box.x0 : 0, box.x0 + b.x0 - m),
      y0: Math.max(within ? box.y0 : 0, box.y0 + b.y0 - m),
      x1: Math.min(within ? box.x1 : img.width, box.x0 + b.x1 + m),
      y1: Math.min(within ? box.y1 : img.height, box.y0 + b.y1 + m),
    };
    const cw = c.x1 - c.x0;
    const ch = c.y1 - c.y0;
    // the whole hole counts as unknown, this part of it is to be filled
    const unknown = new Uint8Array(cw * ch);
    const mine = new Uint8Array(cw * ch);
    for (let y = 0; y < ch; y++) {
      const Y = y + c.y0 - box.y0;
      if (Y < 0 || Y >= h) continue;
      for (let x = 0; x < cw; x++) {
        const X = x + c.x0 - box.x0;
        if (X < 0 || X >= w) continue;
        if (!hole[Y * w + X]) {
          if (within && !within[Y * w + X]) unknown[y * cw + x] = BARRED;
          continue;
        }
        unknown[y * cw + x] = 1;
        if (X >= b.x0 && X < b.x1 && Y >= b.y0 && Y < b.y1) mine[y * cw + x] = 1;
      }
    }
    fillPart(img, c, unknown, mine, least, EFFORT / parts.length, out);
  }
}

interface Level {
  w: number;
  h: number;
  /** Interleaved r, g, b. */
  rgb: Float32Array;
  /** 0 = known, 1 = to be filled, `BARRED` = known but no example. */
  unknown: Uint8Array;
  /** Charge for examples from far away (see `distance`). */
  far: number;
}
const BARRED = 2;

function fillPart(img: RgbaImage, c: Box, unknown: Uint8Array, mine: Uint8Array, least: number, effort: number, out: Int32Array): void {
  const cw = c.x1 - c.x0;
  const ch = c.y1 - c.y0;
  let count = 0;
  for (let i = 0; i < mine.length; i++) count += mine[i];
  if (!count) return;
  const f = clamp(Math.ceil(Math.max(least, Math.sqrt(count / WORK))), 1, Math.max(1, Math.floor(Math.min(cw, ch) / 24)));
  const src = packedPixels(img.data);
  const base = shrink(src, img.width, c, unknown, f);
  if (base.unknown.includes(BARRED)) {
    // beyond its border the picture is imagined to go on, else holes near the border match nothing
    const known = base.unknown.map((v) => (v ? 0 : 1));
    const inside = base.rgb.slice();
    if (fillUnknown(inside, known, base.w, base.h)) for (let i = 0; i < known.length; i++) if (base.unknown[i] === BARRED) base.rgb.set(inside.subarray(3 * i, 3 * i + 3), 3 * i);
  }
  const levels = [base];
  // coarser until the hole is hardly wider than a patch
  while (levels.length < 7) {
    const l = levels[levels.length - 1];
    if (Math.min(l.w, l.h) < 6 * P || !thick(l, 6)) break;
    levels.push(halve(l));
  }
  let field: Field | null = null;
  const rand = random(0x9e3779b9);
  for (let k = levels.length - 1; k >= 0; k--) {
    const l = levels[k];
    const next: Field | null = startField(l, field, rand);
    if (!next) {
      // no complete example anywhere: a smooth filling is all there is
      field = null;
      fillUnknown(l.rgb, l.unknown.map((v) => (v === 1 ? 0 : 1)), l.w, l.h);
      continue;
    }
    if (field) vote(l, next);
    else growInwards(l, next, effort);
    const rounds = k > 0 ? 3 : 2;
    for (let i = 0; i < rounds; i++) {
      improve(l, next, rand, k > 0 ? 3 : 2);
      vote(l, next);
    }
    field = next;
  }
  copyPixels(src, img.width, c, base, field, f, unknown, mine, out);
}

/** Is there an unknown pixel with only unknown ones within r? */
function thick(l: Level, r: number): boolean {
  const core = maxRect(l.unknown.map((v) => (v === 1 ? 1 : 0)), l.w, l.h, r, r, true);
  return core.includes(1);
}

/** The crop at 1 / f of its size; a cell with an unknown pixel is unknown. */
function shrink(src: Int32Array, W: number, c: Box, unknown: Uint8Array, f: number): Level {
  const cw = c.x1 - c.x0;
  const w = Math.floor(cw / f);
  const h = Math.floor((c.y1 - c.y0) / f);
  const rgb = new Float32Array(3 * w * h);
  const un = new Uint8Array(w * h);
  for (let y = 0, i = 0; y < h; y++) {
    for (let x = 0; x < w; x++, i++) {
      let r = 0;
      let g = 0;
      let b = 0;
      let n = 0;
      for (let v = 0; v < f; v++) {
        for (let u = 0; u < f; u++) {
          const q = (y * f + v) * cw + x * f + u;
          if (unknown[q] === 1) {
            un[i] = 1;
            continue;
          }
          if (unknown[q] && !un[i]) un[i] = BARRED;
          const p = src[(c.y0 + y * f + v) * W + c.x0 + x * f + u];
          r += p & 255;
          g += (p >>> 8) & 255;
          b += (p >>> 16) & 255;
          n++;
        }
      }
      if (!n) continue;
      rgb[3 * i] = r / n;
      rgb[3 * i + 1] = g / n;
      rgb[3 * i + 2] = b / n;
    }
  }
  return { w, h, rgb, unknown: un, far: FAR };
}

function halve(l: Level): Level {
  const w = l.w >> 1;
  const h = l.h >> 1;
  const rgb = new Float32Array(3 * w * h);
  const unknown = new Uint8Array(w * h);
  for (let y = 0, i = 0; y < h; y++) {
    for (let x = 0; x < w; x++, i++) {
      let n = 0;
      let barred = false;
      for (const q of [2 * (y * l.w + x), 2 * (y * l.w + x) + 1, 2 * (y * l.w + x) + l.w, 2 * (y * l.w + x) + l.w + 1]) {
        if (l.unknown[q] === 1) continue;
        if (l.unknown[q]) barred = true;
        for (let c = 0; c < 3; c++) rgb[3 * i + c] += l.rgb[3 * q + c];
        n++;
      }
      if (n < 4) unknown[i] = 1;
      else if (barred) unknown[i] = BARRED;
      for (let c = 0; n && c < 3; c++) rgb[3 * i + c] /= n;
    }
  }
  return { w, h, rgb, unknown, far: l.far };
}

/** The matches: for every patch centre near the hole the centre of its best known patch. */
interface Field {
  /** Pixel index of each centre, row by row. */
  centre: Int32Array;
  /** Position of a pixel in `centre`, or −1. */
  index: Int32Array;
  match: Int32Array;
  cost: Float32Array;
  /** Patches that are known completely (centres). */
  source: Int32Array;
  isSource: Uint8Array;
}

function random(seed: number): () => number {
  let s = seed | 0;
  return () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return (s >>> 0) / 4294967296;
  };
}

function startField(l: Level, coarse: Field | null, rand: () => number): Field | null {
  const { w, h, unknown } = l;
  const near = maxRect(unknown, w, h, R, R);
  const holeNear = maxRect(unknown.map((v) => (v === 1 ? 1 : 0)), w, h, R, R);
  const isSource = new Uint8Array(w * h);
  const index = new Int32Array(w * h).fill(-1);
  const source: number[] = [];
  const centre: number[] = [];
  for (let y = R; y < h - R; y++) {
    for (let x = R; x < w - R; x++) {
      const i = y * w + x;
      if (holeNear[i]) {
        index[i] = centre.length;
        centre.push(i);
      } else if (!near[i]) {
        isSource[i] = 1;
        source.push(i);
      }
    }
  }
  if (source.length < 16 || !centre.length) return null;
  const match = new Int32Array(centre.length);
  const field: Field = { centre: Int32Array.from(centre), index, match, cost: new Float32Array(centre.length).fill(Infinity), source: Int32Array.from(source), isSource };
  const cw = w >> 1; // width of the coarser level
  for (let k = 0; k < centre.length; k++) {
    const i = centre[k];
    const x = i % w;
    const y = (i - x) / w;
    let m = -1;
    if (coarse) {
      const cx = Math.min(cw - 1, x >> 1);
      const c = coarse.index[Math.min((h >> 1) - 1, y >> 1) * cw + cx];
      if (c >= 0) {
        const q = coarse.match[c];
        const qx = q % cw;
        const j = (2 * ((q - qx) / cw) + (y & 1)) * w + 2 * qx + (x & 1);
        if (isSource[j]) m = j;
      }
    }
    match[k] = m >= 0 ? m : source[Math.floor(rand() * source.length)];
  }
  if (coarse) for (let k = 0; k < centre.length; k++) field.cost[k] = NaN; // to be measured
  return field;
}

/**
 * First filling of the coarsest level, from the edge inwards (after Criminisi et al.): the patch with
 * the most known pixels and the strongest edge running into the hole goes first, so that horizons,
 * borders and outlines are carried across before the areas between them are filled.
 */
function growInwards(l: Level, f: Field, effort: number): void {
  const { w, h, rgb, unknown } = l;
  const { source, match, index } = f;
  const open = unknown.map((v) => (v === 1 ? 1 : 0));
  const trust = Float32Array.from(open, (v) => 1 - v);
  let left = open.reduce((a, b) => a + b, 0);
  const lum = (i: number): number => 0.3 * rgb[3 * i] + 0.6 * rgb[3 * i + 1] + 0.1 * rgb[3 * i + 2];
  const origin = new Int32Array(w * h).fill(-1);
  const uses = new Uint8Array(w * h); // repeating one example again and again looks like a pattern
  // examples come from a window around the patch when the picture has more than can be compared
  const sources = new Uint8Array(w * h);
  for (let k = 0; k < source.length; k++) sources[source[k]] = 1;
  const compared = clamp((effort * 25) / Math.max(1, left), 2500, 40000);
  const reachX = w * h <= compared ? w : Math.max(24, Math.round(Math.sqrt(compared * 1.6) / 2));
  const reachY = w * h <= compared ? h : Math.max(16, Math.round(compared / (4 * reachX)));
  /** Priority of the open pixels at the edge, −1 elsewhere. */
  const priority = new Float32Array(w * h).fill(-1);
  const rate = (x0: number, y0: number, x1: number, y1: number): void => {
    for (let y = Math.max(R, y0); y <= Math.min(h - R - 1, y1); y++) {
      for (let x = Math.max(R, x0); x <= Math.min(w - R - 1, x1); x++) {
        const i = y * w + x;
        priority[i] = -1;
        if (!open[i] || (open[i - 1] && open[i + 1] && open[i - w] && open[i + w])) continue;
        // inward direction of the hole, trust, and the strongest edge among the known pixels
        const nx = open[i + 1] - open[i - 1];
        const ny = open[i + w] - open[i - w];
        let sum = 0;
        let edge = 0;
        for (let v = -R; v <= R; v++) {
          for (let u = -R; u <= R; u++) {
            const j = i + v * w + u;
            sum += trust[j];
            if (Math.abs(u) === R || Math.abs(v) === R || open[j] || open[j + 1] || open[j - 1] || open[j + w] || open[j - w]) continue;
            const gx = lum(j + 1) - lum(j - 1);
            const gy = lum(j + w) - lum(j - w);
            edge = Math.max(edge, Math.abs(gx * ny - gy * nx));
          }
        }
        priority[i] = (sum / (P * P)) * (edge / 255 + 0.02);
      }
    }
  };
  rate(R, R, w - R - 1, h - R - 1);
  while (left > 0) {
    let at = -1;
    let top = -1;
    for (let i = R * w; i < (h - R) * w; i++) {
      if (priority[i] > top) {
        top = priority[i];
        at = i;
      }
    }
    if (at < 0) {
      // only pixels at the border of the crop are left
      fillUnknown(rgb, open.map((v) => 1 - v), w, h);
      break;
    }
    const ax = at % w;
    const ay = (at - ax) / w;
    let best = -1;
    let cost = Infinity;
    const compare = (m: number): void => {
      let d = l.far * (2 * apart(at, m, w) + 0.6 * uses[m]);
      for (let v = -R; v <= R && d < cost; v++) {
        for (let u = -R; u <= R; u++) {
          const o = v * w + u;
          if (open[at + o]) continue;
          const p = 3 * (at + o);
          const q = 3 * (m + o);
          d += (rgb[p] - rgb[q]) ** 2 + (rgb[p + 1] - rgb[q + 1]) ** 2 + (rgb[p + 2] - rgb[q + 2]) ** 2;
        }
      }
      if (d < cost) {
        cost = d;
        best = m;
      }
    };
    for (let y = Math.max(R, ay - reachY); y <= Math.min(h - R - 1, ay + reachY); y++) {
      for (let m = y * w + Math.max(R, ax - reachX), e = y * w + Math.min(w - R - 1, ax + reachX); m <= e; m++) if (sources[m]) compare(m);
    }
    // in the middle of a wide hole nothing is near: a sample of everything
    if (best < 0) for (let k = 0, step = Math.max(1, Math.floor(source.length / compared)); k < source.length; k += step) compare(source[k]);
    for (let v = -2; v <= 2; v++) for (let u = -2; u <= 2; u++) uses[best + v * w + u]++;
    let sum = 0;
    for (let v = -R; v <= R; v++) for (let u = -R; u <= R; u++) sum += trust[at + v * w + u];
    const t = sum / (P * P);
    for (let v = -R; v <= R; v++) {
      for (let u = -R; u <= R; u++) {
        const i = at + v * w + u;
        if (!open[i]) continue;
        const j = best + v * w + u;
        for (let c = 0; c < 3; c++) rgb[3 * i + c] = rgb[3 * j + c];
        open[i] = 0;
        trust[i] = t;
        origin[i] = j;
        left--;
      }
    }
    rate(ax - 2 * R - 1, ay - 2 * R - 1, ax + 2 * R + 1, ay + 2 * R + 1);
  }
  for (let i = 0; i < origin.length; i++) if (origin[i] >= 0 && index[i] >= 0 && f.isSource[origin[i]]) match[index[i]] = origin[i];
}

/**
 * Squared difference of the patches around pixels a and b, given up beyond `limit`. Plus a little for
 * examples from far above or below: skies, horizons, walls and floors change with the height in a
 * photo, much less from side to side.
 */
function distance(rgb: Float32Array, w: number, a: number, b: number, limit: number, prior: number): number {
  let sum = prior * apart(a, b, w);
  let p = 3 * (a - R * w - R);
  let q = 3 * (b - R * w - R);
  for (let y = 0; y < P; y++) {
    for (let k = 0; k < 3 * P; k++) {
      const d = rgb[p + k] - rgb[q + k];
      sum += d * d;
    }
    if (sum >= limit) return sum;
    p += 3 * w;
    q += 3 * w;
  }
  return sum;
}

const apart = (a: number, b: number, w: number): number => {
  const ax = a % w;
  const bx = b % w;
  return Math.min(1, Math.abs((a - ax - b + bx) / w) * 0.05) + 0.25 * Math.min(1, Math.abs(ax - bx) * 0.02);
};
/** Largest charge for the position, for a patch: as much as 6 levels of difference everywhere. */
const FAR = 3 * P * P * 36;

/** PatchMatch: every centre tries its neighbours' matches (shifted) and random ones nearby. */
function improve(l: Level, f: Field, rand: () => number, iterations: number): void {
  const { w, h, rgb } = l;
  const { centre, index, match, cost, isSource } = f;
  const n = centre.length;
  for (let k = 0; k < n; k++) cost[k] = distance(rgb, w, centre[k], match[k], Infinity, l.far);
  for (let t = 0; t < iterations; t++) {
    const forward = (t & 1) === 0;
    const step = forward ? 1 : -1;
    for (let k = forward ? 0 : n - 1; k >= 0 && k < n; k += step) {
      const i = centre[k];
      let best = match[k];
      let d = cost[k];
      for (const shift of forward ? [-1, -w] : [1, w]) {
        const j = index[i + shift];
        if (j < 0) continue;
        const m = match[j] - shift;
        if (m < 0 || !isSource[m] || m === best) continue;
        const e = distance(rgb, w, i, m, d, l.far);
        if (e < d) {
          d = e;
          best = m;
        }
      }
      for (let r = Math.max(w, h); r >= 1; r *= 0.45) {
        const bx = best % w;
        const x = Math.round(bx + (2 * rand() - 1) * r);
        const y = Math.round((best - bx) / w + (2 * rand() - 1) * r);
        if (x < R || y < R || x >= w - R || y >= h - R) continue;
        const m = y * w + x;
        if (!isSource[m] || m === best) continue;
        const e = distance(rgb, w, i, m, d, l.far);
        if (e < d) {
          d = e;
          best = m;
        }
      }
      match[k] = best;
      cost[k] = d;
    }
  }
}

/** Every unknown pixel becomes the weighted mean of what the patches over it suggest. */
function vote(l: Level, f: Field): void {
  const { w, rgb, unknown } = l;
  const { centre, match, cost } = f;
  const sum = new Float32Array(rgb.length);
  const weight = new Float32Array(unknown.length);
  // good matches count more: relative to the typical one
  const known = cost.filter((c) => Number.isFinite(c)).sort();
  const typical = known.length ? Math.max(P * P * 6, known[Math.floor(0.6 * (known.length - 1))]) : 0;
  for (let k = 0; k < centre.length; k++) {
    const g = typical > 0 && Number.isFinite(cost[k]) ? Math.exp(-cost[k] / (2 * typical)) + 1e-4 : 1;
    for (let y = -R; y <= R; y++) {
      for (let x = -R; x <= R; x++) {
        const i = centre[k] + y * w + x;
        if (unknown[i] !== 1) continue;
        const v = g * SPATIAL[(y + R) * P + x + R];
        const j = 3 * (match[k] + y * w + x);
        sum[3 * i] += v * rgb[j];
        sum[3 * i + 1] += v * rgb[j + 1];
        sum[3 * i + 2] += v * rgb[j + 2];
        weight[i] += v;
      }
    }
  }
  for (let i = 0; i < unknown.length; i++) {
    if (unknown[i] !== 1 || !weight[i]) continue;
    rgb[3 * i] = sum[3 * i] / weight[i];
    rgb[3 * i + 1] = sum[3 * i + 1] / weight[i];
    rgb[3 * i + 2] = sum[3 * i + 2] / weight[i];
  }
}

/** A patch knows best what is at its centre: averaging far votes only blurs. */
const SPATIAL = Float32Array.from({ length: P * P }, (_, k) => {
  const x = (k % P) - R;
  const y = Math.floor(k / P) - R;
  return Math.exp(-(x * x + y * y) / 3.5);
});

/** The original's pixels, moved to the hole by the matches; steps along the edge evened out. */
function copyPixels(src: Int32Array, W: number, c: Box, l: Level, field: Field | null, f: number, unknown: Uint8Array, mine: Uint8Array, out: Int32Array): void {
  const cw = c.x1 - c.x0;
  const ch = c.y1 - c.y0;
  const { w, h, rgb } = l;
  // only this part of the hole and the pixels around it
  const part = boundsWith(mine, cw, ch, 3);
  const bw = part.x1 - part.x0;
  const bh = part.y1 - part.y0;
  const open = new Uint8Array(bw * bh);
  for (let y = 0, i = 0; y < bh; y++) for (let x = 0, q = (y + part.y0) * cw + part.x0; x < bw; x++, i++, q++) open[i] = unknown[q] === 1 ? 1 : 0;
  const near = maxRect(open, bw, bh, 2, 2);
  const fill = new Float32Array(3 * bw * bh);
  for (let y = 0, i = 0; y < bh; y++) {
    const Y0 = y + part.y0;
    const v = clamp((Y0 + 0.5) / f - 0.5, 0, h - 1);
    const y0 = Math.floor(v);
    for (let x = 0; x < bw; x++, i++) {
      if (!near[i]) continue;
      const X0 = x + part.x0;
      const u = clamp((X0 + 0.5) / f - 0.5, 0, w - 1);
      const x0 = Math.floor(u);
      let n = 0;
      let r = 0;
      let g = 0;
      let b = 0;
      for (let k = 0; field && k < 4; k++) {
        const X = Math.min(w - 1, x0 + (k & 1));
        const Y = Math.min(h - 1, y0 + (k >> 1));
        const t = (k & 1 ? u - x0 : 1 - u + x0) * (k & 2 ? v - y0 : 1 - v + y0);
        const j = field.index[Y * w + X];
        if (t < 0.02 || j < 0) continue;
        const m = field.match[j];
        const mx = m % w;
        const sx = X0 + f * (mx - X);
        const sy = Y0 + f * ((m - mx) / w - Y);
        if (sx < 0 || sy < 0 || sx >= cw || sy >= ch || unknown[sy * cw + sx]) continue;
        const p = src[(c.y0 + sy) * W + c.x0 + sx];
        const q = t * t;
        r += q * (p & 255);
        g += q * ((p >>> 8) & 255);
        b += q * ((p >>> 16) & 255);
        n += q;
      }
      if (n > 0) {
        fill[3 * i] = r / n;
        fill[3 * i + 1] = g / n;
        fill[3 * i + 2] = b / n;
      } else {
        const j = 3 * (Math.min(h - 1, Math.round(v)) * w + Math.min(w - 1, Math.round(u)));
        fill[3 * i] = rgb[j];
        fill[3 * i + 1] = rgb[j + 1];
        fill[3 * i + 2] = rgb[j + 2];
      }
    }
  }
  // difference to the original just outside the hole, carried smoothly into it
  const step = new Float32Array(3 * bw * bh);
  const at = new Uint8Array(bw * bh);
  for (let y = 0, i = 0; y < bh; y++) {
    for (let x = 0; x < bw; x++, i++) {
      if (!near[i] || open[i]) continue;
      const p = src[(c.y0 + part.y0 + y) * W + c.x0 + part.x0 + x];
      for (let k = 0; k < 3; k++) step[3 * i + k] = clamp(((p >>> (8 * k)) & 255) - fill[3 * i + k], -20, 20);
      at[i] = 1;
    }
  }
  fillUnknown(step, at, bw, bh);
  const own = new Uint8Array(bw * bh);
  for (let y = 0; y < bh; y++) own.set(mine.subarray((y + part.y0) * cw + part.x0, (y + part.y0) * cw + part.x1), y * bw);
  const rim = maxRect(own, bw, bh, 1, 1);
  for (let y = 0, i = 0; y < bh; y++) {
    for (let x = 0; x < bw; x++, i++) {
      if (!rim[i] || (open[i] && !own[i])) continue;
      const o = (c.y0 + part.y0 + y) * W + c.x0 + part.x0 + x;
      const p = src[o];
      const t = own[i] ? 1 : 0.35;
      let v = p & 0xff000000;
      for (let k = 0; k < 3; k++) {
        const old = (p >>> (8 * k)) & 255;
        v |= clamp(Math.round(old + (fill[3 * i + k] + step[3 * i + k] - old) * t), 0, 255) << (8 * k);
      }
      out[o] = v;
    }
  }
}

/** Bounds of the set pixels, `m` pixels wider. */
function boundsWith(mask: Uint8Array, w: number, h: number, m: number): Box {
  const b: Box = { x0: w, y0: h, x1: 0, y1: 0 };
  for (let y = 0, i = 0; y < h; y++) {
    for (let x = 0; x < w; x++, i++) {
      if (!mask[i]) continue;
      if (x < b.x0) b.x0 = x;
      if (x >= b.x1) b.x1 = x + 1;
      if (y < b.y0) b.y0 = y;
      b.y1 = y + 1;
    }
  }
  return { x0: Math.max(0, b.x0 - m), y0: Math.max(0, b.y0 - m), x1: Math.min(w, b.x1 + m), y1: Math.min(h, b.y1 + m) };
}
