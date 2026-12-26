import { describe, expect, it } from "vitest";
import { findFormulas, oneFormula, snapTo } from "../src/formula/find.ts";
import { type Box, inkMarks, inkPieces } from "../src/formula/ink.ts";
import type { DocPage } from "../src/types.ts";

/** A page whose letters are all as wide as each other. */
const page = (...rows: [text: string, x: number, y: number][]): DocPage => {
  const lines = rows.map(([text, x, y]) => {
    const own = Array.from(text);
    const w = own.length * 20;
    const quad = [{ x, y }, { x: x + w, y }, { x: x + w, y: y + 30 }, { x, y: y + 30 }];
    return { text, quad, bounds: [x, y, x + w, y + 30], confidence: 1, vertical: false, spans: own.flatMap((_, i) => [i / own.length, (i + 1) / own.length]), scores: own.map(() => 1) };
  });
  return { page: 1, width: 1000, height: 1400, rotation: 0, vertical: false, blocks: [], lines, languages: [], confidence: 1 } as unknown as DocPage;
};
/** What stands in the frames, letter by letter. */
const framed = (...rows: Parameters<typeof page>): string[] =>
  findFormulas(page(...rows)).map((b) =>
    rows
      .map(([text, x, y]) => (y + 15 > b[1] * 1400 && y + 15 < b[3] * 1400 ? Array.from(text).filter((_, i) => x + i * 20 + 10 > b[0] * 1000 && x + i * 20 + 10 < b[2] * 1000).join("") : ""))
      .filter(Boolean)
      .join("|"),
  );

describe("formulas on a page", () => {
  it("are told from the words around them", () => {
    expect(framed(["1. 定义：F(x) =∫f(t) dt", 50, 100])).toEqual(["F(x) =∫f(t) dt"]);
    expect(framed(["B. (a²)³ = a⁵", 50, 100], ["2. so y = 3x + 1 holds", 50, 200])).toEqual(["(a²)³ = a⁵", "y = 3x + 1"]);
    expect(framed(["f*g → F·G (very important!)", 50, 100])).toEqual(["f*g → F·G"]);
    expect(framed(["若∠ACB=90°，则 AB =", 50, 100])).toEqual(["∠ACB=90°"]);
    expect(framed(["2026-11-20 10:30", 50, 100], ["80 g/m² A4", 50, 200], ["3, 5, 7", 50, 300], ["N/A  AB-12-34", 50, 400], ["第1-6讲", 50, 500])).toEqual([]);
  });
  it("are put together from numerator and denominator", () => {
    expect(framed(["x =", 50, 118], ["a + b", 130, 100], ["2c", 160, 138])).toEqual(["x =|a + b|2c"]);
    // Two equations below each other stay two.
    expect(framed(["y = 2x", 50, 100], ["z = 3x", 50, 138])).toEqual(["y = 2x", "z = 3x"]);
  });
  it("standing alone are complete, even where nothing was read", () => {
    /** Frames in px, for lines as above and pieces of ink. */
    const find = (rows: Parameters<typeof page>, ink: readonly [number, number, number, number][]) => findFormulas(page(...rows), ink.map(([x0, y0, x1, y1]) => [x0 / 1000, y0 / 1400, x1 / 1000, y1 / 1400])).map(([x0, y0, x1, y1]) => [x0 * 1000, y0 * 1400, x1 * 1000, y1 * 1400]);
    // The ∑ and its limits were not read: one frame from the sign to the end of the fraction.
    const sum = find([["k² =", 140, 205], ["n(n+1)", 240, 185], ["6", 290, 225]], [[90, 195, 128, 245], [102, 172, 114, 184], [92, 250, 126, 266], [236, 219, 364, 222]]);
    expect(sum).toHaveLength(1);
    const [x0, y0, x1, y1] = sum[0]!;
    expect([x0! < 90 && x0! > 70, y0! < 172 && y0! > 160, x1! > 364 && x1! < 385, y1! > 266 && y1! < 280]).toEqual([true, true, true, true]);
    // Numbers between tall brackets are a matrix; between the lines of a table with words they are not.
    const brackets: [number, number, number, number][] = [[180, 295, 188, 375], [290, 295, 298, 375]];
    expect(find([["1", 200, 300], ["0", 260, 300], ["0", 200, 340], ["1", 260, 340]], brackets)).toHaveLength(1);
    expect(find([["Amount due", 200, 300], ["Rate", 420, 300], ["Paid", 200, 340], ["30%", 420, 340], ["70%", 420, 380]], [[180, 295, 184, 415], [510, 295, 514, 415]])).toEqual([]);
    // Two sums below each other are two.
    expect(find([["7-2=5", 200, 500], ["3×3=9", 200, 536]], [[202, 504, 216, 526], [202, 540, 216, 562]])).toHaveLength(2);
  });
  it("take a frame drawn by hand to the ink", () => {
    const [x0, y0, x1, y1] = snapTo([0.1, 0.1, 0.5, 0.2], [[0.2, 0.12, 0.25, 0.16], [0.4, 0.13, 0.52, 0.16], [0.05, 0.1, 0.11, 0.2]], 1.4);
    expect([x0 > 0.19 && x0 < 0.2, y0 > 0.11 && y0 < 0.12, x1 > 0.52 && x1 < 0.54, y1 > 0.16 && y1 < 0.17]).toEqual([true, true, true, true]);
    expect(snapTo([0.1, 0.1, 0.2, 0.2], [], 1.4)).toEqual([0.1, 0.1, 0.2, 0.2]);
    // A stroke through the line takes the exponent along, not the line above.
    const struck = snapTo([0.15, 0.139, 0.55, 0.142], [[0.2, 0.12, 0.25, 0.16], [0.26, 0.112, 0.27, 0.13], [0.3, 0.125, 0.5, 0.155], [0.2, 0.06, 0.5, 0.09]], 1.4);
    expect(struck.map((v) => Math.round(v * 100))).toEqual([19, 11, 51, 16]);
    // The feet of the line above stay out of the picture; an index that fits in stays in it.
    const close = snapTo([0.15, 0.198, 0.55, 0.245], [[0.2, 0.2, 0.5, 0.24], [0.2, 0.17, 0.3, 0.199], [0.4, 0.2405, 0.41, 0.2425]], 1.4);
    expect(close[1] > 0.199 && close[1] <= 0.2 && close[3] > 0.2425).toBe(true);
  });
});

