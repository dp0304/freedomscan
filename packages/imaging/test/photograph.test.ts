/** Photographs among the pages: prints with a blank border, pictures to the edge, and pages that only look like it. */
import { describe, expect, it } from "vitest";
import { analyzeFilter, analyzeGrain, applyFilter, autoFix, type FilterMode, isPhotograph, paperColor, type RgbaImage } from "../src/index.ts";
import { estimatePaper } from "../src/internal/paper.ts";
import { addNoise, blurImage, fillRectRgb, type RGB, rng, solid } from "./helpers.ts";
import { type Box, meanRgb, scanPage, textBlock } from "./scan-pages.ts";

type Light = (u: number, v: number) => RGB;

const lumaOf = ([r, g, b]: number[]): number => 0.299 * r + 0.587 * g + 0.114 * b;

/** Evening: a sky from blue to nearly white, dark hills with grain, and a white egg in front. No paper anywhere. */
function evening(w: number, h: number, mono = false): RgbaImage {
  const img = solid(w, h, [0, 0, 0]);
  const rand = rng(11);
  for (let y = 0, p = 0; y < h; y++) {
    for (let x = 0; x < w; x++, p += 4) {
      const [u, v] = [x / w, y / h];
      const hill = 0.58 - 0.09 * Math.sin(5 * u + 0.6) - 0.04 * Math.sin(13 * u);
      const t = Math.min(1, v / 0.55);
      let c: number[] = [92 + 150 * t, 132 + 98 * t, 190 + 18 * t];
      if (v > hill) c = [0, 1, 2].map((k) => [44, 52, 40][k] + 26 * rand() - 60 * (v - hill) * (k + 1) * 0.3);
      const e = ((u - 0.68) / 0.14) ** 2 + ((v - 0.68) / 0.24) ** 2;
      if (e < 1) c = [0, 1, 2].map((k) => [246, 240, 230][k] * (0.5 + 0.5 * Math.sqrt(1 - e)) * (1 - 0.35 * (u - 0.54) / 0.28));
      if (mono) c = [0, 1, 2].map((k) => (28 + 0.72 * lumaOf(c)) * [1.02, 0.98, 0.88][k]);
      img.data.set(c, p);
    }
  }
  return img;
}

/** A print of it on photo paper. */
function print(w: number, h: number, border: number, paper: RGB, mono = false): RgbaImage {
  const img = solid(w, h, paper);
  const picture = evening(w - 2 * border, h - 2 * border, mono);
  for (let y = 0; y < picture.height; y++) img.data.set(picture.data.subarray(4 * y * picture.width, 4 * (y + 1) * picture.width), 4 * ((y + border) * w + border));
  return img;
}

function lit(img: RgbaImage, light: Light): RgbaImage {
  const { width: w, height: h, data } = img;
  for (let y = 0, p = 0; y < h; y++) for (let x = 0; x < w; x++, p += 4) light(x / w, y / h).forEach((k, c) => (data[p + c] *= k));
  addNoise(img, 3, 5);
  return img;
}

const LAMP: Light = (u, v) => [0.94 - 0.24 * u - 0.05 * v, 0.88 - 0.26 * u - 0.05 * v, 0.72 - 0.25 * u - 0.05 * v];
const [W, H, M] = [1200, 800, 50];
const at = (u: number, v: number, m = 0): Box => ({ x: Math.round(m + u * (W - 2 * m)) - 8, y: Math.round(m + v * (H - 2 * m)) - 8, w: 16, h: 16 });
const CORNERS: Box[] = [[12, 12], [W - 32, 12], [12, H - 32], [W - 32, H - 32]].map(([x, y]) => ({ x, y, w: 20, h: 20 }));

/** The sky from its top to the hills, and the egg from its light side to the dark one. */
const tones = (img: RgbaImage, m = 0): { sky: number[]; egg: number[] } => ({
  sky: [0.04, 0.16, 0.28, 0.4].map((v) => lumaOf(meanRgb(img, at(0.2, v, m)))),
  egg: [0.6, 0.68, 0.76].map((u) => lumaOf(meanRgb(img, at(u, 0.7, m)))),
});

/** Every step in the picture is still there, in the same direction and not much smaller. */
function sameSteps(got: ReturnType<typeof tones>, was: ReturnType<typeof tones>, name: string): void {
  for (const part of ["sky", "egg"] as const) {
    for (let i = 1; i < was[part].length; i++) {
      const step = was[part][i] - was[part][i - 1];
      expect((got[part][i] - got[part][i - 1]) / step, `${name}: ${part} ${i} of ${was[part].map(Math.round)}: ${got[part].map(Math.round)}`).toBeGreaterThan(0.45);
    }
  }
}

const LOOKS: FilterMode[] = ["auto", "clear", "color", "brighten", "no_shadow", "sharpen_strong", "grayscale"];

