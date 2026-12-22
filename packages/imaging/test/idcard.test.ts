import { describe, expect, it } from "vitest";
import { computeIdCardLayout, layoutIdCard, type RgbaImage, type TextRenderer } from "../src/index.ts";
import { fillRectRgb, pixel, solid } from "./helpers.ts";

const front = solid(856, 540, [200, 40, 40]);
const back = solid(856, 540, [40, 60, 200]);

/** Fake text renderer: a block of "glyphs" with alpha, like a canvas fillText result. */
const renderText: TextRenderer = (text, sizePx) => {
  const w = Math.max(4, Math.round(text.length * sizePx * 0.6));
  const h = Math.max(4, Math.round(sizePx * 1.2));
  const img: RgbaImage = { width: w, height: h, data: new Uint8ClampedArray(w * h * 4) };
  for (let y = Math.round(h * 0.2); y < Math.round(h * 0.85); y++) {
    for (let x = 0; x < w; x++) {
      if (Math.floor(x / Math.max(1, sizePx * 0.3)) % 2 === 0) img.data[(y * w + x) * 4 + 3] = 255;
    }
  }
  return img;
};

function countDiff(a: RgbaImage, b: RgbaImage, r: { x: number; y: number; width: number; height: number }): number {
  let n = 0;
  for (let y = r.y; y < r.y + r.height; y++) {
    for (let x = r.x; x < r.x + r.width; x++) {
      const i = (y * a.width + x) * 4;
      if (Math.abs(a.data[i]! - b.data[i]!) + Math.abs(a.data[i + 1]! - b.data[i + 1]!) + Math.abs(a.data[i + 2]! - b.data[i + 2]!) > 12) n++;
    }
  }
  return n;
}

describe("ID card layout", () => {
  it("computes 300 dpi A4 and Letter layouts with ID-1 cards", () => {
    const a4 = computeIdCardLayout("A4");
    expect(a4.page).toEqual({ width: 2480, height: 3508 });
    expect([a4.front.width, a4.front.height]).toEqual([1011, 637]);
    expect(a4.back && [a4.back.width, a4.back.height]).toEqual([1011, 637]);
    expect(a4.back!.y).toBeGreaterThan(a4.front.y + a4.front.height);
    expect(Math.abs(a4.front.x + a4.front.width / 2 - 1240)).toBeLessThanOrEqual(1);
    const letter = computeIdCardLayout("Letter");
    expect(letter.page).toEqual({ width: 2550, height: 3300 });
    const one = computeIdCardLayout("A4", { hasBack: false });
    expect(one.back).toBeNull();
  });

  it("places front above back at true size", () => {
    const page = layoutIdCard(front, back, { paper: "A4" });
    expect([page.width, page.height]).toEqual([2480, 3508]);
    const l = computeIdCardLayout("A4");
    const f = pixel(page, l.front.x + 500, l.front.y + 300);
    const b = pixel(page, l.back!.x + 500, l.back!.y + 300);
    expect(f[0]).toBeGreaterThan(180);
    expect(b[2]).toBeGreaterThan(180);
    expect(pixel(page, 10, 10).slice(0, 3)).toEqual([255, 255, 255]);
    const single = layoutIdCard(front, null, { paper: "Letter" });
    expect([single.width, single.height]).toEqual([2550, 3300]);
  });

  it("tiles an injected watermark over the cards only", () => {
    const plain = layoutIdCard(front, back, { paper: "A4" });
    const marked = layoutIdCard(front, back, { paper: "A4", watermark: "僅供辦理護照使用", renderText });
    const l = computeIdCardLayout("A4");
    const changed = countDiff(plain, marked, l.front);
    expect(changed / (l.front.width * l.front.height)).toBeGreaterThan(0.03);
    expect(countDiff(plain, marked, { x: 0, y: 0, width: 2480, height: l.front.y - 2 })).toBe(0);
  });

  it("skips the watermark gracefully without a renderer", () => {
    const plain = layoutIdCard(front, back, { paper: "A4" });
    const marked = layoutIdCard(front, back, { paper: "A4", watermark: "Copy" });
    expect(countDiff(plain, marked, { x: 0, y: 0, width: 2480, height: 3508 })).toBe(0);
  });

  it("keeps portrait cards upright", () => {
    const portrait = solid(540, 856, [30, 160, 60]);
    fillRectRgb(portrait, 0, 0, 540, 100, [0, 0, 0]);
    const l = computeIdCardLayout("A4", { frontPortrait: true, hasBack: false });
    expect([l.front.width, l.front.height]).toEqual([637, 1011]);
    const page = layoutIdCard(portrait, null, { paper: "A4" });
    expect(pixel(page, l.front.x + 300, l.front.y + 600)[1]).toBeGreaterThan(130);
    expect(pixel(page, l.front.x + 300, l.front.y + 30)[1]).toBeLessThan(20);
  });
});
