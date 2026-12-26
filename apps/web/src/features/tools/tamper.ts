/**
 * P 圖檢測: photos and PDFs are looked through for signs of editing, the page in view first. What is
 * checked is what came in, not what is drawn of it, because every new encoding wipes the signs out: a
 * photo as a file, of a scanned PDF the very photos that lie in it, and the PDF as a file as well.
 */
import type { TamperReport } from "@freedomscan/imaging";
import type { PdfTraces } from "@freedomscan/pdf/traces";
import type { StoredPicture } from "@freedomscan/pdf/stored";
import type { Box } from "@freedomscan/schema";
import { storedPixels } from "../../lib/codec.ts";
import { scan } from "../../lib/scan/client.ts";
import type { PdfSource } from "./common.tsx";
import { context, PagePainter, type PageSource } from "./pagePictures.ts";
import { both, ofPdfPage, ofPicture, type PageReport, type Sign, type Turn } from "./tamperReport.ts";

/** A sign close up, with more of the page around it, and the place that looks the same. */
export interface Cuts {
  near: string;
  wide: string;
  twin?: string;
}

export interface CheckedPage {
  source: PageSource;
  report: PageReport | null;
  /** One for each sign. */
  cuts: readonly Cuts[];
  /** How strong the signs are, to lay over `box` of the page. */
  heat: { url: string; box: Box } | null;
  failed: boolean;
}

export interface TamperState {
  pages: readonly CheckedPage[];
  /** The page people want to see, the picture of the one that is shown, and which that is. */
  at: number;
  canvas: HTMLCanvasElement | null;
  drawn: number;
  failed: boolean;
  /** The page that is being checked. */
  working: number | null;
  /** 0…1: of a PDF as a file, before its pages. */
  reading: number;
  stopped: boolean;
}

const pause = () => new Promise<void>((done) => setTimeout(done));

export class TamperDesk {
  private state: TamperState;
  private readonly heard = new Set<() => void>();
  private readonly painter = new PagePainter();
  private readonly traces = new Map<PdfSource, Promise<PdfTraces>>();
  private readonly photos = new Map<PdfSource, Promise<Map<number, StoredPicture | null>>>();
  private stopper: AbortController | null = null;
  private turn = 0;

  constructor(sources: readonly PageSource[]) {
    this.state = { pages: sources.map((source) => ({ source, report: null, cuts: [], heat: null, failed: false })), at: 0, canvas: null, drawn: -1, failed: false, working: null, reading: 0, stopped: false };
  }

  readonly subscribe = (listener: () => void): (() => void) => {
    this.heard.add(listener);
    return () => this.heard.delete(listener);
  };
  readonly get = (): TamperState => this.state;
  private put(part: Partial<TamperState>): void {
    this.state = { ...this.state, ...part };
    for (const listener of this.heard) listener();
  }

  show(at: number): void {
    const turn = ++this.turn;
    this.put({ at, failed: false });
    this.painter.draw(this.state.pages[at]!.source).then(
      ({ canvas }) => turn === this.turn && this.put({ canvas, drawn: at }),
      (e: unknown) => {
        if (import.meta.env.DEV) console.warn(e);
        if (turn === this.turn) this.put({ canvas: null, drawn: -1, failed: true });
      },
    );
  }

  /** Checks what has not been checked yet, and once more what failed. */
  start(): void {
    this.stopper?.abort();
    const { signal } = (this.stopper = new AbortController());
    this.put({ stopped: false, pages: this.state.pages.map((p) => (p.failed ? { ...p, failed: false } : p)) });
    void (async () => {
      for (let next = this.next(); next >= 0; next = this.next()) {
        this.put({ working: next });
        const found = await this.check(next, signal).catch((e: unknown) => {
          if (import.meta.env.DEV && !signal.aborted) console.warn(e);
          return { failed: true };
        });
        if (signal.aborted) return;
        this.put({ pages: this.state.pages.map((p, i) => (i === next ? { ...p, ...found } : p)) });
      }
      this.put({ working: null });
    })();
  }

  stop(): void {
    this.stopper?.abort();
    this.put({ working: null, stopped: true });
  }

