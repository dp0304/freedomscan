/** Pages photographed in the evening: grain, corners that get hardly any light, and what must not be taken for either. */
import { describe, expect, it } from "vitest";
import { analyzeGrain, applyFilter, autoFix, type FilterMode, isIdCard, isPhotograph, reduceGrain, resizeToFit, type RgbaImage } from "../src/index.ts";
import { blurImage, drawSegment, fillEllipse, rng, solid } from "./helpers.ts";
import { meanLuma, moirePage, type Pt, type ScanPage, scanPage, textBlock } from "./scan-pages.ts";

/** Share of the light at a place of the page (0 … 1 across and down). */
type Light = (u: number, v: number) => number;

/** What a camera makes of a page in that light: `sigma` levels of grain (`more` times as many at a place), neighbouring pixels a little alike. */
function photographed(img: RgbaImage, light: Light, sigma: number, more: Light = () => 1): RgbaImage {
  const { width: w, height: h } = img;
  const out = { width: w, height: h, data: new Uint8ClampedArray(img.data) };
  const rand = rng(23);
  const normal = (): number => (rand() + rand() + rand() + rand() + rand() + rand() - 3) * 1.414;
  let above = new Float32Array(3 * w);
  for (let y = 0, p = 0; y < h; y++) {
    const row = new Float32Array(3 * w);
    for (let x = 0; x < w; x++, p += 4) {
      const k = light(x / w, y / h);
      const s = sigma * more(x / w, y / h);
      const all = normal();
      for (let c = 0; c < 3; c++) {
        row[3 * x + c] = 0.9 * (0.8 * all + 0.6 * normal()) + 0.3 * (x ? row[3 * x - 3 + c] : 0) + 0.3 * above[3 * x + c];
        out.data[p + c] = img.data[p + c] * k + s * row[3 * x + c];
      }
    }
    above = row;
  }
  return out;
}

const page = (o: Parameters<typeof scanPage>[0] = {}): ScanPage => scanPage({ paper: [236, 232, 222], ...o });

/** The page as the app makes it: repaired, then in a look. */
const scanned = (img: RgbaImage, look: FilterMode = "auto"): RgbaImage => applyFilter(autoFix(img, { beforeLook: true }).image, look);

/** Print in lines from edge to edge, as on a till slip. */
function slip(w: number, h: number, paper: [number, number, number] = [240, 236, 228]): { img: RgbaImage; ink: Pt[]; blank: Pt[] } {
  const img = solid(w, h, paper);
  const [ink, blank]: Pt[][] = [[], []];
  for (let y = 40, n = 0; y < h - 50; y += 46, n++) {
    ink.push(...textBlock(img, { x: 40, y, w: n % 3 ? w - 80 : 0.6 * w, h: 24 }, { size: 20, width: 3.2, rgb: [44, 42, 40], seed: n + 1, gap: 1 }));
    for (let x = 60; x < w - 40; x += 90) blank.push([x, y + 34]);
  }
  return { img, ink, blank };
}

const same = (a: RgbaImage, b: RgbaImage): boolean => a.data.every((v, i) => v === b.data[i]);

/** Share of the pixels around blank places that are not white. */
function dirt(img: RgbaImage, blank: readonly Pt[], r = 14): number {
  let [dark, all] = [0, 0];
  for (const [cx, cy] of blank) {
    for (let y = Math.max(0, cy - r); y < Math.min(img.height, cy + r); y++) {
      for (let x = Math.max(0, cx - r); x < Math.min(img.width, cx + r); x++, all++) if (img.data[4 * (y * img.width + x) + 1] < 240) dark++;
    }
  }
  return dark / all;
}

