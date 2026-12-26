/**
 * Capture hints (v2): blur measured from edge profiles at capture resolution (`blurSigma`), and
 * the finger test (a skin blob crossing the page border) without false alarms from skin-toned
 * print, marker ink or a wooden desk.
 */
import { describe, expect, it } from "vitest";
import { assessQuality, type Quad, type RgbaImage } from "../src/index.ts";
import { docScene, drawSegment, fillEllipse, fillPolygon, quadPoint, solid, texturedBackground } from "./helpers.ts";

/** Separable Gaussian blur (independent of the library). */
function gaussBlur(img: RgbaImage, sigma: number): RgbaImage {
  const { width: w, height: h } = img;
  const r = Math.ceil(3 * sigma);
  const k: number[] = [];
  let ks = 0;
  for (let i = -r; i <= r; i++) {
    const v = Math.exp((-i * i) / (2 * sigma * sigma));
    k.push(v);
    ks += v;
  }
  const tmp = new Float32Array(w * h * 4);
  const out = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      for (let c = 0; c < 3; c++) {
        let s = 0;
        for (let i = -r; i <= r; i++) s += k[i + r] * img.data[(y * w + Math.min(w - 1, Math.max(0, x + i))) * 4 + c];
        tmp[(y * w + x) * 4 + c] = s / ks;
      }
    }
  }
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      for (let c = 0; c < 3; c++) {
        let s = 0;
        for (let i = -r; i <= r; i++) s += k[i + r] * tmp[(Math.min(h - 1, Math.max(0, y + i)) * w + x) * 4 + c];
        out[(y * w + x) * 4 + c] = s / ks;
      }
      out[(y * w + x) * 4 + 3] = 255;
    }
  }
  return { width: w, height: h, data: out };
}

/** Horizontal motion blur over `len` px. */
function motionBlur(img: RgbaImage, len: number): RgbaImage {
  const { width: w, height: h } = img;
  const out = new Uint8ClampedArray(w * h * 4);
  const steps = Math.ceil(len) + 1;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      for (let c = 0; c < 3; c++) {
        let s = 0;
        for (let k = 0; k < steps; k++) {
          const xx = Math.round(x + (k / (steps - 1) - 0.5) * len);
          s += img.data[(y * w + Math.min(w - 1, Math.max(0, xx))) * 4 + c];
        }
        out[(y * w + x) * 4 + c] = s / steps;
      }
      out[(y * w + x) * 4 + 3] = 255;
    }
  }
  return { width: w, height: h, data: out };
}

/** A page of square "characters" (strokes in both directions), like CJK print. */
function glyphPage(w: number, h: number, q: Quad): RgbaImage {
  const img = texturedBackground(w, h, 3);
  fillPolygon(img, q, [236, 234, 228]);
  for (let row = 0; row < 16; row++) {
    for (let col = 0; col < 22; col++) {
      const u = 0.08 + col * 0.038;
      const v = 0.08 + row * 0.052;
      const a = quadPoint(q, u, v);
      const b = quadPoint(q, u + 0.026, v);
      const c = quadPoint(q, u + 0.026, v + 0.03);
      const d = quadPoint(q, u, v + 0.03);
      const m1 = quadPoint(q, u, v + 0.015);
      const m2 = quadPoint(q, u + 0.026, v + 0.015);
      const ink: [number, number, number] = [40, 40, 45];
      drawSegment(img, a, b, 3, ink);
      drawSegment(img, b, c, 3, ink);
      drawSegment(img, c, d, 3, ink);
      drawSegment(img, d, a, 3, ink);
      if ((row + col) % 2) drawSegment(img, m1, m2, 3, ink);
    }
  }
  return img;
}

const W = 1600;
const H = 1200;
const quad: Quad = [
  { x: 300, y: 160 },
  { x: 1300, y: 200 },
  { x: 1280, y: 1080 },
  { x: 320, y: 1040 },
];

