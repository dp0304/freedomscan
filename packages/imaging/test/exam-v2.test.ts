import { describe, expect, it } from "vitest";
import { cleanExamPaper, cleanExamPaperWith } from "../src/exam.ts";
import { applyBrush, type HandwritingSegmenter, removeHandwriting } from "../src/handwriting.ts";
import type { RgbaImage } from "../src/types.ts";
import { luma, pixel } from "./helpers.ts";
import { blackExamScene, camera, examScene, type Plane } from "./modes-synth.ts";

// Simulated phone photo of a worksheet: warm light, uneven illumination, lateral chromatic
// aberration (coloured fringes on black print), noise.
const scene = examScene(1);
const photo = camera(scene.img, { ca: 0.0008, tint: [1, 0.95, 0.84], level: 0.9, noise: 4, seed: 3 });
const W = photo.width;
const H = photo.height;
const N = W * H;

function dilate(p: Plane, r: number): Uint8Array {
  const out = new Uint8Array(N);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      if (!p[y * W + x]) continue;
      for (let dy = -r; dy <= r; dy++) {
        const yy = y + dy;
        if (yy < 0 || yy >= H) continue;
        for (let dx = -r; dx <= r; dx++) {
          const xx = x + dx;
          if (xx >= 0 && xx < W) out[yy * W + xx] = 1;
        }
      }
    }
  }
  return out;
}

const hwAny = new Uint8Array(N);
for (const k of ["blue", "blueBlack", "black", "pencil", "red"] as const) for (let i = 0; i < N; i++) if (scene.gt[k][i]) hwAny[i] = 1;
const nearHw = dilate(hwAny, 2);
/** Solid print pixels away from any handwriting (false-removal denominator). */
const printCore = new Uint8Array(N);
for (let i = 0; i < N; i++) printCore[i] = scene.gt.print[i] >= 200 && !nearHw[i] ? 1 : 0;
const core = (k: keyof typeof scene.gt) => {
  const m = new Uint8Array(N);
  for (let i = 0; i < N; i++) m[i] = scene.gt[k][i] >= 200 ? 1 : 0;
  return m;
};
/** Fraction of `sel` pixels with mask ≥ 128. */
const removed = (sel: Uint8Array, mask: Uint8Array): number => {
  let a = 0;
  let b = 0;
  for (let i = 0; i < N; i++) {
    if (!sel[i]) continue;
    a++;
    if (mask[i] >= 128) b++;
  }
  return b / a;
};
const pct = (v: number) => `${(100 * v).toFixed(2)}%`;
const log = (...a: unknown[]) => (globalThis as unknown as { console: { log: (...x: unknown[]) => void } }).console.log(...a);

