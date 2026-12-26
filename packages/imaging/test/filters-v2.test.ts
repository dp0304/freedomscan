import { describe, expect, it } from "vitest";
import {
  adjustImage,
  adjustmentCurve,
  analyzeFilter,
  applyFilter,
  chooseAutoFilter,
  FILTER_INFO,
  FILTER_MODES,
  type RgbaImage,
  sharpen,
} from "../src/index.ts";
import { addNoise, blurImage, fillEllipse, fillRectRgb, solid } from "./helpers.ts";
import { meanLuma, meanRgb, type Pt, scanPage, textBlock } from "./scan-pages.ts";

const px = (img: RgbaImage, [x, y]: Pt) => {
  const p = (y * img.width + x) * 4;
  return [img.data[p], img.data[p + 1], img.data[p + 2]];
};
const luma = (c: readonly number[]) => 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2];
/** Red / blue excess over the other channels, averaged over points. */
const redness = (img: RgbaImage, pts: readonly Pt[]) => pts.reduce((s, q) => s + px(img, q)[0] - (px(img, q)[1] + px(img, q)[2]) / 2, 0) / pts.length;
const blueness = (img: RgbaImage, pts: readonly Pt[]) => pts.reduce((s, q) => s + px(img, q)[2] - (px(img, q)[0] + px(img, q)[1]) / 2, 0) / pts.length;
/** Mean ink coverage (255 − luma) over a box, inset by 6 px. */
function coverage(img: RgbaImage, b: { x: number; y: number; w: number; h: number }): number {
  let s = 0;
  let n = 0;
  for (let y = b.y + 6; y < b.y + b.h - 6; y++) {
    for (let x = b.x + 6; x < b.x + b.w - 6; x++) {
      s += 255 - luma(px(img, [x, y]));
      n++;
    }
  }
  return s / n;
}
/** Fraction of a box in mid-tones (40 … 215) and the number of distinct luma levels. */
function midtones(img: RgbaImage, b: { x: number; y: number; w: number; h: number }): { frac: number; levels: number } {
  let m = 0;
  let n = 0;
  const levels = new Set<number>();
  for (let y = b.y; y < b.y + b.h; y += 2) {
    for (let x = b.x; x < b.x + b.w; x += 2) {
      const l = luma(px(img, [x, y]));
      if (l > 40 && l < 215) m++;
      levels.add(Math.round(l));
      n++;
    }
  }
  return { frac: m / n, levels: levels.size };
}
const checksum = (img: RgbaImage) => {
  let h = 2166136261;
  for (let i = 0; i < img.data.length; i += 7) h = Math.imul(h ^ img.data[i], 16777619);
  return h >>> 0;
};

