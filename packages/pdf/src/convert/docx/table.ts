/** Recognized tables → Word tables: column widths, row heights, merged cells and printed borders. */
import type { TableBlock, TableCell } from "@freedomscan/ocr";
import { fitSize, hex } from "../fonts.ts";
import { type BaseStyle, borderAttrs, paragraph, run, runProps, shade, tw } from "./xml.ts";
import type { PageGeometry } from "../geometry.ts";

/** Distance between the cell border and its text, points. */
const PAD = 3;

export interface TableOptions {
  /** Left edge relative to the text column, points. */
  indent?: number;
  /** Fixed place on the page (exact layout). */
  at?: { x: number; y: number };
  /** Rows keep their printed height even when text is added. */
  exact?: boolean;
}

const SIDES = ["top", "left", "bottom", "right"] as const;

export function tableXml(t: TableBlock, g: PageGeometry, base: BaseStyle, opts: TableOptions = {}): string {
  const k = g.k;
  const look = borderAttrs({ width: 0.5, ...(t.lineDashed ? { dashed: true } : {}), ...(t.lineColor ? { color: hex(t.lineColor) } : {}) });
  const line = (side: string, on: boolean): string => (on ? `<w:${side} ${look}/>` : `<w:${side} w:val="nil"/>`);
  const widths = t.columnEdges.slice(1).map((x, i) => Math.max(4, (x - t.columnEdges[i]!) * k));
  const heights = t.rowEdges.slice(1).map((y, i) => Math.max(2, (y - t.rowEdges[i]!) * k));
  const owner: (TableCell | undefined)[][] = Array.from({ length: t.rows }, () => new Array<TableCell | undefined>(t.columns));
  for (const c of t.cells) {
    for (let r = c.row; r < Math.min(t.rows, c.row + c.rowSpan); r++) for (let q = c.column; q < Math.min(t.columns, c.column + c.columnSpan); q++) owner[r]![q] ??= c;
  }
  const total = widths.reduce((a, b) => a + b, 0);
  let s =
    "<w:tblPr>" +
    (opts.at ? `<w:tblpPr w:leftFromText="0" w:rightFromText="0" w:vertAnchor="page" w:horzAnchor="page" w:tblpX="${Math.max(1, tw(opts.at.x))}" w:tblpY="${Math.max(1, tw(opts.at.y))}"/><w:tblOverlap w:val="overlap"/>` : "") +
    `<w:tblW w:w="${tw(total)}" w:type="dxa"/>` +
    (opts.at ? "" : `<w:tblInd w:w="${tw(opts.indent ?? 0)}" w:type="dxa"/>`) +
    (t.ruling === "full" ? `<w:tblBorders>${[...SIDES, "insideH", "insideV"].map((x) => line(x, true)).join("")}</w:tblBorders>` : "") +
    `<w:tblLayout w:type="fixed"/><w:tblCellMar><w:top w:w="0" w:type="dxa"/><w:left w:w="${tw(PAD)}" w:type="dxa"/><w:bottom w:w="0" w:type="dxa"/><w:right w:w="${tw(PAD)}" w:type="dxa"/></w:tblCellMar></w:tblPr>` +
    `<w:tblGrid>${widths.map((w) => `<w:gridCol w:w="${tw(w)}"/>`).join("")}</w:tblGrid>`;
  for (let r = 0; r < t.rows; r++) {
    // Titles repeat on the next page when the table grows; pointless for a table that is all titles.
    const header = r < t.headerRows && t.headerRows < t.rows;
    s += `<w:tr><w:trPr><w:cantSplit/><w:trHeight w:val="${tw(heights[r]!)}" w:hRule="${opts.exact ? "exact" : "atLeast"}"/>${header ? "<w:tblHeader/>" : ""}</w:trPr>`;
    for (let q = 0; q < t.columns; ) {
      const c = owner[r]![q];
      if (!c) {
        s += `<w:tc><w:tcPr><w:tcW w:w="${tw(widths[q]!)}" w:type="dxa"/></w:tcPr>${emptyCell}</w:tc>`;
        q++;
        continue;
      }
      const span = Math.min(c.columnSpan, t.columns - c.column);
      const w = widths.slice(c.column, c.column + span).reduce((a, b) => a + b, 0);
      const first = r === c.row;
      const last = r === Math.min(t.rows, c.row + c.rowSpan) - 1;
      const b = { top: first && c.borders.top, left: c.borders.left, bottom: last && c.borders.bottom, right: c.borders.right };
      const plain = t.ruling === "full" ? b.left && b.right && (b.top || !first) && (b.bottom || !last) : t.ruling === "none";
      s +=
        `<w:tc><w:tcPr><w:tcW w:w="${tw(w)}" w:type="dxa"/>` +
        (span > 1 ? `<w:gridSpan w:val="${span}"/>` : "") +
        (c.rowSpan > 1 ? (first ? '<w:vMerge w:val="restart"/>' : "<w:vMerge/>") : "") +
        (plain ? "" : `<w:tcBorders>${SIDES.map((x) => (x === "top" && !first) || (x === "bottom" && !last) ? "" : line(x, b[x])).join("")}</w:tcBorders>`) +
        (c.fill ? shade(hex(c.fill)) : "") +
        (c.vertical ? '<w:textDirection w:val="tbRlV"/>' : "") +
        (c.valign === "top" ? "" : `<w:vAlign w:val="${c.valign === "middle" ? "center" : "bottom"}"/>`) +
        "</w:tcPr>";
      const h = heights.slice(c.row, c.row + c.rowSpan).reduce((a, v) => a + v, 0);
      s += (first ? cellText(c, g, base, w, h) : emptyCell) + "</w:tc>";
      q = c.column + span;
    }
    s += "</w:tr>";
  }
  return `<w:tbl>${s}</w:tbl>`;
}

