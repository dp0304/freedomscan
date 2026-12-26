/**
 * Twice the size with clean edges. Interpolating along rows and columns turns every slanted edge
 * into a staircase. Where the picture has a clear direction, the new pixels are therefore taken
 * from a kernel turned with it: smooth along the edge, sharp across.
 */
import { minMax8 } from "./paper.ts";
import { clamp, imax, imin, smoothstep } from "./util.ts";

const ONE = 1 << 14;

/** Integer weights with exactly the given sum. */
function weights(w: readonly number[], sum: number): Int32Array {
  const total = w.reduce((a, b) => a + b, 0);
  const out = Int32Array.from(w, (v) => Math.round((v * sum) / total));
  let top = 0;
  for (let i = 1; i < out.length; i++) if (out[i] > out[top]) top = i;
  out[top] += sum - out.reduce((a, b) => a + b, 0);
  return out;
}

const sinc = (t: number): number => (Math.abs(t) < 1e-9 ? 1 : Math.sin(Math.PI * t) / (Math.PI * t));
const lanczos = (t: number, n: number): number => (Math.abs(t) < n ? sinc(t) * sinc(t / n) : 0);

/** Six taps for the new pixel a quarter to the left (-2…3 → its own pixel is the third). */
const QUARTER = weights([-3, -2, -1, 0, 1, 2].map((i) => lanczos(i + 0.25, 3)), ONE);

/** How clear a direction has to be for the longer kernel (0…1). */
const SURE = 0.97;
const TURNS = 32;
const REACH = 3;
const SIDE = 2 * REACH + 1;

/**
 * Kernels (7×7) per direction and corner of the pixel; the direction is that of the gradient. The
 * second set reaches further along the edge, for long ones: across the bar of a small "e" it would
 * fill the letter in.
 */
const TURNED = [0.7, 1.3].map((reach): Int32Array[] => {
  const out: Int32Array[] = [];
  for (let t = 0; t < TURNS; t++) {
    const c = Math.cos((t * Math.PI) / TURNS);
    const s = Math.sin((t * Math.PI) / TURNS);
    for (let q = 0; q < 4; q++) {
      const px = q & 1 ? 0.25 : -0.25;
      const py = q & 2 ? 0.25 : -0.25;
      const w: number[] = [];
      for (let y = -REACH; y <= REACH; y++) {
        for (let x = -REACH; x <= REACH; x++) {
          const across = (x - px) * c + (y - py) * s;
          const along = (y - py) * c - (x - px) * s;
          w.push(lanczos(across, 2) * Math.exp(-(along * along) / (2 * reach * reach)));
        }
      }
      out.push(weights(w, ONE));
    }
  }
  return out;
});

