import { describe, expect, it, vi } from "vitest";
import { analyzeFilter, applyFilter, type FilterMode } from "../src/filters.ts";
import type { RgbaImage } from "../src/types.ts";
import { addNoise, blurImage, fillRectRgb, luma, type RGB, rng, solid } from "./helpers.ts";
import { glyph, rect } from "./modes-synth.ts";

// whole pages, on a machine that may be busy with other things
vi.setConfig({ testTimeout: 60_000 });

const W = 1131;
const H = 1600;
const BLACK: RGB = [30, 30, 32];
const WHITE: RGB = [255, 255, 255];
const ROW: RGB = [218, 233, 250];
const AMBER: RGB = [255, 196, 84];
const GRAY: RGB = [120, 120, 122];
const NAVY: RGB = [38, 64, 150];
const BAR: RGB = [70, 122, 200];

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
  /** Pixels of its letters. */
  letters: Uint8Array;
}

function words(img: RgbaImage, x: number, y: number, n: number, seed: number, rgb: RGB, gt: Uint8Array | null = null): void {
  for (let k = 0; k < n; k++) glyph(img, gt, x + 20 * k, y, 16, 22, seed * 50 + k, 3, rgb);
}

/** Light that falls off to one side, a warm lamp, soft edges, a little noise; `fold` = darker from there on. */
function seen(img: RgbaImage, fold = Infinity): RgbaImage {
  const { width: w, height: h, data } = img;
  for (let y = 0, i = 0; y < h; y++) {
    for (let x = 0; x < w; x++, i += 4) {
      const light = (0.93 - 0.2 * (x / w) - 0.08 * (y / h)) * (x > fold ? 0.72 : 1);
      data[i] *= light;
      data[i + 1] *= light * 0.98;
      data[i + 2] *= light * 0.92;
    }
  }
  const out = blurImage(img, 1);
  addNoise(out, 2);
  return out;
}

/** A page with everything that is printed as an area. */
function coloured(): { img: RgbaImage; gray: Box; navy: Box; row: Box; amber: Box; chart: Box } {
  const img = solid(W, H, WHITE);
  const box = (x: number, y: number, w: number, h: number, rgb: RGB, ink: RGB | null, seed: number): Box => {
    const letters = new Uint8Array(W * H);
    fillRectRgb(img, x, y, w, h, rgb);
    if (ink) for (let k = 0; k * 56 + 22 + 28 <= h; k++) words(img, x + 24, y + 14 + 56 * k, Math.floor((w - 60) / 20), seed + k, ink, letters);
    return { x, y, w, h, letters };
  };
  const gray = box(100, 120, 440, 50, GRAY, WHITE, 1);
  const navy = box(590, 120, 440, 50, NAVY, WHITE, 2);
  for (let k = 0; k < 6; k++) if (k !== 2) box(100, 250 + 50 * k, 930, 50, k % 2 ? WHITE : ROW, BLACK, 10 + k);
  const row = box(100, 350, 930, 50, ROW, BLACK, 12);
  const amber = box(100, 640, 500, 160, AMBER, BLACK, 20);
  const chart = box(800, 640, 70, 260, BAR, null, 0);
  for (let k = 0; k < 11; k++) words(img, 100, 1000 + 46 * k, 44, 40 + k, BLACK);
  return { img, gray, navy, row, amber, chart };
}

/** Lumas in a box, well inside of it, on the core of its letters or on its ground away from them. */
function lumas(img: RgbaImage, { x, y, w, h, letters }: Box, on: "letters" | "ground"): number[] {
  const out: number[] = [];
  const near = (i: number, r: number): boolean => {
    for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) if (letters[i + dy * W + dx]) return true;
    return false;
  };
  const core = (i: number): boolean => !!(letters[i] && letters[i - 1] && letters[i + 1] && letters[i - W] && letters[i + W]);
  for (let v = y + 6; v < y + h - 6; v++) {
    for (let u = x + 6; u < x + w - 6; u++) {
      const i = v * W + u;
      if (on === "letters" ? core(i) : !near(i, 4)) out.push(luma([img.data[4 * i], img.data[4 * i + 1], img.data[4 * i + 2]]));
    }
  }
  return out;
}
const share = (v: readonly number[], what: (y: number) => boolean): number => v.filter(what).length / v.length;
const mean = (v: readonly number[]): number => v.reduce((a, b) => a + b, 0) / v.length;
const spread = (v: readonly number[]): number => Math.sqrt(mean(v.map((y) => (y - mean(v)) ** 2)));
/** Mean colour of the ground of a box. */
function colour(img: RgbaImage, { x, y, w, h }: Box): RGB {
  const sum: RGB = [0, 0, 0];
  let n = 0;
  for (let v = y + 5; v < y + 11; v++) for (let u = x + 8; u < x + w - 8; u++, n++) for (let c = 0; c < 3; c++) sum[c] += img.data[4 * (v * W + u) + c];
  return h > 0 ? (sum.map((s) => s / n) as RGB) : sum;
}
const paper = (img: RgbaImage): number[] => lumas(img, { x: 100, y: 560, w: 930, h: 70, letters: new Uint8Array(W * H) }, "ground");

