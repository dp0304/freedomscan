/**
 * textToPdf — Markdown-ish text → a clean paginated PDF with real (selectable, searchable) text.
 * Used by MCP `save_document` (§8.18.5), AI outputs and notes. CJK needs an injected font
 * (`font` option or `setFontLoader`); Latin-only text works with the built-in Helvetica/Courier.
 */
import { PDFName, PDFString, type PDFDocument, type PDFPage } from "@cantoo/pdf-lib";
import type { DocumentMeta, PaperSize } from "@freedomscan/schema";
import type { FontSource, PdfBytes } from "./types.ts";
import { invalidArg } from "./errors.ts";
import { createPdf, savePdf } from "./pdf.ts";
import { paperSizePt } from "./create.ts";
import { resolveFonts, textWidth, type FontSet, type ResolvedFont } from "./fonts.ts";
import { PageCanvas, type Rgb } from "./draw.ts";
import { parseMarkdown, inlineText, type Align, type Block, type Inline } from "./layout/markdown.ts";
import { breakLines, type Line, type Segment } from "./layout/linebreak.ts";
import { applyDocumentMeta } from "./meta.ts";
import { stripControlChars } from "./util/text.ts";

export interface TextToPdfInput {
  title: string;
  markdown: string;
  paper?: PaperSize;
  meta?: DocumentMeta;
  /** Unicode font(s) for non-Latin text (TTF/OTF bytes or a fallback chain). See `setFontLoader`. */
  font?: FontSource;
  /** BCP-47 language (sets /Lang; hint for the font loader). Defaults to `meta.language`. */
  language?: string;
  author?: string;
  /** Body text size in points (default 11). */
  fontSizePt?: number;
  /** "n / N" footer on multi-page output (default true). */
  pageNumbers?: boolean;
}

interface Style {
  chain: ResolvedFont[];
  size: number;
  color: Rgb;
  fauxBold: boolean;
  fauxItalic: boolean;
  link?: string;
}

type DrawOp = (c: PageCanvas, links: LinkBox[]) => void;

interface LinkBox {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  uri: string;
}

const COLORS = {
  text: [0.13, 0.13, 0.13] as Rgb,
  heading: [0.05, 0.05, 0.05] as Rgb,
  muted: [0.4, 0.4, 0.4] as Rgb,
  link: [0.05, 0.33, 0.72] as Rgb,
  rule: [0.75, 0.75, 0.75] as Rgb,
  codeBg: [0.955, 0.955, 0.955] as Rgb,
  tableHeadBg: [0.93, 0.93, 0.93] as Rgb,
  border: [0.7, 0.7, 0.7] as Rgb,
};

const HEADING_SCALE = [1.8, 1.45, 1.22, 1.08, 1, 1];
const SAFE_URI = /^(https?:\/\/|mailto:)/i;

