/**
 * Photos that have been taken (`whole`): what real paper does and drawn paper did not (docs/qa/real-photos.md). It curls, somebody's
 * shadow lies over half of it, it runs out of the picture. Drawn here again, as simply as shows the fault.
 */
import { describe, expect, it } from "vitest";
import { applyFilter, detectDocument, type Point, type RgbaImage } from "../src/index.ts";
import { addNoise, blurImage, drawSegment, fillPolygon, fillRectRgb, maxCornerError, quadPoint, solid, texturedBackground, type RGB } from "./helpers.ts";
import { meanRgb, textBlock } from "./scan-pages.ts";

const [W, H] = [640, 860];
const DIAGONAL = Math.hypot(W, H);

/** The outline of a sheet with bowed sides: how far the middle of each (top, right, bottom, left) bulges out, in pixels. */
function bowed(q: readonly Point[], bows: readonly number[]): Point[] {
  const c = quadPoint(q, 0.5, 0.5);
  return q.flatMap((a, i) => {
    const b = q[(i + 1) % 4];
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    let [nx, ny] = [(b.y - a.y) / len, (a.x - b.x) / len];
    if ((a.x - c.x) * nx + (a.y - c.y) * ny < 0) [nx, ny] = [-nx, -ny];
    return Array.from({ length: 24 }, (_, k) => {
      const t = k / 24;
      const d = bows[i] * 4 * t * (1 - t);
      return { x: a.x + (b.x - a.x) * t + nx * d, y: a.y + (b.y - a.y) * t + ny * d };
    });
  });
}

/** Rows of dashes, like words from far away. */
function text(img: RgbaImage, q: readonly Point[], from = 0.08, to = 0.92, step = 0.035): void {
  for (let v = from, row = 0; v < to; v += step, row++) {
    for (let u = 0.1; u < 0.86; u += 0.055) if ((row * 7 + Math.round(u * 100)) % 5) drawSegment(img, quadPoint(q, u, v), quadPoint(q, u + 0.036, v), 3.5, [70, 70, 76]);
  }
}

/** Light times `by` inside `area`, softly at its edge. */
function shade(img: RgbaImage, area: readonly Point[], by: number, soft: number): void {
  const mask = solid(img.width, img.height, [255, 255, 255]);
  fillPolygon(mask, area, [255 * by, 255 * by, 255 * by]);
  const m = blurImage(mask, soft);
  for (let i = 0; i < img.data.length; i++) if (i % 4 !== 3) img.data[i] = (img.data[i] * m.data[i]) / 255;
}

const table = (rgb: RGB): RgbaImage => {
  const img = solid(W, H, rgb);
  addNoise(img, 5, 3);
  return img;
};

describe("real paper in a photo that has been taken", () => {
  it("a page that curls at both ends is found, and not the whole picture", () => {
    const q = [{ x: 120, y: 110 }, { x: 530, y: 100 }, { x: 520, y: 760 }, { x: 100, y: 750 }];
    const img = table([206, 190, 160]);
    const sheet = bowed(q, [-34, 10, 34, -12]);
    fillPolygon(img, sheet.map((p) => ({ x: p.x + 6, y: p.y + 7 })), [168, 152, 126]);
    fillPolygon(img, sheet, [240, 239, 235]);
    text(img, q, 0.12);
    const found = detectDocument(blurImage(img, 1), { whole: true });
    expect(found?.whole).toBeUndefined();
    expect(found?.reliable).toBe(true);
    // The corners are where the sides end, not where straight lines through their middle would meet.
    expect(maxCornerError(found!.quad, q)).toBeLessThan(0.03 * DIAGONAL);
  });

  it("a receipt that runs out of the picture is not cut where a shadow begins", () => {
    const q = [{ x: 170, y: 0 }, { x: 470, y: 0 }, { x: 486, y: H }, { x: 150, y: H }];
    const img = texturedBackground(W, H, 4, [120, 92, 66], 16);
    fillPolygon(img, bowed(q, [0, 6, 0, 6]), [236, 234, 230]);
    text(img, q, 0.03, 0.97, 0.03);
    shade(img, [{ x: 0, y: 470 }, { x: W, y: 440 }, { x: W, y: H }, { x: 0, y: H }], 0.55, 5);
    const found = detectDocument(blurImage(img, 1), { whole: true });
    expect(maxCornerError(found!.quad, q)).toBeLessThan(0.02 * DIAGONAL);
    expect(found?.reliable).toBe(true);
  });

  it("a bent page with a dark thing over its lower edge is found without asking", () => {
    const q = [{ x: 90, y: 120 }, { x: 545, y: 100 }, { x: 560, y: 640 }, { x: 105, y: 645 }];
    const img = table([176, 38, 44]);
    fillPolygon(img, bowed(q, [-14, -26, 0, -22]), [226, 224, 222]);
    text(img, q);
    fillPolygon(img, [{ x: 110, y: 632 }, { x: 556, y: 628 }, { x: 562, y: 800 }, { x: 112, y: 804 }], [24, 24, 28]);
    const found = detectDocument(blurImage(img, 1), { whole: true });
    expect(maxCornerError(found!.quad, q)).toBeLessThan(0.03 * DIAGONAL);
    expect(found?.reliable).toBe(true);
  });
});

