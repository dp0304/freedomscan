import { describe, expect, it, vi } from "vitest";
import { cleanExamPaper } from "../src/exam.ts";
import { removeHandwriting } from "../src/handwriting.ts";
import { type Fills, fillsOf } from "../src/internal/fills.ts";
import type { RgbaImage } from "../src/types.ts";
import { addNoise, blurImage, fillEllipse, fillRectRgb, pixel, type RGB, rng, solid } from "./helpers.ts";
import { glyph, INK, rect, scribble } from "./modes-synth.ts";

// whole pages, on a machine that may be busy with other things
vi.setConfig({ testTimeout: 60_000 });

const W = 1131;
const H = 1600;
const BLACK: RGB = [30, 30, 32];
const WHITE: RGB = [255, 255, 255];
const BLUE_TINT: RGB = [205, 225, 246];
const ORANGE: RGB = [255, 178, 96];

/** A page with a few lines of print, so that there is something to compare with. */
function page(): RgbaImage {
  const img = solid(W, H, WHITE);
  for (let k = 0; k < 10; k++) words(img, 100, 1100 + 40 * k, 40, 900 + k);
  return img;
}
function words(img: RgbaImage, x: number, y: number, n: number, seed: number, rgb: RGB = BLACK, gt: Uint8Array | null = null): void {
  for (let k = 0; k < n; k++) glyph(img, gt, x + 18 * k, y, 16, 20, seed * 50 + k, 2.4, rgb);
}
/** As a camera sees it: soft edges and a little noise. */
function seen(img: RgbaImage): RgbaImage {
  const out = blurImage(img, 1);
  addNoise(out, 2);
  return out;
}
const ground = (f: Fills | null, x: number, y: number): RGB => {
  if (!f) return WHITE;
  const p = f.ground[Math.floor((y / H) * f.h) * f.w + Math.floor((x / W) * f.w)];
  return [p & 255, (p >>> 8) & 255, (p >>> 16) & 255];
};
const apart = (a: readonly number[], b: readonly number[]): number => Math.max(...[0, 1, 2].map((c) => Math.abs(a[c] - b[c])));
/** Share of the marked pixels that are in the mask. */
const taken = (mask: Uint8Array, of: Uint8Array): number => {
  let n = 0;
  let hit = 0;
  for (let i = 0; i < of.length; i++) if (of[i]) n++, (hit += mask[i] ? 1 : 0);
  return hit / n;
};
/** A highlighter: its edges go up and down as a hand does. */
function highlight(img: RgbaImage, x: number, y: number, w: number, h: number, rgb: RGB, seed: number): Uint8Array {
  const gt = new Uint8Array(W * H);
  const r = rng(seed);
  const [a, b] = [r() * 6, r() * 6];
  for (let u = 0; u < w; u++) {
    const up = 3 * Math.sin(a + u / 23) + 1.5 * Math.sin(b + u / 9);
    const down = 3 * Math.sin(b + u / 27) + 1.5 * Math.sin(a + u / 8);
    rect(img, gt, x + u, Math.round(y + up), 1, Math.round(h + down - up), rgb, 1, "multiply");
  }
  return gt;
}

describe("areas that are printed", () => {
  it("finds none on a page of text, lines and a QR code", () => {
    const img = page();
    fillRectRgb(img, 100, 300, 700, 2, BLACK);
    const r = rng(5);
    for (let y = 0; y < 29; y++) for (let x = 0; x < 29; x++) if (r() < 0.5) fillRectRgb(img, 800 + 6 * x, 500 + 6 * y, 6, 6, BLACK);
    for (const [x, y] of [[800, 500], [932, 500], [800, 632]]) {
      fillRectRgb(img, x, y, 42, 42, BLACK);
      fillRectRgb(img, x + 6, y + 6, 30, 30, WHITE);
      fillRectRgb(img, x + 12, y + 12, 18, 18, BLACK);
    }
    expect(fillsOf(seen(img))).toBeNull();
  });

  it("knows the colour of a shaded head, also under its letters and under a pen that crosses its edge", () => {
    const img = page();
    fillRectRgb(img, 100, 300, 800, 50, BLUE_TINT);
    words(img, 130, 315, 30, 1);
    fillRectRgb(img, 500, 280, 5, 60, INK.red);
    const f = fillsOf(seen(img));
    for (const [x, y] of [[110, 310], [135, 325], [400, 325], [502, 320], [890, 340]]) expect(apart(ground(f, x, y), BLUE_TINT)).toBeLessThan(8);
    for (const [x, y] of [[80, 325], [400, 270], [502, 285], [400, 380], [920, 325]]) expect(ground(f, x, y)).toEqual(WHITE);
  });

  it("counts dark bars with white letters and a disc with a number as areas, bold letters not", () => {
    const img = page();
    fillRectRgb(img, 100, 300, 420, 44, [40, 40, 44]);
    words(img, 120, 312, 20, 2, WHITE);
    fillRectRgb(img, 600, 300, 420, 44, [44, 90, 190]);
    words(img, 620, 312, 20, 2, WHITE);
    fillEllipse(img, 200, 500, 21, 21, [200, 60, 50]);
    words(img, 192, 490, 1, 3, WHITE);
    for (let k = 0; k < 12; k++) glyph(img, null, 100 + 40 * k, 700, 36, 44, 70 + k, 6, BLACK);
    const f = fillsOf(seen(img));
    expect(Math.max(...ground(f, 110, 320))).toBeLessThan(60);
    expect(apart(ground(f, 800, 320), [44, 90, 190])).toBeLessThan(12);
    expect(apart(ground(f, 200, 483), [200, 60, 50])).toBeLessThan(12);
    for (let x = 100; x < 580; x += 7) expect(ground(f, x, 722)).toEqual(WHITE);
    // the blue one may be a logo
    expect(f?.coloured).toHaveLength(1);
    expect(f?.coloured[0].x0).toBeCloseTo(600 / W, 1);
  });

  it("tells a highlighter from a printed head by its edges", () => {
    const img = page();
    fillRectRgb(img, 100, 300, 500, 34, ORANGE);
    words(img, 120, 306, 24, 4);
    highlight(img, 100, 500, 500, 30, ORANGE, 1);
    words(img, 120, 506, 24, 5);
    highlight(img, 100, 700, 500, 30, [255, 246, 120], 2);
    words(img, 120, 706, 24, 6);
    const f = fillsOf(seen(img));
    expect(apart(ground(f, 110, 317), ORANGE)).toBeLessThan(8);
    expect(ground(f, 110, 516)).toEqual(WHITE);
    expect(ground(f, 110, 716)).toEqual(WHITE);
  });
});

