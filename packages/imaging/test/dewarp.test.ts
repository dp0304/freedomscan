import { describe, expect, it } from "vitest";
import { removeFingers } from "../src/book.ts";
import { dewarpPage, estimatePageCurl, flattenBookSpread } from "../src/dewarp.ts";
import type { RgbaImage } from "../src/types.ts";
import { isSkin } from "../src/internal/color.ts";
import { addNoise, drawFinger, fillRectRgb, luma, pixel, rng, solid } from "./helpers.ts";
import { camera, curlScene, rotateSmall } from "./modes-synth.ts";

const log = (...a: unknown[]) => (globalThis as unknown as { console: { log: (...x: unknown[]) => void } }).console.log(...a);

/**
 * Text-line waviness, independent of the library: in 40 px column strips, the phase of the
 * line period (complex demodulation with a Hann window over ~5 lines) gives each strip's line
 * offset; per window row, the spread of the offsets after removing a linear trend (a tilted but
 * straight line scores 0). Max over three window rows. ≈ 2 px on a flat page (glyph shapes).
 */
function waviness(img: RgbaImage, period = 44): number {
  const W = img.width;
  const H = img.height;
  const d = img.data;
  let worst = 0;
  for (const yc of [0.25, 0.5, 0.75].map((f) => Math.round(f * H))) {
    const xs: number[] = [];
    const offs: number[] = [];
    let prev: number | null = null;
    for (let x0 = Math.round(0.1 * W); x0 + 40 <= 0.9 * W; x0 += 40) {
      let re = 0;
      let im = 0;
      const half = Math.round(2.5 * period);
      for (let y = yc - half; y <= yc + half; y++) {
        if (y < 0 || y >= H) continue;
        let s = 0;
        for (let x = x0; x < x0 + 40; x++) {
          const p = (y * W + x) * 4;
          s += 255 - (0.299 * d[p] + 0.587 * d[p + 1] + 0.114 * d[p + 2]);
        }
        const w = 0.5 + 0.5 * Math.cos((Math.PI * (y - yc)) / half);
        const ph = (2 * Math.PI * (y - yc)) / period;
        re += s * w * Math.cos(ph);
        im -= s * w * Math.sin(ph);
      }
      let off = (Math.atan2(im, re) * period) / (2 * Math.PI);
      if (prev !== null) {
        while (off - prev > period / 2) off -= period;
        while (prev - off > period / 2) off += period;
      }
      prev = off;
      xs.push(x0 + 20);
      offs.push(off);
    }
    const n = xs.length;
    const mx = xs.reduce((a, b) => a + b, 0) / n;
    const my = offs.reduce((a, b) => a + b, 0) / n;
    const b = xs.reduce((s, x, i) => s + (x - mx) * (offs[i] - my), 0) / xs.reduce((s, x) => s + (x - mx) ** 2, 0);
    const res = offs.map((o, i) => o - (my + b * (xs[i] - mx)));
    worst = Math.max(worst, Math.max(...res) - Math.min(...res));
  }
  return worst;
}