describe("a page photographed in weak light", () => {
  const p = page({ stamp: true, signature: true });
  const dim = photographed(p.img, () => 0.3, 3.5);

  it("gets white paper, black print and its own colours in every look", () => {
    expect(analyzeGrain(dim)?.level).toBeGreaterThan(8);
    expect(autoFix(dim, { beforeLook: true }).applied).toContain("grain");
    for (const look of ["auto", "clear", "color", "brighten", "bw"] as const) {
      const o = scanned(dim, look);
      expect(dirt(o, p.paper), `${look}: paper`).toBeLessThan(0.002);
      expect(meanLuma(o, p.ink), `${look}: print`).toBeLessThan(40);
      if (look === "bw") continue;
      for (const [what, points, warm] of [["stamp", p.stamp!, true], ["signature", p.signature!, false]] as const) {
        const [r, , b] = points.map(([x, y]) => o.data.subarray(4 * (y * o.width + x), 4 * (y * o.width + x) + 3)).reduce((s, c) => [s[0] + c[0], s[1] + c[1], s[2] + c[2]], [0, 0, 0]).map((s) => s / points.length);
        expect(warm ? r - b : b - r, `${look}: ${what}`).toBeGreaterThan(80);
      }
    }
  });

  it("is calm afterwards: the grain goes once, and a page in good light stays as it is", () => {
    const calm = reduceGrain(dim);
    expect(same(calm, dim)).toBe(false);
    expect(analyzeGrain(calm)).toBeNull();
    const well = photographed(p.img, () => 1, 2);
    expect(analyzeGrain(well)).toBeNull();
    expect(same(reduceGrain(well), well)).toBe(true);
    expect(autoFix(well, { beforeLook: true }).applied).not.toContain("grain");
  });

  it("has hardly any on a small copy: whoever repeats what was decided there lets the photo look for itself", () => {
    const mild = photographed(page().img, () => 0.35, 1.6);
    const { applied } = autoFix(resizeToFit(mild, 500), { beforeLook: true });
    expect(applied).toEqual(["lighting"]);
    expect(autoFix(mild, { beforeLook: true, replay: applied }).applied).toEqual(["lighting", "grain"]);
    expect(autoFix(mild, { beforeLook: true, replay: applied, skip: ["grain"] }).applied).toEqual(applied);
    // (nothing else is looked for)
    expect(autoFix(mild, { beforeLook: true, replay: [] }).applied).toEqual(["grain"]);
  });

  it("is cleaned only where it has grain", () => {
    const half = photographed(page().img, (u) => Math.min(1, Math.max(0.28, 1.5 - 1.6 * u)), 3);
    const grain = analyzeGrain(half)!;
    expect(grain.share).toBeGreaterThan(0.35);
    expect(grain.share).toBeLessThan(0.65);
    const calm = reduceGrain(half);
    let changed = 0;
    for (let y = 0; y < half.height; y++) for (let x = 0; x < 0.3 * half.width; x++) if (calm.data[4 * (y * half.width + x)] !== half.data[4 * (y * half.width + x)]) changed++;
    expect(changed, "pixels changed in the light part").toBe(0);
    expect(dirt(scanned(half), page().paper)).toBeLessThan(0.002);
  });

  it("may have more of it in the corners, as lenses make it", () => {
    const corners = photographed(page().img, () => 0.42, 2.2, (u, v) => 1 + 2.4 * ((u - 0.5) ** 2 + (v - 0.5) ** 2));
    expect(dirt(scanned(corners), page().paper)).toBeLessThan(0.002);
  });
});

describe("a page with light on one part only", () => {
  /** A flashlight at the upper left; the far corner gets an eighth of the light. */
  const torch: Light = (u, v) => Math.max(0.13, Math.exp(-3.2 * ((u - 0.15) ** 2 + 0.8 * (v - 0.2) ** 2)));
  const dark = ([x, y]: Pt): boolean => x > 600 && y > 1000;

  it("is white with black print down to its dark corner", () => {
    const p = page();
    const o = scanned(photographed(p.img, torch, 2.5));
    expect(dirt(o, p.paper)).toBeLessThan(0.002);
    expect(meanLuma(o, p.ink.filter(dark)), "print in the dark corner").toBeLessThan(40);
  });

  it("keeps the print there also without any grain: it is not taken for print from the back", () => {
    const p = page();
    const { image, applied } = autoFix(photographed(p.img, torch, 0), { beforeLook: true });
    expect(applied).not.toContain("show_through");
    expect(meanLuma(applyFilter(image, "auto"), p.ink.filter(dark))).toBeLessThan(40);
  });

  // The phone and the hand that holds it, under a small lamp: a hard edge, in front of it the light rim of the slip.
  const soft = (d: number): number => 1 / (1 + Math.exp(-d / 0.004));
  const shadows: Record<string, Light> = {
    "from below, over most of it": (u, v) => 0.92 - 0.62 * soft(v - 0.24 - 0.06 * u),
    "with light on three sides": (u, v) => 0.92 - 0.6 * soft(0.4 - Math.abs(u - 0.5)) * soft(v - 0.1),
    "from the side, deep": (u, v) => 0.92 - 0.72 * soft(u - 0.45 - 0.1 * v),
  };
  it.each(Object.entries(shadows))("a till slip under a hard shadow %s is a white page", (_, light) => {
    const { img, ink, blank } = slip(700, 1500);
    const photo = photographed(img, light, 1.5);
    expect(isPhotograph(photo)).toBe(false);
    const o = scanned(photo);
    expect(dirt(o, blank, 4)).toBeLessThan(0.02);
    expect(meanLuma(o, ink)).toBeLessThan(40);
  });
});

