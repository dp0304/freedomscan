/** Runs the jobs of ./engine.ts off the page's thread. */
import { type RasterImage, compressPdf, extractText, getPdfInfo, imagesToPdf, mergePdfs, pdfToDocx, setPdfjs, splitPdf } from "@freedomscan/pdf";
import { canvasCodec } from "../browser/codec.ts";
import { PDFJS_ASSETS, loadPdfJs } from "../browser/rasterizer.ts";
import { serve } from "../jobs/serve.ts";
import type { PageWanted } from "./client.ts";
import { createPdfEngine } from "./engine.ts";

// pdf.js reads text here, in this thread. It looks for a document to find out where it may fetch from, unless it is told.
setPdfjs({ loader: loadPdfJs, cMapUrl: `${PDFJS_ASSETS}cmaps/`, standardFontDataUrl: `${PDFJS_ASSETS}standard_fonts/`, wasmUrl: `${PDFJS_ASSETS}wasm/`, params: { useWorkerFetch: true, disableWorkerRendering: true } });

serve<null, PageWanted>((_, ask) =>
  createPdfEngine({
    pdf: { compressPdf, extractText, getPdfInfo, imagesToPdf, mergePdfs, pdfToDocx, splitPdf },
    codec: canvasCodec,
    draw: (file, page, dpi, first) => ask<RasterImage>({ file, page, dpi, first }),
  }),
);
