/**
 * Every line where it was on the page: text boxes and floating tables at fixed places. Lines keep
 * their printed width (character scaling), so forms and posters look the same in any font.
 */
import { type DocPage, type OcrDocument, type TextBlock, textWidth } from "@freedomscan/ocr";
import { hex, isComplex } from "../fonts.ts";
import { relType } from "../ooxml.ts";
import type { Paper } from "../paper.ts";
import { anchoredPicture, lineShape, textBox } from "./drawing.ts";
import { type DocxContext, DOCUMENT_PART } from "./flow.ts";
import { PageGeometry, type Row } from "../geometry.ts";
import { tableXml } from "./table.ts";
import { paragraph, rightToLeft, run, runProps, spacer, tw } from "./xml.ts";

export async function exactBody(doc: OcrDocument, ctx: DocxContext, opts: { paper?: Paper }): Promise<string> {
  let out = "";
  for (let i = 0; i < doc.pages.length; i++) {
    const page = doc.pages[i]!;
    const g = new PageGeometry(page, opts.paper, true);
    const { width, height } = g.frame;
    const section =
      `<w:sectPr><w:type w:val="nextPage"/><w:pgSz w:w="${tw(width)}" w:h="${tw(height)}"${width > height ? ' w:orient="landscape"' : ""}/>` +
      '<w:pgMar w:top="284" w:right="284" w:bottom="142" w:left="284" w:header="142" w:footer="142" w:gutter="0"/><w:cols w:space="720"/></w:sectPr>';
    // Everything hangs on one tiny paragraph at the top of the page; tables float and need a paragraph after them.
    const drawings = await pageDrawings(page, g, ctx);
    const tables = page.blocks
      .filter((b) => b.type === "table")
      .map((t) => {
        const xml = tableXml(t, g, ctx.base, { at: { x: (g.fromRight ? t.box[0] : t.columnEdges[0]!) * g.k, y: t.rowEdges[0]! * g.k }, exact: true });
        return g.fromRight ? rightToLeft(xml) : xml;
      });
    const last = i === doc.pages.length - 1;
    const body = [spacer(1, {}, drawings), ...tables.flatMap((t) => [t, spacer(1)])];
    if (!last) body.push(spacer(1, { section }));
    out += body.join("") + (last ? section : "");
  }
  return out;
}

async function pageDrawings(page: DocPage, g: PageGeometry, ctx: DocxContext): Promise<string> {
  let out = "";
  const k = g.k;
  // Pictures first: text boxes lie over them.
  for (const b of page.blocks) {
    if (b.type !== "figure" && b.type !== "stamp") continue;
    const m = await ctx.pictures.block(page, b);
    if (!m) continue;
    const id = ctx.nextId();
    const [x0, y0, x1, y1] = b.box;
    out += anchoredPicture(ctx.pkg.link(DOCUMENT_PART, relType("image"), ctx.pkg.media(m)), {
      id,
      name: `${b.type === "stamp" ? "Stamp" : "Picture"} ${id}`,
      x: x0 * k,
      y: y0 * k,
      width: (x1 - x0) * k,
      height: (y1 - y0) * k,
      behind: true,
    });
  }
  for (const r of page.rules ?? []) {
    const id = ctx.nextId();
    out += lineShape({ id, name: `Line ${id}`, x: r.x0 * k, y: r.y0 * k, width: (r.x1 - r.x0) * k, height: (r.y1 - r.y0) * k }, { width: r.width * k, ...(r.dashed ? { dashed: true } : {}), ...(r.color ? { color: hex(r.color) } : {}) });
  }
  for (const b of page.blocks) if (b.type === "text" && b.text) out += block(b, page, g, ctx);
  return out;
}

function block(b: TextBlock, page: DocPage, g: PageGeometry, ctx: DocxContext): string {
  const vertical = b.vertical ?? page.vertical;
  // Vertical text on a horizontal page (a spine, a side note) is set in its own turned frame.
  const own = vertical && !page.vertical ? new PageGeometry({ ...page, vertical: true }) : g;
  const rows = own.rows(b.lines);
  if (!rows.length) return "";
  const x0 = Math.min(...rows.map((r) => r.x0));
  const x1 = Math.max(...rows.map((r) => r.x1));
  const centres = rows.map((r) => (r.y0 + r.y1) / 2);
  const size = b.style.size * g.k;
  const heights = rows.map((_, i) => {
    const pitch = i + 1 < rows.length ? centres[i + 1]! - centres[i]! : i ? centres[i]! - centres[i - 1]! : size * 1.3;
    return Math.max(size * 0.9, Math.min(pitch, size * 3));
  });
  // Exact line pitch puts the text in the middle of its line; the first one starts half a line above.
  const top = centres[0]! - heights[0]! / 2;
  let y = top;
  const paragraphs = b.text ? rows.map((r, i) => {
    const line = heights[i]!;
    const before = Math.max(0, centres[i]! - line / 2 - y);
    y += before + line;
    return rowParagraph(r, b, own, x0, size, line, before, ctx);
  }) : [];
  // Every program has a font of its own for Arabic, Thai and Hindi when the named one is missing: a wider one must not push the last word out of the frame.
  const width = (x1 - x0) * (isComplex(b.text) ? 1.3 : 1.03) + size * 0.5;
  const height = y - top + size * 0.4;
  const id = ctx.nextId();
  const at = vertical
    ? { x: g.frame.width - top - height, y: x0, width: height, height: width } // back from the reading frame to the sheet
    : { x: g.fromRight ? g.frame.width - x0 - width : x0, y: top, width, height };
  const text = paragraphs.join("");
  return textBox({ id, name: `Text ${id}`, ...at }, g.fromRight ? rightToLeft(text) : text, { vertical });
}

/** One printed line; pieces that stand apart are set at tab stops. */
function rowParagraph(r: Row, b: TextBlock, g: PageGeometry, x0: number, size: number, line: number, before: number, ctx: DocxContext): string {
  const tabs: { at: number }[] = [];
  let content = "";
  r.lines.forEach((l, i) => {
    const [a, , e] = g.box(l.bounds);
    const style = l.style ?? b.style;
    // Only a line of several looks (`runs`) leaves the style of its block.
    const own = b.runs?.length ? style : { ...b.style, ...(style.color ? { color: style.color } : {}) };
    const em = b.runs?.length ? (size * style.size) / b.style.size : size;
    const natural = textWidth(l.text, style) * em;
    const scale = natural > 0 ? Math.min(150, Math.max(60, (100 * (e - a)) / natural)) : 100;
    if (i > 0) {
      tabs.push({ at: Math.max(1, a - x0) });
      content += "<w:r><w:tab/></w:r>";
    }
    content += run(l.text, runProps(own, Math.max(1, Math.round(em * 2) / 2), ctx.base, { scale: Math.abs(scale - 100) < 2 ? 100 : scale }));
  });
  return paragraph({ before, line, rule: "exact", tabs, left: Math.max(0, r.x0 - x0), ...(b.fill ? { fill: hex(b.fill) } : {}) }, content);
}
