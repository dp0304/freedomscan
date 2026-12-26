/**
 * What takes a PDF more than a moment, one job per call; runs in ./pdf.worker.ts, or on the page where a browser has no
 * worker that can (../jobs/client.ts decides).
 */
import type { CompressResult, ImageCodec, PageSpec, PdfBytes, RasterImage } from "@freedomscan/pdf";
import { PdfError } from "@freedomscan/pdf/errors";
import type { Serving } from "../jobs/wire.ts";

export interface PdfHost {
  pdf: Pick<typeof import("@freedomscan/pdf"), "compressPdf" | "extractText" | "getPdfInfo" | "imagesToPdf" | "mergePdfs" | "pdfToDocx" | "splitPdf">;
  codec: ImageCodec;
  /** One whole page of `file` as a picture, by pdf.js; null if it can't be drawn. `first` of this file. */
  draw(file: Blob, page: number, dpi: number, first: boolean): Promise<RasterImage | null>;
}

/** The compressor turns pages into pictures at up to so many settings (packages/pdf, compress.ts). */
const DRAW_ROUNDS = 4;

const bytesOf = async (file: Blob): Promise<PdfBytes> => new Uint8Array(await file.arrayBuffer());

export function createPdfEngine({ pdf, codec, draw }: PdfHost) {
  return {
    async compress({ file, maxBytes }: { file: Blob; maxBytes: number }, { at }: Serving): Promise<CompressResult> {
      const bytes = await bytesOf(file);
      // Pictures first. How much one of them is shows after the second. When that isn't enough, pages become pictures.
      let done = 0;
      let one = 0;
      let pages = 0;
      let drawn = 0;
      // The bar never goes back: the pages get what the pictures left of it.
      let reached = 0;
      let left = 1;
      const next = () => {
        const [from, to] = pages ? [1 - left + (left * drawn) / (pages * DRAW_ROUNDS), 1 - left + (left * (drawn + 1)) / (pages * DRAW_ROUNDS)] : [Math.min(0.9, done + one), Math.min(1, done + 2 * one || 0.05)];
        reached = Math.max(reached, from);
        return at("shrink", reached, Math.min(1, Math.max(reached, to)));
      };
      return pdf.compressPdf(
        bytes,
        { maxBytes },
        {
          codec,
          checkpoint: next,
          onProgress(share) {
            if (share > done) one = share - done;
            done = share;
          },
          rasterizer: {
            pageCount: async () => (await pdf.getPdfInfo(bytes)).pageCount,
            async renderPage(_, page, { dpi }) {
              if (!pages) [pages, left] = [(await pdf.getPdfInfo(bytes)).pageCount, 1 - reached];
              const picture = await draw(file, page, dpi, drawn === 0);
              drawn += 1;
              if (!picture) throw new PdfError("unsupported_image", "The page can't be drawn");
              return picture;
            },
          },
        },
      );
    },
    /** Pictures that aren't all JPEGs (`jpegsToPdf` takes those, on the page). */
    async images({ pages, title }: { pages: PageSpec[]; title?: string | undefined }): Promise<Uint8Array> {
      return pdf.imagesToPdf(pages, { ...(title ? { title } : {}) });
    },
    async merge({ files }: { files: Blob[] }): Promise<Uint8Array> {
      return pdf.mergePdfs(await Promise.all(files.map(bytesOf)));
    },
    async split({ file, everyN }: { file: Blob; everyN: number }): Promise<Uint8Array[]> {
      return pdf.splitPdf(await bytesOf(file), { everyN });
    },
    /** `scanned`: there is no text in it, so the document is empty. */
    async docx({ file }: { file: Blob }): Promise<{ docx: Uint8Array; scanned: boolean }> {
      const bytes = await bytesOf(file);
      const docx = await pdf.pdfToDocx(bytes);
      const pages = await pdf.extractText(bytes).catch(() => []);
      return { docx, scanned: pages.length > 0 && pages.every((p) => p.text.trim().length === 0) };
    },
    async info({ file }: { file: Blob }): Promise<{ pages: number; encrypted: boolean }> {
      const { pageCount, encrypted } = await pdf.getPdfInfo(await bytesOf(file));
      return { pages: pageCount, encrypted };
    },
  };
}

export type PdfEngine = ReturnType<typeof createPdfEngine>;
export type PdfOp = keyof PdfEngine;
export type PdfArg<K extends PdfOp> = Parameters<PdfEngine[K]>[0];
export type PdfResult<K extends PdfOp> = Awaited<ReturnType<PdfEngine[K]>>;
