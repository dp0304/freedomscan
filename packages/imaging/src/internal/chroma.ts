/**
 * Fringe-free chroma: R − Y and B − Y averaged over 3 × 3 pixels weighted by darkness. Camera
 * colour fringes on black text have opposite signs on the two sides of a stroke and cancel out,
 * real coloured ink (stamps, pens, highlights, photos) keeps its colour.
 */
import { CLAMPED } from "./rows.ts";
import { clamp, iabs, imax, imin } from "./util.ts";

/** Weight of a pixel in the chroma average by its luma: 1 (paper) … 17 (black). */
const INK_WEIGHT = Uint8Array.from({ length: 256 }, (_, y) => Math.round((271 - y) / 16));
/** 65536 / sum of nine weights. */
const WEIGHT_RECIPROCAL = Int32Array.from({ length: 9 * 17 + 1 }, (_, i) => Math.round(65536 / Math.max(1, i)));

/** Luma at which coloured ink is as deep as it needs to be: darker, and nobody sees its colour. */
const DEEP = 75;

/** How far colour follows the extra contrast (32 + value): less where that is extreme, it would be noise. */
const FOLLOW = Uint8Array.from({ length: 256 }, (_, b) => 32 + Math.min(b, 176 - Math.round(0.8 * Math.max(0, b - 176))));

/** How far a colour of this magnitude can be strengthened (32 = not at all) before it leaves the scale. */
const ROOM = Int32Array.from({ length: 512 }, (_, m) => clamp(Math.floor((32 * 255) / Math.max(1, m)), 32, 32 + 255));

/**
 * Table over the chroma magnitude |R − Y| + |B − Y|: 0 up to `gate[0]` (paper tint, noise,
 * fringes), smoothly rising to `max` at `gate[1]`.
 */
export function chromaRamp(gate: readonly [number, number], max: number): Int32Array {
  return Int32Array.from({ length: 512 }, (_, m) => {
    const t = clamp((m - gate[0]) / Math.max(1, gate[1] - gate[0]), 0, 1);
    return Math.round(t * t * (3 - 2 * t) * max);
  });
}

/** Works on a ring buffer of rows of normalized pixels (`size` pixels in all). */
export class Chroma {
  /** Ring of weights, and of weight · (R − Y) (low half) + weight · (B − Y) (high half). */
  private readonly weight: Uint8Array;
  private readonly sum: Int32Array;

  constructor(size: number) {
    this.weight = new Uint8Array(size);
    this.sum = new Int32Array(size);
  }

  /** Weighted chroma of the ring's pixels from … to − 1. (Nine fit in 16 bits: pure blue is the
   *  extreme, 9 · 15 · 226 < 2^15.) */
  load(px: Int32Array, Y: Uint8Array, from: number, to: number): void {
    const { weight, sum } = this;
    for (let i = from; i < to; i++) {
      const p = px[i];
      const y = Y[i];
      const w = INK_WEIGHT[y];
      weight[i] = w;
      sum[i] = Math.imul(w, ((((p >>> 16) & 255) - y) << 16) + ((p & 255) - y));
    }
  }

  /**
   * `load` where a lamp's reflection has blown out the paper (see `GlareCast`): its colour, which
   * grows with the darkness of the ink, is taken off. `castR`, `castB`: 128 + 128 × share, from `at`.
   */
  loadUnderGlare(px: Int32Array, Y: Uint8Array, from: number, to: number, castR: Uint8Array, castB: Uint8Array, at: number): void {
    const { weight, sum } = this;
    for (let i = from, c = at; i < to; i++, c++) {
      const p = px[i];
      const y = Y[i];
      const w = INK_WEIGHT[y];
      const dr = ((p & 255) - y) - (Math.imul(255 - y, castR[c] - 128) >> 7);
      const db = (((p >>> 16) & 255) - y) - (Math.imul(255 - y, castB[c] - 128) >> 7);
      weight[i] = w;
      sum[i] = Math.imul(w, (clamp(db, -226, 226) << 16) + clamp(dr, -226, 226));
    }
  }