describe("handwriting on printed areas", () => {
  /** A form with a shaded head and a coloured column, a blue pen and a pencil on all of it. */
  function form(line: RGB) {
    const img = page();
    const print = new Uint8Array(W * H);
    const pen = new Uint8Array(W * H);
    const pencil = new Uint8Array(W * H);
    fillRectRgb(img, 100, 300, 900, 60, BLUE_TINT);
    fillRectRgb(img, 100, 360, 200, 240, [253, 236, 206]);
    for (const y of [300, 360, 440, 520, 600]) rect(img, print, 100, y, 902, 2, line);
    for (const x of [100, 300, 650, 1000]) rect(img, print, x, 300, 2, 300, line);
    for (const [x, y] of [[130, 320], [330, 320], [680, 320], [120, 390], [120, 470], [120, 550]]) words(img, x, y, 8, x + y, BLACK, print);
    for (const y of [430, 510, 590]) scribble(img, pen, 330, y, 9, 34, 3, INK.blue, y);
    scribble(img, pen, 480, 350, 6, 30, 3, INK.blue, 11);
    for (const y of [430, 510]) scribble(img, pencil, 680, y, 9, 34, 2.6, [120, 120, 124], y + 1);
    return { img: seen(img), print, pen, pencil };
  }
  function check({ print, pen, pencil }: ReturnType<typeof form>, { image, mask }: { image: RgbaImage; mask: Uint8Array }): void {
    expect(taken(mask, print)).toBeLessThan(0.03);
    expect(taken(mask, pen)).toBeGreaterThan(0.95);
    expect(taken(mask, pencil)).toBeGreaterThan(0.9);
    for (const [x, y] of [[110, 310], [560, 335], [620, 350]]) expect(apart(pixel(image, x, y), BLUE_TINT)).toBeLessThan(8);
    expect(apart(pixel(image, 110, 420), [253, 236, 206])).toBeLessThan(8);
    // where the pen was on the head there is the colour of the head again
    let n = 0;
    let off = 0;
    for (let i = 304 * W; i < 356 * W; i++) if (pen[i] && !print[i]) n++, (off += apart(pixel(image, i % W, Math.floor(i / W)), BLUE_TINT) > 14 ? 1 : 0);
    expect(n).toBeGreaterThan(300);
    expect(off / n).toBeLessThan(0.03);
  }

  it("goes, and what is printed stays: tints, lines and letters", () => {
    const f = form([70, 70, 74]);
    check(f, removeHandwriting(f.img, { mode: "all" }));
  });

  it("goes with a network, too, when the lines are as blue as the pen", () => {
    const f = form([90, 140, 200]);
    const handwriting = new Uint8Array(W * H);
    const print = new Uint8Array(W * H);
    for (let i = 0; i < print.length; i++) {
      if (f.pen[i] || f.pencil[i]) handwriting[i] = 235;
      else if (f.print[i] || i > 1050 * W) print[i] = 245;
    }
    check(f, removeHandwriting(f.img, { mode: "all", segmentation: { width: W, height: H, handwriting, print } }));
  });

  it("comes out as a page with its colours from cleanExamPaper", () => {
    const { img } = form([70, 70, 74]);
    const { image } = cleanExamPaper(img);
    const [r, , b] = pixel(image, 110, 310);
    expect(b - r).toBeGreaterThan(20);
    expect(Math.min(...pixel(image, 800, 480).slice(0, 3))).toBeGreaterThan(248);
  });

  it("takes a highlighter away and leaves the print under it", () => {
    const print = new Uint8Array(W * H);
    const plain = page();
    words(plain, 120, 506, 24, 5, BLACK, print);
    const img = page();
    const marker = highlight(img, 100, 500, 500, 30, ORANGE, 1);
    words(img, 120, 506, 24, 5);
    const beside = (i: number): boolean => [-3, -2, -1, 1, 2, 3].some((d) => print[i + d] || print[i + d * W]);
    const look = (photo: RgbaImage): [dark: number, white: number] => {
      const { image } = removeHandwriting(photo, { mode: "all" });
      let [dark, ink, white, paper] = [0, 0, 0, 0];
      for (let i = 0; i < print.length; i++) {
        if (print[i]) ink++, (dark += image.data[i * 4 + 1] < 170 ? 1 : 0);
        else if (marker[i] && !beside(i)) paper++, (white += image.data[i * 4 + 2] > 215 ? 1 : 0);
      }
      return [dark / ink, white / paper];
    };
    const before = look(seen(plain));
    const after = look(seen(img));
    expect(after[0]).toBeGreaterThan(0.95 * before[0]);
    expect(after[1]).toBeGreaterThan(0.95 * before[1]);
  });
});
