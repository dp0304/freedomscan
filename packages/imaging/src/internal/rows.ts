/**
 * Building blocks of the renderers that work row by row on parts of a page: spans of columns to
 * work on, and the inner loops of small filters. Column buffers hold `PAD` columns more on each
 * side: column x sits at index x + PAD.
 */
import { clamp, imax, imin } from "./util.ts";

/** Columns repeated left and right of a row (≥ the largest filter radius). */
export const PAD = 8;

/** Values −512 … 767 clamped to 0 … 255 (index + 512). */
export const CLAMPED = Uint8Array.from({ length: 1280 }, (_, i) => clamp(i - 512, 0, 255));

/** Pixel ranges per row of cells: ranges start[cy] … start[cy + 1] − 1 cover columns from … to − 1. */
export interface Spans {
  start: Int32Array;
  from: Int32Array;
  to: Int32Array;
}

/** Runs of set cells as pixel ranges; gaps below `join` px are bridged (cheaper than a new range). */
export function findSpans(set: Uint8Array, gw: number, gh: number, colEnd: Int32Array, join: number): Spans {
  const start = new Int32Array(gh + 1);
  const from: number[] = [];
  const to: number[] = [];
  for (let cy = 0; cy < gh; cy++) {
    const o = cy * gw;
    const first = from.length;
    for (let cx = 0; cx < gw; ) {
      if (!set[o + cx]) {
        cx++;
        continue;
      }
      const a = cx > 0 ? colEnd[cx - 1] : 0;
      while (cx < gw && set[o + cx]) cx++;
      if (from.length > first && a - to[to.length - 1] < join) to[to.length - 1] = colEnd[cx - 1];
      else {
        from.push(a);
        to.push(colEnd[cx - 1]);
      }
    }
    start[cy + 1] = from.length;
  }
  return { start, from: Int32Array.from(from), to: Int32Array.from(to) };
}

/** Weighted sums of 5, 7 or 9 rows (r0 … = their start) per column. */
export function columns5(Z: Uint8Array, k: Int32Array, r0: number, r1: number, r2: number, r3: number, r4: number, a: number, b: number, out: Int32Array): void {
  const [k0, k1, k2] = k;
  for (let x = a; x < b; x++) {
    out[x + PAD] = Math.imul(k2, Z[r0 + x] + Z[r4 + x]) + Math.imul(k1, Z[r1 + x] + Z[r3 + x]) + Math.imul(k0, Z[r2 + x]);
  }
}

export function columns7(
  Z: Uint8Array,
  k: Int32Array,
  r0: number,
  r1: number,
  r2: number,
  r3: number,
  r4: number,
  r5: number,
  r6: number,
  a: number,
  b: number,
  out: Int32Array,
): void {
  const [k0, k1, k2, k3] = k;
  for (let x = a; x < b; x++) {
    out[x + PAD] =
      Math.imul(k3, Z[r0 + x] + Z[r6 + x]) + Math.imul(k2, Z[r1 + x] + Z[r5 + x]) + Math.imul(k1, Z[r2 + x] + Z[r4 + x]) + Math.imul(k0, Z[r3 + x]);
  }
}

export function columns9(
  Z: Uint8Array,
  k: Int32Array,
  r0: number,
  r1: number,
  r2: number,
  r3: number,
  r4: number,
  r5: number,
  r6: number,
  r7: number,
  r8: number,
  a: number,
  b: number,
  out: Int32Array,
): void {
  const [k0, k1, k2, k3, k4] = k;
  for (let x = a; x < b; x++) {
    out[x + PAD] =
      Math.imul(k4, Z[r0 + x] + Z[r8 + x]) +
      Math.imul(k3, Z[r1 + x] + Z[r7 + x]) +
      Math.imul(k2, Z[r2 + x] + Z[r6 + x]) +
      Math.imul(k1, Z[r3 + x] + Z[r5 + x]) +
      Math.imul(k0, Z[r4 + x]);
  }
}

/** The same weights along the row, in place (column x of the result needs x − r … x + r). */
export function along5(s: Int32Array, k: Int32Array, a: number, b: number): void {
  const [k0, k1, k2] = k;
  let i = a + PAD;
  let s0 = s[i - 2];
  let s1 = s[i - 1];
  let s2 = s[i];
  let s3 = s[i + 1];
  for (const e = b + PAD; i < e; i++) {
    const s4 = s[i + 2];
    s[i] = (Math.imul(k2, s0 + s4) + Math.imul(k1, s1 + s3) + Math.imul(k0, s2) + 32768) >> 16;
    s0 = s1;
    s1 = s2;
    s2 = s3;
    s3 = s4;
  }
}

export function along7(s: Int32Array, k: Int32Array, a: number, b: number): void {
  const [k0, k1, k2, k3] = k;
  let i = a + PAD;
  let s0 = s[i - 3];
  let s1 = s[i - 2];
  let s2 = s[i - 1];
  let s3 = s[i];
  let s4 = s[i + 1];
  let s5 = s[i + 2];
  for (const e = b + PAD; i < e; i++) {
    const s6 = s[i + 3];
    s[i] = (Math.imul(k3, s0 + s6) + Math.imul(k2, s1 + s5) + Math.imul(k1, s2 + s4) + Math.imul(k0, s3) + 32768) >> 16;
    s0 = s1;
    s1 = s2;
    s2 = s3;
    s3 = s4;
    s4 = s5;
    s5 = s6;
  }
}

export function along9(s: Int32Array, k: Int32Array, a: number, b: number): void {
  const [k0, k1, k2, k3, k4] = k;
  let i = a + PAD;
  let s0 = s[i - 4];
  let s1 = s[i - 3];
  let s2 = s[i - 2];
  let s3 = s[i - 1];
  let s4 = s[i];
  let s5 = s[i + 1];
  let s6 = s[i + 2];
  let s7 = s[i + 3];
  for (const e = b + PAD; i < e; i++) {
    const s8 = s[i + 4];
    s[i] =
      (Math.imul(k4, s0 + s8) + Math.imul(k3, s1 + s7) + Math.imul(k2, s2 + s6) + Math.imul(k1, s3 + s5) + Math.imul(k0, s4) + 32768) >> 16;
    s0 = s1;
    s1 = s2;
    s2 = s3;
    s3 = s4;
    s4 = s5;
    s5 = s6;
    s6 = s7;
    s7 = s8;
  }
}

/** Min of `L` and max of `U` over three rows (r0 … = their start) per column. */
export function range3(L: Uint8Array, U: Uint8Array, r0: number, r1: number, r2: number, a: number, b: number, lo: Int32Array, hi: Int32Array): void {
  for (let x = a; x < b; x++) {
    lo[x + PAD] = imin(imin(L[r0 + x], L[r1 + x]), L[r2 + x]);
    hi[x + PAD] = imax(imax(U[r0 + x], U[r1 + x]), U[r2 + x]);
  }
}

/** Min of `L` and max of `U` over five rows per column. */
export function range5(
  L: Uint8Array,
  U: Uint8Array,
  r0: number,
  r1: number,
  r2: number,
  r3: number,
  r4: number,
  a: number,
  b: number,
  lo: Int32Array,
  hi: Int32Array,
): void {
  for (let x = a; x < b; x++) {
    lo[x + PAD] = imin(imin(imin(L[r0 + x], L[r1 + x]), imin(L[r2 + x], L[r3 + x])), L[r4 + x]);
    hi[x + PAD] = imax(imax(imax(U[r0 + x], U[r1 + x]), imax(U[r2 + x], U[r3 + x])), U[r4 + x]);
  }
}
