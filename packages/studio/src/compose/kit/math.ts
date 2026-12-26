/** Small numbers: clamping, seeded randomness, points on circles. */

export const TAU = Math.PI * 2;
export const DEG = Math.PI / 180;

export const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));
export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
/** 0 at `a`, 1 at `b`, smooth in between. */
export function smooth(a: number, b: number, v: number): number {
  const t = clamp((v - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
}
export const mmToPx = (mm: number, dpi: number): number => (mm / 25.4) * dpi;
export const mmToPt = (mm: number): number => (mm / 25.4) * 72;

export interface Point {
  x: number;
  y: number;
}
export const polar = (cx: number, cy: number, r: number, angle: number): Point => ({ x: cx + r * Math.cos(angle), y: cy + r * Math.sin(angle) });

/** Same seed, same drawing: a card must look the same in the preview and in the file. */
export interface Rng {
  (): number;
  range(a: number, b: number): number;
  pick<T>(list: readonly T[]): T;
  sign(): 1 | -1;
}
export function seeded(seed: number): Rng {
  let s = seed >>> 0 || 1;
  const next = (() => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }) as Rng;
  next.range = (a, b) => a + (b - a) * next();
  next.pick = <T>(list: readonly T[]) => list[Math.floor(next() * list.length)] as T;
  next.sign = () => (next() < 0.5 ? -1 : 1);
  return next;
}