describe("photographs", () => {
  it("a print with a white border: the lamp's light goes off all of it, and nothing in the picture is bleached", () => {
    const plain = tones(print(W, H, M, [252, 252, 250]), M);
    const img = lit(print(W, H, M, [252, 252, 250]), LAMP);
    expect(analyzeFilter(img)).toMatchObject({ mode: "enhance", reason: "photo_page" });
    for (const look of LOOKS) {
      const o = applyFilter(img, look);
      for (const box of CORNERS) expect(Math.min(...meanRgb(o, box)), `${look}: border at ${box.x}, ${box.y}`).toBeGreaterThan(249);
      sameSteps(tones(o, M), plain, look);
    }
    // the colours are those of the print, not of the lamp: a blue sky
    const [r, , b] = meanRgb(applyFilter(img, "auto"), at(0.2, 0.1, M));
    expect(b - r).toBeGreaterThan(60);
  });

  it("a picture that goes to the edge keeps its light parts", () => {
    const img = lit(evening(W, H), LAMP);
    const was = tones(img);
    expect(estimatePaper(img).photo).toEqual({ light: null });
    expect(analyzeFilter(img)).toMatchObject({ mode: "enhance", reason: "photo_page" });
    for (const look of LOOKS) sameSteps(tones(applyFilter(img, look)), was, look);
  });

  it("an old black-and-white print: its yellowed border turns white, what was grey is grey, faded blacks are black", () => {
    const img = lit(print(W, H, M, [240, 229, 201], true), LAMP);
    const o = applyFilter(img, "auto");
    for (const box of CORNERS) expect(Math.min(...meanRgb(o, box))).toBeGreaterThan(249);
    for (const place of [at(0.2, 0.1, M), at(0.2, 0.4, M), at(0.68, 0.68, M)]) {
      const c = meanRgb(o, place);
      expect(Math.max(...c) - Math.min(...c), c.map(Math.round).join()).toBeLessThan(9);
    }
    expect(lumaOf(meanRgb(o, at(0.3, 0.95, M)))).toBeLessThan(35);
  });

  it("a dark frame is no blank border", () => {
    const img = print(W, H, M, [70, 64, 58]);
    expect(estimatePaper(img).photo?.light ?? null).toBeNull();
    const o = applyFilter(img, "enhance");
    expect(lumaOf(meanRgb(o, CORNERS[0]))).toBeLessThan(140);
    sameSteps(tones(o, M), tones(img, M), "enhance");
  });

  it("pages are no photographs: with pictures and coloured boxes, in the shadow, blank, under a reflection", () => {
    const page = (o: Parameters<typeof scanPage>[0]) => scanPage(o).img;
    const boxes = page({ shade: true });
    fillRectRgb(boxes, 60, 540, 880, 440, [70, 130, 190]);
    // (a hand's shadow, soft at its edge)
    const shadow = (u: number, v: number): number => Math.min(1, Math.max(0, (u + v - 1.08) / 0.06));
    const blank = lit(solid(1000, 1400, [244, 242, 236]), (u, v) => [0.95 - 0.4 * shadow(u, v), 0.95 - 0.39 * shadow(u, v), 0.94 - 0.34 * shadow(u, v)]);
    const shine = page({ photo: true, portrait: true });
    for (let y = 0, p = 0; y < shine.height; y++) for (let x = 0; x < shine.width; x++, p += 4) {
      const k = 190 * Math.exp(-((x - 620) ** 2 + (y - 380) ** 2) / (2 * 210 ** 2));
      for (let c = 0; c < 3; c++) shine.data[p + c] = Math.min(255, 0.7 * shine.data[p + c] + k);
    }
    const pages = { pictures: page({ photo: true, portrait: true, shade: true, stamp: true }), boxes, blank, shine, small: page({ w: 700, h: 980, block: true }) };
    for (const [name, img] of Object.entries(pages)) expect(estimatePaper(img).photo, name).toBeNull();
  });

  it("a receipt with pale print in poor light is a page: mottled by the camera, a shadow over half of it", () => {
    // (one real receipt in forty was taken for a photograph, and stayed as grey as it was)
    const [w, h] = [700, 1100];
    const sharp = solid(w, h, [226, 228, 232]);
    textBlock(sharp, { x: 70, y: 90, w: 560, h: 920 }, { size: 26, width: 4, rgb: [181, 182, 189], seed: 5, lineGap: 34 });
    const img = blurImage(sharp, 2);
    const grain = solid(w, h, [128, 128, 128]);
    addNoise(grain, 120, 8);
    const mottle = blurImage(grain, 5).data;
    for (let y = 0, p = 0; y < h; y++) for (let x = 0; x < w; x++, p += 4) {
      const shadow = Math.min(1, Math.max(0, (x + 0.8 * y - 620) / 60));
      const k = (0.8 - 0.25 * shadow) * (1 + (0.6 * (mottle[p] - 128)) / 128);
      for (let c = 0; c < 3; c++) img.data[p + c] *= k;
    }
    expect(isPhotograph(img)).toBe(false);
    expect(analyzeFilter(img).reason).not.toBe("photo_page");
    // its paper turns white, in the shadow, too
    for (const y of [40, 1060]) expect(lumaOf(meanRgb(applyFilter(img, "auto"), { x: 200, y, w: 300, h: 20 }))).toBeGreaterThan(240);
  });

  it("in doubt it is a page, and whoever knows better is believed", () => {
    // light grey all over, with a few marks: a page with a drawing, or a stone on sand
    const img = solid(W, H, [206, 204, 200]);
    for (let y = 0, p = 0; y < H; y++) for (let x = 0; x < W; x++, p += 4) {
      const e = ((x - 600) / 420) ** 2 + ((y - 400) / 300) ** 2;
      const v = e < 1 ? 226 - 26 * e : 200 - 6 * Math.min(1, e - 1);
      img.data.set([v, v, v - 4], p);
    }
    textBlock(img, { x: 420, y: 250, w: 360, h: 300 }, { size: 30, width: 4, rgb: [90, 90, 90], seed: 3 });
    addNoise(img, 3, 9);
    const step = (o: RgbaImage): number => lumaOf(meanRgb(o, { x: 590, y: 200, w: 20, h: 20 })) - lumaOf(meanRgb(o, { x: 40, y: 390, w: 20, h: 20 }));
    expect(isPhotograph(img)).toBe(false);
    expect(step(applyFilter(img, "enhance"))).toBeLessThan(4);
    expect(step(applyFilter(img, "enhance", { photo: true }))).toBeGreaterThan(18);
    expect(analyzeFilter(img, { photo: true }).mode).toBe("enhance");
    expect(autoFix(img, { photo: true }).applied).toEqual([]);
    // The other way round: a copy of a photograph that was shown as a page stays one.
    const photo = lit(evening(W, H), LAMP);
    const sky = (o: RgbaImage): number => lumaOf(meanRgb(o, at(0.2, 0.4)));
    expect(isPhotograph(photo)).toBe(true);
    expect(sky(applyFilter(photo, "color"))).toBeLessThan(235);
    expect(sky(applyFilter(photo, "color", { photo: false }))).toBeGreaterThan(250);
    expect(analyzeFilter(photo, { photo: false }).reason).not.toBe("photo_page");
    expect(autoFix(photo, { photo: false }).applied).toContain("shadows");
    // Pebbles have nothing that could pass for paper: no question there.
    const pebbles = solid(600, 400, [120, 112, 100]);
    addNoise(pebbles, 70, 3);
    expect(isPhotograph(pebbles)).toBeUndefined();
  });

  it("autoFix evens out the light on a print by its border, and looks for nothing from the back", () => {
    const plain = tones(print(W, H, M, [252, 252, 250]), M);
    const img = lit(print(W, H, M, [252, 252, 250]), LAMP);
    const { image, applied, analysis } = autoFix(img);
    expect(applied).toEqual(["shadows", "lighting", "color_cast"]);
    expect(analysis.showThrough).toBeNull();
    for (const box of CORNERS) for (const c of meanRgb(image, box)) expect(Math.abs(c - 245)).toBeLessThan(7);
    sameSteps(tones(image, M), plain, "autoFix");
    // before a look it is only named
    const before = autoFix(img, { beforeLook: true });
    expect(before.applied).toEqual(applied);
    expect(before.image.data).toEqual(img.data);
    expect(autoFix(lit(evening(W, H), LAMP)).applied).toEqual([]);
  });

  it("keeps its grain, also the one of a weak light: it is part of the picture", () => {
    for (const picture of [evening(W, H), print(W, H, M, [252, 252, 250])]) {
      const dusk = lit(picture, (u, v) => LAMP(u, v).map((k) => 0.5 * k) as RGB);
      addNoise(dusk, 9, 7);
      expect(isPhotograph(dusk)).toBe(true);
      expect(analyzeGrain(dusk)).toBeNull();
      expect(autoFix(dusk).applied).not.toContain("grain");
    }
  });

  it("paperColor reads the colour of a poster's paper off its border", () => {
    const paper = paperColor(lit(print(W, H, M, [255, 255, 255]), LAMP))!;
    for (const [u, v] of [[0.02, 0.5], [0.5, 0.5], [0.98, 0.98]]) paper.at(u, v).forEach((c, k) => expect(Math.abs(c - 255 * LAMP(u, v)[k]), `${u}, ${v}`).toBeLessThan(8));
  });
});
