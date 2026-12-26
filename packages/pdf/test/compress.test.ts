import { describe, expect, it } from "vitest";
import { compressPdf, extractText, getPdfInfo, imagesToPdf, textToPdf } from "../src/index.ts";
import type { Rasterizer } from "../src/index.ts";
import { codec, jpegImage, layoutWords } from "./helpers/fixtures.ts";

const noRaster: Rasterizer = {
  pageCount: async () => 0,
  renderPage: async () => {
    throw new Error("rasterizer must not be called for scanned pages");
  },
};
const deps = { codec, rasterizer: noRaster };

async function scanPdf(): Promise<Uint8Array> {
  const words = layoutWords([["Receipt", "Costco"], ["合計", "83.20"]]);
  const pages = [];
  for (let i = 0; i < 2; i++) pages.push({ image: await jpegImage(1240, 1754, { seed: i + 1, noise: 40, color: true, quality: 0.95, dpi: 150 }), words });
  return imagesToPdf(pages);
}

describe("compressPdf", () => {
  it("reaches a byte target on an image-heavy PDF and keeps the text layer", async () => {
    const pdf = await scanPdf();
    const maxBytes = Math.round(pdf.length * 0.35);
    const r = await compressPdf(pdf, { maxBytes }, deps);
    expect(r.achieved).toBe(true);
    expect(r.bytes).toBeLessThanOrEqual(maxBytes);
    expect(r.pdf.length).toBe(r.bytes);
    expect(r.quality).toBeGreaterThan(0);
    const pages = await extractText(r.pdf);
    expect(pages.map((p) => p.text.replace(/\s+/g, " ").trim())).toEqual(["Receipt Costco 合計 83.20", "Receipt Costco 合計 83.20"]);
    expect((await getPdfInfo(r.pdf)).pageCount).toBe(2);
  }, 60_000);

  it("reports an impossible target with a reason and suggestions", async () => {
    const pdf = await scanPdf();
    const r = await compressPdf(pdf, { maxBytes: 3000 }, deps);
    expect(r.achieved).toBe(false);
    expect(r.reason).toMatch(/limit/);
    expect(r.reasonCode).toBe("target_unreachable");
    expect(r.suggestionCodes).toEqual(["larger_limit", "split", "remove_pages", "grayscale"]);
    expect(r.suggestions!.length).toBe(r.suggestionCodes!.length);
    expect(r.bytes).toBeLessThan(pdf.length);
  }, 60_000);

  it("a long scan is searched on a few pictures, not on all of them five times", async () => {
    const pages = [];
    for (let i = 0; i < 30; i++) pages.push({ image: await jpegImage(620, 877, { seed: i + 1, noise: i % 3 ? 20 : 50, color: true, quality: 0.95, dpi: 75 }) });
    const pdf = await imagesToPdf(pages);
    let encoded = 0;
    const seen: number[] = [];
    const counting = { ...codec, encodeJpeg: (...a: Parameters<typeof codec.encodeJpeg>) => (encoded++, codec.encodeJpeg(...a)) };
    const maxBytes = Math.round(pdf.length * 0.4);
    const r = await compressPdf(pdf, { maxBytes }, { codec: counting, rasterizer: noRaster, onProgress: (f) => seen.push(f) });
    expect(r.achieved).toBe(true);
    expect(r.bytes).toBeLessThanOrEqual(maxBytes);
    expect(r.bytes).toBeGreaterThan(maxBytes * 0.6);
    expect(encoded).toBeLessThan(3 * 30);
    expect(seen).toEqual([...seen].sort((a, b) => a - b));
  }, 60_000);

  it("presets shrink images; files already under the limit are returned unchanged", async () => {
    const pdf = await scanPdf();
    const r = await compressPdf(pdf, { preset: "smallest" }, deps);
    expect(r.bytes).toBeLessThan(pdf.length * 0.5);
    const text = await textToPdf({ title: "Small", markdown: "Hello" });
    const same = await compressPdf(text, { maxBytes: 1_000_000 }, deps);
    expect(same.achieved).toBe(true);
    expect(same.bytes).toBe(text.length);
  }, 60_000);
});