describe("a worn till slip, with nothing but pale and soft print on it", () => {
  const [w, h] = [900, 1300];
  const worn = solid(w, h, [226, 222, 214]);
  const ink = textBlock(worn, { x: 60, y: 90, w: w - 120, h: h - 200 }, { size: 26, width: 3.4, rgb: [148, 146, 142], seed: 5, lineGap: 34 });
  // (and one with a line that the printer drew well)
  const line = { width: w, height: h, data: new Uint8ClampedArray(worn.data) };
  textBlock(line, { x: 60, y: 40, w: 300, h: 26 }, { size: 24, width: 4, rgb: [30, 30, 32], seed: 9 });

  it.each([
    ["in good light", 0.95, 1],
    ["in weak light", 0.33, 1.2],
    ["in very weak light", 0.2, 1],
  ])("keeps it %s: it is no print from the back", (_, light, sigma) => {
    for (const img of [worn, line]) {
      const photo = photographed(blurImage(img, 1, 2), () => light, sigma);
      const { image, applied } = autoFix(photo, { beforeLook: true });
      expect(applied).not.toContain("show_through");
      const o = applyFilter(image, "auto");
      const paper = meanLuma(o, ink.map(([x, y]) => [x, Math.min(h - 1, y + 31)] as Pt));
      expect(paper - meanLuma(o, ink), "print against paper").toBeGreaterThan(60);
    }
  });
});

describe("what is not a grainy page", () => {
  it("the pattern of a screen", () => {
    const { img } = moirePage();
    expect(analyzeGrain(img)).toBeNull();
    const { applied } = autoFix(img);
    expect(applied).toContain("moire");
    expect(applied).not.toContain("grain");
  });
});

describe("a till slip of a card's shape", () => {
  const card = (w: number, h: number): RgbaImage => {
    const { img } = slip(w, h);
    fillEllipse(img, 0.8 * w, 0.4 * h, 90, 120, [70, 52, 44]);
    fillEllipse(img, 0.8 * w, 0.44 * h, 62, 84, [206, 160, 134]);
    return img;
  };
  it("is no identity card, whatever is drawn on it: its lines run across", () => {
    expect([card(1012, 638), card(638, 1012)].map(isIdCard)).toEqual([true, false]);
  });
  it("nor with the name of the shop down its side, larger and blacker than all the rest", () => {
    const img = card(638, 1012);
    const name = solid(1012, 90, [240, 236, 228]);
    textBlock(name, { x: 10, y: 6, w: 992, h: 78 }, { size: 76, width: 15, rgb: [12, 12, 12], seed: 3 });
    for (let y = 0; y < 1012; y++) for (let x = 0; x < 90; x++) img.data.set(name.data.subarray(4 * (x * 1012 + y), 4 * (x * 1012 + y) + 4), 4 * (y * 638 + 637 - x));
    expect(isIdCard(img)).toBe(false);
  });
  it.each([6, 8])("nor with a red stamp across its pale print (lines of %i px)", (width) => {
    const img = solid(638, 1012, [240, 236, 228]);
    textBlock(img, { x: 40, y: 480, w: 560, h: 320 }, { size: 20, width: 2, rgb: [196, 190, 182], seed: 4 });
    const at = (along: number, over: number) => ({ x: 110 + along * 0.57 - over * 0.82, y: 430 + along * 0.82 + over * 0.57 });
    const line = (a: number, b: number, c: number, d: number): void => drawSegment(img, at(a, b), at(c, d), width, [176, 44, 34]);
    for (const [a, b, c, d] of [[0, 0, 400, 0], [400, 0, 400, -110], [400, -110, 0, -110], [0, -110, 0, 0]] as const) line(a, b, c, d);
    for (let x = 30; x < 390; x += 40) {
      line(x, -25, x, -85);
      line(x, -85, x + 24, -85);
      line(x, -55, x + 18, -55);
    }
    expect(isIdCard(img)).toBe(false);
  });
});
