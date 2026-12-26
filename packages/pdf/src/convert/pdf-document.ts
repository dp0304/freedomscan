/**
 * PDFs with text → the same `OcrDocument` that the recognizer produces, so one set of writers
 * serves scans and born-digital files. Characters keep their exact places, fonts and colours;
 * columns, paragraphs and tables come from the shared layout of @freedomscan/ocr.
 */
import type { PDFDocumentProxy, PDFPageProxy } from "pdfjs-dist";
import { type AreaFill, type Bounds, type DocPage, layoutPage, mergeDocuments, type OcrDocument, type Rotation } from "@freedomscan/ocr";
import { isPicture } from "@freedomscan/ocr/documents";
import type { PdfBytes, Rasterizer, RasterImage } from "../types.ts";
import { loadPdfjs, openWithPdfjs } from "../pdfjs.ts";
import { pageIndices } from "../pdf.ts";
import type { PageImages } from "./media.ts";
import { type PageContent, readContent } from "./pdf/content.ts";
import { drawingsOf } from "./pdf/drawings.ts";
import { glyphLines, mainDirection, usefulGlyphs } from "./pdf/lines.ts";
import { apply, IDENTITY, type Matrix } from "./pdf/matrix.ts";
import { picturesOnPage } from "./pdf/pictures.ts";

/** Resolution of the coordinates in the result. */
const DPI = 144;

export interface PdfDocumentOptions {
  password?: string;
  /** 1-based (default: all). The result numbers its pages 1, 2, … in this order. */
  pages?: number[];
  signal?: AbortSignal;
  /** 0..1 */
  onProgress?: (done: number) => void;
}

export interface PdfSource {
  /** Pages without readable text (scans) have no lines: recognize their picture instead. */
  document: OcrDocument;
  title?: string;
  /**
   * Pictures for the exports: rendered when a rasterizer is given, otherwise a white page with the
   * pictures that the PDF contains (drawings are missing then). The picture of a scan, and with
   * `whole` that of every page, takes the page's place: one that can't be drawn whole is an error.
   */
  images(render?: { rasterizer: Rasterizer; dpi?: number; whole?: boolean }): PageImages;
  close(): Promise<void>;
}

export async function openPdfDocument(pdf: PdfBytes, opts: PdfDocumentOptions = {}): Promise<PdfSource> {
  const pdfjs = await loadPdfjs();
  const doc: PDFDocumentProxy = await openWithPdfjs(pdf, { fontDetails: true, ...(opts.password !== undefined ? { password: opts.password } : {}) });
  try {
    const wanted = pageIndices(opts.pages, doc.numPages);
    const found: { proxy: PDFPageProxy; content: PageContent; index: number }[] = [];
    const docs: OcrDocument[] = [];
    for (const index of wanted) {
      if (opts.signal?.aborted) throw (opts.signal.reason as unknown) ?? new Error("Aborted");
      const proxy = await doc.getPage(index + 1);
      const content = await readContent(pdfjs, doc, proxy, DPI);
      const page = pageOf(content, docs.length + 1);
      docs.push({ version: 1, pages: [page], languages: page.languages, confidence: page.confidence });
      found.push({ proxy, content, index });
      opts.onProgress?.(docs.length / wanted.length);
    }
    const { info } = await doc.getMetadata().catch(() => ({ info: {} }));
    const title = ((info as { Title?: unknown }).Title ?? "") as string;
    return {
      ...(typeof title === "string" && title.trim() ? { title: title.trim() } : {}),
      document: docs.length === 1 ? docs[0]! : mergeDocuments(docs),
      images: (render) => async (page): Promise<RasterImage | null> => {
        const f = found[page - 1];
        if (!f) return null;
        if (render) return render.rasterizer.renderPage(pdf, f.index, { dpi: render.dpi ?? 150, whole: render.whole || isPicture(docs[page - 1]!.pages[0]!) });
        return f.content.pictures.length ? picturesOnPage(f.proxy, f.content, f.content.pictures, Math.min(1.4, 2600 / Math.max(f.content.width, f.content.height))) : null;
      },
      close: async () => {
        await doc.loadingTask.destroy();
      },
    };
  } catch (e) {
    await doc.loadingTask.destroy();
    throw e;
  }
}

