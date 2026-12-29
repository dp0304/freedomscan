/** Fingers that hold a page, and what only looks like one. */
import { describe, expect, it } from "vitest";
import { detectFingers, type Point, removeFingers, type RgbaImage } from "../src/index.ts";
import { addNoise, drawFinger, fillEllipse, fillRectRgb, luma, pixel, type RGB, rng, solid } from "./helpers.ts";

const [W, H] = [800, 1100];
const INK: RGB = [34, 34, 38];
const SKINS: Record<string, RGB> = { light: [236, 188, 160], olive: [198, 142, 104], dark: [104, 68, 50] };

/** A page with lines of words, but for a margin of 70. */
function page(paper: RGB): RgbaImage {
  const img = solid(W, H, paper);
  const r = rng(3);
  for (let y = 80; y < H - 80; y += 34) {
    for (let x = 70; x < W - 120; ) {
      const long = 20 + 50 * r();
      fillRectRgb(img, Math.round(x), y, Math.round(long), 9, INK);
      x += long + 14;
    }
  }
  return img;
}

function lit(img: RgbaImage, light: RGB): RgbaImage {
  for (let p = 0; p < img.data.length; p += 4) for (let c = 0; c < 3; c++) img.data[p + c] *= light[c];
  addNoise(img, 3, 9);
  return img;
}

const colour = (img: RgbaImage, x: number, y: number, r = 6): number[] => {
  const sum = [0, 0, 0];
  for (let v = y - r; v <= y + r; v++) for (let u = x - r; u <= x + r; u++) pixel(img, u, v).slice(0, 3).forEach((k, c) => (sum[c] += k));
  return sum.map((v) => v / (2 * r + 1) ** 2);
};
const apart = (a: number[], b: number[]): number => Math.max(...a.map((v, c) => Math.abs(v - b[c])));

const SHADOW = { dx: 6, dy: 12, depth: 0.25, soft: 18 };
const right: Point = { x: W - 95, y: 560 };