describe("exam mode v2 (removeHandwriting / cleanExamPaper)", () => {
  it("mode all: removes blue, blue-black, pencil and red; keeps print and black ink", () => {
    const before = photo.data.slice();
    const { mask } = removeHandwriting(photo, { mode: "all" });
    const r = {
      print: removed(printCore, mask),
      blue: removed(core("blue"), mask),
      blueBlack: removed(core("blueBlack"), mask),
      pencil: removed(core("pencil"), mask),
      red: removed(core("red"), mask),
      black: removed(core("black"), mask),
    };
    log("exam all:", Object.entries(r).map(([k, v]) => `${k} ${pct(v)}`).join(", "));
    expect(r.print).toBeLessThan(0.01);
    expect(r.blue).toBeGreaterThan(0.97);
    expect(r.blueBlack).toBeGreaterThan(0.95);
    expect(r.pencil).toBeGreaterThan(0.8);
    expect(r.red).toBeGreaterThan(0.97);
    expect(r.black).toBeLessThan(0.05); // black ink is kept by default (indistinguishable from print by colour)
    expect(photo.data).toEqual(before); // input untouched
  });

  it("answers_only keeps red grading marks", () => {
    const { mask } = removeHandwriting(photo, { mode: "answers_only" });
    expect(removed(core("red"), mask)).toBeLessThan(0.05);
    expect(removed(core("blue"), mask)).toBeGreaterThan(0.97);
    expect(removed(printCore, mask)).toBeLessThan(0.01);
  });

  it("experimental blackInk: removes black answers written on blanks, print untouched", () => {
    const { mask } = removeHandwriting(photo, { mode: "all", blackInk: "remove" });
    const black = removed(core("black"), mask);
    const print = removed(printCore, mask);
    log(`exam blackInk=remove: black ${pct(black)}, print ${pct(print)}`);
    expect(black).toBeGreaterThan(0.8);
    expect(print).toBeLessThan(0.01);
  });

  it("cleanExamPaper: white paper, dark print, highlighter un-mixed, consistent stats", () => {
    const res = cleanExamPaper(photo);
    const { image, mask, stats } = res;
    expect(mask.length).toBe(N);
    expect(res.base?.width).toBe(W);
    expect(res.paperColor).toEqual([255, 255, 255]);
    // Paper: blank area top-left between title and questions.
    let paper = 0;
    let pn = 0;
    for (let y = 120; y < 150; y++) {
      for (let x = 100; x < 1100; x++) {
        if (nearHw[y * W + x] || scene.gt.print[y * W + x]) continue;
        paper += luma(pixel(image, x, y));
        pn++;
      }
    }
    expect(paper / pn).toBeGreaterThan(248);
    // Print (away from handwriting) stays dark.
    let pl = 0;
    let pc = 0;
    for (let i = 0; i < N; i += 7) {
      if (!printCore[i] || scene.gt.highlighter[i]) continue;
      pl += luma(pixel(image, i % W, Math.floor(i / W)));
      pc++;
    }
    expect(pl / pc).toBeLessThan(90);
    // Highlighter: background under it back to white, print under it still dark.
    const nearPrint = dilate(scene.gt.print, 2);
    let hb = 0;
    let hbn = 0;
    let hp = 0;
    let hpn = 0;
    for (let i = 0; i < N; i++) {
      if (!scene.gt.highlighter[i]) continue;
      const l = luma(pixel(image, i % W, Math.floor(i / W)));
      if (!nearPrint[i]) {
        hb += l;
        hbn++;
      } else if (scene.gt.print[i] >= 200) {
        hp += l;
        hpn++;
      }
    }
    log(`cleanExamPaper: paper ${(paper / pn).toFixed(1)}, print ${(pl / pc).toFixed(1)}, under highlighter ${(hb / hbn).toFixed(1)}, highlighted print ${(hp / hpn).toFixed(1)}`, JSON.stringify(stats));
    expect(hb / hbn).toBeGreaterThan(240);
    expect(hp / hpn).toBeLessThan(120);
    expect(stats.segmenter).toBe(false);
    expect(stats.pixels.pen).toBeGreaterThan(0);
    expect(stats.pixels.red).toBeGreaterThan(0);
    expect(stats.pixels.pencil).toBeGreaterThan(0);
    expect(stats.pixels.highlighter).toBeGreaterThan(0);
    expect(stats.printLevel).toBeGreaterThan(100);
    expect(stats.removedFraction).toBeGreaterThan(0.005);
    expect(stats.removedFraction).toBeLessThan(0.1);
  });

  it("cleanExamPaper keepRed / pencil keep / whiten false", () => {
    const res = cleanExamPaper(photo, { keepRed: true, pencil: "keep", whiten: false });
    expect(removed(core("red"), res.mask)).toBeLessThan(0.05);
    expect(removed(core("pencil"), res.mask)).toBeLessThan(0.2);
    expect(removed(core("blue"), res.mask)).toBeGreaterThan(0.97);
    // Not whitened: the paper keeps its photographed colour, also where strokes were.
    expect(pixel(res.image, 120, 130)).toEqual(pixel(photo, 120, 130));
    expect(pixel(res.base as RgbaImage, 120, 130)).toEqual(pixel(photo, 120, 130));
    expect(cleanExamPaper(photo, { base: false }).base).toBeUndefined();
  });

  it("injected segmenter replaces the heuristics (any resolution) and keeps print", async () => {
    const sw = W >> 1;
    const sh = H >> 1;
    let calls = 0;
    const segmenter: HandwritingSegmenter = {
      async segment(img) {
        calls++;
        expect(img).toBe(photo);
        const plane = new Uint8Array(sw * sh);
        for (let y = 0; y < sh; y++) {
          for (let x = 0; x < sw; x++) {
            let v = 0;
            for (let dy = 0; dy < 2; dy++) for (let dx = 0; dx < 2; dx++) v = Math.max(v, scene.gt.blue[(2 * y + dy) * W + 2 * x + dx], scene.gt.black[(2 * y + dy) * W + 2 * x + dx]);
            plane[y * sw + x] = v ? 255 : 0;
          }
        }
        return { width: sw, height: sh, handwriting: plane };
      },
    };
    const res = await cleanExamPaperWith(segmenter, photo);
    expect(calls).toBe(1);
    expect(res.stats.segmenter).toBe(true);
    expect(removed(core("blue"), res.mask)).toBeGreaterThan(0.95);
    expect(removed(core("black"), res.mask)).toBeGreaterThan(0.95); // the model knows black handwriting
    expect(removed(printCore, res.mask)).toBeLessThan(0.01);
    expect(removed(core("blueBlack"), res.mask)).toBeLessThan(0.05); // not in the model's mask
  });

  it("applyBrush restores removed strokes from base", () => {
    const res = cleanExamPaper(photo);
    // Find a removed blue pixel and restore around it.
    let at = -1;
    const blue = core("blue");
    for (let i = 0; i < N; i++) {
      if (blue[i] && res.mask[i] === 255) {
        at = i;
        break;
      }
    }
    expect(at).toBeGreaterThanOrEqual(0);
    const x = at % W;
    const y = Math.floor(at / W);
    const before = luma(pixel(res.image, x, y));
    const restored = applyBrush(res.base!, res.image, [{ points: [{ x, y }], radius: 6, action: "restore" }], { mask: res.mask, paperColor: res.paperColor });
    expect(before).toBeGreaterThan(240);
    expect(luma(pixel(restored, x, y))).toBeLessThan(before - 30);
  });
});

