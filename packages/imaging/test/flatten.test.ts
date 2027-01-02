import { describe, expect, it } from "vitest";
import { flattenPage, type PageBend, resize, type RgbaImage, rotate, smartHd } from "../src/index.ts";
import { drawFinger, rng, solid } from "./helpers.ts";
import { camera, glyph, scribble } from "./modes-synth.ts";

const W = 1000;
const H = 1400;
const LEFT = 90;
const RIGHT = 906;
const ROWS = Array.from({ length: 26 }, (_, k) => 120 + 44 * k);

/** A page of set text: every line fills both margins, but for a centred last one. */
function textPage(): RgbaImage {
  const page = solid(W, H, [244, 241, 234]);
  const r = rng(4);
  for (const [k, y] of ROWS.entries()) {
    const [from, to] = k === ROWS.length - 1 ? [LEFT + 130, RIGHT - 130] : [LEFT, RIGHT];
    let word = 5;
    for (let x = from; x + 16 <= to; x += 17) {
      if (word-- === 0 && x + 60 < to) word = 3 + Math.floor(r() * 6);
      else glyph(page, null, x - 2, y, 17, 20, Math.floor(r() * 1e6), 2.4, [42, 42, 48]);
    }
  }
  return page;
}

/** The page rolled from top to bottom: its middle is nearer to the camera and so wider. */
function rolled(page: RgbaImage, much: number): RgbaImage {
  const out = solid(W, H, [0, 0, 0]);
  for (let y = 0; y < H; y++) {
    const b = 1 + much * Math.sin((Math.PI * (y + 0.5)) / H);
    for (let x = 0; x < W; x++) {
      const u = Math.min(W - 1.001, Math.max(0, W / 2 + (x + 0.5 - W / 2) / b - 0.5));
      const i = Math.floor(u);
      for (let c = 0; c < 3; c++) out.data[4 * (y * W + x) + c] = page.data[4 * (y * W + i) + c] * (i + 1 - u) + page.data[4 * (y * W + i + 1) + c] * (u - i);
    }
  }
  return out;
}

/** The page rolled from left to right: every line bows, those far from the middle more. */
function bowed(page: RgbaImage, much: number): RgbaImage {
  const out = solid(W, H, [0, 0, 0]);
  for (let x = 0; x < W; x++) {
    const b = 1 + much * Math.sin((Math.PI * (x + 0.5)) / W);
    for (let y = 0; y < H; y++) {
      const v = Math.min(H - 1.001, Math.max(0, H / 2 + (y + 0.5 - H / 2) / b - 0.5));
      const j = Math.floor(v);
      for (let c = 0; c < 3; c++) out.data[4 * (y * W + x) + c] = page.data[4 * (j * W + x) + c] * (j + 1 - v) + page.data[4 * ((j + 1) * W + x) + c] * (v - j);
    }
  }
  return out;
}

/** How far the beginnings and the ends of the lines are off a straight margin at most (px). */
function marginBend(img: RgbaImage): number {
  const dark = (x: number, y: number): boolean => img.data[4 * (y * img.width + x) + 1] < 150;
  const ends: { y: number; left: number; right: number }[] = [];
  for (let y = 0, from = -1; y < img.height; y++) {
    let ink = false;
    for (let x = 0; x < img.width && !ink; x++) ink = dark(x, y);
    if (ink && from < 0) from = y;
    if (ink || from < 0) continue;
    let left = img.width;
    let right = 0;
    for (let v = from; v < y; v++) for (let x = 0; x < img.width; x++) if (dark(x, v)) [left, right] = [Math.min(left, x), Math.max(right, x)];
    if (y - from > 8) ends.push({ y: (from + y) / 2, left, right });
    from = -1;
  }
  ends.pop(); // (the centred line)
  expect(ends.length).toBe(ROWS.length - 1);
  let worst = 0;
  for (const side of ["left", "right"] as const) {
    const [a, b] = [ends[0], ends[ends.length - 1]];
    for (const e of ends) worst = Math.max(worst, Math.abs(e[side] - a[side] - ((b[side] - a[side]) * (e.y - a.y)) / (b.y - a.y)));
  }
  return worst;
}

/** How far two pictures are apart on average. */
function apart(a: RgbaImage, b: RgbaImage): number {
  let sum = 0;
  for (let i = 1; i < a.data.length; i += 4) sum += Math.abs(a.data[i] - b.data[i]);
  return sum / (a.data.length / 4);
}

