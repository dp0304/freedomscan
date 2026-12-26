/**
 * Editable Word text: paragraphs, headings, lists and tables in the order they are read, spaced as
 * printed. Every page of the original starts a page in Word; the body text keeps its font sizes and
 * line pitch, so the page breaks fall where they were.
 */
import { type DocBlock, type DocPage, isFurniture, type OcrDocument, type PageRule, type StampBlock, type TableBlock, type TextBlock, textWidth } from "@freedomscan/ocr";
import { fitSize, hex } from "../fonts.ts";
import type { Pictures } from "../media.ts";
import { type Package, relType, XML_HEADER } from "../ooxml.ts";
import type { Paper } from "../paper.ts";
import { rulesByBlock, styledParts } from "../parts.ts";
import { type Band, bandsOf, columnOf, furniture, PageGeometry } from "../geometry.ts";
import { anchoredPicture, inlinePicture } from "./drawing.ts";
import { furniturePart, readPageNumber } from "./furniture.ts";
import type { ListItem, Lists } from "./lists.ts";
import { tableXml } from "./table.ts";
import { type BaseStyle, paragraph, type ParaProps, rightToLeft, run, runProps, spacer, type TabStop, tw, W_NS } from "./xml.ts";

export interface DocxContext {
  pkg: Package;
  pictures: Pictures;
  lists: Lists;
  base: BaseStyle;
  /** Sizes of the heading styles in points, by style id. */
  styles: Map<string, { size: number; bold: boolean }>;
  /** Next id of a drawing; unique in the document. */
  nextId(): number;
}

export const DOCUMENT_PART = "word/document.xml";

/** Room the mark of a list item needs before a tab, page px. */
const markWidth = (b: TextBlock): number => (textWidth(b.marker ?? "", b.style) + 0.15) * b.style.size;

/** Mark of an empty paragraph that only makes room: its size must not make the line higher. */
const TINY = '<w:sz w:val="2"/><w:szCs w:val="2"/>';

type Item = { kind: "p"; props: ParaProps; content: string; /** Nothing may be added to it. */ fixed?: boolean } | { kind: "table"; xml: string };

/** Text column in points. `extra`: how much wider it is in Word than printed. */
interface Column {
  left: number;
  right: number;
  extra: number;
}

interface Section {
  items: Item[];
  type: "nextPage" | "continuous";
  geometry: PageGeometry;
  margins: { top: number; right: number; bottom: number; left: number; header: number; footer: number };
  columns: { width: number; space: number; extra: number }[];
  header: string;
  footer: string;
  pageStart?: number;
}

export interface FlowOptions {
  paper?: Paper;
  /** false: pages follow each other without page breaks. */
  pageBreaks?: boolean;
  headersAndFooters?: boolean;
}

