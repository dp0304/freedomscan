/**
 * The pages of an exam paper on their way to blank ones: each is found on its photo or drawn from its
 * PDF, cleaned by the scan engine and gone over with the brush, one after the other and the page that
 * is looked at first. A change of mind only does again what it changes.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { PDFDocumentProxy } from "pdfjs-dist";
import type { BrushStroke, ExamCleanStats, Rgb } from "@freedomscan/imaging";
import { blobToBytes, canvasToBlob } from "../../lib/codec.ts";
import { jpegPagesToPdf, type JpegPage } from "../../lib/jpegPdf.ts";
import { releaseScans, scan, scanKey } from "../../lib/scan/client.ts";
import type { ExamChoice } from "../../lib/scan/engine.ts";
import { pageDpi, quadKey, SCAN_MAX_SIDE, type NormQuad, type SheetFound } from "../../lib/scan/helpers.ts";
import type { PdfSource } from "./common.tsx";

export type { ExamChoice };

/** The page as it came, to look at until it is cleaned. */
interface Seen {
  /** The corners it was cut out with. */
  cut: string;
  view: Blob;
  width: number;
  height: number;
  found: boolean;
  needsCorners: boolean;
  blurry: boolean;
  /** What was put right on the paper itself. */
  sheet: SheetFound;
  /** Width of a PDF's page in points. */
  points?: number;
}

export interface Cleaned {
  /** What it was made with. */
  as: string;
  /** Finished JPEGs in the same look, with everything on it and without. */
  before: Blob;
  after: Blob;
  width: number;
  height: number;
  paper: Rgb;
  stats: ExamCleanStats;
}

export interface ExamPage {
  key: string;
  source: File | { pdf: PdfSource; page: number };
  /** Corners set by hand. */
  quad: NormQuad | null;
  /** Bends and fingers stay. */
  asItWas?: boolean;
  seen: Seen | null;
  made: Cleaned | null;
  /** In page pixels. They stay when something else is to be removed, but not when the page is cut out anew. */
  strokes: BrushStroke[];
  brushed: { made: Cleaned; strokes: BrushStroke[]; picture: Blob } | null;
  /** Without the network: answers in black pen are probably still there. */
  blackLeft?: boolean;
  failed?: boolean;
}

const cutOf = (p: ExamPage) => `${p.quad ? quadKey(p.quad) : ""}${p.asItWas ? "|as it was" : ""}`;
const wanted = (p: ExamPage, c: ExamChoice) => [cutOf(p), c.keepRed, c.keepPencil, c.blackInk].join("|");

export type Step = "look" | "clean" | "brush";

/** What is to do next: the page in view first, then those after it. */
export function nextStep(pages: readonly ExamPage[], front: number, choice: ExamChoice): { page: ExamPage; step: Step } | null {
  for (const page of [...pages.slice(front), ...pages.slice(0, front)]) {
    if (page.failed) continue;
    if (page.seen?.cut !== cutOf(page)) return { page, step: "look" };
    if (page.made?.as !== wanted(page, choice)) return { page, step: "clean" };
    if (page.strokes.length && (page.brushed?.made !== page.made || page.brushed.strokes !== page.strokes)) return { page, step: "brush" };
  }
  return null;
}

/** The blank page as far as it is done, and the strokes that are on it. */
export function blankOf(page: ExamPage): { picture: Blob; strokes: BrushStroke[] } | null {
  if (page.strokes.length && page.brushed && page.brushed.made === page.made) return page.brushed;
  return page.made && { picture: page.made.after, strokes: [] };
}

/** All pages as one PDF, each as large as it was. */
export async function blankPaper(pages: readonly ExamPage[], title: string): Promise<Uint8Array> {
  const out: JpegPage[] = [];
  for (const p of pages) {
    const { width, height } = p.made!;
    out.push({ bytes: await blobToBytes(blankOf(p)!.picture), width, height, dpi: p.seen?.points ? (width / p.seen.points) * 72 : pageDpi(width, height) });
  }
  return jpegPagesToPdf(out, title);
}

