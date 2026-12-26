import { describe, expect, it } from "vitest";
import { applyFilter, autoFix, classifyInk, INK_CLASS, type RgbaImage } from "../src/index.ts";
import { addNoise, blurImage, drawSegment, rng, solid } from "./helpers.ts";
import { scribble } from "./modes-synth.ts";
import { glyph, textBlock } from "./scan-pages.ts";

type Rgb3 = [number, number, number];
type Pts = [number, number][];
const RED: Rgb3 = [206, 62, 58];
const BLUE: Rgb3 = [44, 78, 176];
const INK: Rgb3 = [42, 42, 46];

/** A closed line around (x, y); `wobble` makes it one drawn by hand. Returns points on it. */
function ring(img: RgbaImage, x: number, y: number, r: number, width: number, rgb: Rgb3, wobble = 0): Pts {
  const at = (k: number): { x: number; y: number } => {
    const a = (k * Math.PI) / 60;
    const q = r * (1 + wobble * (Math.sin(3 * a + 1) + 0.6 * Math.cos(2 * a)));
    return { x: x + q * Math.cos(a), y: y + q * Math.sin(a) };
  };
  const pts: Pts = [];
  for (let k = 0; k < 120; k++) {
    drawSegment(img, at(k), at(k + 1), width, rgb);
    pts.push([Math.round(at(k).x), Math.round(at(k).y)]);
  }
  return pts;
}

/** Share of the points that still have their colour (or their darkness). */
const left = (img: RgbaImage, pts: Pts, is: (r: number, g: number, b: number) => boolean): number =>
  pts.filter(([x, y]) => is(img.data[4 * (y * img.width + x)], img.data[4 * (y * img.width + x) + 1], img.data[4 * (y * img.width + x) + 2])).length / pts.length;
const red = (r: number, g: number): boolean => r - g > 50;
const blue = (r: number, _g: number, b: number): boolean => b - r > 50;
const dark = (r: number, g: number, b: number): boolean => r + g + b < 330;
const white = (r: number, g: number, b: number): boolean => r + g + b > 740;

describe("removing handwriting next to seals", () => {
  it("keeps seals, stamps and the print under them; marks and writing by hand go", () => {
    const img = solid(1240, 1754, [240, 238, 230]);
    const print = textBlock(img, { x: 90, y: 260, w: 1060, h: 800 }, { size: 26, width: 3, rgb: INK, seed: 12 }) as Pts;
    const under = textBlock(img, { x: 760, y: 1330, w: 330, h: 90 }, { size: 26, width: 3, rgb: INK, seed: 13 }) as Pts;
    // a round red seal over two lines of print: ring, letters along it, a spot in the middle
    const seal = ring(img, 920, 1400, 140, 7, RED);
    for (let k = 0; k < 13; k++) glyph(img, 920 + 104 * Math.cos(2.6 + 0.36 * k) - 15, 1400 + 104 * Math.sin(2.6 + 0.36 * k) - 15, 30, 4, RED, rng(40 + k));
    for (let k = 0; k < 5; k++) drawSegment(img, { x: 920, y: 1400 }, { x: 920 + 26 * Math.cos(1.257 * k), y: 1400 + 26 * Math.sin(1.257 * k) }, 11, RED);
    // a blue stamp with a frame
    const frame: Pts = [];
    for (const [a, b] of [[[150, 1330], [520, 1330]], [[520, 1330], [520, 1470]], [[520, 1470], [150, 1470]], [[150, 1470], [150, 1330]]]) {
      drawSegment(img, { x: a[0], y: a[1] }, { x: b[0], y: b[1] }, 6, BLUE);
      for (let t = 0.05; t < 1; t += 0.05) frame.push([Math.round(a[0] + t * (b[0] - a[0])), Math.round(a[1] + t * (b[1] - a[1]))]);
    }
    const stamped = textBlock(img, { x: 172, y: 1352, w: 330, h: 100 }, { size: 34, width: 5, rgb: BLUE, seed: 14 }) as Pts;
    // by hand: a score in a ring, a ring around an answer, a signature
    const score = ring(img, 1080, 140, 78, 5, RED, 0.05);
    for (let k = 0; k < 2; k++) glyph(img, 1034 + 48 * k, 112, 46, 5, RED, rng(70 + k));
    const circled = ring(img, 420, 420, 62, 5, RED, 0.06);
    const written = new Uint8Array(1240 * 1754);
    for (let k = 0; k < 2; k++) scribble(img, written, 130, 1580 + 80 * k, 9, 40, 4, BLUE, 60 + k);
    const pen: Pts = [];
    written.forEach((v, i) => v && pen.push([i % 1240, Math.floor(i / 1240)]));
    addNoise(img, 4, 9);

    const out = applyFilter(img, "no_handwriting");
    expect(left(out, seal, red)).toBeGreaterThan(0.93);
    expect(left(out, frame, blue)).toBeGreaterThan(0.95);
    expect(left(out, stamped, blue)).toBeGreaterThan(0.9);
    expect(left(out, under, dark)).toBeGreaterThan(0.85);
    expect(left(out, print, dark)).toBeGreaterThan(0.95);
    expect(left(out, score, white)).toBeGreaterThan(0.95);
    expect(left(out, circled, white)).toBeGreaterThan(0.85);
    expect(left(out, pen, white)).toBeGreaterThan(0.95);
    const { classes } = classifyInk(img);
    expect(classes[seal[7][1] * 1240 + seal[7][0]]).toBe(INK_CLASS.letterhead);
    expect(classes[score[7][1] * 1240 + score[7][0]]).toBe(INK_CLASS.red);
  });
});