/** `<w:body>` content. */
export async function flowBody(doc: OcrDocument, ctx: DocxContext, opts: FlowOptions): Promise<string> {
  const sections: Section[] = [];
  const parts = new Map<string, string>(); // header/footer XML → relationship id
  const partId = (xml: string, kind: "header" | "footer"): string => {
    const key = `${kind}${xml}`;
    let id = parts.get(key);
    if (!id) {
      const n = parts.size + 1;
      const tag = kind === "header" ? "hdr" : "ftr";
      ctx.pkg.part(`word/${kind}${n}.xml`, `${XML_HEADER}<w:${tag} ${W_NS}>${xml}</w:${tag}>`, `vnd.openxmlformats-officedocument.wordprocessingml.${kind}+xml`);
      id = ctx.pkg.link(DOCUMENT_PART, relType(kind), `word/${kind}${n}.xml`);
      parts.set(key, id);
    }
    return id;
  };
  const numbers = pageNumbers(doc.pages);
  const pages = doc.pages.map((page) => new PageGeometry(page, opts.paper, true));
  // Pages of one document share their margins: a scan is off by a few millimetres from sheet to sheet.
  const frames = pages.map((g) => {
    const bands = bandsOf(g.page);
    const body = bands.flatMap((b) => b.columns.flat());
    const column = columnOf(body, g);
    const boxes = body.map((b) => g.box(b.box));
    return { g, bands, column, top: Math.min(g.height * 0.9, ...boxes.map((b) => b[1])), bottom: Math.max(g.height * 0.1, ...boxes.map((b) => b[3])) };
  });
  const alike = (a: PageGeometry, b: PageGeometry) => Math.abs(a.width - b.width) < 3 && Math.abs(a.height - b.height) < 3 && a.page.vertical === b.page.vertical && a.fromRight === b.fromRight;

  for (let i = 0; i < frames.length; i++) {
    const { g, bands, column } = frames[i]!;
    const group = frames.filter((f) => alike(f.g, g) && f.bands.length);
    const own = bands.length ? column : { left: g.width * 0.12, right: g.width * 0.88 };
    const near = group.filter((f) => Math.abs(f.column.left - own.left) < 24 && Math.abs(f.column.right - own.right) < 60);
    const left = near.length ? median(near.map((f) => f.column.left)) : own.left;
    const right = near.length ? Math.max(...near.map((f) => f.column.right - f.column.left)) + left : own.right;
    const top = near.length ? Math.min(...near.map((f) => f.top)) : g.height * 0.1;
    const edge = furniture(g.page);
    const shown = opts.headersAndFooters !== false;
    const fields = { page: numbers.consecutive, total: numbers.total === doc.pages.length };
    const span = { left: own.left, right: Math.max(own.right, own.left + (right - left)) };
    const lines = marginRules(g.page, edge);
    const head = shown ? furniturePart(edge.top, g, span, ctx.base, "top", fields, lines.top) : null;
    const foot = shown ? furniturePart(edge.bottom, g, span, ctx.base, "bottom", fields, lines.bottom) : null;
    const lowest = near.length ? Math.max(...near.map((f) => f.bottom)) : g.height * 0.9;
    const free = g.height - lowest;
    const margins = {
      top: Math.max(4, top - 1, (head?.extent ?? 0) + 1),
      left: Math.max(4, left),
      right: Math.max(4, g.width - right),
      // Leave some of the empty space below the text as slack: fonts differ by a percent or two.
      bottom: Math.max(6, foot ? g.height - foot.extent + 2 : 0, free - Math.min(48, free * 0.6)),
      header: head ? Math.max(4, head.distance) : 30,
      footer: foot ? Math.max(4, foot.distance) : 30,
    };
    const header = head ? partId(g.fromRight ? rightToLeft(head.xml) : head.xml, "header") : "";
    const footer = foot ? partId(g.fromRight ? rightToLeft(foot.xml) : foot.xml, "footer") : "";
    const page = new PageWriter(g, ctx, [...lines.top, ...lines.bottom]);
    page.y = margins.top;
    for (const s of g.page.blocks) if (s.type === "stamp") await page.stamp(s);

    bands.forEach((_, b) => page.markLists(bands[b]!));
    let first = true;
    for (const band of bands.length ? bands : [{ columns: [[]] } as Band]) {
      const cols = band.columns.length > 1 ? columnLayout(band, g, own.left, right - left) : [];
      const prev = sections[sections.length - 1];
      const sameSetup = prev && alike(prev.geometry, g) && prev.header === header && prev.footer === footer && !cols.length && !prev.columns.length && closeMargins(prev.margins, margins);
      let section: Section;
      if (sameSetup) section = prev;
      else {
        section = { items: [], type: first ? (i === 0 || opts.pageBreaks !== false ? "nextPage" : "continuous") : "continuous", geometry: g, margins, columns: cols, header, footer };
        if (i === 0 && first && numbers.consecutive && numbers.first !== 1) section.pageStart = numbers.first;
        sections.push(section);
      }
      if (cols.length && !first && prev) {
        // The space above side-by-side texts goes before their section: programs disagree on where the
        // other columns start when the first one begins with a space.
        const start = Math.min(...band.columns.flat().map((b) => g.box(b.box)[1])) - 2;
        page.skipTo(start);
      }
      page.open(section, first && i > 0 && section === prev && opts.pageBreaks !== false);
      const start = page.y;
      let deepest = start;
      for (let c = 0; c < band.columns.length; c++) {
        page.y = start;
        if (c > 0) page.columnBreak();
        const box: Column = cols.length ? { ...columnOf(band.columns[c]!, g), extra: cols[c]!.extra } : { left: own.left, right: Math.max(own.right, own.left + (right - left)), extra: 0 };
        for (const block of band.columns[c]!) await page.block(block, box);
        deepest = Math.max(deepest, page.y);
      }
      page.y = deepest;
      first = false;
    }
    page.lastRules({ left: own.left, right: Math.max(own.right, own.left + (right - left)), extra: 0 });
    page.close();
  }
  // A section without a header of its own shows the one before; an empty one stops that.
  for (const kind of ["header", "footer"] as const) if (sections.some((s) => s[kind])) for (const s of sections) s[kind] ||= partId("<w:p/>", kind);
  return serialize(sections);
}