describe("book mode: page curl flattening", () => {
  it("straightens curled text lines (mild and strong curl)", () => {
    for (const strength of [0.5, 1, 1.5]) {
      const { curled } = curlScene(strength, 1);
      const img = camera(curled, { seed: 3, noise: 3, ca: 0 });
      const before = img.data.slice();
      const curl = estimatePageCurl(img);
      const out = dewarpPage(img, { curl });
      const w0 = waviness(img);
      const w1 = waviness(out);
      log(`dewarp strength ${strength}: model bow ${curl.maxBow.toFixed(1)} px, ${curl.lineCount} lines, confidence ${curl.confidence.toFixed(2)}; waviness ${w0.toFixed(1)} → ${w1.toFixed(1)} px; ${img.width}×${img.height} → ${out.width}×${out.height}`);
      expect(curl.flat).toBe(false);
      expect(curl.confidence).toBeGreaterThan(0.5);
      expect(w0).toBeGreaterThan(8);
      expect(w1).toBeLessThan(4);
      expect(out.width).toBe(curl.width);
      expect(out.height).toBe(curl.height);
      expect(img.data).toEqual(before);
    }
  });

  it("leaves a flat page alone (pixel-identical copy)", () => {
    const { flat } = curlScene(0, 2);
    const curl = estimatePageCurl(flat);
    expect(curl.flat).toBe(true);
    const out = dewarpPage(flat);
    expect(out).not.toBe(flat);
    expect(out.width).toBe(flat.width);
    expect(out.data).toEqual(flat.data);
  });

  it("blank page: nothing to measure, returned unchanged", () => {
    const blank = solid(600, 800, [240, 238, 232]);
    const curl = estimatePageCurl(blank);
    expect(curl.flat).toBe(true);
    expect(curl.lineCount).toBe(0);
    expect(dewarpPage(blank).data).toEqual(blank.data);
  });

  it("flattenBookSpread: splits at the gutter and flattens both pages", () => {
    // Left page curls towards the spine on its right; mirror it for the right page.
    const { curled } = curlScene(1, 4);
    const W = curled.width;
    const H = curled.height;
    const spread = solid(2 * W + 20, H, [246, 243, 236]);
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const s = (y * W + x) * 4;
        const l = (y * spread.width + x) * 4;
        const r = (y * spread.width + 2 * W + 19 - x) * 4;
        for (let c = 0; c < 3; c++) {
          spread.data[l + c] = curled.data[s + c];
          spread.data[r + c] = curled.data[s + c];
        }
      }
      // Gutter shadow.
      for (let x = W - 40; x < W + 60; x++) {
        const t = 1 - Math.abs(x - (W + 10)) / 50;
        if (t <= 0) continue;
        const p = (y * spread.width + x) * 4;
        for (let c = 0; c < 3; c++) spread.data[p + c] *= 1 - 0.45 * t;
      }
    }
    const img = camera(spread, { seed: 9, noise: 3, ca: 0 });
    const [left, right] = flattenBookSpread(img);
    const wl = waviness(left);
    const wr = waviness(right);
    log(`flattenBookSpread: waviness left ${wl.toFixed(1)}, right ${wr.toFixed(1)} px (input pages ≈ ${waviness(curled).toFixed(1)})`);
    expect(left.width).toBeGreaterThan(0.8 * W);
    expect(right.width).toBeGreaterThan(0.8 * W);
    expect(wl).toBeLessThan(5);
    expect(wr).toBeLessThan(5);
  });

  it("flattenBookSpread crops each page to itself by default (no desk wedges in the corners)", () => {
    const { curled } = curlScene(1, 6);
    const W = curled.width;
    const H = curled.height;
    const spread = solid(2 * W, H, [246, 243, 236]);
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const s = (y * W + x) * 4;
        for (let c = 0; c < 3; c++) {
          spread.data[(y * spread.width + x) * 4 + c] = curled.data[s + c];
          spread.data[(y * spread.width + 2 * W - 1 - x) * 4 + c] = curled.data[s + c];
        }
      }
    }
    // A slightly turned spread on a dark desk: wedges of desk in every corner.
    const img = camera(rotateSmall(spread, 2.5, [70, 60, 52]), { seed: 3, noise: 3, ca: 0 });
    const desk = (p: RgbaImage) => {
      // Desk in the outer 6 % band: pixels whose whole 7 × 7 neighbourhood is dark (text strokes
      // are thin).
      const dark = new Uint8Array(p.width * p.height);
      for (let i = 0; i < dark.length; i++) {
        dark[i] = 0.299 * p.data[i * 4] + 0.587 * p.data[i * 4 + 1] + 0.114 * p.data[i * 4 + 2] < 110 ? 1 : 0;
      }
      const bx = Math.round(0.06 * p.width);
      const by = Math.round(0.06 * p.height);
      let cnt = 0;
      let all = 0;
      for (let y = 3; y < p.height - 3; y++) {
        for (let x = 3; x < p.width - 3; x++) {
          if (x >= bx && x < p.width - bx && y >= by && y < p.height - by) continue;
          all++;
          let k = 0;
          for (let dy = -3; dy <= 3; dy++) for (let dx = -3; dx <= 3; dx++) k += dark[(y + dy) * p.width + x + dx];
          if (k >= 45) cnt++;
        }
      }
      return cnt / all;
    };
    const cropped = flattenBookSpread(img);
    const kept = flattenBookSpread(img, { cropToEdges: false });
    const dc = cropped.map(desk);
    const dk = kept.map(desk);
    log(`flattenBookSpread desk in the border band: default ${dc.map((v) => (100 * v).toFixed(2)).join(" / ")} %, cropToEdges false ${dk.map((v) => (100 * v).toFixed(2)).join(" / ")} %`);
    for (const v of dk) expect(v).toBeGreaterThan(0.02);
    for (const v of dc) expect(v).toBeLessThan(0.004);
    for (const p of cropped) expect(p.width).toBeGreaterThan(0.85 * W);
  });

  it("flattenBookSpread fingers 'remove': paints the finger, crops the (skin-coloured) wooden desk below the spine", () => {
    const { curled } = curlScene(1, 6);
    const W = curled.width;
    const H = curled.height;
    const spread = solid(2 * W, H, [246, 243, 236]);
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const s = (y * W + x) * 4;
        for (let c = 0; c < 3; c++) {
          spread.data[(y * spread.width + x) * 4 + c] = curled.data[s + c];
          spread.data[(y * spread.width + 2 * W - 1 - x) * 4 + c] = curled.data[s + c];
        }
      }
    }
    // Striped wood (skin-toned to a colour test) where the page bottoms lift at the spine.
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < 2 * W; x++) {
        if (y < H - 14 - 80 * Math.exp(-(((x - W) / 240) ** 2))) continue;
        const k = 18 * Math.sin(x / 3.1 + Math.sin(y / 17));
        const p = (y * spread.width + x) * 4;
        spread.data[p] = 150 + k;
        spread.data[p + 1] = 100 + 0.7 * k;
        spread.data[p + 2] = 62 + 0.45 * k;
      }
    }
    // Gutter shadow; a finger over the left page's outer margin with its shadow.
    for (let y = 0; y < H; y++) {
      for (let x = W - 50; x < W + 50; x++) {
        const t = 1 - Math.abs(x - W) / 50;
        const p = (y * spread.width + x) * 4;
        for (let c = 0; c < 3; c++) spread.data[p + c] *= 1 - 0.4 * t;
      }
    }
    drawFinger(spread, { x: 128, y: 560 }, Math.PI, 42, [222, 168, 138], { dx: 8, dy: 12, depth: 0.28, soft: 16 });
    const img = camera(spread, { seed: 4, noise: 3, ca: 0 });
    const skin = (p: RgbaImage, band = 1) => {
      let k = 0;
      let all = 0;
      for (let y = Math.floor((1 - band) * p.height); y < p.height; y++) {
        for (let x = 0; x < p.width; x++) {
          const q = (y * p.width + x) * 4;
          all++;
          // Finger / wood (red − green ≈ 50), not the warm paper (≈ 10).
          if (isSkin(p.data[q], p.data[q + 1], p.data[q + 2]) && p.data[q] - p.data[q + 1] >= 25) k++;
        }
      }
      return k / all;
    };
    // Mean |horizontal step| of luma in the bottom 6 % (blank paper there): stripes show up here.
    const stripes = (p: RgbaImage) => {
      let s = 0;
      let k = 0;
      for (let y = Math.floor(0.94 * p.height); y < p.height; y++) {
        for (let x = 1; x < p.width; x++) {
          const q = (y * p.width + x) * 4;
          s += Math.abs(luma([p.data[q], p.data[q + 1], p.data[q + 2]]) - luma([p.data[q - 4], p.data[q - 3], p.data[q - 2]]));
          k++;
        }
      }
      return s / k;
    };
    // Largest deviation of a column's mean luma from the median column in the bottom 8 %: a
    // painted-over desk turns into a bright / dark streak there.
    const streak = (p: RgbaImage) => {
      const y0 = Math.floor(0.92 * p.height);
      const m: number[] = [];
      for (let x = 0; x < p.width; x++) {
        let s = 0;
        for (let y = y0; y < p.height; y++) s += luma(pixel(p, x, y));
        m.push(s / (p.height - y0));
      }
      const med = [...m].sort((a, b) => a - b)[m.length >> 1];
      return Math.max(...m.map((v) => Math.abs(v - med)));
    };
    const kept = flattenBookSpread(img);
    const removed = flattenBookSpread(img, { fingers: "remove" });
    log(
      `flattenBookSpread fingers: skin ${kept.map((p) => (100 * skin(p)).toFixed(2)).join(" / ")} % kept → ${removed.map((p) => (100 * skin(p)).toFixed(2)).join(" / ")} % removed; ` +
        `bottom band steps ${removed.map((p) => stripes(p).toFixed(2)).join(" / ")}, worst column ${removed.map((p) => streak(p).toFixed(1)).join(" / ")} ` +
        `(painting before the flattening: ≈ 1.8 and 55)`,
    );
    expect(skin(kept[0])).toBeGreaterThan(0.004);
    for (const p of removed) {
      expect(skin(p)).toBeLessThan(0.001);
      expect(skin(p, 0.08)).toBeLessThan(0.002);
      expect(stripes(p)).toBeLessThan(1.3);
      expect(streak(p)).toBeLessThan(25);
    }
  });
});

