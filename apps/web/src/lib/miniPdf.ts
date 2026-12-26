import type { Box } from "@freedomscan/schema";

/**
 * A tiny, dependency-free PDF writer for the sample documents of local mode.
 * Text uses the standard Helvetica and Courier fonts (WinAnsi, Latin text only), or a font that is
 * given (Chinese samples), and is a real, selectable text layer; pages can also carry simple vector shapes (rules, boxes, bands, circles,
 * paths) so samples look like the real document.
 * It is NOT the Freedomscan file format writer — that is @freedomscan/pdf (document.json etc.).
 */

/** A colour as "#rrggbb". */
export type MiniColor = string;

/** A TrueType font with just the characters that are needed (scripts/sample-fonts.mjs). */
export interface MiniFont {
  /** The font file, packed with zlib: it goes into the PDF as it is. */
  data: Uint8Array;
  /** Bytes before packing. */
  size: number;
  /** Its characters in the order of the glyphs; the first one is glyph 1. */
  chars: readonly string[];
  /** How far each one moves on, in 1/1000 of the size. */
  widths: readonly number[];
}
/** `text` instead of Helvetica, `hand` for handwriting. */
export interface MiniFonts {
  text: MiniFont;
  hand: MiniFont;
}

export interface MiniTextLine {
  text: string;
  size?: number;
  bold?: boolean;
  /** Extra space before the line, in points (flowing lines). */
  gap?: number;
  /** Left indent in points (relative to the margin; flowing, left-aligned lines). */
  indent?: number;
  /** Alignment. Flowing lines align within the margins; placed lines (`at`) around `at.x`. */
  align?: "left" | "right" | "center";
  /** A second run on the same baseline, right-aligned (amount columns: "TOTAL ……… 83.20"). */
  right?: string;
  /** Courier (receipts, typed forms, passport MRZ) instead of Helvetica. */
  mono?: boolean;
  /** Handwriting, when a font for it is given. */
  hand?: boolean;
  /** Text colour (default black). */
  color?: MiniColor;
  /** Extra space between characters, in points. */
  tracking?: number;
  /** Line height as a multiple of the size, for the flow (default 1.45). */
  leading?: number;
  /**
   * Places the line instead of flowing it: `x` is where the text starts (where it ends for
   * align "right", its centre for "center") and `y` its baseline, both from the page's top-left,
   * in points. Placed lines do not move the flow.
   */
  at?: { x: number; y: number };
  /** Right edge (from the left, in points) for `right` runs and right-aligned flowing lines. Default: page width − margin. */
  rightEdge?: number;
  /** A handle callers can use to find this line's box (field highlights). Not written to the PDF. */
  id?: string;
}

/** Paint for shapes. With neither `fill` nor `stroke`, a shape is stroked in black. */
export interface MiniPaint {
  fill?: MiniColor;
  stroke?: MiniColor;
  /** Stroke width in points (default 1). */
  lineWidth?: number;
  /** Dash pattern in points, e.g. [3, 2]. */
  dash?: number[];
  /** Round caps and joins (handwriting, check marks). */
  round?: boolean;
  /** Draw over the text instead of under it (pen marks, stamps). */
  over?: boolean;
}

/** One path step, absolute coordinates from the top-left in points: move, line, cubic curve, close. */
export type MiniPathStep = ["M", number, number] | ["L", number, number] | ["C", number, number, number, number, number, number] | ["Z"];

/** Vector shapes; coordinates from the page's top-left, in points. */
export type MiniShape =
  | ({ kind: "rect"; x: number; y: number; w: number; h: number; radius?: number } & MiniPaint)
  | ({ kind: "line"; x1: number; y1: number; x2: number; y2: number } & MiniPaint)
  | ({ kind: "ellipse"; cx: number; cy: number; rx: number; ry: number } & MiniPaint)
  | ({ kind: "path"; d: MiniPathStep[] } & MiniPaint);

export interface MiniTextPage {
  lines: MiniTextLine[];
  widthPt?: number;
  heightPt?: number;
  /** Margins of the flow, in points (default 64 on every side). */
  margin?: number | { top?: number; right?: number; bottom?: number; left?: number };
  /** Paper colour (default white, nothing drawn). */
  background?: MiniColor;
  /** Vector shapes, drawn under the text unless marked `over`. */
  shapes?: MiniShape[];
}

export interface MiniPdfResult {
  bytes: Uint8Array;
  /** Normalized boxes [x0, y0, x1, y1] (origin top-left) for every text line, per page. */
  lineBoxes: Box[][];
  /** Boxes of the right-aligned runs (`right`), or null, per page and line. */
  rightBoxes: (Box | null)[][];
}

