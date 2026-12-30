/**
 * Receipt stitching (v2): shots that differ in scale, shear, rotation and lighting still line up
 * at the seams, and a pair without a reliable overlap is reported instead of being concatenated
 * silently.
 */
import { describe, expect, it } from "vitest";
import { crop, stitchVerticalDetailed, warpPerspective, type Point, type Quad, type RgbaImage } from "../src/index.ts";
import { addNoise, fillRectRgb, luma, rng, rotatePts, solid } from "./helpers.ts";
import { both, same } from "./native-pages.ts";

const INK: [number, number, number] = [40, 40, 46];

/** One receipt line: an item name made of glyph blocks on the left, a price on the right. */
function receiptLine(img: RgbaImage, y: number, lineH: number, r: () => number): void {
  const w = img.width;
  if (r() < 0.08) {
    for (let x = 12; x < w - 12; x += 8) fillRectRgb(img, x, y + 4, 4, 2, INK);
    return;
  }
  let x = 12 + Math.floor(r() * 3) * 8;
  const end = 12 + Math.floor((0.3 + r() * 0.35) * w);
  while (x < end) {
    const glyphs = 2 + Math.floor(r() * 5);
    for (let g = 0; g < glyphs && x < end; g++) {
      const gw = 5 + Math.floor(r() * 5);
      const gh = lineH - Math.floor(r() * 4);
      fillRectRgb(img, x, y + lineH - gh, gw, gh, INK);
      if (r() < 0.5) fillRectRgb(img, x + 2, y + lineH - gh + 2, 1, Math.max(1, gh - 4), [235, 233, 228]);
      x += gw + 2;
    }
    x += 7;
  }
  const digits = 3 + Math.floor(r() * 3);
  let px = w - 14 - digits * 8;
  for (let d = 0; d < digits; d++) {
    fillRectRgb(img, px, y, 6, lineH, INK);
    if (r() < 0.6) fillRectRgb(img, px + 2, y + 2 + Math.floor(r() * 3), 2, 3, [235, 233, 228]);
    px += 8;
  }
}

/** Receipt with varied lines; `period` > 0 repeats the same line over and over. */
function textReceipt(w: number, h: number, seed: number, period = 0): RgbaImage {
  const img = solid(w, h, [247, 245, 240]);
  const r = rng(seed);
  let y = 14;
  while (y < h - 24) {
    if (period > 0) {
      receiptLine(img, y, 11, rng(seed));
      y += period;
      continue;
    }
    const lineH = 10 + Math.floor(r() * 3);
    receiptLine(img, y, lineH, r);
    y += lineH + 8 + Math.floor(r() * 10);
  }
  addNoise(img, 3, seed);
  return img;
}

/** Multiplies RGB by gain · (1 + slope · (y / h − 0.5)) (exposure and uneven light). */
function relight(img: RgbaImage, gain: number, slope: number): RgbaImage {
  const out = { width: img.width, height: img.height, data: new Uint8ClampedArray(img.data) };
  for (let y = 0; y < img.height; y++) {
    const k = gain * (1 + slope * (y / img.height - 0.5));
    for (let x = 0; x < img.width; x++) {
      const i = (y * img.width + x) * 4;
      for (let c = 0; c < 3; c++) out.data[i + c] = img.data[i + c]! * k;
    }
  }
  return out;
}

function sampleLuma(img: RgbaImage, x: number, y: number): number {
  const fx = Math.min(img.width - 1, Math.max(0, x - 0.5));
  const fy = Math.min(img.height - 1, Math.max(0, y - 0.5));
  const x0 = Math.floor(fx);
  const y0 = Math.floor(fy);
  const x1 = Math.min(img.width - 1, x0 + 1);
  const y1 = Math.min(img.height - 1, y0 + 1);
  const ax = fx - x0;
  const ay = fy - y0;
  const L = (xx: number, yy: number) => {
    const i = (yy * img.width + xx) * 4;
    return luma([img.data[i]!, img.data[i + 1]!, img.data[i + 2]!]);
  };
  const t = L(x0, y0) + (L(x1, y0) - L(x0, y0)) * ax;
  const b = L(x0, y1) + (L(x1, y1) - L(x0, y1)) * ax;
  return t + (b - t) * ay;
}

