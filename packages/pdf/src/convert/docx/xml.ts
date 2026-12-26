/** WordprocessingML building blocks. Child order follows the schema: Word refuses files that mix it up. */
import type { TextBlock, TextStyle } from "@freedomscan/ocr";
import { type CjkLanguage, type ComplexScript, hex, isComplex, isFromTheRight, LANG_TAG, officeFonts } from "../fonts.ts";
import { esc } from "../ooxml.ts";

export const W_NS =
  'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" ' +
  'xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" ' +
  'xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture" xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006" ' +
  'xmlns:wps="http://schemas.microsoft.com/office/word/2010/wordprocessingShape" xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office" ' +
  'xmlns:w10="urn:schemas-microsoft-com:office:word"';

/** Points → twentieths of a point. */
export const tw = (pt: number): number => Math.round(pt * 20);
/** Points → EMU. */
export const emu = (pt: number): number => Math.round(pt * 12700);

/** What `Normal` says; runs only carry what differs, so restyling the document stays easy. */
export interface BaseStyle {
  size: number;
  style: Pick<TextStyle, "family" | "font">;
  lang: CjkLanguage;
  /** Language of the words in Latin, Cyrillic and Greek letters. */
  western?: string;
  complex?: ComplexScript;
}

export interface RunExtra {
  /** Character width in percent (exact layout). */
  scale?: number;
  /** Extra space after each character, pt. */
  spacing?: number;
  /** Size the paragraph style already sets. */
  inherited?: { size: number; bold: boolean };
}

/** Run properties for a style at a size in points. */
export function runProps(style: TextStyle, size: number, base: BaseStyle, extra: RunExtra = {}): string {
  const f = officeFonts(style, base.lang);
  const b = officeFonts(base.style, base.lang);
  const from = extra.inherited ?? { size: base.size, bold: false };
  let s = "";
  if (f.latin !== b.latin || f.eastAsia !== b.eastAsia) s += fontTag(f, complexFont(style, base));
  if (style.bold !== from.bold) s += style.bold ? "<w:b/><w:bCs/>" : '<w:b w:val="0"/><w:bCs w:val="0"/>';
  if (style.italic) s += "<w:i/><w:iCs/>";
  if (style.color) s += `<w:color w:val="${hex(style.color)}"/>`;
  if (extra.spacing && Math.abs(extra.spacing) >= 0.05) s += `<w:spacing w:val="${tw(extra.spacing)}"/>`;
  if (extra.scale && Math.round(extra.scale) !== 100) s += `<w:w w:val="${Math.round(extra.scale)}"/>`;
  if (Math.abs(size - from.size) >= 0.25) s += `<w:sz w:val="${Math.round(size * 2)}"/><w:szCs w:val="${Math.round(size * 2)}"/>`;
  if (style.underline) s += '<w:u w:val="single"/>';
  return s;
}

export const complexFont = (style: Pick<TextStyle, "family">, { complex }: Pick<BaseStyle, "complex">): string | undefined => (style.family === "serif" ? complex?.serif : complex?.sans);

export const fontTag = (f: { latin: string; eastAsia: string }, complex = f.latin): string =>
  `<w:rFonts w:ascii="${esc(f.latin)}" w:hAnsi="${esc(f.latin)}" w:eastAsia="${esc(f.eastAsia)}" w:cs="${esc(complex)}"/>`;

/** Text with "\n" as line breaks and "\t" as tabs. */
export function run(text: string, props: string): string {
  if (!text) return "";
  const body = text
    .split(/([\n\t])/)
    .map((t) => (t === "\n" ? "<w:br/>" : t === "\t" ? "<w:tab/>" : t ? `<w:t xml:space="preserve">${esc(t)}</w:t>` : ""))
    .join("");
  const all = props + (isFromTheRight(text) ? "<w:rtl/>" : isComplex(text) ? "<w:cs/>" : "");
  return `<w:r>${all ? `<w:rPr>${all}</w:rPr>` : ""}${body}</w:r>`;
}

export const fieldRun = (instr: "PAGE" | "NUMPAGES", shown: string, props: string): string => {
  const pr = props ? `<w:rPr>${props}</w:rPr>` : "";
  return (
    `<w:r>${pr}<w:fldChar w:fldCharType="begin"/></w:r><w:r>${pr}<w:instrText xml:space="preserve"> ${instr} </w:instrText></w:r>` +
    `<w:r>${pr}<w:fldChar w:fldCharType="separate"/></w:r><w:r>${pr}<w:t>${esc(shown)}</w:t></w:r><w:r>${pr}<w:fldChar w:fldCharType="end"/></w:r>`
  );
};

