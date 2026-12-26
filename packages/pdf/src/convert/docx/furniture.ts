/** Running headers, footers and page numbers → Word headers and footers with real page fields. */
import type { PageRule, TextBlock } from "@freedomscan/ocr";
import { hex } from "../fonts.ts";
import type { PageGeometry } from "../geometry.ts";
import { type BaseStyle, fieldRun, paragraph, run, runProps, type TabStop } from "./xml.ts";

export interface PageNumber {
  /** Printed number and, when printed, the number of pages. */
  number: number;
  total?: number;
}

/** "- 3 -", "3 / 10", "第 3 頁，共 10 頁", "Page 3 of 10" */
export function readPageNumber(text: string): PageNumber | null {
  const n = text.match(/\d+/g);
  if (!n || n.length > 2 || n.some((v) => v.length > 4)) return null;
  return n.length === 2 ? { number: Number(n[0]), total: Number(n[1]) } : { number: Number(n[0]) };
}

export interface FurniturePart {
  xml: string;
  /** Distance of the first (header) or last (footer) line from the page edge, points. */
  distance: number;
  /** Where the block ends on the page: top margin must not be smaller. */
  extent: number;
}

/**
 * Paragraphs of a header or footer. `fields` turns the printed numbers into PAGE / NUMPAGES; it is
 * off when they do not count up with the pages of the document.
 */
export function furniturePart(blocks: readonly TextBlock[], g: PageGeometry, column: { left: number; right: number }, base: BaseStyle, side: "top" | "bottom", fields: { page: boolean; total: boolean }, rules: readonly PageRule[] = []): FurniturePart | null {
  if (!blocks.length) return null;
  const pieces = blocks
    .flatMap((b) => b.lines.map((i) => ({ b, line: g.page.lines[i]! })).filter((p) => p.line))
    .map(({ b, line }) => {
      const [x0, y0, x1, y1] = g.box(line.bounds);
      return { b, text: line.text, x0, y0, x1, y1, cy: (y0 + y1) / 2 };
    })
    .sort((p, q) => p.cy - q.cy);
  const rows: (typeof pieces)[] = [];
  for (const p of pieces) {
    const r = rows[rows.length - 1]?.[0];
    if (r && Math.min(r.y1, p.y1) - Math.max(r.y0, p.y0) > 0.4 * (p.y1 - p.y0)) rows[rows.length - 1]!.push(p);
    else rows.push([p]);
  }
  const width = column.right - column.left;
  const middle = (column.left + column.right) / 2;
  let xml = "";
  let y = 0;
  let top = 0;
  // A line above the footer or under the header, drawn as the border of a paragraph one point high.
  const ruleLine = (r: PageRule, before: number) =>
    paragraph({ before, line: 1, rule: "exact", left: Math.max(0, r.x0 * g.k - column.left), right: Math.max(0, column.right - r.x1 * g.k), under: { width: r.width * g.k, ...(r.dashed ? { dashed: true } : {}), ...(r.color ? { color: hex(r.color) } : {}) }, mark: '<w:sz w:val="2"/><w:szCs w:val="2"/>' }, "");
  if (side === "bottom") {
    for (const r of rules) {
      const at = ((r.y0 + r.y1) / 2) * g.k;
      if (!xml) top = at - 1;
      xml += ruleLine(r, xml ? Math.max(0, at - 1 - y) : 0);
      y = at;
    }
  }
  const lines = xml !== "";
  rows.forEach((r, i) => {
    r.sort((p, q) => p.x0 - q.x0);
    const size = Math.max(4, r[0]!.b.style.size * g.k);
    const centre = r.reduce((s, p) => s + p.cy, 0) / r.length;
    const line = size * 1.3;
    const start = i === 0 && !lines;
    const before = start ? 0 : Math.max(0, centre - line / 2 - y);
    if (start) top = centre - line / 2;
    y = start ? centre + line / 2 : y + before + line;
    const isCentred = (p: (typeof r)[number]) => Math.abs((p.x0 + p.x1) / 2 - middle) < 0.04 * width && p.x0 > column.left + 0.08 * width;
    const centred = r.length === 1 && isCentred(r[0]!);
    const tabs: TabStop[] = [];
    let content = "";
    for (const p of r) {
      const props = runProps(p.b.style, size, base);
      if (!centred) {
        // Text that ends at the right edge stays there when the page number gets longer.
        const right = p.x1 > column.right - 0.06 * width && p.x0 > column.left + 0.3 * width;
        const at = right ? width : isCentred(p) ? width / 2 : p.x0 - column.left;
        if (at > 4) {
          tabs.push({ at, align: right ? "right" : isCentred(p) ? "center" : "left" });
          content += "<w:r><w:tab/></w:r>";
        }
      }
      const isNumber = p.b.role === "pageNumber" || (/page|頁|页|ページ|^\W*\d+\W*$/i.test(p.text) && readPageNumber(p.text) !== null);
      content += isNumber ? numbered(p.text, props, fields) : run(p.text, props);
    }
    xml += paragraph({ before, line, rule: "exact", tabs, ...(centred ? { align: "center" as const } : {}) }, content);
  });
  if (side === "top") {
    for (const r of rules) {
      const at = ((r.y0 + r.y1) / 2) * g.k;
      xml += ruleLine(r, Math.max(0, at - 1 - y));
      y = Math.max(y, at);
    }
  }
  return { xml, distance: side === "top" ? top : g.height - y, extent: side === "top" ? y : top };
}

function numbered(text: string, props: string, fields: { page: boolean; total: boolean }): string {
  let i = 0;
  return text
    .split(/(\d+)/)
    .map((t) => {
      if (!/^\d+$/.test(t)) return run(t, props);
      const which = i++;
      if (which === 0 && fields.page) return fieldRun("PAGE", t, props);
      if (which === 1 && fields.total) return fieldRun("NUMPAGES", t, props);
      return run(t, props);
    })
    .join("");
}
