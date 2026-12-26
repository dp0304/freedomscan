/** OcrDocument → .pptx: one slide per page with text boxes, tables and pictures that can be edited. */
import { asDocument, type DocInput, type DocPage, type FigureBlock, type PageRule, type StampBlock, type TableBlock, type TableCell, type TextBlock, type TextStyle } from "@freedomscan/ocr";
import { cropBlock, type RgbaImage } from "@freedomscan/ocr";
import type { RasterImage } from "../types.ts";
import { type ClearText, pageBackground } from "./background.ts";
import { type CjkLanguage, cjkLanguage, type ComplexScript, complexScript, fitSize, hex, isComplex, isFromTheRight, LANG_TAG, officeFonts, westernTag } from "./fonts.ts";
import { PageGeometry } from "./geometry.ts";
import { type PictureSource, Pictures } from "./media.ts";
import { esc, Package, relType, XML_HEADER } from "./ooxml.ts";
import type { Paper } from "./paper.ts";
import { styledParts } from "./parts.ts";

export interface PptxOptions extends PictureSource {
  title?: string;
  paper?: Paper;
  /**
   * What lies behind the text. "auto" (default): the page's own picture without its text, or just
   * the paper colour when there is nothing else on it. "none": white slides, pictures as objects.
   */
  background?: "auto" | "none";
  /** Better text removal than the built-in one, e.g. an inpainting model. */
  clearText?: ClearText;
}

const P_NS =
  'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"';
const PML = "vnd.openxmlformats-officedocument.presentationml";
const EMPTY_TREE =
  '<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>';
const CLR_MAP = '<p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/>';

const emu = (pt: number): number => Math.round(pt * 12700);

/** Page points → slide EMU: pages of another shape than the first are fitted and centred. */
interface Slide extends Tongues {
  g: PageGeometry;
  scale: number;
  dx: number;
  dy: number;
  nextId(): number;
}

/** What the document is written in: Chinese, Japanese or Korean, words in letters, and Arabic, Thai or Hindi. */
interface Tongues {
  lang: CjkLanguage;
  western: string;
  complex?: ComplexScript;
}

export async function documentToPptx(input: DocInput, opts: PptxOptions = {}): Promise<Uint8Array> {
  const doc = asDocument(input);
  const pkg = new Package("ppt", "ppt/presentation.xml");
  const pictures = new Pictures(opts);
  const lang = cjkLanguage(doc.languages);
  const complex = complexScript(doc.languages);
  const tongues: Tongues = { lang, western: westernTag(doc.languages), ...(complex ? { complex } : {}) };
  const pages = doc.pages.map((p) => new PageGeometry(p, opts.paper));
  // PowerPoint takes slides from 1 to 56 inches.
  const first = pages[0]?.frame ?? { width: 960, height: 540, k: 1 };
  const width = Math.max(72, first.width);
  const height = Math.max(72, first.height);
  const master = pkg.link("ppt/presentation.xml", relType("slideMaster"), "ppt/slideMasters/slideMaster1.xml");
  const ids: string[] = [];
  for (let i = 0; i < pages.length; i++) {
    const g = pages[i]!;
    const path = `ppt/slides/slide${i + 1}.xml`;
    pkg.link(path, relType("slideLayout"), "ppt/slideLayouts/slideLayout1.xml");
    const scale = Math.min(width / g.frame.width, height / g.frame.height);
    let id = 1;
    const slide: Slide = { g, scale, dx: (width - g.frame.width * scale) / 2, dy: (height - g.frame.height * scale) / 2, ...tongues, nextId: () => ++id };
    pkg.part(path, await slideXml(g.page, slide, pkg, path, pictures, opts), `${PML}.slide+xml`);
    ids.push(pkg.link("ppt/presentation.xml", relType("slide"), path));
  }
  pkg.part(
    "ppt/presentation.xml",
    `${XML_HEADER}<p:presentation ${P_NS} saveSubsetFonts="1"><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="${master}"/></p:sldMasterIdLst>` +
      `<p:sldIdLst>${ids.map((r, i) => `<p:sldId id="${256 + i}" r:id="${r}"/>`).join("")}</p:sldIdLst><p:sldSz cx="${emu(width)}" cy="${emu(height)}"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>`,
    `${PML}.presentation.main+xml`,
  );
  pkg.part("ppt/slideMasters/slideMaster1.xml", masterXml(), `${PML}.slideMaster+xml`);
  pkg.link("ppt/slideMasters/slideMaster1.xml", relType("slideLayout"), "ppt/slideLayouts/slideLayout1.xml");
  pkg.link("ppt/slideMasters/slideMaster1.xml", relType("theme"), "ppt/theme/theme1.xml");
  pkg.part(
    "ppt/slideLayouts/slideLayout1.xml",
    `${XML_HEADER}<p:sldLayout ${P_NS} type="blank" preserve="1"><p:cSld name="Blank"><p:spTree>${EMPTY_TREE}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>`,
    `${PML}.slideLayout+xml`,
  );
  pkg.link("ppt/slideLayouts/slideLayout1.xml", relType("slideMaster"), "ppt/slideMasters/slideMaster1.xml");
  pkg.part("ppt/theme/theme1.xml", themeXml(lang), "vnd.openxmlformats-officedocument.theme+xml");
  pkg.link("ppt/presentation.xml", relType("theme"), "ppt/theme/theme1.xml");
  return pkg.build(opts.title);
}

