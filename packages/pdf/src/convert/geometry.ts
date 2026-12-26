/** Where things sit on the page, in points: visual rows of a block, text columns, reading frame of vertical pages. */
import { type Bounds, type DocBlock, type DocPage, isFurniture, type TextBlock, type TextLine } from "@freedomscan/ocr";
import { type PageFrame, pageFrame, type Paper } from "./paper.ts";

/** Lines of a block that stand side by side. */
export interface Row {
  lines: TextLine[];
  x0: number;
  x1: number;
  y0: number;
  y1: number;
}

/**
 * A page in points, turned so that text runs left to right and lines follow each other downwards:
 * for vertical writing x is the distance from the top edge and y the distance from the right edge.
 */
export class PageGeometry {
  readonly page: DocPage;
  readonly frame: PageFrame;
  readonly k: number;
  /** Size in reading direction. */
  readonly width: number;
  readonly height: number;

  /** Set for pages read from right to left when x is wanted as the distance from the right edge, where their lines start. */
  readonly fromRight: boolean;

  constructor(page: DocPage, paper: Paper = "auto", fromStart = false) {
    this.page = page;
    this.fromRight = fromStart && !!page.rtl && !page.vertical;
    this.frame = pageFrame(page, paper);
    this.k = this.frame.k;
    this.width = page.vertical ? this.frame.height : this.frame.width;
    this.height = page.vertical ? this.frame.width : this.frame.height;
  }

  box([x0, y0, x1, y1]: Bounds): Bounds {
    const k = this.k;
    if (this.fromRight) return [(this.page.width - x1) * k, y0 * k, (this.page.width - x0) * k, y1 * k];
    return this.page.vertical ? [y0 * k, (this.page.width - x1) * k, y1 * k, (this.page.width - x0) * k] : [x0 * k, y0 * k, x1 * k, y1 * k];
  }

  rows(lineIds: readonly number[]): Row[] {
    const items = lineIds.map((i) => this.page.lines[i]).filter((l) => l !== undefined);
    const boxes = items.map((l) => ({ l, b: this.box(l.bounds) })).sort((a, b) => a.b[1] + a.b[3] - b.b[1] - b.b[3]);
    const out: Row[] = [];
    for (const { l, b } of boxes) {
      const row = out[out.length - 1];
      if (row && Math.min(row.y1, b[3]) - Math.max(row.y0, b[1]) > 0.5 * Math.min(row.y1 - row.y0, b[3] - b[1])) {
        row.lines.push(l);
        row.x0 = Math.min(row.x0, b[0]);
        row.x1 = Math.max(row.x1, b[2]);
        row.y0 = Math.min(row.y0, b[1]);
        row.y1 = Math.max(row.y1, b[3]);
      } else out.push({ lines: [l], x0: b[0], x1: b[2], y0: b[1], y1: b[3] });
    }
    for (const r of out) r.lines.sort((a, b) => this.box(a.bounds)[0] - this.box(b.bounds)[0]);
    return out;
  }
}

/** Left and right edge of the text column that holds these blocks. */
export function columnOf(blocks: readonly DocBlock[], g: PageGeometry): { left: number; right: number } {
  let left = Infinity;
  let right = -Infinity;
  for (const b of blocks) {
    const [x0, , x1] = g.box(b.box);
    if (b.type === "text") {
      const first = b.lineHeight ? Math.min(0, b.indent.first) : b.indent.first;
      left = Math.min(left, b.align === "left" || b.align === "justify" ? x0 - (b.indent.left + first) * g.k : x0);
      right = Math.max(right, x1 + Math.max(0, b.indent.right) * g.k);
    } else if (b.type !== "stamp") {
      left = Math.min(left, x0);
      right = Math.max(right, x1);
    }
  }
  return left < right ? { left: Math.max(0, left), right: Math.min(g.width, right) } : { left: g.width * 0.1, right: g.width * 0.9 };
}

export interface Band {
  columns: DocBlock[][];
}

/** Body blocks grouped as printed: bands from top to bottom, each with one or more columns. */
export function bandsOf(page: DocPage): Band[] {
  const out: (Band & { key: number; first: number })[] = [];
  for (const b of page.blocks) {
    if (b.type === "stamp" || isFurniture(b)) continue;
    let band = out[out.length - 1];
    if (!band || band.key !== b.place.band || band.columns.length !== b.place.columns) {
      band = { key: b.place.band, first: out.length, columns: Array.from({ length: Math.max(1, b.place.columns) }, () => []) };
      out.push(band);
    }
    band.columns[Math.min(b.place.column, band.columns.length - 1)]!.push(b);
  }
  for (const b of out) b.columns = b.columns.filter((c) => c.length);
  return out;
}

export const furniture = (page: DocPage): { top: TextBlock[]; bottom: TextBlock[] } => {
  const all = page.blocks.filter((b): b is TextBlock => b.type === "text" && isFurniture(b));
  const mid = (b: TextBlock) => (page.vertical ? 1 - (b.box[0] + b.box[2]) / 2 / page.width : (b.box[1] + b.box[3]) / 2 / page.height);
  return { top: all.filter((b) => mid(b) < 0.5), bottom: all.filter((b) => mid(b) >= 0.5) };
};
