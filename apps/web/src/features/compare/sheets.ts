/**
 * The pages of a paper as drawings, made when somebody comes near them. A page that was only passed takes its wish
 * back: whoever runs through a hundred pages waits for the one they stop at, not for all in between.
 */
import { useEffect, useState } from "react";
import type { PDFDocumentProxy } from "pdfjs-dist";
import { openPdf, renderPageToCanvas } from "../../lib/pdfjs.ts";
import type { Box } from "@freedomscan/schema";

interface Wish {
  page: number;
  /** Device pixels. */
  width: number;
  done: (canvas: HTMLCanvasElement) => void;
  fail: (e: unknown) => void;
  off: boolean;
}

/** Drawings that are kept while nobody looks at them. */
const KEPT = 12;

export class Sheets {
  private doc: Promise<PDFDocumentProxy> | null = null;
  private wishes: Wish[] = [];
  private working = false;
  private closed = false;
  /** By page; the oldest first. */
  private readonly kept = new Map<number, HTMLCanvasElement>();
  private readonly bytes: Uint8Array;

  constructor(bytes: Uint8Array) {
    this.bytes = bytes;
  }

  private open(): Promise<PDFDocumentProxy> {
    return (this.doc ??= openPdf(this.bytes));
  }

  /** What there is of a page already, perhaps drawn for another size. */
  now(page: number): HTMLCanvasElement | undefined {
    return this.kept.get(page);
  }

  /** The page (from 1) `width` device pixels wide. The function returned takes the wish back. */
  want(page: number, width: number, done: Wish["done"], fail: Wish["fail"] = () => undefined): () => void {
    const old = this.kept.get(page);
    if (old && old.width === Math.ceil(width)) {
      done(old);
      return () => undefined;
    }
    const wish: Wish = { page, width: Math.ceil(width), done, fail, off: false };
    this.wishes.push(wish);
    void this.work();
    return () => {
      wish.off = true;
    };
  }

  private async work(): Promise<void> {
    if (this.working) return;
    this.working = true;
    // Those of one screen are asked for at once: they are drawn from the top.
    await Promise.resolve();
    while (!this.closed) {
      this.wishes = this.wishes.filter((w) => !w.off);
      const wish = this.wishes.shift();
      if (!wish) break;
      try {
        const pdf = await this.open();
        const base = (await pdf.getPage(wish.page)).getViewport({ scale: 1 });
        const canvas = document.createElement("canvas");
        await renderPageToCanvas(pdf, wish.page, wish.width / base.width, canvas);
        if (this.closed) break;
        this.kept.delete(wish.page);
        this.kept.set(wish.page, canvas);
        for (const [page, c] of this.kept) {
          if (this.kept.size <= KEPT) break;
          if (c.isConnected) continue;
          this.kept.delete(page);
          c.width = c.height = 0;
        }
        if (!wish.off) wish.done(canvas);
      } catch (e) {
        if (!wish.off && !this.closed) wish.fail(e);
      }
    }
    this.working = false;
  }

  /** A piece of a page by itself. `box`: shares of the page. It is drawn sharp whatever its size, for only that much of the page is made. */
  async piece(page: number, box: Box, width: number): Promise<HTMLCanvasElement> {
    const pdf = await this.open();
    const p = await pdf.getPage(page);
    const base = p.getViewport({ scale: 1 });
    const scale = width / ((box[2] - box[0]) * base.width);
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(width));
    canvas.height = Math.max(1, Math.round((box[3] - box[1]) * base.height * scale));
    const g = canvas.getContext("2d");
    if (!g) throw new Error("Canvas is not available");
    g.fillStyle = "#fff";
    g.fillRect(0, 0, canvas.width, canvas.height);
    await p.render({ canvas, viewport: p.getViewport({ scale, offsetX: -box[0] * base.width * scale, offsetY: -box[1] * base.height * scale }) }).promise;
    return canvas;
  }

  close(): void {
    this.closed = true;
    void this.doc?.then((d) => d.loadingTask.destroy()).catch(() => undefined);
    for (const c of this.kept.values()) c.width = c.height = 0;
    this.kept.clear();
  }
}

/** The drawings of a file for as long as the component is there. null in the first moment. */
export function useSheets(bytes: Uint8Array): Sheets | null {
  const [sheets, setSheets] = useState<Sheets | null>(null);
  useEffect(() => {
    const mine = new Sheets(bytes);
    setSheets(mine);
    return () => mine.close();
  }, [bytes]);
  return sheets;
}

/** Of a page as it is shown, in any unit. */
export interface Size {
  width: number;
  height: number;
}

/** A place on a page, and how large the page is. */
export interface Spot {
  box: Box;
  size: Size;
}

/**
 * The parts of both pages to show for one difference, large enough to read: so many lines high that the words have
 * some around them, and as wide as the picture is. Both are equally large, or the eye would see a difference where
 * there is none.
 */
export function around(spots: { a: Spot | null; b: Spot | null }, picture: { width: number; height: number }, line: number): { a: Box | null; b: Box | null } {
  /** Share of the page's width that is in the picture when the words are `line` px high in it. */
  const wide = ({ box, size }: Spot): number => (Math.max(0.004, box[3] - box[1]) * size.height * picture.width) / line / size.width;
  // The box of a line that was read has more air in it than one that came with the file.
  const share = Math.min(1, Math.max(...[spots.a, spots.b].flatMap((s) => (s ? [wide(s)] : []))));
  const piece = ({ box, size }: Spot): Box => {
    const high = Math.min(1, (share * size.width * picture.height) / picture.width / size.height);
    const at = (from: number, to: number, long: number): [number, number] => {
      const start = Math.min(1 - long, Math.max(0, (from + to) / 2 - long / 2));
      return [start, start + long];
    };
    // Words longer than the picture begin at its left edge.
    const [x0, x1] = box[2] - box[0] > share * 0.9 ? at(box[0] - share * 0.04, box[0] + share * 0.96, share) : at(box[0], box[2], share);
    const [y0, y1] = at(box[1], box[3], high);
    return [x0, y0, x1, y1];
  };
  return { a: spots.a && piece(spots.a), b: spots.b && piece(spots.b) };
}
