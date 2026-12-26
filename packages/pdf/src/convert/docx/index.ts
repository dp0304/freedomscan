/** OcrDocument → .docx. */
import type { DocInput, DocPage, OcrDocument, TextBlock, TextStyle } from "@freedomscan/ocr";
import { asDocument } from "@freedomscan/ocr";
import { cjkLanguage, complexScript, officeFonts, westernTag } from "../fonts.ts";
import { type PictureSource, Pictures } from "../media.ts";
import { Package, relType, XML_HEADER } from "../ooxml.ts";
import { type Paper, pageFrame } from "../paper.ts";
import { exactBody } from "./exact.ts";
import { type DocxContext, DOCUMENT_PART, flowBody } from "./flow.ts";
import { Lists } from "./lists.ts";
import { type BaseStyle, complexFont, fontTag, langTag, W_NS } from "./xml.ts";

export interface DocxOptions extends PictureSource {
  /** "flow" (default): text to edit. "exact": every line where it was on the page. */
  mode?: "flow" | "exact";
  /** Document title in the file properties. */
  title?: string;
  /** Paper for scans without a known resolution. Default: by the page's shape. */
  paper?: Paper;
  /** Start every page of the original on a new page (flow only). Default true. */
  pageBreaks?: boolean;
  /** Running headers, footers and page numbers become Word's own (flow only). Default true. */
  headersAndFooters?: boolean;
}

const WML = "vnd.openxmlformats-officedocument.wordprocessingml";

export async function documentToDocx(input: DocInput, opts: DocxOptions = {}): Promise<Uint8Array> {
  const read = asDocument(input);
  const doc = { ...read, pages: read.pages.map(fromStart) };
  const pkg = new Package("word", DOCUMENT_PART);
  const base = baseStyle(doc);
  let id = 0;
  const ctx: DocxContext = { pkg, pictures: new Pictures(opts), lists: new Lists(), base, styles: headingStyles(doc, base), nextId: () => ++id };
  const body = opts.mode === "exact" ? await exactBody(doc, ctx, opts) : await flowBody(doc, ctx, opts);
  pkg.part(DOCUMENT_PART, `${XML_HEADER}<w:document ${W_NS}><w:body>${body}</w:body></w:document>`, `${WML}.document.main+xml`);
  pkg.part("word/styles.xml", stylesXml(ctx), `${WML}.styles+xml`);
  pkg.link(DOCUMENT_PART, relType("styles"), "word/styles.xml");
  pkg.part("word/settings.xml", settingsXml(), `${WML}.settings+xml`);
  pkg.link(DOCUMENT_PART, relType("settings"), "word/settings.xml");
  if (!ctx.lists.empty) {
    pkg.part("word/numbering.xml", ctx.lists.xml(), `${WML}.numbering+xml`);
    pkg.link(DOCUMENT_PART, relType("numbering"), "word/numbering.xml");
  }
  return pkg.build(opts.title);
}

/** On a page read from right to left "left" is for Word the side where lines start: the right one. */
function fromStart(p: DocPage): DocPage {
  if (!p.rtl) return p;
  const other = { left: "right", right: "left", center: "center", justify: "justify" } as const;
  return {
    ...p,
    blocks: p.blocks.map((b) => {
      if (b.type === "text") return { ...b, align: other[b.align], indent: { left: b.indent.right, right: b.indent.left, first: b.indent.first } };
      if (b.type === "table") return { ...b, cells: b.cells.map((c) => ({ ...c, align: other[c.align], borders: { ...c.borders, left: c.borders.right, right: c.borders.left } })) };
      return b;
    }),
  };
}

interface Weighted {
  style: TextStyle;
  size: number;
  n: number;
}

/** Size and typeface most of the text has. */
function baseStyle(doc: OcrDocument): BaseStyle {
  const all: Weighted[] = [];
  for (const p of doc.pages) {
    const { k } = pageFrame(p);
    for (const b of p.blocks) {
      if (b.type === "text") all.push({ style: b.style, size: b.style.size * k, n: b.text.length });
      else if (b.type === "table") for (const c of b.cells) all.push({ style: c.style, size: c.style.size * k, n: c.text.length });
    }
  }
  const lang = cjkLanguage(doc.languages);
  const complex = complexScript(doc.languages);
  const other = { western: westernTag(doc.languages), ...(complex ? { complex } : {}) };
  if (!all.length) return { size: 11, style: { family: "sans" }, lang, ...other };
  const by = (key: (w: Weighted) => string): Weighted[] => {
    const m = new Map<string, { n: number; items: Weighted[] }>();
    for (const w of all) {
      const e = m.get(key(w)) ?? { n: 0, items: [] };
      e.n += w.n;
      e.items.push(w);
      m.set(key(w), e);
    }
    return [...m.values()].sort((a, b) => b.n - a.n)[0]!.items;
  };
  const size = by((w) => String(Math.round(w.size * 2) / 2))[0]!.size;
  const face = by((w) => `${w.style.family}|${JSON.stringify(officeFonts(w.style, lang))}`)[0]!.style;
  return { size: Math.max(4, Math.round(size * 2) / 2), style: { family: face.family, ...(face.font ? { font: face.font } : {}) }, lang, ...other };
}

