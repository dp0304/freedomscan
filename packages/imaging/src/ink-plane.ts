import type { RgbaImage } from "./types.ts";
import { cellsOf, fillsOf, onPaper } from "./internal/fills.ts";
import { native } from "./internal/native.ts";
import { normalizeToPaper, paperOf } from "./internal/paper.ts";
import { resamplePlane } from "./internal/resample.ts";
import { assertImage } from "./internal/util.ts";

/** One byte per pixel: how much darker than the ground around it, 0 (paper, or a printed area) … 255. */
export interface InkPlane {
  width: number;
  height: number;
  data: Uint8Array;
}

/**
 * What the handwriting network looks at (`findHandwriting` of @freedomscan/vision): the ink of a
 * flat page without shadows, lamp light and colour. Colour stays out on purpose: which pens are
 * blue or red is for `cleanExamPaper` to know, and a form printed in brown must not look written.
 *
 * `side`: longest side of the plane; pages are never enlarged. The training makes the same picture
 * in Python (packages/vision/train/handwriting/photo.py).
 */
export function inkPlane(img: RgbaImage, side = Infinity): InkPlane {
  assertImage(img, "inkPlane");
  const done = native()?.ink(img, side);
  if (done) return done;
  const { width: W, height: H } = img;
  const data = new Uint8Array(W * H);
  // (the model of the paper stays known for the analysis of the ink that follows)
  const page = normalizeToPaper(img, paperOf(img), 1, data).data;
  for (let i = 0; i < data.length; i++) data[i] = 255 - data[i];
  const fills = fillsOf(img);
  if (fills) {
    const cells = cellsOf(fills, W, H);
    const rgb = new Float32Array(3);
    for (let y = 0, i = 0; y < H; y++) {
      const row = cells.row(y);
      for (let x = 0; x < W; x++, i++) {
        const ground = fills.least[row + cells.xs[x]];
        if (ground === -1) continue;
        for (let c = 0; c < 3; c++) rgb[c] = page[4 * i + c];
        onPaper(rgb, ground);
        data[i] = 255 - (0.299 * rgb[0] + 0.587 * rgb[1] + 0.114 * rgb[2]);
      }
    }
  }
  const k = side / Math.max(W, H);
  if (k >= 1) return { width: W, height: H, data };
  const width = Math.max(1, Math.round(W * k));
  const height = Math.max(1, Math.round(H * k));
  return { width, height, data: Uint8Array.from(resamplePlane(data, W, H, width, height)) };
}
