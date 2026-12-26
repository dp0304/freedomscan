/**
 * `@freedomscan/pdf/pdfjs` — a Rasterizer backed by pdf.js.
 *
 * Browsers: uses pdf.js' canvas factory (DOM canvas / OffscreenCanvas). Configure the worker and
 * asset URLs once with `setPdfjs({ cMapUrl, standardFontDataUrl, wasmUrl })` if your bundler does not
 * serve them from pdfjs-dist. Node: works when the optional `@napi-rs/canvas` package is installed
 * (pdf.js picks it up automatically).
 */
import type { PDFDocumentProxy } from "pdfjs-dist/types/src/display/api";
import type { PdfBytes, RasterImage, Rasterizer } from "../types.ts";
import { openWithPdfjs } from "../pdfjs.ts";
import { PdfError, invalidArg } from "../errors.ts";
import { leftOut } from "./left-out.ts";

export { openWithPdfjs, setPdfjs, type PdfjsConfig, type PdfjsModule } from "../pdfjs.ts";

export interface PdfjsRasterizerOptions {
  /** Upper bound on rendered pixels per page; larger renders are scaled down (default 50 MP). */
  maxPixels?: number;
  /** Password for encrypted input. */
  password?: string;
  /** How many open documents to keep cached (default 2). */
  cacheSize?: number;
}

interface CanvasAndContext {
  canvas: unknown;
  context: { fillStyle: string; fillRect(x: number, y: number, w: number, h: number): void; getImageData(x: number, y: number, w: number, h: number): { data: Uint8ClampedArray } };
}

export interface PdfjsRasterizer extends Rasterizer {
  /** Close cached pdf.js documents. */
  dispose(): Promise<void>;
}

export function createPdfjsRasterizer(opts: PdfjsRasterizerOptions = {}): PdfjsRasterizer {
  const maxPixels = opts.maxPixels ?? 50_000_000;
  const cacheSize = Math.max(1, opts.cacheSize ?? 2);
  const cache: { pdf: PdfBytes; doc: Promise<PDFDocumentProxy> }[] = [];

  const destroy = (doc: Promise<PDFDocumentProxy>) => doc.then((d) => d.loadingTask.destroy()).catch(() => undefined);
  const open = (pdf: PdfBytes): Promise<PDFDocumentProxy> => {
    const hit = cache.findIndex((c) => c.pdf === pdf);
    if (hit >= 0) {
      const [entry] = cache.splice(hit, 1);
      cache.unshift(entry!);
      return entry!.doc;
    }
    const doc = openWithPdfjs(pdf, opts.password !== undefined ? { password: opts.password } : {});
    cache.unshift({ pdf, doc });
    doc.catch(() => {
      const i = cache.findIndex((c) => c.doc === doc);
      if (i >= 0) cache.splice(i, 1);
    });
    while (cache.length > cacheSize) void destroy(cache.pop()!.doc);
    return doc;
  };

  return {
    async pageCount(pdf) {
      return (await open(pdf)).numPages;
    },
    async renderPage(pdf, pageIndex, { dpi, whole }): Promise<RasterImage> {
      if (!(dpi > 0 && dpi <= 2400)) throw invalidArg("dpi must be between 1 and 2400");
      const doc = await open(pdf);
      if (!Number.isInteger(pageIndex) || pageIndex < 0 || pageIndex >= doc.numPages) {
        throw new PdfError("page_out_of_range", `Page index ${pageIndex} does not exist (${doc.numPages} pages)`);
      }
      const page = await doc.getPage(pageIndex + 1);
      try {
        let scale = dpi / 72;
        const base = page.getViewport({ scale: 1 });
        const pixels = base.width * base.height * scale * scale;
        if (pixels > maxPixels) scale *= Math.sqrt(maxPixels / pixels);
        const viewport = page.getViewport({ scale });
        const width = Math.max(1, Math.round(viewport.width));
        const height = Math.max(1, Math.round(viewport.height));
        const factory = doc.canvasFactory as { create(w: number, h: number): CanvasAndContext; destroy(c: CanvasAndContext): void };
        const cc = factory.create(width, height);
        try {
          cc.context.fillStyle = "#ffffff";
          cc.context.fillRect(0, 0, width, height);
          await page.render({ canvas: cc.canvas as HTMLCanvasElement, viewport, background: "#ffffff" }).promise;
          if (whole && (await leftOut(page))) throw new PdfError("unsupported_image", `Page ${pageIndex + 1} has a picture or a font that can't be read`);
          const data = cc.context.getImageData(0, 0, width, height).data;
          return { width, height, data: new Uint8ClampedArray(data) };
        } finally {
          factory.destroy(cc);
        }
      } catch (e) {
        if (e instanceof PdfError) throw e;
        throw new PdfError("unsupported", `Could not render page ${pageIndex + 1}: ${e instanceof Error ? e.message : String(e)}`, undefined, { cause: e });
      } finally {
        page.cleanup();
      }
    },
    async dispose() {
      await Promise.all(cache.splice(0).map((c) => destroy(c.doc)));
    },
  };
}
