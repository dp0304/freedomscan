import { describe, expect, it } from "vitest";
import { createPdfjsRasterizer } from "../src/adapters/pdfjs-rasterizer.ts";
import { redact, extractText, textToPdf } from "../src/index.ts";
import { codec, dark, faxed } from "./helpers/fixtures.ts";

let hasCanvas = true;
try {
  await import("@napi-rs/canvas");
} catch {
  hasCanvas = false;
}

describe.skipIf(!hasCanvas)("pdf.js rasterizer (Node + @napi-rs/canvas)", () => {
  it("renders pages as displayed and works for redaction of real text", async () => {
    const rasterizer = createPdfjsRasterizer();
    try {
      const pdf = await textToPdf({ title: "Render", markdown: "Account 55512345 belongs to the tenant." });
      expect(await rasterizer.pageCount(pdf)).toBe(1);
      const img = await rasterizer.renderPage(pdf, 0, { dpi: 72 });
      expect([img.width, img.height]).toEqual([595, 842]);
      let dark = 0;
      for (let i = 0; i < img.data.length; i += 4) if (img.data[i]! < 100) dark++;
      expect(dark).toBeGreaterThan(200);

      const [page] = await extractText(pdf);
      const secret = page!.words.find((w) => w.text === "55512345")!;
      const out = await redact(pdf, [{ page: 1, box: secret.box }], { rasterizer, codec });
      const [after] = await extractText(out);
      expect(after!.text).not.toContain("55512345");
      expect(after!.text).toContain("belongs to the tenant.");
    } finally {
      await rasterizer.dispose();
    }
  }, 30_000);

  it("draws what a fax machine sent", async () => {
    const rasterizer = createPdfjsRasterizer();
    const pdf = await faxed();
    expect(dark(await rasterizer.renderPage(pdf, 0, { dpi: 72, whole: true }))).toBeGreaterThan(0.3);
    const after = await redact(pdf, [{ page: 1, box: [0, 0, 0.1, 0.1] }], { rasterizer, codec });
    expect(dark(await rasterizer.renderPage(after, 0, { dpi: 72 }))).toBeGreaterThan(0.3);
    await rasterizer.dispose();
  }, 30_000);
});