const jpeg = (bytes: Uint8Array) => new Blob([bytes as BlobPart], { type: "image/jpeg" });

const newPage = (source: ExamPage["source"]): ExamPage => ({ key: scanKey("exam"), source, quad: null, seen: null, made: null, strokes: [], brushed: null });
const newPages = (sources: PdfSource[], photos: File[]) => [...sources.flatMap((pdf) => Array.from({ length: pdf.pages }, (_, i) => newPage({ pdf, page: i + 1 }))), ...photos.map(newPage)];

/**
 * Black-ink answers likely left: the experimental classifier's handwriting pixels on a small copy,
 * as a share of the print's (pages without black handwriting: 0; bench exams with black answers: 1.6–3.5 %).
 */
export const BLACK_INK_LEFT = 0.005;

export type InkKind = "pen" | "red" | "pencil" | "highlighter";

/** Ink kinds that were found and removed (≥ 0.03 % of the page, so stray pixels don't count). */
export function removedInks(stats: ExamCleanStats, pixels: number, opts: { keepRed: boolean; keepPencil: boolean }): InkKind[] {
  const min = pixels * 0.0003;
  const p = stats.pixels;
  const out: InkKind[] = [];
  if (p.pen + p.handwriting > min) out.push("pen");
  if (!opts.keepRed && p.red > min) out.push("red");
  if (!opts.keepPencil && p.pencil > min) out.push("pencil");
  if (p.highlighter > min) out.push("highlighter");
  return out;
}

export interface ExamPaper {
  pages: readonly ExamPage[];
  /** Pages that are clean, brush strokes aside. */
  done: number;
  /** Nothing left to do. */
  ready: boolean;
  /** The page that is worked on. */
  working: string | null;
  /** Share of the network that has arrived, while it is fetched. */
  fetching: number | null;
  /** Whether the network decides; null until that is known. */
  network: boolean | null;
  add(sources: PdfSource[], photos: File[]): void;
  remove(key: string): void;
  /** Another photo of the same page. */
  replace(key: string, photo: File): void;
  retry(key: string): void;
  cut(key: string, quad: NormQuad): void;
  /** The paper itself: laid flat and fingers off, or as it was photographed. */
  repair(key: string, on: boolean): void;
  brush(key: string, strokes: BrushStroke[]): void;
}

