import { describe, expect, it } from "vitest";
import {
  AUTO_FIXES,
  analyzeMoire,
  applyFilter,
  autoFix,
  autoFixAsync,
  detectMoire,
  detectShowThrough,
  type RgbaImage,
  reduceMoire,
  removeShowThrough,
  resizeToFit,
} from "../src/index.ts";
import { blurImage, drawSegment, solid } from "./helpers.ts";
import { type Box, halftonePage, lampOnThinPage, meanLuma, meanRgb, moirePage, type Pt, scanPage, shadePage, showThroughPage, textBlock } from "./scan-pages.ts";

const luma = (d: Uint8ClampedArray, p: number) => 0.299 * d[p] + 0.587 * d[p + 1] + 0.114 * d[p + 2];
const copy = (img: RgbaImage): RgbaImage => ({ width: img.width, height: img.height, data: new Uint8ClampedArray(img.data) });
const same = (a: RgbaImage, b: RgbaImage) => a.data.length === b.data.length && a.data.every((v, i) => v === b.data[i]);

/** Amplitude of one sinusoid (cycles / px) over a box, in luma or (R − B) chroma. */
function amplitude(img: RgbaImage, b: Box, f: readonly [number, number], plane: "luma" | "chroma"): number {
  let re = 0;
  let im = 0;
  let n = 0;
  for (let y = b.y; y < b.y + b.h; y++) {
    for (let x = b.x; x < b.x + b.w; x++) {
      const p = (y * img.width + x) * 4;
      const v = plane === "luma" ? luma(img.data, p) : img.data[p] - img.data[p + 2];
      const a = 2 * Math.PI * (f[0] * x + f[1] * y);
      re += v * Math.cos(a);
      im += v * Math.sin(a);
      n++;
    }
  }
  return (2 * Math.hypot(re, im)) / n;
}

/** RMS of the fine detail (pixel − 7×7 mean) inside a box: halftone texture. */
function texture(img: RgbaImage, b: Box): number {
  let s = 0;
  let n = 0;
  for (let y = b.y + 4; y < b.y + b.h - 4; y += 2) {
    for (let x = b.x + 4; x < b.x + b.w - 4; x += 2) {
      let m = 0;
      for (let dy = -3; dy <= 3; dy++) for (let dx = -3; dx <= 3; dx++) m += luma(img.data, ((y + dy) * img.width + x + dx) * 4);
      s += (luma(img.data, (y * img.width + x) * 4) - m / 49) ** 2;
      n++;
    }
  }
  return Math.sqrt(s / n);
}

describe("show-through (透字)", () => {
  const pg = showThroughPage();
  const input = copy(pg.img);
  const depth = (img: RgbaImage, pts: readonly Pt[]) => meanLuma(img, pg.paper) - meanLuma(img, pts);

  it("detects ghosts on a thin page, nothing on a clean one", () => {
    const a = detectShowThrough(pg.img);
    expect(a.score).toBeGreaterThanOrEqual(0.5);
    expect(a.ghostFraction).toBeGreaterThan(0.005);
    const clean = detectShowThrough(scanPage({ stamp: true, signature: true, photo: true }).img);
    expect(clean.score).toBeLessThan(0.1);
  });

  it("lifts the ghosts, keeps faint pencil and the text; input untouched", () => {
    const out = removeShowThrough(pg.img);
    expect(same(pg.img, input)).toBe(true);
    expect(out.width).toBe(pg.img.width);
    expect(depth(pg.img, pg.ghost)).toBeGreaterThan(20);
    expect(depth(out, pg.ghost)).toBeLessThan(0.06 * depth(pg.img, pg.ghost));
    expect(depth(out, pg.pencil)).toBeGreaterThan(0.9 * depth(pg.img, pg.pencil));
    expect(Math.abs(meanLuma(out, pg.ink) - meanLuma(pg.img, pg.ink))).toBeLessThan(3);
  });

  it("lifts the ghosts that touch the print as well", () => {
    expect(pg.beside.length).toBeGreaterThan(50);
    const out = removeShowThrough(pg.img);
    expect(depth(out, pg.beside)).toBeLessThan(0.18 * depth(pg.img, pg.beside));
  });

  it("leaves print alone that a lamp has washed out, soft as it is", () => {
    const lamp = lampOnThinPage();
    const out = removeShowThrough(lamp.img);
    const pale = (img: RgbaImage) => meanLuma(img, lamp.around) - meanLuma(img, lamp.washed);
    expect(pale(lamp.img)).toBeGreaterThan(20);
    expect(pale(out)).toBeGreaterThan(0.95 * pale(lamp.img));
    const left = (img: RgbaImage) => 0.78 * meanLuma(pg.img, pg.paper) - meanLuma(img, lamp.ghost);
    expect(left(out)).toBeLessThan(0.3 * left(lamp.img));
  });
});