/** Correlation between the output rows [y0, y1) and the reference luma `expect(x, y)`. */
function bandNcc(out: RgbaImage, y0: number, y1: number, expected: (x: number, y: number) => number): number {
  const a: number[] = [];
  const b: number[] = [];
  for (let y = y0; y < y1; y++) {
    for (let x = 2; x < out.width - 2; x++) {
      a.push(sampleLuma(out, x + 0.5, y + 0.5));
      b.push(expected(x + 0.5, y + 0.5));
    }
  }
  const ma = a.reduce((s, v) => s + v, 0) / a.length;
  const mb = b.reduce((s, v) => s + v, 0) / b.length;
  let sab = 0;
  let saa = 0;
  let sbb = 0;
  for (let i = 0; i < a.length; i++) {
    sab += (a[i]! - ma) * (b[i]! - mb);
    saa += (a[i]! - ma) ** 2;
    sbb += (b[i]! - mb) ** 2;
  }
  return sab / Math.sqrt(saa * sbb);
}

/** Homography mapping the unit square corners to `q` (for the expected-content check). */
function quadMap(q: readonly Point[], w: number, h: number): (x: number, y: number) => Point {
  // bilinear-free projective map from the rectangle [0,w]×[0,h] to q (DLT on 4 points)
  const src = [
    [0, 0],
    [w, 0],
    [w, h],
    [0, h],
  ];
  const A: number[][] = [];
  const v: number[] = [];
  for (let i = 0; i < 4; i++) {
    const [x, y] = src[i]!;
    const { x: u, y: t } = q[i]!;
    A.push([x!, y!, 1, 0, 0, 0, -u * x!, -u * y!]);
    v.push(u);
    A.push([0, 0, 0, x!, y!, 1, -t * x!, -t * y!]);
    v.push(t);
  }
  // Gaussian elimination
  const n = 8;
  const M = A.map((row, i) => [...row, v[i]!]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r]![c]!) > Math.abs(M[p]![c]!)) p = r;
    [M[c], M[p]] = [M[p]!, M[c]!];
    for (let r = c + 1; r < n; r++) {
      const f = M[r]![c]! / M[c]![c]!;
      for (let k = c; k <= n; k++) M[r]![k]! -= f * M[c]![k]!;
    }
  }
  const h8 = new Array<number>(n).fill(0);
  for (let r = n - 1; r >= 0; r--) {
    let s = M[r]![n]!;
    for (let k = r + 1; k < n; k++) s -= M[r]![k]! * h8[k]!;
    h8[r] = s / M[r]![r]!;
  }
  const [a, b, c, d, e, f, g, hh] = h8 as [number, number, number, number, number, number, number, number];
  return (x, y) => {
    const z = g * x + hh * y + 1;
    return { x: (a * x + b * y + c) / z, y: (d * x + e * y + f) / z };
  };
}

