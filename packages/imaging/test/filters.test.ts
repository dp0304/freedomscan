import { describe, expect, it } from "vitest";
import {
  analyzeFilter,
  applyFilter,
  chooseAutoFilter,
  enhanceWhiteboard,
  fadeRuledLines,
  type RgbaImage,
  removeShadows,
} from "../src/index.ts";
import { drawPolyline, drawSegment, fillRectRgb, luma, pixel, rng, solid } from "./helpers.ts";

const W = 900;
const H = 1200;

/** Text page; optional colored logo, gray photo block, and multiplicative shading + shadow. */
function page(opts: { color?: boolean; photo?: boolean; shade?: boolean } = {}): RgbaImage {
  const img = solid(W, H, [242, 240, 235]);
  const rand = rng(4);
  for (let row = 0; row < 30; row++) {
    const y = 120 + row * 32;
    let x = 80;
    while (x < 800) {
      const len = 20 + rand() * 60;
      drawSegment(img, { x, y }, { x: Math.min(820, x + len), y }, 4, [25, 25, 30]);
      x += len + 14;
    }
  }
  if (opts.color) {
    fillRectRgb(img, 600, 40, 120, 50, [200, 30, 40]);
    fillRectRgb(img, 80, 40, 60, 50, [30, 70, 190]);
  }
  if (opts.photo) {
    for (let y = 500; y < 800; y++) {
      for (let x = 300; x < 700; x++) {
        const v = 40 + ((x - 300) / 400) * 120 + Math.sin(y / 20) * 15;
        img.data.set([v, v, v], (y * W + x) * 4);
      }
    }
  }
  if (opts.shade) {
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        // smooth falloff + a soft-edged shadow (≈ 60 px penumbra) in the lower right
        const sx = Math.min(1, Math.max(0, (x - 570) / 60));
        const sy = Math.min(1, Math.max(0, (y - 670) / 60));
        const f = 1 - 0.45 * (x / W) * (y / H) - 0.15 * sx * sy;
        const p = (y * W + x) * 4;
        for (let c = 0; c < 3; c++) img.data[p + c] *= f;
      }
    }
  }
  return img;
}