describe("moiré (摩尔纹)", () => {
  const pg = moirePage();
  const input = copy(pg.img);

  it("detects screen moiré; ordinary pages score 0", () => {
    const a = analyzeMoire(pg.img);
    expect(a.score).toBeGreaterThanOrEqual(0.5);
    expect(a.coverage).toBeGreaterThan(0.6);
    // the strongest luma peak is the 7 px / 30° pattern
    const luma0 = a.peaks.find((p) => p.channel === "luma");
    expect(luma0?.period).toBeGreaterThan(6.3);
    expect(luma0?.period).toBeLessThan(7.7);
    expect(detectMoire(scanPage({ stamp: true, photo: true, portrait: true }).img)).toBeLessThan(0.1);
  });

  it("the same answer for a full-size page and a 1400 px preview of it", () => {
    // 2× nearest-neighbour: 2000 × 1400, the pattern twice as coarse in pixels
    const W = 2 * pg.img.width;
    const big: RgbaImage = { width: W, height: 2 * pg.img.height, data: new Uint8ClampedArray(4 * W * 2 * pg.img.height) };
    const src = new Uint32Array(pg.img.data.buffer);
    const dst = new Uint32Array(big.data.buffer);
    for (let y = 0; y < big.height; y++) for (let x = 0; x < W; x++) dst[y * W + x] = src[(y >> 1) * pg.img.width + (x >> 1)];
    const preview = resizeToFit(big, 1400);
    const a = analyzeMoire(big);
    const b = analyzeMoire(preview);
    expect(a.score).toBeGreaterThanOrEqual(0.5);
    expect([a.score, a.texture, a.coverage, a.concentration]).toEqual([b.score, b.texture, b.coverage, b.concentration]);
    // frequencies and periods are reported in px of each input
    expect(a.peaks[0].period / b.peaks[0].period).toBeCloseTo(W / preview.width, 4);
    expect(autoFix(big, { dryRun: true }).applied).toContain("moire");
    expect(autoFix(preview, { dryRun: true }).applied).toContain("moire");
  });

  it("removes luma and colour stripes, keeps the text", () => {
    const out = reduceMoire(pg.img);
    expect(same(pg.img, input)).toBe(true);
    const l0 = amplitude(pg.img, pg.flat, pg.luma, "luma");
    const c0 = amplitude(pg.img, pg.flat, pg.chroma, "chroma");
    expect(l0).toBeGreaterThan(10);
    expect(c0).toBeGreaterThan(15);
    expect(amplitude(out, pg.flat, pg.luma, "luma")).toBeLessThan(0.1 * l0);
    expect(amplitude(out, pg.flat, pg.chroma, "chroma")).toBeLessThan(0.1 * c0);
    expect(meanLuma(out, pg.ink)).toBeLessThan(meanLuma(pg.img, pg.ink) + 8);
  });

  it("a page without moiré comes back unchanged", () => {
    const page = scanPage({ stamp: true }).img;
    expect(same(reduceMoire(page), page)).toBe(true);
  });

  it("halftone: pictures descreened, text untouched", () => {
    const ht = halftonePage();
    const a = analyzeMoire(ht.img);
    expect(a.score).toBeGreaterThanOrEqual(0.5);
    expect(a.coverage).toBeLessThan(0.6);
    const out = reduceMoire(ht.img, {}, a);
    const inner = { x: ht.picture.x + 40, y: ht.picture.y + 40, w: 240, h: 160 };
    expect(texture(ht.img, inner)).toBeGreaterThan(15);
    expect(texture(out, inner)).toBeLessThan(0.15 * texture(ht.img, inner));
    // tone kept
    expect(Math.abs(meanRgb(out, inner)[1] - meanRgb(ht.img, inner)[1])).toBeLessThan(4);
    let diff = 0;
    for (let y = ht.text.y; y < ht.text.y + ht.text.h; y++) {
      for (let x = ht.text.x; x < ht.text.x + ht.text.w; x++) diff = Math.max(diff, Math.abs(out.data[(y * 1000 + x) * 4] - ht.img.data[(y * 1000 + x) * 4]));
    }
    expect(diff).toBeLessThanOrEqual(2);
  });
});

