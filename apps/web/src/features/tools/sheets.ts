/**
 * Photos and PDFs on the bench, page by page, the page in view first: files are opened, pages drawn, and those that
 * are only a picture are read here. What becomes of a page that was read is up to the tool (translate.ts, finance.ts).
 * Every kind of work goes on in a lane of its own, so the next page is read while this one is worked on.
 *
 * Nothing is fetched before somebody agreed to its size (`agree`).
 */
import type { DocPage } from "@freedomscan/ocr";
import type { PDFDocumentProxy } from "pdfjs-dist";
import { canvasToBlob } from "../../lib/codec.ts";
import type { OpenDocument } from "../../lib/read/document.ts";
import { prepareReader, readerState, type ReaderState } from "../../lib/read/reader.ts";
import type { PdfSource } from "./common.tsx";

export interface Picture {
  blob: Blob;
  width: number;
  height: number;
  dpi: number;
}

/** `R`: what the tool keeps of a page that was read. */
export interface Sheet<R> {
  key: string;
  source: File | { pdf: PdfSource; page: number };
  /** The page itself, cut out of its photo or drawn from its PDF. */
  picture: Picture | null;
  /** Only a picture, so it takes text recognition; null: not known yet. */
  scan: boolean | null;
  read: R | null;
  failed: boolean;
}

export interface SheetWork<S> {
  sheets: readonly S[];
  reader: ReaderState | null;
  /** What was agreed to. */
  agreed: { reader: boolean };
  /** `what`: "reader", or something of the tool's own. */
  fetching: { what: string; done: number } | null;
  /** Why a download failed. */
  broken: unknown;
  /** 0..1 of what is being done to a page, by its key. */
  at: Readonly<Record<string, number>>;
}

/** The start of a tool's own state. */
export const emptyWork = { reader: null, fetching: null, broken: null, at: {} } as const;

let seq = 0;
export const newSheet = (source: Sheet<never>["source"]): Sheet<never> => ({ key: `sheet-${++seq}`, source, picture: null, scan: source instanceof File ? true : null, read: null, failed: false });
/** A sheet for every page of the files, then one for every photo. */
export const sheetsOf = (sources: readonly PdfSource[], photos: readonly File[]): Sheet<never>[] => [...sources.flatMap((pdf) => Array.from({ length: pdf.pages }, (_, i) => newSheet({ pdf, page: i + 1 }))), ...photos.map(newSheet)];

/** Dots per inch of a page that is drawn. Scans have no more in them than their pixels. */
const DPI = 200;
/** Longest side of a picture of a page. */
const MAX_SIDE = 3200;

const isAbort = (e: unknown): boolean => (e as Error | null)?.name === "AbortError";

export interface Job {
  key: string;
  work: (signal: AbortSignal) => Promise<void>;
  /** Default: the page with this key failed. */
  failed?: (e: unknown) => void;
}
/** What a lane does with a download: `what` shows on the screen, `after` is what is here then. */
interface Download<W> {
  what: string;
  work: (opts: { signal: AbortSignal; onProgress: (done: number) => void }) => Promise<void>;
  after: () => Promise<Partial<W> | Partial<SheetWork<never>>>;
}

/** The work itself, outside of the screen that shows it. */
export abstract class Sheets<R, S extends Sheet<R>, W extends SheetWork<S>> {
  protected state: W;
  /** Index of the page that is looked at. */
  protected front = 0;
  protected readonly busy = new Map<string, { key: string; stop: AbortController }>();
  private readonly listeners = new Set<() => void>();
  private readonly docs = new Map<PdfSource, OpenDocument>();
  private readonly drawings = new Map<PdfSource, Promise<PDFDocumentProxy>>();
  /** Pages that are being drawn: for the screen and for the work. */
  private readonly drawn = new Map<string, Promise<Picture>>();
  private open = false;

  /** Besides "open", "fetch", "draw" and "read", in the order they are looked at. */
  protected abstract readonly lanes: readonly string[];
  /** What the tool keeps of a page. */
  protected abstract understood(layout: DocPage): R | Promise<R>;
  /** The next job of one of the tool's own lanes. */
  protected abstract job(lane: string): Job | null;

  constructor(state: W) {
    this.state = state;
  }

