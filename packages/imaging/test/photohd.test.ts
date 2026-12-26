import { describe, expect, it } from "vitest";
import { photoHd, resize, type RgbaImage } from "../src/index.ts";
import { fillEllipse, fillRectRgb, rng, solid } from "./helpers.ts";

/** A picture with round and slanted edges, colours, fine stripes and an even sky. */
function picture(w = 480, h = 360): RgbaImage {
  const img = solid(2 * w, 2 * h, [150, 178, 205]);
  fillRectRgb(img, 0, 1.3 * h, 2 * w, h, [70, 105, 70]);
  fillEllipse(img, 0.7 * w, h, 0.38 * w, 0.42 * h, [205, 60, 50]);
  fillEllipse(img, 0.7 * w, h, 0.2 * w, 0.22 * h, [240, 225, 190]);
  for (let y = 0; y < 2 * h; y++) {
    for (let x = Math.floor(1.2 * w); x < 1.9 * w; x++) {
      const p = 4 * (y * 2 * w + x);
      const slanted = (x + 0.45 * y) % 44 < 22;
      if (y > 0.25 * h && y < 1.6 * h && slanted) for (let c = 0; c < 3; c++) img.data[p + c] = [40, 45, 60][c];
    }
  }
  return resize(img, w, h);
}

function noisy(img: RgbaImage, sigma: number): RgbaImage {
  const out = { ...img, data: img.data.slice() };
  const r = rng(11);
  for (let p = 0; p < out.data.length; p++) if (p % 4 !== 3) out.data[p] = out.data[p] + sigma * (r() + r() + r() + r() + r() + r() - 3) * 1.414;
  return out;
}

const psnr = (a: RgbaImage, b: RgbaImage): number => {
  let s = 0;
  for (let p = 0; p < a.data.length; p++) s += (a.data[p] - b.data[p]) ** 2;
  return 10 * Math.log10((255 * 255 * a.data.length * 0.75) / s);
};

describe("photoHd", () => {
  it("takes grain away, keeps edges, and leaves a clean photo alone", () => {
    const clean = picture();
    const grainy = noisy(clean, 12);
    const r = photoHd(grainy, { scale: 1 });
    expect(r.steps).toEqual(["denoise"]);
    expect(r.noise).toBeGreaterThan(6); // (of the brightness: two thirds of that of one channel)
    expect(r.noise).toBeLessThan(10);
    expect(r.jpegQuality).toBeNull();
    expect(psnr(r.image, clean)).toBeGreaterThan(psnr(grainy, clean) + 8);
    const same = photoHd(clean, { scale: 1 });
    expect(same.steps).toEqual([]);
    expect(same.image.data).toEqual(clean.data);
  });

  it("doubles a small photo, sharper than plain interpolation", () => {
    const truth = picture();
    const small = resize(truth, truth.width / 2, truth.height / 2);
    const r = photoHd(small);
    expect([r.image.width, r.image.height]).toEqual([truth.width, truth.height]);
    expect(r.steps).toEqual(["upscale", "sharpen"]);
    expect(psnr(r.image, truth)).toBeGreaterThan(psnr(resize(small, truth.width, truth.height), truth) + 1.5);
  });
});
