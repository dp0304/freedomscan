import { afterAll, describe, expect, it } from "vitest";
import { createPdfjsRasterizer, setPdfjs } from "../src/adapters/pdfjs-rasterizer.ts";
import { compressPdf, pdfToDocx, pdfToImages, pdfToPptx, redact } from "../src/index.ts";
import { codec, dark, faxed, underPictures } from "./helpers/fixtures.ts";

const hasCanvas = await import("@napi-rs/canvas").then(() => true, () => false);

describe.skipIf(!hasCanvas)("a page pdf.js can't draw completely", () => {
  afterAll(() => setPdfjs(null));

  it("is not put in the place of the page", async () => {
    const pdf = await faxed();
    // As in an app that forgot to say where the decoders are.
    setPdfjs({ wasmUrl: "/nowhere/" });
    const lost = createPdfjsRasterizer();
    expect(dark(await lost.renderPage(pdf, 0, { dpi: 72 }))).toBeLessThan(0.05);
    await expect(lost.renderPage(pdf, 0, { dpi: 72, whole: true })).rejects.toMatchObject({ code: "unsupported_image" });
    // The next page has nothing to do with it.
    expect(dark(await lost.renderPage(pdf, 1, { dpi: 72, whole: true }))).toBeGreaterThan(0.01);
    await expect(redact(pdf, [{ page: 1, box: [0, 0, 0.2, 0.2] }], { rasterizer: lost, codec })).rejects.toMatchObject({ code: "unsupported_image" });
    await expect(pdfToImages(pdf, {}, { rasterizer: lost, codec })).rejects.toMatchObject({ code: "unsupported_image" });
    expect(await pdfToImages(pdf, { pages: [2] }, { rasterizer: lost, codec })).toHaveLength(1);
    await expect(pdfToPptx(pdf, { rasterizer: lost, codec })).rejects.toMatchObject({ code: "unsupported_image" });
    const scan = await underPictures();
    await expect(pdfToDocx(scan, { rasterizer: lost, codec, pages: [1] })).rejects.toMatchObject({ code: "unsupported_image" });
    expect((await pdfToDocx(scan, { rasterizer: lost, codec, pages: [3] })).length).toBeGreaterThan(0);
    const small = await compressPdf(pdf, { maxBytes: 100 }, { rasterizer: lost, codec });
    expect(small.achieved).toBe(false);
    await lost.dispose();
  }, 60_000);
});
