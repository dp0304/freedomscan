/**
 * Outlines: the closed line around a point along which the colour changes most. The picture is read
 * along rays, so that such a line runs from the first ray to the last, and the best way through is
 * found step by step (dynamic programming).
 */
import type { RgbaImage } from "../types.ts";
import { fastDownscale } from "./resample.ts";
import { cos, sin } from "./trig.ts";
import { clamp, imax, imin } from "./util.ts";

/** A picture prepared for reading means of small patches. */
export interface Patches {
  w: number;
  h: number;
  /** Pixels per pixel of the photo it was made from. */
  scale: number;
  /** Per colour the sums of everything above and left of each pixel. */
  sums: Uint32Array[];
}

/** `even`: what lies in shadow counts nearly as much as what lies in light. */
export function patchesOf(img: RgbaImage, maxSide: number, even: boolean): Patches {
  const small = fastDownscale(img, maxSide).image;
  const { width: w, height: h, data } = small;
  const tone = Uint8Array.from({ length: 256 }, (_, v) => (even ? Math.round(16 * Math.sqrt(v)) : v));
  const sums = [0, 1, 2].map((c) => {
    const out = new Uint32Array((w + 1) * (h + 1));
    for (let y = 0; y < h; y++) {
      let s = 0;
      for (let x = 0, i = 4 * y * w + c, o = (y + 1) * (w + 1) + 1; x < w; x++, i += 4, o++) {
        s += tone[data[i]];
        out[o] = out[o - w - 1] + s;
      }
    }
    return out;
  });
  return { w, h, scale: w / img.width, sums };
}

/** Reads the mean colours of the patches of radius r around (x, y) into out[o …]. */
function patchAt(p: Patches, x: number, y: number, r: number, out: Float32Array, o: number): void {
  const x0 = imin(p.w - 1, imax(0, Math.round(x) - r));
  const y0 = imin(p.h - 1, imax(0, Math.round(y) - r));
  const x1 = imax(x0 + 1, imin(p.w, Math.round(x) + r + 1));
  const y1 = imax(y0 + 1, imin(p.h, Math.round(y) + r + 1));
  const a = y0 * (p.w + 1);
  const b = y1 * (p.w + 1);
  const k = 1 / ((x1 - x0) * (y1 - y0));
  for (let c = 0; c < 3; c++) {
    const s = p.sums[c];
    out[o + c] = (s[b + x1] - s[a + x1] - s[b + x0] + s[a + x0]) * k;
  }
}

/** Where a closed line lies and how good it is. */
export interface Outline {
  /** Centre of the area inside, and the half axes and direction of the ellipse that is spread alike. */
  x: number;
  y: number;
  long: number;
  across: number;
  angle: number;
  area: number;
  /** Share of it that lies on a clear change of colour, 0…1. */
  closed: number;
  /** How far it strays from the ellipse (RMS of the logarithm): 0 for discs, 0.1 for boxes. */
  off: number;
  /** Mean change of colour from the inside to the outside, and the usual size of the change. */
  change: [number, number, number];
  strong: number;
  /** Its weak parts compared with its strong ones: 0.6 to 0.9 around things, less if a part of it is no edge at all. */
  even: number;
}

/** What to look at: an ellipse, and distances as parts of its own radius in each direction. */
export interface Around {
  x: number;
  y: number;
  long: number;
  across: number;
  angle: number;
}

/** The colours along rays from a point: `turns` rays, `count` distances on each. */
export interface Rays {
  at: Around;
  turns: number;
  count: number;
  /** Nearest distance, and the factor from one to the next. */
  from: number;
  grow: number;
  /** Direction of each ray; its length is the distance 1. */
  ex: Float64Array;
  ey: Float64Array;
  /** Whether the photo reaches that far. */
  inside: Uint8Array;
  /** How much the colour changes at each place, going outwards, and in which direction. */
  step: Float32Array;
  change: Float32Array;
}