/** White paper with black boxes, px. */
const paper = (width: number, height: number, ink: readonly Box[]) => {
  const data = new Uint8ClampedArray(width * height * 4).fill(255);
  for (const [x0, y0, x1, y1] of ink) for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) data.fill(0, (y * width + x) * 4, (y * width + x) * 4 + 3);
  return { width, height, data };
};

describe("the ink of a picture", () => {
  it("comes in pieces, as parts of the picture", () => {
    expect(inkMarks(paper(400, 400, [[40, 120, 60, 160], [100, 120, 104, 124]]))).toEqual([[0.1, 0.3, 0.15, 0.4], [0.25, 0.3, 0.26, 0.31]]);
    expect(inkMarks(paper(400, 400, []))).toEqual([]);
  });
  it("tells a picture of one formula from a page", () => {
    /** Rows of letters, 20 px wide and 30 px tall. */
    const rows = (n: number, letters = 12): Box[] => Array.from({ length: n * letters }, (_, i) => [40 + (i % letters) * 30, 40 + Math.floor(i / letters) * 50, 60 + (i % letters) * 30, 70 + Math.floor(i / letters) * 50]);
    const one = (ink: Box[], w = 460, h = 1400) => oneFormula(inkPieces(paper(w, h, ink)), w, h) !== null;
    // A fraction: a row, its bar, a row; and three lines behind a brace.
    expect(one([...rows(1), [40, 78, 400, 81], ...rows(1).map(([a, b, c, d]): Box => [a, b + 50, c, d + 50])])).toBe(true);
    expect(one(rows(3))).toBe(true);
    expect(one(rows(12))).toBe(false);
    // Nothing, or a spot of dirt.
    expect(one([])).toBe(false);
    expect(one([[100, 100, 140, 140]])).toBe(false);
  });
  it("keeps signs as tall as the picture, and leaves the edge of a window out", () => {
    // An integral sign of 100 px in a strip of 150 px, letters beside it, and the line around the window.
    const ink: Box[] = [[40, 25, 60, 125], [80, 60, 100, 90], [110, 60, 130, 90], [140, 60, 160, 90], [0, 0, 400, 2]];
    const [x0, y0, x1, y1] = oneFormula(inkPieces(paper(400, 150, ink)), 400, 150)!;
    expect([x0 * 400, Math.round(y0 * 150), x1 * 400, Math.round(y1 * 150)]).toEqual([40, 25, 160, 125]);
    // On a page something that large is a frame.
    expect(inkMarks(paper(400, 150, ink))).toHaveLength(3);
  });
});
