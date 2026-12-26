/** OcrDocument → .xlsx: tables as typed cells with merges, borders and widths as printed. */
import { asDocument, type DocBlock, type DocInput, type DocPage, documentTables, isFurniture, type OcrDocument, type TableBlock, type TableCell, type TextBlock } from "@freedomscan/ocr";
import { invalidArg } from "../errors.ts";
import { cellValue, usesDecimalComma, type ValueHints } from "./cell-value.ts";
import { type CjkLanguage, cjkLanguage, complexScript, hex } from "./fonts.ts";
import { pageFrame } from "./paper.ts";
import { type CellStyle, displayWidth, type Sheet, type SheetCell, sheetNames, writeWorkbook } from "./workbook.ts";

export type OfficeLanguage = "en" | "zh-Hant" | "zh-Hans";

export interface XlsxOptions {
  /**
   * "tables" (default): one sheet per table; a document without tables gives one sheet per page. The boxes of
   * a form that lie under each other in one frame are one table to the eye and share a sheet.
   * "pages": one sheet per page with everything on it. "single": the whole document on one sheet.
   */
  sheets?: "tables" | "pages" | "single";
  title?: string;
  /** For the names of sheets. Default: the language of the document. */
  language?: OfficeLanguage;
}

const NAMES: Record<OfficeLanguage, { table: string; page: string; all: string }> = {
  en: { table: "Table", page: "Page", all: "Document" },
  "zh-Hant": { table: "表格", page: "頁", all: "文件" },
  "zh-Hans": { table: "表格", page: "页", all: "文档" },
};

export const uiLanguage = (doc: OcrDocument): OfficeLanguage => {
  const l = doc.languages[0] ?? "en";
  return l === "zh-Hant" || l === "zh-Hans" ? l : "en";
};

/** A font that has the characters; Excel stores one name per cell. */
export function sheetFont(languages: readonly string[]): string {
  if (!languages.some((l) => /^(zh|ja|ko)/.test(l))) return complexScript(languages)?.sans ?? "Calibri";
  const fonts: Record<CjkLanguage, string> = { "zh-Hans": "Microsoft YaHei", "zh-Hant": "Microsoft JhengHei", ja: "Yu Gothic", ko: "Malgun Gothic" };
  return fonts[cjkLanguage(languages)];
}

/** Excel character widths: 7 px of 96 per inch for Calibri 11. */
const CHAR_PT = 5.25;

export async function documentToXlsx(input: DocInput, opts: XlsxOptions = {}): Promise<Uint8Array> {
  const doc = asDocument(input);
  const language = opts.language ?? uiLanguage(doc);
  const names = NAMES[language];
  const tables = documentTables(doc);
  const mode = opts.sheets ?? "tables";
  const hints: ValueHints = { decimalComma: usesDecimalComma(tables.flatMap((t) => t.cells.map((c) => c.text))) };
  const pageOf = new Map(doc.pages.map((p) => [p.page, p]));
  let sheets: Sheet[];
  if (mode === "tables" && tables.length) {
    const groups = framed(tables, (t) => t.page);
    const wanted = groups.map(([t]) => titleAbove(pageOf.get(t!.page)!, t!));
    const unique = sheetNames(wanted, (i) => `${names.table} ${i + 1}`);
    sheets = groups.map((group, i) => {
      const [t] = group;
      const high = group.reduce((h, g) => h + g.rowEdges[g.rows]! - g.rowEdges[0]!, 0);
      const wide = t!.columnEdges[t!.columns]! - t!.columnEdges[0]! > high * 1.2;
      return { name: unique[i]!, ...groupCells(group, pageOf.get(t!.page)!, hints), ...(pageOf.get(t!.page)!.rtl ? { rightToLeft: true } : {}), landscape: wide, ...(group.length === 1 && t!.headerRows && t!.rows > 12 ? { freeze: { rows: t!.headerRows } } : {}) };
    });
  } else if (mode === "single") {
    const sheet: Sheet = { name: names.all, rows: [], merges: [], widths: [], heights: [], ...(doc.pages.some((p) => p.rtl) ? { rightToLeft: true } : {}) };
    const all = doc.pages.flatMap((p) => [...p.blocks.filter((b) => b.type !== "stamp" && !isFurniture(b)).map((b) => ({ b, p }))]);
    const joined = new Map(tables.map((t) => [t.id, t]));
    for (const { b, p } of all) {
      if (b.type === "table") {
        const t = joined.get(b.id); // later pages of a table are part of the first
        if (t) append(sheet, tableCells(t, p, hints), true);
      } else append(sheet, textRows([b], p, hints), false);
    }
    sheets = [sheet];
  } else {
    sheets = doc.pages.map((p) => {
      const sheet: Sheet = { name: language === "en" ? `${names.page} ${p.page}` : `第 ${p.page} ${names.page}`, rows: [], merges: [], widths: [], heights: [], ...(p.rtl ? { rightToLeft: true } : {}) };
      for (const part of runs(p)) append(sheet, part.tables.length ? groupCells(part.tables, p, hints) : textRows(part.text, p, hints), !!part.tables.length);
      return sheet;
    });
  }
  if (!sheets.length) sheets = [{ name: names.all, rows: [] }];
  return writeWorkbook(sheets, { font: sheetFont(doc.languages), ...(opts.title ? { title: opts.title } : {}) });
}