describe("black-ink answers (blackInk: \"remove\") on a worksheet answered in black pen only", () => {
  // Bold title, bold section headings, choice slots "（ ）", fill-in blanks, a table with a bold
  // header and one handwritten score, a free answer area, scratch work in the margin.
  const bs = blackExamScene(1);
  const n = bs.img.width * bs.img.height;
  const sel = (p: Plane) => {
    const m = new Uint8Array(n);
    for (let i = 0; i < n; i++) m[i] = p[i] >= 200 ? 1 : 0;
    return m;
  };
  const printOnly = new Uint8Array(n);
  for (let i = 0; i < n; i++) printOnly[i] = bs.gt.print[i] >= 200 && !bs.gt.hand[i] ? 1 : 0;
  const bold = sel(bs.gt.bold);
  const frac = (m: Uint8Array, mask: Uint8Array) => {
    let a = 0;
    let b = 0;
    for (let i = 0; i < n; i++) {
      if (!m[i]) continue;
      a++;
      if (mask[i] >= 128) b++;
    }
    return b / a;
  };
  const lights = {
    daylight: camera(bs.img, { seed: 7 }),
    dim: camera(bs.img, { tint: [0.95, 0.95, 1], level: 0.62, noise: 5, seed: 11 }),
  };

  it("keep (default): black handwriting stays, like the print", () => {
    const { mask } = removeHandwriting(lights.daylight, { mode: "all" });
    expect(frac(sel(bs.gt.hand), mask)).toBeLessThan(0.02);
    expect(frac(printOnly, mask)).toBeLessThan(0.002);
  });

  for (const [name, photo] of Object.entries(lights)) {
    it(`remove (${name}): answers in slots, on blanks, in the table and the answer area go; print and bold print stay`, () => {
      const { mask } = removeHandwriting(photo, { mode: "all", blackInk: "remove" });
      const r = {
        print: frac(printOnly, mask),
        bold: frac(bold, mask),
        hand: frac(sel(bs.gt.hand), mask),
        paren: frac(sel(bs.where.paren), mask),
        blank: frac(sel(bs.where.blank), mask),
        cell: frac(sel(bs.where.cell), mask),
        area: frac(sel(bs.where.area), mask),
        scratch: frac(sel(bs.where.scratch), mask),
      };
      log(`black exam ${name}:`, Object.entries(r).map(([k, v]) => `${k} ${pct(v)}`).join(", "));
      expect(r.print).toBeLessThan(0.002);
      expect(r.bold).toBeLessThan(0.002); // bold title, headings and table header are print
      expect(r.paren).toBeGreaterThan(0.9);
      expect(r.blank).toBeGreaterThan(0.75);
      expect(r.cell).toBeGreaterThan(0.9);
      expect(r.area).toBeGreaterThan(0.6);
      expect(r.hand).toBeGreaterThan(0.6);
    });
  }

  it("cleanExamPaper blackInk remove: answers whitened, bold title and headings stay dark", () => {
    const photo = lights.daylight;
    const W2 = photo.width;
    const res = cleanExamPaper(photo, { blackInk: "remove" });
    const mean = (m: Uint8Array) => {
      let s = 0;
      let c = 0;
      for (let i = 0; i < n; i++) {
        if (!m[i]) continue;
        s += luma(pixel(res.image, i % W2, Math.floor(i / W2)));
        c++;
      }
      return s / c;
    };
    const boldL = mean(bold);
    const parenL = mean(sel(bs.where.paren));
    log(`black exam cleanExamPaper: bold print ${boldL.toFixed(1)}, slot answers ${parenL.toFixed(1)}`);
    expect(boldL).toBeLessThan(90);
    expect(parenL).toBeGreaterThan(235);
  });
});
