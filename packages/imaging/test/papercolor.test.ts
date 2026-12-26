/** The colour of blank paper under any light, and what is left of a page when it is taken away. */
import { describe, expect, it } from "vitest";
import { applyFilter, paperColor, type RgbaImage } from "../src/index.ts";
import { addNoise, fillRectRgb, type RGB, solid, texturedBackground } from "./helpers.ts";
import { meanLuma, meanRgb, type Pt, textBlock } from "./scan-pages.ts";

const W = 1000;
const H = 1300;
const BLUE: RGB = [205, 218, 240];
const HEAD = { x: 80, y: 420, w: 840, h: 90 };

type Light = (u: number, v: number) => RGB;

/** Print, a table head on pale blue, a lot of blank paper. */
function page(light: Light): { img: RgbaImage; print: Pt[] } {
  const img = solid(W, H, [255, 255, 255]);
  const print = textBlock(img, { x: 80, y: 80, w: 840, h: 300 }, { size: 26, width: 3, rgb: [30, 30, 34], seed: 31 });
  fillRectRgb(img, HEAD.x, HEAD.y, HEAD.w, HEAD.h, BLUE);
  print.push(...textBlock(img, { x: 80, y: 560, w: 840, h: 420 }, { size: 26, width: 3, rgb: [30, 30, 34], seed: 32 }));
  for (let y = 0, p = 0; y < H; y++) for (let x = 0; x < W; x++, p += 4) light(x / W, y / H).forEach((k, c) => (img.data[p + c] *= k));
  addNoise(img, 3, 33);
  return { img, print };
}

const LIGHTS: Record<string, Light> = {
  "pink paper": () => [0.97, 0.8, 0.82],
  "a warm lamp in a corner": (u, v) => [0.97 - 0.3 * u * v, 0.88 - 0.32 * u * v, 0.72 - 0.34 * u * v],
  // As far apart as the two get in one room: 0.94 blue on the left, 0.62 on the right.
  "a window and a lamp": (u) => [0.8 + 0.15 * u, 0.86 - 0.04 * u, 0.94 - 0.32 * u],
};

describe("paperColor", () => {
  for (const [name, light] of Object.entries(LIGHTS)) {
    it(`${name}: tells the paper everywhere, under print and coloured areas too`, () => {
      const { img, print } = page(light);
      const paper = paperColor(img)!;
      for (const u of [0.02, 0.3, 0.5, 0.7, 0.98]) for (const v of [0.02, 0.2, 0.36, 0.6, 0.98]) {
        const [seen, there] = [paper.at(u, v), light(u, v).map((k) => 255 * k)];
        seen.forEach((c, k) => expect(Math.abs(c - there[k]), `${u}, ${v}: ${seen.map(Math.round)}, not ${there.map(Math.round)}`).toBeLessThan(9));
      }
      const white = paper.onWhite();
      for (const box of [{ x: 10, y: 20, w: 40, h: 40 }, { x: W - 50, y: 20, w: 40, h: 40 }, { x: 10, y: H - 60, w: 40, h: 40 }, { x: W - 50, y: H - 60, w: 40, h: 40 }]) {
        expect(Math.min(...meanRgb(white, box)), JSON.stringify(box)).toBeGreaterThan(247);
      }
      for (const x of [HEAD.x + 40, 480, HEAD.x + HEAD.w - 80]) {
        meanRgb(white, { x, y: HEAD.y + 20, w: 40, h: 40 }).forEach((c, k) => expect(Math.abs(c - BLUE[k]), `head at ${x}`).toBeLessThan(9));
      }
      expect(meanLuma(white, print)).toBeLessThan(60);
    });
  }

  it("has nothing to say about a picture that is no page", () => {
    expect(paperColor(texturedBackground(900, 700, 5, [120, 90, 60], 60))).toBeNull();
  });

  it("the default look leaves no yellow at the lamp's side, and the printed colour stays", () => {
    const { img } = page(LIGHTS["a window and a lamp"]);
    const o = applyFilter(img, "clear");
    for (const x of [8, 480, W - 48]) for (const y of [1040, 1200]) {
      expect(Math.min(...meanRgb(o, { x, y, w: 40, h: 40 })), `${x}, ${y}`).toBeGreaterThan(250);
    }
    for (const x of [HEAD.x + 40, HEAD.x + HEAD.w - 80]) {
      const [r, , b] = meanRgb(o, { x, y: HEAD.y + 20, w: 40, h: 40 });
      expect(b - r, `head at ${x}`).toBeGreaterThan(18);
    }
  });
});