const median = (v: number[]): number => v.slice().sort((a, b) => a - b)[v.length >> 1]!;
const closeMargins = (a: Section["margins"], b: Section["margins"]): boolean => Math.abs(a.left - b.left) < 6 && Math.abs(a.right - b.right) < 24 && Math.abs(a.top - b.top) < 90;

function columnLayout(band: Band, g: PageGeometry, left: number, width: number): Section["columns"] {
  const boxes = band.columns.map((c) => columnOf(c, g));
  return boxes.map((b, i) => {
    const from = i ? b.left : left;
    const next = boxes[i + 1];
    // A name that is as wide as its column would wrap in a font that runs a little wider: let it use the gutter.
    const extra = next ? Math.max(0, Math.min(0.6 * (next.left - b.right), next.left - b.right - 8)) : 0;
    const to = next ? b.right + extra : Math.max(b.right, left + width);
    return { width: Math.max(20, to - from), space: next ? Math.max(4, next.left - b.right - extra) : 0, extra };
  });
}

/** Lines under the running header and above the footer belong to those. */
function marginRules(page: DocPage, edge: { top: readonly TextBlock[]; bottom: readonly TextBlock[] }): { top: PageRule[]; bottom: PageRule[] } {
  if (page.vertical || !page.rules) return { top: [], bottom: [] };
  const reach = 3 * Math.max(12, ...[...edge.top, ...edge.bottom].map((b) => b.style.size));
  const body = page.blocks.filter((b) => !isFurniture(b) && b.type !== "stamp");
  const headEnd = Math.max(...edge.top.map((b) => b.box[3]));
  const footStart = Math.min(...edge.bottom.map((b) => b.box[1]));
  return {
    top: edge.top.length ? page.rules.filter((r) => r.y0 > headEnd - 4 && r.y0 < headEnd + reach && !body.some((b) => b.box[1] < r.y0)) : [],
    bottom: edge.bottom.length ? page.rules.filter((r) => r.y0 < footStart + 4 && r.y0 > footStart - reach && !body.some((b) => b.box[3] > r.y0)) : [],
  };
}

/** Do the printed page numbers count up? Then they become fields. */
function pageNumbers(pages: readonly DocPage[]): { consecutive: boolean; first: number; total?: number } {
  const found = pages.map((p) => {
    for (const b of p.blocks) if (b.type === "text" && (b.role === "pageNumber" || b.role === "footer" || b.role === "header") && /page|頁|页|ページ|^\W*\d+\W*$/i.test(b.text)) {
      const n = readPageNumber(b.text);
      if (n) return n;
    }
    return null;
  });
  const first = found[0]?.number;
  const consecutive = first !== undefined && found.every((n, i) => !n || n.number === first + i);
  const total = found.find((n) => n?.total !== undefined)?.total;
  return { consecutive, first: first ?? 1, ...(total !== undefined ? { total } : {}) };
}

class PageWriter {
  /** How far down the page the text has come, points. */
  y = 0;
  private section!: Section;
  private breakBefore = false;
  /** Drawings that hang on the next paragraph. */
  private pending = "";
  /** Pictures in the text so far: the column they stand in and how far down they reach. */
  private readonly shown: { left: number; y0: number; y1: number }[] = [];
  private readonly lists = new Map<TextBlock, ListItem>();
  private readonly g: PageGeometry;
  private readonly ctx: DocxContext;
  /** Separating lines that are still to be drawn, by the block below them. */
  private readonly rules: Map<string, PageRule[]>;

  /** `drawn`: lines that belong to the header or footer. */
  constructor(g: PageGeometry, ctx: DocxContext, drawn: readonly PageRule[]) {
    this.g = g;
    this.ctx = ctx;
    this.rules = rulesByBlock({ ...g.page, rules: g.page.rules?.filter((r) => !drawn.includes(r)) ?? [] }, g.page.blocks.filter((b) => !isFurniture(b)));
  }

  open(section: Section, pageBreak: boolean): void {
    this.section = section;
    this.breakBefore ||= pageBreak;
  }