/** What the longer look must not lose: it knows real pages, but these are no pages. */
describe("no page, or another thing than the page", () => {
  it("a table with nothing on it, and one that ends in the picture", () => {
    expect(detectDocument(texturedBackground(W, H, 21), { whole: true })?.reliable ?? false).toBe(false);
    expect(detectDocument(blurImage(table([220, 220, 216]), 1), { whole: true })?.reliable ?? false).toBe(false);
    const edge = table([70, 72, 80]);
    fillPolygon(edge, [{ x: 0, y: 130 }, { x: W, y: 170 }, { x: W, y: H }, { x: 0, y: H }], [214, 200, 192]);
    expect(detectDocument(blurImage(edge, 1), { whole: true })?.reliable ?? false).toBe(false);
  });

  it("a card beside a sheet full of print is the card when a card is looked for", () => {
    const sheet = [{ x: 40, y: 40 }, { x: 600, y: 30 }, { x: 610, y: 520 }, { x: 50, y: 530 }];
    const card = [{ x: 180, y: 590 }, { x: 500, y: 600 }, { x: 494, y: 802 }, { x: 174, y: 792 }];
    const img = texturedBackground(W, H, 12);
    fillPolygon(img, sheet, [236, 236, 232]);
    text(img, sheet);
    fillPolygon(img, card, [196, 214, 232]);
    fillPolygon(img, [quadPoint(card, 0.06, 0.28), quadPoint(card, 0.32, 0.28), quadPoint(card, 0.32, 0.86), quadPoint(card, 0.06, 0.86)], [120, 100, 92]);
    for (const v of [0.35, 0.5, 0.65, 0.8]) drawSegment(img, quadPoint(card, 0.4, v), quadPoint(card, 0.85, v), 4, [60, 64, 80]);
    const small = blurImage(img, 1);
    expect(maxCornerError(detectDocument(small, { whole: true, expect: "card" })!.quad, card)).toBeLessThan(0.02 * DIAGONAL);
    expect(maxCornerError(detectDocument(small, { whole: true })!.quad, sheet)).toBeLessThan(0.02 * DIAGONAL);
  });
});

/** The commonest shadow of all: the phone's, with a hard edge, in the sun or under a lamp. It comes in from the rim of the page. */
describe("a hard shadow on a finished page", () => {
  const [w, h] = [900, 1300];
  const PAPER: RGB = [232, 229, 222];
  const INK: RGB = [44, 42, 44];
  const print = (img: RgbaImage): void => void textBlock(img, { x: 80, y: 90, w: 740, h: 1120 }, { size: 24, width: 4, rgb: INK, seed: 4, lineGap: 30 });
  /** Blank places in the dark corner and in the light one. */
  const dark = (img: RgbaImage): number[] => [{ x: 20, y: 900 }, { x: 20, y: 1230 }, { x: 440, y: 1230 }].map((p) => Math.min(...meanRgb(img, { ...p, w: 40, h: 40 })));

  it("comes off, whatever its shape", () => {
    const img = solid(w, h, PAPER);
    print(img);
    // a phone with a round corner, over the lower left
    const phone = [{ x: 0, y: 700 }, { x: 470, y: 720 }, ...Array.from({ length: 9 }, (_, k) => ({ x: 470 + 60 * Math.sin((k * Math.PI) / 16), y: 780 - 60 * Math.cos((k * Math.PI) / 16) })), { x: 510, y: h }, { x: 0, y: h }];
    shade(img, phone, 0.5, 1);
    addNoise(img, 3, 5);
    for (const v of dark(applyFilter(img, "auto"))) expect(v).toBeGreaterThan(240);
  });

  it("but a grey box that is printed stays grey, up to the rim of the page", () => {
    const img = solid(w, h, PAPER);
    fillRectRgb(img, 0, 700, 530, h - 700, [116, 115, 111]);
    print(img);
    addNoise(img, 3, 5);
    for (const v of dark(applyFilter(img, "auto"))) expect(v).toBeLessThan(190);
  });
});
