import { describe, expect, it } from "vitest";
import { assessQuality, type Point, type Quad } from "../src/index.ts";
import { blurImage, docScene, fillEllipse, fillPolygon, solid } from "./helpers.ts";

const W = 800;
const H = 600;
const quad: Quad = [
  { x: 150, y: 80 },
  { x: 650, y: 100 },
  { x: 640, y: 540 },
  { x: 160, y: 520 },
];
const sharp = docScene(W, H, quad, 5, true);

describe("assessQuality", () => {
  it("a good frame has no hints", () => {
    const q = assessQuality(sharp, quad);
    expect(q.hints).toEqual([]);
    expect(q.suggestFlashOff).toBe(false);
    expect(q.brightness).toBeGreaterThan(200); // page interior
    expect(q.blurRatio!).toBeLessThan(0.35);
  });

  it("too dark", () => {
    const dark = { ...sharp, data: sharp.data.map((v, i) => (i % 4 === 3 ? v : v * 0.22)) };
    const q = assessQuality(dark, quad);
    expect(q.hints).toContain("too_dark");
    expect(q.brightness).toBeLessThan(60);
  });

  it("blurry: low variance of Laplacian and high re-blur ratio", () => {
    const blurry = blurImage(sharp, 3, 2);
    const qb = assessQuality(blurry, quad);
    const qs = assessQuality(sharp, quad);
    expect(qb.hints).toContain("blurry");
    expect(qb.sharpness).toBeLessThan(qs.sharpness / 20);
    expect(qs.hints).not.toContain("blurry");
  });

  it("glare → hint + suggest turning the flash off", () => {
    const img = docScene(W, H, quad, 5, true);
    fillEllipse(img, 420, 280, 50, 35, [255, 255, 255]);
    const q = assessQuality(img, quad);
    expect(q.hints).toContain("glare");
    expect(q.suggestFlashOff).toBe(true);
    expect(q.glareRatio).toBeGreaterThan(0.005);
  });

  it("finger on the page edge (skin tone) but not a wooden desk around the page", () => {
    const img = docScene(W, H, quad, 5, true);
    fillPolygon(
      img,
      [
        { x: 600, y: 300 },
        { x: 710, y: 290 },
        { x: 715, y: 340 },
        { x: 600, y: 345 },
      ],
      [214, 160, 130],
    );
    fillEllipse(img, 600, 322, 22, 24, [205, 150, 120]);
    expect(assessQuality(img, quad).hints).toContain("finger");

    const desk = solid(W, H, [170, 115, 70]); // wood is "skin colored" in YCbCr
    fillPolygon(desk, quad, [236, 234, 228]);
    expect(assessQuality(desk, quad).hints).not.toContain("finger");
  });

  it("out of frame per side, and no_document when detection found nothing", () => {
    const left: Point[] = [{ x: -20, y: 80 }, quad[1], quad[2], quad[3]];
    expect(assessQuality(sharp, left as Quad).hints).toEqual(["out_of_frame_left"]);
    const bottomRight: Point[] = [quad[0], quad[1], { x: 800, y: 600 }, quad[3]];
    expect(assessQuality(sharp, bottomRight as Quad).hints).toEqual(["out_of_frame_right", "out_of_frame_bottom"]);
    expect(assessQuality(sharp, null).hints).toContain("no_document");
    expect(assessQuality(sharp).hints).not.toContain("no_document");
  });
});