  /**
   * Colour on top of the luma `T` for columns a … b − 1: chroma × `gain` (8.8 fixed point, by
   * magnitude), packed pixels to `out` from `o`. `up`, `mid`, `down` = ring rows y − 1, y, y + 1.
   * `vivid` (8.8, by magnitude) = share of its own luma that coloured ink keeps: a tone curve that
   * blackens text would turn red seals and blue signatures almost black, too. That luma is `Z`, with
   * the extra contrast; but no darker than `DEEP`, unless the ink itself (`Y`) is. Yellow and orange,
   * which are light by nature, keep more of it.
   * `boost`: extra contrast by column, × (1 + value / 32); real colour grows with it (see `FOLLOW`).
   * `tame`: share of the chroma taken back by column (0 … 255: none … all).
   */
  paint(
    px: Int32Array,
    up: number,
    mid: number,
    down: number,
    a: number,
    b: number,
    T: Uint8Array,
    Y: Uint8Array,
    Z: Uint8Array,
    gain: Int32Array,
    vivid: Int32Array,
    boost: Uint8Array,
    tame: Uint8Array,
    out: Int32Array,
    o: number,
  ): void {
    const { weight, sum } = this;
    let w0 = weight[up + a - 1] + weight[mid + a - 1] + weight[down + a - 1];
    let w1 = weight[up + a] + weight[mid + a] + weight[down + a];
    let c0 = (sum[up + a - 1] + sum[mid + a - 1] + sum[down + a - 1]) | 0;
    let c1 = (sum[up + a] + sum[mid + a] + sum[down + a]) | 0;
    for (let x = a; x < b; x++) {
      const w2 = weight[up + x + 1] + weight[mid + x + 1] + weight[down + x + 1];
      const c2 = (sum[up + x + 1] + sum[mid + x + 1] + sum[down + x + 1]) | 0;
      const c = (c0 + c1 + c2) | 0;
      const k = WEIGHT_RECIPROCAL[w0 + w1 + w2];
      const low = (c << 16) >> 16;
      const dr = (Math.imul(low, k) + 32768) >> 16;
      const db = (Math.imul((c - low) >> 16, k) + 32768) >> 16;
      const m = iabs(dr) + iabs(db);
      const more = imin(FOLLOW[boost[x]], ROOM[m]);
      const g = Math.imul(Math.imul(gain[m], more) >> 5, 256 - tame[x]) >> 8;
      const cr = Math.imul(dr, g) >> 8;
      const cb = Math.imul(db, g) >> 8;
      const warm = imax(0, -db - (iabs(dr) >> 1)); // yellow, orange: brown or black when they get darker
      const own = imin(Y[mid + x], imax(Z[mid + x], DEEP + warm));
      const v = vivid[Math.imul(m, more) >> 5];
      const y = T[x] + (Math.imul(own - T[x], imin(256, v + (Math.imul(v, warm) >> 7))) >> 8);
      // G from Y = 0.299 R + 0.587 G + 0.114 B: G = Y − (0.509 cr + 0.194 cb)
      const cg = -((130 * cr + 50 * cb) >> 8);
      const lowest = imin(imin(cr, cb), cg);
      if (y + lowest < 0) {
        // Dark ink: a channel cut off at 0 would change its hue (dark green to a pure green).
        const s = (y << 12) / -lowest;
        out[o + x] = (px[mid + x] & 0xff000000) | (CLAMPED[512 + y + ((cb * s) >> 12)] << 16) | (CLAMPED[512 + y + ((cg * s) >> 12)] << 8) | CLAMPED[512 + y + ((cr * s) >> 12)];
      } else out[o + x] = (px[mid + x] & 0xff000000) | (CLAMPED[512 + y + cb] << 16) | (CLAMPED[512 + y + cg] << 8) | CLAMPED[512 + y + cr];
      w0 = w1;
      w1 = w2;
      c0 = c1;
      c1 = c2;
    }
  }

  /** `table` at the chroma magnitude of columns a … b − 1, to `out` from `o`. */
  strength(up: number, mid: number, down: number, a: number, b: number, table: Int32Array, out: Uint8Array, o: number): void {
    const { weight, sum } = this;
    let w0 = weight[up + a - 1] + weight[mid + a - 1] + weight[down + a - 1];
    let w1 = weight[up + a] + weight[mid + a] + weight[down + a];
    let c0 = (sum[up + a - 1] + sum[mid + a - 1] + sum[down + a - 1]) | 0;
    let c1 = (sum[up + a] + sum[mid + a] + sum[down + a]) | 0;
    for (let x = a; x < b; x++) {
      const w2 = weight[up + x + 1] + weight[mid + x + 1] + weight[down + x + 1];
      const c2 = (sum[up + x + 1] + sum[mid + x + 1] + sum[down + x + 1]) | 0;
      const c = (c0 + c1 + c2) | 0;
      const k = WEIGHT_RECIPROCAL[w0 + w1 + w2];
      const low = (c << 16) >> 16;
      out[o + x] = table[iabs((Math.imul(low, k) + 32768) >> 16) + iabs((Math.imul((c - low) >> 16, k) + 32768) >> 16)];
      w0 = w1;
      w1 = w2;
      c0 = c1;
      c1 = c2;
    }
  }
}

/** Fringe-free chroma magnitude (0 … 255) of every pixel of a small image (packed pixels + luma). */
export function chromaMagnitude(px: Int32Array, Y: Uint8Array, w: number, h: number): Uint8Array {
  const out = new Uint8Array(w * h);
  const table = Int32Array.from({ length: 512 }, (_, m) => Math.min(255, m));
  // three rows with a column repeated on each side
  const S = w + 2;
  const P = new Int32Array(3 * S);
  const L = new Uint8Array(3 * S);
  const chroma = new Chroma(3 * S);
  const load = (y: number): void => {
    const o = (y % 3) * S;
    P.set(px.subarray(y * w, (y + 1) * w), o + 1);
    L.set(Y.subarray(y * w, (y + 1) * w), o + 1);
    P[o] = P[o + 1];
    L[o] = L[o + 1];
    P[o + w + 1] = P[o + w];
    L[o + w + 1] = L[o + w];
    chroma.load(P, L, o, o + S);
  };
  load(0);
  for (let y = 0; y < h; y++) {
    if (y + 1 < h) load(y + 1);
    const row = (d: number): number => (clamp(y + d, 0, h - 1) % 3) * S + 1;
    chroma.strength(row(-1), row(0), row(1), 0, w, table, out, y * w);
  }
  return out;
}
