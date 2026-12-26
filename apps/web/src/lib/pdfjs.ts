/**
 * pdf.js for the web app — loaded lazily (it is ~1 MB) the first time a PDF is shown.
 * The worker runs off the main thread. @freedomscan/pdf is pointed at the same module so the
 * library (text extraction, rasterizing for compress/redact) does not ship a second copy.
 */
import type { PDFDocumentProxy, PDFWorker } from "pdfjs-dist";
import type { Box } from "@freedomscan/schema";
import { leftOut } from "@freedomscan/pdf/left-out";
import { PdfError, setFontLoader, setPdfjs } from "@freedomscan/pdf/setup";
import workerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import { loadPdfFont } from "./fonts.ts";

export type PdfjsLib = typeof import("pdfjs-dist");

/**
 * What pdf.js fetches when a page needs it: the decoders of fax, JBIG2 and JPEG 2000 scans, the tables for Chinese,
 * Japanese and Korean text without its font, the standard fonts, colour profiles (`pdfjsAssets` in vite.config.ts puts
 * them there). It doesn't complain when it has no address for them: the scan is white, and stays white in what is made of it.
 */
const FILES = `${import.meta.env.BASE_URL}pdfjs/`;
const ADDRESSES = { cMapUrl: `${FILES}cmaps/`, standardFontDataUrl: `${FILES}standard_fonts/`, wasmUrl: `${FILES}wasm/` };
const PROFILES = { iccUrl: `${FILES}iccs/` };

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
 * Shares our pdf.js and its worker with @freedomscan/pdf, and gives it a source of fonts for text
 * that is not Latin. Called once at the start; the library itself is loaded when it is needed.
 */
export function connectPdfLibrary(): void {
  setPdfjs({ loader: loadPdfjs, workerSrc: workerUrl, ...ADDRESSES, params: PROFILES });
  setFontLoader(loadPdfFont);
}

/** Opens a PDF. pdf.js transfers the buffer it is given to its worker, so pass a copy. `worker`: instead of one of its own. */
export async function openPdf(bytes: Uint8Array, password?: string, worker?: PDFWorker): Promise<PDFDocumentProxy> {
  const lib = await loadPdfjs();
  const task = lib.getDocument({
    data: bytes.slice(),
    verbosity: 0,
    ...ADDRESSES,
    ...PROFILES,
    cMapPacked: true,
    ...(password ? { password } : {}),
    ...(worker ? { worker } : {}),
  });
  return task.promise;
}

/**
 * Renders one page to a canvas (white background). `pageNumber` is 1-based. `blankForms`: without the fields to fill in
 * and what stands in them. `part`: only this part of the page, which takes no more memory than it is large. `whole`: for a
 * picture that is kept. It is an error when something on the page can't be drawn: nobody would notice until the paper is needed.
 */
export async function renderPageToCanvas(doc: PDFDocumentProxy, pageNumber: number, scale: number, canvas?: HTMLCanvasElement, { blankForms = false, whole = false, part: [x0, y0, x1, y1] = [0, 0, 1, 1] }: { blankForms?: boolean; whole?: boolean; part?: Box } = {}) {
  const page = await doc.getPage(pageNumber);
  const { width, height } = page.getViewport({ scale });
  const viewport = page.getViewport({ scale, offsetX: -x0 * width, offsetY: -y0 * height });
  const target = canvas ?? document.createElement("canvas");
  target.width = Math.max(1, Math.ceil((x1 - x0) * width));
  target.height = Math.max(1, Math.ceil((y1 - y0) * height));
  const ctx = target.getContext("2d");
  if (!ctx) throw new Error("Canvas is not available");
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, target.width, target.height);
  const { AnnotationMode } = await loadPdfjs();
  // Without the fields pdf.js still draws its boxes, and ticks all of them: on canvases of their own when it is given somewhere to put them.
  await page.render({ canvas: target, viewport, ...(blankForms ? { annotationMode: AnnotationMode.ENABLE_FORMS, annotationCanvasMap: new Map() } : { annotationMode: AnnotationMode.ENABLE }) }).promise;
  if (whole && (await leftOut(page))) throw new PdfError("unsupported_image", `Page ${pageNumber} has a picture or a font that can't be read`);
  return { canvas: target, ctx, viewport, page };
}

/** The worker of the small pictures, and how many are being drawn: a page of papers started one for every paper, more than a megabyte of script each time. */
let forPictures: { worker: PDFWorker; drawing: number } | null = null;

/** The first page as a small JPEG. Of one that is more than `widest` times as wide as it is high (a question cut from its paper) only the beginning: nobody could read all of it at that size. */
export async function renderThumbnail(bytes: Uint8Array, width: number, widest: number): Promise<Blob | null> {
  const lib = await loadPdfjs();
  const shared = (forPictures ??= { worker: new lib.PDFWorker(), drawing: 0 });
  shared.drawing++;
  let doc: PDFDocumentProxy | undefined;
  try {
    doc = await openPdf(bytes, undefined, shared.worker);
    const base = (await doc.getPage(1)).getViewport({ scale: 1 });
    const shown = Math.min(1, (widest * base.height) / base.width);
    const { canvas } = await renderPageToCanvas(doc, 1, width / (shown * base.width), undefined, { part: [0, 0, shown, 1] });
    return await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.8));
  } finally {
    await doc?.loadingTask.destroy();
    if (--shared.drawing === 0) {
      forPictures = null;
      shared.worker.destroy();
    }
  }
}

export interface PagePicture {
  url: string;
  /** Height ÷ width. */
  aspect: number;
  /** Width of the page in points. */
  points: number;
}

export interface PageDrawer {
  /** Page from 1, `width` in device pixels. */
  draw(page: number, width: number): Promise<PagePicture>;
  pages(): Promise<number>;
  close(): void;
}

/** Pages of one PDF as pictures, drawn one after the other. After `close` the next `draw` opens it again. */
export function pageDrawer(bytes: Uint8Array, options: { blankForms?: boolean } = {}): PageDrawer {
  let doc: Promise<PDFDocumentProxy> | null = null;
  let tail: Promise<unknown> = Promise.resolve();
  let urls: string[] = [];
  return {
    pages: async () => (await (doc ??= openPdf(bytes))).numPages,
    draw(page, width) {
      const from = (doc ??= openPdf(bytes));
      const mine = tail.then(async (): Promise<PagePicture> => {
        const pdf = await from;
        if (doc !== from) throw new Error("closed");
        const base = (await pdf.getPage(page)).getViewport({ scale: 1 });
        const { canvas } = await renderPageToCanvas(pdf, page, width / base.width, undefined, options);
        const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, "image/jpeg", 0.86));
        canvas.width = canvas.height = 0;
        if (!blob || doc !== from) throw new Error("closed");
        const url = URL.createObjectURL(blob);
        urls.push(url);
        return { url, aspect: base.height / base.width, points: base.width };
      });
      tail = mine.catch(() => undefined);
      return mine;
    },
    close() {
      void doc?.then((d) => d.loadingTask.destroy()).catch(() => undefined);
      doc = null;
      for (const u of urls) URL.revokeObjectURL(u);
      urls = [];
    },
  };
}