type Grid = Pick<Sheet, "rows"> & Required<Pick<Sheet, "merges" | "widths" | "heights">>;

/** Short heading or caption right above the table: a better name than "Table 3". */
function titleAbove(page: DocPage, table: TableBlock): string | undefined {
  const i = page.blocks.findIndex((b) => b.id === table.id);
  const b = page.blocks[i - 1];
  if (b?.type !== "text" || !(b.role === "heading" || b.role === "title" || b.role === "caption")) return undefined;
  const t = b.text.replace(/\s+/g, " ").trim();
  return t && displayWidth(t) <= 31 ? t : undefined;
}

function tableCells(t: TableBlock, page: DocPage, hints: ValueHints): Grid {
  const { k } = pageFrame(page);
  const rows: (SheetCell | undefined)[][] = Array.from({ length: t.rows }, () => new Array<SheetCell | undefined>(t.columns).fill(undefined));
  const merges: Grid["merges"] = [];
  const widths = Array.from({ length: t.columns }, (_, c) => Math.max(5, ((t.columnEdges[c + 1]! - t.columnEdges[c]!) * k) / CHAR_PT));
  const heights: (number | undefined)[] = new Array<number | undefined>(t.rows).fill(undefined);
  const color = { ...(t.lineColor ? { color: hex(t.lineColor) } : {}), ...(t.lineDashed ? { dashed: true } : {}) };
  for (const c of t.cells) {
    const header = c.row < t.headerRows;
    const v = header ? ({ kind: "text", text: c.text } as const) : cellValue(c.text, hints);
    const lines = Math.max(c.text.split("\n").length, c.lines.length);
    const style = cellStyle(c, color, header, v.kind === "number" ? v.format : undefined, v.kind === "text" && !c.vertical && (lines > 1 || displayWidth(c.text) > widthOf(widths, c) + 1));
    rows[c.row]![c.column] = { value: v.kind === "number" ? v.value : v.text, style };
    if (c.rowSpan > 1 || c.columnSpan > 1) {
      const r1 = Math.min(t.rows, c.row + c.rowSpan) - 1;
      const c1 = Math.min(t.columns, c.column + c.columnSpan) - 1;
      merges.push([c.row, c.column, r1, c1]);
      // Excel draws the border of a merged range from each of its cells.
      for (let r = c.row; r <= r1; r++) for (let q = c.column; q <= c1; q++) if (r !== c.row || q !== c.column) rows[r]![q] = { style: { ...(c.fill ? { fill: hex(c.fill) } : {}), border: { top: r === c.row && c.borders.top, bottom: r === r1 && c.borders.bottom, left: q === c.column && c.borders.left, right: q === c1 && c.borders.right, ...color } } };
    } else if (v.kind === "number") {
      // A number that does not fit shows as #####.
      widths[c.column] = Math.max(widths[c.column]!, displayWidth(c.text) * 1.15 + 1.5);
    }
    if (c.vertical) heights[c.row] = Math.max(heights[c.row] ?? 0, (Array.from(c.text).length * 14 + 6) / c.rowSpan);
    else if (lines > 1) heights[c.row] = Math.max(heights[c.row] ?? 0, (lines * 15.5) / c.rowSpan);
  }
  return { rows, merges, widths, heights };
}

const widthOf = (widths: readonly number[], c: TableCell): number => widths.slice(c.column, c.column + c.columnSpan).reduce((a, b) => a + b, 0);

