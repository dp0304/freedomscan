/**
 * On-device conversions (§8.4 PDF 轉 Word/Excel/PPT): text-based and layout-light — paragraphs and
 * headings for Word, column-clustered rows for Excel, page image + notes for PowerPoint. The cloud
 * "high quality" conversion is an AI task elsewhere.
 */
import type { ExtractedPage, PdfBytes, RenderDeps } from "../types.ts";
import { invalidArg } from "../errors.ts";
import { extractText } from "../extract.ts";
import { getPdfInfo } from "../info.ts";
import { appProps, contentTypes, coreProps, esc, joinWords, rels, REL_APP, REL_CORE, REL_DOC, wordsToLines, XML_HEADER, zip, type TextLine } from "./ooxml.ts";

// ---------------------------------------------------------------------------
// Word
// ---------------------------------------------------------------------------

interface Para {
  text: string;
  heading?: 1 | 2;
}

function median(values: number[]): number {
  if (!values.length) return 0;
  const s = [...values].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)]!;
}

/** Visual lines → paragraphs (gap, indent and short-last-line heuristics) with heading detection. */
export function linesToParagraphs(lines: TextLine[]): Para[] {
  if (!lines.length) return [];
  const h = median(lines.map((l) => l.y1 - l.y0)) || 0.01;
  const right = Math.max(...lines.map((l) => l.x1));
  const groups: TextLine[][] = [];
  let cur: TextLine[] = [];
  for (const line of lines) {
    const prev = cur[cur.length - 1];
    const lh = line.y1 - line.y0;
    const sizeJump = prev && Math.abs(lh - (prev.y1 - prev.y0)) > 0.3 * h;
    const gap = prev ? line.y0 - prev.y1 : 0;
    if (prev && (gap > 0.8 * h || sizeJump || Math.abs(line.x0 - prev.x0) > 0.04 || prev.x1 < right - 0.15)) {
      groups.push(cur);
      cur = [];
    }
    cur.push(line);
  }
  if (cur.length) groups.push(cur);
  return groups.map((g) => {
    const text = joinWords(g.map((l) => l.text));
    const lh = median(g.map((l) => l.y1 - l.y0));
    const heading = g.length <= 2 && text.length < 120 ? (lh > 1.7 * h ? 1 : lh > 1.3 * h ? 2 : undefined) : undefined;
    return heading ? { text, heading } : { text };
  });
}

const W_NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';

function docxStyles(): string {
  const heading = (id: string, name: string, size: number) =>
    `<w:style w:type="paragraph" w:styleId="${id}"><w:name w:val="${name}"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:keepNext/><w:spacing w:before="240" w:after="120"/><w:outlineLvl w:val="${id === "Heading1" ? 0 : 1}"/></w:pPr><w:rPr><w:b/><w:sz w:val="${size}"/></w:rPr></w:style>`;
  return (
    XML_HEADER +
    `<w:styles ${W_NS}><w:docDefaults><w:rPrDefault><w:rPr><w:sz w:val="22"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="160" w:line="276" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>` +
    '<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>' +
    heading("Heading1", "heading 1", 32) +
    heading("Heading2", "heading 2", 26) +
    "</w:styles>"
  );
}

/** Text-based PDF → .docx (paragraphs + headings, one section, page breaks between PDF pages). */
export async function pdfToDocx(pdf: PdfBytes, opts: { password?: string } = {}): Promise<Uint8Array> {
  const [pages, info] = await Promise.all([extractText(pdf, opts.password !== undefined ? { password: opts.password } : {}), getPdfInfo(pdf)]);
  return buildDocx(pages, info.pages[0], info.title);
}