describe("autoFix", () => {
  it("fixes only what the page needs: a clean, evenly lit, crisp page is left alone", () => {
    const page = scanPage({ stamp: true, signature: true }).img;
    const r = autoFix(page);
    expect(r.applied).toEqual([]);
    expect(same(r.image, page)).toBe(true);
    expect(r.image.data).not.toBe(page.data);
    expect(r.analysis.shading).toBeLessThan(0.05);
    expect(r.analysis.showThrough?.score).toBe(0);
    expect(r.analysis.moire?.score).toBe(0);
  });

  it("shadows + colour cast: even, neutral paper; ink and stamp kept", () => {
    const pg = scanPage({ stamp: true, signature: true, paper: [236, 226, 200] });
    shadePage(pg.img);
    const input = copy(pg.img);
    const r = autoFix(pg.img);
    expect(same(pg.img, input)).toBe(true);
    expect(r.applied).toContain("shadows");
    expect(r.applied).toContain("color_cast");
    expect(r.applied.indexOf("shadows")).toBeLessThan(r.applied.indexOf("color_cast"));
    expect(r.analysis.shading).toBeGreaterThan(0.2);
    expect(r.analysis.colorCast).toBeGreaterThan(0.05);
    const paper = pg.paper.map(([x, y]) => luma(r.image.data, (y * r.image.width + x) * 4));
    expect(Math.min(...paper)).toBeGreaterThan(232);
    expect(Math.max(...paper) - Math.min(...paper)).toBeLessThan(16);
    for (const [x, y] of pg.paper) {
      const p = (y * r.image.width + x) * 4;
      expect(Math.abs(r.image.data[p] - r.image.data[p + 2])).toBeLessThan(12); // neutral
    }
    expect(meanLuma(r.image, pg.ink)).toBeLessThan(60);
    const [sx, sy] = (pg.stamp as Pt[])[0];
    const s = (sy * r.image.width + sx) * 4;
    expect(r.image.data[s] - r.image.data[s + 1]).toBeGreaterThan(100);
  });

  it("before a look the light is measured and listed, but left to the look", () => {
    const pg = scanPage({ stamp: true, signature: true, paper: [236, 226, 200] });
    shadePage(pg.img);
    const alone = autoFix(pg.img);
    const r = autoFix(pg.img, { beforeLook: true });
    expect(r.applied).toEqual(alone.applied);
    expect(r.applied).toEqual(expect.arrayContaining(["shadows", "color_cast"]));
    const corner = (img: RgbaImage) => pg.paper.map(([x, y]) => img.data[(y * img.width + x) * 4 + 2]);
    if (!r.applied.includes("sharpen") && !r.applied.includes("show_through")) expect(same(r.image, pg.img)).toBe(true);
    expect(Math.min(...corner(r.image))).toBeLessThan(180); // still in the shadow …
    const look = applyFilter(r.image, "clear");
    expect(Math.min(...pg.paper.map(([x, y]) => luma(look.data, (y * look.width + x) * 4)))).toBeGreaterThan(245); // … which the look takes away
    // replayed on the full page it is the same
    const again = autoFix(pg.img, { force: r.applied, skip: AUTO_FIXES.filter((f) => !r.applied.includes(f)), beforeLook: true });
    expect(again.applied).toEqual(r.applied);
    expect(same(again.image, r.image)).toBe(true);
  });

  it("show-through page → show_through; moiré page → moire (and no sharpening)", () => {
    const st = autoFix(showThroughPage().img);
    expect(st.applied).toContain("show_through");
    const mo = autoFix(moirePage().img);
    expect(mo.applied).toContain("moire");
    expect(mo.applied).not.toContain("sharpen");
    expect(mo.applied).not.toContain("show_through");
  });

  it("soft page → gentle sharpening; crisp page is not sharpened", () => {
    const crisp = scanPage({ signature: true }).img;
    const soft = blurImage(crisp, 1, 3);
    const r = autoFix(soft);
    expect(r.analysis.softness).toBeGreaterThan(autoFix(crisp).analysis.softness + 0.2);
    expect(r.applied).toContain("sharpen");
    expect(autoFix(crisp).applied).not.toContain("sharpen");
  });

  it("skip / force / dryRun", () => {
    const pg = scanPage({ paper: [236, 226, 200] });
    shadePage(pg.img);
    expect(autoFix(pg.img, { skip: ["shadows", "lighting"] }).applied).toEqual(["color_cast"]);
    const forced = autoFix(scanPage().img, { force: ["sharpen"] });
    expect(forced.applied).toEqual(["sharpen"]);
    const dry = autoFix(pg.img, { dryRun: true });
    expect(dry.applied).toEqual(autoFix(pg.img).applied);
    expect(same(dry.image, pg.img)).toBe(true);
    expect(AUTO_FIXES).toEqual(["shadows", "lighting", "color_cast", "show_through", "moire", "grain", "sharpen", "specks"]);
  });

  it("injected steps replace the built-in ones (sync and async), size is checked", async () => {
    const mo = moirePage().img;
    const seen: string[] = [];
    const mark = (img: RgbaImage): RgbaImage => {
      const out = copy(img);
      out.data[0] = 1;
      out.data[1] = 2;
      out.data[2] = 3;
      return out;
    };
    const r = autoFix(mo, {
      steps: {
        moire: (img, analysis) => {
          seen.push(`moire:${analysis.moire && analysis.moire.score >= 0.5}`);
          return mark(img);
        },
      },
    });
    expect(seen).toEqual(["moire:true"]);
    expect(Array.from(r.image.data.subarray(0, 3))).toEqual([1, 2, 3]);
    expect(() => autoFix(mo, { steps: { moire: () => solid(10, 10, [0, 0, 0]) } })).toThrow(/size/);
    expect(() => autoFix(mo, { steps: { moire: async (img) => img } })).toThrow(/autoFixAsync/);
    const ra = await autoFixAsync(mo, { steps: { moire: async (img) => mark(img) } });
    expect(ra.applied).toContain("moire");
    expect(Array.from(ra.image.data.subarray(0, 3))).toEqual([1, 2, 3]);
  });

  it("specks (opt-in): isolated dots on blank paper go; punctuation, colons and dotted lines stay", () => {
    const img = solid(1000, 1400, [240, 238, 232]);
    textBlock(img, { x: 80, y: 100, w: 840, h: 300 }, { size: 22, width: 2.6, rgb: [28, 28, 34], seed: 5 });
    const dot = (x: number, y: number, r = 1.6) => drawSegment(img, { x, y }, { x: x + 0.01, y }, 2 * r, [30, 30, 30]);
    const specks: Pt[] = [
      [500, 600],
      [200, 900],
      [820, 1100],
      [60, 1300],
      [930, 700],
    ];
    for (const [x, y] of specks) dot(x, y);
    // a full-stop right after the text, a colon in the open, a dotted leader line
    dot(925, 390, 2);
    dot(400, 800);
    dot(400, 815);
    for (let x = 300; x < 700; x += 12) dot(x, 1000, 1.4);
    const darkAt = (im: RgbaImage, [x, y]: Pt) => luma(im.data, (y * im.width + x) * 4) < 150;
    const plain = autoFix(img);
    expect(plain.applied).not.toContain("specks");
    const r = autoFix(img, { specks: true });
    expect(r.applied).toContain("specks");
    expect(r.analysis.specks).toBe(specks.length);
    for (const q of specks) expect(darkAt(r.image, q)).toBe(false);
    for (const q of [[925, 390], [400, 800], [400, 815], [300, 1000], [600, 1000]] as Pt[]) expect(darkAt(r.image, q)).toBe(true);
  });
});
