/**
 * Pages that things are taken off (消除). The page in view is there twice, at full size: on the canvas
 * people look at, and in the scan engine, which finds the ink they mean. What a mark changed is kept as
 * two pieces of the page, before and after it: undo, redo and comparing only lay them down again, and a
 * page that is turned back to gets them once more.
 */
import type { Rect, RgbaImage } from "@freedomscan/imaging";
import type { TextLayerWord } from "@freedomscan/pdf";
import { blobToBytes, canvasToBlob, imageFileToJpeg } from "../../lib/codec.ts";
import { releaseScans, scan, ScanCallError, scanKey } from "../../lib/scan/client.ts";
import { pageDpi } from "../../lib/scan/helpers.ts";
import type { Erased, EraseMark } from "../../lib/scan/pictures.ts";
import type { PdfSource } from "./common.tsx";
import { context, PAGE_SIDE, PagePainter, pageSources, type PageSource } from "./pagePictures.ts";

const QUALITY = 0.92;

/** A page as it is saved. */
export interface FinishedPage {
  /** What was gone from it by then. */
  of: readonly Erased[];
  bytes: Uint8Array;
  mimeType: "image/jpeg" | "image/png";
  width: number;
  height: number;
  dpi: number;
  /** Words of a PDF's page that are still on it. */
  words: TextLayerWord[];
}

export interface ErasePage {
  source: PageSource;
  /** What went, one after the other. */
  gone: readonly Erased[];
  /** What "redo" takes away again, the next one last. */
  undone: readonly Erased[];
  finished?: FinishedPage;
}

export interface EraseState {
  pages: readonly ErasePage[];
  /** The page in view. */
  at: number;
  /** Where it is drawn. The page before stays until this one is ready; null: none was ready yet. */
  canvas: HTMLCanvasElement | null;
  opening: boolean;
  failed: boolean;
  /** Marks whose ink is still on the page. */
  marks: readonly EraseMark[];
  /** The last mark hit nothing. */
  missed: boolean;
}

export const erasePages = (sources: readonly PdfSource[], photos: readonly File[]): ErasePage[] => pageSources(sources, photos).map((source) => ({ source, gone: [], undone: [] }));

const lay = (canvas: HTMLCanvasElement, { x, y }: Erased, image: RgbaImage) => context(canvas).putImageData(new ImageData(image.data as Uint8ClampedArray<ArrayBuffer>, image.width, image.height), x, y);

export class EraseDesk {
  private state: EraseState;
  private readonly heard = new Set<() => void>();
  private readonly key = scanKey("erase");
  /** Whatever needs the engine or the canvas happens one after the other. */
  private tail: Promise<void> = Promise.resolve();
  private readonly painter = new PagePainter();
  /** The page that is on the canvas, and its pixels per inch. */
  private drawn = -1;
  private dpi = 0;
  /** Counts what somebody wanted to see: only the last page is opened. */
  private turn = 0;

  constructor(pages: readonly ErasePage[]) {
    this.state = { pages, at: 0, canvas: null, opening: true, failed: false, marks: [], missed: false };
  }

  readonly subscribe = (listener: () => void): (() => void) => {
    this.heard.add(listener);
    return () => this.heard.delete(listener);
  };
  readonly get = (): EraseState => this.state;

  private put(part: Partial<EraseState>): void {
    this.state = { ...this.state, ...part };
    for (const listener of this.heard) listener();
  }
  private change(index: number, part: Partial<ErasePage>): void {
    this.put({ pages: this.state.pages.map((p, i) => (i === index ? { ...p, ...part } : p)) });
  }
  private queue(work: () => Promise<void>): Promise<void> {
    const mine = this.tail.then(work);
    this.tail = mine.catch(() => undefined);
    return mine;
  }

  /** Turns to a page; what was begun on the one before is finished first. */
  show(at: number): void {
    const turn = ++this.turn;
    this.put({ at, opening: true, failed: false, missed: false });
    this.queue(async () => {
      if (turn !== this.turn) return;
      await this.keep();
      const { canvas, dpi } = await this.painter.draw(this.state.pages[at]!.source);
      if (turn !== this.turn) return;
      for (const piece of this.state.pages[at]!.gone) lay(canvas, piece, piece.after);
      await this.hand(canvas);
      [this.drawn, this.dpi] = [at, dpi];
      this.put({ canvas, opening: false });
    }).catch((e: unknown) => {
      if (import.meta.env.DEV) console.warn(e);
      if (turn === this.turn) this.put({ opening: false, failed: true });
    });
  }

