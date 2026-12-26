/** Pages built from strings: for tests that need neither a picture nor the models. */
import { boundsOf, quadOf } from "../src/geometry.ts";
import { layoutPage } from "../src/layout/index.ts";
import { textWidth } from "../src/metrics.ts";
import type { Bounds, DocBlock, DocPage, TableBlock, TextLine, TextQuad, TextStyle } from "../src/types.ts";

const EM = 20;
const LEFT = 80;

export type Content = string | readonly (readonly string[])[] | { stamp: string };

export function line(text: string, x: number, y: number, size = EM, score = 0.98): TextLine {
  const chars = Array.from(text);
  const widths = chars.map((c) => Math.max(0.2, textWidth(c, { family: "sans", bold: false })));
  const whole = widths.reduce((a, b) => a + b, 0) || 1;
  let at = 0;
  const spans = widths.flatMap((w) => [at / whole, (at += w) / whole]);
  const bounds: Bounds = [x, y, x + whole * size, y + size];
  return { text, quad: quadOf(bounds), bounds, confidence: score, vertical: false, spans, scores: chars.map(() => score) };
}

/**
 * Strings are paragraphs ("# " a title, tabs between pieces on one line), arrays are tables whose
 * first row holds the titles.
 */
export function docPage(content: readonly Content[], opts: { page?: number; languages?: string[]; width?: number; height?: number } = {}): DocPage {
  const page = opts.page ?? 1;
  const width = opts.width ?? 1200;
  const lines: TextLine[] = [];
  const blocks: DocBlock[] = [];
  let y = 60;
  const style = (size: number, bold = false): TextStyle => ({ size, bold, family: "sans" });
  const place = { band: 0, column: 0, columns: 1 };
  for (const c of content) {
    const id = `p${page}b${blocks.length + 1}`;
    if (typeof c === "string") {
      const title = c.startsWith("# ");
      const size = title ? EM * 1.6 : EM;
      const parts = c.replace(/^# /, "").split("\t");
      const own = parts.map((t, i) => {
        lines.push(line(t, LEFT + (i * (width - 2 * LEFT)) / parts.length, y, size));
        return lines.length - 1;
      });
      const last = lines[lines.length - 1]!.bounds;
      blocks.push({ id, type: "text", role: title ? "title" : "paragraph", box: [LEFT, y, last[2], last[3]], confidence: 0.98, place, text: parts.join("\t"), lines: own, align: "left", style: style(size, title), indent: { left: 0, right: 0, first: 0 }, lineHeight: 0 });
      y += size * 1.7;
    } else if ("stamp" in c) {
      const own = c.stamp.split("\n").map((t, i) => {
        lines.push(line(t, width - 300, y + i * EM * 1.3));
        return lines.length - 1;
      });
      blocks.push({ id, type: "stamp", shape: "rect", color: [200, 20, 20], box: [width - 310, y, width - 90, y + own.length * EM * 1.3], confidence: 0.98, place, text: c.stamp, lines: own });
      y += own.length * EM * 1.3 + 10;
    } else {
      const columns = Math.max(...c.map((r) => r.length));
      const wide = (width - 2 * LEFT) / columns;
      const columnEdges = Array.from({ length: columns + 1 }, (_, i) => LEFT + i * wide);
      const rowEdges = [y];
      const cells: TableBlock["cells"] = [];
      c.forEach((r, row) => {
        const high = Math.max(...r.map((t) => t.split("\n").length)) * EM * 1.3 + 8;
        for (let column = 0; column < columns; column++) {
          const text = r[column] ?? "";
          const own = text ? text.split("\n").map((t, i) => (lines.push(line(t, columnEdges[column]! + 6, y + 6 + i * EM * 1.3)), lines.length - 1)) : [];
          cells.push({ row, column, rowSpan: 1, columnSpan: 1, text, lines: own, box: [columnEdges[column]!, y, columnEdges[column + 1]!, y + high], align: "left", valign: "middle", style: style(EM, row === 0), borders: { top: true, right: true, bottom: true, left: true }, confidence: 0.98 });
        }
        y += high;
        rowEdges.push(y);
      });
      blocks.push({ id, type: "table", box: [LEFT, rowEdges[0]!, width - LEFT, y], confidence: 0.98, place, rows: c.length, columns, cells, rowEdges, columnEdges, headerRows: columns > 2 ? 1 : 0, ruling: "full" });
      y += 16;
    }
  }
  return { page, width, height: opts.height ?? 1700, rotation: 0, vertical: false, blocks, lines, languages: opts.languages ?? ["en"], confidence: 0.98 };
}

/** A line from right to left that starts at `right`. */
export function leftward(text: string, right: number, y: number, size = 24): TextLine {
  const n = Array.from(text).length;
  const width = textWidth(text, { family: "sans", bold: false }) * size;
  const quad: TextQuad = [{ x: right, y }, { x: right - width, y }, { x: right - width, y: y + size * 1.3 }, { x: right, y: y + size * 1.3 }];
  return { text, quad, bounds: boundsOf(quad), confidence: 0.95, vertical: false, spans: Array.from({ length: n }, (_, i) => [i / n, (i + 1) / n]).flat(), scores: new Array<number>(n).fill(0.95), script: "arab" };
}

/** A receipt read from the right: a title, a sentence, a table of three columns. */
export function arabicPage(): { page: DocPage; rows: string[][]; lines: TextLine[] } {
  const rows = [["الصنف", "العدد", "السعر"], ["خبز عربي", "3", "15"], ["جبن أبيض", "1", "48"], ["زيتون أخضر", "2", "36"], ["عصير برتقال", "4", "60"]];
  const RIGHT = [1100, 600, 300];
  const lines = [
    leftward("فاتورة", 700, 100, 40),
    leftward("شكرا لزيارتكم ونرجو أن نراكم قريبا في متجرنا الجديد بوسط المدينة", 1100, 200),
    ...rows.flatMap((r, i) => r.map((t, c) => leftward(t, RIGHT[c]!, 320 + i * 50))),
  ];
  const page = layoutPage({ page: 1, width: 1200, height: 900, rotation: 0, lines, rules: [
    ...[310, 360, 410, 460, 510, 560].map((y) => ({ x0: 100, y0: y, x1: 1110, y1: y, width: 2 })),
    ...[100, 320, 620, 1110].map((x) => ({ x0: x, y0: 310, x1: x, y1: 560, width: 2 })),
  ] });
  return { page, rows, lines };
}
