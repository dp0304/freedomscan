/** @freedomscan/pdf on the page, with the one pdf.js the site has (self-hosted CMaps, fonts and decoders) instead of the library's own. */
let ready: Promise<typeof import("@freedomscan/pdf")> | null = null;

export function loadPdf(): Promise<typeof import("@freedomscan/pdf")> {
  ready ??= Promise.all([import("@freedomscan/pdf"), import("../browser/rasterizer.ts")]).then(([pdf, { loadPdfJs, PDFJS_ASSETS }]) => {
    pdf.setPdfjs({ loader: loadPdfJs, cMapUrl: `${PDFJS_ASSETS}cmaps/`, standardFontDataUrl: `${PDFJS_ASSETS}standard_fonts/`, wasmUrl: `${PDFJS_ASSETS}wasm/` });
    return pdf;
  });
  ready.catch(() => (ready = null));
  return ready;
}