  readonly get = (): W => this.state;
  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };

  start(): void {
    this.open = true;
    void readerState().then((reader) => this.put({ reader }));
    this.wake();
  }
  stop(): void {
    this.open = false;
    for (const { stop } of this.busy.values()) stop.abort();
    for (const doc of this.docs.values()) void doc.close().catch(() => undefined);
    for (const doc of this.drawings.values()) void doc.then((d) => d.loadingTask.destroy()).catch(() => undefined);
    this.docs.clear();
    this.drawings.clear();
  }

  /** Another page comes into view: it is read next. */
  look(front: number): void {
    if (front === this.front) return;
    this.front = front;
    const sheet = this.state.sheets[front];
    const reading = this.busy.get("read");
    if (reading && sheet && reading.key !== sheet.key && !sheet.read && sheet.scan) reading.stop.abort();
    this.wake();
  }
  /** Ends the download; the question comes back. */
  decline(): void {
    this.busy.get("fetch")?.stop.abort();
    this.put({ agreed: { ...this.state.agreed, reader: false }, broken: null });
  }
  /** Once more: the download, and the pages that failed. */
  retry(): void {
    this.put({ broken: null, sheets: this.state.sheets.map((s) => (s.failed ? { ...s, failed: false } : s)) });
  }

  // ------------------------------------------------------------------------------------------ state
  protected put(part: Partial<W> | Partial<SheetWork<S>>): void {
    this.state = { ...this.state, ...part };
    for (const l of this.listeners) l();
    this.wake();
  }
  protected change(key: string, part: Partial<Sheet<R>> | ((s: S) => Partial<S>)): void {
    this.put({ sheets: this.state.sheets.map((s) => (s.key === key ? { ...s, ...(typeof part === "function" ? part(s) : part) } : s)) });
  }
  /** Pages are read once more: a reader has come that gets more out of them. */
  protected again(pages: readonly S[], reset: Partial<S>): void {
    const from = new Set(pages.map((s) => (s.source instanceof File ? s.source : s.key)));
    const once = new Set<File>();
    this.put({
      sheets: this.state.sheets.flatMap((s) => {
        if (!from.has(s.source instanceof File ? s.source : s.key)) return [s];
        if (s.source instanceof File) {
          // The photo of an open book was two pages: it is cut and read as one.
          if (once.has(s.source)) return [];
          once.add(s.source);
        }
        return [{ ...s, ...reset, read: null }];
      }),
    });
  }
  protected progress(key: string): (done: number) => void {
    return (done) => {
      const before = this.state.at[key] ?? 0;
      // Every step is a drawing of the screen.
      if (done >= 1 || done < before || done - before >= 0.02) this.put({ at: { ...this.state.at, [key]: done } });
    };
  }
  /** The page in view, those after it, those before it. */
  protected turn(): S[] {
    const { sheets } = this.state;
    return [...sheets.slice(this.front), ...sheets.slice(0, this.front)];
  }

  // ------------------------------------------------------------------------------------------ lanes
  private waking = false;
  protected wake(): void {
    if (this.waking) return;
    this.waking = true;
    queueMicrotask(() => {
      this.waking = false;
      if (!this.open) return;
      for (const lane of ["open", "fetch", "draw", "read", ...this.lanes]) this.run(lane);
    });
  }
  /** One thing at a time in every lane; what is next is asked for when it is done. */
  private run(lane: string): void {
    if (this.busy.has(lane)) return;
    const job = this.next(lane);
    if (!job) return;
    const stop = new AbortController();
    this.busy.set(lane, { key: job.key, stop });
    const failed = job.failed ?? (() => this.change(job.key, { failed: true }));
    void job
      .work(stop.signal)
      .catch((e: unknown) => {
        if (stop.signal.aborted || isAbort(e)) return;
        if (import.meta.env.DEV) console.warn(e);
        failed(e);
      })
      .finally(() => {
        this.busy.delete(lane);
        const { [job.key]: _, ...at } = this.state.at;
        if (_ !== undefined && this.open) this.put({ at });
        else this.wake();
      });
  }

  private next(lane: string): Job | null {
    const { reader } = this.state;
    if (lane === "open") {
      const s = this.turn().find((x) => !(x.source instanceof File) && x.scan === null && !x.failed);
      if (!s) return null;
      const { pdf } = s.source as { pdf: PdfSource };
      return { key: s.key, work: (signal) => this.openPdf(pdf, signal), failed: () => this.failAll(pdf) };
    }
    if (lane === "draw") {
      const s = this.turn()[0];
      return s && !s.picture && !s.failed && !(s.source instanceof File) ? { key: s.key, work: () => this.pictureOf(s).then(() => undefined) } : null;
    }
    if (lane === "read") {
      const s = this.turn().find((x) => x.scan && !x.read && !x.failed);
      if (!s || !reader || reader.kind === "missing") return null;
      // A browser that can't read says so page by page: those with text of their own are worked on all the same.
      return { key: s.key, work: reader.kind === "none" ? () => Promise.reject(new Error("no text recognition here")) : (signal) => this.read(s, signal) };
    }
    if (lane === "fetch") return this.state.broken === null ? this.fetch() : null;
    return this.job(lane);
  }
  private failAll(pdf: PdfSource): void {
    this.put({ sheets: this.state.sheets.map((s) => (!(s.source instanceof File) && s.source.pdf === pdf ? { ...s, failed: true } : s)) });
  }

  // -------------------------------------------------------------------------------------- downloads
  /** Bytes of the text recognition, when pages wait for it; 0: it is here, or nobody needs it. */
  protected lacksReader(): number {
    return readerBytes(this.state);
  }
  /** What is fetched next; a tool with networks of its own adds them. */
  protected fetch(): Job | null {
    return this.lacksReader() && this.state.agreed.reader ? this.download({ what: "reader", work: prepareReader, after: async () => ({ reader: await readerState() }) }) : null;
  }
  protected download({ what, work, after }: Download<W>): Job {
    const show = (fetching: SheetWork<S>["fetching"]) => this.put({ fetching });
    return {
      key: what,
      failed: (e) => this.put({ broken: e ?? new Error("download failed"), fetching: null }),
      work: async (signal) => {
        show({ what, done: 0 });
        try {
          await work({
            signal,
            onProgress: (done) => {
              const f = this.state.fetching;
              if (f?.what !== what || done >= 1 || done - f.done >= 0.005) show({ what, done });
            },
          });
          this.put(await after());
        } finally {
          show(null);
        }
      },
    };
  }

  // ------------------------------------------------------------------------------------------- jobs
  private async openPdf(pdf: PdfSource, signal: AbortSignal): Promise<void> {
    const { openDocument } = await import("../../lib/read/document.ts");
    const doc = this.docs.get(pdf) ?? (await openDocument(pdf.bytes, signal));
    if (!this.open) return doc.close();
    this.docs.set(pdf, doc);
    // A statement of a hundred pages is there at once: the screen gets it in a few pieces, the first page first.
    let ready = new Map<string, Partial<Sheet<R>>>();
    let shown = 0;
    const show = () => {
      const now = ready;
      ready = new Map();
      shown = performance.now();
      if (now.size) this.put({ sheets: this.state.sheets.map((s) => (now.has(s.key) ? { ...s, ...now.get(s.key) } : s)) });
    };
    for (const s of this.state.sheets) {
      if (s.source instanceof File || s.source.pdf !== pdf || s.read) continue;
      const n = s.source.page;
      const layout = doc.document.pages[n - 1];
      ready.set(s.key, !layout ? { failed: true } : doc.unread.includes(n) ? { scan: true } : { scan: false, read: await this.understood(layout) });
      if (performance.now() - shown > 150) show();
      if (signal.aborted) break;
    }
    show();
    signal.throwIfAborted();
  }

  /** A page as it came, drawn if it wasn't yet. */
  pictureOf(s: S): Promise<Picture> {
    const now = this.state.sheets.find((x) => x.key === s.key);
    if (now?.picture) return Promise.resolve(now.picture);
    let picture = this.drawn.get(s.key);
    if (!picture) this.drawn.set(s.key, (picture = this.drawPage(s).finally(() => this.drawn.delete(s.key))));
    return picture;
  }
  private async drawPage(s: S): Promise<Picture> {
    const { pdf, page } = s.source as { pdf: PdfSource; page: number };
    const { openPdf, renderPageToCanvas } = await import("../../lib/pdfjs.ts");
    let doc = this.drawings.get(pdf);
    if (!doc) this.drawings.set(pdf, (doc = openPdf(pdf.bytes)));
    const size = (await (await doc).getPage(page)).getViewport({ scale: 1 });
    const scale = Math.min(DPI / 72, (MAX_SIDE - 1) / Math.max(size.width, size.height));
    const { canvas } = await renderPageToCanvas(await doc, page, scale, undefined, { whole: true });
    const { width, height } = canvas;
    const picture = { blob: await canvasToBlob(canvas, "image/jpeg", 0.93), width, height, dpi: (width / size.width) * 72 };
    canvas.width = canvas.height = 0;
    this.change(s.key, { picture });
    return picture;
  }

  private async read(s: S, signal: AbortSignal): Promise<void> {
    const onProgress = this.progress(s.key);
    if (!(s.source instanceof File)) {
      const doc = this.docs.get(s.source.pdf);
      if (!doc) return this.change(s.key, { scan: null });
      const read = await this.understood(await doc.readPage(s.source.page, { signal, onProgress }));
      return this.change(s.key, { read });
    }
    const { photoPages } = await import("../upload/ingest.ts");
    const pages = await photoPages(s.source, { cleanup: true, look: "no_shadow", read: async () => ({ signal, onProgress }) });
    signal.throwIfAborted();
    const sheets = await Promise.all(
      pages.map(async ({ bytes, width, height, dpi, read }, i): Promise<S> => {
        const page = { ...s, ...(i ? { key: newSheet(s.source).key } : {}), picture: { blob: new Blob([bytes as BlobPart], { type: "image/jpeg" }), width, height, dpi } };
        return read ? { ...page, read: await this.understood(read) } : { ...page, failed: true };
      }),
    );
    // The photo of an open book has two pages.
    this.put({ sheets: this.state.sheets.flatMap((x) => (x.key === s.key ? sheets : [x])) });
  }
}

/** Bytes of the text recognition, when pages wait for it. */
export const readerBytes = ({ sheets, reader }: Pick<SheetWork<Sheet<unknown>>, "sheets" | "reader">): number => (reader?.kind === "missing" && sheets.some((s) => s.scan && !s.read && !s.failed) ? reader.bytes : 0);
