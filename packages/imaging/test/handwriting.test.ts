import { describe, expect, it } from "vitest";
import { applyBrush, removeHandwriting, removeSignatureBackground, type RgbaImage } from "../src/index.ts";
import { addNoise, drawPolyline, fillRectRgb, luma, pixel, rng, solid, type RGB } from "./helpers.ts";

const PAPER: RGB = [244, 242, 236];
const BLUE: RGB = [35, 60, 190];
const RED: RGB = [205, 35, 40];

/** Worksheet: printed black text, blue handwritten answers, red grading marks. */
function worksheet(): RgbaImage {
  const img = solid(800, 1000, PAPER);
  const r = rng(3);
  for (let y = 80; y < 940; y += 60) {
    let x = 60;
    while (x < 700) {
      const word = 20 + Math.floor(r() * 50);
      fillRectRgb(img, x, y, word, 12, [25, 25, 25]);
      x += word + 14;
    }
  }
  for (let k = 0; k < 6; k++) {
    const y0 = 120 + k * 120;
    const pts = Array.from({ length: 30 }, (_, i) => ({ x: 120 + i * 18, y: y0 + Math.sin(i * 1.7 + k) * 9 }));
    drawPolyline(img, pts, 3, BLUE);
  }
  drawPolyline(img, [{ x: 700, y: 160 }, { x: 720, y: 185 }, { x: 760, y: 120 }], 4, RED);
  drawPolyline(img, [{ x: 690, y: 400 }, { x: 712, y: 428 }, { x: 755, y: 365 }], 4, RED);
  addNoise(img, 3, 4);
  return img;
}

const chroma = (p: readonly number[]): number => Math.max(p[0]!, p[1]!, p[2]!) - Math.min(p[0]!, p[1]!, p[2]!);

describe("removeHandwriting", () => {
  const img = worksheet();
  const bluePt = { x: 120 + 10 * 18, y: Math.round(120 + Math.sin(10 * 1.7) * 9) };
  const redPt = { x: 710, y: 172 };
  const printPt = { x: 62, y: 86 };

  it("mode all: removes blue and red, keeps black print", () => {
    const { image, mask } = removeHandwriting(img, { mode: "all" });
    const b = pixel(image, bluePt.x, bluePt.y);
    expect(luma(b)).toBeGreaterThan(215);
    expect(chroma(b)).toBeLessThan(25);
    expect(luma(pixel(image, redPt.x, redPt.y))).toBeGreaterThan(215);
    expect(luma(pixel(image, printPt.x, printPt.y))).toBeLessThan(70);
    expect(mask[bluePt.y * img.width + bluePt.x]).toBe(255);
    expect(mask[printPt.y * img.width + printPt.x]).toBe(0);
  });

  it("mode answers_only: keeps red grading marks", () => {
    const { image, mask } = removeHandwriting(img, { mode: "answers_only" });
    expect(luma(pixel(image, bluePt.x, bluePt.y))).toBeGreaterThan(215);
    const red = pixel(image, redPt.x, redPt.y);
    expect(red[0] - red[1]).toBeGreaterThan(100);
    expect(mask[redPt.y * img.width + redPt.x]).toBe(0);
    expect(luma(pixel(image, printPt.x, printPt.y))).toBeLessThan(70);
  });

  it("applyBrush restores and erases", () => {
    const { image, mask } = removeHandwriting(img, { mode: "all" });
    const out = applyBrush(img, image, [
      { points: [{ x: bluePt.x - 4, y: bluePt.y }, { x: bluePt.x + 4, y: bluePt.y }], radius: 8, action: "restore" },
      { points: [{ x: printPt.x + 5, y: printPt.y }], radius: 10, action: "erase" },
    ], { mask });
    expect(luma(pixel(out, bluePt.x, bluePt.y))).toBeLessThan(150);
    expect(luma(pixel(out, printPt.x + 5, printPt.y))).toBeGreaterThan(215);
    // Pixels outside both brushes are the cleaned result.
    expect(pixel(out, 400, 600)).toEqual(pixel(image, 400, 600));
  });
});

describe("removeSignatureBackground", () => {
  function signature(): RgbaImage {
    const img = solid(500, 220, [236, 230, 218]);
    for (let y = 0; y < 220; y++) {
      for (let x = 0; x < 500; x++) {
        const i = (y * 500 + x) * 4;
        const f = 1 - 0.12 * (x / 500);
        for (let c = 0; c < 3; c++) img.data[i + c] = Math.round(img.data[i + c]! * f);
      }
    }
    const pts = Array.from({ length: 60 }, (_, i) => ({ x: 60 + i * 6.5, y: 110 + Math.sin(i * 0.45) * 45 }));
    drawPolyline(img, pts, 5, [25, 35, 95]);
    drawPolyline(img, [{ x: 70, y: 170 }, { x: 430, y: 160 }], 3, [25, 35, 95]);
    addNoise(img, 4, 6);
    return img;
  }

  it("makes paper transparent with soft, uniformly colored ink", () => {
    const out = removeSignatureBackground(signature());
    expect([out.width, out.height]).toEqual([500, 220]);
    expect(out.data[(5 * 500 + 5) * 4 + 3]).toBe(0);
    expect(out.data[(210 * 500 + 480) * 4 + 3]).toBe(0);
    const core = (Math.round(110 + Math.sin(10 * 0.45) * 45) * 500 + 60 + 65) * 4;
    expect(out.data[core + 3]).toBe(255);
    let soft = 0;
    let opaque = 0;
    const colors = new Set<string>();
    for (let i = 0; i < out.data.length; i += 4) {
      const a = out.data[i + 3]!;
      if (a > 0 && a < 255) soft++;
      if (a === 255) opaque++;
      if (a > 0) colors.add(`${out.data[i]},${out.data[i + 1]},${out.data[i + 2]}`);
    }
    expect(soft).toBeGreaterThan(100);
    expect(opaque).toBeGreaterThan(1000);
    expect(colors.size).toBe(1);
    const [rgb] = [...colors];
    const [r, g, b] = rgb!.split(",").map(Number) as [number, number, number];
    expect(b).toBeGreaterThan(r); // keeps the blue-black hue
    expect(luma([r, g, b])).toBeLessThanOrEqual(80);
  });

  it("trims to the signature with padding and honors inkColor", () => {
    const out = removeSignatureBackground(signature(), { trim: true, padding: 8, inkColor: [0, 0, 0] });
    expect(out.width).toBeGreaterThan(360);
    expect(out.width).toBeLessThan(420);
    expect(out.height).toBeLessThan(140);
    const i = out.data.findIndex((v, k) => k % 4 === 3 && v === 255);
    expect([out.data[i - 3], out.data[i - 2], out.data[i - 1]]).toEqual([0, 0, 0]);
  });
});