// Glyph widths (1/1000 em) for ASCII 32..126 (Adobe AFM). Courier is 600 throughout.
const HELVETICA = [
  278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278,
  278, 584, 584, 584, 556, 1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722,
  667, 944, 667, 667, 611, 278, 278, 278, 469, 556, 333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556,
  556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584,
];
const HELVETICA_BOLD = [
  278, 333, 474, 556, 556, 889, 722, 238, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 333,
  333, 584, 584, 584, 611, 975, 722, 722, 722, 722, 667, 611, 778, 722, 278, 556, 722, 611, 833, 722, 778, 667, 778, 722, 667, 611, 722,
  667, 944, 667, 667, 611, 333, 278, 333, 584, 556, 333, 556, 611, 556, 611, 556, 333, 611, 611, 278, 278, 556, 278, 889, 611, 611, 611,
  611, 389, 556, 333, 611, 556, 778, 556, 556, 500, 389, 280, 389, 584,
];
// The few non-ASCII WinAnsi characters samples use: [regular, bold].
const EXTRA_WIDTHS: Record<string, [number, number]> = {
  "’": [222, 278],
  "“": [333, 500],
  "”": [333, 500],
  "•": [350, 350],
  "–": [556, 556],
  "—": [1000, 1000],
  "·": [278, 278],
};

const GLYPHS = new WeakMap<MiniFont, Map<string, number>>();
/** Glyph number of each character. */
function glyphsOf(font: MiniFont): Map<string, number> {
  const known = GLYPHS.get(font);
  if (known) return known;
  const map = new Map(font.chars.map((c, i) => [c, i + 1]));
  GLYPHS.set(font, map);
  return map;
}
function glyph(font: MiniFont, ch: string): number {
  const g = glyphsOf(font).get(ch);
  // A sample with a character that is not in its font: run scripts/sample-fonts.mjs again.
  if (g === undefined) throw new Error(`No glyph for “${ch}”`);
  return g;
}

export function textWidth(text: string, size: number, bold = false, mono = false, font?: MiniFont): number {
  if (mono) return [...text].length * 0.6 * size;
  if (font) return ([...text].reduce((n, ch) => n + font.widths[glyph(font, ch) - 1]!, 0) / 1000) * size;
  const table = bold ? HELVETICA_BOLD : HELVETICA;
  let w = 0;
  for (const ch of text) {
    const code = ch.codePointAt(0)!;
    w += code >= 32 && code <= 126 ? table[code - 32]! : (EXTRA_WIDTHS[ch]?.[bold ? 1 : 0] ?? 556);
  }
  return (w / 1000) * size;
}

// WinAnsi for the few non-ASCII characters samples use; anything else becomes "?".
const WIN_ANSI: Record<string, number> = { "€": 0x80, "’": 0x92, "“": 0x93, "”": 0x94, "•": 0x95, "–": 0x96, "—": 0x97, "·": 0xb7, "é": 0xe9, "ü": 0xfc };

function pdfString(text: string): string {
  let out = "(";
  for (const ch of text) {
    const code = ch.codePointAt(0)!;
    if (ch === "(" || ch === ")" || ch === "\\") out += `\\${ch}`;
    else if (code >= 32 && code <= 126) out += ch;
    else if (WIN_ANSI[ch] !== undefined) out += `\\${WIN_ANSI[ch]!.toString(8).padStart(3, "0")}`;
    else if (code >= 0xa0 && code <= 0xff) out += `\\${code.toString(8).padStart(3, "0")}`;
    else out += "?";
  }
  return `${out})`;
}

/** A text outside the pages (the title): UTF-16 as soon as it isn't plain Latin. */
function infoString(text: string): string {
  if (/^[\u0020-\u007e]*$/.test(text)) return pdfString(text);
  return `<FEFF${[...Array(text.length).keys()].map((i) => hex4(text.charCodeAt(i))).join("")}>`;
}

/** Number for a content stream (2 decimals, no exponent). */
const fmt = (v: number) => String(Math.round(v * 100) / 100);

