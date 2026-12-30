import { describe, expect, it } from "vitest";
import { cardCorners, resize, type RgbaImage, rotate } from "../src/index.ts";
import { estimatePaper } from "../src/internal/paper.ts";
import { drawSegment, type RGB, rng, solid } from "./helpers.ts";
import { both, same } from "./native-pages.ts";

/** A card cut out along its sides: `px` pixels per mm, round corners of `radius` mm on a table. */
function card(px: number, o: { radius?: number; table?: RGB; paper?: RGB; noise?: number } = {}): RgbaImage {
  const { radius = 3.18, table = [96, 60, 38], paper = [214, 208, 190], noise = 5 } = o;
  const W = Math.round(85.6 * px);
  const H = Math.round(53.98 * px);
  const img = solid(W, H, paper);
  const rand = rng(3);
  // its fine pattern runs into the corners
  for (let k = 0; k < 40; k++) drawSegment(img, { x: rand() * W, y: rand() * H }, { x: rand() * W, y: rand() * H }, 0.12 * px, [150, 172, 186]);
  const r = radius * px;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const u = r - Math.min(x + 0.5, W - x - 0.5);
      const v = r - Math.min(y + 0.5, H - y - 0.5);
      const a = u > 0 && v > 0 ? Math.min(1, Math.max(0, Math.hypot(u, v) - r + 0.5)) : 0;
      const p = (y * W + x) * 4;
      const e = noise * (rand() - 0.5);
      for (let c = 0; c < 3; c++) img.data[p + c] = img.data[p + c] * (1 - a) + table[c] * a + e;
    }
  }
  return img;
}

const at = (img: RgbaImage, x: number, y: number): RGB => {
  const p = ((y < 0 ? img.height + y : y) * img.width + (x < 0 ? img.width + x : x)) * 4;
  return [img.data[p], img.data[p + 1], img.data[p + 2]];
};
const off = (a: RGB, b: RGB) => Math.max(...a.map((v, i) => Math.abs(v - b[i])));
const CORNERS = [[1, 1], [-2, 1], [1, -2], [-2, -2]] as const;

describe("round corners of cards", () => {
  it("the table in the corners goes, whatever the size and turn; the card stays as it is", () => {
    for (const px of [8, 14, 28]) {
      const img = card(px);
      const r = cardCorners(img);
      expect(r.corners).toBe(4);
      for (const [x, y] of CORNERS) {
        expect(off(at(img, x, y), [96, 60, 38])).toBeLessThan(12);
        expect(off(at(r.image, x, y), [214, 208, 190])).toBeLessThan(24);
      }
      const far = Math.round(1.6 * px); // on the diagonal this is inside the card
      for (const [x, y] of [[far, far], [-far, far], [Math.round(img.width / 2), 0], [0, Math.round(img.height / 2)]]) expect(at(r.image, x, y)).toEqual(at(img, x, y));
      expect(cardCorners(rotate(img, 90)).corners).toBe(4);
    }
  });

  it("finds the same in Rust", () => {
    const [ts, rust] = both(card(14), (img) => [img, rotate(img, 270), resize(img, 640, 404)].map((img) => cardCorners(img)));
    expect(ts.map((r) => r.corners)).toEqual([4, 4, 4]);
    same(ts, rust, "it");
  });

  it("finds them on an outline a little inside the card, and where one corner is lost in the light", () => {
    const img = card(20);
    const cut = 5;
    const inside = { width: img.width - 2 * cut, height: img.height - 2 * cut, data: new Uint8ClampedArray((img.width - 2 * cut) * (img.height - 2 * cut) * 4) };
    for (let y = 0; y < inside.height; y++) inside.data.set(img.data.subarray(((y + cut) * img.width + cut) * 4, ((y + cut) * img.width + cut + inside.width) * 4), y * inside.width * 4);
    expect(cardCorners(inside).corners).toBe(4);
    const lost = { ...img, data: new Uint8ClampedArray(img.data) };
    for (let y = 0; y < 90; y++) for (let x = 0; x < 90; x++) lost.data.fill(255, (y * img.width + x) * 4, (y * img.width + x) * 4 + 4);
    expect(cardCorners(lost).corners).toBe(3);
  });

  it("nothing to do: square corners, a table of the card's own colour, print in one corner, tiny pictures", () => {
    const square = card(20, { radius: 0 });
    expect(cardCorners(square)).toEqual({ image: square, corners: 0 });
    expect(cardCorners(card(20, { table: [212, 207, 190] })).corners).toBe(0);
    const stamped = card(20, { radius: 0 });
    for (let y = 0; y < 70; y++) for (let x = 0; x < 70 - y; x++) stamped.data.set([180, 30, 30], (y * stamped.width + x) * 4);
    expect(cardCorners(stamped).corners).toBe(0);
    expect(cardCorners(resize(card(8), 120, 76)).corners).toBe(0);
  });
});

describe("paper model: colour", () => {
  /** Paper on the left, turning into another colour over `over` px. */
  const turning = (over: number, to: RGB): RgbaImage => {
    const [W, H, start] = [1280, 800, 500];
    const img = solid(W, H, [230, 228, 220]);
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const t = Math.min(1, Math.max(0, (x - start) / over));
        for (let c = 0; c < 3; c++) img.data[(y * W + x) * 4 + c] += t * (to[c] - [230, 228, 220][c]);
      }
    }
    return img;
  };
  const paperAt = (img: RgbaImage, x: number) => {
    const m = estimatePaper(img);
    return m.paper[Math.round(m.gh / 2) * m.gw + Math.round((x * m.gw) / img.width)] === 1;
  };

  it("a face does not pass for paper because its outline is soft; the glow of a lamp does", () => {
    const skin: RGB = [214, 190, 166];
    expect(paperAt(turning(36, skin), 400)).toBe(true);
    expect(paperAt(turning(36, skin), 900)).toBe(false);
    expect(paperAt(turning(700, skin), 1240)).toBe(true);
  });
});
