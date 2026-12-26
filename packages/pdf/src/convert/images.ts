/** pdfToImages (§8.4 PDF 轉圖片): render pages with the injected rasterizer, encode with the injected codec. A page that can't be drawn whole is an error. */
import type { PdfBytes, RenderDeps } from "../types.ts";
import { invalidArg } from "../errors.ts";
import { pageIndices } from "../pdf.ts";

export interface PageImage {
  page: number;
  bytes: Uint8Array;
  mimeType: "image/jpeg" | "image/png";
  width: number;
  height: number;
}

export async function pdfToImages(
  pdf: PdfBytes,
  opts: { dpi?: number; format?: "jpeg" | "png"; quality?: number; pages?: number[] },
  deps: RenderDeps,
): Promise<PageImage[]> {
  if (!deps?.rasterizer || !deps.codec) throw invalidArg("pdfToImages needs a rasterizer and an image codec (deps)");
  const dpi = opts?.dpi ?? 150;
  if (!(dpi >= 10 && dpi <= 1200)) throw invalidArg("dpi must be between 10 and 1200");
  const format = opts?.format ?? "jpeg";
  if (format !== "jpeg" && format !== "png") throw invalidArg(`Unknown image format ${String(format)}`);
  const quality = opts?.quality ?? 0.85;
  if (!(quality > 0 && quality <= 1)) throw invalidArg("quality must be in (0, 1]");
  const count = await deps.rasterizer.pageCount(pdf);
  const out: PageImage[] = [];
  for (const idx of pageIndices(opts?.pages, count)) {
    const raster = await deps.rasterizer.renderPage(pdf, idx, { dpi, whole: true });
    const bytes = format === "png" ? await deps.codec.encodePng(raster) : await deps.codec.encodeJpeg(raster, quality);
    out.push({ page: idx + 1, bytes, mimeType: format === "png" ? "image/png" : "image/jpeg", width: raster.width, height: raster.height });
  }
  return out;
}