export function useExamPaper(first: { sources: PdfSource[]; photos: File[] }, choice: ExamChoice, front: number): ExamPaper {
  const [pages, setPages] = useState(() => newPages(first.sources, first.photos));
  const [working, setWorking] = useState<string | null>(null);
  const [fetching, setFetching] = useState<number | null>(null);
  const [network, setNetwork] = useState<boolean | null>(null);
  /** What the work goes by: it goes on for longer than one drawing of the screen. */
  const now = useRef({ pages, choice, front });
  now.current.choice = choice;
  now.current.front = front;
  const put = useCallback((next: ExamPage[]) => setPages((now.current.pages = next)), []);
  const change = useCallback((key: string, part: Partial<ExamPage>) => put(now.current.pages.map((p) => (p.key === key ? { ...p, ...part } : p))), [put]);

  const pdfs = useRef(new Map<PdfSource, Promise<PDFDocumentProxy>>());
  const net = useRef<Promise<boolean> | null>(null);
  const open = useRef(false);
  const busy = useRef(false);

  const steps = useMemo(() => {
    const look = async (page: ExamPage) => {
      const cut = cutOf(page);
      if (page.source instanceof File) {
        const { view, width, height, found, needsCorners, blurry, sheet } = await scan("examLoad", { key: page.key, source: page.source, quad: page.quad, repair: !page.asItWas });
        return change(page.key, { seen: { cut, view: jpeg(view), width, height, found, needsCorners: needsCorners && !page.quad, blurry, sheet } });
      }
      const { openPdf, renderPageToCanvas } = await import("../../lib/pdfjs.ts");
      const { pdf, page: n } = page.source;
      if (!pdfs.current.has(pdf)) pdfs.current.set(pdf, openPdf(pdf.bytes));
      const doc = await pdfs.current.get(pdf)!;
      const size = (await doc.getPage(n)).getViewport({ scale: 1 });
      const { canvas } = await renderPageToCanvas(doc, n, Math.min(250 / 72, (SCAN_MAX_SIDE - 1) / Math.max(size.width, size.height)), undefined, { whole: true });
      const { width, height } = canvas;
      const view = await canvasToBlob(canvas, "image/png");
      canvas.width = canvas.height = 0;
      change(page.key, { seen: { cut, view, width, height, found: true, needsCorners: false, blurry: false, sheet: {}, points: size.width } });
    };
    const clean = async (page: ExamPage) => {
      net.current ??= import("../../lib/read/writing.ts").then((m) => m.prepareWriting({ onProgress: setFetching })).catch(() => false).finally(() => setFetching(null));
      setNetwork(await net.current);
      const { choice } = now.current;
      const as = wanted(page, choice);
      const photo = page.source instanceof File;
      const job = { key: page.key, source: photo ? (page.source as File) : page.seen!.view, flat: !photo, quad: page.quad, repair: !page.asItWas, ...choice };
      const { before, after, width, height, paper, stats } = await scan("examClean", job);
      const enough = width * height * 0.0003;
      change(page.key, { made: { as, before: jpeg(before), after: jpeg(after), width, height, paper, stats }, blackLeft: !stats.segmenter && choice.blackInk && stats.pixels.handwriting > enough });
      if (stats.segmenter || choice.blackInk) return;
      const { blackInk } = await scan("examProbe", job);
      change(page.key, { blackLeft: blackInk >= BLACK_INK_LEFT });
    };
    const brush = async ({ key, made, strokes }: ExamPage) => {
      const { bytes } = await scan("examBrush", { before: made!.before, after: made!.after, paper: made!.paper, strokes });
      change(key, { brushed: { made: made!, strokes, picture: jpeg(bytes) } });
    };
    return { look, clean, brush };
  }, [change]);

  useEffect(() => {
    open.current = true;
    const files = pdfs.current;
    return () => {
      open.current = false;
      // A moment later: in development React takes a new screen away and puts it back once, and the work has begun by then.
      setTimeout(() => {
        if (open.current) return;
        releaseScans(now.current.pages.map((p) => p.key));
        for (const doc of files.values()) void doc.then((d) => d.loadingTask.destroy()).catch(() => undefined);
        files.clear();
      });
    };
  }, []);

  // After every drawing of the screen: something else may be wanted now.
  useEffect(() => {
    if (busy.current) return;
    busy.current = true;
    void (async () => {
      for (;;) {
        const { pages, front, choice } = now.current;
        const next = open.current ? nextStep(pages, front, choice) : null;
        if (!next) break;
        setWorking(next.page.key);
        try {
          await steps[next.step](next.page);
        } catch (e) {
          if (import.meta.env.DEV) console.warn(e);
          change(next.page.key, { failed: true });
        }
      }
      busy.current = false;
      setWorking(null);
    })();
  });

  const drop = (key: string, instead: ExamPage[]) => {
    releaseScans([key]);
    put(now.current.pages.flatMap((p) => (p.key === key ? instead : [p])));
  };
  return {
    pages,
    done: pages.filter((p) => p.made?.as === wanted(p, choice)).length,
    ready: pages.length > 0 && !pages.some((p) => p.failed) && !nextStep(pages, front, choice),
    working,
    fetching,
    network,
    add: (sources, photos) => put([...now.current.pages, ...newPages(sources, photos)]),
    remove: (key) => drop(key, []),
    replace: (key, photo) => drop(key, [newPage(photo)]),
    retry: (key) => change(key, { failed: false }),
    cut: (key, quad) => change(key, { quad, strokes: [], brushed: null }),
    repair: (key, on) => change(key, { asItWas: !on, strokes: [], brushed: null }),
    brush: (key, strokes) => change(key, { strokes }),
  };
}
