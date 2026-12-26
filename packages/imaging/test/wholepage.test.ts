/** Pictures that are the page already: a table, a portrait or a framed block on it is no outline. */
import { describe, expect, it } from "vitest";
import { detectDocument, resize, type Point, type RgbaImage } from "../src/index.ts";
import { addNoise, blurImage, drawSegment, fillPolygon, fillRectRgb, maxCornerError, quadPoint, rotatePts, solid, texturedBackground, type RGB } from "./helpers.ts";

const PAPER: RGB = [247, 246, 243];
const INK: RGB = [40, 40, 46];

/** Rows of print: short strokes like letters, in words. */
function print(img: RgbaImage, x0: number, y0: number, x1: number, y1: number, step = 26): void {
  for (let y = y0, row = 0; y < y1; y += step, row++) {
    for (let x = x0, i = 0; x < x1 - 8; x += (i++ + row) % 6 === 5 ? 20 : 11) {
      fillRectRgb(img, x, y, 2, 11, INK);
      fillRectRgb(img, x, y + ((i * 7 + row) % 3) * 4, 7, 2, INK);
    }
  }
}

/** A finished A4 page with a dark-headed, striped table in the middle of its text. */
function pageWithTable(): RgbaImage {
  const img = solid(850, 1200, PAPER);
  print(img, 90, 90, 760, 330);
  for (let i = 0; i < 9; i++) fillRectRgb(img, 90, 380 + i * 34, 670, 34, i === 0 ? [44, 62, 100] : i % 2 ? [255, 255, 255] : [206, 214, 230]);
  print(img, 90, 760, 760, 1090);
  return img;
}

describe("a picture that is the page already", () => {
  it("is taken as it is, not cut to the table on it", () => {
    const img = pageWithTable();
    const found = detectDocument(img, { whole: true });
    expect(found).toMatchObject({ whole: true, reliable: true });
    expect(maxCornerError(found!.quad, [{ x: 0, y: 0 }, { x: 850, y: 0 }, { x: 850, y: 1200 }, { x: 0, y: 1200 }])).toBe(0);
    // A camera that sees this has no page in front of it yet.
    expect(detectDocument(img)).toBeNull();
  });

  it("also from a scanner: a little askew, with grain, and darker to one side", () => {
    const img = pageWithTable();
    for (let y = 0; y < img.height; y++) for (let x = 0; x < img.width; x++) for (let c = 0; c < 3; c++) img.data[(y * img.width + x) * 4 + c] *= 1 - 0.14 * (x / img.width);
    addNoise(img, 7);
    expect(detectDocument(blurImage(img, 1), { whole: true })?.whole).toBe(true);
  });

  it("a page of text without any outline is a page, too", () => {
    const img = solid(850, 1200, PAPER);
    print(img, 80, 80, 770, 1100);
    expect(detectDocument(img, { whole: true })?.whole).toBe(true);
    expect(detectDocument(img)).toBeNull();
  });

  it("an ID card with round corners keeps more than its portrait", () => {
    const img = solid(1011, 638, [232, 238, 246]);
    print(img, 380, 90, 940, 420, 48);
    print(img, 60, 500, 940, 600, 40);
    fillRectRgb(img, 60, 90, 250, 330, [120, 104, 96]);
    for (const [cx, cy] of [[0, 0], [1011, 0], [1011, 638], [0, 638]] as const) {
      const edge = 40;
      for (let y = Math.max(0, cy - edge); y < Math.min(638, cy + edge); y++) {
        for (let x = Math.max(0, cx - edge); x < Math.min(1011, cx + edge); x++) {
          const [dx, dy] = [edge - Math.abs(x + 0.5 - cx), edge - Math.abs(y + 0.5 - cy)];
          if (Math.hypot(dx, dy) > edge) img.data.set([20, 20, 22, 255], (y * 1011 + x) * 4);
        }
      }
    }
    expect(detectDocument(img, { whole: true, expect: "card" })?.whole).toBe(true);
  });
});

describe("a page on a table is still cut out", () => {
  const W = 900;
  const H = 1200;
  /** A printed page lying on `bg`, a pen beside it. */
  function scene(bg: RgbaImage, quad: Point[]): RgbaImage {
    const shade = quad.map((p) => ({ x: p.x + 5, y: p.y + 6 }));
    fillPolygon(bg, shade, [186, 184, 180]);
    fillPolygon(bg, quad, PAPER);
    for (let v = 0.08; v < 0.93; v += 0.028) for (let u = 0.09; u < 0.88; u += 0.05) drawSegment(bg, quadPoint(quad, u, v), quadPoint(quad, u + 0.034, v), 4, INK);
    drawSegment(bg, { x: 862, y: 300 }, { x: 848, y: 760 }, 16, [30, 60, 150]);
    return blurImage(bg, 1);
  }

  it("on a plain white desk with a pen beside it", () => {
    const quad = rotatePts([{ x: 130, y: 140 }, { x: 790, y: 150 }, { x: 805, y: 1060 }, { x: 115, y: 1050 }], 460, 600, 2);
    const found = detectDocument(scene(solid(W, H, [226, 225, 222]), quad), { whole: true });
    expect(found?.whole).toBeUndefined();
    expect(maxCornerError(found!.quad, quad)).toBeLessThan(14);
  });

  it("straight from above on a dark table", () => {
    const quad = [{ x: 120, y: 130 }, { x: 780, y: 130 }, { x: 780, y: 1063 }, { x: 120, y: 1063 }];
    const found = detectDocument(scene(texturedBackground(W, H, 4), quad), { whole: true });
    expect(found?.whole).toBeUndefined();
    expect(maxCornerError(found!.quad, quad)).toBeLessThan(14);
  });

  it("the answer doesn't depend on the size of the picture", () => {
    const large = resize(pageWithTable(), 1700, 2400);
    expect(detectDocument(large, { whole: true })?.whole).toBe(true);
    expect(detectDocument(resize(pageWithTable(), 425, 600), { whole: true })?.whole).toBe(true);
  });
});