  markLists(band: Band): void {
    for (const c of band.columns) {
      const text = c.filter((b): b is TextBlock => b.type === "text");
      for (const [b, item] of this.ctx.lists.assign(text, this.ctx.base.lang, (x) => ({ left: Math.max(0, x.indent.left) * this.g.k, hanging: Math.max(0, -x.indent.first) * this.g.k, mark: markWidth(x) * this.g.k }))) this.lists.set(b, item);
    }
  }

  /**
   * The break has a paragraph of its own: Word leaves the space above a paragraph in the column where
   * the paragraph starts, other programs move it along with the text.
   */
  columnBreak(): void {
    const pending = this.pending;
    this.pending = "";
    this.push({ line: 1, rule: "exact", mark: TINY }, '<w:r><w:br w:type="column"/></w:r>', true);
    this.pending = pending;
    this.y += 1;
  }

  private push(props: ParaProps, content: string, fixed = false): void {
    this.section.items.push({ kind: "p", props: { ...props, ...(this.breakBefore ? { pageBreakBefore: true } : {}) }, content: this.pending + content, fixed });
    this.breakBefore = false;
    this.pending = "";
  }

  /** Space above a block that cannot carry it by itself (tables). */
  private gap(space: number): void {
    const last = this.section.items[this.section.items.length - 1];
    if (last?.kind === "p" && !last.fixed && !this.breakBefore && !this.pending) {
      last.props.after = (last.props.after ?? 0) + Math.max(0, space);
    } else if (last || this.breakBefore || this.pending || space > 2) {
      const height = Math.max(1, space);
      this.push({ line: height, rule: "exact", mark: TINY }, "");
    }
  }

  /** Empty space down to `y`. */
  skipTo(y: number): void {
    if (y - this.y < 2) return;
    this.gap(y - this.y);
    this.y = y;
  }

  /** A separating line is the lower border of a paragraph one point high. */
  private rule(r: PageRule, column: Column): void {
    const [x0, y0, x1, y1] = this.g.box([r.x0, r.y0, r.x1, r.y1]);
    const before = Math.max(0, (y0 + y1) / 2 - 1 - this.y);
    this.y += before + 1;
    this.push({ before, line: 1, rule: "exact", left: Math.max(0, x0 - column.left), right: Math.max(0, column.right + column.extra - x1), under: { width: r.width * this.g.k, ...(r.dashed ? { dashed: true } : {}), ...(r.color ? { color: hex(r.color) } : {}) }, mark: TINY }, "", true);
  }

  async block(b: DocBlock, column: Column): Promise<void> {
    for (const r of this.rules.get(b.id) ?? []) this.rule(r, column);
    this.rules.delete(b.id);
    if (b.type === "text") this.text(b, column);
    else if (b.type === "table") this.table(b, column);
    else if (b.type === "figure") await this.figure(b, column);
  }

