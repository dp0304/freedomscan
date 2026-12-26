/** Pages as pictures, for the tools that work on what is to be seen and not on what is written in the file. */
import type { PDFDocumentProxy } from "pdfjs-dist";
import { blobToCanvas } from "../../lib/codec.ts";
import { pageDpi } from "../../lib/scan/helpers.ts";
import type { PdfSource } from "./common.tsx";

/** A photo, or a page of a PDF (from 1). */
export type PageSource = File | { pdf: PdfSource; page: number };

export const pageSources = (sources: readonly PdfSource[], photos: readonly File[]): PageSource[] => [...sources.flatMap((pdf) => Array.from({ length: pdf.pages }, (_, i) => ({ pdf, page: i + 1 }))), ...photos];

/** A page of a PDF: sharp enough to print, and no longer than a canvas may be in every browser. */
const PAGE_DPI = 300;
export const PAGE_SIDE = 4096;

export function context(canvas: HTMLCanvasElement): CanvasRenderingContext2D {
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw new Error("Canvas is not available in this browser");
  return ctx;
}

/** Opens each PDF once, and keeps it open until `close`. */
export class PagePainter {
  private readonly pdfs = new Map<PdfSource, Promise<PDFDocumentProxy>>();

  open(pdf: PdfSource): Promise<PDFDocumentProxy> {
    let doc = this.pdfs.get(pdf);
    if (!doc) this.pdfs.set(pdf, (doc = import("../../lib/pdfjs.ts").then((m) => m.openPdf(pdf.bytes))));
    return doc;
  }

  /** The page on a canvas of its own, on white, and its pixels per inch. */
  async draw(source: PageSource, maxSide = PAGE_SIDE): Promise<{ canvas: HTMLCanvasElement; dpi: number }> {
    if (source instanceof File) {
      const canvas = await blobToCanvas(source, maxSide);
      const ctx = context(canvas);
      // Paper behind what is see-through.
      ctx.globalCompositeOperation = "destination-over";
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.globalCompositeOperation = "source-over";
      return { canvas, dpi: pageDpi(canvas.width, canvas.height) };
    }
    const doc = await this.open(source.pdf);
    const { renderPageToCanvas } = await import("../../lib/pdfjs.ts");
    const size = (await doc.getPage(source.page)).getViewport({ scale: 1 });
    const scale = Math.min(PAGE_DPI / 72, (maxSide - 1) / Math.max(size.width, size.height));
    const canvas = document.createElement("canvas");
    context(canvas);
    await renderPageToCanvas(doc, source.page, scale, canvas, { whole: true });
    return { canvas, dpi: scale * 72 };
  }

  close(): void {
    for (const doc of this.pdfs.values()) void doc.then((d) => d.loadingTask.destroy()).catch(() => undefined);
    this.pdfs.clear();
  }
}