  close(): void {
    this.turn++;
    this.stopper?.abort();
    this.painter.close();
  }

  /** A page for the marked copy. */
  async picture(at: number, side: number): Promise<HTMLCanvasElement> {
    return (await this.painter.draw(this.state.pages[at]!.source, side)).canvas;
  }

  /** The page in view, then those after it, then the rest. */
  private next(): number {
    const { pages, at } = this.state;
    const left = (p: CheckedPage) => !p.report && !p.failed;
    const after = pages.findIndex((p, i) => i >= at && left(p));
    return after >= 0 ? after : pages.findIndex(left);
  }

  private async check(index: number, signal: AbortSignal): Promise<Partial<CheckedPage>> {
    const { source } = this.state.pages[index]!;
    const { report, map, turn, box } = source instanceof File ? await this.photo(source) : await this.page(source.pdf, source.page, signal);
    if (!report.signs.length) return { report };
    const { canvas, drawn } = this.state;
    const page = drawn === index && canvas ? canvas : await this.picture(index, CUT_FROM);
    return { report, cuts: report.signs.map((s) => cutsOf(page, s)), heat: map && map.data.some((v) => v > 0) ? { url: heatPicture(map, turn), box } : null };
  }

  private async photo(file: File): Promise<Found> {
    const [image, bytes] = await Promise.all([storedPixels(file), file.arrayBuffer()]);
    const { width, height } = image;
    const found = await scan("tamper", { image, file: new Uint8Array(bytes) }, { transfer: [image.data.buffer as ArrayBuffer] });
    return { report: ofPicture(found, { width, height }), map: found.map, turn: 0, box: ALL };
  }

  private async page(pdf: PdfSource, n: number, signal: AbortSignal): Promise<Found> {
    const traces = await this.tracesOf(pdf, signal);
    const own = ofPdfPage(traces, n - 1);
    const lies = traces.scans.find((s) => s.page === n - 1);
    const stored = lies && (await this.storedOf(pdf, traces)).get(n - 1);
    if (!lies || !stored) return { report: own, map: null, turn: 0, box: ALL };
    const image = await storedPixels(new Blob([stored.bytes as BlobPart], { type: "image/jpeg" }), false);
    const { width, height } = image;
    const found = await scan("tamper", { image, file: stored.bytes.slice() }, { transfer: [image.data.buffer as ArrayBuffer] });
    const box = [...lies.box] as Box;
    const report = both(own, ofPicture(found, { width, height }, lies.turn, box));
    if (await this.isOurs(pdf)) report.notes.push({ code: "scanned" });
    return { report, map: found.map, turn: lies.turn, box };
  }

  /** One look at the whole file: its pages come one by one, all with the same answer. */
  private tracesOf(pdf: PdfSource, signal: AbortSignal): Promise<PdfTraces> {
    const known = this.traces.get(pdf);
    if (known) return known;
    const made = import("@freedomscan/pdf/traces").then((m) => m.inspectPdf(pdf.bytes, { signal, checkpoint: pause, onProgress: (reading) => signal.aborted || this.put({ reading }) }));
    this.traces.set(pdf, made);
    // Stopped or failed: whoever looks next starts again, and at once, not when the last look has noticed.
    const forget = () => this.traces.get(pdf) === made && this.traces.delete(pdf);
    signal.addEventListener("abort", forget);
    made.then(() => signal.removeEventListener("abort", forget), forget);
    return made;
  }

  /** All scanned pages at once: finding them means reading the whole file. */
  private storedOf(pdf: PdfSource, traces: PdfTraces): Promise<Map<number, StoredPicture | null>> {
    let made = this.photos.get(pdf);
    if (!made) {
      const pages = traces.scans.map((s) => s.page);
      made = import("@freedomscan/pdf/stored").then(async (m) => new Map((await m.storedPictures(pdf.bytes, { pages })).map((p, i) => [pages[i]!, p])));
      this.photos.set(pdf, made);
      made.catch(() => this.photos.delete(pdf));
    }
    return made;
  }

