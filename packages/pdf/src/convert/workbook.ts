/** A small .xlsx writer: typed cells, styles, merges, widths, frozen titles. No dependency on the source of the data. */
import { esc, Package, relType, XML_HEADER } from "./ooxml.ts";

export interface CellStyle {
  /** Number format code; "" or missing = General. */
  format?: string;
  bold?: boolean;
  italic?: boolean;
  size?: number;
  /** RRGGBB */
  color?: string;
  fill?: string;
  align?: "left" | "center" | "right";
  valign?: "top" | "center" | "bottom";
  wrap?: boolean;
  /** Characters stacked from top to bottom. */
  vertical?: boolean;
  border?: { top?: boolean; right?: boolean; bottom?: boolean; left?: boolean; /** RRGGBB */ color?: string; dashed?: boolean };
}

export interface SheetCell {
  value?: string | number;
  /** Without "=". `value` is its cached result, so readers that do not calculate show it too. */
  formula?: string;
  style?: CellStyle;
}

export interface Sheet {
  name: string;
  rows: (SheetCell | undefined)[][];
  /** Zero-based, inclusive: [row, column, last row, last column]. */
  merges?: [number, number, number, number][];
  /** Column widths in characters. */
  widths?: number[];
  /** Row heights in points; missing = automatic. */
  heights?: (number | undefined)[];
  /** Rows (and columns) that stay in view. */
  freeze?: { rows: number; columns?: number };
  /** Filter buttons on this range. */
  filter?: [number, number, number, number];
  landscape?: boolean;
  /** Column A is the rightmost one. */
  rightToLeft?: boolean;
}

export function columnName(i: number): string {
  let s = "";
  for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}
export const cellRef = (row: number, column: number): string => `${columnName(column)}${row + 1}`;

/** Unique, legal sheet names (31 characters, none of []:*?/\\, no quotes at the ends). */
export function sheetNames(wanted: readonly (string | undefined)[], fallback: (i: number) => string = (i) => `Sheet${i + 1}`): string[] {
  const used = new Set<string>();
  return wanted.map((w, i) => {
    const clean = (w ?? "").replace(/[[\]:*?/\\\u0000-\u001f]/g, " ").replace(/\s+/g, " ").replace(/^['\s]+|['\s]+$/g, "");
    const base = Array.from(clean).slice(0, 31).join("").trim() || fallback(i);
    let name = base;
    for (let n = 2; used.has(name.toLowerCase()) || name.toLowerCase() === "history"; n++) {
      const suffix = ` (${n})`;
      name = Array.from(base).slice(0, 31 - suffix.length).join("") + suffix;
    }
    used.add(name.toLowerCase());
    return name;
  });
}

/** Width in characters of the default font; CJK counts double. */
export const displayWidth = (s: string): number =>
  Math.max(0, ...s.split("\n").map((l) => Array.from(l).reduce((n, ch) => n + (/[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe4f\uff00-\uff60\uffe0-\uffe6]/u.test(ch) ? 2 : 1), 0)));

const BUILTIN: Record<string, number> = { "": 0, "0": 1, "0.00": 2, "#,##0": 3, "#,##0.00": 4, "0%": 9, "0.00%": 10 };

/** Deduplicates styles into the tables of styles.xml. */
class Styles {
  private readonly fonts = new Table();
  private readonly fills = new Table();
  private readonly borders = new Table();
  private readonly formats = new Map<string, number>();
  private readonly xfs = new Table();

  private readonly font: string;

  constructor(font: string) {
    this.font = font;
    this.fonts.add(this.fontXml({}));
    this.fills.add('<fill><patternFill patternType="none"/></fill>');
    this.fills.add('<fill><patternFill patternType="gray125"/></fill>');
    this.borders.add("<border><left/><right/><top/><bottom/><diagonal/></border>");
    this.xfs.add('<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>');
  }

  private fontXml(s: CellStyle): string {
    return `<font>${s.bold ? "<b/>" : ""}${s.italic ? "<i/>" : ""}<sz val="${s.size ?? 11}"/>${s.color ? `<color rgb="FF${s.color}"/>` : ""}<name val="${esc(this.font)}"/></font>`;
  }