describe("flattenPage", () => {
  it("straightens the margins of a page rolled from top to bottom", () => {
    const bent = camera(rolled(textPage(), 0.08), { ca: 0 });
    const r = flattenPage(bent);
    expect(marginBend(bent)).toBeGreaterThan(18);
    expect(marginBend(r.image)).toBeLessThan(5);
    expect(r.flat).toBe(false);
    expect(r.sideBow).toBeGreaterThan(15);
    expect(r.bow).toBe(0);
  });

  it("finds the same bends when the page lies on its side, and leaves it lying", () => {
    for (const bent of [camera(rolled(textPage(), 0.08), { ca: 0 }), camera(bowed(textPage(), 0.05), { ca: 0 })]) {
      const upright = flattenPage(bent);
      const lying = flattenPage(rotate(bent, 90));
      expect(lying.flat).toBe(false);
      expect(Math.abs(lying.bow - upright.bow)).toBeLessThan(2);
      expect(Math.abs(lying.sideBow - upright.sideBow)).toBeLessThan(2);
      expect(lying.image.width).toBeGreaterThan(lying.image.height);
      expect(marginBend(rotate(lying.image, 270))).toBeLessThan(5);
    }
  });

  it("lays a page flat as it was laid flat before, at another size", { timeout: 30_000 }, () => {
    for (const bent of [camera(rolled(textPage(), 0.08), { ca: 0 }), rotate(camera(bowed(textPage(), 0.05), { ca: 0 }), 90)]) {
      const first = flattenPage(bent);
      const bend = JSON.parse(JSON.stringify(first.bend)) as PageBend;
      expect(bend.across ?? bend.sides).toBeDefined();
      // at the same size it is the same page
      const again = flattenPage(bent, { bend });
      expect([again.image.width, again.image.height, again.bend]).toEqual([first.image.width, first.image.height, bend]);
      expect(Math.abs(again.bow - first.bow) + Math.abs(again.sideBow - first.sideBow)).toBeLessThan(0.05);
      expect(apart(again.image, first.image)).toBeLessThan(0.6);
      // and at twice the size everything lies where it did
      const large = flattenPage(resize(bent, 2 * bent.width, 2 * bent.height), { bend }).image;
      expect(Math.abs(large.width - 2 * first.image.width) + Math.abs(large.height - 2 * first.image.height)).toBeLessThan(4);
      expect(apart(resize(large, first.image.width, first.image.height), first.image)).toBeLessThan(3);
    }
    const page = textPage();
    expect(flattenPage(page, { bend: {} })).toEqual({ image: page, flat: true, bow: 0, sideBow: 0, bend: null });
  });

  it("gives flat pages back untouched, printed or written by hand, however they lie", () => {
    const print = camera(textPage(), { ca: 0 });
    expect(flattenPage(print)).toEqual({ image: print, flat: true, bow: 0, sideBow: 0, bend: null });
    for (const turn of [90, 180, 270] as const) {
      const turned = rotate(print, turn);
      expect(flattenPage(turned).image).toBe(turned);
    }
    const notes = solid(W, H, [244, 241, 234]);
    const r = rng(9);
    // lines that sag and climb, each in its own way
    for (let y = 150, k = 0; y < H - 80; y += 70, k++) {
      const bow = 24 * (r() - 0.5);
      for (let x = 90 + 40 * r(), n = 0; x < 820; x += 118, n++) scribble(notes, null, x, y + bow * Math.sin((Math.PI * (x - 90)) / 730), 5, 26, 3, [40, 50, 120], 100 * k + n);
    }
    const seen = camera(notes, { ca: 0 });
    expect(flattenPage(seen).image).toBe(seen);
    const lying = rotate(seen, 270);
    expect(flattenPage(lying).image).toBe(lying);
  });
});

describe("smartHd", () => {
  it("finds what is wrong with a messy photo and puts it right", () => {
    const page = rolled(textPage(), 0.08);
    drawFinger(page, { x: 337, y: 49 }, -Math.PI / 2, 37, [215, 158, 128]);
    const photo = camera(page, { ca: 0, noise: 26, shadow: { cx: 0.75, cy: 0.3, rx: 0.3, ry: 0.35, depth: 0.45 } });
    const r = smartHd(photo);
    expect(r.steps).toEqual(expect.arrayContaining(["denoise", "fingers", "curl", "shadows"]));
    expect(r.steps).not.toContain("moire");
    const { width: w, height: h, data } = r.image;
    const at = (x: number, y: number): number[] => Array.from(data.subarray(4 * (Math.round(y * h) * w + Math.round(x * w)), 4 * (Math.round(y * h) * w + Math.round(x * w)) + 3));
    for (const [x, y] of [[0.337, 0.03], [0.97, 0.3], [0.7, 0.03], [0.97, 0.95]]) for (const v of at(x, y)) expect(v).toBeGreaterThan(228); // finger, shadow and margins: paper
    expect(marginBend(r.image)).toBeLessThan(6);
  });

  it("does nothing to a good scan", () => {
    const good = textPage();
    const r = smartHd(good);
    expect(r.steps).toEqual([]);
    expect(r.image.data).toEqual(good.data);
  });
});