describe("a stamp in warm light", () => {
  it.each([
    ["red", [238, 74, 52]],
    ["blue", [64, 92, 222]],
  ] as [string, Rgb3][])("in %s leaves the paper between its strokes as white as the rest", (name, rgb) => {
    // (red ink sends back more of the lamp's red than the paper does, blue ink more of the window's blue)
    const paper: Rgb3 = name === "red" ? [218, 206, 194] : [186, 198, 208];
    const img = solid(1000, 1400, paper);
    textBlock(img, { x: 90, y: 120, w: 820, h: 900 }, { size: 22, width: 2.6, rgb: [72, 66, 62], seed: 5 });
    const corners = [[300, 1080], [760, 1080], [760, 1260], [300, 1260]];
    for (let k = 0; k < 4; k++) for (const d of [0, 14]) {
      const [a, b] = [corners[k], corners[(k + 1) % 4]].map(([x, y]) => ({ x: x < 500 ? x + d : x - d, y: y < 1170 ? y + d : y - d }));
      drawSegment(img, a, b, 4, rgb);
    }
    const strokes: Pts = [];
    for (let k = 0; k < 6; k++) strokes.push(...(glyph(img, 336 + 66 * k, 1138, 60, 7, rgb, rng(80 + k)) as Pts));
    const photo = blurImage(img, 1);
    addNoise(photo, 3, 11);

    const out = applyFilter(autoFix(photo, { beforeLook: true }).image, "auto");
    expect(left(out, strokes, name === "red" ? red : blue)).toBeGreaterThan(0.95);
    // the paper inside of the frame, wherever the picture has nothing but paper
    const seen: number[] = [0, 0, 0];
    let all = 0;
    for (let y = 1100; y < 1240; y++) {
      for (let x = 320; x < 740; x++) {
        const i = 4 * (y * 1000 + x);
        if ([0, 1, 2].some((c) => Math.abs(img.data[i + c] - paper[c]) > 2 || Math.abs(img.data[i + 4 * 4 + c] - paper[c]) > 2 || Math.abs(img.data[i - 4 * 4 + c] - paper[c]) > 2 || Math.abs(img.data[i + 4 * 4000 + c] - paper[c]) > 2 || Math.abs(img.data[i - 4 * 4000 + c] - paper[c]) > 2)) continue;
        all++;
        for (let c = 0; c < 3; c++) seen[c] += out.data[i + c];
      }
    }
    expect(all).toBeGreaterThan(10_000);
    for (const c of seen) expect(c / all).toBeGreaterThan(252);
  });
});
