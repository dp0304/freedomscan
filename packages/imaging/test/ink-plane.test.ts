import { describe, expect, it } from "vitest";
import { type InkPlane, withReadableLetters } from "../src/index.ts";

/** A page of signs `high` pixels high, and a rule under them. */
function page(high: number, count = 200): InkPlane {
  const width = 800;
  const height = 600;
  const data = new Uint8Array(width * height);
  const step = high + 6;
  const row = Math.floor(width / step) - 1;
  for (let k = 0; k < count; k++) {
    const x0 = 4 + (k % row) * step;
    const y0 = 4 + Math.floor(k / row) * step;
    if (y0 + high >= height) break;
    for (let y = 0; y < high; y++) for (let x = 0; x < 4; x++) data[(y0 + y) * width + x0 + x] = 200;
  }
  data.fill(200, (height - 2) * width, (height - 1) * width);
  return { width, height, data };
}

describe("withReadableLetters", () => {
  it("leaves pages alone whose letters are large enough, and those without letters", () => {
    for (const ink of [page(20), page(17), page(10, 20), page(10, 0)]) expect(withReadableLetters(ink)).toBe(ink);
  });

  it("enlarges close print, in the same proportions and as dark as it was", () => {
    const ink = page(12);
    const out = withReadableLetters(ink);
    expect([out.width, out.height, out.data.length]).toEqual([1120, 840, 1120 * 840]);
    const sum = (p: InkPlane): number => p.data.reduce((a, b) => a + b, 0) / p.data.length;
    expect(Math.abs(sum(out) - sum(ink))).toBeLessThan(0.02 * sum(ink));
    expect(Math.max(...out.data.subarray(0, 50_000))).toBe(200);
  });
});
