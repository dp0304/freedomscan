/**
 * pdf.js for the web app — loaded lazily (it is ~1 MB) the first time a PDF is shown.
 * The worker runs off the main thread. @freedomscan/pdf is pointed at the same module so the
 * library (text extraction, rasterizing for compress/redact) does not ship a second copy.
 */
import type { PDFDocumentProxy } from "pdfjs-dist";
import workerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import { loadPdfFont } from "./fonts.ts";

export type PdfjsLib = typeof import("pdfjs-dist");

let libPromise: Promise<PdfjsLib> | null = null;

export function loadPdfjs(): Promise<PdfjsLib> {
  libPromise ??= (async () => {
    const lib = await import("pdfjs-dist");
    if (!lib.GlobalWorkerOptions.workerSrc) lib.GlobalWorkerOptions.workerSrc = workerUrl;
    return lib;
  })().catch((e: unknown) => {
    libPromise = null;
    throw e;
  });
  return libPromise;
}

/**
 * Share our pdf.js module and worker with @freedomscan/pdf (call once at startup), so the library
 * does not ship a second pdf.js, and give it a Unicode font source for non-Latin text.
 */
export async function connectPdfLibrary(): Promise<void> {
  try {
    const pdf = await import("@freedomscan/pdf");
    pdf.setPdfjs({ loader: loadPdfjs, workerSrc: workerUrl });
    pdf.setFontLoader(loadPdfFont);
  } catch {
    // Library not ready — tools fall back to "coming soon".
  }
}

/** Opens a PDF. pdf.js transfers the buffer it is given to its worker, so pass a copy. */
export async function openPdf(bytes: Uint8Array, password?: string): Promise<PDFDocumentProxy> {
  const lib = await loadPdfjs();
  const task = lib.getDocument({
    data: bytes.slice(),
    verbosity: 0,
    ...(password ? { password } : {}),
  });
  return task.promise;
}

/** Renders one page to a canvas (white background). `pageNumber` is 1-based. */
export async function renderPageToCanvas(doc: PDFDocumentProxy, pageNumber: number, scale: number, canvas?: HTMLCanvasElement) {
  const page = await doc.getPage(pageNumber);
  const viewport = page.getViewport({ scale });
  const target = canvas ?? document.createElement("canvas");
  target.width = Math.max(1, Math.ceil(viewport.width));
  target.height = Math.max(1, Math.ceil(viewport.height));
  const ctx = target.getContext("2d");
  if (!ctx) throw new Error("Canvas is not available");
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, target.width, target.height);
  await page.render({ canvas: target, viewport }).promise;
  return { canvas: target, ctx, viewport, page };
}

/** First page as a small JPEG data URL (document thumbnails). */
export async function renderThumbnail(bytes: Uint8Array, width = 240): Promise<Blob | null> {
  const doc = await openPdf(bytes);
  try {
    const page = await doc.getPage(1);
    const base = page.getViewport({ scale: 1 });
    const { canvas } = await renderPageToCanvas(doc, 1, width / base.width);
    return await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.8));
  } finally {
    await doc.loadingTask.destroy();
  }
}