function cellStyle(c: TableCell, color: { color?: string; dashed?: boolean }, header: boolean, format: string | undefined, wrap: boolean): CellStyle {
  const b = c.borders;
  return {
    ...(format ? { format } : {}),
    ...(c.style.bold || header ? { bold: true } : {}),
    ...(c.style.color ? { color: hex(c.style.color) } : {}),
    ...(c.fill ? { fill: hex(c.fill) } : {}),
    align: c.align,
    valign: c.valign === "middle" ? "center" : c.valign,
    ...(wrap ? { wrap: true } : {}),
    ...(c.vertical ? { vertical: true } : {}),
    ...(b.top || b.right || b.bottom || b.left ? { border: { ...b, ...color } } : {}),
  };
}

/** Blocks of a page as tables (those of one frame together) and stretches of text between them. */
function runs(p: DocPage): { tables: TableBlock[]; text: DocBlock[] }[] {
  const out: { tables: TableBlock[]; text: DocBlock[] }[] = [];
  for (const b of p.blocks) {
    if (b.type === "stamp") continue;
    const last = out[out.length - 1];
    if (b.type === "table") {
      if (last?.tables.length && sharesFrame(last.tables[last.tables.length - 1]!, b)) last.tables.push(b);
      else out.push({ tables: [b], text: [] });
    } else if (last && !last.tables.length) last.text.push(b);
    else out.push({ tables: [], text: [b] });
  }
  return out;
}

/** Ruled tables right under each other whose outer edges meet: the head, the goods and the sums of a mainland invoice, the boxes of a customs form. */
function sharesFrame(a: TableBlock, b: TableBlock): boolean {
  if (a.ruling !== "full" || b.ruling !== "full") return false;
  const near = (0.15 * (a.rowEdges[a.rows]! - a.rowEdges[0]!)) / a.rows;
  return Math.max(Math.abs(b.rowEdges[0]! - a.rowEdges[a.rows]!), Math.abs(b.columnEdges[0]! - a.columnEdges[0]!), Math.abs(b.columnEdges[b.columns]! - a.columnEdges[a.columns]!)) <= near;
}

function framed<T extends TableBlock>(tables: readonly T[], page: (t: T) => number): T[][] {
  const out: T[][] = [];
  for (const t of tables) {
    const group = out[out.length - 1];
    const above = group?.[group.length - 1];
    if (above && page(above) === page(t) && sharesFrame(above, t)) group!.push(t);
    else out.push([t]);
  }
  return out;
}

/** The tables of one frame under each other on a common set of columns, so that every box keeps its place and width. */
function groupCells(group: readonly TableBlock[], page: DocPage, hints: ValueHints): Grid {
  const [first] = group;
  if (group.length === 1) return tableCells(first!, page, hints);
  const near = 0.006 * (first!.columnEdges[first!.columns]! - first!.columnEdges[0]!);
  const columnEdges: number[] = [];
  for (const x of group.flatMap((t) => t.columnEdges).sort((a, b) => a - b)) if (!columnEdges.length || x - columnEdges[columnEdges.length - 1]! > near) columnEdges.push(x);
  const at = (x: number): number => columnEdges.reduce((best, e, i) => (Math.abs(e - x) < Math.abs(columnEdges[best]! - x) ? i : best), 0);
  const all: Sheet & Grid = { name: "", rows: [], merges: [], widths: [], heights: [] };
  for (const t of group) {
    const cells = t.cells.map((c) => {
      const column = at(t.columnEdges[c.column]!);
      return { ...c, column, columnSpan: Math.max(1, at(t.columnEdges[Math.min(t.columns, c.column + c.columnSpan)]!) - column) };
    });
    append(all, tableCells({ ...t, cells, columnEdges, columns: columnEdges.length - 1 }, page, hints), false);
  }
  return { rows: all.rows, merges: all.merges, widths: all.widths, heights: all.heights };
}

/**
 * Text as rows: a paragraph per row; pieces that stand apart on a line ("Coffee ⇥ 4.50") go to
 * columns that are shared by all lines, so a receipt becomes a usable list.
 */
