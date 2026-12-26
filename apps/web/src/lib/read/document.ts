/**
 * A PDF as text, tables and pictures (`OcrDocument`), the input of every writer of
 * `@freedomscan/pdf/office`. Text comes from the file where it has some; pages that are only a
 * picture of text are read here.
 */
import type { DocPage, OcrDocument, RgbaImage } from "@freedomscan/ocr";
import type { ImageCodec, PdfSource } from "@freedomscan/pdf";
import { readPicture } from "./reader.ts";
import { isUnread, type Lack, lackOf, scriptsHere } from "./scripts.ts";

export interface OpenDocument {
  document: OcrDocument;
  title?: string;
  /** Pages (from 1) that are still only a picture, and those a reader that has come since would read better. */
  unread: number[];
  /** What was read here, by page: the file itself has no text for these. */
  read: ReadonlyMap<number, DocPage>;
  /** The reader for another script that would get more out of what was read. After it was fetched, `readRest` does. */
  lacks: Lack | null;
  /** What the writers cut pictures out of. */
  images: ReturnType<PdfSource["images"]>;
  codec: ImageCodec;
  /** Reads those. Stopped or not, what was read stays. */
  readRest(opts: { signal: AbortSignal; onProgress: (page: number, of: number, done: number) => void }): Promise<void>;
  /** Reads one of them, for whoever works page by page. */
  readPage(page: number, opts: { signal: AbortSignal; onProgress?: (done: number) => void }): Promise<DocPage>;
  close(): Promise<void>;
}

/** Small print needs the pixels; more than this only costs memory. */
const READ_SIDE = 3200;
const PICTURE_DPI = 200;

/** What was read of a file, so that the next conversion of it starts right away. With the pages in a script nobody here reads. */
const known = new WeakMap<Uint8Array, Map<number, DocPage>>();

/** `pages`: 1, 2, … as far as it matters; all of them otherwise. */
export async function openDocument(bytes: Uint8Array, signal?: AbortSignal, pages?: number[]): Promise<OpenDocument> {
  const [pdf, { createPdfjsRasterizer }, { createCanvasCodec }, { isPicture, mergeDocuments }] = await Promise.all([
    import("@freedomscan/pdf"),
    import("@freedomscan/pdf/pdfjs"),
    import("@freedomscan/pdf/canvas-codec"),
    import("@freedomscan/ocr/documents"),
  ]);
  const src = await pdf.openPdfDocument(bytes, { ...(signal ? { signal } : {}), ...(pages ? { pages } : {}) });
  const rasterizer = createPdfjsRasterizer();
  const scans = src.document.pages.filter(isPicture).map((p) => p.page);
  const seen = known.get(bytes) ?? new Map<number, DocPage>();
  known.set(bytes, seen);
  /** What was read of a page, unless the reader it lacked is here now. */
  const readOf = async (n: number): Promise<DocPage | undefined> => {
    const page = seen.get(n);
    return page?.wants && (await scriptsHere()).includes(page.wants) ? undefined : page;
  };
  const now = async (): Promise<Pick<OpenDocument, "document" | "read" | "unread" | "lacks">> => {
    const read = new Map([...seen].filter(([, p]) => !isUnread(p)));
    const again = await Promise.all(scans.map(async (n) => !read.has(n) || !(await readOf(n))));
    return {
      document: read.size ? mergeDocuments(src.document.pages.map((p) => read.get(p.page) ?? p)) : src.document,
      read,
      unread: scans.filter((_, i) => again[i]),
      lacks: await lackOf(scans.flatMap((n) => seen.get(n) ?? [])),
    };
  };

  const doc: OpenDocument = {
    ...(await now()),
    ...(src.title ? { title: src.title } : {}),
    images: src.images({ rasterizer, dpi: PICTURE_DPI }),
    codec: createCanvasCodec(),
    async readPage(n, { signal: stop, onProgress }) {
      const done = await readOf(n);
      if (done) return done;
      const { width, height, dpi = 72 } = src.document.pages[n - 1]!;
      const inches = Math.max(width, height) / dpi;
      // Cards and receipts are small on paper, not in what is printed on them.
      const at = Math.min(READ_SIDE / inches, Math.max(300, READ_SIDE / 2 / inches));
      const picture = (await rasterizer.renderPage(bytes, n - 1, { dpi: at })) as RgbaImage;
      stop.throwIfAborted();
      const page = await readPicture(picture, { page: n, dpi: at, signal: stop, ...(onProgress ? { onProgress } : {}) });
      seen.set(n, page);
      return page;
    },
    async readRest({ signal: stop, onProgress }) {
      const pages: number[] = [];
      for (const n of scans) if (!(await readOf(n))) pages.push(n);
      try {
        for (const [i, n] of pages.entries()) {
          onProgress(n, pages.length, i / pages.length);
          await doc.readPage(n, { signal: stop, onProgress: (f) => onProgress(n, pages.length, (i + f) / pages.length) });
        }
      } finally {
        Object.assign(doc, await now());
      }
    },
    async close() {
      await Promise.all([src.close(), rasterizer.dispose()]);
    },
  };
  return doc;
}
