/**
 * Push–pull interpolation: holes in an image or grid are filled from what is known around them, at
 * the coarsest scale that is needed and no coarser. O(pixels), smooth, and exact at the known ones.
 */

/** One level of the pyramid below: interpolated colour (interleaved r, g, b) and which cells are known. */
interface FillLevel {
  w: number;
  h: number;
  known: Uint8Array;
  rgb: Float32Array;
}

/**
 * Push–pull (pyramid) interpolation: pixels that are not `known` (0 / 1) receive a smooth, local
 * interpolation of the known ones around them (pull = averages of the known pixels of 2 × 2 blocks
 * up the pyramid, push = bilinear back down). In place.
 */
export function fillFromPaper(px: Int32Array, known: Uint8Array, w: number, h: number): void {
  const levels = [pullPixels(px, known, w, h)];
  while (levels[levels.length - 1].known.includes(0)) {
    const l = levels[levels.length - 1];
    if (l.w <= 1 && l.h <= 1) break;
    levels.push(pullLevel(l));
  }
  for (let k = levels.length - 2; k >= 0; k--) {
    const l = levels[k];
    push(levels[k + 1], l.known, l.w, l.h, (i, r, g, b) => {
      l.rgb[3 * i] = r;
      l.rgb[3 * i + 1] = g;
      l.rgb[3 * i + 2] = b;
    });
  }
  push(levels[0], known, w, h, (i, r, g, b) => {
    px[i] = (px[i] & 0xff000000) | ((b + 0.5) << 16) | ((g + 0.5) << 8) | (r + 0.5);
  });
}

/** Mean of the known pixels of each 2 × 2 block. */
function pullPixels(px: Int32Array, m: Uint8Array, w: number, h: number): FillLevel {
  const W = (w + 1) >> 1;
  const H = (h + 1) >> 1;
  const known = new Uint8Array(W * H);
  const rgb = new Float32Array(3 * W * H);
  for (let Y = 0, o = 0; Y < H; Y++) {
    const below = 2 * Y + 1 < h ? w : 0;
    for (let X = 0; X < W; X++, o++) {
      const i = 2 * (Y * w + X);
      const right = 2 * X + 1 < w ? 1 : 0;
      // the block's pixels as masks: 0 for unknown ones and beyond the border
      const a = m[i];
      const b = right & m[i + 1];
      const c = below ? m[i + below] : 0;
      const d = below ? right & m[i + below + 1] : 0;
      const n = a + b + c + d;
      if (n === 0) continue;
      const p = px[i] & -a;
      const q = px[i + 1] & -b;
      const r = px[i + below] & -c;
      const s = px[i + below + 1] & -d;
      const rb = (p & 0xff00ff) + (q & 0xff00ff) + (r & 0xff00ff) + (s & 0xff00ff);
      const g = ((p >>> 8) & 255) + ((q >>> 8) & 255) + ((r >>> 8) & 255) + ((s >>> 8) & 255);
      known[o] = 1;
      rgb[3 * o] = (rb & 0xffff) / n;
      rgb[3 * o + 1] = g / n;
      rgb[3 * o + 2] = (rb >>> 16) / n;
    }
  }
  return { w: W, h: H, known, rgb };
}

/** The next coarser level. */
function pullLevel({ w, h, known: m, rgb: p }: FillLevel): FillLevel {
  const W = (w + 1) >> 1;
  const H = (h + 1) >> 1;
  const known = new Uint8Array(W * H);
  const rgb = new Float32Array(3 * W * H);
  for (let y = 0; y < h; y++) {
    for (let x = 0, i = y * w; x < w; x++, i++) {
      if (!m[i]) continue;
      const o = (y >> 1) * W + (x >> 1);
      known[o]++;
      for (let c = 0; c < 3; c++) rgb[3 * o + c] += p[3 * i + c];
    }
  }
  for (let o = 0; o < known.length; o++) {
    if (!known[o]) continue;
    for (let c = 0; c < 3; c++) rgb[3 * o + c] /= known[o];
    known[o] = 1;
  }
  return { w: W, h: H, known, rgb };
}

/** Bilinear interpolation of a level at the unknown cells of the next finer one (w × h). */
function push(from: FillLevel, known: Uint8Array, w: number, h: number, set: (i: number, r: number, g: number, b: number) => void): void {
  const { rgb } = from;
  for (let y = 0, i = 0; y < h; y++) {
    const vy = Math.min(from.h - 1, Math.max(0, y / 2 - 0.25));
    const y0 = Math.floor(vy);
    const fy = vy - y0;
    const top = y0 * from.w;
    const bot = Math.min(from.h - 1, y0 + 1) * from.w;
    for (let x = 0; x < w; x++, i++) {
      if (known[i]) continue;
      const vx = Math.min(from.w - 1, Math.max(0, x / 2 - 0.25));
      const x0 = Math.floor(vx);
      const x1 = Math.min(from.w - 1, x0 + 1);
      const fx = vx - x0;
      const a = 3 * (top + x0);
      const b = 3 * (top + x1);
      const c = 3 * (bot + x0);
      const d = 3 * (bot + x1);
      const w11 = fx * fy;
      const w10 = fy - w11;
      const w01 = fx - w11;
      const w00 = 1 - fx - w10;
      set(
        i,
        rgb[a] * w00 + rgb[b] * w01 + rgb[c] * w10 + rgb[d] * w11,
        rgb[a + 1] * w00 + rgb[b + 1] * w01 + rgb[c + 1] * w10 + rgb[d + 1] * w11,
        rgb[a + 2] * w00 + rgb[b + 2] * w01 + rgb[c + 2] * w10 + rgb[d + 2] * w11,
      );
    }
  }
}

/**
 * The same for float colours (interleaved r, g, b): cells that are not `known` are filled in place.
 * False when nothing is known at all.
 */
export function fillUnknown(rgb: Float32Array, known: Uint8Array, w: number, h: number): boolean {
  if (!known.includes(1)) return false;
  if (!known.includes(0)) return true;
  const levels: FillLevel[] = [{ w, h, known, rgb }];
  while (levels[levels.length - 1].known.includes(0)) levels.push(pullLevel(levels[levels.length - 1]));
  for (let k = levels.length - 2; k >= 0; k--) {
    const l = levels[k];
    push(levels[k + 1], l.known, l.w, l.h, (i, r, g, b) => {
      l.rgb[3 * i] = r;
      l.rgb[3 * i + 1] = g;
      l.rgb[3 * i + 2] = b;
    });
  }
  return true;
}