interface Margin {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

class Layout {
  readonly width: number;
  readonly height: number;
  readonly margin: Margin;
  readonly pages: DrawOp[][] = [[]];
  /** Distance from the top of the content box. */
  y = 0;
  constructor(width: number, height: number, margin: Margin) {
    this.width = width;
    this.height = height;
    this.margin = margin;
  }
  get contentWidth(): number {
    return this.width - this.margin.left - this.margin.right;
  }
  get contentHeight(): number {
    return this.height - this.margin.top - this.margin.bottom;
  }
  get left(): number {
    return this.margin.left;
  }
  /** Display-space y of a top offset. */
  top(offset: number): number {
    return this.height - this.margin.top - offset;
  }
  newPage(): void {
    this.pages.push([]);
    this.y = 0;
  }
  /** Start a new page unless `h` more points fit (never on an empty page). */
  ensure(h: number): void {
    if (this.y > 0 && this.y + h > this.contentHeight + 0.01) this.newPage();
  }
  space(h: number): void {
    if (this.y > 0) this.y += h;
  }
  draw(op: DrawOp): void {
    this.pages[this.pages.length - 1]!.push(op);
  }
}

class Styles {
  private readonly cache = new Map<string, Style>();
  private readonly fonts: FontSet;
  constructor(fonts: FontSet) {
    this.fonts = fonts;
  }
  get(opts: { size: number; color: Rgb; bold?: boolean | undefined; italic?: boolean | undefined; code?: boolean | undefined; link?: string | undefined }): Style {
    const key = [opts.size, opts.color.join(","), opts.bold ? 1 : 0, opts.italic ? 1 : 0, opts.code ? 1 : 0, opts.link ?? ""].join("|");
    let s = this.cache.get(key);
    if (s) return s;
    const f = this.fonts;
    let chain = f.regular;
    let fauxBold = false;
    let fauxItalic = false;
    if (opts.code) chain = f.mono;
    else if (opts.bold) {
      chain = f.bold;
      fauxBold = f.fauxBold;
      fauxItalic = !!opts.italic; // no bold-italic face in the set
    } else if (opts.italic) {
      chain = f.italic;
      fauxItalic = f.fauxItalic;
    }
    s = { chain, size: opts.code ? opts.size * 0.9 : opts.size, color: opts.link ? COLORS.link : opts.color, fauxBold, fauxItalic, ...(opts.link ? { link: opts.link } : {}) };
    this.cache.set(key, s);
    return s;
  }
}

const measure = (text: string, s: Style) => textWidth(s.chain, text, s.size);

function segments(inlines: Inline[], styles: Styles, base: { size: number; color: Rgb; bold?: boolean; italic?: boolean }): Segment<Style>[] {
  return inlines.map((x) => ({
    text: x.text,
    style: styles.get({ size: base.size, color: base.color, bold: base.bold || x.bold, italic: base.italic || x.italic, code: x.code, link: x.link && SAFE_URI.test(x.link) ? x.link : undefined }),
  }));
}

function lineMaxSize(line: Line<Style>, fallback: number): number {
  let m = 0;
  for (const f of line.fragments) m = Math.max(m, f.style.size);
  return m || fallback;
}

/** Op drawing one line whose top is at `top` (content offset) and left edge at `x`. */
function lineOp(L: Layout, line: Line<Style>, x: number, top: number, lineH: number, size: number, align: Align = "left", boxWidth = 0): DrawOp {
  const baselineFromTop = (lineH - size) / 2 + size * 0.8;
  return (c, links) => {
    const baseline = L.top(top) - baselineFromTop;
    let cx = x;
    if (align === "right") cx = x + boxWidth - line.width;
    else if (align === "center") cx = x + (boxWidth - line.width) / 2;
    for (const f of line.fragments) {
      const s = f.style;
      if (f.text.trim()) c.text(s.chain, f.text, cx, baseline, s.size, { color: s.color, fauxBold: s.fauxBold, fauxItalic: s.fauxItalic });
      if (s.link && f.text.trim()) {
        c.rect(cx, baseline - s.size * 0.12, cx + f.width, baseline - s.size * 0.12 - Math.max(0.5, s.size * 0.05), { fill: s.color });
        links.push({ x0: cx, y0: baseline - s.size * 0.25, x1: cx + f.width, y1: baseline + s.size * 0.85, uri: s.link });
      }
      cx += f.width;
    }
  };
}

interface Ctx {
  L: Layout;
  styles: Styles;
  base: number;
}

function flow(ctx: Ctx, segs: Segment<Style>[], opts: { indent?: number; lineFactor?: number; firstLineDecor?: (top: number) => DrawOp; decor?: (top: number, h: number) => DrawOp; keepWithNext?: number } = {}): void {
  const { L } = ctx;
  const indent = opts.indent ?? 0;
  const lines = breakLines(segs, L.contentWidth - indent, measure);
  const factor = opts.lineFactor ?? 1.5;
  lines.forEach((line, i) => {
    const size = lineMaxSize(line, ctx.base);
    const h = size * factor;
    L.ensure(h + (i === lines.length - 1 ? (opts.keepWithNext ?? 0) : 0));
    const top = L.y;
    if (opts.decor) L.draw(opts.decor(top, h));
    if (i === 0 && opts.firstLineDecor) L.draw(opts.firstLineDecor(top));
    L.draw(lineOp(L, line, L.left + indent, top, h, size));
    L.y += h;
  });
}

function layoutBlock(ctx: Ctx, block: Block, next: Block | undefined): void {
  const { L, styles, base } = ctx;
  const bodyLine = base * 1.5;
  switch (block.kind) {
    case "heading": {
      const size = base * (HEADING_SCALE[block.level - 1] ?? 1);
      L.space(size * (block.level <= 2 ? 0.9 : 0.7));
      flow(ctx, segments(block.inlines, styles, { size, color: COLORS.heading, bold: true }), {
        lineFactor: 1.3,
        keepWithNext: next ? bodyLine * 1.5 : 0,
      });
      if (block.level === 1) {
        const top = L.y + 2;
        L.draw((c) => c.rect(L.left, L.top(top), L.left + L.contentWidth, L.top(top) - 0.6, { fill: COLORS.rule }));
        L.y += 4;
      }
      L.space(size * 0.35);
      return;
    }
    case "paragraph":
      flow(ctx, segments(block.inlines, styles, { size: base, color: COLORS.text }));
      L.space(base * 0.75);
      return;
    case "quote": {
      const bar = (top: number, h: number): DrawOp => (c) => c.rect(L.left + 2, L.top(top), L.left + 4.5, L.top(top + h), { fill: COLORS.rule });
      flow(ctx, segments(block.inlines, styles, { size: base, color: COLORS.muted, italic: true }), { indent: 16, decor: bar });
      L.space(base * 0.75);
      return;
    }
    case "list": {
      for (const item of block.items) {
        const indent = 6 + item.depth * 18 + 16;
        const markerStyle = styles.get({ size: base, color: COLORS.text });
        const marker = item.marker === "•" ? (item.depth % 2 === 0 ? "•" : "–") : item.marker;
        const mw = measure(marker, markerStyle);
        const markerOp =
          (top: number): DrawOp =>
          (c) => {
            const baseline = L.top(top) - ((bodyLine - base) / 2 + base * 0.8);
            c.text(markerStyle.chain, marker, L.left + indent - 5 - mw, baseline, base, { color: COLORS.text });
          };
        flow(ctx, segments(item.inlines, styles, { size: base, color: COLORS.text }), { indent, firstLineDecor: markerOp });
        L.space(base * 0.15);
      }
      L.space(base * 0.6);
      return;
    }
    case "code": {
      const style = styles.get({ size: base, color: COLORS.text, code: true });
      const pad = 6;
      const lineH = style.size * 1.45;
      const lines = breakLines(
        block.lines.map((t, i) => ({ text: i < block.lines.length - 1 ? `${t}\n` : t, style })),
        L.contentWidth - 2 * pad,
        measure,
        { preserveSpaces: true },
      );
      let i = 0;
      while (i < lines.length) {
        L.ensure(lineH + 2 * pad);
        const avail = L.contentHeight - L.y - 2 * pad;
        const n = Math.max(1, Math.min(lines.length - i, Math.floor(avail / lineH)));
        const top = L.y;
        const h = n * lineH + 2 * pad;
        L.draw((c) => c.rect(L.left, L.top(top), L.left + L.contentWidth, L.top(top + h), { fill: COLORS.codeBg, radius: 3 }));
        for (let k = 0; k < n; k++) L.draw(lineOp(L, lines[i + k]!, L.left + pad, top + pad + k * lineH, lineH, style.size));
        L.y += h;
        i += n;
        if (i < lines.length) L.newPage();
      }
      L.space(base * 0.75);
      return;
    }
    case "rule": {
      L.ensure(base);
      const top = L.y + base / 2;
      L.draw((c) => c.rect(L.left, L.top(top), L.left + L.contentWidth, L.top(top) - 0.75, { fill: COLORS.rule }));
      L.y += base;
      L.space(base * 0.5);
      return;
    }
    case "table":
      layoutTable(ctx, block);
      L.space(base * 0.75);
      return;
  }
}

function layoutTable(ctx: Ctx, block: Extract<Block, { kind: "table" }>): void {
  const { L, styles } = ctx;
  const size = ctx.base * 0.92;
  const pad = 4;
  const lineH = size * 1.4;
  const ncols = Math.max(block.header.length, ...block.rows.map((r) => r.length));
  if (ncols === 0) return;
  const rows: { cells: Segment<Style>[][]; header: boolean }[] = [
    { cells: Array.from({ length: ncols }, (_, i) => segments(block.header[i] ?? [], styles, { size, color: COLORS.heading, bold: true })), header: true },
    ...block.rows.map((r) => ({ cells: Array.from({ length: ncols }, (_, i) => segments(r[i] ?? [], styles, { size, color: COLORS.text })), header: false })),
  ];
  // Auto layout: natural (single-line) and minimum (longest unbreakable piece) widths.
  const natural = new Array<number>(ncols).fill(0);
  const minimum = new Array<number>(ncols).fill(0);
  for (const row of rows) {
    row.cells.forEach((segs, i) => {
      natural[i] = Math.max(natural[i]!, segs.reduce((w, s) => w + measure(s.text, s.style), 0));
      for (const s of segs) {
        for (const word of s.text.split(/\s+/)) {
          if (!word) continue;
          const wide = /[\u2e80-\u9fff\uac00-\ud7af\uf900-\ufaff\uff00-\uffef]/u.test(word);
          const w = wide ? Math.max(...Array.from(word).map((ch) => measure(ch, s.style))) : measure(word, s.style);
          minimum[i] = Math.max(minimum[i]!, w);
        }
      }
    });
  }
  const avail = L.contentWidth;
  const nat = natural.map((w) => w + 2 * pad + 0.5);
  let widths: number[];
  if (nat.reduce((a, b) => a + b, 0) <= avail) widths = nat;
  else {
    const mins = minimum.map((w) => Math.min(w + 2 * pad + 0.5, avail / 2));
    const sumMin = mins.reduce((a, b) => a + b, 0);
    if (sumMin >= avail) widths = mins.map((w) => (avail * w) / sumMin);
    else {
      const extra = avail - sumMin;
      const flex = nat.map((w, i) => Math.max(0, w - mins[i]!));
      const sumFlex = flex.reduce((a, b) => a + b, 0) || 1;
      widths = mins.map((w, i) => w + (extra * flex[i]!) / sumFlex);
    }
  }
  const xs = [L.left];
  for (const w of widths) xs.push(xs[xs.length - 1]! + w);

  const laidOut = rows.map((row) => ({ header: row.header, cells: row.cells.map((segs, i) => breakLines(segs, widths[i]! - 2 * pad, measure)) }));
  const headerRow = laidOut[0]!;
  const headerLines = Math.max(1, ...headerRow.cells.map((c) => c.length));
  const headerH = headerLines * lineH + 2 * pad;
  const hasHeader = block.header.some((c) => inlineText(c).trim() !== "");

  const drawChunk = (cells: Line<Style>[][], from: number, n: number, header: boolean) => {
    const top = L.y;
    const h = n * lineH + 2 * pad;
    for (let col = 0; col < ncols; col++) {
      const x0 = xs[col]!;
      const x1 = xs[col + 1]!;
      L.draw((c) => c.rect(x0, L.top(top), x1, L.top(top + h), { ...(header ? { fill: COLORS.tableHeadBg } : {}), stroke: COLORS.border, lineWidth: 0.5 }));
      const lines = cells[col]!;
      for (let k = 0; k < n && from + k < lines.length; k++) {
        L.draw(lineOp(L, lines[from + k]!, x0 + pad, top + pad + k * lineH, lineH, size, block.align[col] ?? "left", x1 - x0 - 2 * pad));
      }
    }
    L.y += h;
  };

  for (const [r, row] of laidOut.entries()) {
    if (r === 0 && !hasHeader) continue;
    const total = Math.max(1, ...row.cells.map((c) => c.length));
    let from = 0;
    while (from < total) {
      const fresh = L.y === 0;
      // Repeat the header row at the top of each new page.
      if (fresh && r > 0 && hasHeader && headerH + lineH + 2 * pad <= L.contentHeight) drawChunk(headerRow.cells, 0, headerLines, true);
      const avail = L.contentHeight - L.y - 2 * pad;
      const n = Math.min(total - from, Math.floor(avail / lineH));
      if (!fresh && (n < 1 || (from === 0 && n < total))) {
        // Keep a row together when it fits on a fresh page.
        const freshAvail = L.contentHeight - (hasHeader ? headerH : 0) - 2 * pad;
        if (n < 1 || total * lineH <= freshAvail) {
          L.newPage();
          continue;
        }
      }
      const take = Math.max(1, n);
      drawChunk(row.cells, from, take, row.header);
      from += take;
      if (from < total) L.newPage();
    }
  }
}

function drawPage(doc: PDFDocument, size: [number, number], ops: DrawOp[], footer: { text: string; style: Style } | null): PDFPage {
  const page = doc.addPage(size);
  const canvas = new PageCanvas(doc, page);
  const links: LinkBox[] = [];
  for (const op of ops) op(canvas, links);
  if (footer) {
    const w = measure(footer.text, footer.style);
    canvas.text(footer.style.chain, footer.text, (size[0] - w) / 2, 28, footer.style.size, { color: footer.style.color });
  }
  canvas.commit();
  for (const l of links) {
    const ctx = doc.context;
    const annot = ctx.obj({
      Type: "Annot",
      Subtype: "Link",
      Rect: [l.x0, l.y0, l.x1, l.y1],
      Border: [0, 0, 0],
      F: 4,
    });
    annot.set(PDFName.of("A"), ctx.obj({ Type: "Action", S: "URI", URI: PDFString.of(l.uri) }));
    page.node.addAnnot(ctx.register(annot));
  }
  return page;
}

/** Text/Markdown → paginated PDF with real, searchable text. */
export async function textToPdf(input: TextToPdfInput): Promise<PdfBytes> {
  if (!input || typeof input.title !== "string" || typeof input.markdown !== "string") {
    throw invalidArg("textToPdf needs { title: string, markdown: string }");
  }
  const paper = input.paper ?? "A4";
  if (paper !== "A4" && paper !== "Letter") throw invalidArg(`Unknown paper size ${String(paper)}`);
  const base = input.fontSizePt ?? 11;
  if (!(base >= 6 && base <= 36)) throw invalidArg("fontSizePt must be between 6 and 36");
  const title = stripControlChars(input.title).trim();
  const markdown = stripControlChars(input.markdown, true);
  const language = input.language ?? input.meta?.language;

  const doc = await createPdf();
  const fonts = await resolveFonts(doc, `${title}\n${markdown}`, { font: input.font, purpose: "text", language, styles: true });
  const styles = new Styles(fonts);
  const size = paperSizePt(paper);
  const L = new Layout(size[0], size[1], { top: 64, right: 60, bottom: 64, left: 60 });
  const ctx: Ctx = { L, styles, base };

  const blocks = parseMarkdown(markdown);
  const first = blocks[0];
  const titleRepeated = first?.kind === "heading" && first.level === 1 && inlineText(first.inlines).trim() === title;
  if (title && !titleRepeated) {
    const tsize = base * 2;
    flow(ctx, [{ text: title, style: styles.get({ size: tsize, color: COLORS.heading, bold: true }) }], { lineFactor: 1.25 });
    L.y += 4;
    const top = L.y;
    L.draw((c) => c.rect(L.left, L.top(top), L.left + L.contentWidth, L.top(top) - 0.75, { fill: COLORS.rule }));
    L.y += base * 1.4;
  }
  blocks.forEach((b, i) => layoutBlock(ctx, b, blocks[i + 1]));

  const pages = L.pages;
  while (pages.length > 1 && pages[pages.length - 1]!.length === 0) pages.pop();
  const showNumbers = (input.pageNumbers ?? true) && pages.length > 1;
  const footerStyle = styles.get({ size: base * 0.8, color: COLORS.muted });
  pages.forEach((ops, i) => drawPage(doc, size, ops, showNumbers ? { text: `${i + 1} / ${pages.length}`, style: footerStyle } : null));

  if (title) doc.setTitle(title, { showInWindowTitleBar: true });
  if (input.author) doc.setAuthor(input.author);
  if (language) doc.setLanguage(language);
  if (input.meta) await applyDocumentMeta(doc, input.meta);
  return savePdf(doc);
}
