/**
 * Pieces that lie on plain ground. The ground is a colour that changes smoothly (`shadeOf`); what
 * differs from it falls into connected pieces, and the one at a tapped point is looked at as a whole.
 * Where things touch, the piece holds several of them: then one of the same kind that stands alone
 * shows what a single one is like.
 */
import type { RgbaImage } from "../types.ts";
import { labelComponents } from "./components.ts";
import { solve } from "./ringfield.ts";
import { clamp, imax, imin, median } from "./util.ts";

export interface Thing {
  x: number;
  y: number;
  /** Radius of the circle with the same area. */
  radius: number;
  /** Half the width across its narrow side, as part of `radius` (1 for round things). */
  narrow: number;
  /** Direction of its long side. */
  angle: number;
  /** How well it stands out, 0…1; 1 for what somebody drew a box around. */
  clear: number;
}

/** Things that are nearly round are taken for round: seen a little from the side, say. */
export function thingOf(e: { x: number; y: number; long: number; across: number; angle: number }, clear: number): Thing {
  const radius = Math.sqrt(e.long * e.across);
  const narrow = clamp(e.across / radius, 0.25, 1);
  return { x: e.x, y: e.y, radius, narrow: narrow > 0.85 ? 1 : narrow, angle: narrow > 0.85 ? 0 : e.angle, clear };
}

/** Where the ground is looked at, relative to the point: a rectangle is searched, `ground` says which parts of it. */
export interface Search {
  rx: number;
  ry: number;
  ground: (u: number, v: number) => boolean;
}

export interface Piece {
  /** The whole piece as one thing, if it can be one. */
  whole: Thing | null;
  /** If it can't be: the nearest single one like it. */
  alone: Thing | null;
  /** Its area as part of that of the ellipse spread alike: 1 for discs, 0.95 for bars, less for what is bent or has arms. */
  full: number;
  /** How much it stands out from the ground, 0…1, its area in pixels, and whether it is at a place. */
  clear: number;
  area: number;
  covers: (x: number, y: number) => boolean;
}

/** Discs, bars and boxes are fuller than this (see `full`), two or three of them that touch are not. */
export const PLAIN = 0.93;

/** Area, mean and spread of a piece in the searched rectangle, and its colour. */
interface Shape {
  label: number;
  area: number;
  x: number;
  y: number;
  xx: number;
  yy: number;
  xy: number;
  color: number[];
  /** Its mean distance from the ground; 1 just isn't ground any more. */
  strange: number;
  full: number;
  /** Cut by the edge of the rectangle. */
  cut: boolean;
}

/** The piece at (x, y); null without plain ground around it, or if there is none. */
export function pieceAt(img: RgbaImage, x: number, y: number, { rx, ry, ground }: Search): Piece | null {
  const x0 = imax(0, Math.floor(x - rx));
  const y0 = imax(0, Math.floor(y - ry));
  const w = imin(img.width, Math.ceil(x + rx) + 1) - x0;
  const h = imin(img.height, Math.ceil(y + ry) + 1) - y0;
  if (w < 5 || h < 5) return null;
  const at = (u: number, v: number): number => 4 * ((y0 + v) * img.width + x0 + u);
  const bare: number[] = [];
  const step = imax(1, Math.floor(Math.sqrt((w * h) / 6000)));
  for (let v = 0; v < h; v += step) for (let u = 0; u < w; u += step) if (ground(x0 + u - x, y0 + v - y)) bare.push(u, v);
  if (bare.length < 40) return null;
  const shades = [0, 1, 2].map((c) => shadeOf(bare, w, h, (u, v) => img.data[at(u, v) + c]));
  if (shades.some((q) => q.differs > 60)) return null;
  const other = new Uint8Array(w * h);
  const strange = new Float32Array(w * h);
  for (let v = 0, i = 0; v < h; v++) {
    for (let u = 0; u < w; u++, i++) {
      const p = at(u, v);
      let d = 0;
      for (let c = 0; c < 3; c++) d += ((img.data[p + c] - shadeAt(shades[c], u / w - 0.5, v / h - 0.5)) / shades[c].differs) ** 2;
      if (d <= 1) continue;
      other[i] = 1;
      strange[i] = Math.min(3, Math.sqrt(d));
    }
  }
  let plain = 0;
  for (let k = 0; k < bare.length; k += 2) plain += 1 - other[bare[k + 1] * w + bare[k]];
  if (plain < 0.25 * bare.length) return null; // (half of the places)

  const { labels, count } = labelComponents(other, w, h, true);
  const [cx, cy] = [Math.round(x) - x0, Math.round(y) - y0];
  let label = 0;
  for (let v = -2; v <= 2 && !label; v++) for (let u = -2; u <= 2 && !label; u++) label = labels[clamp(cy + v, 0, h - 1) * w + clamp(cx + u, 0, w - 1)];
  if (!label) return null;
  const shapes = shapesOf(labels, count, w, h, (i, c) => (c < 3 ? img.data[4 * ((y0 + ((i / w) | 0)) * img.width + x0 + (i % w)) + c] : strange[i]));
  const own = shapes.find((s) => s.label === label);
  if (!own || own.strange < 1.25) return null; // (none, or just a darker spot of the ground)
  const single = own.full > 0.8 && !own.cut;
  const alone = aloneLike(shapes, own, single, x - x0, y - y0);
  const thing = (s: Shape): Thing => {
    const radius = Math.sqrt(s.area / Math.PI);
    const least = (s.xx + s.yy) / 2 - Math.sqrt(((s.xx - s.yy) / 2) ** 2 + s.xy * s.xy);
    const across = Math.max(0.25 * radius, 2 * Math.sqrt(Math.max(0, least)));
    return thingOf({ x: x0 + s.x, y: y0 + s.y, long: (radius * radius) / across, across, angle: 0.5 * Math.atan2(2 * s.xy, s.xx - s.yy) }, clamp(s.strange - 1, 0, 1));
  };
  return {
    whole: single && !alone ? thing(own) : null,
    alone: alone && thing(alone),
    full: own.full,
    clear: clamp(own.strange - 1, 0, 1),
    area: own.area,
    covers: (px, py) => {
      const [u, v] = [Math.round(px) - x0, Math.round(py) - y0];
      return u >= 0 && v >= 0 && u < w && v < h && labels[v * w + u] === label;
    },
  };
}

