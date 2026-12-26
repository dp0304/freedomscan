/** OcrDocument → text, Markdown and CSV. */
import { rulesByBlock } from "./parts.ts";
import { asDocument, type DocBlock, type DocInput, documentTables, documentText as plainText, isFurniture, type OcrDocument, type TableBlock, tableGrid, type TextBlock } from "@freedomscan/ocr";

export interface TextOptions {
  /** Running headers, footers and page numbers. Default false. */
  headersAndFooters?: boolean;
  /** Text of seals and stamps. Default false. */
  stamps?: boolean;
}

/** Plain text in reading order; table cells are separated by tabs. */
export function documentToText(doc: DocInput, opts: TextOptions = {}): string {
  return plainText(doc, { headersAndFooters: opts.headersAndFooters ?? false, stamps: opts.stamps ?? false });
}

export interface MarkdownOptions extends TextOptions {
  /** Tables with merged cells: "blank" (default) leaves the covered cells empty, "html" writes an HTML table. */
  mergedCells?: "blank" | "html";
}

/** GitHub-flavoured Markdown. */
export function documentToMarkdown(input: DocInput, opts: MarkdownOptions = {}): string {
  const doc = asDocument(input);
  const tables = new Map(documentTables(doc).map((t) => [t.id, t]));
  const out: string[] = [];
  let list = false;
  for (const p of doc.pages) {
    const rules = rulesByBlock(p, p.blocks.filter((b) => !isFurniture(b)));
    for (const b of p.blocks) {
      if (!opts.headersAndFooters && isFurniture(b)) continue;
      if (b.type === "stamp" && !opts.stamps) continue;
      if (rules.has(b.id) && out.length) {
        out.push("", "---");
        list = false;
      }
      const md = blockToMarkdown(b, tables, opts);
      if (!md) continue;
      // Items of one list follow each other without a blank line.
      const item = b.type === "text" && b.role === "list";
      if (out.length && !(item && list)) out.push("");
      out.push(md);
      list = item;
    }
  }
  return `${out.join("\n")}\n`;
}

function blockToMarkdown(b: DocBlock, tables: ReadonlyMap<string, TableBlock>, opts: MarkdownOptions): string {
  if (b.type === "table") {
    const t = tables.get(b.id);
    return t ? tableToMarkdown(t, opts) : ""; // continued pages are part of the first table
  }
  if (b.type !== "text") return b.text ? escapeMarkdown(b.text) : "";
  return textToMarkdown(b);
}

function textToMarkdown(b: TextBlock): string {
  if (b.role === "title") return `# ${oneLine(b.text)}`;
  if (b.role === "heading") return `${"#".repeat(Math.min(6, (b.level ?? 2) + 1))} ${oneLine(b.text)}`;
  if (b.role === "list" && b.marker) {
    const body = escapeMarkdown(b.text.slice(b.marker.length).trimStart()).replace(/\n/g, "\n  ");
    const n = /^(\d{1,3})[.)]$/.exec(b.marker.trim());
    if (n) return `${n[1]}. ${body}`;
    if (/^[•·●○▪■□◆◇▶►–—\-*✓✔]$/.test(b.marker.trim())) return `- ${body}`;
    return `- ${escapeMarkdown(b.marker.trim())} ${body}`;
  }
  const text = escapeMarkdown(b.text).replace(/\t/g, "    ").replace(/\n/g, "  \n");
  return b.style.bold && b.text.length < 200 ? `**${text.replace(/ {2}\n/g, "**  \n**")}**` : text;
}