  mark(mark: EraseMark): void {
    this.put({ marks: [...this.state.marks, mark], missed: false });
    let piece: Erased | null = null;
    void this.queue(async () => {
      piece = await this.erase(mark);
      const { canvas, pages } = this.state;
      const page = pages[this.drawn];
      if (!piece || !canvas || !page) return;
      lay(canvas, piece, piece.after);
      this.change(this.drawn, { gone: [...page.gone, piece], undone: [] });
    })
      .catch((e: unknown) => void (import.meta.env.DEV && console.warn(e)))
      .finally(() => this.put({ marks: this.state.marks.filter((m) => m !== mark), missed: !piece }));
  }

  undo(): void {
    void this.queue(async () => {
      const page = this.state.pages[this.drawn];
      const last = page?.gone.at(-1);
      if (!page || !last) return;
      this.change(this.drawn, { gone: page.gone.slice(0, -1), undone: [...page.undone, last] });
      await this.lay(last, last.before);
    });
  }

  redo(): void {
    void this.queue(async () => {
      const page = this.state.pages[this.drawn];
      const next = page?.undone.at(-1);
      if (!page || !next) return;
      this.change(this.drawn, { gone: [...page.gone, next], undone: page.undone.slice(0, -1) });
      await this.lay(next, next.after);
    });
  }

  /** While it is on, the page is as it came. */
  compare(on: boolean): void {
    const { canvas, pages } = this.state;
    const gone = pages[this.drawn]?.gone;
    if (!canvas || !gone) return;
    if (on) for (const piece of [...gone].reverse()) lay(canvas, piece, piece.before);
    else for (const piece of gone) lay(canvas, piece, piece.after);
  }

  /** All pages as they are saved, once everything that was marked is gone. */
  async finish(): Promise<readonly ErasePage[]> {
    await this.queue(() => this.keep());
    return this.state.pages;
  }

  close(): void {
    this.turn++;
    releaseScans([this.key]);
    this.painter.close();
  }

  private async erase(mark: EraseMark): Promise<Erased | null> {
    try {
      return await scan("erase", { key: this.key, mark });
    } catch (e) {
      // The engine was started again and has forgotten the page: it gets it once more, as it is now.
      if (!(e instanceof ScanCallError) || !this.state.canvas) throw e;
      await this.hand(this.state.canvas);
      return scan("erase", { key: this.key, mark });
    }
  }

  private async lay(piece: Erased, image: RgbaImage): Promise<void> {
    if (this.state.canvas) lay(this.state.canvas, piece, image);
    await scan("erasePut", { key: this.key, x: piece.x, y: piece.y, image });
  }

  /** The engine gets the page as it is on the canvas. */
  private async hand(canvas: HTMLCanvasElement): Promise<void> {
    const { width, height } = canvas;
    await scan("eraseOpen", { key: this.key, image: { width, height, data: context(canvas).getImageData(0, 0, width, height).data } });
  }

  /** The page on the canvas as it is saved, when something went off it since the last time. */
  private async keep(): Promise<void> {
    const { canvas, pages } = this.state;
    const page = pages[this.drawn];
    if (!canvas || !page?.gone.length || page.finished?.of === page.gone) return;
    const mimeType = page.source instanceof File && page.source.type === "image/png" ? "image/png" : "image/jpeg";
    const { width, height } = canvas;
    const bytes = await blobToBytes(await canvasToBlob(canvas, mimeType, QUALITY));
    this.change(this.drawn, { finished: { of: page.gone, bytes, mimeType, width, height, dpi: this.dpi, words: await wordsLeft(page, canvas) } });
  }
}