describe("filters v2 (scan look)", () => {
  const page = scanPage({ shade: true, stamp: true, signature: true, photo: true, portrait: true, block: true });
  const before = checksum(page.img);
  const outs = new Map(FILTER_MODES.map((m) => [m, applyFilter(page.img, m)]));
  const out = (m: (typeof FILTER_MODES)[number]) => outs.get(m) as RgbaImage;

  it("FILTER_MODES / FILTER_INFO cover every mode, ids only", () => {
    expect([...FILTER_MODES].sort()).toEqual(
      [
        ...["auto", "bw", "bw_stamp", "color", "eco", "enhance", "grayscale", "lighten", "original", "photocopy"], // (stored documents use these)
        ...["brighten", "clear", "invert", "no_handwriting", "no_shadow", "no_watermark", "sharpen_strong", "whiteboard"],
      ].sort(),
    );
    for (const m of FILTER_MODES) {
      const info = FILTER_INFO[m];
      expect(info).toBeDefined();
      // machine-readable metadata only (no UI strings): every string value is a lower-case id
      for (const v of Object.values(info).flat()) if (typeof v === "string") expect(v).toMatch(/^[a-z_]+$/);
    }
  });

  it("every mode: same size, input untouched, original is an exact copy", () => {
    expect(checksum(page.img)).toBe(before);
    for (const m of FILTER_MODES) {
      const o = out(m);
      expect(o.width).toBe(page.img.width);
      expect(o.height).toBe(page.img.height);
      expect(o.data).not.toBe(page.img.data);
    }
    expect(Array.from(out("original").data)).toEqual(Array.from(page.img.data));
  });

  it("every cleaning mode: even white paper (shading + cast shadow gone), dark text", () => {
    expect(Math.min(...page.paper.map((q) => luma(px(page.img, q))))).toBeLessThan(150); // the shadow
    for (const m of FILTER_MODES) {
      if (m === "original" || m === "invert") continue;
      const o = out(m);
      const paper = page.paper.map((q) => luma(px(o, q)));
      expect(Math.min(...paper), m).toBeGreaterThan(230);
      expect(meanLuma(o, page.ink), m).toBeLessThan(["lighten", "brighten", "no_shadow"].includes(m) ? 75 : 40);
    }
  });

  it("bw: binary; solid black block stays solid (no hollow outline)", () => {
    const bw = out("bw");
    for (let p = 0; p < bw.data.length; p += 4 * 31) expect(bw.data[p] === 0 || bw.data[p] === 255).toBe(true);
    expect(coverage(bw, page.block as NonNullable<typeof page.block>)).toBeGreaterThan(240);
  });

  it("bw: a mid-dark emblem is solid; a photo gradient crossing the limit gets one clean contour", () => {
    const img = solid(900, 700, [238, 236, 230]);
    textBlock(img, { x: 400, y: 80, w: 440, h: 200 }, { size: 22, width: 2.6, rgb: [30, 30, 36], seed: 4 });
    fillEllipse(img, 200, 180, 80, 80, [196, 62, 58]); // red emblem: ≈ 43 % of the paper's luma
    for (let y = 400; y < 620; y++) {
      for (let x = 100; x < 800; x++) {
        const v = 80 + (120 * (x - 100)) / 700; // a smooth sky, luma 80 → 200
        fillRectRgb(img, x, y, 1, 1, [v, v, v]);
      }
    }
    addNoise(img, 6, 3);
    const bw = applyFilter(img, "bw");
    expect(coverage(bw, { x: 150, y: 130, w: 100, h: 100 })).toBeGreaterThan(245); // not a hollow ring
    let flips = 0;
    let rows = 0;
    for (let y = 420; y < 600; y += 3, rows++) {
      for (let x = 111; x < 790; x++) if (px(bw, [x, y])[0] !== px(bw, [x - 1, y])[0]) flips++;
    }
    expect(flips / rows).toBeLessThan(2.5); // ≈ 1 edge per row, no band of noise specks
  });

  it("bw_stamp: text black, stamp stays red, signature stays blue, paper white", () => {
    const o = out("bw_stamp");
    expect(meanLuma(o, page.ink)).toBeLessThan(20);
    expect(redness(o, page.stamp as Pt[])).toBeGreaterThan(150);
    expect(blueness(o, page.signature as Pt[])).toBeGreaterThan(100);
    // bw has no colour at all
    expect(Math.abs(redness(out("bw"), page.stamp as Pt[]))).toBeLessThan(1);
  });

  it("color / enhance keep hues vivid; grayscale is neutral", () => {
    for (const m of ["color", "enhance", "lighten"] as const) {
      expect(redness(out(m), page.stamp as Pt[]), m).toBeGreaterThan(redness(page.img, page.stamp as Pt[]));
      expect(blueness(out(m), page.signature as Pt[]), m).toBeGreaterThan(100);
    }
    const g = out("grayscale");
    for (let p = 0; p < g.data.length; p += 4 * 53) {
      expect(g.data[p]).toBe(g.data[p + 1]);
      expect(g.data[p + 1]).toBe(g.data[p + 2]);
    }
  });

  it("photocopy: black text, white paper, but the portrait keeps its mid-tones", () => {
    const o = out("photocopy");
    const portrait = page.portrait as NonNullable<typeof page.portrait>;
    const mt = midtones(o, portrait);
    expect(mt.frac).toBeGreaterThan(0.6);
    expect(mt.levels).toBeGreaterThan(60); // smooth, not posterized
    expect(meanLuma(o, page.ink)).toBeLessThan(25);
    const c = px(o, [portrait.x + portrait.w / 2, portrait.y + portrait.h / 2].map(Math.round) as Pt);
    expect(Math.max(...c) - Math.min(...c)).toBeLessThanOrEqual(1); // grey, like a copier
    // bw posterizes the same patch
    expect(midtones(out("bw"), portrait).levels).toBeLessThan(4);
  });

  it("eco: solid areas lightened by ≥ 60 %, text stays black", () => {
    const block = page.block as NonNullable<typeof page.block>;
    const ecoCov = coverage(out("eco"), block);
    expect(ecoCov).toBeLessThan(0.4 * coverage(out("bw"), block));
    expect(ecoCov).toBeGreaterThan(20); // still visible
    expect(meanLuma(out("eco"), page.ink)).toBeLessThan(40);
  });

  it("eco: small dense characters stay black", () => {
    // Bold 10 pt print at 240 dpi: strokes of 3 px, 3 px apart, with soft edges
    const img = solid(1700, 2400, [250, 250, 250]);
    const ink: Pt[] = [];
    for (let gy = 300; gy < 2100; gy += 60) {
      for (let gx = 201; gx < 1500; gx += 42) {
        for (let y = gy; y < gy + 30; y += 6) {
          fillRectRgb(img, gx, y, 30, 6, [120, 120, 120]);
          fillRectRgb(img, gx, y, 30, 3, [20, 20, 20]);
          fillRectRgb(img, gx, y + 4, 30, 1, [245, 245, 245]);
          ink.push([gx + 15, y + 1]);
        }
      }
    }
    expect(meanLuma(applyFilter(img, "eco"), ink)).toBeLessThan(10);
  });

  it("auto = the analysed mode", () => {
    const mode = analyzeFilter(page.img).mode;
    expect(FILTER_MODES).toContain(mode);
    expect(Array.from(out("auto").data)).toEqual(Array.from(out(mode).data));
  });

  it("auto with a moiré hint (a de-moiréd screen photo): dark print on calm paper is a page like any other", () => {
    const text = scanPage({ w: 800, h: 1100 }).img;
    const stamp = scanPage({ w: 800, h: 1100, stamp: true }).img;
    for (const img of [text, stamp]) {
      expect(chooseAutoFilter(img, { moire: 0.3 })).toBe("clear");
      expect(chooseAutoFilter(img, { moire: 1 })).toBe("clear");
    }
    // (pale print: see screen.test.ts)
  });
});

