import { describe, expect, it } from "vitest";
import { analyzeFilter, analyzeMoire, applyFilter, autoFix, chooseAutoFilter, reduceMoire, type RgbaImage } from "../src/index.ts";
import { fillsOf } from "../src/internal/fills.ts";
import { estimatePaper } from "../src/internal/paper.ts";
import { screenPattern, withoutGrain } from "../src/internal/screen.ts";
import { blurImage, fillRectRgb, solid } from "./helpers.ts";
import { bandsPage, type Box, meanLuma, meanRgb, type Pt, scanPage, screenPage, textBlock, wavesPage } from "./scan-pages.ts";

/** Luma, and the difference of its yellow and blue parts (0 for grey), as planes. */
function planes(img: RgbaImage): { y: Float32Array; tone: Float32Array } {
  const n = img.width * img.height;
  const y = new Float32Array(n);
  const tone = new Float32Array(n);
  for (let i = 0, p = 0; i < n; i++, p += 4) {
    const [r, g, b] = [img.data[p], img.data[p + 1], img.data[p + 2]];
    y[i] = 0.299 * r + 0.587 * g + 0.114 * b;
    tone[i] = 0.25 * r + 0.5 * g - 0.75 * b;
  }
  return { y, tone };
}
const rms = (a: Float32Array, b: Float32Array): number => {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += (a[i] - b[i]) ** 2;
  return Math.sqrt(s / a.length);
};
/** How restless a blank box is: the deviation from its mean, per channel, in levels. */
function unrest(img: RgbaImage, b: Box): number[] {
  return [0, 1, 2].map((c) => {
    let s = 0;
    let q = 0;
    let n = 0;
    for (let y = b.y; y < b.y + b.h; y++) {
      for (let x = b.x; x < b.x + b.w; x++, n++) {
        const v = img.data[(y * img.width + x) * 4 + c];
        s += v;
        q += v * v;
      }
    }
    return Math.sqrt(q / n - (s / n) ** 2);
  });
}
/** Mean of (blue − red) over points. */
const blue = (img: RgbaImage, pts: readonly Pt[]): number => pts.reduce((s, [x, y]) => s + img.data[(y * img.width + x) * 4 + 2] - img.data[(y * img.width + x) * 4], 0) / pts.length;

