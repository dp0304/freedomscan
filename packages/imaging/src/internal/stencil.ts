/**
 * A small picture of a thing, laid on places of the photo: how well it fits there, and how the thing
 * lies. Compared are brightness and colours after taking away their mean, so a shadow doesn't matter.
 */
import type { Field } from "./ringfield.ts";
import { cos, sin } from "./trig.ts";
import { clamp, imax, imin } from "./util.ts";

/** A picture of the thing: places in its own frame (along, across, in cells) and what is there. */
export interface Stencil {
  places: Float32Array;
  values: Float32Array;
}

/** The stencil laid on a place: where, how large, how turned, and how well it fits (up to 1). */
export interface Lay {
  x: number;
  y: number;
  size: number;
  angle: number;
  fit: number;
}

/** Places within the thing and a little around it, for half axes given in cells. */
export function placesOf(long: number, narrow: number, radius: number): Float32Array {
  const step = Math.max(1, radius / 5);
  const [a, b] = [long + 0.3 * radius, narrow + 0.3 * radius];
  const out: number[] = [];
  for (let v = -Math.floor(b / step); v <= b / step; v++) for (let u = -Math.floor(a / step); u <= a / step; u++) if ((u * step / a) ** 2 + (v * step / b) ** 2 <= 1) out.push(u * step, v * step);
  return Float32Array.from(out);
}

/** What lies under the stencil, brightness and colours each around 0, together of length 1. */
export function lift(f: Field, places: Float32Array, x: number, y: number, size: number, angle: number, out: Float32Array): void {
  const c = cos(angle) * size;
  const s = sin(angle) * size;
  const n = places.length / 2;
  let [m0, m1, m2] = [0, 0, 0];
  for (let k = 0, o = 0; k < n; k++, o += 3) {
    const u = places[2 * k];
    const v = places[2 * k + 1];
    const i = 3 * (imin(f.h - 1, imax(0, Math.round(y + u * s + v * c))) * f.w + imin(f.w - 1, imax(0, Math.round(x + u * c - v * s))));
    m0 += out[o] = f.cells[i];
    m1 += out[o + 1] = f.cells[i + 1];
    m2 += out[o + 2] = f.cells[i + 2];
  }
  let q = 1e-3;
  for (let o = 0; o < 3 * n; o += 3) {
    q += (out[o] -= m0 / n) ** 2 + (out[o + 1] -= m1 / n) ** 2 + (out[o + 2] -= m2 / n) ** 2;
  }
  const k = 1 / Math.sqrt(q);
  for (let o = 0; o < 3 * n; o++) out[o] *= k;
}

export const dot = (a: Float32Array, b: Float32Array): number => {
  let s = 0;
  for (let k = 0; k < a.length; k++) s += a[k] * b[k];
  return s;
};

/**
 * How well the stencil fits on a place, up to 1: `dot` with what `lift` finds there, in one go. With
 * `every` 3 only each third cell counts, which is enough to compare directions.
 */
function fitAt(f: Field, { places, values }: Stencil, x: number, y: number, size: number, angle: number, every: number): number {
  const { cells, w } = f;
  const c = cos(angle) * size;
  const s = sin(angle) * size;
  const right = w - 1;
  const bottom = f.h - 1;
  let [m0, m1, m2] = [0, 0, 0];
  let [v0, v1, v2] = [0, 0, 0];
  let [both, all, n] = [0, 1e-3, 0];
  for (let k = 0; 2 * k < places.length; k += every, n++) {
    const u = places[2 * k];
    const v = places[2 * k + 1];
    const i = 3 * (imin(bottom, imax(0, Math.round(y + u * s + v * c))) * w + imin(right, imax(0, Math.round(x + u * c - v * s))));
    const p0 = cells[i];
    const p1 = cells[i + 1];
    const p2 = cells[i + 2];
    const q0 = values[3 * k];
    const q1 = values[3 * k + 1];
    const q2 = values[3 * k + 2];
    both += p0 * q0 + p1 * q1 + p2 * q2;
    all += p0 * p0 + p1 * p1 + p2 * p2;
    m0 += p0;
    m1 += p1;
    m2 += p2;
    v0 += q0;
    v1 += q1;
    v2 += q2;
  }
  return (both - (m0 * v0 + m1 * v1 + m2 * v2) / n) / Math.sqrt(all - (m0 * m0 + m1 * m1 + m2 * m2) / n);
}

/** The best way to lay the stencil on a thing at about this place. */
export function layOn(f: Field, st: Stencil, p: { x: number; y: number; size: number }, angle?: number): Lay {
  const test = (x: number, y: number, size: number, a: number, every = 1): Lay => ({ x, y, size, angle: a, fit: fitAt(f, st, x, y, size, a, every) });
  const step = Math.PI / 12;
  const first = angle === undefined ? Array.from({ length: 24 }, (_, k) => test(p.x, p.y, p.size, k * step, 3)) : [test(p.x, p.y, p.size, angle)];
  first.sort((a, b) => b.fit - a.fit);
  let best: Lay | null = null;
  for (const start of first.slice(0, 2)) {
    let now = angle === undefined ? test(start.x, start.y, start.size, start.angle) : start;
    for (let d = 0.22 * f.radius, turn = step / 2; turn > step / 9; d /= 2, turn /= 2) {
      for (let more = true, n = 0; more && n < 5; n++) {
        more = false;
        for (const [u, v, z, t] of [[d, 0, 1, 0], [-d, 0, 1, 0], [0, d, 1, 0], [0, -d, 1, 0], [0, 0, 1 + turn / 2, 0], [0, 0, 1 / (1 + turn / 2), 0], [0, 0, 1, turn], [0, 0, 1, -turn]]) {
          if (t && angle !== undefined) continue;
          const q = test(now.x + u, now.y + v, clamp(now.size * z, 0.87 * p.size, 1.15 * p.size), now.angle + t);
          if (q.fit > now.fit) {
            now = q;
            more = true;
          }
        }
      }
    }
    if (!best || now.fit > best.fit) best = now;
  }
  return best!;
}