/** Area between an edge profile (lo → hi) and the ideal step: smaller = sharper. */
function edgeBlurArea(p: ArrayLike<number>, lo: number, hi: number, x0: number, x1: number): number {
  let s = 0;
  for (let x = x0; x < x1; x++) s += Math.max(0, Math.min(p[x] - lo, hi - p[x]));
  return s;
}

describe("sharpen", () => {
  // soft vertical edge 60 → 200 (≈ Gaussian, σ ≈ 1.4 px) plus a flat noisy area
  const base = solid(240, 120, [60, 60, 60]);
  fillRectRgb(base, 120, 0, 120, 120, [200, 200, 200]);
  const soft = blurImage(base, 1, 3);
  addNoise(soft, 2.5, 5);
  const before = Array.from(soft.data);
  const rowLuma = (img: RgbaImage, y: number) => Array.from({ length: img.width }, (_, x) => luma(px(img, [x, y])));

  it("steepens edges without halos, leaves noise alone, input untouched", () => {
    const out = sharpen(soft, { amount: 1.5, radius: 1.5 });
    expect(Array.from(soft.data)).toEqual(before);
    expect(out.width).toBe(240);
    // average the profile over rows (noise)
    const prof = (img: RgbaImage) => {
      const acc = new Float64Array(img.width);
      for (let y = 20; y < 100; y++) rowLuma(img, y).forEach((v, x) => (acc[x] += v / 80));
      return acc;
    };
    const a = prof(soft);
    const b = prof(out);
    // the edge's transition is narrower (area between the profile and an ideal step)
    expect(edgeBlurArea(b, 60, 200, 105, 135)).toBeLessThan(0.75 * edgeBlurArea(a, 60, 200, 105, 135));
    // no halos: within ≈ overshoot (2) + noise of the flat levels on both sides
    expect(Math.min(...b)).toBeGreaterThan(Math.min(...a) - 4);
    expect(Math.max(...b)).toBeLessThan(Math.max(...a) + 4);
    // flat noisy region: noise not amplified much (coring)
    const sd = (img: RgbaImage) => {
      let s = 0;
      let s2 = 0;
      let n = 0;
      for (let y = 20; y < 100; y++) {
        for (let x = 10; x < 70; x++) {
          const v = luma(px(img, [x, y]));
          s += v;
          s2 += v * v;
          n++;
        }
      }
      return Math.sqrt(s2 / n - (s / n) ** 2);
    };
    expect(sd(out)).toBeLessThan(1.25 * sd(soft));
  });

  it("amount 0 is an identity copy", () => {
    const out = sharpen(soft, { amount: 0 });
    expect(out.data).not.toBe(soft.data);
    expect(Array.from(out.data)).toEqual(before);
  });
});

