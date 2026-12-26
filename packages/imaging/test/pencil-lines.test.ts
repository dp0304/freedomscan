/** What is written on a page and what is printed on it, where one stroke alone doesn't say. */
import { describe, expect, it } from "vitest";
import { cleanExamPaper, type RgbaImage, removeHandwriting } from "../src/index.ts";
import { addNoise, fillRectRgb, type RGB, solid } from "./helpers.ts";
import { glyph, scribble } from "./modes-synth.ts";
import { textBlock } from "./scan-pages.ts";

const W = 1130;
const H = 1600;
const PAPER: RGB = [236, 230, 216];
const INK: RGB = [48, 47, 46];
const PENCIL: RGB = [142, 140, 134];

/** Pixels that are clearly darker in `with` than in `without`. */
function drawn(before: RgbaImage, after: RgbaImage): number[] {
  const out: number[] = [];
  for (let i = 0; i < W * H; i++) if (before.data[i * 4 + 1] - after.data[i * 4 + 1] > 40) out.push(i);
  return out;
}
const copy = (img: RgbaImage): RgbaImage => ({ ...img, data: new Uint8ClampedArray(img.data) });
const share = (mask: Uint8Array, at: readonly number[]): number => at.filter((i) => mask[i]).length / at.length;
/** Draws on the page and tells which pixels that were. */
function layer(img: RgbaImage, draw: () => void): number[] {
  const before = copy(img);
  draw();
  return drawn(before, img);
}

describe("pencil and print by line", () => {
  it("takes the pencil off a sheet that is mostly pencil, and leaves gray print and dotted lines", () => {
    const img = solid(W, H, PAPER);
    const print = layer(img, () => textBlock(img, { x: 90, y: 90, w: 940, h: 150 }, { size: 24, width: 3, rgb: INK, seed: 1 }));
    const gray = layer(img, () => textBlock(img, { x: 90, y: 270, w: 700, h: 22 }, { size: 20, width: 2, rgb: [112, 111, 108], seed: 2 }));
    const dots = layer(img, () => {
      for (const y of [560, 700, 840, 980, 1120, 1260]) for (let x = 90; x < 1030; x += 7) fillRectRgb(img, x, y, 3, 2, [104, 103, 100]);
    });
    const pencil = layer(img, () => {
      for (let k = 0; k < 6; k++) scribble(img, null, 110, 505 + 140 * k, 26, 34, 3, PENCIL, 40 + k);
    });
    addNoise(img, 3, 5);
    const { mask, image } = cleanExamPaper(img);
    expect(share(mask, print)).toBeLessThan(0.002);
    expect(share(mask, gray)).toBeLessThan(0.02);
    expect(share(mask, dots)).toBeLessThan(0.05);
    expect(share(mask, pencil)).toBeGreaterThan(0.85);
    const luma = (at: readonly number[]) => at.reduce((t, i) => t + image.data[i * 4 + 1], 0) / at.length;
    expect(luma(gray)).toBeLessThan(170);
    expect(luma(pencil)).toBeGreaterThan(225);
  });

  it("print stays on both sides of a hard shadow", () => {
    const img = solid(W, H, PAPER);
    const print = layer(img, () => textBlock(img, { x: 90, y: 100, w: 950, h: 1300 }, { size: 24, width: 3, rgb: INK, seed: 3 }));
    for (let y = 0, p = 0; y < H; y++)
      for (let x = 0; x < W; x++, p += 4) {
        const t = Math.min(1, Math.max(0, (x + 0.25 * y - 620) / 26));
        for (const [c, dim] of [0.42, 0.46, 0.54].entries()) img.data[p + c] *= dim + (1 - dim) * t;
      }
    addNoise(img, 3, 6);
    expect(share(removeHandwriting(img, { mode: "all" }).mask, print)).toBeLessThan(0.01);
  });
});

describe("forms printed in a colour", () => {
  const BROWN: RGB = [158, 84, 44];
  const BLUE: RGB = [44, 62, 168];
  const frame = (img: RgbaImage, rgb: RGB) => {
    for (let k = 0; k <= 8; k++) fillRectRgb(img, 80, 200 + 120 * k, 970, 3, rgb);
    for (const x of [80, 300, 700, 1047]) fillRectRgb(img, x, 200, 3, 963, rgb);
  };

  it("lines and labels stay, the pen on them goes", () => {
    const img = solid(W, H, [244, 242, 238]);
    const form = layer(img, () => {
      frame(img, BROWN);
      for (let k = 0; k < 8; k++) for (let j = 0; j < 7; j++) glyph(img, null, 100 + 26 * j, 245 + 120 * k, 22, 22, 20 + 8 * k + j, 3, BROWN);
    });
    const pen = layer(img, () => {
      for (let k = 0; k < 8; k += 2) scribble(img, null, 330, 235 + 120 * k, 8, 40, 4, BLUE, 60 + k);
    });
    addNoise(img, 3, 8);
    const { mask } = removeHandwriting(img, { mode: "all" });
    expect(share(mask, form)).toBeLessThan(0.02);
    expect(share(mask, pen)).toBeGreaterThan(0.95);
  });

  it("ruled paper is no form: what is written on it in the colour of its lines goes", () => {
    const img = solid(W, H, [246, 245, 240]);
    for (let k = 0; k < 16; k++) fillRectRgb(img, 40, 200 + 80 * k, 1050, 2, [96, 112, 190]);
    const pen = layer(img, () => {
      for (let k = 0; k < 14; k++) scribble(img, null, 90, 224 + 80 * k, 20, 40, 4, BLUE, 80 + k);
    });
    addNoise(img, 3, 9);
    expect(share(removeHandwriting(img, { mode: "all" }).mask, pen)).toBeGreaterThan(0.95);
  });
});
