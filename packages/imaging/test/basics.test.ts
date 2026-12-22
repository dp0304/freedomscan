import { describe, expect, it } from "vitest";
import { cloneImage, createImage, crop, grayToImage, resize, resizeToFit, rotate, toLuma } from "../src/index.ts";
import { pixel, solid } from "./helpers.ts";

function numbered(w: number, h: number) {
  const img = createImage(w, h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const p = (y * w + x) * 4;
      img.data[p] = x;
      img.data[p + 1] = y;
      img.data[p + 2] = 7;
      img.data[p + 3] = 255;
    }
  }
  return img;
}

describe("basics", () => {
  it("createImage fills and defaults to transparent black", () => {
    const a = createImage(3, 2);
    expect(a.data.length).toBe(24);
    expect([...a.data]).toEqual(new Array(24).fill(0));
    const b = createImage(2, 2, [10, 20, 30, 255]);
    expect([...b.data.subarray(12, 16)]).toEqual([10, 20, 30, 255]);
    expect(() => createImage(0, 3)).toThrow(RangeError);
  });

  it("toLuma uses Rec.601 weights", () => {
    const img = createImage(4, 1);
    img.data.set([255, 255, 255, 255, 255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255]);
    expect([...toLuma(img)]).toEqual([255, 77, 149, 29]);
  });

  it("crop clips to bounds and copies rows", () => {
    const img = numbered(10, 8);
    const c = crop(img, { x: 7, y: 5, width: 10, height: 10 });
    expect([c.width, c.height]).toEqual([3, 3]);
    expect(pixel(c, 0, 0).slice(0, 2)).toEqual([7, 5]);
    expect(pixel(c, 2, 2).slice(0, 2)).toEqual([9, 7]);
    expect(() => crop(img, { x: 20, y: 0, width: 5, height: 5 })).toThrow(RangeError);
  });

  it("rotate 90/180/270 clockwise maps pixels exactly", () => {
    const img = numbered(5, 3);
    const r90 = rotate(img, 90);
    expect([r90.width, r90.height]).toEqual([3, 5]);
    // input top-left goes to the top-right corner
    expect(pixel(r90, 2, 0).slice(0, 2)).toEqual([0, 0]);
    // input bottom-left goes to the top-left corner
    expect(pixel(r90, 0, 0).slice(0, 2)).toEqual([0, 2]);
    const r180 = rotate(img, 180);
    expect(pixel(r180, 0, 0).slice(0, 2)).toEqual([4, 2]);
    const r270 = rotate(img, 270);
    expect([r270.width, r270.height]).toEqual([3, 5]);
    expect(pixel(r270, 0, 4).slice(0, 2)).toEqual([0, 0]);
    // four quarter turns = identity
    const back = rotate(rotate(rotate(r90, 90), 90), 90);
    expect([...back.data]).toEqual([...img.data]);
  });

  it("resize preserves the mean when shrinking and is exact for integer factors", () => {
    const img = createImage(8, 4);
    for (let y = 0; y < 4; y++) {
      for (let x = 0; x < 8; x++) {
        const p = (y * 8 + x) * 4;
        const v = (x + y) % 2 ? 200 : 100;
        img.data.set([v, v, v, 255], p);
      }
    }
    const half = resize(img, 4, 2);
    for (let i = 0; i < half.data.length; i += 4) expect(half.data[i]).toBe(150);
    const up = resize(solid(2, 2, [10, 20, 30]), 6, 5);
    expect([up.width, up.height]).toEqual([6, 5]);
    expect(pixel(up, 3, 2)).toEqual([10, 20, 30, 255]);
    const fit = resizeToFit(solid(400, 100, [1, 2, 3]), 100);
    expect([fit.width, fit.height]).toEqual([100, 25]);
  });

  it("resize does not bleed color from transparent pixels", () => {
    const img = createImage(2, 1);
    img.data.set([255, 0, 0, 255, 0, 255, 0, 0]); // red opaque, green fully transparent
    const one = resize(img, 1, 1);
    expect(one.data[0]).toBe(255);
    expect(one.data[1]).toBe(0);
    expect(one.data[3]).toBe(128);
  });

  it("grayToImage and cloneImage", () => {
    const g = grayToImage(new Uint8Array([0, 128, 255, 64]), 2, 2);
    expect(pixel(g, 1, 0)).toEqual([128, 128, 128, 255]);
    const c = cloneImage(g);
    c.data[0] = 99;
    expect(g.data[0]).toBe(0);
  });
});
