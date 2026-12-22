import { describe, expect, it } from "vitest";
import {
  crop,
  detectFingers,
  differenceHash,
  findBookGutter,
  hammingDistance,
  removeFingers,
  resize,
  splitBookSpread,
  stitchVertical,
  stitchVerticalDetailed,
  type RgbaImage,
} from "../src/index.ts";
import { addNoise, fillEllipse, fillRectRgb, luma, pixel, rng, solid, type RGB } from "./helpers.ts";

/** Grid of random gray blocks — stands in for "a page" at thumbnail scale. */
function blocks(w: number, h: number, seed: number, cols = 12, rows = 10): RgbaImage {
  const r = rng(seed);
  const img = solid(w, h, [0, 0, 0]);
  for (let gy = 0; gy < rows; gy++) {
    for (let gx = 0; gx < cols; gx++) {
      const v = Math.round(30 + r() * 200);
      const x0 = Math.round((gx * w) / cols);
      const y0 = Math.round((gy * h) / rows);
      fillRectRgb(img, x0, y0, Math.round(((gx + 1) * w) / cols) - x0, Math.round(((gy + 1) * h) / rows) - y0, [
        v,
        v,
        v,
      ]);
    }
  }
  return img;
}

/** Receipt-like strip: white paper with pseudo text lines of random length. */
function receipt(w: number, h: number, seed: number): RgbaImage {
  const r = rng(seed);
  const img = solid(w, h, [246, 244, 240]);
  for (let y = 10; y < h - 12; y += 14 + Math.floor(r() * 8)) {
    let x = 12;
    while (x < w - 20) {
      const word = 8 + Math.floor(r() * 40);
      if (x + word > w - 12) break;
      fillRectRgb(img, x, y, word, 6 + Math.floor(r() * 4), [40, 40, 45]);
      x += word + 6 + Math.floor(r() * 12);
    }
  }
  addNoise(img, 4, seed);
  return img;
}

describe("differenceHash", () => {
  it("is 16 hex chars and stable under noise, brightness and resizing", () => {
    const a = blocks(640, 480, 11);
    const h = differenceHash(a);
    expect(h).toMatch(/^[0-9a-f]{16}$/);
    const noisy = blocks(640, 480, 11);
    addNoise(noisy, 12, 5);
    const bright = blocks(640, 480, 11);
    for (let i = 0; i < bright.data.length; i += 4) {
      for (let c = 0; c < 3; c++) bright.data[i + c] = Math.min(255, bright.data[i + c]! + 20);
    }
    expect(hammingDistance(h, differenceHash(noisy))).toBeLessThanOrEqual(6);
    expect(hammingDistance(h, differenceHash(bright))).toBeLessThanOrEqual(6);
    expect(hammingDistance(h, differenceHash(resize(a, 213, 160)))).toBeLessThanOrEqual(6);
  });

  it("separates different images", () => {
    const d = hammingDistance(differenceHash(blocks(640, 480, 11)), differenceHash(blocks(640, 480, 99)));
    expect(d).toBeGreaterThan(16);
    expect(hammingDistance("ffffffffffffffff", "0000000000000000")).toBe(64);
  });
});

describe("stitchVertical", () => {
  it("reassembles overlapping receipt segments to the original height", () => {
    const full = receipt(360, 1100, 4);
    const segs = [crop(full, { x: 0, y: 0, width: 360, height: 460 }), crop(full, { x: 0, y: 340, width: 360, height: 460 }), crop(full, { x: 0, y: 690, width: 360, height: 410 })];
    const res = stitchVerticalDetailed(segs);
    expect(Math.abs(res.image.height - 1100)).toBeLessThanOrEqual(2);
    expect(Math.abs(res.overlaps[0]! - 120)).toBeLessThanOrEqual(2);
    expect(Math.abs(res.overlaps[1]! - 110)).toBeLessThanOrEqual(2);
    expect(res.scores.every((s) => s > 0.6)).toBe(true);
    // Content lines up: mean abs difference vs the original is small.
    let diff = 0;
    const n = Math.min(res.image.height, full.height) * full.width;
    for (let i = 0; i < n * 4; i += 4) diff += Math.abs(res.image.data[i]! - full.data[i]!);
    expect(diff / n).toBeLessThan(6);
    expect(stitchVertical(segs).height).toBe(res.image.height);
  });

  it("concatenates when segments do not overlap", () => {
    const res = stitchVerticalDetailed([receipt(300, 300, 1), receipt(300, 300, 2)]);
    expect(res.image.height).toBe(600);
    expect(res.overlaps[0]).toBe(0);
  });
});

/** Two-page spread with text lines and a shadowed gutter at `gx`. */
function spread(w: number, h: number, gx: number): RgbaImage {
  const img = solid(w, h, [240, 236, 228]);
  const r = rng(8);
  for (let y = 60; y < h - 60; y += 22) {
    for (const [x0, x1] of [
      [50, gx - 50],
      [gx + 50, w - 50],
    ] as const) {
      let x = x0;
      while (x < x1) {
        const word = 15 + Math.floor(r() * 45);
        if (x + word > x1) break;
        fillRectRgb(img, x, y, word, 9, [35, 35, 35]);
        x += word + 10;
      }
    }
  }
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const f = 1 - 0.45 * Math.exp(-(((x - gx) / 22) ** 2));
      const i = (y * w + x) * 4;
      for (let c = 0; c < 3; c++) img.data[i + c] = Math.round(img.data[i + c]! * f);
    }
  }
  addNoise(img, 3, 2);
  return img;
}

describe("book spreads", () => {
  it("finds the gutter and splits the spread", () => {
    const img = spread(1200, 800, 630);
    const g = findBookGutter(img);
    expect(Math.abs(g.x - 630)).toBeLessThanOrEqual(12);
    expect(g.confidence).toBeGreaterThan(0.3);
    const [left, right] = splitBookSpread(img);
    expect(left.width + right.width).toBe(1200);
    expect(Math.abs(left.width - 630)).toBeLessThanOrEqual(12);
    expect(left.height).toBe(800);
    const [l2, r2] = splitBookSpread(img, { gutterX: 500 });
    expect(l2.width).toBe(500);
    expect(r2.width).toBe(700);
  });

  it("removes fingers holding the page edge", () => {
    const paper: RGB = [242, 240, 234];
    const img = solid(800, 1000, paper);
    for (let y = 100; y < 900; y += 24) fillRectRgb(img, 200, y, 500, 9, [30, 30, 30]);
    const skin: RGB = [224, 172, 140];
    fillEllipse(img, 20, 420, 110, 30, skin);
    fillEllipse(img, 25, 490, 100, 28, [214, 160, 128]);
    addNoise(img, 3, 9);
    const det = detectFingers(img);
    expect(det.boxes.length).toBeGreaterThanOrEqual(1);
    const out = removeFingers(img);
    const fp = pixel(out, 60, 420);
    expect(luma(fp)).toBeGreaterThan(215);
    expect(Math.max(fp[0], fp[1], fp[2]) - Math.min(fp[0], fp[1], fp[2])).toBeLessThan(20);
    // Text far from the finger is untouched.
    expect(luma(pixel(out, 400, 104))).toBeLessThan(60);
    expect(out.width).toBe(800);
  });
});
