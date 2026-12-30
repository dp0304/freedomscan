import { describe, expect, it } from "vitest";
import { applyFilter, detectWatermark, removeWatermark, type RgbaImage } from "../src/index.ts";
import { addNoise, blurImage, drawSegment, fillRectRgb, type RGB, solid } from "./helpers.ts";
import { both, same } from "./native-pages.ts";
import { scanPage, shadePage, textBlock } from "./scan-pages.ts";

const W = 1130;
const H = 1600;

/** Letters made of straight strokes in a unit square. */
const LETTERS: Record<string, [number, number, number, number][]> = {
  E: [[0, 0, 0, 1], [0, 0, 0.7, 0], [0, 0.5, 0.6, 0.5], [0, 1, 0.7, 1]],
  H: [[0, 0, 0, 1], [0.7, 0, 0.7, 1], [0, 0.5, 0.7, 0.5]],
  T: [[0, 0, 0.8, 0], [0.4, 0, 0.4, 1]],
  F: [[0, 0, 0, 1], [0, 0, 0.7, 0], [0, 0.5, 0.6, 0.5]],
  L: [[0, 0, 0, 1], [0, 1, 0.7, 1]],
};

/** Draws a word in black on a white layer, turned by `deg` (positive = rising to the right). */
function word(layer: RgbaImage, text: string, x: number, y: number, size: number, width: number, deg: number): void {
  const c = Math.cos((deg * Math.PI) / 180);
  const s = -Math.sin((deg * Math.PI) / 180);
  [...text].forEach((ch, k) => {
    for (const [ax, ay, bx, by] of LETTERS[ch]) {
      const at = (u: number, v: number) => ({ x: x + ((k + u) * c - v * s) * size, y: y + ((k + u) * s + v * c) * size });
      drawSegment(layer, at(ax, ay), at(bx, by), width, [0, 0, 0]);
    }
  });
}

/** The page with ink of `rgb` and strength `alpha` wherever the layer is black. */
function printed(page: RgbaImage, layer: RgbaImage, rgb: RGB, alpha: number): RgbaImage {
  const out = { ...page, data: new Uint8ClampedArray(page.data) };
  for (let p = 0; p < out.data.length; p += 4) {
    const a = alpha * (1 - layer.data[p] / 255);
    for (let k = 0; k < 3; k++) out.data[p + k] = out.data[p + k] * (1 - a) + rgb[k] * a;
  }
  return out;
}

/** Text, a table with a shaded head, a seal, a signature. */
function letter(): RgbaImage {
  const { img } = scanPage({ w: W, h: H, stamp: true, signature: true });
  textBlock(img, { x: 90, y: 620, w: 950, h: 160 }, { size: 26, width: 3, rgb: [30, 30, 36], seed: 9 });
  fillRectRgb(img, 90, 850, 950, 44, [214, 218, 226]);
  for (let y = 850; y <= 1026; y += 44) fillRectRgb(img, 90, y, 950, 2, [70, 70, 74]);
  for (const x of [90, 400, 720, 1038]) fillRectRgb(img, x, 850, 2, 178, [70, 70, 74]);
  textBlock(img, { x: 120, y: 860, w: 900, h: 26 }, { size: 24, width: 3, rgb: [30, 30, 36], seed: 10 });
  return img;
}
function photographed(img: RgbaImage): RgbaImage {
  shadePage(img);
  const soft = blurImage(img, 1, 1);
  addNoise(soft, 3, 5);
  return soft;
}

/** Mean difference to `truth` over the pixels of the layer, on paper and on print. */
function errors(a: RgbaImage, truth: RgbaImage, layer: RgbaImage): { paper: number; print: number; outside: number } {
  const sum = [0, 0, 0];
  const n = [0, 0, 0];
  for (let p = 0; p < a.data.length; p += 4) {
    const k = layer.data[p] > 200 ? 2 : truth.data[p + 1] < 110 ? 1 : 0;
    sum[k] += Math.abs(a.data[p + 1] - truth.data[p + 1]);
    n[k]++;
  }
  return { paper: sum[0] / n[0], print: sum[1] / n[1], outside: sum[2] / n[2] };
}

describe("removeWatermark", () => {
  const truth = photographed(letter());

  it("lifts broad and small repeated marks off, behind the print and over it, and leaves the print", () => {
    const large = solid(W, H, [255, 255, 255]);
    word(large, "THE", 190, 1130, 330, 48, 40);
    const small = solid(W, H, [255, 255, 255]);
    for (let y = 60; y < H; y += 190) for (let x = -80; x < W; x += 330) word(small, "HELFT", x, y, 34, 5, 28);
    for (const [layer, rgb, alpha] of [
      [large, [110, 110, 110], 0.26],
      [large, [225, 40, 40], 0.24],
      [small, [90, 110, 200], 0.34],
    ] as [RgbaImage, RGB, number][]) {
      const marked = photographed(printed(letter(), layer, rgb, alpha));
      const { found, confidence, image } = removeWatermark(marked);
      const before = errors(marked, truth, layer);
      const after = errors(image, truth, layer);
      expect(found, String(rgb)).toBe(true);
      expect(confidence).toBeGreaterThan(0.6);
      expect(after.paper, `paper ${before.paper} ${rgb}`).toBeLessThan(0.3 * before.paper);
      expect(after.print, `print ${before.print} ${rgb}`).toBeLessThan(16);
      expect(after.outside).toBeLessThan(1);
    }
  });

  it("lifts the same off in Rust", { timeout: 30_000 }, () => {
    const layer = solid(W, H, [255, 255, 255]);
    word(layer, "THE", 190, 1130, 330, 48, 40);
    const [ts, rust] = both(photographed(printed(letter(), layer, [110, 110, 110], 0.26)), (img) => [removeWatermark(img), detectWatermark(img), removeWatermark(truth)]);
    expect(ts.map((r) => r.found)).toEqual([true, true, false]);
    same(ts, rust, "it");
  });

  it("finds nothing on pages without one: shaded cells, seals, pencil and photos stay", () => {
    const pages = [truth, scanPage({ photo: true, portrait: true, stamp: true, block: true, shade: true }).img];
    const pencil = letter();
    textBlock(pencil, { x: 90, y: 1080, w: 900, h: 120 }, { size: 40, width: 2.4, rgb: [165, 165, 172], seed: 12 });
    pages.push(photographed(pencil));
    for (const img of pages) {
      expect(detectWatermark(img).found).toBe(false);
      expect(removeWatermark(img).image).toBe(img);
    }
    // the look then is the clean colour look
    expect(applyFilter(truth, "no_watermark").data).toEqual(applyFilter(truth, "color").data);
  });
});
