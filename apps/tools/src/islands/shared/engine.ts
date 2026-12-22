import type { RenderDeps } from "@freedomscan/pdf";
import type { DisposableRasterizer } from "../../lib/browser/rasterizer.ts";

/**
 * Heavy libraries load on first use only (dynamic import → separate chunks), so a tool page ships
 * just React + the island until the user actually picks a file (§8.19 fast pages).
 */
export async function loadPdf() {
  const [pdf, pdfjs] = await Promise.all([import("@freedomscan/pdf"), import("../../lib/browser/rasterizer.ts")]);
  if (!pdfjsShared && "setPdfjs" in pdf && typeof pdf.setPdfjs === "function") {
    // One pdf.js for the whole page (ours, with self-hosted CMaps/fonts/wasm) instead of the
    // library's default legacy build.
    pdf.setPdfjs({
      loader: pdfjs.loadPdfJs,
      cMapUrl: `${pdfjs.PDFJS_ASSETS}cmaps/`,
      standardFontDataUrl: `${pdfjs.PDFJS_ASSETS}standard_fonts/`,
      wasmUrl: `${pdfjs.PDFJS_ASSETS}wasm/`,
    });
    pdfjsShared = true;
  }
  return pdf;
}
let pdfjsShared = false;
export const loadImaging = () => import("@freedomscan/imaging");

export interface BrowserRenderDeps extends RenderDeps {
  rasterizer: DisposableRasterizer;
}

/** pdf.js rasterizer + canvas codec, for compress / redact / pdf→images. Call `rasterizer.dispose()` after. */
export async function loadRenderDeps(): Promise<BrowserRenderDeps> {
  const [{ createPdfJsRasterizer }, { canvasCodec }] = await Promise.all([
    import("../../lib/browser/rasterizer.ts"),
    import("../../lib/browser/codec.ts"),
  ]);
  return { rasterizer: createPdfJsRasterizer(), codec: canvasCodec };
}

let idCounter = 0;
export function nextId(prefix = "f"): string {
  idCounter += 1;
  return `${prefix}${idCounter}`;
}
