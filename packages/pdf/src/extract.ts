/**
 * extractText — page text + word boxes from any PDF's text (our invisible OCR layer included),
 * via pdf.js. Boxes are normalized to the displayed page (CropBox + /Rotate), origin top-left.
 *
 * Words are maximal non-space runs of one pdf.js text item; CJK runs are not split into
 * characters (consumers can subdivide a box proportionally). Watermarks we add are marked as
 * /Artifact and skipped unless `includeArtifacts`.
 */
import type { Box } from "@freedomscan/schema";
import type { PDFPageProxy } from "pdfjs-dist";
import type { ExtractedPage, PdfBytes, TextLayerWord } from "./types.ts";
import { openWithPdfjs } from "./pdfjs.ts";
import { PdfError } from "./errors.ts";
import { codePointLength, firstCodePoint, isNoSpaceScript, lastCodePoint } from "./util/text.ts";

export interface ExtractTextOptions {
  /** 1-based page numbers (default: all). */
  pages?: number[];
  password?: string;
  /** Include text inside /Artifact marked content (watermarks, headers). Default false. */
  includeArtifacts?: boolean;
}

interface Token {
  text: string;
  box: Box;
  /** Font height in points (for gap heuristics). */
  height: number;
  /** Baseline origin in viewport space (for line detection). */
  baseX: number;
  baseY: number;
  spaceBefore: boolean;
  newLineBefore: boolean;
}

interface RawTextItem {
  str: string;
  transform: number[];
  width: number;
  height: number;
  fontName: string;
  hasEOL: boolean;
}

interface RawMarked {
  type: string;
  tag?: string | null;
}

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);

async function pageTokens(page: PDFPageProxy, includeArtifacts: boolean): Promise<Token[]> {
  const viewport = page.getViewport({ scale: 1 });
  const content = await page.getTextContent({ includeMarkedContent: true });
  const tokens: Token[] = [];
  const markedStack: boolean[] = [];
  let artifactDepth = 0;
  let pendingSpace = false;
  let pendingEol = false;

  for (const raw of content.items as (RawTextItem | RawMarked)[]) {
    if ("type" in raw) {
      if (raw.type === "beginMarkedContent" || raw.type === "beginMarkedContentProps") {
        const art = raw.tag === "Artifact";
        markedStack.push(art);
        if (art) artifactDepth++;
      } else if (raw.type === "endMarkedContent") {
        if (markedStack.pop()) artifactDepth--;
      }
      continue;
    }
    const item = raw;
    if (artifactDepth > 0 && !includeArtifacts) continue;
    if (!item.str || /^\s+$/u.test(item.str)) {
      if (item.str) pendingSpace = true;
      if (item.hasEOL) pendingEol = true;
      continue;
    }
    const [a, b, c, d, e, f] = item.transform as [number, number, number, number, number, number];
    const style = content.styles[item.fontName];
    let asc = style && Number.isFinite(style.ascent) && style.ascent > 0 ? style.ascent : 0.8;
    let desc = style && Number.isFinite(style.descent) ? style.descent : -0.2;
    if (desc > 0) desc = -desc;
    if (asc - desc < 0.5) {
      asc = 0.8;
      desc = -0.2;
    }
    const advLen = Math.hypot(a, b) || 1;
    const upLen = Math.hypot(c, d) || 1;
    const adv: [number, number] = [a / advLen, b / advLen];
    const up: [number, number] = [c / upLen, d / upLen];
    const height = item.height || upLen;
    const width = item.width;

    // Split into whitespace-separated runs, measuring by code points.
    const chars = Array.from(item.str);
    const n = chars.length;
    let i = 0;
    while (i < n) {
      if (/\s/u.test(chars[i]!)) {
        pendingSpace = true;
        i++;
        continue;
      }
      let j = i;
      while (j < n && !/\s/u.test(chars[j]!)) j++;
      const t0 = (i / n) * width;
      const t1 = (j / n) * width;
      const pts: [number, number][] = [];
      for (const t of [t0, t1]) {
        for (const s of [desc, asc]) {
          const x = e + adv[0] * t + up[0] * height * s;
          const y = f + adv[1] * t + up[1] * height * s;
          pts.push(viewport.convertToViewportPoint(x, y) as [number, number]);
        }
      }
      const xs = pts.map((p) => p[0] / viewport.width);
      const ys = pts.map((p) => p[1] / viewport.height);
      const box: Box = [clamp01(Math.min(...xs)), clamp01(Math.min(...ys)), clamp01(Math.max(...xs)), clamp01(Math.max(...ys))];
      const base = viewport.convertToViewportPoint(e + adv[0] * t0, f + adv[1] * t0) as [number, number];
      if (box[2] > box[0] || box[3] > box[1]) {
        tokens.push({
          text: chars.slice(i, j).join(""),
          box,
          height,
          baseX: base[0],
          baseY: base[1],
          spaceBefore: pendingSpace,
          newLineBefore: pendingEol,
        });
      }
      pendingSpace = false;
      pendingEol = false;
      i = j;
    }
    if (item.hasEOL) pendingEol = true;
  }
  return tokens;
}

/** Join tokens into page text: lines by EOL/geometry, spaces by markers and script rules. */
function assemble(tokens: Token[]): string {
  let out = "";
  let prev: Token | undefined;
  for (const t of tokens) {
    if (prev) {
      const lineJump =
        t.newLineBefore ||
        Math.abs(t.baseY - prev.baseY) > 0.6 * Math.max(prev.height, t.height) ||
        t.baseX < prev.baseX - 0.5 * prev.height;
      if (lineJump) out += "\n";
      else if (t.spaceBefore) {
        const cjkPair = isNoSpaceScript(lastCodePoint(prev.text)) && isNoSpaceScript(firstCodePoint(t.text));
        if (!cjkPair) out += " ";
        else {
          // CJK does not use spaces; keep one only for wide gaps (e.g. table columns).
          const charW = (prev.box[2] - prev.box[0]) / Math.max(1, codePointLength(prev.text));
          if (t.box[0] - prev.box[2] > 1.5 * charW) out += " ";
        }
      }
    }
    out += t.text;
    prev = t;
  }
  return out;
}

/** Text + word boxes from the text layer (ours or any PDF's). */
export async function extractText(pdf: PdfBytes, opts: ExtractTextOptions = {}): Promise<ExtractedPage[]> {
  const doc = await openWithPdfjs(pdf, opts.password !== undefined ? { password: opts.password } : {});
  try {
    const count = doc.numPages;
    const pages = opts.pages ?? Array.from({ length: count }, (_, i) => i + 1);
    for (const p of pages) {
      if (!Number.isInteger(p) || p < 1 || p > count) {
        throw new PdfError("page_out_of_range", `Page ${String(p)} does not exist (this PDF has ${count} pages)`, { page: p, pageCount: count });
      }
    }
    const out: ExtractedPage[] = [];
    for (const p of pages) {
      const page = await doc.getPage(p);
      const tokens = await pageTokens(page, opts.includeArtifacts ?? false);
      page.cleanup();
      const words: TextLayerWord[] = tokens.map((t) => ({ text: t.text, box: t.box }));
      out.push({ page: p, text: assemble(tokens), words });
    }
    return out;
  } finally {
    await doc.loadingTask.destroy();
  }
}