/** `value`: the three colours at a place, and how far it is from the ground. */
function shapesOf(labels: Int32Array, count: number, w: number, h: number, value: (i: number, c: number) => number): Shape[] {
  const s = Array.from({ length: count + 1 }, (_, label): Shape => ({ label, area: 0, x: 0, y: 0, xx: 0, yy: 0, xy: 0, color: [0, 0, 0], strange: 0, full: 0, cut: false }));
  for (let v = 0, i = 0; v < h; v++) {
    for (let u = 0; u < w; u++, i++) {
      if (!labels[i]) continue;
      const q = s[labels[i]];
      q.area++;
      q.x += u;
      q.y += v;
      q.xx += u * u;
      q.yy += v * v;
      q.xy += u * v;
      for (let c = 0; c < 3; c++) q.color[c] += value(i, c);
      q.strange += value(i, 3);
      if (u === 0 || v === 0 || u === w - 1 || v === h - 1) q.cut = true;
    }
  }
  const out = s.filter((q) => q.area >= 12);
  for (const q of out) {
    q.x /= q.area;
    q.y /= q.area;
    q.xx = q.xx / q.area - q.x ** 2;
    q.yy = q.yy / q.area - q.y ** 2;
    q.xy = q.xy / q.area - q.x * q.y;
    q.full = q.area / (4 * Math.PI * Math.sqrt(Math.max(1e-6, q.xx * q.yy - q.xy ** 2)));
    q.color = q.color.map((v) => v / q.area);
    q.strange /= q.area;
  }
  return out;
}

/**
 * Is the piece several things that touch? Then there are smaller ones of the same colour, whole and
 * of equal size, and one of those is what was meant. (If it looks like one thing itself, they have to
 * be a half or a third of it, or it just is a larger one.)
 */
function aloneLike(shapes: readonly Shape[], own: Shape, single: boolean, x: number, y: number): Shape | null {
  if (single && own.full > PLAIN) return null;
  const near = shapes.filter((s) => s.full > 0.8 && !s.cut && s.area > own.area / 8 && s.area < own.area / 1.4 && Math.hypot(...s.color.map((v, c) => v - own.color[c])) < 45);
  const usual = median(near.map((s) => s.area));
  const kin = near.filter((s) => Math.abs(Math.log(s.area / usual)) < 0.3);
  if (kin.length < 3 || kin.length < 0.5 * near.length) return null;
  const times = own.area / usual;
  if (single && Math.abs(times - 2) > 0.35 && Math.abs(times - 3) > 0.4) return null;
  return kin.reduce((a, b) => (Math.hypot(b.x - x, b.y - y) < Math.hypot(a.x - x, a.y - y) ? b : a));
}

/** Light that changes smoothly over a piece of ground (a polynomial), and how far from it still is ground. */
interface Shade {
  terms: Float64Array;
  differs: number;
}

const shadeAt = ({ terms: t }: Shade, u: number, v: number): number => t[0] + u * (t[1] + t[3] * u + t[4] * v) + v * (t[2] + t[5] * v);

/** The shade most of the places (u, v, …) agree on; what lies on the ground doesn't count. */
function shadeOf(places: readonly number[], w: number, h: number, value: (u: number, v: number) => number): Shade {
  const n = places.length / 2;
  const vs = Float64Array.from({ length: n }, (_, k) => value(places[2 * k], places[2 * k + 1]));
  const terms = Float64Array.from([median(vs), 0, 0, 0, 0, 0]);
  const shade: Shade = { terms, differs: 0 };
  const off = new Float64Array(n);
  for (let turn = 0; ; turn++) {
    for (let k = 0; k < n; k++) off[k] = Math.abs(vs[k] - shadeAt(shade, places[2 * k] / w - 0.5, places[2 * k + 1] / h - 0.5));
    const usual = median(off);
    shade.differs = Math.max(16, 5 * usual);
    if (turn === 6) return shade;
    const s = Math.max(2, 2 * usual);
    // (a small pull to "level": a few places on one side say little about the slope)
    const A = new Float64Array(36);
    const b = new Float64Array(6);
    for (let k = 1; k < 6; k++) A[7 * k] = 0.003 * n;
    A[0] = 1e-6;
    for (let k = 0; k < n; k++) {
      const [u, v] = [places[2 * k] / w - 0.5, places[2 * k + 1] / h - 0.5];
      const row = [1, u, v, u * u, u * v, v * v];
      const weight = 1 / (1 + (off[k] / s) ** 2) ** 2;
      for (let r = 0; r < 6; r++) {
        b[r] += weight * row[r] * vs[k];
        for (let c = 0; c <= r; c++) A[6 * r + c] += weight * row[r] * row[c];
      }
    }
    for (let r = 0; r < 6; r++) for (let c = 0; c < r; c++) A[6 * c + r] = A[6 * r + c];
    terms.set(solve(A, b));
  }
}
