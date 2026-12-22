import { describe, expect, it } from "vitest";
import { createAutoCapture, detectDocument, isStable, type Point, type Quad } from "../src/index.ts";
import { docScene, log, maxCornerError, now, rotatePts, texturedBackground } from "./helpers.ts";

const rect = (x0: number, y0: number, x1: number, y1: number): Point[] => [
  { x: x0, y: y0 },
  { x: x1, y: y0 },
  { x: x1, y: y1 },
  { x: x0, y: y1 },
];

describe("detectDocument", () => {
  const W = 800;
  const H = 600;
  const cases: Array<[string, Point[]]> = [
    ["rotated 15°", rotatePts(rect(230, 120, 570, 480), 400, 300, 15)],
    ["rotated −30°", rotatePts(rect(250, 140, 550, 460), 400, 300, -30)],
    [
      "perspective trapezoid",
      [
        { x: 260, y: 90 },
        { x: 560, y: 110 },
        { x: 640, y: 520 },
        { x: 150, y: 500 },
      ],
    ],
    [
      "nearly filling the frame",
      [
        { x: 40, y: 30 },
        { x: 760, y: 50 },
        { x: 740, y: 570 },
        { x: 60, y: 560 },
      ],
    ],
  ];

  for (const [name, quad] of cases) {
    it(`finds a white page on a dark textured background (${name})`, () => {
      const img = docScene(W, H, quad, 5, true);
      const det = detectDocument(img);
      expect(det).not.toBeNull();
      // corners returned TL, TR, BR, BL in input pixel space
      expect(maxCornerError(det!.quad, quad)).toBeLessThan(3);
      expect(det!.confidence).toBeGreaterThan(0.8);
    });
  }

  it("maps coordinates back from the working resolution (large input)", () => {
    const quad: Point[] = [
      { x: 520, y: 300 },
      { x: 1500, y: 260 },
      { x: 1580, y: 1250 },
      { x: 430, y: 1300 },
    ];
    const img = docScene(2000, 1500, quad, 11, true);
    const det = detectDocument(img, { maxSide: 500 });
    expect(det).not.toBeNull();
    expect(maxCornerError(det!.quad, quad)).toBeLessThan(6); // ±1.5 px at working res
  });

  it("returns null (or low confidence) when there is no document", () => {
    const det = detectDocument(texturedBackground(W, H, 9));
    expect(det === null || det.confidence < 0.5).toBe(true);
  });

  it("reports a page cut off by the frame with lower confidence and clamped corners", () => {
    const quad: Point[] = [
      { x: 200, y: -80 },
      { x: 620, y: -60 },
      { x: 600, y: 420 },
      { x: 220, y: 400 },
    ];
    const det = detectDocument(docScene(W, H, quad, 6, true));
    expect(det).not.toBeNull();
    expect(det!.confidence).toBeLessThan(0.8);
    for (const p of det!.quad) {
      expect(p.y).toBeGreaterThanOrEqual(0);
      expect(p.x).toBeLessThanOrEqual(W);
    }
    expect(Math.min(det!.quad[0].y, det!.quad[1].y)).toBeLessThan(3);
  });

  it("perf: 1920×1080 frame (logged, not asserted)", () => {
    const quad: Point[] = [
      { x: 500, y: 150 },
      { x: 1400, y: 180 },
      { x: 1450, y: 950 },
      { x: 450, y: 930 },
    ];
    const img = docScene(1920, 1080, quad, 4, true);
    detectDocument(img); // warm-up (JIT)
    const runs = 5;
    const t0 = now();
    let det = null;
    for (let i = 0; i < runs; i++) det = detectDocument(img);
    const ms = (now() - t0) / runs;
    log(`[perf] detectDocument 1920×1080 → ${ms.toFixed(1)} ms/frame (maxSide 640), conf ${det?.confidence}`);
    expect(det).not.toBeNull();
  });
});

describe("isStable / auto-capture", () => {
  const q: Quad = [
    { x: 100, y: 100 },
    { x: 500, y: 100 },
    { x: 500, y: 700 },
    { x: 100, y: 700 },
  ];
  const shift = (d: number): Quad => q.map((p) => ({ x: p.x + d, y: p.y - d })) as Quad;

  it("is stable within 2% of the quad size and not otherwise", () => {
    expect(isStable(q, shift(5))).toBe(true); // 7 px < 12 px
    expect(isStable(q, shift(20))).toBe(false);
    expect(isStable(q, shift(20), 40)).toBe(true);
    expect(isStable(null, q)).toBe(false);
    expect(isStable(q, null)).toBe(false);
  });

  it("captures once after 0.5 s of stability", () => {
    const ac = createAutoCapture();
    const det = (quad: Quad, confidence = 0.9) => ({ quad, confidence });
    expect(ac.update(det(q), 0)).toMatchObject({ locked: true, capture: false });
    expect(ac.update(det(shift(2)), 200).capture).toBe(false);
    expect(ac.update(det(shift(3)), 400).progress).toBeCloseTo(0.8, 5);
    expect(ac.update(det(shift(2)), 520).capture).toBe(true);
    expect(ac.update(det(shift(2)), 700).capture).toBe(false); // only once
    // movement restarts the timer; low confidence unlocks
    expect(ac.update(det(shift(60)), 800)).toMatchObject({ capture: false, progress: 0 });
    expect(ac.update(det(shift(60), 0.3), 900)).toMatchObject({ locked: false });
    expect(ac.update(null, 1000).locked).toBe(false);
  });
});
