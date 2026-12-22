import type { Box } from "@freedomscan/schema";

/**
 * A tiny, dependency-free PDF writer used for (1) the sample documents of local mode and
 * (2) a fallback for "photos → PDF" while @freedomscan/pdf's imagesToPdf is not implemented.
 * Text pages use the standard Helvetica fonts (WinAnsi, Latin text only) and produce a real,
 * selectable text layer. Image pages embed JPEG data directly (DCTDecode).
 * It is NOT the Freedomscan file format writer — that is @freedomscan/pdf (document.json etc.).
 */

export interface MiniTextLine {
  text: string;
  size?: number;
  bold?: boolean;
  /** Extra space before the line, in points. */
  gap?: number;
  /** Left indent in points (relative to the margin). */
  indent?: number;
  /** Right-align the whole line. */
  align?: "left" | "right";
  /** A second run on the same baseline, right-aligned (amount columns: "TOTAL ……… 83.20"). */
  right?: string;
}

export type MiniPage =
  | { kind?: "text"; lines: MiniTextLine[]; widthPt?: number; heightPt?: number }
  | { kind: "image"; jpeg: Uint8Array; widthPx: number; heightPx: number; widthPt?: number; heightPt?: number };

export interface MiniPdfResult {
  bytes: Uint8Array;
  /** Normalized boxes [x0, y0, x1, y1] (origin top-left) for every text line, per page. */
  lineBoxes: Box[][];
  /** Boxes of the right-aligned runs (`right`), or null, per page and line. */
  rightBoxes: (Box | null)[][];
}

// Helvetica glyph widths (1/1000 em) for ASCII 32..126 (Adobe AFM).
const HELVETICA = [
  278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278,
  278, 584, 584, 584, 556, 1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722,
  667, 944, 667, 667, 611, 278, 278, 278, 469, 556, 333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556,
  556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584,
];

export function textWidth(text: string, size: number, bold = false): number {
  let w = 0;
  for (const ch of text) {
    const code = ch.codePointAt(0)!;
    w += code >= 32 && code <= 126 ? HELVETICA[code - 32]! : 556;
  }
  return (w / 1000) * size * (bold ? 1.06 : 1);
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

const encoder = new TextEncoder();

export function buildMiniPdf(pages: MiniPage[], info: { title?: string; producer?: string } = {}): MiniPdfResult {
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

  // Object numbers: 1 catalog, 2 pages, 3 Helvetica, 4 Helvetica-Bold, 5 info, then 2-3 per page.
  const pageObjNums: number[] = [];
  let next = 6;
  const pagePlans = pages.map((page) => {
    const pageNum = next++;
    const contentNum = next++;
    const imageNum = page.kind === "image" ? next++ : null;
    pageObjNums.push(pageNum);
    return { page, pageNum, contentNum, imageNum };
  });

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
  writeObj(5, `<< /Producer ${pdfString(info.producer ?? "Freedomscan")} ${info.title ? `/Title ${pdfString(info.title)}` : ""} /CreationDate (${pdfDate}) >>`);

  for (const { page, pageNum, contentNum, imageNum } of pagePlans) {
    const W = page.widthPt ?? 612;
    const H = page.heightPt ?? 792;
    let content = "";
    const boxes: Box[] = [];
    const rboxes: (Box | null)[] = [];
    const norm = (x0: number, top: number, x1: number, bottom: number) =>
      [x0 / W, top / H, x1 / W, bottom / H].map((v) => Math.round(v * 10000) / 10000) as Box;
    if (page.kind === "image") {
      content = `q ${W.toFixed(2)} 0 0 ${H.toFixed(2)} 0 0 cm /Im1 Do Q\n`;
    } else {
      const margin = 64;
      let y = H - margin;
      content += "BT\n";
      for (const line of page.lines) {
        const size = line.size ?? 11;
        y -= (line.gap ?? 0) + size * 1.45;
        const w = textWidth(line.text, size, line.bold);
        const x = line.align === "right" ? W - margin - w : margin + (line.indent ?? 0);
        content += `/${line.bold ? "F2" : "F1"} ${size} Tf 1 0 0 1 ${x.toFixed(2)} ${y.toFixed(2)} Tm ${pdfString(line.text)} Tj\n`;
        const top = H - (y + size * 0.92);
        const bottom = H - (y - size * 0.24);
        boxes.push(norm(x, top, x + w, bottom));
        if (line.right) {
          const rw = textWidth(line.right, size, line.bold);
          const rx = W - margin - rw;
          content += `1 0 0 1 ${rx.toFixed(2)} ${y.toFixed(2)} Tm ${pdfString(line.right)} Tj\n`;
          rboxes.push(norm(rx, top, rx + rw, bottom));
        } else rboxes.push(null);
      }
      content += "ET\n";
    }
    lineBoxes.push(boxes);
    rightBoxes.push(rboxes);
    const resources = imageNum
      ? `<< /XObject << /Im1 ${imageNum} 0 R >> >>`
      : "<< /Font << /F1 3 0 R /F2 4 0 R >> >>";
    writeObj(pageNum, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] /Resources ${resources} /Contents ${contentNum} 0 R >>`);
    const contentBytes = encoder.encode(content);
    writeObj(contentNum, [contentBytes], `<< /Length ${contentBytes.length} >>`);
    if (imageNum && page.kind === "image") {
      writeObj(
        imageNum,
        [page.jpeg],
        `<< /Type /XObject /Subtype /Image /Width ${page.widthPx} /Height ${page.heightPx} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${page.jpeg.length} >>`,
      );
    }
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