describe("adjustImage", () => {
  const ramp = solid(256, 8, [0, 0, 0]);
  for (let x = 0; x < 256; x++) for (let y = 0; y < 8; y++) ramp.data.set([x, x, x], (y * 256 + x) * 4);
  const colour = solid(64, 64, [200, 120, 80]);

  it("identity options → identical copy; input untouched", () => {
    const out = adjustImage(colour, {});
    expect(out.data).not.toBe(colour.data);
    expect(Array.from(out.data)).toEqual(Array.from(colour.data));
    expect(Array.from(colour.data.subarray(0, 4))).toEqual([200, 120, 80, 255]);
  });

  it("brightness lifts / lowers mid-tones, keeps black and white", () => {
    const up = adjustImage(ramp, { brightness: 0.5 });
    const down = adjustImage(ramp, { brightness: -0.5 });
    expect(px(up, [128, 4])[0]).toBeGreaterThan(150);
    expect(px(down, [128, 4])[0]).toBeLessThan(105);
    for (const o of [up, down]) {
      expect(px(o, [0, 4])[0]).toBeLessThan(3);
      expect(px(o, [255, 4])[0]).toBeGreaterThan(252);
    }
  });

  it("contrast spreads tones around the middle; the curve is monotonic", () => {
    const c = adjustImage(ramp, { contrast: 0.6 });
    expect(px(c, [70, 4])[0]).toBeLessThan(60);
    expect(px(c, [185, 4])[0]).toBeGreaterThan(195);
    for (const [b, k] of [
      [0, 1],
      [0.8, -0.5],
      [-0.6, 0.9],
    ]) {
      const lut = adjustmentCurve(b, k);
      for (let i = 1; i < 256; i++) expect(lut[i]).toBeGreaterThanOrEqual(lut[i - 1]);
    }
  });

  it("saturation −1 → grey, + → more colourful", () => {
    const g = px(adjustImage(colour, { saturation: -1 }), [5, 5]);
    expect(Math.max(...g) - Math.min(...g)).toBeLessThanOrEqual(1);
    const s = px(adjustImage(colour, { saturation: 0.5 }), [5, 5]);
    expect(s[0] - s[2]).toBeGreaterThan(120 + 20);
  });

  it("sharpness steepens an edge", () => {
    const edge = solid(120, 40, [50, 50, 50]);
    fillRectRgb(edge, 60, 0, 60, 40, [210, 210, 210]);
    const soft = blurImage(edge, 1, 3);
    const out = adjustImage(soft, { sharpness: 1 });
    const row = (img: RgbaImage) => Array.from({ length: 120 }, (_, x) => luma(px(img, [x, 20])));
    expect(edgeBlurArea(row(out), 50, 210, 50, 70)).toBeLessThan(0.9 * edgeBlurArea(row(soft), 50, 210, 50, 70));
    expect(Math.min(...row(out))).toBeGreaterThan(50 - 8);
    expect(Math.max(...row(out))).toBeLessThan(210 + 8);
    // flat areas keep their level (no halo, no shift)
    expect(Math.abs(meanRgb(out, { x: 0, y: 0, w: 40, h: 40 })[0] - 50)).toBeLessThan(2);
  });
});