describe("removeFingers", () => {
  it("fills the finger with the shaded paper around it (tone and grain), not a flat patch", () => {
    const W = 900;
    const H = 1100;
    const img = solid(W, H, [0, 0, 0]);
    const r = rng(11);
    // Paper shaded from 236 (right) to 168 (left edge), with grain; text lines away from the edge.
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const shade = 168 + 68 * Math.min(1, x / 500);
        const n = (r() + r() + r() - 1.5) * 5;
        const p = (y * W + x) * 4;
        img.data[p] = shade + n;
        img.data[p + 1] = shade * 0.98 + n;
        img.data[p + 2] = shade * 0.93 + n;
        img.data[p + 3] = 255;
        if (x > 260 && x < 840 && y % 40 < 9) for (let c = 0; c < 3; c++) img.data[p + c] = 40;
      }
    }
    drawFinger(img, { x: 118, y: 560 }, Math.PI, 42, [222, 168, 138]);
    const out = removeFingers(img);
    const stats = (im: RgbaImage, x0: number, x1: number, y0: number, y1: number) => {
      const v: number[] = [];
      for (let y = y0; y < y1; y++) {
        for (let x = x0; x < x1; x++) {
          const q = (y * W + x) * 4;
          v.push(0.299 * im.data[q] + 0.587 * im.data[q + 1] + 0.114 * im.data[q + 2]);
        }
      }
      const m = v.reduce((a, b) => a + b, 0) / v.length;
      return { m, sd: Math.sqrt(v.reduce((a, b) => a + (b - m) ** 2, 0) / v.length) };
    };
    const fill = stats(out, 20, 120, 545, 575);
    const paper = stats(img, 20, 120, 470, 500);
    log(`removeFingers: fill luma ${fill.m.toFixed(1)} ± ${fill.sd.toFixed(1)}, paper beside it ${paper.m.toFixed(1)} ± ${paper.sd.toFixed(1)}`);
    expect(Math.abs(fill.m - paper.m)).toBeLessThan(6);
    expect(fill.sd).toBeGreaterThan(0.5 * paper.sd);
    const q = (560 * W + 60) * 4;
    expect(Math.max(out.data[q], out.data[q + 1], out.data[q + 2]) - Math.min(out.data[q], out.data[q + 1], out.data[q + 2])).toBeLessThan(25);
  });

  it("lifts the finger's soft cast shadow to the paper beyond it; text in the shadow keeps its contrast", () => {
    const W = 1000;
    const H = 1000;
    const img = solid(W, H, [238, 235, 228]);
    for (let y = 100; y < 900; y += 36) fillRectRgb(img, 60, y, 860, 8, [35, 35, 38]);
    const off = drawFinger(img, { x: 172, y: 500 }, Math.PI, 48, [220, 166, 136], { dx: 10, dy: 14, depth: 0.25, soft: 20 });
    addNoise(img, 3, 5);
    const out = removeFingers(img);
    // Paper (not text) where the shadow is ≥ 15 % deep, beside (not under) the finger.
    let far = 0;
    let nf = 0;
    let before = 0;
    let after = 0;
    let ns = 0;
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const l0 = luma(pixel(img, x, y));
        if (x > 600 && y > 300 && y < 700 && l0 > 120) {
          far += l0;
          nf++;
        }
        if (off(x - 10, y - 14) > 8 || off(x, y) < 6 || l0 < 120) continue;
        before += l0;
        after += luma(pixel(out, x, y));
        ns++;
      }
    }
    far /= nf;
    before /= ns;
    after /= ns;
    log(`removeFingers cast shadow: paper ${far.toFixed(1)}, shadow zone (${ns} px) ${before.toFixed(1)} → ${after.toFixed(1)}`);
    expect(far - before).toBeGreaterThan(30);
    expect(Math.abs(far - after)).toBeLessThan(6);
    // The text line through the shadow (y 568..575) is still dark.
    let dark = 0;
    for (let x = 80; x < 240; x++) if (luma(pixel(out, x, 571)) < 90) dark++;
    expect(dark).toBeGreaterThan(150);
  });
});