/** Text of a heading: nothing in it can start a list, only a "#" at its end would be lost. */
const oneLine = (s: string): string => escapeInline(s.replace(/\s*[\n\t]\s*/g, " ")).replace(/#+$/, (m) => `\\${m}`);

const escapeInline = (s: string): string => s.replace(/([\\`*_[\]<>|])/g, "\\$1");

/** Only what would change the meaning: marks at the start of a line, and inline marks around words. */
export function escapeMarkdown(s: string): string {
  return escapeInline(s)
    .replace(/^(\s*)([#+-])(?=\s)/gm, "$1\\$2")
    .replace(/^(\s*\d{1,9})([.)])(?=\s)/gm, "$1\\$2");
}

export function tableToMarkdown(t: TableBlock, opts: Pick<MarkdownOptions, "mergedCells"> = {}): string {
  if (opts.mergedCells === "html" && t.cells.some((c) => c.rowSpan > 1 || c.columnSpan > 1)) return tableToHtml(t);
  const cell = (s: string) => escapeMarkdown(s).replace(/\s*\n\s*/g, "<br>");
  const rows = tableGrid(t).map((r) => `| ${r.map(cell).join(" | ")} |`);
  // Markdown tables cannot do without a title row.
  const head = t.headerRows ? rows : [`|${"  |".repeat(t.columns)}`, ...rows];
  const align = Array.from({ length: t.columns }, (_, c) => {
    const body = t.cells.filter((x) => x.column === c && x.columnSpan === 1 && x.row >= t.headerRows && x.text);
    const right = body.filter((x) => x.align === "right").length;
    const center = body.filter((x) => x.align === "center").length;
    return right > body.length / 2 ? "---:" : center > body.length / 2 ? ":---:" : "---";
  });
  return [head[0], `| ${align.join(" | ")} |`, ...head.slice(1)].join("\n");
}

const escHtml = (s: string): string => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** Bare `<table>` with spans; `style` may add attributes per cell. */
export function tableToHtml(t: TableBlock, style: (c: TableBlock["cells"][number]) => string = () => ""): string {
  const byRow: TableBlock["cells"][] = Array.from({ length: t.rows }, () => []);
  for (const c of t.cells) byRow[c.row]!.push(c);
  const row = (cells: TableBlock["cells"], header: boolean) =>
    `<tr>${cells
      .slice()
      .sort((a, b) => a.column - b.column)
      .map((c) => {
        const tag = header ? "th" : "td";
        return `<${tag}${c.rowSpan > 1 ? ` rowspan="${c.rowSpan}"` : ""}${c.columnSpan > 1 ? ` colspan="${c.columnSpan}"` : ""}${style(c)}>${escHtml(c.text).replace(/\n/g, "<br>")}</${tag}>`;
      })
      .join("")}</tr>`;
  const head = byRow.slice(0, t.headerRows).map((r) => row(r, true)).join("");
  const body = byRow.slice(t.headerRows).map((r) => row(r, false)).join("");
  return `<table>${head ? `<thead>${head}</thead>` : ""}<tbody>${body}</tbody></table>`;
}

export interface CsvOptions {
  /** Only this table (block id). */
  table?: string;
  /** Default ",". Excel in many European countries wants ";". */
  separator?: "," | ";" | "\t";
  /** Byte order mark, so Excel reads the file as UTF-8. Default true. */
  bom?: boolean;
}

const csvValue = (v: string, sep: string): string => {
  // A leading = + - @ would run as a formula when the file is opened (numbers may keep their sign).
  const s = /^[=+\-@\t\r]/.test(v) && !/^[-+]?[\d.,\s]+%?$/.test(v) ? `'${v}` : v;
  return s.includes('"') || s.includes(sep) || /[\r\n]/.test(s) || /^\s|\s$/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

/** Tables as CSV, one after the other with an empty line between; without tables, the text line by line. */
export function documentToCsv(input: DocInput, opts: CsvOptions = {}): string {
  const doc: OcrDocument = asDocument(input);
  const sep = opts.separator ?? ",";
  const write = (rows: readonly (readonly string[])[]) => rows.map((r) => r.map((v) => csvValue(v, sep)).join(sep)).join("\r\n");
  const all = documentTables(doc);
  const tables = opts.table ? all.filter((t) => t.id === opts.table) : all;
  let out: string;
  if (tables.length) out = tables.map((t) => write(tableGrid(t))).join("\r\n\r\n");
  else if (opts.table) out = "";
  else out = write(documentToText(doc).split("\n").map((l) => l.split("\t")));
  return `${opts.bom === false ? "" : "\ufeff"}${out}${out ? "\r\n" : ""}`;
}