export function buildDocx(pages: ExtractedPage[], size: { widthPt: number; heightPt: number; rotation: number } | undefined, title?: string): Uint8Array {
  const body: string[] = [];
  pages.forEach((page, i) => {
    const paras = linesToParagraphs(wordsToLines(page.words));
    paras.forEach((p, k) => {
      const pPr = p.heading ? `<w:pPr><w:pStyle w:val="Heading${p.heading}"/></w:pPr>` : "";
      const br = i > 0 && k === 0 ? '<w:r><w:br w:type="page"/></w:r>' : "";
      body.push(`<w:p>${pPr}${br}<w:r><w:t xml:space="preserve">${esc(p.text)}</w:t></w:r></w:p>`);
    });
    if (paras.length === 0 && i > 0) body.push('<w:p><w:r><w:br w:type="page"/></w:r></w:p>');
  });
  if (body.length === 0) body.push("<w:p/>");
  const swap = size && size.rotation % 180 !== 0;
  const wPt = size ? (swap ? size.heightPt : size.widthPt) : 595.28;
  const hPt = size ? (swap ? size.widthPt : size.heightPt) : 841.89;
  const w = Math.round(Math.min(Math.max(wPt, 72), 1584) * 20);
  const h = Math.round(Math.min(Math.max(hPt, 72), 1584) * 20);
  const margin = Math.round(Math.min(w, h) * 0.1);
  const sect = `<w:sectPr><w:pgSz w:w="${w}" w:h="${h}"${w > h ? ' w:orient="landscape"' : ""}/><w:pgMar w:top="${margin}" w:right="${margin}" w:bottom="${margin}" w:left="${margin}" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr>`;
  const document = `${XML_HEADER}<w:document ${W_NS}><w:body>${body.join("")}${sect}</w:body></w:document>`;
  return zip({
    "[Content_Types].xml": contentTypes(
      {},
      {
        "/word/document.xml": "application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml",
        "/word/styles.xml": "application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml",
        "/docProps/core.xml": "application/vnd.openxmlformats-package.core-properties+xml",
        "/docProps/app.xml": "application/vnd.openxmlformats-officedocument.extended-properties+xml",
      },
    ),
    "_rels/.rels": rels([
      { id: "rId1", type: REL_DOC, target: "word/document.xml" },
      { id: "rId2", type: REL_CORE, target: "docProps/core.xml" },
      { id: "rId3", type: REL_APP, target: "docProps/app.xml" },
    ]),
    "word/document.xml": document,
    "word/styles.xml": docxStyles(),
    "word/_rels/document.xml.rels": rels([{ id: "rId1", type: "http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles", target: "styles.xml" }]),
    "docProps/core.xml": coreProps(title),
    "docProps/app.xml": appProps(),
  });
}

// ---------------------------------------------------------------------------
// Excel
// ---------------------------------------------------------------------------

function colName(i: number): string {
  let s = "";
  for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}

const NUMBER = /^-?(0|[1-9]\d{0,14})(\.\d{1,10})?$/;

function sheetNamesFor(count: number, wanted: string[] | undefined): string[] {
  const used = new Set<string>();
  return Array.from({ length: count }, (_, i) => {
    let base = (wanted?.[i] ?? "").replace(/[[\]:*?/\\\u0000-\u001f]/g, " ").replace(/^'+|'+$/g, "").trim().slice(0, 31) || `Sheet${i + 1}`;
    let name = base;
    for (let n = 2; used.has(name.toLowerCase()); n++) {
      const suffix = ` (${n})`;
      name = base.slice(0, 31 - suffix.length) + suffix;
    }
    used.add(name.toLowerCase());
    base = name;
    return base;
  });
}

const displayWidth = (s: string) => Array.from(s).reduce((n, ch) => n + (/[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe4f\uff00-\uff60\uffe0-\uffe6]/u.test(ch) ? 2 : 1), 0);

function sheetXml(rows: string[][]): string {
  const ncols = Math.max(0, ...rows.map((r) => r.length));
  const widths = Array.from({ length: ncols }, (_, c) => Math.min(80, Math.max(8, Math.max(0, ...rows.map((r) => displayWidth(r[c] ?? ""))) * 1.1 + 2)));
  const cols = ncols ? `<cols>${widths.map((w, c) => `<col min="${c + 1}" max="${c + 1}" width="${w.toFixed(1)}" customWidth="1"/>`).join("")}</cols>` : "";
  const data = rows
    .map((row, r) => {
      const cells = row
        .map((v, c) => {
          const ref = `${colName(c)}${r + 1}`;
          const value = String(v ?? "");
          if (value === "") return "";
          if (NUMBER.test(value)) return `<c r="${ref}"><v>${value}</v></c>`;
          return `<c r="${ref}" t="inlineStr"><is><t xml:space="preserve">${esc(value)}</t></is></c>`;
        })
        .join("");
      return `<row r="${r + 1}">${cells}</row>`;
    })
    .join("");
  return `${XML_HEADER}<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">${cols}<sheetData>${data}</sheetData></worksheet>`;
}