describe("fingers", () => {
  it("finds them on white and coloured paper, in every light and with every skin, and leaves paper in their place", { timeout: 30_000 }, () => {
    const papers: RGB[] = [[240, 239, 234], [246, 204, 208], [244, 226, 150]];
    const lights: RGB[] = [[1, 1, 1], [1, 0.83, 0.58], [0.78, 0.9, 1], [0.45, 0.43, 0.38]];
    for (const paper of papers) {
      for (const [k, light] of lights.entries()) {
        for (const skin of Object.values(SKINS)) {
          const img = page(paper);
          drawFinger(img, right, 0.1, 31, skin, SHADOW);
          lit(img, light);
          const { boxes } = detectFingers(img);
          const what = `paper ${paper}, light ${k}, skin ${skin}`;
          expect(boxes.length, what).toBe(1);
          expect(Math.abs(boxes[0].x - (right.x - 31)), what).toBeLessThan(12);
          expect(Math.abs(boxes[0].height - 66), what).toBeLessThan(26);
          const out = removeFingers(img);
          expect(apart(colour(out, right.x, right.y), colour(img, W - 30, 300)), what).toBeLessThan(7);
          expect(pixel(out, 80, 82), what).toEqual(pixel(img, 80, 82)); // print elsewhere
        }
      }
    }
  });

  it("finds two side by side, a thumb from a corner and one from above", () => {
    const img = page([240, 239, 234]);
    drawFinger(img, { x: 90, y: 300 }, Math.PI, 28, SKINS.light, SHADOW);
    drawFinger(img, { x: 78, y: 366 }, Math.PI, 28, SKINS.light, SHADOW);
    drawFinger(img, { x: W - 80, y: H - 90 }, 0.8, 38, SKINS.light, SHADOW);
    drawFinger(img, { x: 420, y: 45 }, -Math.PI / 2 + 0.3, 30, SKINS.light, SHADOW);
    addNoise(img, 3, 4);
    expect(detectFingers(img).boxes.length).toBe(3);
    const out = removeFingers(img);
    for (const [x, y] of [[60, 300], [50, 366], [W - 70, H - 80], [425, 30]]) expect(luma(colour(out, x, y)), `${x}, ${y}`).toBeGreaterThan(228);
  });

  it("takes a painted nail with the finger", () => {
    for (const paint of [[190, 22, 40], [30, 34, 80], [30, 140, 140]] as RGB[]) {
      const img = page([240, 239, 234]);
      drawFinger(img, right, 0, 31, SKINS.light, SHADOW);
      fillEllipse(img, right.x - 2, right.y, 36, 20, paint);
      addNoise(img, 3, 4);
      const out = removeFingers(img);
      for (const x of [right.x - 34, right.x, right.x + 24]) expect(apart(colour(out, x, right.y, 3), [240, 239, 234]), `${paint} at ${x}`).toBeLessThan(9);
    }
  });

  it("does not let print beside a finger run into its place, and does not touch that print", () => {
    const img = page([240, 239, 234]);
    const red: RGB = [205, 40, 38];
    fillRectRgb(img, W - 200, 600, 200, 150, red);
    drawFinger(img, { x: W - 95, y: 568 }, 0, 31, SKINS.light, SHADOW);
    addNoise(img, 3, 4);
    const out = removeFingers(img);
    expect(apart(colour(out, W - 95, 560), [240, 239, 234])).toBeLessThan(9);
    expect(apart(colour(out, W - 150, 700), red)).toBeLessThan(4);
  });

  it("lifts a shadow with a hard edge without leaving a line, and keeps the letters in it", () => {
    const paper: RGB = [240, 239, 234];
    const img = page(paper);
    fillRectRgb(img, W - 150, 610, 46, 9, INK); // a word that lies half in the shadow
    drawFinger(img, right, 0.1, 31, SKINS.olive, { dx: -14, dy: 34, depth: 0.3, soft: 1 });
    addNoise(img, 3, 4);
    const out = removeFingers(img);
    const level = luma(paper);
    let dark = 0;
    for (let y = 600; y < 656; y++) for (let x = W - 100; x < W; x++) if (luma([...pixel(out, x, y)].slice(0, 3)) < 0.93 * level) dark++;
    expect(dark).toBeLessThan(20); // of 5600: here the shadow ended
    for (const x of [W - 140, W - 112]) expect(luma(colour(out, x, 614, 2)), `word at ${x}`).toBeLessThan(80);
  });

  it("keeps the shaded head of a table that a finger lies on", () => {
    for (const grey of [[226, 226, 224], [198, 198, 196]] as RGB[]) {
      const img = page([240, 239, 234]);
      fillRectRgb(img, 40, 536, W - 80, 50, grey);
      drawFinger(img, right, 0.1, 31, SKINS.light, SHADOW);
      addNoise(img, 3, 4);
      const out = removeFingers(img);
      for (const x of [W - 145, W - 160, W - 200]) expect(apart(colour(out, x, 560), grey), `${grey} at ${x}`).toBeLessThan(8);
      expect(apart(colour(out, W - 60, 620), [240, 239, 234])).toBeLessThan(7);
    }
  });

  it("leaves portraits that the edge cuts, and pages with pictures", () => {
    const portrait = page([240, 239, 234]);
    fillEllipse(portrait, W - 20, 430, 84, 104, [58, 44, 38]); // hair
    drawFinger(portrait, { x: W - 38, y: 440 }, 0, 56, SKINS.light); // a round face, lit from the front
    for (const [x, y, rx, ry] of [[W - 58, 424, 7, 4], [W - 18, 424, 7, 4], [W - 38, 474, 13, 4]]) fillEllipse(portrait, x, y, rx, ry, [92, 40, 40]);

    const magazine = page([240, 239, 234]);
    fillRectRgb(magazine, 90, 640, 330, 240, [70, 112, 88]);
    drawFinger(magazine, right, 0.1, 31, SKINS.light, SHADOW);
    for (const [name, img] of Object.entries({ portrait, magazine })) {
      addNoise(img, 3, 4);
      expect(detectFingers(img).boxes, name).toEqual([]);
    }
  });

  it("leaves what is printed in the colour of skin at the edge: tabs, bars and pictures", () => {
    const tab = page([240, 239, 234]);
    fillRectRgb(tab, W - 60, 200, 60, 130, [240, 190, 160]);
    fillRectRgb(tab, 0, 700, 90, 70, [214, 160, 128]);
    fillEllipse(tab, W, 800, 80, 60, [222, 168, 138]);

    const glare = page([240, 239, 234]); // a tab under a lamp, lighter towards one side
    for (let x = W - 90; x < W; x++) fillRectRgb(glare, x, 400, 1, 110, [205 + 0.5 * (x - W + 90), 152 + 0.8 * (x - W + 90), 120 + 1.1 * (x - W + 90)]);

    const picture = page([240, 239, 234]); // a person before a wall: round, but with no paper around it
    fillRectRgb(picture, W - 240, 300, 240, 300, [96, 122, 140]);
    drawFinger(picture, { x: W - 90, y: 450 }, 0, 50, SKINS.light);
    for (const [name, img] of Object.entries({ tab, glare, picture })) {
      addNoise(img, 3, 4);
      expect(detectFingers(img).boxes, name).toEqual([]);
      expect(removeFingers(img).data, name).toEqual(img.data);
    }
  });

  it("leaves photographs alone", () => {
    const img = solid(W, H, [0, 0, 0]);
    const r = rng(5);
    for (let y = 0, p = 0; y < H; y++) {
      for (let x = 0; x < W; x++, p += 4) {
        const v = y / H;
        const c = v < 0.5 ? [90 + 140 * v, 120 + 110 * v, 170 + 40 * v] : [60 + 40 * r(), 72 + 40 * r(), 44 + 30 * r()];
        img.data.set(c, p);
      }
    }
    drawFinger(img, { x: W - 200, y: 420 }, 0, 60, SKINS.light);
    expect(detectFingers(img).boxes).toEqual([]);
  });
});