async function slideXml(page: DocPage, s: Slide, pkg: Package, path: string, pictures: Pictures, opts: PptxOptions): Promise<string> {
  const picture = await pictures.page(page);
  let background = "";
  let shapes = "";
  let objects = true; // figures and stamps as pictures of their own
  if (picture && opts.background !== "none") {
    const upright = cropBlock(picture as RgbaImage, page, { type: "figure", box: [0, 0, page.width, page.height] });
    const bg = await pageBackground(upright as RasterImage, page, opts.clearText);
    if (bg.image) {
      objects = false;
      const rel = pkg.link(path, relType("image"), pkg.media(await pictures.jpeg(bg.image, 0.85)));
      const whole = Math.abs(s.dx) < 1 && Math.abs(s.dy) < 1;
      // As the slide's background it cannot be moved by accident; a page of another shape needs its own frame.
      if (whole) background = `<p:bg><p:bgPr><a:blipFill dpi="0" rotWithShape="1"><a:blip r:embed="${rel}"/><a:srcRect/><a:stretch><a:fillRect/></a:stretch></a:blipFill><a:effectLst/></p:bgPr></p:bg>`;
      else shapes += pic(rel, s, [0, 0, page.width, page.height], "Page");
    } else if (bg.color && Math.min(...bg.color) < 250) background = `<p:bg><p:bgPr><a:solidFill><a:srgbClr val="${hex(bg.color)}"/></a:solidFill><a:effectLst/></p:bgPr></p:bg>`;
  }
  const media = async (b: FigureBlock | StampBlock): Promise<string> => {
    const m = objects ? await pictures.block(page, b) : null;
    return m ? pic(pkg.link(path, relType("image"), pkg.media(m)), s, b.box, b.type === "stamp" ? "Stamp" : "Picture") : "";
  };
  for (const b of page.blocks) if (b.type === "figure" || b.type === "stamp") shapes += await media(b);
  if (objects) for (const r of page.rules ?? []) shapes += lineOf(r, s);
  for (const b of page.blocks) {
    if (b.type === "table") shapes += tableShape(b, s);
    else if (b.type === "text" && b.text) shapes += textShape(b, s, objects);
  }
  return `${XML_HEADER}<p:sld ${P_NS}><p:cSld>${background}<p:spTree>${EMPTY_TREE}${shapes}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>`;
}

/** Place of a page box (px) on the slide. */
function place(s: Slide, [x0, y0, x1, y1]: readonly [number, number, number, number]): { x: number; y: number; w: number; h: number } {
  const k = s.g.k * s.scale;
  return { x: s.dx + x0 * k, y: s.dy + y0 * k, w: (x1 - x0) * k, h: (y1 - y0) * k };
}