describe("printed areas in the looks", () => {
  const page = coloured();
  const photo = seen(page.img);
  const look = (mode: FilterMode): RgbaImage => applyFilter(photo, mode);

  it.each(["clear", "color", "sharpen_strong"] as const)("%s: tints in one even colour from edge to edge, black print on them, white paper around them", (mode) => {
    const out = look(mode);
    expect(share(paper(out), (y) => y >= 253)).toBeGreaterThan(0.995);
    for (const [box, rgb] of [[page.row, ROW], [page.amber, AMBER]] as const) {
      const ground = lumas(out, box, "ground");
      expect(spread(ground)).toBeLessThan(1.2);
      expect(Math.abs(mean(ground) - luma(rgb))).toBeLessThan(20);
      expect(share(lumas(out, box, "letters"), (y) => y < 70)).toBeGreaterThan(0.97);
    }
    const [r, , b] = colour(out, page.row);
    expect(b - r).toBeGreaterThan(20);
    // the rim of a dark bar is no darker than its middle
    const ground = lumas(out, page.navy, "ground");
    expect(spread(ground)).toBeLessThan(5);
  });

  it("black and white: white letters on bars of any shade, tints white, strong ones with a line around them", () => {
    const out = look("bw");
    for (const box of [page.gray, page.navy]) {
      expect(share(lumas(out, box, "ground"), (y) => y === 0)).toBeGreaterThan(0.998);
      expect(share(lumas(out, box, "letters"), (y) => y === 255)).toBeGreaterThan(0.97);
    }
    for (const box of [page.row, page.amber]) {
      expect(share(lumas(out, box, "ground"), (y) => y === 255)).toBeGreaterThan(0.998);
      expect(share(lumas(out, box, "letters"), (y) => y === 0)).toBeGreaterThan(0.97);
    }
    /** Darkest pixel of each row across the left edge of a box. */
    const lined = ({ x, y, h }: Box): number => {
      let n = 0;
      for (let v = y + 8; v < y + h - 8; v++) {
        let dark = false;
        for (let u = x - 5; u < x + 6; u++) dark ||= out.data[4 * (v * W + u)] === 0;
        if (dark) n++;
      }
      return n / (h - 16);
    };
    expect(lined(page.amber)).toBeGreaterThan(0.95);
    expect(lined(page.chart)).toBeGreaterThan(0.95);
    expect(lined(page.row)).toBeLessThan(0.05);
  });

  it("black and white with stamps: bars of a colour keep it, gray ones are black", () => {
    const out = look("bw_stamp");
    const [r, , b] = colour(out, page.navy);
    expect(b - r).toBeGreaterThan(80);
    expect(mean(lumas(out, page.navy, "letters")) - mean(lumas(out, page.navy, "ground"))).toBeGreaterThan(120);
    expect(share(lumas(out, page.gray, "ground"), (y) => y === 0)).toBeGreaterThan(0.998);
    expect(share(lumas(out, page.gray, "letters"), (y) => y === 255)).toBeGreaterThan(0.97);
  });

  it("ink saving: bars are pale, their letters black", () => {
    const out = look("eco");
    for (const box of [page.gray, page.navy]) {
      expect(share(lumas(out, box, "ground"), (y) => y > 150 && y < 245)).toBeGreaterThan(0.99);
      expect(share(lumas(out, box, "letters"), (y) => y < 40)).toBeGreaterThan(0.95);
    }
  });

  it("inverted: tints are dark with white print, bars keep their colour", () => {
    const out = look("invert");
    expect(share(paper(out), (y) => y <= 2)).toBeGreaterThan(0.995);
    for (const box of [page.row, page.amber]) {
      const ground = lumas(out, box, "ground");
      expect(Math.max(...ground)).toBeLessThan(125);
      expect(mean(ground)).toBeGreaterThan(8);
      expect(share(lumas(out, box, "letters"), (y) => y > 200)).toBeGreaterThan(0.97);
    }
    for (const [box, rgb] of [[page.navy, NAVY], [page.chart, BAR]] as const) for (const [c, v] of colour(out, box).entries()) expect(Math.abs(v - rgb[c])).toBeLessThan(40);
    expect(mean(lumas(out, page.navy, "letters")) - mean(lumas(out, page.navy, "ground"))).toBeGreaterThan(120);
  });

  it("knows a fold with a hard shadow from a tint: it is paper", () => {
    const img = solid(W, H, WHITE);
    for (let k = 0; k < 24; k++) words(img, 100, 200 + 50 * k, 44, k, BLACK);
    const out = applyFilter(seen(img, 560), "clear");
    for (const x of [420, 575]) expect(share(lumas(out, { x, y: 60, w: 130, h: 120, letters: new Uint8Array(W * H) }, "ground"), (y) => y >= 250)).toBeGreaterThan(0.97);
  });
});

describe("the look that is chosen by itself", () => {
  it("is the one for text when there is print beside large coloured boxes, and the one for photos when there is not", () => {
    const page = coloured();
    fillRectRgb(page.img, 100, 820, 930, 160, [226, 96, 70]);
    fillRectRgb(page.img, 620, 1000, 410, 520, [66, 160, 90]);
    fillRectRgb(page.img, 60, 1130, 540, 400, [120, 90, 190]);
    const text = analyzeFilter(seen(page.img));
    expect(text.colorFraction + text.midtoneFraction).toBeGreaterThan(0.35);
    expect(text.mode).toBe("clear");

    const print = solid(W, H, WHITE);
    const r = rng(3);
    for (let k = 0; k < 900; k++) rect(print, null, 80 + Math.floor(r() * 900), 80 + Math.floor(r() * 1300), 70, 140, [40 + 200 * r(), 60 + 120 * r(), 40 + 90 * r()]);
    const picture = analyzeFilter(seen(blurImage(print, 6)));
    expect(picture.reason).toBe("photo_page");
    expect(picture.mode).toBe("enhance");
  });
});