  /** Made by this app, or the one for the phone: the photos in it were encoded anew when they were scanned. */
  private async isOurs(pdf: PdfSource): Promise<boolean> {
    const { info } = await (await this.painter.open(pdf)).getMetadata();
    return (info as { Creator?: string }).Creator === "Freedomscan";
  }
}

interface Found {
  report: PageReport;
  map: TamperReport["map"] | null;
  /** Clockwise, from the picture that was checked to the page, and where on the page it lies. */
  turn: Turn;
  box: Box;
}
const ALL: Box = [0, 0, 1, 1];

// Pictures ----------------------------------------------------------------------------------------

function sheet(width: number, height: number): CanvasRenderingContext2D {
  const canvas = document.createElement("canvas");
  [canvas.width, canvas.height] = [Math.max(1, Math.round(width)), Math.max(1, Math.round(height))];
  return context(canvas);
}

/** From amber to red. */
const WEAK = [255, 176, 32] as const;
const STRONG = [240, 40, 60] as const;

function heatPicture(map: TamperReport["map"], turn: Turn): string {
  const data = new Uint8ClampedArray(map.data.length * 4);
  map.data.forEach((v, i) => {
    const k = v / 255;
    for (let c = 0; c < 3; c++) data[i * 4 + c] = WEAK[c]! + (STRONG[c]! - WEAK[c]!) * k;
    data[i * 4 + 3] = v === 0 ? 0 : 60 + 150 * k;
  });
  const cells = sheet(map.width, map.height);
  cells.putImageData(new ImageData(data, map.width, map.height), 0, 0);
  // Drawn once more, twice as large: cells of eight pixels become soft spots.
  const [w, h] = [map.width * 2, map.height * 2];
  const soft = turn % 180 ? sheet(h, w) : sheet(w, h);
  soft.imageSmoothingQuality = "high";
  soft.translate(soft.canvas.width / 2, soft.canvas.height / 2);
  soft.rotate((turn * Math.PI) / 180);
  soft.drawImage(cells.canvas, -w / 2, -h / 2, w, h);
  return soft.canvas.toDataURL("image/png");
}

/** Long side of the page that places are cut out of. */
const CUT_FROM = 2600;
/** Frames on paper, which is white in both themes. */
export const TONE = { strong: "#d1281c", weak: "#b54708" } as const;

function cutsOf(page: HTMLCanvasElement, { box, twin, strong }: Sign): Cuts {
  const color = strong ? TONE.strong : TONE.weak;
  return {
    near: cut(page, box, color, 0.09, 168, 126),
    wide: cut(page, box, color, 0.42, 640, 280),
    ...(twin ? { twin: cut(page, twin, color, 0.42, 640, 280) } : {}),
  };
}

/** The place in the middle of a small picture, framed, with at least `least` of the page's width around it. */
function cut(page: HTMLCanvasElement, box: Box, color: string, least: number, width: number, height: number): string {
  const [W, H] = [page.width, page.height];
  const [bw, bh] = [(box[2] - box[0]) * W, (box[3] - box[1]) * H];
  const w = Math.min(W, Math.max(least * W, bw * 1.3, (bh * 1.5 * width) / height));
  const h = (w * height) / width;
  const start = (from: number, to: number, all: number, part: number) => (part >= all ? (all - part) / 2 : Math.min(all - part, Math.max(0, ((from + to) / 2) * all - part / 2)));
  const [x, y] = [start(box[0], box[2], W, w), start(box[1], box[3], H, h)];
  const g = sheet(width, height);
  g.fillStyle = "#ffffff";
  g.fillRect(0, 0, width, height);
  g.imageSmoothingQuality = "high";
  g.drawImage(page, x, y, w, h, 0, 0, width, height);
  const k = width / w;
  const gap = width / 90;
  g.strokeStyle = color;
  g.lineWidth = width / 160;
  g.beginPath();
  g.roundRect((box[0] * W - x) * k - gap, (box[1] * H - y) * k - gap, bw * k + 2 * gap, bh * k + 2 * gap, gap);
  g.stroke();
  return g.canvas.toDataURL("image/jpeg", 0.86);
}
