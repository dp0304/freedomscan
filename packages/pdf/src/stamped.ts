/**
 * A page that is a picture with a line printed at its edge: by the fax machine, a court, a signing service, a scanner
 * that numbers what it scans. It has text of its own, and yet nobody has read what stands on it.
 */
import { FEW_LETTERS } from "@freedomscan/ocr/documents";
import type { PDFDocumentProxy, PDFPageProxy } from "pdfjs-dist";
import { type PageContent, readContent } from "./convert/pdf/content.ts";
import { loadPdfjs } from "./pdfjs.ts";
import type { TextLayerWord } from "./types.ts";

type Bounds = readonly [number, number, number, number];

/** That much of the page the pictures cover together. */
const COVERED = 0.7;
/** So far into the page such lines reach, as a share of its side. */
const EDGE = 0.1;

/** Does every box lie at an edge of a page of this size? */
const atTheEdge = (boxes: readonly Bounds[], width: number, height: number): boolean =>
  boxes.every(([x0, y0, x1, y1]) => y1 < EDGE * height || y0 > (1 - EDGE) * height || x1 < EDGE * width || x0 > (1 - EDGE) * width);

/** `text`: boxes of all the text on the page. Behind a scan that was read already lies a text that isn't painted. */
export function isStamped(c: PageContent, text: readonly Bounds[]): boolean {
  if (!text.length || !atTheEdge(text, c.width, c.height) || c.glyphs.some((g) => g.hidden && !g.space)) return false;
  // Scanners put a page together from strips, too: they lie side by side.
  return c.pictures.reduce((sum, { box }) => sum + (box[2] - box[0]) * (box[3] - box[1]), 0) > COVERED * c.width * c.height;
}

/** The same for a page opened with pdf.js, from all the words that `extractPage` found on it. Pages with a text are told apart without looking at their pictures. */
export async function isStampedPage(doc: PDFDocumentProxy, page: PDFPageProxy, words: readonly TextLayerWord[]): Promise<boolean> {
  if (!words.length || words.reduce((n, w) => n + w.text.length, 0) >= FEW_LETTERS || !atTheEdge(words.map((w) => w.box), 1, 1)) return false;
  const c = await readContent(await loadPdfjs(), doc, page, 72);
  return isStamped(c, words.map(({ box: [x0, y0, x1, y1] }) => [x0 * c.width, y0 * c.height, x1 * c.width, y1 * c.height]));
}