const XLSX_STYLES =
  XML_HEADER +
  '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="1"><font><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>';

/** Tables (rows × cells) → .xlsx, one sheet per table. Plain decimal numbers become numeric cells. */
export async function tablesToXlsx(tables: string[][][], opts: { sheetNames?: string[]; title?: string } = {}): Promise<Uint8Array> {
  if (!Array.isArray(tables) || tables.length === 0) throw invalidArg("tablesToXlsx needs at least one table");
  if (tables.some((t) => !Array.isArray(t) || t.some((r) => !Array.isArray(r)))) throw invalidArg("Each table must be an array of rows (arrays of strings)");
  const names = sheetNamesFor(tables.length, opts.sheetNames);
  const files: Record<string, string> = {};
  const overrides: Record<string, string> = {
    "/xl/workbook.xml": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml",
    "/xl/styles.xml": "application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml",
    "/docProps/core.xml": "application/vnd.openxmlformats-package.core-properties+xml",
    "/docProps/app.xml": "application/vnd.openxmlformats-officedocument.extended-properties+xml",
  };
  tables.forEach((t, i) => {
    files[`xl/worksheets/sheet${i + 1}.xml`] = sheetXml(t);
    overrides[`/xl/worksheets/sheet${i + 1}.xml`] = "application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml";
  });
  const workbook =
    XML_HEADER +
    '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>' +
    names.map((n, i) => `<sheet name="${esc(n)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("") +
    "</sheets></workbook>";
  return zip({
    "[Content_Types].xml": contentTypes({}, overrides),
    "_rels/.rels": rels([
      { id: "rId1", type: REL_DOC, target: "xl/workbook.xml" },
      { id: "rId2", type: REL_CORE, target: "docProps/core.xml" },
      { id: "rId3", type: REL_APP, target: "docProps/app.xml" },
    ]),
    "xl/workbook.xml": workbook,
    "xl/_rels/workbook.xml.rels": rels([
      ...tables.map((_, i) => ({ id: `rId${i + 1}`, type: "http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet", target: `worksheets/sheet${i + 1}.xml` })),
      { id: `rId${tables.length + 1}`, type: "http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles", target: "styles.xml" },
    ]),
    "xl/styles.xml": XLSX_STYLES,
    ...files,
    "docProps/core.xml": coreProps(opts.title),
    "docProps/app.xml": appProps(),
  });
}

/** Rows of cells from one page: words → lines; cells split at wide gaps; columns aligned page-wide. */
export function pageToTable(page: ExtractedPage): string[][] {
  const lines = wordsToLines(page.words);
  const rows: { x0: number; text: string }[][] = lines.map((line) => {
    const h = line.y1 - line.y0;
    const cells: { x0: number; words: string[]; x1: number }[] = [];
    for (const w of line.words) {
      const last = cells[cells.length - 1];
      if (last && w.box[0] - last.x1 < Math.max(0.012, h * 0.9)) {
        last.words.push(w.text);
        last.x1 = w.box[2];
      } else cells.push({ x0: w.box[0], x1: w.box[2], words: [w.text] });
    }
    return cells.map((c) => ({ x0: c.x0, text: joinWords(c.words) }));
  });
  // Column anchors: cluster cell starts.
  const starts = rows.flat().map((c) => c.x0).sort((a, b) => a - b);
  const anchors: number[] = [];
  for (const x of starts) if (!anchors.length || x - anchors[anchors.length - 1]! > 0.03) anchors.push(x);
  return rows.map((cells) => {
    const out: string[] = [];
    for (const c of cells) {
      let col = 0;
      for (let i = 0; i < anchors.length; i++) if (Math.abs(anchors[i]! - c.x0) < Math.abs(anchors[col]! - c.x0)) col = i;
      while (out.length > col && out[col]) col++;
      out[col] = out[col] ? `${out[col]} ${c.text}` : c.text;
    }
    return Array.from(out, (v) => v ?? "");
  });
}

/** Text-based PDF → .xlsx, one sheet per page with rows/columns reconstructed from word positions. */
export async function pdfToXlsx(pdf: PdfBytes, opts: { password?: string } = {}): Promise<Uint8Array> {
  const pages = await extractText(pdf, opts.password !== undefined ? { password: opts.password } : {});
  const tables = pages.map((p) => pageToTable(p));
  return tablesToXlsx(tables.length ? tables : [[]], { sheetNames: pages.map((p) => `Page ${p.page}`) });
}

// ---------------------------------------------------------------------------
// PowerPoint
// ---------------------------------------------------------------------------

const P_NS = 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"';
const EMU_PER_PT = 12700;
const SP_TREE_HEAD = '<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>';
const CLR_MAP = '<p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/>';

function theme(): string {
  const srgb = (name: string, v: string) => `<a:${name}><a:srgbClr val="${v}"/></a:${name}>`;
  const fill = '<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>';
  return (
    XML_HEADER +
    '<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="Freedomscan"><a:themeElements><a:clrScheme name="Freedomscan">' +
    '<a:dk1><a:sysClr val="windowText" lastClr="000000"/></a:dk1><a:lt1><a:sysClr val="window" lastClr="FFFFFF"/></a:lt1>' +
    srgb("dk2", "44546A") + srgb("lt2", "E7E6E6") + srgb("accent1", "4472C4") + srgb("accent2", "ED7D31") + srgb("accent3", "A5A5A5") +
    srgb("accent4", "FFC000") + srgb("accent5", "5B9BD5") + srgb("accent6", "70AD47") + srgb("hlink", "0563C1") + srgb("folHlink", "954F72") +
    '</a:clrScheme><a:fontScheme name="Freedomscan"><a:majorFont><a:latin typeface="Calibri Light"/><a:ea typeface=""/><a:cs typeface=""/></a:majorFont><a:minorFont><a:latin typeface="Calibri"/><a:ea typeface=""/><a:cs typeface=""/></a:minorFont></a:fontScheme>' +
    `<a:fmtScheme name="Freedomscan"><a:fillStyleLst>${fill}${fill}${fill}</a:fillStyleLst><a:lnStyleLst>` +
    `<a:ln w="6350">${fill}</a:ln><a:ln w="12700">${fill}</a:ln><a:ln w="19050">${fill}</a:ln></a:lnStyleLst>` +
    "<a:effectStyleLst><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle></a:effectStyleLst>" +
    `<a:bgFillStyleLst>${fill}${fill}${fill}</a:bgFillStyleLst></a:fmtScheme></a:themeElements><a:objectDefaults/><a:extraClrSchemeLst/></a:theme>`
  );
}

function notesXml(text: string): string {
  const paras = text.split("\n").map((l) => `<a:p><a:r><a:rPr lang="en-US" dirty="0"/><a:t>${esc(l)}</a:t></a:r></a:p>`);
  return (
    `${XML_HEADER}<p:notes ${P_NS}><p:cSld><p:spTree>${SP_TREE_HEAD}` +
    '<p:sp><p:nvSpPr><p:cNvPr id="2" name="Notes Placeholder 1"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="body" idx="1"/></p:nvPr></p:nvSpPr><p:spPr/>' +
    `<p:txBody><a:bodyPr/><a:lstStyle/>${paras.length ? paras.join("") : "<a:p/>"}</p:txBody></p:sp>` +
    "</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:notes>"
  );
}

/** One slide per page (page image + the page text in the speaker notes). */
export async function pdfToPptx(pdf: PdfBytes, deps: RenderDeps, opts: { dpi?: number; quality?: number; password?: string } = {}): Promise<Uint8Array> {
  if (!deps?.rasterizer || !deps.codec) throw invalidArg("pdfToPptx needs a rasterizer and an image codec (deps)");
  const info = await getPdfInfo(pdf);
  const pages = await extractText(pdf, opts.password !== undefined ? { password: opts.password } : {}).catch(() => [] as ExtractedPage[]);
  const dpi = opts.dpi ?? 150;
  const displaySize = (i: number) => {
    const p = info.pages[i]!;
    return p.rotation % 180 ? { w: p.heightPt, h: p.widthPt } : { w: p.widthPt, h: p.heightPt };
  };
  // Slide size follows page 1, clamped to PowerPoint's limits (1–56 in).
  const first = displaySize(0);
  const k = Math.min(1, 4032 / Math.max(first.w, first.h));
  const cx = Math.round(Math.max(72, first.w * k) * EMU_PER_PT);
  const cy = Math.round(Math.max(72, first.h * k) * EMU_PER_PT);

  const files: Record<string, string | Uint8Array> = {};
  const overrides: Record<string, string> = {
    "/ppt/presentation.xml": "application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml",
    "/ppt/slideMasters/slideMaster1.xml": "application/vnd.openxmlformats-officedocument.presentationml.slideMaster+xml",
    "/ppt/slideLayouts/slideLayout1.xml": "application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml",
    "/ppt/notesMasters/notesMaster1.xml": "application/vnd.openxmlformats-officedocument.presentationml.notesMaster+xml",
    "/ppt/theme/theme1.xml": "application/vnd.openxmlformats-officedocument.theme+xml",
    "/ppt/theme/theme2.xml": "application/vnd.openxmlformats-officedocument.theme+xml",
    "/docProps/core.xml": "application/vnd.openxmlformats-package.core-properties+xml",
    "/docProps/app.xml": "application/vnd.openxmlformats-officedocument.extended-properties+xml",
  };
  for (let i = 0; i < info.pageCount; i++) {
    const n = i + 1;
    const raster = await deps.rasterizer.renderPage(pdf, i, { dpi });
    files[`ppt/media/image${n}.jpeg`] = await deps.codec.encodeJpeg(raster, opts.quality ?? 0.85);
    const { w, h } = displaySize(i);
    const s = Math.min(cx / w, cy / h);
    const ew = Math.round(w * s);
    const eh = Math.round(h * s);
    const pic =
      `<p:pic><p:nvPicPr><p:cNvPr id="2" name="Page ${n}"/><p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr/></p:nvPicPr>` +
      '<p:blipFill><a:blip r:embed="rId2"/><a:stretch><a:fillRect/></a:stretch></p:blipFill>' +
      `<p:spPr><a:xfrm><a:off x="${Math.round((cx - ew) / 2)}" y="${Math.round((cy - eh) / 2)}"/><a:ext cx="${ew}" cy="${eh}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic>`;
    files[`ppt/slides/slide${n}.xml`] = `${XML_HEADER}<p:sld ${P_NS}><p:cSld><p:spTree>${SP_TREE_HEAD}${pic}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>`;
    files[`ppt/slides/_rels/slide${n}.xml.rels`] = rels([
      { id: "rId1", type: "http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout", target: "../slideLayouts/slideLayout1.xml" },
      { id: "rId2", type: "http://schemas.openxmlformats.org/officeDocument/2006/relationships/image", target: `../media/image${n}.jpeg` },
      { id: "rId3", type: "http://schemas.openxmlformats.org/officeDocument/2006/relationships/notesSlide", target: `../notesSlides/notesSlide${n}.xml` },
    ]);
    files[`ppt/notesSlides/notesSlide${n}.xml`] = notesXml(pages[i]?.text ?? "");
    files[`ppt/notesSlides/_rels/notesSlide${n}.xml.rels`] = rels([
      { id: "rId1", type: "http://schemas.openxmlformats.org/officeDocument/2006/relationships/notesMaster", target: "../notesMasters/notesMaster1.xml" },
      { id: "rId2", type: "http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide", target: `../slides/slide${n}.xml` },
    ]);
    overrides[`/ppt/slides/slide${n}.xml`] = "application/vnd.openxmlformats-officedocument.presentationml.slide+xml";
    overrides[`/ppt/notesSlides/notesSlide${n}.xml`] = "application/vnd.openxmlformats-officedocument.presentationml.notesSlide+xml";
  }
  const slideCount = info.pageCount;
  const presentation =
    `${XML_HEADER}<p:presentation ${P_NS} saveSubsetFonts="1"><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst>` +
    `<p:notesMasterIdLst><p:notesMasterId r:id="rId${slideCount + 2}"/></p:notesMasterIdLst><p:sldIdLst>` +
    Array.from({ length: slideCount }, (_, i) => `<p:sldId id="${256 + i}" r:id="rId${i + 2}"/>`).join("") +
    `</p:sldIdLst><p:sldSz cx="${cx}" cy="${cy}"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>`;
  const R = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
  return zip({
    "[Content_Types].xml": contentTypes({ jpeg: "image/jpeg" }, overrides),
    "_rels/.rels": rels([
      { id: "rId1", type: REL_DOC, target: "ppt/presentation.xml" },
      { id: "rId2", type: REL_CORE, target: "docProps/core.xml" },
      { id: "rId3", type: REL_APP, target: "docProps/app.xml" },
    ]),
    "ppt/presentation.xml": presentation,
    "ppt/_rels/presentation.xml.rels": rels([
      { id: "rId1", type: `${R}/slideMaster`, target: "slideMasters/slideMaster1.xml" },
      ...Array.from({ length: slideCount }, (_, i) => ({ id: `rId${i + 2}`, type: `${R}/slide`, target: `slides/slide${i + 1}.xml` })),
      { id: `rId${slideCount + 2}`, type: `${R}/notesMaster`, target: "notesMasters/notesMaster1.xml" },
      { id: `rId${slideCount + 3}`, type: `${R}/theme`, target: "theme/theme1.xml" },
    ]),
    "ppt/slideMasters/slideMaster1.xml": `${XML_HEADER}<p:sldMaster ${P_NS}><p:cSld><p:spTree>${SP_TREE_HEAD}</p:spTree></p:cSld>${CLR_MAP}<p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst></p:sldMaster>`,
    "ppt/slideMasters/_rels/slideMaster1.xml.rels": rels([
      { id: "rId1", type: `${R}/slideLayout`, target: "../slideLayouts/slideLayout1.xml" },
      { id: "rId2", type: `${R}/theme`, target: "../theme/theme1.xml" },
    ]),
    "ppt/slideLayouts/slideLayout1.xml": `${XML_HEADER}<p:sldLayout ${P_NS} type="blank" preserve="1"><p:cSld name="Blank"><p:spTree>${SP_TREE_HEAD}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>`,
    "ppt/slideLayouts/_rels/slideLayout1.xml.rels": rels([{ id: "rId1", type: `${R}/slideMaster`, target: "../slideMasters/slideMaster1.xml" }]),
    "ppt/notesMasters/notesMaster1.xml":
      `${XML_HEADER}<p:notesMaster ${P_NS}><p:cSld><p:spTree>${SP_TREE_HEAD}` +
      '<p:sp><p:nvSpPr><p:cNvPr id="2" name="Notes Placeholder 1"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="body" idx="1"/></p:nvPr></p:nvSpPr>' +
      '<p:spPr><a:xfrm><a:off x="685800" y="4400550"/><a:ext cx="5486400" cy="3600450"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr><p:txBody><a:bodyPr/><a:lstStyle/><a:p/></p:txBody></p:sp>' +
      `</p:spTree></p:cSld>${CLR_MAP}</p:notesMaster>`,
    "ppt/notesMasters/_rels/notesMaster1.xml.rels": rels([{ id: "rId1", type: `${R}/theme`, target: "../theme/theme2.xml" }]),
    "ppt/theme/theme1.xml": theme(),
    "ppt/theme/theme2.xml": theme(),
    ...files,
    "docProps/core.xml": coreProps(info.title),
    "docProps/app.xml": appProps(),
  });
}