describe("stitchVerticalDetailed v2", () => {
  it("lines up shots that differ in scale, shear, rotation and lighting", () => {
    const full = textReceipt(400, 1700, 21);
    const seg1 = crop(full, { x: 0, y: 0, width: 400, height: 720 });
    // second shot: the frame edge cut the receipt at a slant, rectified 5 % taller, darker
    const q2: Quad = [
      { x: 0, y: 560 },
      { x: 400, y: 575 },
      { x: 400, y: 1290 },
      { x: 0, y: 1280 },
    ];
    const seg2 = relight(warpPerspective(full, q2, { width: 420, height: 760 }), 0.86, 0.1);
    // third shot: rotated 1.5°, a bit smaller, light falling off
    const q3 = rotatePts(
      [
        { x: 0, y: 1130 },
        { x: 400, y: 1130 },
        { x: 400, y: 1700 },
        { x: 0, y: 1700 },
      ],
      200,
      1415,
      1.5,
    ) as Quad;
    const seg3 = relight(warpPerspective(full, q3, { width: 388, height: 553 }), 1.0, -0.15);
    const res = stitchVerticalDetailed([seg1, seg2, seg3]);
    expect(res.ok).toBe(true);
    expect(res.seams).toHaveLength(2);
    for (const s of res.seams!) {
      expect(s.overlap).toBeGreaterThan(0);
      expect(s.confidence).toBeGreaterThan(0.5);
    }
    const pl = res.placements!;
    // seam 1: the output keeps the first shot's geometry, i.e. the original receipt
    const ys1 = pl[1]!.top;
    expect(bandNcc(res.image, ys1 - 12, ys1 + 12, (x, y) => sampleLuma(full, x, y))).toBeGreaterThan(0.9);
    // seam 2: rows follow the second shot's own map; the third shot must continue it
    const m2 = quadMap(q2, 420, 760);
    const ys2 = pl[2]!.top;
    const p2 = pl[1]!;
    const via2 = (x: number, y: number) => {
      const s = m2(x * p2.srcStepX, p2.srcTop + (y - p2.top) * p2.srcStep);
      return sampleLuma(full, s.x, s.y);
    };
    expect(bandNcc(res.image, ys2 - 12, ys2 + 12, via2)).toBeGreaterThan(0.9);
  });

  it("reports a missing overlap instead of concatenating silently", () => {
    const full = textReceipt(400, 1400, 5);
    const a = crop(full, { x: 0, y: 0, width: 400, height: 600 });
    const b = crop(full, { x: 0, y: 700, width: 400, height: 600 });
    const res = stitchVerticalDetailed([a, b]);
    expect(res.ok).toBe(false);
    expect(res.overlaps[0]).toBe(0);
    expect(res.seams![0]).toMatchObject({ overlap: 0, confidence: 0 });
    expect(res.image.height).toBe(1200);
  });

  it("does not trust a match on endlessly repeated lines", () => {
    const full = textReceipt(400, 1200, 9, 24);
    const a = crop(full, { x: 0, y: 0, width: 400, height: 700 });
    const b = crop(full, { x: 0, y: 500, width: 400, height: 700 });
    const res = stitchVerticalDetailed([a, b]);
    expect(res.ok).toBe(false);
    expect(res.seams![0]!.confidence).toBeLessThan(0.35);
  });

  it("keeps exact crops pixel-exact and reports the overlap", () => {
    const full = textReceipt(360, 1100, 4);
    const segs = [
      crop(full, { x: 0, y: 0, width: 360, height: 460 }),
      crop(full, { x: 0, y: 340, width: 360, height: 460 }),
      crop(full, { x: 0, y: 690, width: 360, height: 410 }),
    ];
    const res = stitchVerticalDetailed(segs);
    expect(res.ok).toBe(true);
    expect(res.image.height).toBe(1100);
    expect(res.overlaps).toEqual([120, 110]);
    expect(res.seams!.map((s) => s.scale)).toEqual([1, 1]);
    let diff = 0;
    for (let i = 0; i < full.data.length; i++) diff += Math.abs(res.image.data[i]! - full.data[i]!);
    expect(diff / full.data.length).toBeLessThan(0.01);
  });

  it("joins them the same in Rust", { timeout: 30_000 }, () => {
    const full = textReceipt(420, 1500, 12);
    const shot = (y0: number, y1: number, lean: number, wide: number): RgbaImage =>
      warpPerspective(full, [{ x: 4 + lean, y: y0 }, { x: 416, y: y0 + lean }, { x: 412 - lean, y: y1 }, { x: 8, y: y1 - lean }], { width: Math.round(420 * wide), height: Math.round((y1 - y0) * wide) });
    const [ts, rust] = both(full, (full) => [
      stitchVerticalDetailed([shot(5, 700, 3, 1), relight(shot(480, 1100, -4, 1.12), 0.85, 0.2), shot(900, 1490, 5, 0.94)]),
      stitchVerticalDetailed([0, 380, 760].map((y) => crop(full, { x: 0, y, width: 420, height: 500 }))),
      stitchVerticalDetailed([shot(5, 500, 0, 1), shot(900, 1400, 0, 1)], { minOverlap: 0.05 }),
    ]);
    expect(ts.map((r) => r.ok)).toEqual([true, true, false]);
    same(ts, rust, "it");
  });
});