describe("filters", () => {
  const clean = page();
  const shaded = page({ shade: true });
  const isPaper = (i: number) => clean.data[i * 4] > 200;
  const isInk = (i: number) => clean.data[i * 4] < 60;

  it("bw: shaded page → pure black ink on pure white paper", () => {
    const bw = applyFilter(shaded, "bw");
    let paperWhite = 0;
    let paperN = 0;
    let inkBlack = 0;
    let inkN = 0;
    for (let i = 0; i < W * H; i++) {
      const v = bw.data[i * 4];
      expect(v === 0 || v === 255).toBe(true);
      if (isPaper(i)) {
        paperN++;
        if (v === 255) paperWhite++;
      } else if (isInk(i)) {
        inkN++;
        if (v === 0) inkBlack++;
      }
    }
    expect(paperWhite / paperN).toBeGreaterThan(0.995);
    expect(inkBlack / inkN).toBeGreaterThan(0.98);
  });

  it("removeShadows: even white paper, ink stays dark", () => {
    const out = removeShadows(shaded);
    let s = 0;
    let s2 = 0;
    let c = 0;
    let ink = 0;
    let ic = 0;
    for (let i = 0; i < W * H; i++) {
      const v = out.data[i * 4];
      if (isPaper(i)) {
        s += v;
        s2 += v * v;
        c++;
      } else if (isInk(i)) {
        ink += v;
        ic++;
      }
    }
    const mean = s / c;
    expect(mean).toBeGreaterThan(245);
    expect(Math.sqrt(s2 / c - mean * mean)).toBeLessThan(8);
    expect(ink / ic).toBeLessThan(70);
    // input paper spans ~130..242 because of the shading
    expect(pixel(shaded, 880, 1180)[0]).toBeLessThan(140);
  });

  it("removeShadows keeps photo tones and colored fills (no wash-out)", () => {
    const img = page({ photo: true, color: true });
    const out = removeShadows(img);
    const meanL = (im: RgbaImage, x0: number, y0: number, x1: number, y1: number) => {
      let s = 0;
      let c = 0;
      for (let y = y0; y < y1; y += 4) for (let x = x0; x < x1; x += 4) {
        s += luma(pixel(im, x, y));
        c++;
      }
      return s / c;
    };
    const before = meanL(img, 320, 520, 680, 780);
    const after = meanL(out, 320, 520, 680, 780);
    expect(Math.abs(after - before)).toBeLessThan(0.15 * before + 10);
    const red = pixel(out, 660, 65);
    expect(red[0]).toBeGreaterThan(150);
    expect(red[1]).toBeLessThan(90);
  });

  it("grayscale has R = G = B; color keeps hue", () => {
    const img = page({ color: true, shade: true });
    const g = applyFilter(img, "grayscale");
    for (let p = 0; p < g.data.length; p += 4 * 97) {
      expect(g.data[p]).toBe(g.data[p + 1]);
      expect(g.data[p + 1]).toBe(g.data[p + 2]);
    }
    const c = applyFilter(img, "color");
    const blue = pixel(c, 110, 65);
    expect(blue[2]).toBeGreaterThan(blue[0] + 80);
    expect(luma(pixel(c, 450, 105))).toBeGreaterThan(245); // paper between text rows
  });

  it("auto picks the clear look for every page, whatever is on it, and natural tones for a photo", () => {
    for (const [opts, reason] of [
      [{}, "text"],
      [{ shade: true }, "text"],
      [{ color: true }, "color_content"],
      [{ photo: true, shade: true }, "gray_content"],
    ] as const) {
      const a = analyzeFilter(page(opts));
      expect([a.mode, a.reason]).toEqual(["clear", reason]);
    }
    const auto = applyFilter(page({ color: true }), "auto");
    expect(pixel(auto, 660, 65)[0]).toBeGreaterThan(150);
    const picture = page();
    fillRectRgb(picture, 80, 100, 740, 930, [70, 130, 180]); // one line is left below it: a caption
    expect(chooseAutoFilter(picture)).toBe("enhance");
    const article = page();
    fillRectRgb(article, 80, 100, 740, 640, [70, 130, 180]); // half a page of text below the picture
    expect(chooseAutoFilter(article)).toBe("clear");
  });

  it("enhanceWhiteboard: board → white, faint marker → deeper and more saturated", () => {
    const board = solid(600, 400, [200, 205, 198]);
    // uneven lighting + a glare spot
    for (let y = 0; y < 400; y++) {
      for (let x = 0; x < 600; x++) {
        const p = (y * 600 + x) * 4;
        const f = 0.85 + 0.15 * (x / 600) + 0.25 * Math.exp(-((x - 300) ** 2 + (y - 120) ** 2) / 4000);
        for (let c = 0; c < 3; c++) board.data[p + c] = Math.min(255, board.data[p + c] * f);
      }
    }
    drawPolyline(board, [{ x: 80, y: 200 }, { x: 200, y: 140 }, { x: 320, y: 220 }, { x: 520, y: 150 }], 6, [120, 140, 190]);
    const out = enhanceWhiteboard(board);
    expect(luma(pixel(out, 40, 40))).toBeGreaterThan(245);
    expect(luma(pixel(out, 300, 120))).toBeGreaterThan(245); // glare gone
    const before = pixel(board, 200, 140);
    const after = pixel(out, 200, 140);
    const sat = (c: number[]) => Math.max(c[0], c[1], c[2]) - Math.min(c[0], c[1], c[2]);
    expect(luma(after)).toBeLessThan(luma(before) - 12);
    expect(sat(after)).toBeGreaterThan(sat(before) + 20);
  });

  it("fadeRuledLines fades the ruling but keeps handwriting", () => {
    const nb = solid(800, 1000, [250, 250, 246]);
    for (let y = 80; y < 1000; y += 40) drawSegment(nb, { x: 0, y }, { x: 800, y: y + 1 }, 2, [150, 185, 225]);
    drawSegment(nb, { x: 90, y: 0 }, { x: 90, y: 1000 }, 2, [230, 120, 130]); // margin line
    const hw = [
      { x: 150, y: 150 },
      { x: 220, y: 105 },
      { x: 300, y: 170 },
      { x: 380, y: 110 },
      { x: 460, y: 165 },
    ];
    drawPolyline(nb, hw, 4, [30, 40, 110]);
    const out = fadeRuledLines(nb);
    const darkness = (im: RgbaImage, x: number, y: number) => 250 - luma(pixel(im, x, y));
    // ruled line pixel well away from the handwriting
    expect(darkness(out, 650, 480)).toBeLessThan(0.3 * darkness(nb, 650, 480));
    expect(darkness(out, 90, 600)).toBeLessThan(0.35 * darkness(nb, 90, 600));
    // handwriting stroke centers keep their darkness
    let keep = 0;
    for (let k = 0; k < hw.length - 1; k++) {
      const mx = Math.floor((hw[k].x + hw[k + 1].x) / 2);
      const my = Math.floor((hw[k].y + hw[k + 1].y) / 2);
      keep += darkness(out, mx, my) / darkness(nb, mx, my);
    }
    expect(keep / (hw.length - 1)).toBeGreaterThan(0.9);
  });
});
