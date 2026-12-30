import { describe, expect, it } from "vitest";
import { countObjects, type CountedObject, type Point, type RgbaImage } from "../src/index.ts";
import { addNoise, blurImage, drawSegment, fillEllipse, rng, texturedBackground } from "./helpers.ts";
import { both, same } from "./native-pages.ts";

/** Ends of bars in a pile: rows that stand in the gaps of the row below, each of another tone. */
function pile(): { img: RgbaImage; middles: Point[] } {
  const img = texturedBackground(900, 640, 4, [52, 48, 44], 16);
  const r = rng(8);
  const middles: Point[] = [];
  for (let j = 0; j < 9; j++) {
    for (let i = 0; i < 14 - (j % 2); i++) {
      if (i === 6 && j === 3) continue; // (one is missing)
      const x = 120 + 50 * i + (j % 2) * 25 + 2 * (r() - 0.5);
      const y = 90 + 44 * j + 2 * (r() - 0.5);
      const tone = 0.75 + 0.45 * r();
      fillEllipse(img, x, y, 24.2, 24.2, [92 * tone, 78 * tone, 68 * tone]);
      fillEllipse(img, x - 1, y - 1, 20.5, 20.5, [178 * tone, 156 * tone, 140 * tone]);
      middles.push({ x, y });
    }
  }
  const out = blurImage(img, 1);
  addNoise(out, 7, 3);
  return { img: out, middles };
}

/** Every thing found once, and nothing else; the largest distance from the true middles. */
function compare(found: readonly CountedObject[], middles: readonly Point[]): number {
  expect(found.length).toBe(middles.length);
  let worst = 0;
  for (const m of middles) worst = Math.max(worst, Math.min(...found.map((o) => Math.hypot(o.x - m.x, o.y - m.y))));
  return worst;
}

describe("countObjects", () => {
  it("counts a pile of round bars from one tap, also in only a part of the picture", () => {
    const { img, middles } = pile();
    const tapped = countObjects(img, { example: { x: middles[60].x + 5, y: middles[60].y - 4 } });
    expect(compare(tapped.objects, middles)).toBeLessThan(5);
    expect(tapped.example?.radius).toBeGreaterThan(20);
    expect(tapped.example?.radius).toBeLessThan(27);
    for (const o of tapped.objects) expect(Math.abs(o.radius - 24)).toBeLessThan(5);
    expect(tapped.clear).toBeGreaterThan(0.9);
    const left = countObjects(img, { example: middles[60], region: { x: 0, y: 0, width: 380, height: 640 } });
    expect(left.objects.length).toBe(middles.filter((m) => m.x < 380).length);
  });

  it("counts them from a box around one, and without any help", () => {
    const { img, middles } = pile();
    const boxed = countObjects(img, { example: { x: middles[20].x - 25, y: middles[20].y - 25, width: 50, height: 50 } });
    expect(compare(boxed.objects, middles)).toBeLessThan(5);
    expect(compare(countObjects(img).objects, middles)).toBeLessThan(5);
  }, 20_000);

  it("counts the same in Rust", { timeout: 30_000 }, () => {
    const { img, middles } = pile();
    const [ts, rust] = both(img, (img) => [
      countObjects(img, { example: middles[60] }),
      countObjects(img, { example: { x: middles[20].x - 25, y: middles[20].y - 25, width: 50, height: 50 }, region: [{ x: 90, y: 30 }, { x: 800, y: 90 }, { x: 620, y: 560 }, { x: 60, y: 400 }] }),
      countObjects(img),
    ]);
    same(ts, rust, "it");
  });

  it("finds nothing where nothing is", () => {
    const { img } = pile();
    const table = texturedBackground(900, 640, 9, [186, 170, 150], 6);
    addNoise(table, 9, 2);
    const plain: RgbaImage = { width: 300, height: 200, data: new Uint8ClampedArray(300 * 200 * 4).fill(200) };
    for (const [photo, example] of [[img, { x: 860, y: 610 }], [table, { x: 400, y: 300 }], [plain, { x: 120, y: 80 }]] as const) {
      expect(countObjects(photo, { example })).toEqual({ objects: [], unsure: [], clear: 0, example: null });
    }
  });

  it("knows the size of a single coin when the tapped one touches others", () => {
    const img = texturedBackground(900, 640, 3, [120, 84, 58], 8);
    const r = rng(5);
    const middles: Point[] = [];
    for (const [x, y] of [[450, 320], [503, 320], [476, 366], [120, 110], [300, 90], [700, 120], [820, 300], [140, 420], [260, 540], [640, 520], [780, 560], [300, 300]]) {
      const tone = 0.9 + 0.2 * r();
      fillEllipse(img, x + 2, y + 3, 26, 26, [70, 48, 34]);
      fillEllipse(img, x, y, 26, 26, [214 * tone, 206 * tone, 188 * tone]);
      fillEllipse(img, x, y, 21, 21, [184 * tone, 176 * tone, 158 * tone]);
      middles.push({ x, y });
    }
    addNoise(img, 7, 4);
    const { objects, example } = countObjects(img, { example: { x: 455, y: 314 } });
    expect(compare(objects, middles)).toBeLessThan(6);
    expect(Math.abs(example!.radius - 26)).toBeLessThan(5);
    // (the table right beside a coin is no thing, although the edge of the coin is near)
    for (const beside of [{ x: 339, y: 300 }, { x: 300, y: 261 }, { x: 160, y: 118 }]) expect(countObjects(img, { example: beside }).objects).toEqual([]);
  }, 20_000);

  it("counts long things that lie in all directions once each, and says how they lie", () => {
    const img = texturedBackground(900, 640, 6, [176, 190, 198], 5);
    const r = rng(21);
    const middles: (Point & { angle: number })[] = [];
    while (middles.length < 24) {
      const m = { x: 60 + 780 * r(), y: 60 + 520 * r(), angle: Math.PI * r() };
      if (middles.some((o) => Math.hypot(o.x - m.x, o.y - m.y) < 78)) continue;
      middles.push(m);
      const [c, s] = [Math.cos(m.angle), Math.sin(m.angle)];
      drawSegment(img, { x: m.x - 24 * c, y: m.y - 24 * s }, { x: m.x + 24 * c, y: m.y + 24 * s }, 26, [70, 92, 150]);
      drawSegment(img, { x: m.x - 22 * c, y: m.y - 22 * s }, { x: m.x + 22 * c, y: m.y + 22 * s }, 14, [112, 134, 190]);
    }
    addNoise(img, 6, 5);
    const { objects } = countObjects(img, { example: middles[3] });
    expect(compare(objects, middles)).toBeLessThan(15); // (along a length of 74)
    for (const m of middles) {
      const o = objects.reduce((a, b) => (Math.hypot(b.x - m.x, b.y - m.y) < Math.hypot(a.x - m.x, a.y - m.y) ? b : a));
      expect(Math.abs(Math.sin(o.angle - m.angle))).toBeLessThan(0.2);
      expect(o.long / o.across).toBeGreaterThan(1.8);
    }
  });
});