  id(s: CellStyle | undefined): number {
    if (!s) return 0;
    const font = this.fonts.add(this.fontXml(s));
    const fill = s.fill ? this.fills.add(`<fill><patternFill patternType="solid"><fgColor rgb="FF${s.fill}"/><bgColor indexed="64"/></patternFill></fill>`) : 0;
    const b = s.border ?? {};
    const side = (n: string, on?: boolean) => (on ? `<${n} style="${b.dashed ? "dashed" : "thin"}"><color ${b.color ? `rgb="FF${b.color}"` : 'auto="1"'}/></${n}>` : `<${n}/>`);
    const border = this.borders.add(`<border>${side("left", b.left)}${side("right", b.right)}${side("top", b.top)}${side("bottom", b.bottom)}<diagonal/></border>`);
    const f = s.format ?? "";
    let format = BUILTIN[f];
    if (format === undefined) {
      format = this.formats.get(f) ?? 164 + this.formats.size;
      this.formats.set(f, format);
    }
    const align = s.align || s.valign || s.wrap || s.vertical ? `<alignment${s.align ? ` horizontal="${s.align}"` : ""}${s.valign ? ` vertical="${s.valign}"` : ""}${s.vertical ? ' textRotation="255"' : ""}${s.wrap ? ' wrapText="1"' : ""}/>` : "";
    return this.xfs.add(
      `<xf numFmtId="${format}" fontId="${font}" fillId="${fill}" borderId="${border}" xfId="0"${format ? ' applyNumberFormat="1"' : ""}${font ? ' applyFont="1"' : ""}${fill ? ' applyFill="1"' : ""}${border ? ' applyBorder="1"' : ""}${align ? ` applyAlignment="1">${align}</xf>` : "/>"}`,
    );
  }

  xml(): string {
    const formats = [...this.formats].map(([code, id]) => `<numFmt numFmtId="${id}" formatCode="${esc(code)}"/>`);
    return (
      `${XML_HEADER}<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">` +
      (formats.length ? `<numFmts count="${formats.length}">${formats.join("")}</numFmts>` : "") +
      this.fonts.xml("fonts") +
      this.fills.xml("fills") +
      this.borders.xml("borders") +
      '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
      this.xfs.xml("cellXfs") +
      '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>'
    );
  }
}

class Table {
  private readonly ids = new Map<string, number>();
  add(xml: string): number {
    const known = this.ids.get(xml);
    if (known !== undefined) return known;
    this.ids.set(xml, this.ids.size);
    return this.ids.size - 1;
  }
  xml(name: string): string {
    return `<${name} count="${this.ids.size}">${[...this.ids.keys()].join("")}</${name}>`;
  }
}

