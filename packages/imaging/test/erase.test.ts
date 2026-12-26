import { describe, expect, it } from "vitest";
import { cloneImage, erase, eraseMask, inpaint, type RgbaImage } from "../src/index.ts";
import { addNoise, fillEllipse, fillRectRgb, solid } from "./helpers.ts";
import { shadePage, textBlock } from "./scan-pages.ts";

const W = 1600;
const H = 2200;
/** Lines of a table: x and y of the borders. */
const XS = [200, 700, 1300];
const YS = [400, 520, 640, 760];
/** A divider within one row only. */
const SHORT = { x: 1000, y: 640, h: 120 };

/** A shaded, noisy page with a table and ruled lines; `draw` adds more before the light and noise. */
function page(draw?: (img: RgbaImage) => void): RgbaImage {
  const img = solid(W, H, [240, 238, 230]);
  for (const x of XS) fillRectRgb(img, x, YS[0], 3, YS[3] - YS[0] + 3, [60, 60, 64]);
  for (const y of YS) fillRectRgb(img, XS[0], y, XS[2] - XS[0] + 3, 3, [60, 60, 64]);
  fillRectRgb(img, SHORT.x, SHORT.y, 3, SHORT.h, [60, 60, 64]);
  for (let y = 1000; y < 1500; y += 80) fillRectRgb(img, 100, y, 1400, 2, [150, 180, 215]);
  draw?.(img);
  shadePage(img);
  addNoise(img, 5, 11);
  return img;
}
/** Mean and largest smoothed (5 × 5) difference of two images in a box. */
function difference(a: RgbaImage, b: RgbaImage, box: { x: number; y: number; w: number; h: number }): { mean: number; max: number } {
  let sum = 0;
  let n = 0;
  let max = 0;
  for (let y = box.y; y + 5 <= box.y + box.h; y += 3) {
    for (let x = box.x; x + 5 <= box.x + box.w; x += 3) {
      let d = 0;
      for (let v = 0; v < 5; v++) for (let u = 0; u < 5; u++) d += a.data[((y + v) * W + x + u) * 4 + 1] - b.data[((y + v) * W + x + u) * 4 + 1];
      d = Math.abs(d / 25);
      sum += d;
      n++;
      max = Math.max(max, d);
    }
  }
  return { mean: sum / n, max };
}

describe("erase", () => {
  const clean = page();

  it("takes the brushed text; table borders, rules, light and grain go on", () => {
    const written = page((img) => {
      textBlock(img, { x: 230, y: 425, w: 440, h: 70 }, { size: 40, width: 5, rgb: [30, 30, 36], seed: 3 });
      textBlock(img, { x: 730, y: 545, w: 540, h: 70 }, { size: 40, width: 5, rgb: [30, 30, 36], seed: 4 });
      textBlock(img, { x: 730, y: 665, w: 560, h: 70 }, { size: 40, width: 5, rgb: [30, 30, 36], seed: 8 }); // across the short divider
      textBlock(img, { x: 140, y: 1060, w: 1300, h: 70 }, { size: 60, width: 5, rgb: [35, 60, 160], seed: 5 }); // over two rules
    });
    const before = cloneImage(written);
    const strokes = [
      { radius: 45, points: [{ x: 240, y: 460 }, { x: 660, y: 460 }] },
      { radius: 60, points: [{ x: 140, y: 1090 }, { x: 1450, y: 1095 }] },
    ];
    const { image, mask, bounds } = erase(written, { strokes });
    expect(written.data).toEqual(before.data);
    // as if nothing had ever been written there …
    for (const box of [{ x: 180, y: 380, w: 540, h: 130 }, { x: 100, y: 990, w: 1400, h: 200 }]) {
      const d = difference(image, clean, box);
      expect(d.mean).toBeLessThan(2);
      expect(d.max).toBeLessThan(16);
    }
    // … while the text in the next cell is untouched
    expect(difference(image, written, { x: 720, y: 530, w: 560, h: 100 }).max).toBe(0);
    expect(mask.length).toBe(W * H);
    expect(bounds!.y).toBeGreaterThan(380);
    // a box over several cells clears them and leaves the grid
    const cleared = erase(written, { boxes: [{ x: 210, y: 408, width: 1080, height: 344 }] }).image;
    const d = difference(cleared, clean, { x: 190, y: 390, w: 1120, h: 380 });
    expect(d.mean).toBeLessThan(2);
    expect(d.max).toBeLessThan(16);
  });

  it("a tap on a stamp takes the stamp, not the print under it", () => {
    const print = (img: RgbaImage) => textBlock(img, { x: 500, y: 1700, w: 700, h: 200 }, { size: 40, width: 5, rgb: [30, 30, 36], seed: 6 });
    const plain = page((img) => void print(img));
    const stamped = page((img) => {
      for (let y = 1640; y < 1960; y++) {
        for (let x = 700; x < 1020; x++) {
          const r = Math.hypot(x - 860, y - 1800);
          if (r < 150 && r > 138) fillRectRgb(img, x, y, 1, 1, [205, 50, 50]);
        }
      }
      fillEllipse(img, 860, 1800, 34, 34, [205, 50, 50]);
      print(img);
    });
    const at = { tap: { x: 860, y: 1800 } };
    const { image } = erase(stamped, at);
    const d = difference(image, plain, { x: 480, y: 1640, w: 740, h: 320 });
    expect(d.mean).toBeLessThan(3);
    expect(d.max).toBeLessThan(60); // (soft edges of the letters it crossed)
    expect(eraseMask(stamped, { tap: { x: 300, y: 1360 } }).includes(255)).toBe(false); // blank paper: nothing
  });
});