const emptyCell = paragraph({ line: 1, rule: "atLeast", mark: '<w:sz w:val="2"/><w:szCs w:val="2"/>' }, "");

function cellText(c: TableCell, g: PageGeometry, base: BaseStyle, width: number, height: number): string {
  if (!c.text) return emptyCell;
  if (c.vertical) {
    const lines = c.text.split("\n");
    const size = fitSize(lines[0]!, c.style, c.style.size * g.k, height - 2 * PAD, 1);
    return lines.map((t) => paragraph({ rule: "auto", align: "center" }, run(t, runProps(c.style, size, base)))).join("");
  }
  const rows = g.rows(c.lines);
  const n = Math.max(rows.length, c.text.split("\n").length);
  const box = g.box(c.box);
  const measured = c.style.size * g.k;
  // Text that keeps a distance from the border keeps it in Word.
  const inset = rows.length ? Math.min(...rows.map((r) => r.x0)) - box[0] - PAD : 0;
  const outset = rows.length ? box[2] - Math.max(...rows.map((r) => r.x1)) - PAD : 0;
  const left = c.align === "left" && inset > 2 && inset < width * 0.5 ? inset : 0;
  const right = c.align === "right" && outset > 2 && outset < width * 0.5 ? outset : 0;
  const room = Math.max(6, width - 2 * PAD - left - right);
  const size = fitSize(c.text, c.style, measured, room + 0.5, n);
  const pitch = rows.length > 1 ? (rows[rows.length - 1]!.y0 + rows[rows.length - 1]!.y1 - rows[0]!.y0 - rows[0]!.y1) / 2 / (rows.length - 1) : size * 1.3;
  const line = Math.max(size * 1.05, Math.min(pitch, (height - 0.5) / n));
  const before = c.valign === "top" && rows.length ? Math.max(0, Math.min((rows[0]!.y0 + rows[0]!.y1) / 2 - line / 2 - box[1], height - n * line - 0.5)) : 0;
  const props = runProps(c.style, size, base);
  return c.text
    .split("\n")
    .map((t, i) => paragraph({ line, rule: "exact", align: c.align, left, right, before: i ? 0 : before }, run(t, props)))
    .join("");
}