function textRows(blocks: readonly DocBlock[], page: DocPage, hints: ValueHints): Grid {
  interface Piece {
    x: number;
    text: string;
    bold: boolean;
  }
  const rows: Piece[][] = [];
  for (const b of blocks) {
    if (b.type === "table" || !b.text) continue;
    const t = b.type === "text" ? (b as TextBlock) : null;
    // Where its lines begin: from the right side of a page that is read from there.
    const side = page.rtl ? "right" : "left";
    const start = (page.rtl ? page.width - b.box[2] : b.box[0]) - (t && (t.align === side || t.align === "justify") ? t.indent[side] : 0);
    for (const line of b.text.split("\n")) {
      const parts = line.split("\t");
      rows.push(parts.map((text, i) => ({ x: i === 0 ? start : start + (t?.tabs?.[i - 1] ?? i * 80), text: text.trim(), bold: t?.style.bold ?? false })));
    }
  }
  // Column starts: cluster where pieces begin; the first column is where lines begin.
  const starts = rows.filter((r) => r.length > 1).flatMap((r) => r.slice(1).map((p) => p.x)).sort((a, b) => a - b);
  const gap = page.width * 0.06;
  const groups: number[][] = [];
  for (const x of starts) {
    const g = groups[groups.length - 1];
    if (g && x - g[g.length - 1]! < gap) g.push(x);
    else groups.push([x]);
  }
  const anchors = groups.map((g) => g.reduce((a, b) => a + b, 0) / g.length);
  const cells = rows.map((r) => {
    const out: (SheetCell | undefined)[] = [];
    r.forEach((p, i) => {
      let c = 0;
      if (i > 0) {
        c = 1 + anchors.reduce((best, a, j) => (Math.abs(a - p.x) < Math.abs(anchors[best]! - p.x) ? j : best), 0);
        while (out[c]) c++;
      }
      const v = cellValue(p.text, hints);
      const style: CellStyle = { ...(p.bold ? { bold: true } : {}), ...(v.kind === "number" && v.format ? { format: v.format } : {}), ...(v.kind === "number" ? { align: "right" as const } : {}) };
      out[c] = { value: v.kind === "number" ? v.value : p.text, ...(Object.keys(style).length ? { style } : {}) };
    });
    return Array.from(out, (v) => v);
  });
  const widths = Array.from({ length: anchors.length + 1 }, (_, c) => {
    const own = cells.filter((r) => r.length > 1 || anchors.length === 0).map((r) => displayWidth(String(r[c]?.value ?? "")));
    return Math.min(60, Math.max(10, ...own.map((w) => w * 1.1 + 2)));
  });
  return { rows: cells, merges: [], widths, heights: [] };
}

function append(s: Sheet, g: Grid, space: boolean): void {
  if (!g.rows.length) return;
  if (space && s.rows.length) s.rows.push([]);
  const at = s.rows.length;
  s.rows.push(...g.rows);
  for (const [a, b, c, d] of g.merges) s.merges!.push([a + at, b, c + at, d]);
  g.widths.forEach((w, i) => (s.widths![i] = Math.max(s.widths![i] ?? 0, w)));
  g.heights.forEach((h, i) => (s.heights![at + i] = h));
  if (space) s.rows.push([]);
}

/** Tables (rows × cells) → .xlsx, one sheet per table; numbers, dates, percentages and amounts are typed. */
export async function tablesToXlsx(tables: string[][][], opts: { sheetNames?: string[]; title?: string } = {}): Promise<Uint8Array> {
  if (!Array.isArray(tables) || tables.length === 0) throw invalidArg("tablesToXlsx needs at least one table");
  if (tables.some((t) => !Array.isArray(t) || t.some((r) => !Array.isArray(r)))) throw invalidArg("Each table must be an array of rows (arrays of strings)");
  const names = sheetNames(tables.map((_, i) => opts.sheetNames?.[i]));
  const text = tables.flat(2).join("");
  const sheets = tables.map((t, i): Sheet => {
    const hints: ValueHints = { decimalComma: usesDecimalComma(t.flat()) };
    return {
      name: names[i]!,
      rows: t.map((r) =>
        r.map((raw): SheetCell | undefined => {
          const s = String(raw ?? "");
          if (s === "") return undefined;
          const v = cellValue(s, hints);
          if (v.kind === "text") return { value: s, ...(s.includes("\n") ? { style: { wrap: true, valign: "top" as const } } : {}) };
          return { value: v.value, ...(v.format ? { style: { format: v.format } } : {}) };
        }),
      ),
    };
  });
  const languages = /[\u3040-\u30ff]/.test(text) ? ["ja"] : /[\u4e00-\u9fff]/.test(text) ? ["zh-Hans"] : [];
  return writeWorkbook(sheets, { font: sheetFont(languages), ...(opts.title ? { title: opts.title } : {}) });
}