/** Text, layout, tables and pictures of a PDF as an `OcrDocument`. Pages that are only a scan come back without lines. */
export async function pdfToDocument(pdf: PdfBytes, opts: PdfDocumentOptions = {}): Promise<OcrDocument> {
  const src = await openPdfDocument(pdf, opts);
  await src.close();
  return src.document;
}

/** Quarter turns that bring text running down, left or up back to running right. */
const TURN: Record<0 | 1 | 2 | 3, Rotation> = { 0: 0, 1: 270, 2: 180, 3: 90 };

function pageOf(c: PageContent, page: number): DocPage {
  let glyphs = usefulGlyphs(c.glyphs);
  // Fonts without a usable character map give boxes and control characters: better read the picture.
  const all = c.glyphs.length;
  const letters = glyphs.reduce((n, g) => n + (g.space ? 0 : 1), 0);
  if (all > 40 && letters < 0.3 * all) glyphs = [];

  const rotation = TURN[mainDirection(glyphs)];
  const m = turn(rotation, c.width, c.height);
  const [width, height] = rotation % 180 ? [c.height, c.width] : [c.width, c.height];
  const box = (b: Bounds): Bounds => boxIn(m, b);
  if (rotation) {
    glyphs = glyphs.map((g) => {
      const [x, y] = apply(m, g.x, g.y);
      return { ...g, x, y, ux: m[0] * g.ux + m[2] * g.uy, uy: m[1] * g.ux + m[3] * g.uy };
    });
  }
  const lines = glyphLines(glyphs).filter((l) => l.bounds[2] > 0 && l.bounds[3] > 0 && l.bounds[0] < width && l.bounds[1] < height);
  // Drawings are looked for in the PDF's own direction.
  const back = turn(TURN_BACK[rotation], width, height);
  const drawn = drawingsOf(c, lines.map((l) => boxIn(back, l.bounds)), DPI);
  return layoutPage({
    page,
    width,
    height,
    rotation,
    dpi: DPI,
    lines,
    exact: true,
    // Axes of a chart and the bars of a code are no table lines.
    rules: c.rules.filter((r) => !drawn.figures.some((f) => r.x0 > f.box[0] - 2 && r.x1 < f.box[2] + 2 && r.y0 > f.box[1] - 2 && r.y1 < f.box[3] + 2)).map((r) => {
      const [x0, y0, x1, y1] = box([r.x0, r.y0, r.x1, r.y1]);
      return { x0, y0, x1, y1, width: r.width, ...(r.color ? { color: r.color } : {}) };
    }),
    fills: c.fills.map((f): AreaFill => ({ box: box(f.box), color: f.color })),
    figures: drawn.figures.map((f) => ({ ...f, box: box(f.box) })),
    stamps: drawn.stamps.map((f) => ({ ...f, box: box(f.box) })),
  });
}

const TURN_BACK: Record<Rotation, Rotation> = { 0: 0, 90: 270, 180: 180, 270: 90 };

function boxIn(m: Matrix, b: Bounds): Bounds {
  const [ax, ay] = apply(m, b[0], b[1]);
  const [bx, by] = apply(m, b[2], b[3]);
  return [Math.min(ax, bx), Math.min(ay, by), Math.max(ax, bx), Math.max(ay, by)];
}

/** Clockwise turn of a page of `w`×`h` px. */
const turn = (r: Rotation, w: number, h: number): Matrix => (r === 90 ? [0, 1, -1, 0, h, 0] : r === 180 ? [-1, 0, 0, -1, w, h] : r === 270 ? [0, -1, 1, 0, 0, w] : IDENTITY);