export function raysFrom(p: Patches, at: Around, turns: number, from: number, grow: number, count: number): Rays {
  const [along, aside] = [cos(at.angle), sin(at.angle)];
  // (no powers in here: they differ in the last digit from one engine to the next, and so would the direction of a round outline)
  const nearest = from / (grow * Math.sqrt(grow));
  const read = new Float32Array(3 * (count + 3));
  const step = new Float32Array(turns * count);
  const change = new Float32Array(turns * count * 3);
  const ex = new Float64Array(turns);
  const ey = new Float64Array(turns);
  const inside = new Uint8Array(turns);
  for (let t = 0; t < turns; t++) {
    const u = at.long * cos((2 * Math.PI * t) / turns);
    const v = at.across * sin((2 * Math.PI * t) / turns);
    ex[t] = u * along - v * aside;
    ey[t] = u * aside + v * along;
    const [px, py] = [at.x + ex[t], at.y + ey[t]];
    inside[t] = px >= 0 && py >= 0 && px < p.w && py < p.h ? 1 : 0;
    const len = Math.sqrt(ex[t] ** 2 + ey[t] ** 2);
    for (let k = 0, d = nearest; k < count + 3; k++, d *= grow) patchAt(p, at.x + d * ex[t], at.y + d * ey[t], Math.round(0.035 * d * len), read, 3 * k);
    for (let k = 0, i = t * count; k < count; k++, i++) {
      let s = 0;
      for (let c = 3 * k, j = 3 * i; c < 3 * k + 3; c++, j++) {
        const d = (read[c + 6] + read[c + 9] - read[c] - read[c + 3]) / 2;
        change[j] = d;
        s += d * d;
      }
      step[i] = Math.sqrt(s);
    }
  }
  return { at, turns, count, from, grow, ex, ey, inside, step, change };
}

export interface LineOptions {
  /** Change of colour that counts in full. */
  strong: number;
  /** Largest jump from one ray to the next, in distances. */
  reach: number;
  /** What a line costs that lies at distance number k. */
  cost: (k: number) => number;
  /** Direction of the change of colour from inside to outside (length 1), if only that counts. */
  toward?: readonly number[];
  /** Only the distances from … to (exclusive). */
  only?: readonly [number, number];
  /** Gives up when even the best line has less change per ray than this part of `strong`. */
  least?: number;
}

