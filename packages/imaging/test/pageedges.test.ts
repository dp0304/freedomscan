import { describe, expect, it } from "vitest";
import { coverEdges, flattenPage, type PageEdges, pageEdges, type Quad, resize, type RgbaImage, warpPerspective } from "../src/index.ts";
import { blurImage, fillRectRgb, luma, pixel, type RGB, rng, solid, texturedBackground } from "./helpers.ts";
import { glyph } from "./modes-synth.ts";

const [W, H] = [1000, 1300];
/** The outline somebody finds, or draws: the four corners of the sheet, joined by straight lines. */
const [LEFT, TOP, RIGHT, BOTTOM] = [110, 120, 890, 1180];
const QUAD: Quad = [{ x: LEFT, y: TOP }, { x: RIGHT, y: TOP }, { x: RIGHT, y: BOTTOM }, { x: LEFT, y: BOTTOM }];
const PAPER: RGB = [238, 235, 228];
/** How far the paper really stays behind that line, side by side (top, right, bottom, left), t from 0 to 1. */
type Gap = (t: number) => number;
const none: Gap = () => 0;

const wood = (): RgbaImage => texturedBackground(W, H, 5, [122, 86, 54], 22);

function sheetOn(table: RgbaImage, gaps: readonly [Gap, Gap, Gap, Gap], print: (page: RgbaImage) => void = lines(190, 810)): RgbaImage {
  const page = solid(W, H, PAPER);
  print(page);
  const out: RgbaImage = { width: W, height: H, data: new Uint8ClampedArray(table.data) };
  for (let y = TOP; y < BOTTOM; y++) {
    for (let x = LEFT; x < RIGHT; x++) {
      const [u, v] = [(x - LEFT) / (RIGHT - LEFT), (y - TOP) / (BOTTOM - TOP)];
      if (y - TOP < gaps[0](u) || RIGHT - x <= gaps[1](v) || BOTTOM - y <= gaps[2](u) || x - LEFT < gaps[3](v)) continue;
      const p = 4 * (y * W + x);
      out.data.set(page.data.subarray(p, p + 3), p);
    }
  }
  return blurImage(out, 1);
}

/** Lines of set text from one x to another. */
const lines = (from: number, to: number, first = 230) => (page: RgbaImage): void => {
  const r = rng(3);
  for (let y = first; y < 1080; y += 42) {
    for (let x = from; x + 14 <= to; x += 16) if (r() > 0.14) glyph(page, null, x, y, 15, 20, Math.floor(r() * 1e6), 2.4, [40, 40, 46]);
  }
};

const cut = (photo: RgbaImage): RgbaImage => warpPerspective(photo, QUAD, { trim: true });
/** The darkest spot (over 3 × 3 pixels) in the margins of a page: all of it is paper. */
function darkest(page: RgbaImage, margin = 55): number {
  let worst = 255;
  for (let y = 1; y < page.height - 1; y++) {
    for (let x = 1; x < page.width - 1; x++) {
      if (x > margin && x < page.width - margin && y > margin && y < page.height - margin) continue;
      let l = 0;
      for (let k = 0; k < 9; k++) l += luma(pixel(page, x + (k % 3) - 1, y + ((k / 3) | 0) - 1)) / 9;
      worst = Math.min(worst, l);
    }
  }
  return worst;
}

const curled: Gap = (t) => 34 * Math.max(0, 1 - t / 0.35) ** 2;
const hollow: Gap = (t) => 26 * Math.sin(Math.PI * t);