export interface TabStop {
  /** Points from the left edge of the text column. */
  at: number;
  align?: "left" | "center" | "right";
}

/** Paragraph properties; lengths in points. */
export interface ParaProps {
  style?: string;
  keepNext?: boolean;
  pageBreakBefore?: boolean;
  list?: number;
  tabs?: readonly TabStop[];
  before?: number;
  after?: number;
  /** Line pitch. */
  line?: number;
  rule?: "exact" | "atLeast" | "auto";
  left?: number;
  right?: number;
  /** Extra indent of the first line; negative hangs. */
  first?: number;
  align?: TextBlock["align"];
  /** Background, RRGGBB. */
  fill?: string;
  /** Line under the paragraph; `width` in points. */
  under?: LineLook;
  /** Properties of the paragraph mark (its size counts in empty paragraphs). */
  mark?: string;
  /** Closes a section. */
  section?: string;
}

/** A printed line: thickness in points, RRGGBB. */
export interface LineLook {
  width: number;
  dashed?: boolean;
  color?: string;
}

/** Eighths of a point; Word draws nothing thinner than a quarter point. */
export const borderAttrs = (l: LineLook): string => `w:val="${l.dashed ? "dashed" : "single"}" w:sz="${Math.min(48, Math.max(2, Math.round(l.width * 8)))}" w:space="0" w:color="${l.color ?? "auto"}"`;

export const shade = (fill: string): string => `<w:shd w:val="clear" w:color="auto" w:fill="${fill}"/>`;

export function paragraph(p: ParaProps, content: string): string {
  let s = "";
  if (p.style) s += `<w:pStyle w:val="${p.style}"/>`;
  if (p.keepNext) s += "<w:keepNext/>";
  if (p.pageBreakBefore) s += "<w:pageBreakBefore/>";
  if (p.list) s += `<w:numPr><w:ilvl w:val="0"/><w:numId w:val="${p.list}"/></w:numPr>`;
  if (p.under) s += `<w:pBdr><w:bottom ${borderAttrs(p.under)}/></w:pBdr>`;
  if (p.fill) s += shade(p.fill);
  if (p.tabs?.length) s += `<w:tabs>${p.tabs.map((t) => `<w:tab w:val="${t.align ?? "left"}" w:pos="${Math.max(1, tw(t.at))}"/>`).join("")}</w:tabs>`;
  const before = Math.max(0, tw(p.before ?? 0));
  const after = Math.max(0, tw(p.after ?? 0));
  const line = p.line ? ` w:line="${Math.max(20, tw(p.line))}" w:lineRule="${p.rule ?? "exact"}"` : p.rule === "auto" ? ' w:line="240" w:lineRule="auto"' : "";
  s += `<w:spacing w:before="${before}" w:after="${after}"${line}/>`;
  const first = tw(p.first ?? 0);
  if (p.left || p.right || first || p.list) {
    s += `<w:ind w:left="${tw(p.left ?? 0)}"${p.right ? ` w:right="${tw(p.right)}"` : ""}${first > 0 ? ` w:firstLine="${first}"` : ` w:hanging="${-first}"`}/>`;
  }
  if (p.align && p.align !== "left") s += `<w:jc w:val="${p.align === "justify" ? "both" : p.align}"/>`;
  if (p.mark) s += `<w:rPr>${p.mark}</w:rPr>`;
  if (p.section) s += p.section;
  return `<w:p><w:pPr>${s}</w:pPr>${content}</w:p>`;
}

/** An empty paragraph of a given height: between tables, and where a section must end after one. */
export const spacer = (height: number, extra: Pick<ParaProps, "pageBreakBefore" | "section"> = {}, content = ""): string =>
  paragraph({ line: Math.max(1, height), rule: "exact", mark: '<w:sz w:val="2"/><w:szCs w:val="2"/>', ...extra }, content);

export const langTag = (base: BaseStyle): string => `<w:lang w:val="${base.western ?? "en-US"}" w:eastAsia="${LANG_TAG[base.lang]}"${base.complex ? ` w:bidi="${base.complex.tag}"` : ""}/>`;

/**
 * Paragraphs and tables of a page that is read from right to left. In them Word counts from the side where lines start:
 * "left" is the right edge of the page (`PageGeometry.fromStart`).
 */
export const rightToLeft = (xml: string): string => xml.replaceAll("<w:spacing w:before=", "<w:bidi/><w:spacing w:before=").replaceAll("<w:tblW ", "<w:bidiVisual/><w:tblW ");
