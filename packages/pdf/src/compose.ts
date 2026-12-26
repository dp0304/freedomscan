/**
 * `@freedomscan/pdf/compose` — one PDF out of page pictures and pages of other PDFs.
 *
 * - The pixels of a JPEG go in untouched and, with a file sink, never pass through memory. What the
 *   photo says beside them (place, time, owner) stays behind.
 * - Pages of a PDF stay what they are (text, vectors); they can be turned, get pictures on top
 *   (signature, watermark, notes) and an invisible text layer. The first source is edited in place,
 *   so its bookmarks, links and form fields survive.
 * - Everything a page needs is asked for when its turn comes, so a hundred pages cost no more
 *   memory than one.
 */
import { PDFName, PDFPage, PDFRawStream, degrees, type PDFDocument, type PDFRef } from "@cantoo/pdf-lib";
import type { Box, DocumentMeta } from "@freedomscan/schema";
import { zlibSync } from "fflate";
import type { PdfBytes, TextLayerWord } from "./types.ts";
import { PdfError, invalidArg } from "./errors.ts";
import { MAX_PAGE_PT, drawImageXObject } from "./create.ts";
import { PageCanvas } from "./draw.ts";
import { boxToDisplayRect, normalizeRotation, pageFrame } from "./geometry.ts";
import { embedImage } from "./image/pdf-image.ts";
import { bareJpeg, orientationSwaps, parseJpeg } from "./image/sniff.ts";
import { applyDocumentMeta } from "./meta.ts";
import { createPdf, loadPdf } from "./pdf.ts";
import { TextLayerWriter, placeWords } from "./textlayer.ts";
import { dropExtras, dropPages, duplicatePage, importPages, setPageOrder } from "./toolbox/page-tree.ts";
import { FileStream, memorySink, writePdf, type PdfSink } from "./write.ts";

export { memorySink, type PdfSink } from "./write.ts";

export type PageImageSource =
  /** JPEG or PNG. */
  | { bytes: Uint8Array }
  /** A JPEG that stays in its file: `head` is its start, up to and including the size marker. */
  | { file: string; size: number; /** Better all of it: only then nothing that hangs on behind the picture comes along. */ head: Uint8Array };

/** A picture on top of a page. */
export interface PageStamp {
  /** Stamps with the same key are the same picture and stored once (a watermark on every page). */
  key?: string;
  width: number;
  height: number;
  /** RGBA, not premultiplied. */
  data: Uint8ClampedArray | Uint8Array;
  /** Place on the page as it is shown, fractions with the origin at the top left. */
  box: Box;
  /** Like a marker: paper and text below stay visible. */
  multiply?: boolean;
}

export interface ComposeImagePage {
  image: () => PageImageSource | Promise<PageImageSource>;
  /** Pictures with the same key are stored once. */
  imageKey?: string;
  /** Upright pixels and their density: the size of the page. */
  width: number;
  height: number;
  dpi: number;
  words?: () => TextLayerWord[] | Promise<TextLayerWord[]>;
}

export interface ComposePdfPage {
  /** 0-based page of `sources[source]`. */
  copy: number;
  source?: number;
  /** Turn it further, clockwise. */
  rotate?: number;
  stamps?: () => PageStamp[] | Promise<PageStamp[]>;
  /** Words to add as an invisible text layer (a scanned page that was read). */
  words?: () => TextLayerWord[] | Promise<TextLayerWord[]>;
}

export interface ComposeInput {
  pages: (ComposeImagePage | ComposePdfPage)[];
  /** Read when needed, in order; each only once. */
  sources?: (() => PdfBytes | Promise<PdfBytes>)[];
  title?: string;
  language?: string;
  /** Embedded as document.json. */
  meta?: DocumentMeta;
  /**
   * Of the sources nothing but the pages and what is seen on them: no attached files, form data,
   * scripts or notes of other programs. For a file of which something was blackened or left out:
   * an e-invoice, say, carries all its numbers a second time as an attachment.
   */
  pagesOnly?: boolean;
}

export interface ComposeOptions {
  onProgress?: (fraction: number) => void;
  /** Called between pages; throw to stop (cancelled). */
  checkpoint?: () => void | Promise<void>;
  /** zlib; the browser's own `CompressionStream` is much faster than the built-in one. */
  deflate?: (bytes: Uint8Array) => Uint8Array | Promise<Uint8Array>;
}

const N = (s: string) => PDFName.of(s);