const xfrm = (p: { x: number; y: number; w: number; h: number }, tag = "a"): string =>
  `<${tag}:xfrm><a:off x="${emu(p.x)}" y="${emu(p.y)}"/><a:ext cx="${Math.max(1, emu(p.w))}" cy="${Math.max(1, emu(p.h))}"/></${tag}:xfrm>`;

function pic(rel: string, s: Slide, box: readonly [number, number, number, number], name: string): string {
  const id = s.nextId();
  return (
    `<p:pic><p:nvPicPr><p:cNvPr id="${id}" name="${name} ${id}"/><p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr/></p:nvPicPr>` +
    `<p:blipFill><a:blip r:embed="${rel}"/><a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr>${xfrm(place(s, box))}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic>`
  );
}

function lineOf(r: PageRule, s: Slide): string {
  const id = s.nextId();
  return (
    `<p:cxnSp><p:nvCxnSpPr><p:cNvPr id="${id}" name="Line ${id}"/><p:cNvCxnSpPr/><p:nvPr/></p:nvCxnSpPr><p:spPr>${xfrm(place(s, [r.x0, r.y0, r.x1, r.y1]))}<a:prstGeom prst="line"><a:avLst/></a:prstGeom>` +
    `<a:ln w="${Math.max(3175, emu(r.width * s.g.k * s.scale))}">${solid(r.color ? hex(r.color) : "000000")}${r.dashed ? '<a:prstDash val="dash"/>' : ""}</a:ln></p:spPr></p:cxnSp>`
  );
}

const solid = (rgb: string): string => `<a:solidFill><a:srgbClr val="${rgb}"/></a:solidFill>`;

const ALIGN = { left: "l", center: "ctr", right: "r", justify: "just" } as const;

function runProps(style: TextStyle, size: number, { lang, western, complex }: Tongues, text: string): string {
  const f = officeFonts(style, lang);
  const tag = /[\u2e80-\u9fff\uac00-\ud7af\uff00-\uffef]/.test(text) ? LANG_TAG[lang] : complex && isComplex(text) ? complex.tag : western;
  const third = (style.family === "serif" ? complex?.serif : complex?.sans) ?? f.latin;
  return (
    `<a:rPr lang="${tag}"${tag === "en-US" ? "" : ' altLang="en-US"'} sz="${Math.max(100, Math.round(size * 100))}"${style.bold ? ' b="1"' : ' b="0"'}${style.italic ? ' i="1"' : ""}${style.underline ? ' u="sng"' : ""} dirty="0">` +
    `<a:solidFill><a:srgbClr val="${style.color ? hex(style.color) : "000000"}"/></a:solidFill><a:latin typeface="${esc(f.latin)}"/><a:ea typeface="${esc(f.eastAsia)}"/><a:cs typeface="${esc(third)}"/></a:rPr>`
  );
}

interface ParaStyle {
  align: keyof typeof ALIGN;
  /** Points. */
  line: number;
  left?: number;
  first?: number;
  tabs?: number[];
}

/** Paragraphs: "\n" stays a line break inside one. `props`: run properties, or runs that are ready. */
function paragraphXml(text: string, p: ParaStyle, props: string, ready?: string): string {
  // LibreOffice forgets the tab stops of a paragraph that states its indent, so no indent stays unsaid.
  const indent = p.tabs?.length && !p.left && !p.first ? "" : ` marL="${emu(Math.max(0, p.left ?? 0))}" indent="${emu(p.first ?? 0)}"`;
  const pPr =
    `<a:pPr${indent} algn="${ALIGN[p.align]}"${isFromTheRight(text) ? ' rtl="1"' : ""}><a:lnSpc><a:spcPts val="${Math.max(100, Math.round(p.line * 100))}"/></a:lnSpc><a:spcBef><a:spcPts val="0"/></a:spcBef><a:buNone/>` +
    `${p.tabs?.length ? `<a:tabLst>${p.tabs.map((t) => `<a:tab pos="${emu(t)}" algn="l"/>`).join("")}</a:tabLst>` : ""}</a:pPr>`;
  const body = ready ?? text
    .split("\n")
    .map((t) => (t ? `<a:r>${props}<a:t>${esc(t)}</a:t></a:r>` : ""))
    .join(`<a:br>${props}</a:br>`);
  return `<a:p>${pPr}${body}</a:p>`;
}

