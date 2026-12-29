/** The Rust version of what is slow here (crates/imaging): the same as the TypeScript, to the pixel. More of it in native-repairs.test.ts. */
import { afterEach, describe, expect, it, vi } from "vitest";
import { analyzeFilter, applyFilter, binarize, FILTER_MODES, type FilterMode, type Quad, removeShadows, type RgbaImage, warpPerspective } from "../src/index.ts";
import { native, useNative } from "../src/internal/native.ts";
import { estimatePaper } from "../src/internal/paper.ts";
import { installNative } from "../src/native/index.ts";
import { solid } from "./helpers.ts";
import { both, code, copy, H, inkOn, PAGES, same, W } from "./native-pages.ts";
import { scanPage } from "./scan-pages.ts";

const { console } = globalThis as unknown as { console: { warn(...what: unknown[]): void } };
afterEach(() => {
  useNative(null);
  vi.restoreAllMocks();
});

/** (the other two find something first, and then give one of these) */
const LOOKS: FilterMode[] = [...FILTER_MODES.filter((m) => m !== "no_handwriting" && m !== "no_watermark"), "auto"];

describe("the Rust version", () => {
  describe.each(Object.entries(PAGES))("of %s", (_, page) => {
    it("gives every look, to the pixel", { timeout: 60_000 }, () => {
      const [ts, rust] = both(page(), (img) => LOOKS.map((mode): [FilterMode, RgbaImage] => [mode, applyFilter(img, mode)]));
      ts.forEach(([mode, out], i) => same(out, rust[i][1], mode));
    });

    it("gives everything else that is hidden behind it", { timeout: 60_000 }, () => {
      const [ts, rust] = both(page(), (img) => ({
        paper: estimatePaper(img),
        shadows: removeShadows(img),
        analysis: analyzeFilter(img),
        "analysis of a photograph": analyzeFilter(img, { photo: true }),
        "analysis of a repaired screen": analyzeFilter(img, { moire: 0.9 }),
        "a photograph": applyFilter(img, "clear", { photo: true }),
        "no photograph": applyFilter(img, "enhance", { photo: false }),
        "black and white": binarize(img, { window: 21, k: 0.3 }),
      }));
      same(ts, rust, "it");
    });
  });

  it("straightens a page", () => {
    const quad: Quad = [{ x: 31.5, y: 22 }, { x: 590, y: 61.25 }, { x: 571, y: 802 }, { x: 12, y: 770 }];
    const [ts, rust] = both(PAGES["a page with everything on it"](), (img) => [
      warpPerspective(img, quad),
      warpPerspective(img, quad, { trim: true, aspect: "edges" }),
      warpPerspective(img, quad, { width: 150 }),
      warpPerspective(img, [{ x: -40, y: -9 }, { x: 700, y: 0 }, { x: 650, y: 900 }, { x: 0, y: 870 }], { width: 333, height: 77 }),
    ]);
    same(ts, rust, "it");
    const line = [0, 1, 2, 3].map((i) => ({ x: 10 * i, y: 10 * i })) as Quad;
    expect(() => warpPerspective(solid(50, 50, [0, 0, 0]), line, { width: 20, height: 20 })).toThrow(/collinear/);
  });

  it("sees what was drawn on a page since it was looked at last", () => {
    const { img } = scanPage({ w: W, h: H });
    installNative(code);
    applyFilter(img, "clear");
    for (const x of [101, 102, 103]) img.data.set([20, 20, 30], 4 * (W * 41 + x));
    const drawn = applyFilter(img, "clear");
    expect(drawn.data[4 * (W * 41 + 102)]).toBeLessThan(60);
    useNative(null);
    same(applyFilter(copy(img), "clear"), drawn, "it");
  });

  it("starts over when something went wrong in there, and gives up when that goes on", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    installNative(code);
    const img = inkOn(64, 48);
    const huge = { width: 70_000, height: 70_000, data: new Uint8ClampedArray(4) };
    for (let i = 1; i <= 3; i++) {
      expect(native()?.look(img, "bw", {})).not.toBeNull();
      expect(native()?.paper(huge)).toBeNull();
      expect(warn).toHaveBeenCalledTimes(i);
    }
    expect(native()?.look(img, "bw", {})).toBeNull();
    expect(applyFilter(img, "bw").data.length).toBe(img.data.length); // (the TypeScript does it)
  });

  it("is not there where it cannot run", () => {
    expect(installNative(new Uint8Array([0, 97, 115, 109, 9, 9, 9, 9]))).toBe(false);
    expect(installNative({})).toBe(false);
    expect(native()).toBeNull();
  });
});
