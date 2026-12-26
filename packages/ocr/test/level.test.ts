/** Photos that were not cut out: taken from the side, and with the table around the paper. */
import { applyHomography, computeHomography, type Quad } from "@freedomscan/imaging";
import { describe, expect, it } from "vitest";
import { boundsOf, quadOf } from "../src/geometry.ts";
import { columnsAcross, type DocPage, type RgbaImage, type TableBlock, tableGrid, type TextLine, type TextQuad } from "../src/index.ts";
import { layoutPage } from "../src/layout/index.ts";
import { holdOf } from "../src/layout/level.ts";
import { arabicPage, line } from "./helpers.ts";

const [WIDTH, HEIGHT] = [1240, 1754];
const lay = (lines: TextLine[], pixels?: RgbaImage): DocPage => layoutPage({ page: 1, width: pixels?.width ?? WIDTH, height: pixels?.height ?? HEIGHT, lines, ...(pixels ? { pixels } : {}) });
const tableOf = (p: DocPage): TableBlock => p.blocks.find((b): b is TableBlock => b.type === "table")!;

/** What a camera sees of the page that looks at its middle from one and a half page heights away, turned by these angles. */
function seenFrom(pitch: number, yaw: number): (p: { x: number; y: number }) => { x: number; y: number } {
  const [a, b] = [(pitch * Math.PI) / 180, (yaw * Math.PI) / 180];
  const far = 1.5 * HEIGHT;
  const page = quadOf([0, 0, WIDTH, HEIGHT]);
  const seen = page.map(({ x, y }) => {
    const [u, v] = [x - WIDTH / 2, y - HEIGHT / 2];
    const near = far / (far + v * Math.sin(a) + u * Math.sin(b) * Math.cos(a));
    return { x: WIDTH / 2 + near * u * Math.cos(b), y: HEIGHT / 2 + near * (v * Math.cos(a) - u * Math.sin(b) * Math.sin(a)) };
  });
  const to = computeHomography(page as Quad, seen)!;
  return (p) => applyHomography(to, p);
}
const moved = (lines: readonly TextLine[], to: (p: { x: number; y: number }) => { x: number; y: number }): TextLine[] =>
  lines.map((l) => {
    const quad = l.quad.map(to) as TextQuad;
    return { ...l, quad, bounds: boundsOf(quad) };
  });

const goods = [["Item", "Qty", "Amount"], ...["Oak chair", "Folding table", "Cushion, blue", "Lamp", "Shelf", "Coat hook", "Rug, small", "Mirror", "Clock", "Basket", "Candle", "Vase"].map((name, i) => [name, String(i + 1), `${(i + 3) * 12}.${i}0`])];
const right = (text: string, x: number, y: number): TextLine => {
  const l = line(text, 0, y, 26);
  return line(text, x - l.bounds[2], y, 26);
};
const receipt = (): TextLine[] => [
  line("Harbour Stores", 440, 200, 44),
  line("12 Example Street", 480, 280, 26),
  line("Receipt 0417 of 5 December 2026", 160, 380, 26),
  ...goods.flatMap(([name, n, sum], i) => [line(name!, 160, 480 + i * 60, 26), right(n!, 760, 480 + i * 60), right(sum!, 1080, 480 + i * 60)]),
  line("Thank you for your visit", 430, 1400, 26),
];

describe("a photo taken from the side", () => {
  it.each([[14, 20], [-16, 18], [18, -15], [-12, -21]])("is laid out as if it was taken from above (%i°, %i°)", (pitch, yaw) => {
    const lines = moved(receipt(), seenFrom(pitch, yaw));
    const p = lay(lines);
    const t = tableOf(p);
    expect(tableGrid(t)).toEqual(goods);
    // Everything is where it is on the photo.
    expect([p.width, p.height]).toEqual([WIDTH, HEIGHT]);
    expect(p.lines.map((l) => l.quad)).toEqual(lines.map((l) => l.quad));
    for (const c of t.cells) for (const n of c.lines) {
      const [x0, y0, x1, y1] = lines[n]!.bounds;
      const [x, y] = [(x0 + x1) / 2, (y0 + y1) / 2];
      expect(x > c.box[0] && x < c.box[2] && y > c.box[1] && y < c.box[3]).toBe(true);
    }
    expect(t.columnEdges).toEqual([...t.columnEdges].sort((a, b) => a - b));
    expect(t.rowEdges).toEqual([...t.rowEdges].sort((a, b) => a - b));
  });

  it("counts columns from the right on a page that is read from there", () => {
    const { rows, lines } = arabicPage();
    const p = lay(moved(lines, seenFrom(10, 22)));
    const t = tableOf(p);
    expect(p.rtl).toBe(true);
    expect(tableGrid(t)).toEqual(rows);
    const edges = columnsAcross(p, t);
    for (const c of t.cells) {
      const middle = (c.box[0] + c.box[2]) / 2;
      expect(middle < edges[c.column]! && middle > edges[c.column + 1]!).toBe(true);
    }
  });

  it("is not seen in a page that was scanned, a little askew or with boxes that are not exact", () => {
    expect(holdOf(receipt())).toBeNull();
    const [cos, sin] = [Math.cos(0.035), Math.sin(0.035)];
    expect(holdOf(moved(receipt(), ({ x, y }) => ({ x: cos * x - sin * y, y: sin * x + cos * y })))).toBeNull();
    let seed = 7;
    const off = () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5) * 4;
    for (let i = 0; i < 20; i++) expect(holdOf(receipt().map((l) => moved([l], ({ x, y }) => ({ x: x + off(), y: y + off() }))[0]!))).toBeNull();
  });
});

it("takes the dark table under a paper for no picture", () => {
  const [width, height] = [1600, 2240];
  const photo: RgbaImage = { width, height, data: new Uint8ClampedArray(width * height * 4).fill(255) };
  const fill = (x0: number, y0: number, x1: number, y1: number, color: number[]) => {
    for (let y = Math.round(y0); y < y1; y++) for (let x = Math.round(x0); x < x1; x++) photo.data.set(color, (y * width + x) * 4);
  };
  fill(0, 0, width, height, [44, 46, 52]);
  fill(180, 243, 180 + WIDTH, 243 + HEIGHT, [236, 234, 230]);
  const lines = moved(receipt(), ({ x, y }) => ({ x: x + 180, y: y + 243 }));
  for (const { bounds: [x0, y0, x1, y1] } of lines) for (let x = x0; x < x1; x += 13) fill(x, y0 + 3, Math.min(x1, x + 5), y1 - 3, [30, 30, 30]);
  const p = lay(lines, photo);
  expect(new Set(p.blocks.map((b) => b.type))).toEqual(new Set(["text", "table"]));
  expect(tableGrid(tableOf(p))).toEqual(goods);
});