/** A JPEG as an image object whose bytes stay in the file. */
function jpegFromFile(doc: PDFDocument, src: { file: string; size: number; head: Uint8Array }): { ref: PDFRef; orientation: number; swap: boolean } {
  const info = parseJpeg(src.head);
  if (!info) throw new PdfError("unsupported_image", "Could not read the JPEG header (is the file a JPEG?)");
  const { width, height, components, orientation } = info;
  const dict = doc.context.obj({
    Type: "XObject",
    Subtype: "Image",
    Width: width,
    Height: height,
    BitsPerComponent: 8,
    ColorSpace: components === 1 ? "DeviceGray" : components === 4 ? "DeviceCMYK" : "DeviceRGB",
    Filter: "DCTDecode",
    // CMYK pictures are stored inverted by the programs that write them.
    ...(components === 4 ? { Decode: [1, 0, 1, 0, 1, 0, 1, 0] } : {}),
  });
  return { ref: doc.context.register(new FileStream(dict, src.file, src.size, bareJpeg(src.head, src.size))), orientation, swap: orientationSwaps(orientation) };
}

/** RGBA → colour picture with a soft mask. */
async function embedStamp(doc: PDFDocument, s: PageStamp, deflate: NonNullable<ComposeOptions["deflate"]>): Promise<PDFRef> {
  const n = s.width * s.height;
  if (s.data.length < n * 4) throw invalidArg("A stamp has fewer pixels than its size says");
  // Viewers scale colour and mask separately, so the colour of clear pixels shows at the edges:
  // give them the mean colour of what is drawn.
  let r = 0, g = 0, b = 0, weight = 0;
  for (let i = 0; i < n * 4; i += 4) {
    const a = s.data[i + 3]!;
    if (a === 0) continue;
    r += s.data[i]! * a;
    g += s.data[i + 1]! * a;
    b += s.data[i + 2]! * a;
    weight += a;
  }
  const mean = weight === 0 ? [0, 0, 0] : [r / weight, g / weight, b / weight].map(Math.round);
  const rgb = new Uint8Array(n * 3);
  const alpha = new Uint8Array(n);
  for (let i = 0, p = 0; i < n; i++, p += 4) {
    const a = (alpha[i] = s.data[p + 3]!);
    const at = i * 3;
    rgb[at] = a ? s.data[p]! : mean[0]!;
    rgb[at + 1] = a ? s.data[p + 1]! : mean[1]!;
    rgb[at + 2] = a ? s.data[p + 2]! : mean[2]!;
  }
  const ctx = doc.context;
  const image = async (bytes: Uint8Array, space: string) =>
    PDFRawStream.of(
      ctx.obj({ Type: "XObject", Subtype: "Image", Width: s.width, Height: s.height, BitsPerComponent: 8, ColorSpace: space, Filter: "FlateDecode" }),
      await deflate(bytes),
    );
  const mask = ctx.register(await image(alpha, "DeviceGray"));
  const colour = await image(rgb, "DeviceRGB");
  colour.dict.set(N("SMask"), mask);
  return ctx.register(colour);
}

const isCopy = (p: ComposeImagePage | ComposePdfPage): p is ComposePdfPage => "copy" in p;