  private text(b: TextBlock, column: Column): void {
    if (!b.text) return;
    const { g, ctx } = this;
    const k = g.k;
    const rows = Math.max(1, g.rows(b.lines).length);
    const list = this.lists.get(b);
    const styleId = b.role === "title" ? "Title" : b.role === "heading" ? `Heading${b.level ?? 2}` : b.role === "caption" ? "Caption" : undefined;
    const side = b.align === "left" || b.align === "justify";
    // An item of one line starts at its mark; in Word it hangs like its neighbours.
    const hang = list && list.hanging > 1 && b.indent.first * k > -1 ? list.hanging : 0;
    const left = side ? Math.max(0, b.indent.left * k) + hang : 0;
    // A single line ends where its text ends; as an indent that would make it wrap as soon as a word is added.
    const right = (b.align === "right" || (side && b.lineHeight && b.indent.right > b.style.size) ? Math.max(0, b.indent.right * k) : 0) + (b.align === "center" || b.align === "right" || b.lineHeight ? column.extra : 0);
    const first = side ? Math.max(-left, b.indent.first * k - hang) : 0;
    const width = Math.max(20, column.right + column.extra - column.left - left - right);
    const text = list ? b.text.slice(b.marker!.length).trimStart() : b.text;
    // A line with tabs cannot wrap in a useful way; its size stays.
    const measured = b.style.size * k;
    const size = b.tabs?.length ? Math.max(1, Math.round(measured * 2) / 2) : fitSize(text, b.style, measured, width + 1, rows, list ? 0 : first);
    const box = g.box(b.box);
    let line = b.lineHeight ? b.lineHeight * k : size * 1.3;
    const centre = (box[1] + box[3]) / 2;
    let top = centre - (rows * line) / 2;
    if (rows === 1 && top < this.y) {
      // Close to the line above: take what is there rather than pushing the page down.
      line = Math.max(size * 1.05, Math.min(line, 2 * (centre - this.y)));
      top = centre - line / 2;
    }
    const before = Math.max(0, top - this.y);
    this.y += before + rows * line;
    const inherited = styleId ? ctx.styles.get(styleId) : undefined;
    const props: ParaProps = {
      ...(styleId ? { style: styleId } : {}),
      before,
      line,
      rule: "exact",
      align: b.align,
      left,
      right,
      first,
      ...(list ? { list: list.id } : {}),
      ...(b.fill ? { fill: hex(b.fill) } : {}),
    };
    if (b.tabs?.length) {
      const tabs: TabStop[] = b.tabs.map((t) => ({ at: Math.max(1, t * k) }));
      // The last piece of a line at the right edge of the column stays there; in a wider font it would wrap.
      const end = box[2] - column.left;
      const room = column.right + column.extra - column.left;
      if (rows === 1 && end > room - 1.5 * size && b.tabs[b.tabs.length - 1]! * k > 0.4 * room) tabs[tabs.length - 1] = { at: Math.min(end, room), align: "right" };
      props.tabs = tabs;
    }
    // A mark that hangs is followed by a tab up to the text, in lists Word does not number as well.
    let shown = text;
    if (!list && b.marker && -first > Math.max(1, markWidth(b) * k) && !b.tabs?.length) shown = `${b.marker}\t${b.text.slice(b.marker.length).trimStart()}`;
    const extra = inherited ? { inherited } : {};
    const content = b.runs?.length && shown === b.text ? styledParts(b).map((p) => run(p.text, runProps(p.style, Math.round(((size * p.style.size) / b.style.size) * 2) / 2, ctx.base, extra))).join("") : run(shown, runProps(b.style, size, ctx.base, extra));
    this.push(props, content);
  }

  private table(t: TableBlock, column: { left: number }): void {
    const box = this.g.box(this.g.fromRight ? t.box : [t.columnEdges[0]!, t.rowEdges[0]!, t.columnEdges[t.columns]!, t.rowEdges[t.rows]!]);
    const space = Math.max(0, box[1] - this.y);
    this.gap(space);
    this.section.items.push({ kind: "table", xml: tableXml(t, this.g, this.ctx.base, { indent: box[0] - column.left }) });
    this.y += space + box[3] - box[1];
  }

  private async figure(b: DocBlock, column: { left: number; right: number }): Promise<void> {
    const m = await this.ctx.pictures.block(this.g.page, b);
    const [x0, y0, x1, y1] = this.g.box(b.box);
    if (!m) return;
    const rel = this.ctx.pkg.link(DOCUMENT_PART, relType("image"), this.ctx.pkg.media(m));
    const id = this.ctx.nextId();
    // Physical size: in vertical pages the reading frame is turned, pictures are not.
    const width = (b.box[2] - b.box[0]) * this.g.k;
    const height = (b.box[3] - b.box[1]) * this.g.k;
    // Something stands next to it (a code in the corner of an invoice): then it keeps its place. Text
    // that runs around it has to flow around it in Word too.
    const near = this.g.page.blocks
      .filter((s) => s !== b && s.type !== "stamp" && s.type !== "figure")
      .map((s) => this.g.box(s.box))
      .filter((o) => Math.min(o[3], y1) - Math.max(o[1], y0) > 0.5 * Math.min(o[3] - o[1], y1 - y0));
    // Of several pictures side by side the first takes the room, the others stand next to it.
    const beside = this.shown.some((o) => o.left === column.left && Math.min(o.y1, y1) - Math.max(o.y0, y0) > 0.5 * Math.min(o.y1 - o.y0, y1 - y0));
    if (near.length || beside) {
      const wrap = near.some((o) => o[0] < x1 - 2 && o[2] > x0 + 2);
      this.pending += anchoredPicture(rel, { id, name: `Picture ${id}`, width, height, x: b.box[0] * this.g.k, y: b.box[1] * this.g.k, wrap });
      return;
    }
    this.shown.push({ left: column.left, y0, y1 });
    const before = Math.max(0, y0 - this.y);
    this.y += before + y1 - y0;
    const mid = (x0 + x1) / 2 - (column.left + column.right) / 2;
    const slack = column.right - column.left - (x1 - x0);
    const align = Math.abs(mid) < 0.1 * slack + 4 ? "center" : mid > 0.4 * slack ? "right" : "left";
    const left = align === "left" ? Math.max(0, x0 - column.left) : 0;
    this.push({ before, rule: "auto", align, left, mark: TINY }, inlinePicture(rel, { id, name: `Picture ${id}`, width: Math.min(width, column.right - column.left + 2), height: Math.min(1, (column.right - column.left + 2) / width) * height }));
  }