/** "#rrggbb" → "r g b" (0..1) for rg/RG. */
function rgb(color: MiniColor): string {
  const hex = /^#?([0-9a-f]{6})$/i.exec(color)?.[1] ?? "000000";
  const n = Number.parseInt(hex, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((c) => String(Math.round((c / 255) * 1000) / 1000)).join(" ");
}

const KAPPA = 0.5523;

/** Content-stream operators for one shape (page height `H` flips the y axis). */
function shapeOps(shape: MiniShape, H: number): string {
  const Y = (y: number) => H - y;
  let ops = "q ";
  if (shape.fill) ops += `${rgb(shape.fill)} rg `;
  const stroke = shape.stroke ?? (shape.fill ? undefined : "#000000");
  if (stroke) ops += `${rgb(stroke)} RG ${fmt(shape.lineWidth ?? 1)} w `;
  if (shape.dash?.length) ops += `[${shape.dash.map(fmt).join(" ")}] 0 d `;
  if (shape.round) ops += "1 J 1 j ";
  const m = (x: number, y: number) => `${fmt(x)} ${fmt(Y(y))} m `;
  const l = (x: number, y: number) => `${fmt(x)} ${fmt(Y(y))} l `;
  const c = (x1: number, y1: number, x2: number, y2: number, x: number, y: number) =>
    `${fmt(x1)} ${fmt(Y(y1))} ${fmt(x2)} ${fmt(Y(y2))} ${fmt(x)} ${fmt(Y(y))} c `;
  switch (shape.kind) {
    case "rect": {
      const { x, y, w, h } = shape;
      const r = Math.min(shape.radius ?? 0, w / 2, h / 2);
      if (r <= 0) ops += `${fmt(x)} ${fmt(Y(y + h))} ${fmt(w)} ${fmt(h)} re `;
      else {
        const k = KAPPA * r;
        ops += m(x + r, y) + l(x + w - r, y) + c(x + w - r + k, y, x + w, y + r - k, x + w, y + r);
        ops += l(x + w, y + h - r) + c(x + w, y + h - r + k, x + w - r + k, y + h, x + w - r, y + h);
        ops += l(x + r, y + h) + c(x + r - k, y + h, x, y + h - r + k, x, y + h - r);
        ops += l(x, y + r) + c(x, y + r - k, x + r - k, y, x + r, y) + "h ";
      }
      break;
    }
    case "line":
      ops += m(shape.x1, shape.y1) + l(shape.x2, shape.y2);
      break;
    case "ellipse": {
      const { cx, cy, rx, ry } = shape;
      const kx = KAPPA * rx;
      const ky = KAPPA * ry;
      ops += m(cx + rx, cy) + c(cx + rx, cy + ky, cx + kx, cy + ry, cx, cy + ry) + c(cx - kx, cy + ry, cx - rx, cy + ky, cx - rx, cy);
      ops += c(cx - rx, cy - ky, cx - kx, cy - ry, cx, cy - ry) + c(cx + kx, cy - ry, cx + rx, cy - ky, cx + rx, cy) + "h ";
      break;
    }
    case "path":
      for (const step of shape.d) {
        if (step[0] === "M") ops += m(step[1], step[2]);
        else if (step[0] === "L") ops += l(step[1], step[2]);
        else if (step[0] === "C") ops += c(step[1], step[2], step[3], step[4], step[5], step[6]);
        else ops += "h ";
      }
      break;
  }
  const paint = shape.kind === "line" ? "S" : shape.fill && stroke ? "B" : shape.fill ? "f" : "S";
  return `${ops}${paint} Q\n`;
}

const encoder = new TextEncoder();

const hex4 = (n: number) => n.toString(16).toUpperCase().padStart(4, "0");
/** What each glyph says, so that the text can be searched and copied. */
function toUnicode(font: MiniFont): string {
  const rows = font.chars.map((ch, i) => `<${hex4(i + 1)}> <${[...Array(ch.length).keys()].map((k) => hex4(ch.charCodeAt(k))).join("")}>`);
  const blocks: string[] = [];
  for (let i = 0; i < rows.length; i += 100) blocks.push(`${Math.min(100, rows.length - i)} beginbfchar\n${rows.slice(i, i + 100).join("\n")}\nendbfchar`);
  return `/CIDInit /ProcSet findresource begin\n12 dict begin\nbegincmap\n/CMapName /Sample def\n/CMapType 2 def\n1 begincodespacerange\n<0000> <FFFF>\nendcodespacerange\n${blocks.join("\n")}\nendcmap\nCMapName currentdict /CMap defineresource pop\nend\nend`;
}

export function buildMiniPdf(pages: MiniTextPage[], info: { title?: string; producer?: string; fonts?: MiniFonts } = {}): MiniPdfResult {
  const chunks: Uint8Array[] = [];
  const offsets: number[] = [];
  let length = 0;
  const push = (data: string | Uint8Array) => {
    const bytes = typeof data === "string" ? encoder.encode(data) : data;
    chunks.push(bytes);
    length += bytes.length;
  };
  const lineBoxes: Box[][] = [];
  const rightBoxes: (Box | null)[][] = [];

  // Object numbers: 1 catalog, 2 pages, 3 Helvetica, 4 Helvetica-Bold, 5 info, 6 Courier,
  // 7 Courier-Bold, then page and content.
  const pageObjNums: number[] = [];
  let next = 8;
  const pagePlans = pages.map((page) => {
    const pageNum = next++;
    const contentNum = next++;
    pageObjNums.push(pageNum);
    return { page, pageNum, contentNum };
  });

  // Each given font takes five objects: font, descendant, descriptor, file, characters.
  const own = info.fonts ? ([["F5", info.fonts.text], ["F6", info.fonts.hand]] as const).filter(([, f], i) => i === 0 || pages.some((p) => p.lines.some((l) => l.hand && f))) : [];
  const ownNums = own.map(() => (next += 5) - 5);

  const header = "%PDF-1.4\n%\u00e2\u00e3\u00cf\u00d3\n";
  push(header);

  const writeObj = (num: number, body: string | Uint8Array[], dict?: string) => {
    offsets[num] = length;
    if (typeof body === "string") push(`${num} 0 obj\n${body}\nendobj\n`);
    else {
      push(`${num} 0 obj\n${dict}\nstream\n`);
      for (const b of body) push(b);
      push(`\nendstream\nendobj\n`);
    }
  };

  writeObj(1, "<< /Type /Catalog /Pages 2 0 R >>");
  writeObj(2, `<< /Type /Pages /Kids [${pageObjNums.map((n) => `${n} 0 R`).join(" ")}] /Count ${pages.length} >>`);
  writeObj(3, "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>");
  writeObj(4, "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>");
  const now = new Date();
  const pdfDate = `D:${now.getUTCFullYear()}${String(now.getUTCMonth() + 1).padStart(2, "0")}${String(now.getUTCDate()).padStart(2, "0")}000000Z`;
  writeObj(5, `<< /Producer ${pdfString(info.producer ?? "Freedomscan")} ${info.title ? `/Title ${infoString(info.title)}` : ""} /CreationDate (${pdfDate}) >>`);
  writeObj(6, "<< /Type /Font /Subtype /Type1 /BaseFont /Courier /Encoding /WinAnsiEncoding >>");
  writeObj(7, "<< /Type /Font /Subtype /Type1 /BaseFont /Courier-Bold /Encoding /WinAnsiEncoding >>");
  own.forEach(([name, font], i) => {
    const n = ownNums[i]!;
    const base = `SAMPLE+Freedomscan${name === "F6" ? "Hand" : "Text"}`;
    const narrow = font.widths.flatMap((w, k) => (w === 1000 ? [] : [`${k + 1} [${w}]`]));
    writeObj(n, `<< /Type /Font /Subtype /Type0 /BaseFont /${base} /Encoding /Identity-H /DescendantFonts [${n + 1} 0 R] /ToUnicode ${n + 4} 0 R >>`);
    writeObj(n + 1, `<< /Type /Font /Subtype /CIDFontType2 /BaseFont /${base} /CIDSystemInfo << /Registry (Adobe) /Ordering (Identity) /Supplement 0 >> /FontDescriptor ${n + 2} 0 R /CIDToGIDMap /Identity /DW 1000 /W [${narrow.join(" ")}] >>`);
    writeObj(n + 2, `<< /Type /FontDescriptor /FontName /${base} /Flags 4 /FontBBox [-200 -300 1200 1000] /ItalicAngle 0 /Ascent 880 /Descent -120 /CapHeight 733 /StemV 80 /FontFile2 ${n + 3} 0 R >>`);
    writeObj(n + 3, [font.data], `<< /Length ${font.data.length} /Length1 ${font.size} /Filter /FlateDecode >>`);
    const cmap = encoder.encode(toUnicode(font));
    writeObj(n + 4, [cmap], `<< /Length ${cmap.length} >>`);
  });

  for (const { page, pageNum, contentNum } of pagePlans) {
    const W = page.widthPt ?? 612;
    const H = page.heightPt ?? 792;
    let content = "";
    const boxes: Box[] = [];
    const rboxes: (Box | null)[] = [];
    const norm = (x0: number, top: number, x1: number, bottom: number) =>
      [x0 / W, top / H, x1 / W, bottom / H].map((v) => Math.round(v * 10000) / 10000) as Box;
    const mg = typeof page.margin === "number" ? { top: page.margin, right: page.margin, bottom: page.margin, left: page.margin } : (page.margin ?? {});
    const left = mg.left ?? 64;
    const rightMargin = mg.right ?? 64;
    if (page.background) content += shapeOps({ kind: "rect", x: 0, y: 0, w: W, h: H, fill: page.background }, H);
    for (const shape of page.shapes ?? []) if (!shape.over) content += shapeOps(shape, H);
    let y = H - (mg.top ?? 64);
    let color = "#000000";
    let tracking = 0;
    let weight = "";
    content += "BT\n";
    for (const line of page.lines) {
      const size = line.size ?? 11;
      // Courier has no Chinese: such a line is drawn with the given font as well.
      const given = info.fonts && (line.hand ? info.fonts.hand : !line.mono || /[^\u0020-\u00ff]/.test(line.text + (line.right ?? "")) ? info.fonts.text : undefined);
      const mono = line.mono && !given;
      const font = given ? (line.hand ? "F6" : "F5") : mono ? (line.bold ? "F4" : "F3") : line.bold ? "F2" : "F1";
      const lineColor = line.color ?? "#000000";
      if (lineColor !== color) {
        content += `${rgb(lineColor)} rg ${rgb(lineColor)} RG\n`;
        color = lineColor;
      }
      // One weight is enough: bold is the same outline with a thin stroke around it.
      const thick = given && line.bold ? fmt(size * 0.034) : "";
      if (thick !== weight) {
        content += thick ? `2 Tr ${thick} w\n` : "0 Tr\n";
        weight = thick;
      }
      const show = (text: string) => (given ? `<${[...text].map((ch) => hex4(glyph(given, ch))).join("")}>` : pdfString(text));
      const lineTracking = line.tracking ?? 0;
      if (lineTracking !== tracking) {
        content += `${fmt(lineTracking)} Tc\n`;
        tracking = lineTracking;
      }
      const widthOf = (text: string) => textWidth(text, size, line.bold, mono, given) + lineTracking * Math.max(0, [...text].length - 1);
      const w = widthOf(line.text);
      const rightEdge = line.rightEdge ?? W - rightMargin;
      let x: number;
      let baseline: number;
      if (line.at) {
        baseline = H - line.at.y;
        x = line.align === "right" ? line.at.x - w : line.align === "center" ? line.at.x - w / 2 : line.at.x;
      } else {
        y -= (line.gap ?? 0) + size * (line.leading ?? 1.45);
        baseline = y;
        x = line.align === "right" ? rightEdge - w : line.align === "center" ? (left + rightEdge) / 2 - w / 2 : left + (line.indent ?? 0);
      }
      content += `/${font} ${fmt(size)} Tf 1 0 0 1 ${fmt(x)} ${fmt(baseline)} Tm ${show(line.text)} Tj\n`;
      const top = H - (baseline + size * 0.92);
      const bottom = H - (baseline - size * 0.24);
      boxes.push(norm(x, top, x + w, bottom));
      if (line.right) {
        const rw = widthOf(line.right);
        const rx = rightEdge - rw;
        content += `1 0 0 1 ${fmt(rx)} ${fmt(baseline)} Tm ${show(line.right)} Tj\n`;
        rboxes.push(norm(rx, top, rx + rw, bottom));
      } else rboxes.push(null);
    }
    content += "ET\n";
    for (const shape of page.shapes ?? []) if (shape.over) content += shapeOps(shape, H);
    lineBoxes.push(boxes);
    rightBoxes.push(rboxes);
    const resources = `<< /Font << /F1 3 0 R /F2 4 0 R /F3 6 0 R /F4 7 0 R ${own.map(([name], i) => `/${name} ${ownNums[i]} 0 R `).join("")}>> >>`;
    writeObj(pageNum, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${fmt(W)} ${fmt(H)}] /Resources ${resources} /Contents ${contentNum} 0 R >>`);
    const contentBytes = encoder.encode(content);
    writeObj(contentNum, [contentBytes], `<< /Length ${contentBytes.length} >>`);
  }

  const total = next;
  const xrefOffset = length;
  let xref = `xref\n0 ${total}\n0000000000 65535 f \n`;
  for (let i = 1; i < total; i++) xref += `${String(offsets[i] ?? 0).padStart(10, "0")} 00000 n \n`;
  push(xref);
  push(`trailer\n<< /Size ${total} /Root 1 0 R /Info 5 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`);

  const out = new Uint8Array(length);
  let pos = 0;
  for (const c of chunks) {
    out.set(c, pos);
    pos += c.length;
  }
  return { bytes: out, lineBoxes, rightBoxes };
}

/** Rough page count of any PDF without parsing it (fallback when pdf.js / @freedomscan/pdf are unavailable). */
export function estimatePageCount(bytes: Uint8Array): number {
  const text = new TextDecoder("latin1").decode(bytes);
  const count = text.match(/\/Type\s*\/Page(?!s)/g)?.length ?? 0;
  return Math.max(1, count);
}
