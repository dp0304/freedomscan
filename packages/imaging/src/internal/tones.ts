/**
 * The picture as the search for a sheet sees it (`judge.ts`): about 320 pixels on the long side, letters, ruled lines and grain
 * gone, one plane of brightness and two of colour. Edges are weak on real tables (white on white, a page in its own shadow), and
 * a difference of colour is often the only one there is: the three planes count as one space.
 */
import type { RgbaImage } from "../types.ts";
import { fastGaussianBlur, maxFilter, minFilter } from "./channel.ts";

export interface Tones {
  w: number;
  h: number;
  /** So many pixels of the picture are one here. */
  scale: number;
  Y: Float32Array;
  U: Float32Array;
  V: Float32Array;
  /** How much the three change from one pixel to the next, everywhere, and the middle value of that: the grain that is left. */
  slope: Float32Array;
  grain: number;
}

const SIZE = 320;
/** Letters of a page that fills the picture are closed with this radius. */
const CLOSE = 3;
const SIGMA = 1.2;

export function tonesOf(img: RgbaImage): Tones {
  const scale = Math.max(1, Math.round(Math.max(img.width, img.height) / SIZE));
  const w = Math.floor(img.width / scale);
  const h = Math.floor(img.height / scale);
  const n = w * h;
  const rgb = [new Uint8Array(n), new Uint8Array(n), new Uint8Array(n)] as const;
  const d = img.data;
  const all = scale * scale;
  for (let y = 0, i = 0; y < h; y++) {
    for (let x = 0; x < w; x++, i++) {
      let [r, g, b] = [0, 0, 0];
      for (let v = 0; v < scale; v++) {
        for (let u = 0, p = 4 * ((y * scale + v) * img.width + x * scale); u < scale; u++, p += 4) {
          r += d[p];
          g += d[p + 1];
          b += d[p + 2];
        }
      }
      rgb[0][i] = r / all;
      rgb[1][i] = g / all;
      rgb[2][i] = b / all;
    }
  }
  const [r, g, b] = rgb.map((p) => fastGaussianBlur(minFilter(maxFilter(p, w, h, CLOSE), w, h, CLOSE), w, h, SIGMA));
  const [Y, U, V, slope] = [new Float32Array(n), new Float32Array(n), new Float32Array(n), new Float32Array(n)];
  for (let i = 0; i < n; i++) {
    Y[i] = 0.3 * r[i] + 0.59 * g[i] + 0.11 * b[i];
    U[i] = 1.05 * (r[i] - g[i]);
    V[i] = 1.05 * (0.5 * (r[i] + g[i]) - b[i]);
  }
  for (let y = 0; y < h; y++) {
    const up = y > 0 ? -w : 0;
    const down = y < h - 1 ? w : 0;
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const left = x > 0 ? -1 : 0;
      const right = x < w - 1 ? 1 : 0;
      let s = 0;
      for (const p of [Y, U, V]) {
        const [dx, dy] = [p[i + right] - p[i + left], p[i + down] - p[i + up]];
        s += dx * dx + dy * dy;
      }
      slope[i] = Math.sqrt(s);
    }
  }
  const some = slope.filter((_, i) => i % 7 === 0).sort();
  return { w, h, scale, Y, U, V, slope, grain: some[some.length >> 1] ?? 0 };
}

/** How different two pixels are, as a share of what a clear edge shows: 0 for grain, 1 for the edge of a sheet. */
export function edgeBetween(T: Tones, p: number, q: number): number {
  const { Y, U, V } = T;
  const [y, u, v] = [Y[p] - Y[q], U[p] - U[q], V[p] - V[q]];
  const from = 2.5 + T.grain;
  const share = (Math.sqrt(y * y + u * u + v * v) - from) / (8.5 + T.grain);
  return share <= 0 ? 0 : share >= 1 ? 1 : share;
}
