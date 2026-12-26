import { describe, expect, it } from "vitest";
import {
  adjustImage,
  analyzeMoire,
  applyFilter,
  autoFix,
  detectShowThrough,
  FILTER_MODES,
  reduceMoire,
  removeShowThrough,
  sharpen,
} from "../src/index.ts";
import { log, now, worked } from "./helpers.ts";
import { scanPage } from "./scan-pages.ts";

// A4 at 300 dpi (8.7 MP). Prints a timing table; the bounds only catch pathological slowdowns, and count the
// time worked, not the time waited for on a loaded machine (V8 numbers are ≈ 10–20× below them).
describe("filters v2 / fixes: speed at 2480 × 3508", () => {
  it("prints ms per mode and fix", { timeout: 300_000 }, () => {
    const page = scanPage({ w: 2480, h: 3508, shade: true, stamp: true, signature: true, photo: true, block: true }).img;
    applyFilter(page, "lighten"); // warm-up (JIT)
    const rows: [string, number][] = [];
    const time = (name: string, f: () => unknown) => {
      const [t, w] = [now(), worked()];
      f();
      rows.push([name, now() - t]);
      return worked() - w;
    };
    for (const m of FILTER_MODES) {
      const ms = time(`applyFilter ${m}`, () => applyFilter(page, m));
      expect(ms, m).toBeLessThan(8000);
    }
    const fixes: [string, () => unknown][] = [
      ["sharpen", () => sharpen(page)],
      ["adjustImage (all four)", () => adjustImage(page, { brightness: 0.2, contrast: 0.3, saturation: 0.2, sharpness: 0.5 })],
      ["detectShowThrough", () => detectShowThrough(page)],
      ["removeShowThrough", () => removeShowThrough(page)],
      ["analyzeMoire", () => analyzeMoire(page)],
      ["reduceMoire (score < 0.5)", () => reduceMoire(page)],
      ["autoFix", () => autoFix(page)],
    ];
    for (const [name, f] of fixes) expect(time(name, f), name).toBeLessThan(15000);
    log(`\n  2480×3508 (8.7 MP)\n${rows.map(([n, ms]) => `  ${n.padEnd(28)} ${ms.toFixed(0).padStart(6)} ms`).join("\n")}`);
  });
});
