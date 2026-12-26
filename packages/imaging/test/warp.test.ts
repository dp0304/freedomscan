import { describe, expect, it } from "vitest";
import { computeHomography, applyHomography, estimateQuadSize, type Quad, warpPerspective } from "../src/index.ts";
import { apply3, type Mat3, renderProjected } from "./helpers.ts";

// Board: 8 × 6 cells of 40 px → 320 × 240 plane units.
const CELL = 40;
const BW = 8 * CELL;
const BH = 6 * CELL;
const checker = (u: number, v: number): [number, number, number] | null => {
  if (u < 0 || v < 0 || u >= BW || v >= BH) return null;
  return (Math.floor(u / CELL) + Math.floor(v / CELL)) % 2 ? [20, 20, 20] : [235, 235, 235];
};

describe("warpPerspective", () => {
  // A projective map (plane → image) with real perspective.
  const H: Mat3 = [1.1, 0.25, 120, -0.08, 1.05, 90, 0.0004, 0.0009, 1];
  const quad = [apply3(H, 0, 0), apply3(H, BW, 0), apply3(H, BW, BH), apply3(H, 0, BH)] as Quad;
  const img = renderProjected(720, 640, H, checker);

  it("undoes perspective: every checkerboard cell comes back with the right color", () => {
    const out = warpPerspective(img, quad, { width: BW, height: BH });
    expect([out.width, out.height]).toEqual([BW, BH]);
    let wrong = 0;
    let err = 0;
    let samples = 0;
    for (let cy = 0; cy < 6; cy++) {
      for (let cx = 0; cx < 8; cx++) {
        const expected = (cx + cy) % 2 ? 20 : 235;
        // sample the inner 60% of each cell
        for (let y = cy * CELL + 8; y < (cy + 1) * CELL - 8; y += 3) {
          for (let x = cx * CELL + 8; x < (cx + 1) * CELL - 8; x += 3) {
            const v = out.data[(y * BW + x) * 4];
            err += Math.abs(v - expected);
            samples++;
            if (Math.abs(v - expected) > 60) wrong++;
          }
        }
      }
    }
    expect(wrong).toBe(0);
    expect(err / samples).toBeLessThan(6);
  });

  it("computeHomography maps the four correspondences exactly", () => {
    const src = [
      { x: 0, y: 0 },
      { x: 10, y: 0 },
      { x: 10, y: 7 },
      { x: 0, y: 7 },
    ];
    const Hm = computeHomography(src, quad)!;
    for (let i = 0; i < 4; i++) {
      const p = applyHomography(Hm, src[i]);
      expect(p.x).toBeCloseTo(quad[i].x, 6);
      expect(p.y).toBeCloseTo(quad[i].y, 6);
    }
    expect(computeHomography(src, [quad[0], quad[0], quad[0], quad[0]])).toBeNull();
  });

  it("infers the real page aspect from perspective (pinhole camera, A4 tilted 35°)", () => {
    // Camera: f = 0.8 · 1000, principal point at the image center (500, 375).
    const f = 800;
    const [u0, v0] = [500, 375];
    const a4 = { w: 210, h: 297 };
    const tilt = (35 * Math.PI) / 180;
    const yaw = (12 * Math.PI) / 180;
    const project = (X: number, Y: number) => {
      // page in its plane, centered; rotate about x (tilt) then y (yaw); push 600 mm away
      const x = X - a4.w / 2;
      const y = Y - a4.h / 2;
      const y1 = y * Math.cos(tilt);
      const z1 = y * Math.sin(tilt);
      const x2 = x * Math.cos(yaw) + z1 * Math.sin(yaw);
      const z2 = -x * Math.sin(yaw) + z1 * Math.cos(yaw) + 600;
      return { x: u0 + (f * x2) / z2, y: v0 + (f * y1) / z2 };
    };
    const q = [project(0, 0), project(a4.w, 0), project(a4.w, a4.h), project(0, a4.h)] as Quad;
    const est = estimateQuadSize(q, 1000, 750);
    expect(est.method).toBe("perspective");
    expect(est.focal!).toBeGreaterThan(700);
    expect(est.focal!).toBeLessThan(900);
    expect(Math.abs(est.aspect / (a4.w / a4.h) - 1)).toBeLessThan(0.02);
    // naive edge lengths are clearly off for this view
    const naive = Math.max(Math.hypot(q[1].x - q[0].x, q[1].y - q[0].y), Math.hypot(q[2].x - q[3].x, q[2].y - q[3].y)) /
      Math.max(Math.hypot(q[3].x - q[0].x, q[3].y - q[0].y), Math.hypot(q[2].x - q[1].x, q[2].y - q[1].y));
    expect(Math.abs(naive / (a4.w / a4.h) - 1)).toBeGreaterThan(0.08);
    const out = warpPerspective({ width: 1000, height: 750, data: new Uint8ClampedArray(1000 * 750 * 4) }, q);
    expect(Math.abs(out.width / out.height / (a4.w / a4.h) - 1)).toBeLessThan(0.03);
  });

  it("falls back to edge lengths for an affine (parallelogram) quad", () => {
    const q: Quad = [
      { x: 100, y: 100 },
      { x: 400, y: 100 },
      { x: 400, y: 500 },
      { x: 100, y: 500 },
    ];
    const est = estimateQuadSize(q, 800, 600);
    expect(est.width).toBe(300);
    expect(est.height).toBe(400);
  });

  it("leaves out the outermost sliver when asked, at the same size", () => {
    // White paper on a black desk, its corners found two pixels too far out.
    const desk = { width: 1200, height: 1600, data: new Uint8ClampedArray(1200 * 1600 * 4) };
    for (let y = 0; y < 1600; y++) for (let x = 0; x < 1200; x++) desk.data.fill(x >= 100 && x < 1100 && y >= 100 && y < 1500 ? 255 : 0, (y * 1200 + x) * 4, (y * 1200 + x) * 4 + 3);
    const found: Quad = [
      { x: 99, y: 98 },
      { x: 1101, y: 98 },
      { x: 1101, y: 1502 },
      { x: 99, y: 1502 },
    ];
    const darkest = (out: { width: number; height: number; data: Uint8ClampedArray }) => {
      let min = 255;
      for (let i = 0; i < out.width * out.height; i++) min = Math.min(min, out.data[i * 4]!);
      return min;
    };
    const plain = warpPerspective(desk, found);
    const trim = warpPerspective(desk, found, { trim: true });
    expect(darkest(plain)).toBeLessThan(20);
    expect(darkest(trim)).toBe(255);
    expect([trim.width, trim.height]).toEqual([plain.width, plain.height]);
  });

  it("only width given → height from the inferred aspect", () => {
    const out = warpPerspective(img, quad, { width: 160 });
    expect(out.width).toBe(160);
    expect(Math.abs(out.height - 120)).toBeLessThanOrEqual(12);
  });
});
