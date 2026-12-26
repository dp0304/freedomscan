import type { PdfBytes, RasterImage, Rasterizer } from "@freedomscan/pdf";
import { PdfError } from "@freedomscan/pdf/errors";
import { leftOut } from "@freedomscan/pdf/left-out";
import type { PDFDocumentProxy } from "pdfjs-dist";
import { canvasToRgba, createCanvas } from "./canvas.ts";

/**
 * pdf.js `Rasterizer` for @freedomscan/pdf (contract in packages/pdf/src/types.ts: 0-based page index,
 * white background, annotations included, input bytes never detached or modified).
 *
 * pdf.js (~470 KB + 1.3 MB worker) is loaded on first use only. Its CMaps, standard fonts and wasm
 * decoders are self-hosted under /pdfjs/ (scripts/pdfjs-assets.ts):
 * no CDN, so the CN build works without foreign services.
 */

export const PDFJS_ASSETS = "/pdfjs/";

type PdfJs = typeof import("pdfjs-dist");
let pdfjsPromise: Promise<PdfJs> | null = null;

export function loadPdfJs(): Promise<PdfJs> {
  pdfjsPromise ??= (async () => {
    const [pdfjs, worker] = await Promise.all([
      import("pdfjs-dist"),
      import("pdfjs-dist/build/pdf.worker.min.mjs?url"),
    ]);
    pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
    return pdfjs;
  })();
  return pdfjsPromise;
}

/** Browsers cap canvas area (Safari ≈ 16.7 MP); stay under it by lowering the effective DPI. */
export const MAX_CANVAS_PIXELS = 16_000_000;

export function clampRenderScale(widthPt: number, heightPt: number, dpi: number): number {
  const scale = dpi / 72;
  const area = widthPt * scale * heightPt * scale;
  return area > MAX_CANVAS_PIXELS ? scale * Math.sqrt(MAX_CANVAS_PIXELS / area) : scale;
}

export interface DisposableRasterizer extends Rasterizer {
  /** Free every document pdf.js opened (worker memory). Call when the task is done. */
  dispose(): Promise<void>;
}

export function createPdfJsRasterizer(): DisposableRasterizer {
  const docs = new Map<PdfBytes, Promise<PDFDocumentProxy>>();
  const tasks: { destroy(): Promise<void> }[] = [];

  function open(pdf: PdfBytes): Promise<PDFDocumentProxy> {
    let doc = docs.get(pdf);
    if (!doc) {
      doc = loadPdfJs().then((pdfjs) => {
        const task = pdfjs.getDocument({
          // pdf.js transfers (detaches) the buffer it is given; hand it a copy.
          data: pdf.slice(),
          cMapUrl: `${PDFJS_ASSETS}cmaps/`,
          cMapPacked: true,
          standardFontDataUrl: `${PDFJS_ASSETS}standard_fonts/`,
          wasmUrl: `${PDFJS_ASSETS}wasm/`,
          iccUrl: `${PDFJS_ASSETS}iccs/`,
        });
        tasks.push(task);
        return task.promise;
      });
      docs.set(pdf, doc);
      doc.catch(() => docs.delete(pdf));
    }
    return doc;
  }

  return {
    async pageCount(pdf: PdfBytes): Promise<number> {
      return (await open(pdf)).numPages;
    },
    async renderPage(pdf: PdfBytes, pageIndex: number, opts: { dpi: number; whole?: boolean }): Promise<RasterImage> {
      const doc = await open(pdf);
      const page = await doc.getPage(pageIndex + 1);
      try {
        const base = page.getViewport({ scale: 1 });
        const viewport = page.getViewport({ scale: clampRenderScale(base.width, base.height, opts.dpi) });
        const canvas = createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height)) as HTMLCanvasElement; // pdf.js draws on the page
        await page.render({ canvas, viewport, background: "rgb(255,255,255)" }).promise;
        if (opts.whole && (await leftOut(page))) throw new PdfError("unsupported_image", `Page ${pageIndex + 1} has a picture or a font that can't be read`);
        return canvasToRgba(canvas);
      } finally {
        page.cleanup();
      }
    },
    async dispose(): Promise<void> {
      docs.clear();
      const all = tasks.splice(0);
      await Promise.all(all.map((t) => t.destroy().catch(() => undefined)));
    },
  };
}