/** Build the PDF and write it to `sink`. */
export async function composePdf(input: ComposeInput, sink: PdfSink, opts: ComposeOptions = {}): Promise<{ bytes: number }> {
  const { pages, sources = [] } = input;
  if (pages.length === 0) throw invalidArg("A PDF needs at least one page");
  const deflate = opts.deflate ?? ((b: Uint8Array) => zlibSync(b, { level: 6 }));
  const pause = async () => {
    await opts.checkpoint?.();
  };

  /** Pages wanted of each source, in the order they are needed. */
  const wanted = sources.map((_, s) => pages.filter((p): p is ComposePdfPage => isCopy(p) && (p.source ?? 0) === s).map((p) => p.copy));
  for (const p of pages) if (isCopy(p) && !sources[p.source ?? 0]) throw invalidArg(`There is no source ${p.source ?? 0}`);

  const base = wanted.findIndex((w) => w.length > 0);
  const doc = base < 0 ? await createPdf() : await loadPdf(await sources[base]!(), { fast: true });
  /** The source's pages in this document, in the order of `wanted`. */
  const taken: PDFPage[][] = [];
  if (base >= 0) {
    const own = doc.getPages();
    const used = new Set(wanted[base]);
    for (const i of used) {
      if (!own[i]) throw new PdfError("page_out_of_range", `Page ${i + 1} does not exist (this PDF has ${own.length} pages)`, { page: i + 1, pageCount: own.length });
    }
    const first = new Set<number>();
    taken[base] = wanted[base]!.map((i) => {
      if (first.has(i)) return duplicatePage(doc, own[i]!);
      first.add(i);
      return own[i]!;
    });
    dropPages(doc, new Set(own.map((_, i) => i).filter((i) => !used.has(i))));
    // They count the pages of the old order.
    doc.catalog.delete(N("PageLabels"));
  }
  for (const [s, list] of wanted.entries()) {
    if (s === base || list.length === 0) continue;
    await pause();
    taken[s] = importPages(doc, await loadPdf(await sources[s]!(), { fast: true }), list);
  }

  // Pages first, in their final order, then what goes on them.
  const next = sources.map(() => 0);
  const order = pages.map((p) => {
    if (!isCopy(p)) return PDFPage.create(doc);
    const s = p.source ?? 0;
    return taken[s]![next[s]!++]!;
  });
  setPageOrder(doc, order);
  if (input.pagesOnly) dropExtras(doc);

  const text = new TextLayerWriter(doc);
  const images = new Map<string, { ref: PDFRef; orientation: number; swap: boolean }>();
  const stamps = new Map<string, PDFRef>();
  const share = 0.4; // of the progress; the rest is writing

  for (const [i, spec] of pages.entries()) {
    await pause();
    const page = order[i]!;
    if (isCopy(spec)) {
      if (spec.rotate) page.setRotation(degrees(normalizeRotation(page.getRotation().angle + spec.rotate)));
      const list = (await spec.stamps?.()) ?? [];
      if (list.length > 0) {
        const canvas = new PageCanvas(doc, page);
        for (const s of list) {
          let ref = s.key === undefined ? undefined : stamps.get(s.key);
          ref ??= await embedStamp(doc, s, deflate);
          if (s.key !== undefined) stamps.set(s.key, ref);
          const r = boxToDisplayRect(canvas.frame, s.box);
          if (s.multiply) canvas.push("q", canvas.gs({ blend: "Multiply" }));
          canvas.image(ref, [r.x1 - r.x0, 0, 0, r.y1 - r.y0, r.x0, r.y0]);
          if (s.multiply) canvas.push("Q");
        }
        canvas.commit();
      }
      const words = (await spec.words?.()) ?? [];
      if (words.length > 0) {
        const frame = pageFrame(page);
        text.addToPage(page, placeWords(words, { x0: 0, y0: 0, x1: frame.width, y1: frame.height }), frame.crop, frame.displayToUser);
      }
    } else {
      let img = spec.imageKey === undefined ? undefined : images.get(spec.imageKey);
      if (!img) {
        const src = await spec.image();
        if ("file" in src) img = jpegFromFile(doc, src);
        else {
          const e = await embedImage(doc, { bytes: src.bytes, mimeType: "image/jpeg", width: spec.width, height: spec.height });
          img = { ref: e.ref, orientation: e.orientation, swap: orientationSwaps(e.orientation) };
        }
        if (spec.imageKey !== undefined) images.set(spec.imageKey, img);
      }
      let w = (spec.width / spec.dpi) * 72;
      let h = (spec.height / spec.dpi) * 72;
      if (!(w > 0 && h > 0)) throw invalidArg(`Page ${i + 1} has no size`);
      const k = Math.max(1, Math.max(w, h) / MAX_PAGE_PT);
      w /= k;
      h /= k;
      const rect = { x0: 0, y0: 0, x1: w, y1: h };
      page.setSize(w, h);
      drawImageXObject(doc, page, img.ref, rect, img.orientation);
      const words = (await spec.words?.()) ?? [];
      if (words.length > 0) text.addToPage(page, placeWords(words, rect), rect);
    }
    opts.onProgress?.((share * (i + 1)) / pages.length);
  }
  text.finish();

  if (input.title) doc.setTitle(input.title, { showInWindowTitleBar: true });
  if (input.language) doc.setLanguage(input.language);
  if (input.meta) await applyDocumentMeta(doc, input.meta);
  await pause();
  return { bytes: await writePdf(doc, sink, { onProgress: (f) => opts.onProgress?.(share + (1 - share) * f) }) };
}

/** `composePdf` into memory. */
export async function composePdfBytes(input: ComposeInput, opts: ComposeOptions & { readFile?: (file: string) => Uint8Array | Promise<Uint8Array> } = {}): Promise<PdfBytes> {
  const sink = memorySink(opts.readFile);
  await composePdf(input, sink, opts);
  return sink.bytes();
}
