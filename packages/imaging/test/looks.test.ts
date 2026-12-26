import { describe, expect, it } from "vitest";
import { applyFilter, type RgbaImage } from "../src/index.ts";
import { estimatePaper } from "../src/internal/paper.ts";
import { pictureGrid } from "../src/internal/scan.ts";
import { sparsePage } from "../src/internal/sparse.ts";
import { bigPrint, inkContrast } from "../src/looks.ts";
import { addNoise, blurImage, drawSegment, fillEllipse, fillRectRgb, solid } from "./helpers.ts";
import { scribble } from "./modes-synth.ts";
import { meanLuma, meanRgb, shadePage, textBlock } from "./scan-pages.ts";

const W = 1000;
const H = 1300;
const luma = (img: RgbaImage, x: number, y: number, r = 8) => {
  const [a, b, c] = meanRgb(img, { x: x - r, y: y - r, w: 2 * r, h: 2 * r });
  return 0.299 * a + 0.587 * b + 0.114 * c;
};

/** Mean colour at the ink's points. */
const meanInk = (img: RgbaImage, points: ReturnType<typeof textBlock>): number[] =>
  [0, 1, 2].map((c) => points.reduce((sum, [x, y]) => sum + img.data[(y * img.width + x) * 4 + c], 0) / points.length);

