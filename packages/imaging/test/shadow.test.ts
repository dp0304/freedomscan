/**
 * Hard shadows (a hand, the phone, beside a window or under a lamp) and what looks like one: printed areas of the same shape and
 * colour, a photograph that reaches the rim of the page. `internal/shadow.ts` says how they are told apart.
 */
import { describe, expect, it } from "vitest";
import { applyFilter, autoFix, type RgbaImage } from "../src/index.ts";
import { addNoise, blurImage, fillPolygon, fillRectRgb, rng, solid, type RGB } from "./helpers.ts";
import { type Box, meanLuma, meanRgb, type Pt, textBlock } from "./scan-pages.ts";

const [W, H] = [900, 1300];
const PAPER: RGB = [236, 232, 224];
const INK: RGB = [40, 39, 42];

/** A hand that comes in from the left, in pixels; blank places in it and beside it. */
const HAND = [{ x: 0, y: 330 }, { x: 420, y: 400 }, { x: 560, y: 470 }, { x: 640, y: 640 }, { x: 560, y: 800 }, { x: 400, y: 900 }, { x: 0, y: 860 }];
const UNDER: Box[] = [{ x: 8, y: 420, w: 40, h: 60 }, { x: 8, y: 700, w: 40, h: 60 }];
const BESIDE: Box[] = [{ x: 8, y: 150, w: 40, h: 60 }, { x: 850, y: 700, w: 40, h: 60 }, { x: 8, y: 1100, w: 40, h: 60 }];
/** A band from side to side, with a line of print in it that keeps its distance from the edge. */
const BAND = [{ x: 0, y: 0 }, { x: W, y: 0 }, { x: W, y: 260 }, { x: 0, y: 260 }];

/** Rows of print over the whole page; `clear`: but for these rows (from, to); `width` of its strokes. */
function printed(clear: readonly [number, number][] = [], width = 3.6): { mask: RgbaImage; ink: Pt[] } {
  const mask = solid(W, H, [255, 255, 255]);
  const ink: Pt[] = [];
  for (let y = 60, n = 1; y < H - 70; y += 48, n++) if (!clear.some(([a, b]) => y > a - 40 && y < b + 10)) ink.push(...textBlock(mask, { x: 70, y, w: n % 4 ? 760 : 480, h: 26 }, { size: 22, width, rgb: [0, 0, 0], seed: n, gap: 1 }));
  return { mask, ink };
}

/**
 * The page (print on a `sheet`) as a camera sees it. `left`: what is left of red, green and blue in the area. In a shadow of all that lies there, `soft`
 * pixels to both sides of its edge; as printed colour (soft 0) of the paper alone: black print stays as black as it is.
 */
function photo({ mask }: { mask: RgbaImage }, area: readonly { x: number; y: number }[], left: RGB, soft: number, sheet = solid(W, H, PAPER)): RgbaImage {
  const cover = solid(W, H, [0, 0, 0]);
  fillPolygon(cover, area, [255, 255, 255]);
  const { data: m } = soft ? blurImage(cover, soft, 2) : cover;
  const img = solid(W, H, PAPER);
  const { data: s } = sheet;
  for (let i = 0; i < img.data.length; i += 4) {
    const white = mask.data[i] / 255;
    for (let c = 0; c < 3; c++) {
      const k = 1 - (m[i] / 255) * (1 - left[c]);
      img.data[i + c] = soft ? (INK[c] + (s[i + c] - INK[c]) * white) * k : INK[c] + (s[i + c] * k - INK[c]) * white;
    }
  }
  const out = blurImage(img, 1);
  addNoise(out, 3, 5);
  return out;
}

const scanned = (img: RgbaImage): RgbaImage => applyFilter(autoFix(img, { beforeLook: true }).image, "auto");
const windowLight: RGB = [0.42, 0.45, 0.51];
const lights: Record<string, RGB> = {
  "of a window": windowLight,
  "of the blue sky": [0.36, 0.41, 0.5],
  "of a lamp": [0.56, 0.51, 0.47],
  "of the same colour": [0.4, 0.4, 0.4],
};