describe("pageEdges and coverEdges", () => {
  it("covers the table beside paper that bows, curls and is torn, and nothing else", () => {
    const photo = sheetOn(wood(), [hollow, curled, none, (t) => (t > 0.4 && t < 0.62 ? 15 + 4 * Math.sin(90 * t) : 0)]);
    const page = cut(photo);
    expect(darkest(page)).toBeLessThan(110);
    const edges = pageEdges(page, photo, QUAD) as PageEdges;
    expect(edges.map((side) => side !== null)).toEqual([true, true, false, true]);
    // as deep as the paper stays behind, in thousandths of the page
    expect(Math.max(...(edges[0] as number[]))).toBeGreaterThan(22);
    expect(Math.max(...(edges[0] as number[]))).toBeLessThan(31);
    expect((edges[1] as number[]).slice(80).every((v) => v === 0)).toBe(true);
    const clean = coverEdges(page, edges);
    expect(darkest(clean)).toBeGreaterThan(190);
    // the print, and the side that was fine, are as they were
    const same = (x: number, y: number): boolean => pixel(clean, x, y).join() === pixel(page, x, y).join();
    for (let y = 60; y < page.height; y += 3) for (let x = 60; x < page.width - 60; x += 3) if (!same(x, y)) throw new Error(`changed at ${x}, ${y}`);
  });

  it("finds nothing on a flat sheet, nor where the page is the whole picture", () => {
    const photo = sheetOn(wood(), [none, none, none, none]);
    expect(pageEdges(cut(photo), photo, QUAD)).toBeNull();
    const bowed = cut(sheetOn(wood(), [hollow, none, none, none]));
    const frame: Quad = [{ x: 0, y: 0 }, { x: bowed.width, y: 0 }, { x: bowed.width, y: bowed.height }, { x: 0, y: bowed.height }];
    expect(pageEdges(bowed, bowed, frame)).toBeNull();
  });

  it("leaves what is printed at the edge of the page", () => {
    const band = (colour: RGB) => (page: RgbaImage): void => {
      lines(190, 810)(page);
      fillRectRgb(page, LEFT, TOP, RIGHT - LEFT, 46, colour);
    };
    const ink: RGB = [70, 72, 78];
    for (const [name, photo] of [
      ["a band of colour on wood", sheetOn(wood(), [none, none, none, none], band([32, 62, 142]))],
      ["a band just as the table", sheetOn(solid(W, H, ink), [none, none, none, none], band(ink))],
      ["a frame close to the edge, on black", sheetOn(solid(W, H, [30, 30, 33]), [none, none, none, none], (page) => {
        lines(190, 810)(page);
        for (const [x, y, w, h] of [[122, 132, 756, 6], [122, 1162, 756, 6], [122, 132, 6, 1036], [872, 132, 6, 1036]]) fillRectRgb(page, x, y, w, h, [28, 28, 32]);
      })],
      ["lines that run off the page", sheetOn(solid(W, H, [34, 33, 36]), [none, none, none, none], lines(190, 1000))],
    ] as const) expect(pageEdges(cut(photo), photo, QUAD), name).toBeNull();
  });

  it("does not take a shadow on the paper for the table", () => {
    const table = solid(W, H, [86, 84, 82]);
    const photo = sheetOn(table, [none, none, none, none]);
    for (let y = TOP; y < BOTTOM; y++) {
      for (let x = LEFT; x < RIGHT; x++) for (let q = 0; q < 3; q++) photo.data[4 * (y * W + x) + q] *= 1 - 0.55 * Math.exp(-(x - LEFT) / 40);
    }
    expect(pageEdges(cut(photo), photo, QUAD)).toBeNull();
  });

  it("covers the same places on the page at another size", () => {
    const photo = sheetOn(wood(), [none, curled, hollow, none]);
    const page = cut(photo);
    const edges = pageEdges(page, photo, QUAD) as PageEdges;
    const large = coverEdges(resize(page, 2 * page.width, 2 * page.height), edges);
    const [small, back] = [coverEdges(page, edges), resize(large, page.width, page.height)];
    expect(darkest(large, 110)).toBeGreaterThan(205);
    let off = 0;
    for (let i = 0; i < small.data.length; i++) off += Math.abs(small.data[i] - back.data[i]) / small.data.length;
    expect(off).toBeLessThan(1);
    // what is kept with a page is small, and survives being written down
    expect(JSON.parse(JSON.stringify(edges))).toEqual(edges);
    expect(JSON.stringify(edges).length).toBeLessThan(1600);
  });

  it("is drawn by flattenPage, which tells the bend from the page as it was", () => {
    const page = cut(sheetOn(wood(), [none, none, none, none]));
    const pixels = solid(page.width, page.height, PAPER);
    expect(flattenPage(page, { pixels }).image).toBe(pixels);
    expect(() => flattenPage(page, { pixels: solid(10, 10, PAPER) })).toThrow(RangeError);
  });
});