/** `plain`: nothing is behind the text, so a coloured band has to be drawn with it. */
function textShape(b: TextBlock, s: Slide, plain: boolean): string {
  const vertical = b.vertical ?? s.g.page.vertical;
  const g = vertical && !s.g.page.vertical ? new PageGeometry({ ...s.g.page, vertical: true }) : s.g;
  const rows = g.rows(b.lines);
  const n = Math.max(1, rows.length);
  const k = g.k;
  const [x0, y0, x1, y1] = g.box(b.box);
  const measured = b.style.size * k;
  const single = n === 1 && !b.text.includes("\n");
  const leftward = !!s.g.page.rtl;
  const side = !leftward && (b.align === "left" || b.align === "justify");
  // Left indent of the box: lines that hang or are indented start inside it.
  const left = side && !single ? Math.max(0, -b.indent.first * k) : 0;
  const first = side && !single ? b.indent.first * k : 0;
  const width = x1 - x0;
  const size = single || b.tabs?.length ? measured : fitSize(b.text, b.style, measured, width + 1.5, n, first);
  const line = b.lineHeight ? b.lineHeight * k : size * 1.25;
  const height = n * line;
  const tabbed = !!b.tabs?.length;
  // Pieces behind tabs need the whole width of the line, and some more when the font is wider.
  const room = tabbed ? width + 0.2 * (width - (b.tabs![b.tabs!.length - 1]! - Math.max(0, side ? b.indent.left : 0)) * k) + 8 : single ? width : width * 1.02 + 2;
  const top = (y0 + y1) / 2 - height / 2;
  // Extra room goes to the side the text does not lean on.
  const x = b.align === "center" ? x0 - (room - width) / 2 : b.align === "right" || (leftward && b.align === "justify") ? x0 - (room - width) : x0;
  const area = vertical ? { x: g.frame.width - top - height, y: x, w: height, h: room } : { x, y: top, w: room, h: height };
  const scaled = { x: s.dx + area.x * s.scale, y: s.dy + area.y * s.scale, w: area.w * s.scale, h: area.h * s.scale };
  const id = s.nextId();
  const tabs = b.tabs?.map((t) => (t - Math.max(0, side ? b.indent.left : 0)) * k * s.scale);
  const text = paragraphXml(b.text, { align: b.align, line: line * s.scale, left: left * s.scale, first: first * s.scale, ...(tabs ? { tabs } : {}) }, runProps(b.style, size * s.scale, s, b.text), b.runs?.length ? styledParts(b).map((p) => `<a:r>${runProps(p.style, (size * s.scale * p.style.size) / b.style.size, s, p.text)}<a:t>${esc(p.text)}</a:t></a:r>`).join("") : undefined);
  return (
    `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${b.role === "title" ? "Title" : "Text"} ${id}"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr><p:spPr>${xfrm(scaled)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>${plain && b.fill ? solid(hex(b.fill)) : "<a:noFill/>"}</p:spPr>` +
    `<p:txBody><a:bodyPr${vertical ? ' vert="eaVert"' : ""} wrap="${single && !tabbed ? "none" : "square"}" lIns="0" tIns="0" rIns="0" bIns="0" rtlCol="0" anchor="t"><a:noAutofit/></a:bodyPr><a:lstStyle/>${text}</p:txBody></p:sp>`
  );
}