describe("a hard shadow on a page", () => {
  it.each(Object.entries(lights))("goes when what is left is the light %s", (_, left) => {
    const page = printed();
    const img = photo(page, HAND, left, 2);
    for (const b of UNDER) expect(Math.max(...meanRgb(img, b))).toBeLessThan(150);
    const out = scanned(img);
    for (const b of [...UNDER, ...BESIDE]) expect(Math.min(...meanRgb(out, b))).toBeGreaterThan(245);
    expect(meanLuma(out, page.ink)).toBeLessThan(45);
  });

  it.each([["of a window", windowLight], ["of the same colour", lights["of the same colour"]]] as const)("leaves the boxes printed there their colour (light %s)", (_, left) => {
    const rows: [number, RGB][] = [[450, [34, 62, 120]], [600, [204, 214, 228]], [740, [44, 106, 78]]];
    const page = printed(rows.map(([y]) => [y, y + 60]));
    const sheet = solid(W, H, PAPER);
    for (const [y, rgb] of rows) fillRectRgb(sheet, 70, y, 760, 60, rgb);
    const out = scanned(photo(page, HAND, left, 2, sheet));
    for (const b of UNDER) expect(Math.min(...meanRgb(out, b))).toBeGreaterThan(245);
    for (const [y, rgb] of rows) {
      const [inside, beside] = [90, 720].map((x) => meanRgb(out, { x, y: y + 12, w: 90, h: 36 }));
      for (let c = 0; c < 3; c++) expect(Math.abs(inside[c] - beside[c]), `${rgb} under the shadow and beside it`).toBeLessThan(24);
      expect(Math.max(...inside.map((v) => 255 - v))).toBeGreaterThan(10);
    }
  });

  it("goes from a blank part of the page as well, where only its soft edge tells", () => {
    const img = photo(printed([[300, 940]]), HAND, windowLight, 3);
    const out = scanned(img);
    for (const b of UNDER) expect(Math.min(...meanRgb(out, b))).toBeGreaterThan(245);
  });
});

describe("what is printed up to the rim of the page", () => {
  const colours: [string, RGB][] = [["blue", windowLight], ["brown", [0.56, 0.51, 0.47]], ["grey", [0.5, 0.5, 0.5]]];
  /** How far a place is from the printed colour (of 255, in the channel that is off most), and from white. */
  const stays = (img: RgbaImage, box: Box): void => expect(Math.max(...meanRgb(scanned(img), box))).toBeLessThan(200);

  it.each(colours)("a %s band with black print in it stays", (_, left) => {
    const page = printed([[200, 300]]);
    stays(photo(page, BAND, left, 0), { x: 8, y: 100, w: 40, h: 60 });
  });

  it.each([0.4, 0.55])("a grey band (%f) with a title that is blacker than the fine print below it stays", (grey) => {
    const page = printed([[0, 300]], 2);
    textBlock(page.mask, { x: 70, y: 90, w: 620, h: 80 }, { size: 74, width: 12, rgb: [0, 0, 0], seed: 3 });
    stays(photo(page, BAND, [grey, grey, grey], 0), { x: 8, y: 100, w: 40, h: 60 });
  });

  it.each(colours.slice(0, 2))("a %s shape stays, even with print across its edge", (_, left) => {
    for (const b of UNDER) stays(photo(printed(), HAND, left, 0), b);
  });

  it("a photograph with a soft edge stays", () => {
    // sky above hills, blurred, and out into the paper at its right side
    const r = rng(8);
    const hills = Array.from({ length: 6 }, () => ({ at: 300 * r(), by: 40 + 90 * r(), h: 480 + 200 * r() }));
    const img = photo(printed([[280, 960]]), HAND, [1, 1, 1], 0);
    for (let y = 330; y < 900; y++) {
      for (let x = 0; x < 560; x++) {
        const hill = hills.findIndex((o) => y > o.h + 60 * Math.sin((x - o.at) / o.by));
        const rgb = hill < 0 ? [96 + 0.12 * (y - 330), 124 + 0.1 * (y - 330), 168 - 0.05 * x] : [70 + 9 * hill, 82 + 3 * hill, 60 + 4 * hill];
        const k = Math.min(1, (560 - x) / 8, (y - 330) / 8, (900 - y) / 8);
        for (let c = 0; c < 3; c++) img.data[4 * (y * W + x) + c] += k * (rgb[c] + 6 * (r() - 0.5) - img.data[4 * (y * W + x) + c]);
      }
    }
    const sky = { x: 60, y: 380, w: 200, h: 60 };
    const [red, , blue] = meanRgb(scanned(img), sky);
    expect(blue - red).toBeGreaterThan(30);
  });
});