describe("looks", () => {
  it("clear brings faint text up to good print, and leaves show-through alone", () => {
    const img = solid(W, H, [240, 238, 230]);
    const print = textBlock(img, { x: 80, y: 80, w: 840, h: 300 }, { size: 26, width: 3, rgb: [40, 40, 44], seed: 1 });
    const pencil = textBlock(img, { x: 80, y: 500, w: 840, h: 300 }, { size: 26, width: 3, rgb: [150, 150, 150], seed: 2 });
    const ghost = textBlock(img, { x: 80, y: 920, w: 840, h: 300 }, { size: 26, width: 3, rgb: [214, 212, 205], seed: 3 });
    shadePage(img);
    addNoise(img, 5, 7);
    const o = applyFilter(img, "clear");
    expect(meanLuma(o, print)).toBeLessThan(30);
    expect(meanLuma(o, pencil)).toBeLessThan(60);
    expect(meanLuma(applyFilter(img, "color"), pencil)).toBeGreaterThan(100); // no other look does
    expect(meanLuma(o, ghost)).toBeGreaterThan(190);
    expect(luma(o, 500, 440)).toBeGreaterThan(252);
  });

  it("clear brings print under glare back, and leaves pale rules and the pattern of a card pale", () => {
    const img = solid(W, H, [190, 188, 182]);
    const print = textBlock(img, { x: 80, y: 80, w: 840, h: 460 }, { size: 26, width: 3, rgb: [40, 40, 44], seed: 21 });
    // a notebook's rules, and thin waves all over the lower part
    for (let y = 640; y <= 880; y += 48) fillRectRgb(img, 0, y, W, 2, [132, 152, 178]);
    for (let k = 0; k < 9; k++) {
      let last = { x: 0, y: 940 + 36 * k };
      for (let x = 10; x <= W; x += 10) {
        const next = { x, y: 940 + 36 * k + 14 * Math.sin(x / 60 + k) };
        drawSegment(img, last, next, 1.5, [150, 166, 184]);
        last = next;
      }
    }
    // the lamp's reflection: light on top of paper and ink alike
    for (let y = 0, i = 0; y < H; y++) {
      for (let x = 0; x < W; x++, i += 4) {
        const light = 170 * Math.exp(-((x - 640) ** 2 + (y - 300) ** 2) / (2 * 190 ** 2));
        for (let c = 0; c < 3; c++) img.data[i + c] = Math.min(255, img.data[i + c] * (1 - light / 400) + light);
      }
    }
    addNoise(img, 3, 22);
    const o = applyFilter(img, "clear");
    const near = (list: typeof print) => list.filter(([x, y]) => Math.hypot(x - 640, y - 300) < 150);
    expect(meanLuma(applyFilter(img, "color"), near(print))).toBeGreaterThan(90);
    expect(meanLuma(o, near(print))).toBeLessThan(50);
    for (const y of [640, 736, 880]) {
      const [r, , b] = meanRgb(o, { x: 100, y, w: 800, h: 2 });
      expect(r).toBeGreaterThan(120);
      expect(b - r).toBeGreaterThan(20);
    }
    const waves = meanRgb(o, { x: 50, y: 940, w: 900, h: 300 });
    expect(Math.min(...waves)).toBeGreaterThan(236);
  });

  it("clear deepens a washed-out pen in its own colour", () => {
    const img = solid(W, H, [240, 238, 230]);
    textBlock(img, { x: 80, y: 80, w: 840, h: 200 }, { size: 26, width: 3, rgb: [40, 40, 44], seed: 23 });
    const pen = textBlock(img, { x: 80, y: 700, w: 840, h: 300 }, { size: 34, width: 5, rgb: [150, 150, 214], seed: 24 });
    const before = meanInk(img, pen);
    const after = meanInk(applyFilter(img, "clear"), pen);
    expect(after[2] - after[0]).toBeGreaterThan(1.3 * (before[2] - before[0]));
    expect(after[0]).toBeLessThan(before[0] - 60);
  });

  it("coloured print keeps its colour in every look that deepens it: dark green, gold", () => {
    const img = solid(1000, 600, [240, 238, 232]);
    const green = textBlock(img, { x: 60, y: 60, w: 420, h: 80 }, { size: 74, width: 12, rgb: [22, 92, 44], seed: 31 });
    textBlock(img, { x: 60, y: 300, w: 500, h: 200 }, { size: 24, width: 3, rgb: [70, 70, 80], seed: 32 });
    const gold: ReturnType<typeof textBlock> = [];
    for (let k = 0, last = { x: 880, y: 160 }; k <= 90; k++) {
      const next = { x: 800 + 80 * Math.cos((k * Math.PI) / 45), y: 160 + 80 * Math.sin((k * Math.PI) / 45) };
      drawSegment(img, last, next, 6, [196, 156, 60]);
      gold.push([Math.round(next.x), Math.round(next.y)]);
      last = next;
    }
    addNoise(img, 3, 33);
    for (const mode of ["clear", "color", "enhance", "sharpen_strong", "whiteboard"] as const) {
      const o = applyFilter(img, mode);
      const [r, g, b] = meanInk(o, green);
      expect(g - Math.max(r, b), mode).toBeGreaterThan(35);
      expect(g, mode).toBeGreaterThan(50);
      const ring = meanInk(o, gold);
      expect(ring[0] - ring[2], mode).toBeGreaterThan(90);
      if (mode === "clear" || mode === "color") expect(meanLuma(o, gold), mode).toBeGreaterThan(95);
    }
  });

  it("clear prints a grey line evenly, also right beside big letters on a small card", () => {
    const img = solid(1000, 600, [240, 238, 232]);
    textBlock(img, { x: 60, y: 200, w: 260, h: 90 }, { size: 80, width: 14, rgb: [24, 30, 60], seed: 34 });
    const line = textBlock(img, { x: 330, y: 250, w: 600, h: 34 }, { size: 32, width: 4, rgb: [104, 104, 116], seed: 35 });
    addNoise(img, 3, 36);
    const o = applyFilter(img, "clear");
    const parts = [0, 1, 2, 3].map((k) => meanLuma(o, line.filter(([x]) => x >= 330 + 150 * k && x < 480 + 150 * k)));
    expect(Math.max(...parts)).toBeLessThan(50);
    expect(Math.max(...parts) - Math.min(...parts)).toBeLessThan(18);
  });

  it("clear prints lines in pencil evenly, also where black print stands above half of them", () => {
    const img = solid(W, H, [240, 238, 230]);
    textBlock(img, { x: 80, y: 80, w: 840, h: 220 }, { size: 26, width: 3, rgb: [40, 40, 44], seed: 1 });
    textBlock(img, { x: 80, y: 420, w: 400, h: 28 }, { size: 26, width: 3, rgb: [40, 40, 44], seed: 2 });
    const lines = [172, 162, 176].map((v, k) => textBlock(img, { x: 80, y: 480 + 60 * k, w: 840, h: 28 }, { size: 26, width: 3, rgb: [v, v, v], seed: 3 + k }));
    shadePage(img);
    addNoise(img, 5, 7);
    const o = applyFilter(img, "clear");
    const words = lines.map((line) => [0, 1, 2, 3].map((k) => meanLuma(o, line.filter(([x]) => x >= 80 + 210 * k && x < 290 + 210 * k))));
    expect(Math.max(...words.flat())).toBeLessThan(120); // (from 175)
    for (const parts of words) expect(Math.max(...parts) - Math.min(...parts)).toBeLessThan(45);
    expect(Math.max(...words.flat()) - Math.min(...words.flat())).toBeLessThan(55);
  });

  it("clear treats all of a dense page alike: a line of text is no rule", () => {
    const img = solid(1240, 1000, [214, 208, 196]);
    const lines = Array.from({ length: 20 }, (_, k) => textBlock(img, { x: 90, y: 60 + 44 * k, w: 1060, h: 13 }, { size: 11, width: 2, rgb: [46, 44, 42], seed: 60 + k, gap: 0 }));
    // the back of the sheet shines through
    lines.forEach((_, k) => textBlock(img, { x: 100, y: 78 + 44 * k, w: 1060, h: 13 }, { size: 11, width: 2, rgb: [176, 172, 162], seed: 160 + k, gap: 0 }));
    addNoise(img, 3, 90);
    const model = estimatePaper(img);
    const page = sparsePage(img, model);
    const print = bigPrint(page);
    const cells = inkContrast(page, pictureGrid({ ...model, paper: model.paper.map((v, i) => v | print[i]) }), print);
    const on = lines.map((line) => line.reduce((sum, [x, y]) => sum + cells[Math.floor((y * model.gh) / 1000) * model.gw + Math.floor((x * model.gw) / 1240)], 0) / line.length);
    expect(Math.max(...on)).toBeLessThan(10); // (of 32: a third more contrast)
  });

  it("clear prints soft rows of small print evenly, too", () => {
    let img = solid(1240, 1000, [204, 198, 186]);
    const lines = Array.from({ length: 16 }, (_, k) => textBlock(img, { x: 90, y: 60 + 56 * k, w: 1060, h: 20 }, { size: 18, width: 2.4, rgb: [62, 60, 58], seed: 260 + k, gap: 0 }));
    img = blurImage(img, 2, 3);
    addNoise(img, 3, 91);
    const o = applyFilter(img, "clear");
    const words = lines.flatMap((line) => [0, 1, 2, 3].map((k) => meanLuma(o, line.filter(([x]) => x >= 90 + 265 * k && x < 355 + 265 * k))));
    expect(Math.max(...words) - Math.min(...words)).toBeLessThan(25);
  });

  it("clear saves what a lamp has all but washed out", () => {
    const img = solid(W, H, [206, 208, 210]);
    const print = textBlock(img, { x: 80, y: 80, w: 840, h: 1000 }, { size: 30, width: 4, rgb: [44, 46, 48], seed: 48 });
    for (let y = 0, i = 0; y < H; y++) {
      for (let x = 0; x < W; x++, i += 4) {
        const light = Math.exp(-((x - 500) ** 2 + (y - 500) ** 2) / (2 * 330 ** 2));
        for (let c = 0; c < 3; c++) img.data[i + c] = Math.min(254, img.data[i + c] + (252 - img.data[i + c]) * 0.99 * light);
      }
    }
    addNoise(img, 2, 49);
    // (paper of 248, ink of 216 … 230)
    const faint = print.filter(([x, y]) => img.data[(y * W + x) * 4 + 1] > 216 && img.data[(y * W + x) * 4 + 1] < 230);
    expect(faint.length).toBeGreaterThan(50);
    expect(meanLuma(applyFilter(img, "color"), faint)).toBeGreaterThan(225);
    expect(meanLuma(applyFilter(img, "clear"), faint)).toBeLessThan(185);
    expect(luma(applyFilter(img, "clear"), 500, 1180, 60)).toBeGreaterThan(252);
  });

  it("clear keeps black print black under a warm lamp's reflection that overflows the photo", () => {
    const img = solid(W, H, [214, 202, 184]);
    const print = textBlock(img, { x: 80, y: 80, w: 840, h: 900 }, { size: 30, width: 4, rgb: [44, 41, 38], seed: 37 });
    for (let y = 0, i = 0; y < H; y++) {
      for (let x = 0; x < W; x++, i += 4) {
        const light = Math.exp(-((x - 500) ** 2 + (y - 500) ** 2) / (2 * 200 ** 2));
        const add = [185, 172, 150];
        for (let c = 0; c < 3; c++) img.data[i + c] = Math.min(255, img.data[i + c] + light * add[c]);
      }
    }
    addNoise(img, 3, 38);
    const o = applyFilter(img, "clear");
    const near = print.filter(([x, y]) => Math.hypot(x - 500, y - 500) < 170);
    const [r, , b] = meanInk(o, near);
    expect(Math.abs(r - b)).toBeLessThan(18);
    expect(meanLuma(o, near)).toBeLessThan(90);
  });

  it("whiteboard: what was wiped off is gone, every marker keeps its colour", () => {
    const img = solid(1200, 800, [206, 208, 204]);
    const pens = ([[30, 34, 40], [176, 40, 48], [38, 62, 168], [34, 112, 70]] as const).map((rgb, k) => textBlock(img, { x: 80, y: 60 + 130 * k, w: 700, h: 60 }, { size: 54, width: 7, rgb: [...rgb], seed: 40 + k }));
    const wiped = textBlock(img, { x: 80, y: 640, w: 700, h: 60 }, { size: 54, width: 6, rgb: [188, 190, 186], seed: 45 });
    shadePage(img);
    addNoise(img, 3, 46);
    const o = applyFilter(img, "whiteboard");
    const [black, red, blue, green] = pens.map((pen) => meanInk(o, pen));
    expect(Math.max(...black)).toBeLessThan(30);
    expect(red[0] - Math.max(red[1], red[2])).toBeGreaterThan(100);
    expect(blue[2] - Math.max(blue[0], blue[1])).toBeGreaterThan(80);
    expect(green[1] - Math.max(green[0], green[2])).toBeGreaterThan(40);
    expect(meanLuma(o, wiped)).toBeGreaterThan(250);
  });

  it("clear leaves the faces of photos in their own colour", () => {
    const img = solid(1000, 640, [238, 238, 234]);
    textBlock(img, { x: 50, y: 60, w: 480, h: 400 }, { size: 28, width: 3, rgb: [40, 40, 44], seed: 47 });
    fillRectRgb(img, 640, 60, 280, 380, [150, 170, 190]);
    fillEllipse(img, 780, 240, 90, 120, [214, 170, 140]);
    const face = { x: 740, y: 200, w: 80, h: 80 };
    const chroma = (rgb: number[]): number => Math.max(...rgb) - Math.min(...rgb);
    const before = chroma(meanRgb(img, face));
    expect(chroma(meanRgb(applyFilter(img, "clear"), face))).toBeLessThan(1.25 * before);
    expect(chroma(meanRgb(applyFilter(img, "color"), face))).toBeGreaterThan(1.25 * before);
  });

  it("invert: white on black with true colours; a blackboard becomes black on white", () => {
    const page = solid(W, H, [236, 230, 214]);
    const ink = textBlock(page, { x: 80, y: 80, w: 840, h: 500 }, { size: 26, width: 3, rgb: [40, 40, 44], seed: 4 });
    fillEllipse(page, 500, 900, 60, 60, [205, 60, 55]);
    shadePage(page);
    const dark = applyFilter(page, "invert");
    expect(luma(dark, 40, 640)).toBeLessThan(6);
    expect(meanLuma(dark, ink)).toBeGreaterThan(225);
    const [r, g, b] = meanRgb(dark, { x: 480, y: 880, w: 40, h: 40 });
    expect(r - (g + b) / 2).toBeGreaterThan(80);

    const board = solid(W, H, [42, 74, 60]);
    const chalk = textBlock(board, { x: 80, y: 80, w: 840, h: 900 }, { size: 34, width: 5, rgb: [214, 216, 210], seed: 5 });
    shadePage(board);
    const light = applyFilter(board, "invert");
    expect(luma(light, 40, 1100)).toBeGreaterThan(245);
    expect(meanLuma(light, chalk)).toBeLessThan(60);
  });

  it("brighten and no_shadow even out the light but keep yellow paper yellow", () => {
    const img = solid(W, H, [226, 208, 128]);
    textBlock(img, { x: 80, y: 80, w: 840, h: 400 }, { size: 26, width: 3, rgb: [40, 40, 44], seed: 6 });
    shadePage(img);
    const spread = (o: RgbaImage) => {
      const v = [60, 350, 650, 940].flatMap((x) => [600, 900, 1250].map((y) => luma(o, x, y)));
      return Math.max(...v) - Math.min(...v);
    };
    expect(spread(img)).toBeGreaterThan(60);
    for (const [mode, left] of [["no_shadow", 4], ["brighten", 20]] as const) {
      const o = applyFilter(img, mode);
      expect(spread(o), mode).toBeLessThan(left);
      const [r, , b] = meanRgb(o, { x: 450, y: 700, w: 60, h: 60 });
      expect(r - b, mode).toBeGreaterThan(80);
      expect(luma(o, 500, 700), mode).toBeGreaterThan(215);
    }
    expect(luma(applyFilter(img, "color"), 500, 700)).toBeGreaterThan(252); // (magic colour bleaches it)
  });

  it("no_handwriting takes the pen away, not the coloured logo and name at the top", () => {
    const [w, h] = [1240, 1700];
    const img = solid(w, h, [240, 238, 230]);
    fillRectRgb(img, 90, 80, 120, 120, [30, 84, 170]);
    fillEllipse(img, 150, 140, 30, 30, [240, 238, 230]);
    const name = textBlock(img, { x: 240, y: 90, w: 520, h: 50 }, { size: 40, width: 7, rgb: [30, 84, 170], seed: 11 });
    const print = textBlock(img, { x: 90, y: 300, w: 1060, h: 700 }, { size: 26, width: 3, rgb: [40, 40, 44], seed: 12 });
    for (let k = 0; k < 5; k++) scribble(img, null, 130, 1150 + 90 * k, 14, 40, 4, [36, 62, 160], 60 + k);
    addNoise(img, 4, 9);
    const o = applyFilter(img, "no_handwriting");
    const [r, , b] = meanRgb(o, { x: 95, y: 85, w: 20, h: 110 });
    expect(b - r).toBeGreaterThan(90);
    expect(Math.abs(meanLuma(o, name) - meanLuma(img, name))).toBeLessThan(35);
    expect(meanLuma(o, print)).toBeLessThan(meanLuma(img, print)); // (deeper, none of it gone)
    const pen = { x: 120, y: 1100, w: 900, h: 500 };
    expect(luma(img, 400, 1300, 200)).toBeLessThan(230);
    expect(Math.min(...meanRgb(o, pen))).toBeGreaterThan(249);
  });
});