function sheetXml(s: Sheet, styles: Styles, first: boolean): string {
  const columns = Math.max(0, ...s.rows.map((r) => r.length), s.widths?.length ?? 0);
  const widths = Array.from({ length: columns }, (_, c) => {
    const w = s.widths?.[c] ?? Math.max(0, ...s.rows.map((r) => displayWidth(String(r[c]?.value ?? "")))) * 1.1 + 2;
    return Math.min(90, Math.max(4, w));
  });
  const rows = s.rows
    .map((row, r) => {
      const cells = row
        .map((cell, c) => {
          if (!cell) return "";
          const id = styles.id(cell.style);
          const at = `<c r="${cellRef(r, c)}"${id ? ` s="${id}"` : ""}`;
          const { value, formula } = cell;
          const f = formula ? `<f>${esc(formula)}</f>` : "";
          if (typeof value === "number" && Number.isFinite(value)) return `${at}>${f}<v>${value}</v></c>`;
          if (f) return `${at}${typeof value === "string" ? ` t="str">${f}<v>${esc(value)}</v>` : `>${f}`}</c>`;
          // Excel allows 32 767 characters in a cell.
          if (typeof value === "string" && value !== "") return `${at} t="inlineStr"><is><t${/^\s|\s$|\n/.test(value) ? ' xml:space="preserve"' : ""}>${esc(value.slice(0, 32767))}</t></is></c>`;
          return id ? `${at}/>` : "";
        })
        .join("");
      const h = s.heights?.[r];
      return cells || h ? `<row r="${r + 1}"${h ? ` ht="${h.toFixed(1)}" customHeight="1"` : ""}>${cells}</row>` : "";
    })
    .join("");
  const f = s.freeze;
  const fc = f?.columns ?? 0;
  const pane =
    f && (f.rows || fc)
      ? `<pane${fc ? ` xSplit="${fc}"` : ""}${f.rows ? ` ySplit="${f.rows}"` : ""} topLeftCell="${cellRef(f.rows, fc)}" activePane="${fc && f.rows ? "bottomRight" : fc ? "topRight" : "bottomLeft"}" state="frozen"/>`
      : "";
  const merges = (s.merges ?? []).filter(([a, b, c, d]) => c > a || d > b);
  return (
    `${XML_HEADER}<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">` +
    '<sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>' +
    `<sheetViews><sheetView${s.rightToLeft ? ' rightToLeft="1"' : ""}${first ? ' tabSelected="1"' : ""} workbookViewId="0">${pane}</sheetView></sheetViews><sheetFormatPr defaultRowHeight="15"/>` +
    (columns ? `<cols>${widths.map((w, c) => `<col min="${c + 1}" max="${c + 1}" width="${w.toFixed(2)}" customWidth="1"/>`).join("")}</cols>` : "") +
    `<sheetData>${rows}</sheetData>` +
    (s.filter ? `<autoFilter ref="${cellRef(s.filter[0], s.filter[1])}:${cellRef(s.filter[2], s.filter[3])}"/>` : "") +
    (merges.length ? `<mergeCells count="${merges.length}">${merges.map(([a, b, c, d]) => `<mergeCell ref="${cellRef(a, b)}:${cellRef(c, d)}"/>`).join("")}</mergeCells>` : "") +
    '<pageMargins left="0.5" right="0.5" top="0.6" bottom="0.6" header="0.3" footer="0.3"/>' +
    `<pageSetup orientation="${s.landscape ? "landscape" : "portrait"}" fitToWidth="1" fitToHeight="0"/></worksheet>`
  );
}

const quoteName = (n: string): string => `'${n.replace(/'/g, "''")}'`;

export function writeWorkbook(sheets: readonly Sheet[], opts: { title?: string; font?: string } = {}): Uint8Array {
  const pkg = new Package("xl", "xl/workbook.xml");
  const styles = new Styles(opts.font ?? "Calibri");
  const names = sheetNames(sheets.map((s) => s.name));
  const defined: string[] = [];
  const entries = sheets.map((s, i) => {
    const path = `xl/worksheets/sheet${i + 1}.xml`;
    pkg.part(path, sheetXml(s, styles, i === 0), "vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml");
    const n = quoteName(names[i]!);
    if (s.filter) defined.push(`<definedName name="_xlnm._FilterDatabase" localSheetId="${i}" hidden="1">${esc(`${n}!$${columnName(s.filter[1])}$${s.filter[0] + 1}:$${columnName(s.filter[3])}$${s.filter[2] + 1}`)}</definedName>`);
    // Titles repeat on every printed page.
    if (s.freeze?.rows) defined.push(`<definedName name="_xlnm.Print_Titles" localSheetId="${i}">${esc(`${n}!$1:$${s.freeze.rows}`)}</definedName>`);
    return `<sheet name="${esc(names[i]!)}" sheetId="${i + 1}" r:id="${pkg.link("xl/workbook.xml", relType("worksheet"), path)}"/>`;
  });
  pkg.part("xl/styles.xml", styles.xml(), "vnd.openxmlformats-officedocument.spreadsheetml.styles+xml");
  pkg.link("xl/workbook.xml", relType("styles"), "xl/styles.xml");
  pkg.part(
    "xl/workbook.xml",
    `${XML_HEADER}<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><bookViews><workbookView xWindow="0" yWindow="0" windowWidth="24000" windowHeight="12000"/></bookViews><sheets>${entries.join("")}</sheets>` +
      `${defined.length ? `<definedNames>${defined.join("")}</definedNames>` : ""}</workbook>`,
    "vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml",
  );
  return pkg.build(opts.title);
}