const STYLES: { id: string; name: string; level?: number; pick: (b: TextBlock) => boolean; fallback: number }[] = [
  { id: "Title", name: "Title", pick: (b) => b.role === "title", fallback: 20 },
  { id: "Heading1", name: "heading 1", level: 0, pick: (b) => b.role === "heading" && b.level === 1, fallback: 16 },
  { id: "Heading2", name: "heading 2", level: 1, pick: (b) => b.role === "heading" && (b.level ?? 2) === 2, fallback: 14 },
  { id: "Heading3", name: "heading 3", level: 2, pick: (b) => b.role === "heading" && b.level === 3, fallback: 12 },
  { id: "Caption", name: "caption", pick: (b) => b.role === "caption", fallback: 10 },
];

/** Heading styles look like the headings of this document, so new ones the user adds fit in. */
function headingStyles(doc: OcrDocument, base: BaseStyle): Map<string, { size: number; bold: boolean }> {
  const out = new Map<string, { size: number; bold: boolean }>();
  for (const s of STYLES) {
    const found = doc.pages.flatMap((p) => {
      const { k } = pageFrame(p);
      return p.blocks.filter((b): b is TextBlock => b.type === "text" && s.pick(b)).map((b) => ({ size: b.style.size * k, bold: b.style.bold }));
    });
    const sizes = found.map((f) => f.size).sort((a, b) => a - b);
    out.set(s.id, {
      size: sizes.length ? Math.round(sizes[sizes.length >> 1]! * 2) / 2 : s.id === "Caption" ? base.size : Math.max(base.size, s.fallback),
      bold: found.length ? found.filter((f) => f.bold).length * 2 >= found.length : s.id !== "Caption",
    });
  }
  return out;
}

function stylesXml(ctx: DocxContext): string {
  const { base } = ctx;
  const half = Math.round(base.size * 2);
  const named = STYLES.map((s) => {
    const { size, bold } = ctx.styles.get(s.id)!;
    return (
      `<w:style w:type="paragraph" w:styleId="${s.id}"><w:name w:val="${s.name}"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:uiPriority w:val="${s.level === undefined ? 10 : 9}"/><w:qFormat/>` +
      `<w:pPr>${s.id === "Caption" ? "" : "<w:keepNext/>"}${s.level === undefined ? "" : `<w:outlineLvl w:val="${s.level}"/>`}</w:pPr>` +
      `<w:rPr>${bold ? "<w:b/><w:bCs/>" : ""}<w:sz w:val="${Math.round(size * 2)}"/><w:szCs w:val="${Math.round(size * 2)}"/></w:rPr></w:style>`
    );
  });
  return (
    `${XML_HEADER}<w:styles ${W_NS}><w:docDefaults><w:rPrDefault><w:rPr>${fontTag(officeFonts(base.style, base.lang), complexFont(base.style, base))}<w:sz w:val="${half}"/><w:szCs w:val="${half}"/>${langTag(base)}</w:rPr></w:rPrDefault>` +
    '<w:pPrDefault><w:pPr><w:widowControl w:val="0"/><w:spacing w:before="0" w:after="0"/></w:pPr></w:pPrDefault></w:docDefaults>' +
    '<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>' +
    '<w:style w:type="character" w:default="1" w:styleId="DefaultParagraphFont"><w:name w:val="Default Paragraph Font"/><w:uiPriority w:val="1"/><w:semiHidden/></w:style>' +
    '<w:style w:type="table" w:default="1" w:styleId="TableNormal"><w:name w:val="Normal Table"/><w:uiPriority w:val="99"/><w:semiHidden/><w:tblPr><w:tblInd w:w="0" w:type="dxa"/><w:tblCellMar><w:top w:w="0" w:type="dxa"/><w:left w:w="108" w:type="dxa"/><w:bottom w:w="0" w:type="dxa"/><w:right w:w="108" w:type="dxa"/></w:tblCellMar></w:tblPr></w:style>' +
    `${named.join("")}</w:styles>`
  );
}

/** Word 2013+ layout rules; without the compatibility setting files open in "compatibility mode". */
const settingsXml = (): string =>
  `${XML_HEADER}<w:settings ${W_NS}><w:zoom w:percent="100"/><w:defaultTabStop w:val="420"/><w:characterSpacingControl w:val="compressPunctuation"/><w:compat><w:useFELayout/>` +
  '<w:compatSetting w:name="compatibilityMode" w:uri="http://schemas.microsoft.com/office/word" w:val="15"/>' +
  '<w:compatSetting w:name="overrideTableStyleFontSizeAndJustification" w:uri="http://schemas.microsoft.com/office/word" w:val="1"/>' +
  '<w:compatSetting w:name="enableOpenTypeFeatures" w:uri="http://schemas.microsoft.com/office/word" w:val="1"/>' +
  '<w:compatSetting w:name="doNotFlipMirrorIndents" w:uri="http://schemas.microsoft.com/office/word" w:val="1"/></w:compat></w:settings>';