  /** Stamps keep their exact place, behind the text. */
  async stamp(s: StampBlock): Promise<void> {
    const m = await this.ctx.pictures.block(this.g.page, s);
    if (!m) return;
    const id = this.ctx.nextId();
    const k = this.g.k;
    this.pending += anchoredPicture(this.ctx.pkg.link(DOCUMENT_PART, relType("image"), this.ctx.pkg.media(m)), {
      id,
      name: `Stamp ${id}`,
      width: (s.box[2] - s.box[0]) * k,
      height: (s.box[3] - s.box[1]) * k,
      x: s.box[0] * k,
      y: s.box[1] * k,
      behind: true,
    });
  }

  lastRules(column: Column): void {
    for (const r of this.rules.get("") ?? []) this.rule(r, column);
  }

  /** Whatever still waits for a paragraph gets one (a page with nothing but pictures, an empty page). */
  close(): void {
    if (this.pending || this.breakBefore || !this.section.items.length) this.push({ line: 1, rule: "exact", mark: TINY }, "");
  }
}

function sectionProps(s: Section): string {
  const { width, height } = s.geometry.frame;
  const vertical = s.geometry.page.vertical;
  const m = s.margins;
  // Margins are in reading direction; Word wants them for the sheet.
  const [top, right, bottom, left] = vertical ? [m.left, m.top, m.right, m.bottom] : s.geometry.fromRight ? [m.top, m.left, m.bottom, m.right] : [m.top, m.right, m.bottom, m.left];
  return (
    "<w:sectPr>" +
    (s.header ? `<w:headerReference w:type="default" r:id="${s.header}"/>` : "") +
    (s.footer ? `<w:footerReference w:type="default" r:id="${s.footer}"/>` : "") +
    `<w:type w:val="${s.type}"/><w:pgSz w:w="${tw(width)}" w:h="${tw(height)}"${width > height ? ' w:orient="landscape"' : ""}/>` +
    `<w:pgMar w:top="${tw(top)}" w:right="${tw(right)}" w:bottom="${tw(bottom)}" w:left="${tw(left)}" w:header="${tw(m.header)}" w:footer="${tw(m.footer)}" w:gutter="0"/>` +
    (s.pageStart !== undefined ? `<w:pgNumType w:start="${s.pageStart}"/>` : "") +
    (s.columns.length
      ? `<w:cols w:num="${s.columns.length}" w:space="${tw(s.columns[0]!.space)}" w:equalWidth="0">${s.columns.map((c, i) => `<w:col w:w="${tw(c.width)}"${i < s.columns.length - 1 ? ` w:space="${tw(c.space)}"` : ""}/>`).join("")}</w:cols>`
      : '<w:cols w:space="720"/>') +
    (vertical ? '<w:textDirection w:val="tbRl"/>' : "") +
    (s.geometry.fromRight ? "<w:bidi/>" : "") +
    "</w:sectPr>"
  );
}

function serialize(sections: Section[]): string {
  let out = "";
  sections.forEach((s, i) => {
    const last = i === sections.length - 1;
    const props = sectionProps(s);
    const items = s.items.slice();
    // Word wants a paragraph after a table at the end, and a section ends in one.
    if (!items.length || items[items.length - 1]!.kind === "table") items.push({ kind: "p", props: { line: 1, rule: "exact", mark: TINY }, content: "" });
    const turned = s.geometry.fromRight ? rightToLeft : (xml: string): string => xml;
    items.forEach((it, j) => {
      if (it.kind === "table") {
        out += turned(it.xml);
        // Two tables in a row would grow together.
        if (items[j + 1]?.kind === "table") out += spacer(1);
      } else out += turned(paragraph(!last && j === items.length - 1 ? { ...it.props, section: props } : it.props, it.content));
    });
    if (last) out += props;
  });
  return out;
}