/** A plane at twice the size. `noise`: its grain (0…255); weaker directions are not followed. */
export function twice(Y: Uint8Array, w: number, h: number, noise = 0): Uint8Array {
  const W = 2 * w;
  const out = new Uint8Array(4 * w * h);
  const { lo, hi } = minMax8(Y, w, h, 1);
  // structure tensor from differences over two pixels, summed with weights 1 4 6 4 1
  const tensor = [new Float32Array(w * h), new Float32Array(w * h), new Float32Array(w * h)];
  for (let y = 0; y < h; y++) {
    const up = imax(0, y - 1) * w;
    const dn = imin(h - 1, y + 1) * w;
    for (let x = 0, i = y * w; x < w; x++, i++) {
      const l = x > 0 ? 1 : 0;
      const r = x < w - 1 ? 1 : 0;
      const gx = 2 * (Y[i + r] - Y[i - l]) + (Y[up + x + r] - Y[up + x - l]) + (Y[dn + x + r] - Y[dn + x - l]);
      const gy = 2 * (Y[dn + x] - Y[up + x]) + (Y[dn + x - l] - Y[up + x - l]) + (Y[dn + x + r] - Y[up + x + r]);
      tensor[0][i] = gx * gx;
      tensor[1][i] = gx * gy;
      tensor[2][i] = gy * gy;
    }
  }
  for (const t of tensor) smooth5(t, w, h);
  const [xx, xy, yy] = tensor;
  // rows of the plain interpolation, widened, for six input rows
  const wide = Array.from({ length: 6 }, () => new Int32Array(W));
  const line = new Int32Array(w + 6);
  const load = (y: number): void => {
    const row = clamp(y, 0, h - 1) * w;
    for (let x = 0; x < w; x++) line[x + 3] = Y[row + x];
    line.fill(Y[row], 0, 3);
    line.fill(Y[row + w - 1], w + 3);
    const o = wide[(y + 12) % 6];
    const [a, b, c, d, e, f] = QUARTER;
    for (let x = 0; x < w; x++) {
      const p = line[x];
      const q = line[x + 1];
      const r = line[x + 2];
      const s = line[x + 3];
      const t = line[x + 4];
      const u = line[x + 5];
      o[2 * x] = (a * p + b * q + c * r + d * s + e * t + f * u) >> 5;
      o[2 * x + 1] = (a * line[x + 6] + b * u + c * t + d * s + e * r + f * q) >> 5;
    }
  };
  for (let y = -3; y < 3; y++) load(y);
  const least = 40 * 40 + 220 * noise * noise; // (of a tensor whose gradients are 8 times a step, weights 256)
  for (let y = 0; y < h; y++) {
    for (const j of [0, 1]) {
      // the upper of the two new rows takes more from above, the lower from below
      if (j) load(y + 3);
      const r = [0, 1, 2, 3, 4, 5].map((k) => wide[(y + (j ? 3 - k : k - 3) + 12) % 6]);
      const [r0, r1, r2, r3, r4, r5] = r;
      const [a, b, c, d, e, f] = QUARTER;
      for (let x = 0, p = (2 * y + j) * W, i = y * w; x < W; x++, p++) {
        const v = (a * (r0[x] >> 1) + b * (r1[x] >> 1) + c * (r2[x] >> 1) + d * (r3[x] >> 1) + e * (r4[x] >> 1) + f * (r5[x] >> 1) + (1 << 21)) >> 22;
        const l = lo[i + (x >> 1)];
        const u = hi[i + (x >> 1)];
        out[p] = v < l ? l : v > u ? u : v;
      }
    }
    if (y < REACH || y >= h - REACH) continue;
    for (let x = REACH, i = y * w + REACH; x < w - REACH; x++, i++) {
      const sum = xx[i] + yy[i];
      if (sum < least) continue;
      const diff = xx[i] - yy[i];
      const pull = Math.sqrt(diff * diff + 4 * xy[i] * xy[i]);
      const sure = pull / sum;
      const m = smoothstep(0.3, 0.6, sure) * smoothstep(least, 4 * least, sum);
      if (m <= 0) continue;
      const set = TURNED[sure > SURE ? 1 : 0];
      let turn = Math.round((Math.atan2(2 * xy[i], diff) * TURNS) / (2 * Math.PI));
      if (turn < 0) turn += TURNS;
      if (turn === TURNS) turn = 0;
      for (let q = 0; q < 4; q++) {
        const k = set[4 * turn + q];
        let v = ONE >> 1;
        for (let r = 0, n = 0, p = i - REACH * w - REACH; r < SIDE; r++, n += SIDE, p += w) {
          v += k[n] * Y[p] + k[n + 1] * Y[p + 1] + k[n + 2] * Y[p + 2] + k[n + 3] * Y[p + 3] + k[n + 4] * Y[p + 4] + k[n + 5] * Y[p + 5] + k[n + 6] * Y[p + 6];
        }
        v = imin(hi[i], imax(lo[i], v >> 14));
        const p = (2 * y + (q >> 1)) * W + 2 * x + (q & 1);
        out[p] = out[p] + (v - out[p]) * m + 0.5;
      }
    }
  }
  return out;
}

/** Weights 1 4 6 4 1 both ways, in place (borders repeat). */
function smooth5(t: Float32Array<ArrayBuffer>, w: number, h: number): void {
  const row = new Float32Array(w + 4);
  for (let y = 0, i = 0; y < h; y++) {
    for (let x = 0; x < w; x++) row[x + 2] = t[i + x];
    row[0] = row[1] = row[2];
    row[w + 2] = row[w + 3] = row[w + 1];
    for (let x = 0; x < w; x++, i++) t[i] = (row[x] + row[x + 4] + 4 * (row[x + 1] + row[x + 3]) + 6 * row[x + 2]) / 16;
  }
  const keep = [new Float32Array(w), new Float32Array(w), new Float32Array(w)]; // rows y - 2, y - 1, y as they were
  keep[0].set(t.subarray(0, w));
  keep[1].set(keep[0]);
  keep[2].set(keep[0]);
  for (let y = 0, i = 0; y < h; y++) {
    const [a, b, c] = keep;
    const d = imin(h - 1, y + 1) * w;
    const e = imin(h - 1, y + 2) * w;
    const last = y + 1 >= h;
    for (let x = 0; x < w; x++, i++) {
      const p = c[x];
      t[i] = (a[x] + (y + 2 < h ? t[e + x] : last ? p : t[d + x]) + 4 * (b[x] + (last ? p : t[d + x])) + 6 * p) / 16;
    }
    keep.push(keep[0]);
    keep.shift();
    if (!last) keep[2].set(t.subarray(d, d + w));
  }
}