describe("photos of a screen (翻拍螢幕)", () => {
  const screen = screenPage();

  it("screenPattern: nothing is found on a page without one", () => {
    const [W, H] = [700, 500];
    const none = new Float32Array(W * H);
    const page = planes(scanPage({ w: W, h: H }).img);
    expect(rms(screenPattern(page.y, page.tone, W, H, "fine").a, none)).toBeLessThan(0.3);
    // text, its lines and letters as regular as they come, left out as the caller does
    const text = solid(W, H, [238, 236, 230]);
    textBlock(text, { x: 40, y: 40, w: 620, h: 420 }, { size: 18, width: 2.4, rgb: [30, 32, 38], seed: 3 });
    const { y, tone } = planes(text);
    const bare = y.map((v) => (v > 225 ? 1 : 0));
    expect(rms(screenPattern(y, tone, W, H, "slow", bare).a, none)).toBeLessThan(0.05);
    const colour = screenPattern(tone, tone, W, H, "colour", bare);
    expect(rms(colour.a, none) + rms(colour.b, none)).toBeLessThan(0.05);
  });

  it("screenPattern: the fine pattern as it is on the bare ground, print told from it", () => {
    const { width: W } = screen.img;
    const seen = planes(screen.img);
    const real = planes(screen.clean);
    const { a, bare, light } = screenPattern(seen.y, seen.tone, W, screen.img.height, "fine");
    const { blank } = screen;
    let was = 0;
    let is = 0;
    for (let y = blank.y; y < blank.y + blank.h; y++) {
      for (let x = blank.x, i = y * W + x; x < blank.x + blank.w; x++, i++) {
        was += (seen.y[i] - real.y[i]) ** 2;
        is += (seen.y[i] - a[i] - real.y[i]) ** 2;
        expect(light[i]).toBeGreaterThan(215);
        expect(light[i]).toBeLessThan(240);
      }
    }
    // (what is left is the slow pattern and the noise)
    expect(Math.sqrt(is / was)).toBeLessThan(0.75);
    const share = (pts: readonly Pt[]) => pts.reduce((s, [x, y]) => s + bare[y * W + x], 0) / pts.length;
    expect(share(screen.ink)).toBeLessThan(0.05);
    expect(share([[300, 1200], [500, 1250], [700, 1300]])).toBeGreaterThan(0.95);
  });

  it("withoutGrain: noise goes, edges stay", () => {
    const W = 300;
    const H = 200;
    const a = new Float32Array(W * H);
    let seed = 7;
    for (let i = 0; i < a.length; i++) {
      seed = (seed * 16807) % 2147483647;
      a[i] = (i % W < 150 ? 230 : 60) + 6 * (seed / 2147483647 - 0.5);
    }
    const was = a.slice();
    withoutGrain(a, W, H);
    const spread = (p: Float32Array, x0: number, x1: number) => {
      let s = 0;
      let q = 0;
      let n = 0;
      for (let y = 4; y < H - 4; y++) for (let x = x0; x < x1; x++, n++) (s += p[y * W + x]), (q += p[y * W + x] ** 2);
      return Math.sqrt(q / n - (s / n) ** 2);
    };
    expect(spread(a, 10, 140)).toBeLessThan(0.7 * spread(was, 10, 140));
    for (let y = 10; y < H - 10; y += 20) {
      expect(a[y * W + 149]).toBeGreaterThan(220);
      expect(a[y * W + 150]).toBeLessThan(70);
    }
  });

  it("reduceMoire: calm paper, black letters, the link stays blue", () => {
    const a = analyzeMoire(screen.img);
    expect(a.score).toBeGreaterThanOrEqual(0.5);
    expect(a.texture).toBeGreaterThanOrEqual(4);
    const out = reduceMoire(screen.img);
    const was = unrest(screen.img, screen.blank);
    const is = unrest(out, screen.blank);
    for (let c = 0; c < 3; c++) {
      expect(was[c]).toBeGreaterThan(15);
      expect(is[c]).toBeLessThan(2);
    }
    expect(meanLuma(out, screen.ink)).toBeLessThan(meanLuma(screen.clean, screen.ink) + 15);
    expect(Math.abs(blue(out, screen.ink))).toBeLessThan(15); // the pattern's colours are off the letters …
    expect(blue(out, screen.link)).toBeGreaterThan(0.6 * blue(screen.clean, screen.link)); // … and the link's own is on them
    // twice the same
    expect(reduceMoire(screen.img).data).toEqual(out.data);
  });

  it("reduceMoire: coloured areas stay as they are, up to their edges, and the paper beside them stays paper", () => {
    const page = screenPage({ areas: true });
    const out = reduceMoire(page.img);
    const mean = (b: Box): number[] => {
      const s = [0, 0, 0];
      for (let y = b.y; y < b.y + b.h; y++) for (let x = b.x; x < b.x + b.w; x++) for (let c = 0; c < 3; c++) s[c] += out.data[(y * out.width + x) * 4 + c];
      return s.map((v) => v / (b.w * b.h));
    };
    const off = (a: readonly number[], b: readonly number[]) => Math.max(...a.map((v, c) => Math.abs(v - b[c])));
    for (const { box, rgb } of page.areas) {
      expect(off(mean({ x: box.x + 20, y: box.y + 16, w: box.w - 40, h: box.h - 32 }), rgb)).toBeLessThan(12);
      // the strip inside its upper edge, and the paper above that
      expect(off(mean({ x: box.x + 20, y: box.y + 4, w: box.w - 40, h: 6 }), rgb)).toBeLessThan(26);
      expect(off(mean({ x: box.x + 20, y: box.y - 14, w: box.w - 40, h: 8 }), [226, 229, 234])).toBeLessThan(14);
    }
  });

  it("strength 0 changes nothing", () => {
    expect(reduceMoire(screen.img, { strength: 0 }).data).toEqual(screen.img.data);
  });

  it("autoFix: pale lines on a screen are not taken for print from the back", () => {
    const pale = screenPage({ pale: 176 });
    const r = autoFix(pale.img, { beforeLook: true });
    expect(r.applied).toContain("moire");
    expect(r.applied).not.toContain("show_through");
    const paper = meanLuma(r.image, [[500, 1200], [300, 1250], [700, 1300]]);
    expect(paper - meanLuma(r.image, pale.pale)).toBeGreaterThan(35);
  });

  it("auto: a repaired screen with dark print is a page like any other", () => {
    const r = autoFix(screen.img, { beforeLook: true });
    const moire = r.analysis.moire?.score;
    expect(moire).toBeGreaterThanOrEqual(0.5);
    const a = analyzeFilter(r.image, { moire });
    expect(a.reason).not.toBe("moire");
    expect(a.mode).toBe("clear");
    const look = applyFilter(r.image, "auto", { moire });
    expect(Math.max(...unrest(look, screen.blank))).toBeLessThan(1.5);
    // not repaired, the pattern is still there to be seen
    expect(chooseAutoFilter(screen.img, { moire })).toBe("grayscale");
  });

  it("auto: print in middling grey on paper that came out calm is a page like any other", () => {
    const page = solid(900, 1200, [238, 239, 240]);
    textBlock(page, { x: 60, y: 60, w: 780, h: 420 }, { size: 20, width: 2.6, rgb: [118, 120, 124], seed: 9 });
    const soft = blurImage(page, 1, 1);
    expect(chooseAutoFilter(soft, { moire: 1 })).toBe("clear");
  });

  it("auto: pale print after the repair gets no more contrast than it needs", () => {
    const page = solid(900, 1200, [238, 239, 240]);
    textBlock(page, { x: 60, y: 60, w: 780, h: 1050 }, { size: 20, width: 2.2, rgb: [150, 152, 156], seed: 9 });
    const soft = blurImage(page, 1, 2);
    expect(chooseAutoFilter(soft)).toBe("clear");
    const a = analyzeFilter(soft, { moire: 1 });
    expect([a.mode, a.reason]).toEqual(["grayscale", "moire"]);
    expect(applyFilter(soft, "auto", { moire: 1 }).data).toEqual(applyFilter(soft, "grayscale").data);
  });

  it("broad waves of colour: seen, and gone from the paper; pale tints and black print stay", () => {
    const page = wavesPage();
    const a = analyzeMoire(page.img);
    expect(a.texture).toBeLessThan(4); // (too slow for the tiles of the fine pattern)
    expect(a.waves).toBeGreaterThanOrEqual(1.6);
    expect(a.score).toBeGreaterThanOrEqual(0.5);
    const was = unrest(page.img, page.blank);
    const r = autoFix(page.img, { beforeLook: true });
    expect(r.applied).toContain("moire");
    const is = unrest(r.image, page.blank);
    for (let c = 0; c < 3; c++) {
      expect(was[c]).toBeGreaterThan(5);
      expect(is[c]).toBeLessThan(1);
    }
    const look = applyFilter(r.image, "auto", { moire: r.analysis.moire?.score });
    const paper = meanRgb(look, page.blank);
    expect(Math.min(...paper)).toBeGreaterThan(251);
    expect(Math.max(...unrest(look, page.blank))).toBeLessThan(1.5);
    expect(meanLuma(look, page.ink)).toBeLessThan(60);
    // each tint is as far from the paper as it was, in every channel
    for (const { box, rgb } of page.tints) {
      const inside = { x: box.x + 12, y: box.y + 8, w: box.w - 24, h: box.h / 2 - 8 };
      const seen = meanRgb(r.image, inside);
      const beside = meanRgb(r.image, page.blank);
      rgb.forEach((v, c) => expect(Math.abs(seen[c] / beside[c] - v / [214, 214, 212][c])).toBeLessThan(0.035));
    }
  });

  it("broad waves: seen where they cross only a part of the page", () => {
    const page = wavesPage({ fading: true });
    const a = analyzeMoire(page.img);
    expect(a.texture).toBeLessThan(4);
    expect(a.waves).toBeGreaterThanOrEqual(1.6);
    const was = unrest(page.img, page.blank);
    const r = autoFix(page.img, { beforeLook: true });
    expect(r.applied).toContain("moire");
    const is = unrest(r.image, page.blank);
    for (let c = 0; c < 3; c++) {
      expect(was[c]).toBeGreaterThan(5);
      expect(is[c]).toBeLessThan(1.2);
    }
    const look = applyFilter(r.image, "auto", { moire: r.analysis.moire?.score });
    expect(Math.min(...meanRgb(look, page.blank))).toBeGreaterThan(251);
    expect(meanLuma(look, page.ink)).toBeLessThan(60);
  });

  it("broad waves: found again at another size, whatever the analysis says there", () => {
    const page = wavesPage({ waves: 0.022 });
    const fixed = autoFix(page.img, { beforeLook: true, replay: ["moire"] });
    expect(fixed.applied).toEqual(["moire"]);
    expect(Math.max(...unrest(fixed.image, page.blank))).toBeLessThan(1.2);
  });

  it("broad waves: not seen where there are none, nor in changing light, nor on striped paper", () => {
    expect(analyzeMoire(wavesPage({ waves: 0 }).img).waves).toBe(0);
    expect(analyzeMoire(wavesPage({ waves: 0, light: true }).img).waves).toBe(0);
    const striped = solid(1000, 1400, [236, 236, 234]);
    for (let y = 100; y < 1300; y += 60) for (let x = 60; x < 940; x += 290) fillRectRgb(striped, x, y, 280, 30, (y / 60) % 2 < 1 ? [214, 232, 214] : [234, 214, 226]);
    textBlock(striped, { x: 70, y: 106, w: 860, h: 1190 }, { size: 18, width: 2.2, rgb: [40, 42, 46], seed: 3 });
    expect(analyzeMoire(striped).waves).toBe(0);
  });

  it("fine bands of colour: the paper is white and not pale green, whether or not the repair has run", () => {
    // (every channel by its own lightest places made it 246, 255, 250)
    const page = bandsPage();
    const look = applyFilter(page.img, "clear");
    expect(Math.min(...meanRgb(look, page.blank))).toBeGreaterThan(253);
    expect(meanLuma(look, page.ink)).toBeLessThan(60);
  });

  it("fine bands of colour: no printed area, however broad they are", () => {
    // (the whole page was one)
    expect(fillsOf(bandsPage({ period: 28 }).img)?.kind.some((k) => k > 0) ?? false).toBe(false);
  });

  it("the same bands in green ink keep their colour, and coloured grain is no screen", () => {
    expect(estimatePaper(bandsPage().img).pattern).toBeGreaterThan(5);
    const page = bandsPage({ kind: "ink" });
    expect(estimatePaper(page.img).pattern).toBe(0);
    const [r, g] = meanRgb(applyFilter(page.img, "clear"), page.blank);
    expect(g - r).toBeGreaterThan(3);
    expect(estimatePaper(bandsPage({ kind: "grain", swing: 1.6 }).img).pattern).toBe(0);
  });
});