/** The words of a PDF's page that are still to be read on it: one that was taken off must not be found by searching either. */
async function wordsLeft({ source, gone }: ErasePage, canvas: HTMLCanvasElement): Promise<TextLayerWord[]> {
  if (source instanceof File) return [];
  const { extractText } = await import("@freedomscan/pdf");
  const [text] = await extractText(source.pdf.bytes, { pages: [source.page] });
  const { width, height } = canvas;
  return (text?.words ?? []).filter(({ box: [x0, y0, x1, y1] }) => {
    const x = Math.floor(x0 * width);
    const y = Math.floor(y0 * height);
    const at = { x, y, width: Math.max(1, Math.ceil(x1 * width) - x), height: Math.max(1, Math.ceil(y1 * height) - y) };
    const pieces = gone.filter((g) => g.x < at.x + at.width && at.x < g.x + g.before.width && g.y < at.y + at.height && at.y < g.y + g.before.height);
    if (!pieces.length) return true;
    const now = context(canvas).getImageData(at.x, at.y, at.width, at.height);
    return inkLeft(asItWas(now, at, pieces), now) >= INK_LEFT;
  });
}

/** With less of its ink than this a word has gone. */
const INK_LEFT = 0.8;

/** A part of the page before those pieces went. */
export function asItWas(now: RgbaImage, at: Rect, pieces: readonly Erased[]): RgbaImage {
  const data = new Uint8ClampedArray(now.data);
  for (const { x, y, before } of [...pieces].reverse()) {
    const x0 = Math.max(x, at.x);
    const x1 = Math.min(x + before.width, at.x + at.width);
    for (let py = Math.max(y, at.y); py < Math.min(y + before.height, at.y + at.height); py++) {
      const from = ((py - y) * before.width + (x0 - x)) * 4;
      if (x1 > x0) data.set(before.data.subarray(from, from + (x1 - x0) * 4), ((py - at.y) * at.width + (x0 - at.x)) * 4);
    }
  }
  return { width: now.width, height: now.height, data };
}

/** How much of the ink that was there still is, 0…1. Ink is whatever stands out from most of the picture, dark on light or light on dark. */
export function inkLeft(was: RgbaImage, now: RgbaImage): number {
  const luma = (d: Uint8ClampedArray, i: number) => (d[i]! * 3 + d[i + 1]! * 6 + d[i + 2]!) / 10;
  const n = was.width * was.height;
  const seen = new Uint32Array(256);
  for (let i = 0; i < n; i++) seen[Math.round(luma(was.data, i * 4))]!++;
  let paper = 0;
  for (let sum = seen[0]!; sum < n / 2; sum += seen[++paper]!);
  let ink = 0;
  let same = 0;
  for (let i = 0; i < n; i++) {
    const before = luma(was.data, i * 4);
    if (Math.abs(before - paper) < 40) continue;
    ink++;
    if (Math.abs(luma(now.data, i * 4) - before) < 24) same++;
  }
  return ink ? same / ink : 0;
}

/** All pages as one PDF. Those that nothing went off are copied as they are; the others are pictures now, with the words that are still on them. */
export async function erasedPdf(pages: readonly ErasePage[], title: string): Promise<Uint8Array> {
  const { imagesToPdf, mergePdfs } = await import("@freedomscan/pdf");
  const parts: (Uint8Array | { pdf: Uint8Array; pages: number[] })[] = [];
  for (const { source, gone, finished } of pages) {
    if (gone.length && finished) {
      const { bytes, mimeType, width, height, dpi, words } = finished;
      parts.push(await imagesToPdf([{ image: { bytes, mimeType, width, height, dpi }, words }], { title }));
    } else if (source instanceof File) {
      const { bytes, width, height } = await imageFileToJpeg(source, PAGE_SIDE, QUALITY);
      parts.push(await imagesToPdf([{ image: { bytes, mimeType: "image/jpeg", width, height, dpi: pageDpi(width, height) } }], { title }));
    } else {
      const last = parts.at(-1);
      if (last && !(last instanceof Uint8Array) && last.pdf === source.pdf.bytes) last.pages.push(source.page);
      else parts.push({ pdf: source.pdf.bytes, pages: [source.page] });
    }
  }
  return parts.length === 1 && parts[0] instanceof Uint8Array ? parts[0] : mergePdfs(parts);
}