function tableShape(t: TableBlock, s: Slide): string {
  const k = s.g.k * s.scale;
  const widths = t.columnEdges.slice(1).map((x, i) => Math.max(2, (x - t.columnEdges[i]!) * k));
  const heights = t.rowEdges.slice(1).map((y, i) => Math.max(2, (y - t.rowEdges[i]!) * k));
  const owner: (TableCell | undefined)[][] = Array.from({ length: t.rows }, () => new Array<TableCell | undefined>(t.columns));
  for (const c of t.cells) for (let r = c.row; r < Math.min(t.rows, c.row + c.rowSpan); r++) for (let q = c.column; q < Math.min(t.columns, c.column + c.columnSpan); q++) owner[r]![q] ??= c;
  const line = (side: string, on: boolean): string => (on ? `<a:ln${side} w="6350">${solid(t.lineColor ? hex(t.lineColor) : "000000")}${t.lineDashed ? '<a:prstDash val="dash"/>' : ""}</a:ln${side}>` : `<a:ln${side} w="0"><a:noFill/></a:ln${side}>`);
  const blank = '<a:txBody><a:bodyPr/><a:lstStyle/><a:p><a:endParaRPr lang="en-US" sz="100"/></a:p></a:txBody>';
  // Columns are counted from the right on an Arabic page. They are written as they lie on the paper: PowerPoint has a mark
  // for tables from the right (`rtl`), other programs overlook it and would show the columns in the wrong order.
  const leftward = !!s.g.page.rtl;
  const rows = heights.map((h, r) => {
    const cells = widths.map((_, q) => {
      const c = owner[r]![q];
      if (!c) return `<a:tc>${blank}<a:tcPr marL="0" marR="0" marT="0" marB="0">${["L", "R", "T", "B"].map((x) => line(x, false)).join("")}<a:noFill/></a:tcPr></a:tc>`;
      // The leftmost column of a merged cell carries it.
      const start = leftward ? Math.min(t.columns, c.column + c.columnSpan) - 1 : c.column;
      const head = r === c.row && q === start;
      const lastRow = r === Math.min(t.rows, c.row + c.rowSpan) - 1;
      const lastColumn = q === (leftward ? c.column : Math.min(t.columns, c.column + c.columnSpan) - 1);
      const attrs =
        (head && c.columnSpan > 1 ? ` gridSpan="${Math.min(c.columnSpan, t.columns - c.column)}"` : "") +
        (head && c.rowSpan > 1 ? ` rowSpan="${Math.min(c.rowSpan, t.rows - c.row)}"` : "") +
        (q !== start ? ' hMerge="1"' : "") +
        (r > c.row ? ' vMerge="1"' : "");
      const b = c.borders;
      // PowerPoint draws the border of a merged cell from the cells at its edges, LibreOffice from the first one.
      const borders = line("L", b.left && q === start) + line("R", b.right && (head || lastColumn)) + line("T", b.top && r === c.row) + line("B", b.bottom && (head || lastRow));
      const w = widths.slice(c.column, c.column + c.columnSpan).reduce((a, v) => a + v, 0);
      const full = heights.slice(c.row, c.row + c.rowSpan).reduce((a, v) => a + v, 0);
      const anchor = c.valign === "top" ? "t" : c.valign === "middle" ? "ctr" : "b";
      const pad = emu(Math.min(3, w * 0.08));
      return `<a:tc${attrs}>${head && c.text ? cellBody(c, s, w, full) : blank}<a:tcPr marL="${pad}" marR="${pad}" marT="0" marB="0"${c.vertical ? ' vert="eaVert" anchor="ctr" anchorCtr="1"' : ` anchor="${anchor}"`}>${borders}${c.fill ? solid(hex(c.fill)) : "<a:noFill/>"}</a:tcPr></a:tc>`;
    });
    return `<a:tr h="${emu(h)}">${(leftward ? cells.reverse() : cells).join("")}</a:tr>`;
  });
  const id = s.nextId();
  const area = place(s, leftward ? t.box : [t.columnEdges[0]!, t.rowEdges[0]!, t.columnEdges[t.columns]!, t.rowEdges[t.rows]!]);
  return (
    `<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="${id}" name="Table ${id}"/><p:cNvGraphicFramePr><a:graphicFrameLocks noGrp="1"/></p:cNvGraphicFramePr><p:nvPr/></p:nvGraphicFramePr>${xfrm(area, "p")}` +
    `<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/table"><a:tbl><a:tblPr${t.headerRows ? ' firstRow="1"' : ""}/><a:tblGrid>${(leftward ? widths.slice().reverse() : widths).map((w) => `<a:gridCol w="${emu(w)}"/>`).join("")}</a:tblGrid>${rows.join("")}</a:tbl></a:graphicData></a:graphic></p:graphicFrame>`
  );
}