describe("inpaint", () => {
  it("documents: lines are carried through a blot, corners and T-junctions close", () => {
    const clean = page();
    const blotted = cloneImage(clean);
    const mask = new Uint8Array(W * H);
    for (const [cx, cy, r] of [[701, 521, 60], [201, 401, 50], [800, 1240, 110]]) {
      for (let y = cy - r; y <= cy + r; y++) for (let x = cx - r; x <= cx + r; x++) if (Math.hypot(x - cx, y - cy) <= r) mask[y * W + x] = 255;
      fillEllipse(blotted, cx, cy, r - 2, r - 2, [90, 60, 30]);
    }
    const out = inpaint(blotted, mask);
    for (const [cx, cy, r] of [[701, 521, 60], [201, 401, 50], [800, 1240, 110]]) {
      const d = difference(out, clean, { x: cx - r, y: cy - r, w: 2 * r, h: 2 * r });
      expect(d.mean, `${cx},${cy}`).toBeLessThan(2.5);
      expect(d.max, `${cx},${cy}`).toBeLessThan(40);
    }
  });

  it("photos: structure and texture go on", () => {
    // a horizon, a fence and noise: the hole covers all three
    const scene = (): RgbaImage => {
      const img = solid(900, 700, [120, 170, 220]);
      for (let y = 300; y < 700; y++) for (let x = 0; x < 900; x++) fillRectRgb(img, x, y, 1, 1, [70 + ((x * 7 + y * 13) % 23), 130 + ((x * 5 + y * 3) % 31), 60]);
      for (let x = 0; x < 900; x += 60) fillRectRgb(img, x, 340, 14, 200, [110, 70, 40]);
      addNoise(img, 4, 2);
      return img;
    };
    const img = scene();
    const mask = new Uint8Array(900 * 700);
    for (let y = 250; y < 450; y++) for (let x = 400; x < 520; x++) mask[y * 900 + x] = 255;
    const hidden = cloneImage(img);
    fillRectRgb(hidden, 400, 250, 120, 200, [255, 0, 255]);
    const out = inpaint(hidden, mask, { mode: "photo" });
    const mean = (x: number, y: number, w: number, h: number, c: number) => {
      let s = 0;
      for (let v = y; v < y + h; v++) for (let u = x; u < x + w; u++) s += out.data[(v * 900 + u) * 4 + c];
      return s / (w * h);
    };
    expect(mean(420, 255, 80, 35, 2)).toBeGreaterThan(200); // sky above the horizon
    expect(mean(420, 308, 80, 24, 1)).toBeGreaterThan(125); // grass below
    expect(mean(420, 308, 80, 24, 2)).toBeLessThan(80);
    expect(mean(424, 380, 6, 60, 0)).toBeGreaterThan(95); // the fence post at x = 420 … 433
  });
});