export function lineIn(rays: Rays, o: LineOptions): Outline | null {
  const { at, turns, count, ex, ey, inside, step, change } = rays;
  const [first, end] = o.only ?? [0, count];
  const n = end - first;
  const gain = new Float32Array(turns * n);
  const dir = o.toward;
  for (let t = 0, g = 0; t < turns; t++) {
    for (let i = t * count + first; i < t * count + end; i++, g++) {
      const s = dir ? dir[0] * change[3 * i] + dir[1] * change[3 * i + 1] + dir[2] * change[3 * i + 2] : step[i];
      gain[g] = clamp(s / o.strong, 0, 1);
    }
  }
  const cost = Float32Array.from({ length: n }, (_, k) => o.cost(first + k));
  const way = wayRound(gain, turns, n, imin(o.reach, n - 1), cost, o.least ?? 0);
  if (!way) return null;
  // area, middle and spread of what it encloses
  const far = new Float64Array(end);
  for (let k = 0, d = rays.from; k < end; k++, d *= rays.grow) far[k] = d;
  const dist = Float64Array.from(way, (k) => far[first + k]);
  let [area, mx, my, xx, yy, xy] = [0, 0, 0, 0, 0, 0];
  for (let t = 0; t < turns; t++) {
    const q = t + 1 < turns ? t + 1 : 0;
    const [ax, ay, bx, by] = [dist[t] * ex[t], dist[t] * ey[t], dist[q] * ex[q], dist[q] * ey[q]];
    const c = ax * by - bx * ay;
    area += c / 2;
    mx += ((ax + bx) * c) / 6;
    my += ((ay + by) * c) / 6;
    xx += ((ax * ax + ax * bx + bx * bx) * c) / 12;
    yy += ((ay * ay + ay * by + by * by) * c) / 12;
    xy += ((ax * by + 2 * ax * ay + 2 * bx * by + bx * ay) * c) / 24;
  }
  if (!(area > 12)) return null;
  mx /= area;
  my /= area;
  xx = xx / area - mx * mx;
  yy = yy / area - my * my;
  xy = xy / area - mx * my;
  const det = 4 * Math.max(1e-6, xx * yy - xy * xy);
  const mean: [number, number, number] = [0, 0, 0];
  const sizes: number[] = [];
  const seen = inside.reduce((s, v) => s + v, 0);
  let closed = 0;
  let off = 0;
  for (let t = 0; t < turns; t++) {
    const [u, v] = [dist[t] * ex[t] - mx, dist[t] * ey[t] - my];
    off += Math.log(Math.max(1e-3, (yy * u * u - 2 * xy * u * v + xx * v * v) / det)) ** 2 / (4 * turns);
    if (!inside[t]) continue; // (what the edge of the photo cuts off is not known)
    if (gain[t * n + way[t]] > 0.4) closed += 1 / Math.max(seen, 0.6 * turns);
    const i = t * count + first + way[t];
    sizes.push(step[i]);
    for (let c = 0; c < 3; c++) mean[c] += change[3 * i + c] / seen;
  }
  const radius = Math.sqrt(area / Math.PI);
  const least = (xx + yy) / 2 - Math.sqrt(((xx - yy) / 2) ** 2 + xy * xy);
  sizes.sort((a, b) => a - b);
  const across = clamp(2 * Math.sqrt(Math.max(0, least)), 0.25 * radius, radius);
  return {
    x: at.x + mx,
    y: at.y + my,
    long: (radius * radius) / across,
    across,
    angle: 0.5 * Math.atan2(2 * xy, xx - yy),
    area,
    closed,
    off: Math.sqrt(off),
    change: mean,
    strong: sizes[seen >> 1] ?? 0,
    even: seen ? sizes[Math.floor(0.3 * seen)] / (sizes[Math.floor(0.8 * seen)] + 1e-3) : 0,
  };
}

/** A change of colour that few places on the rays reach. */
export const strongOf = (rays: Rays): number => Math.max(12, rays.step.slice().sort()[Math.floor(0.93 * rays.step.length)]);

/** Cost of moving by one distance from one ray to the next. */
const BEND = 0.05;

/** The closed way with the most gain through `turns` rows of n places; null if that is less than `least` per row. */
function wayRound(gain: Float32Array, turns: number, n: number, reach: number, cost: Float32Array, least: number): Int16Array | null {
  // three times round; the middle one has forgotten where it began and doesn't know yet where it ends
  const from = new Int8Array(3 * turns * n);
  // (with room on both sides that no way leads through)
  let last = new Float32Array(n + 2 * reach).fill(-1e9);
  let next = new Float32Array(n + 2 * reach).fill(-1e9);
  last.fill(0, reach, reach + n);
  for (let t = 0, i = 0; t < 3 * turns; t++) {
    const row = (t % turns) * n;
    let top = 0;
    for (let k = 0; k < n; k++, i++) {
      const o = k + reach;
      let best = last[o];
      let by = 0;
      for (let d = 1; d <= reach; d++) {
        const nearer = last[o - d] - BEND * d;
        if (nearer > best) {
          best = nearer;
          by = -d;
        }
        const farther = last[o + d] - BEND * d;
        if (farther > best) {
          best = farther;
          by = d;
        }
      }
      best += gain[row + k] - cost[k];
      next[o] = best;
      from[i] = by;
      if (best > top) top = best;
    }
    [last, next] = [next, last];
    if (t === turns - 1 && top < least * turns) return null;
  }
  let k = 0;
  for (let q = 1; q < n; q++) if (last[q + reach] > last[k + reach]) k = q;
  const way = new Int16Array(turns);
  for (let t = 3 * turns - 1; t >= turns; t--) {
    if (t < 2 * turns) way[t - turns] = k;
    k = clamp(k + from[t * n + k], 0, n - 1);
  }
  return way;
}