describe("assessQuality v2: blur from edge profiles", () => {
  const sharp = gaussBlur(docScene(W, H, quad, 5, true), 0.35); // a crisp phone capture

  it("a crisp capture measures near the pixel-grid floor and is not blurry", () => {
    const q = assessQuality(sharp, quad);
    expect(q.blurSigma).toBeDefined();
    expect(q.blurSigma!).toBeLessThan(0.47);
    expect(q.hints).not.toContain("blurry");
  });

  it("defocus of 1 px at capture resolution is blurry, and blurSigma grows with the blur", () => {
    const soft = gaussBlur(sharp, 0.6);
    const blurry = gaussBlur(sharp, 1.0);
    const qs = assessQuality(soft, quad);
    const qb = assessQuality(blurry, quad);
    expect(qb.hints).toContain("blurry");
    expect(qb.blurSigma!).toBeGreaterThan(qs.blurSigma!);
    expect(qs.blurSigma!).toBeGreaterThan(assessQuality(sharp, quad).blurSigma!);
  });

  it("the softness of a real phone's photo is not blurry, nor is a little more of it in one direction", () => {
    // 180 full-size phone photos of printed pages: half of them measure above 0.5, a quarter above 0.56, and those are crisp to the eye.
    const real = assessQuality(gaussBlur(sharp, 0.6), quad);
    expect(real.blurSigma!).toBeGreaterThan(0.58);
    expect(real.hints).not.toContain("blurry");
    // A curled page: its print is a little wider from left to right than from top to bottom.
    const page = gaussBlur(glyphPage(W, H, quad), 0.35);
    const smeared = motionBlur(page, 1);
    const curled = { ...page, data: page.data.map((v, i) => 0.6 * v + 0.4 * smeared.data[i]) };
    const q = assessQuality(curled, quad);
    expect(q.hints).not.toContain("blurry");
    // Soft print, where reading begins to fail.
    expect(assessQuality(gaussBlur(sharp, 0.75), quad).hints).toContain("blurry");
  });

  it("motion blur in one direction is blurry", () => {
    const page = gaussBlur(glyphPage(W, H, quad), 0.35);
    expect(assessQuality(page, quad).hints).not.toContain("blurry");
    const q = assessQuality(motionBlur(page, 5), quad);
    expect(q.hints).toContain("blurry");
  });

  it("does not depend on how much text the page holds", () => {
    const sparse = gaussBlur(docScene(W, H, quad, 5, false), 0.35);
    // a few words only
    for (let row = 0; row < 3; row++) drawSegment(sparse, { x: 420, y: 300 + row * 60 }, { x: 900, y: 315 + row * 60 }, 5, [40, 40, 45]);
    const a = assessQuality(gaussBlur(sparse, 0.8), quad).blurSigma!;
    const b = assessQuality(gaussBlur(sharp, 0.8), quad).blurSigma!;
    expect(Math.abs(a - b)).toBeLessThan(0.08);
  });

  it("a soft picture in a sharp photo is not blurry: its edges tell", () => {
    // A print of something without sharp lines: dark round shapes that fade into a light ground.
    const print = texturedBackground(W, H, 3);
    fillPolygon(print, quad, [232, 230, 226]);
    const soft = gaussBlur(print, 0.35);
    const lying = (img: RgbaImage): RgbaImage => {
      const out = { ...img, data: new Uint8ClampedArray(img.data) };
      for (const [cx, cy, r] of [[560, 480, 170], [900, 700, 200], [1080, 380, 120], [500, 860, 130]] as const) {
        for (let y = cy - 2 * r; y < cy + 2 * r; y++) {
          for (let x = Math.max(380, cx - 2 * r); x < Math.min(1220, cx + 2 * r); x++) {
            if (y < 260 || y > 980) continue;
            const k = 1 - 0.85 / (1 + Math.exp((Math.hypot(x - cx, y - cy) - r) / 2));
            for (let c = 0; c < 3; c++) out.data[(y * W + x) * 4 + c] *= k;
          }
        }
      }
      return out;
    };
    const photo = lying(soft);
    const q = assessQuality(photo, quad);
    expect(q.blurSigma!).toBeGreaterThan(0.7);
    expect(q.outlineSigma!).toBeLessThan(0.55);
    expect(q.hints).not.toContain("blurry");
    // Out of focus, and shaken from left to right: the upper edge stays sharp then.
    expect(assessQuality(gaussBlur(photo, 1), quad).hints).toContain("blurry");
    const shaken = assessQuality(motionBlur(photo, 7), quad);
    expect(shaken.hints).toContain("blurry");
    expect(shaken.outlineSigma!).toBeGreaterThan(0.8);
  });
});

describe("assessQuality v2: finger", () => {
  const Wq = 800;
  const Hq = 600;
  const page: Quad = [
    { x: 150, y: 80 },
    { x: 650, y: 100 },
    { x: 640, y: 540 },
    { x: 160, y: 520 },
  ];
  const finger = (img: RgbaImage) => {
    fillPolygon(
      img,
      [
        { x: 600, y: 300 },
        { x: 760, y: 290 },
        { x: 765, y: 340 },
        { x: 600, y: 345 },
      ],
      [214, 160, 130],
    );
    fillEllipse(img, 600, 322, 22, 24, [205, 150, 120]);
  };

  it("finds a finger holding the page on a wooden desk", () => {
    const desk = solid(Wq, Hq, [170, 115, 70]);
    fillPolygon(desk, page, [236, 234, 228]);
    finger(desk);
    expect(assessQuality(desk, page).hints).toContain("finger");
  });

  it("ignores skin-toned print inside the page (an ID photo near the edge)", () => {
    const img = docScene(Wq, Hq, page, 5, true);
    fillEllipse(img, 210, 300, 30, 40, [214, 165, 135]);
    expect(assessQuality(img, page).hints).not.toContain("finger");
  });

  it("ignores a skin-toned band along the page edge", () => {
    const img = docScene(Wq, Hq, page, 5, true);
    fillPolygon(
      img,
      [
        { x: 152, y: 82 },
        { x: 648, y: 102 },
        { x: 647, y: 130 },
        { x: 153, y: 110 },
      ],
      [214, 160, 130],
    );
    expect(assessQuality(img, page).hints).not.toContain("finger");
  });

  it("ignores red marker writing that runs into the edge", () => {
    const img = docScene(Wq, Hq, page, 5, false);
    for (let k = 0; k < 9; k++) {
      const x = 300 + k * 26;
      drawSegment(img, { x, y: 470 }, { x: x + 12, y: 522 }, 3, [200, 50, 50]);
      drawSegment(img, { x: x + 12, y: 522 }, { x: x + 22, y: 472 }, 3, [200, 50, 50]);
    }
    expect(assessQuality(img, page).hints).not.toContain("finger");
  });
});