function cellBody(c: TableCell, s: Slide, width: number, height: number): string {
  if (c.vertical) {
    const lines = c.text.split("\n");
    const size = fitSize(lines[0]!, c.style, c.style.size * s.g.k * s.scale, height - 4, 1);
    return `<a:txBody><a:bodyPr/><a:lstStyle/>${lines.map((t) => paragraphXml(t, { align: "center", line: size * 1.2 }, runProps(c.style, size, s, t))).join("")}</a:txBody>`;
  }
  const rows = s.g.rows(c.lines);
  const n = Math.max(rows.length, c.text.split("\n").length);
  const size = fitSize(c.text, c.style, c.style.size * s.g.k * s.scale, Math.max(4, width - 2 * Math.min(3, width * 0.08)) + 0.5, n);
  const pitch = rows.length > 1 ? (((rows[rows.length - 1]!.y0 + rows[rows.length - 1]!.y1 - rows[0]!.y0 - rows[0]!.y1) / 2 / (rows.length - 1)) * s.scale) : size * 1.25;
  const line = Math.max(size * 1.02, Math.min(pitch, height / n));
  const props = runProps(c.style, size, s, c.text);
  return `<a:txBody><a:bodyPr/><a:lstStyle/>${c.text.split("\n").map((t) => paragraphXml(t, { align: c.align, line }, props)).join("")}</a:txBody>`;
}

const masterXml = (): string =>
  `${XML_HEADER}<p:sldMaster ${P_NS}><p:cSld><p:bg><p:bgRef idx="1001"><a:schemeClr val="bg1"/></p:bgRef></p:bg><p:spTree>${EMPTY_TREE}</p:spTree></p:cSld>${CLR_MAP}<p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst>` +
  "<p:txStyles><p:titleStyle/><p:bodyStyle/><p:otherStyle/></p:txStyles></p:sldMaster>";

function themeXml(lang: CjkLanguage): string {
  const color = (name: string, v: string) => `<a:${name}><a:srgbClr val="${v}"/></a:${name}>`;
  const fill = '<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>';
  const f = officeFonts({ family: "sans" }, lang);
  const font = `<a:latin typeface="${f.latin}"/><a:ea typeface="${f.eastAsia}"/><a:cs typeface=""/>`;
  return (
    `${XML_HEADER}<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="Freedomscan"><a:themeElements><a:clrScheme name="Freedomscan">` +
    '<a:dk1><a:sysClr val="windowText" lastClr="000000"/></a:dk1><a:lt1><a:sysClr val="window" lastClr="FFFFFF"/></a:lt1>' +
    `${color("dk2", "44546A")}${color("lt2", "E7E6E6")}${color("accent1", "4472C4")}${color("accent2", "ED7D31")}${color("accent3", "A5A5A5")}${color("accent4", "FFC000")}${color("accent5", "5B9BD5")}${color("accent6", "70AD47")}${color("hlink", "0563C1")}${color("folHlink", "954F72")}` +
    `</a:clrScheme><a:fontScheme name="Freedomscan"><a:majorFont>${font}</a:majorFont><a:minorFont>${font}</a:minorFont></a:fontScheme>` +
    `<a:fmtScheme name="Freedomscan"><a:fillStyleLst>${fill}${fill}${fill}</a:fillStyleLst><a:lnStyleLst><a:ln w="6350">${fill}</a:ln><a:ln w="12700">${fill}</a:ln><a:ln w="19050">${fill}</a:ln></a:lnStyleLst>` +
    "<a:effectStyleLst><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle></a:effectStyleLst>" +
    `<a:bgFillStyleLst>${fill}${fill}${fill}</a:bgFillStyleLst></a:fmtScheme></a:themeElements><a:objectDefaults/><a:extraClrSchemeLst/></a:theme>`
  );
}
