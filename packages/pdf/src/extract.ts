/**
 * extractText — page text + word boxes from any PDF's text (our invisible OCR layer included),
 * via pdf.js. Boxes are normalized to the displayed page (CropBox + /Rotate), origin top-left.
 *
 * Words are maximal non-space runs of one pdf.js text item; CJK runs are not split into
 * characters (consumers can subdivide a box proportionally). pdf.js tells only how wide the whole
 * item is: where its words begin follows from how wide such characters are in common fonts, about
 * a tenth of a character off. Watermarks we add are marked as /Artifact and skipped unless
 * `includeArtifacts`.
 */
import { pitchOf, sharesOf } from "@freedomscan/ocr/metrics";
import type { Box } from "@freedomscan/schema";
import type { PDFPageProxy } from "pdfjs-dist";
import type { ExtractedPage, PdfBytes, TextLayerWord } from "./types.ts";
import { openWithPdfjs } from "./pdfjs.ts";
import { PdfError } from "./errors.ts";
import { cleanGlyph } from "./convert/pdf/unicode.ts";
import { assemble, inReadingOrder, placeOnLine, type Token } from "./reading-order.ts";
import { runsLeftward } from "./util/text.ts";

export interface ExtractTextOptions {
  /** 1-based page numbers (default: all). */
  pages?: number[];
  password?: string;
  /** Include text inside /Artifact marked content (watermarks, headers). Default false. */
  includeArtifacts?: boolean;
  /** False: only what is printed on the page, not what stands in the fields of a form. */
  fields?: boolean;
}

interface RawTextItem {
  str: string;
  transform: number[];
  width: number;
  height: number;
  fontName: string;
  hasEOL: boolean;
  /** "rtl": `str` is in the order it is read in, the line begins at its right end. */
  dir?: string;
}

interface RawMarked {
  type: string;
  tag?: string | null;
}

/**
 * Where the words of a line from right to left begin, in shares of its width from its left end. Several Latin words in a
 * row still run from left to right.
 */
function fromTheRight(chars: readonly string[], shares: readonly number[]): number[] {
  const parts: { at: number; text: string; width: number }[] = [];
  chars.forEach((c, i) => {
    const last = parts[parts.length - 1];
    if (last && /\s/u.test(last.text) === /\s/u.test(c)) {
      last.text += c;
      last.width += shares[i]!;
    } else parts.push({ at: i, text: c, width: shares[i]! });
  });
  const latin = (t: string | undefined): boolean => t !== undefined && /[A-Za-z\u00c0-\u024f]/.test(t) && !runsLeftward(t);
  const shown: typeof parts = [];
  for (let i = parts.length - 1; i >= 0; i--) {
    let from = i;
    if (latin(parts[i]!.text)) while (latin(parts[from - 2]?.text)) from -= 2;
    shown.push(...parts.slice(from, i + 1));
    i = from;
  }
  const out = new Array<number>(chars.length).fill(0);
  let x = 0;
  for (const part of shown) {
    out[part.at] = x;
    x += part.width;
  }
  return out;
}

/** The fonts of a page that have a fixed pitch, and which. */
function pitches(items: readonly (RawTextItem | RawMarked)[]): Map<string, number | undefined> {
  const texts = new Map<string, { chars: string[]; em: number }[]>();
  for (const item of items) {
    if ("type" in item || !item.str.trim() || !(item.height > 0)) continue;
    const text = { chars: Array.from(item.str), em: item.width / item.height };
    const own = texts.get(item.fontName);
    if (own) own.push(text);
    else texts.set(item.fontName, [text]);
  }
  return new Map([...texts].map(([font, own]) => [font, pitchOf(own)]));
}

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);

/** Characters of a font that doesn't say what they mean: private or missing codes. */
const meaningless = (code: number): boolean => code === 0xfffd || (code >= 0xe000 && code <= 0xf8ff) || (code >= 0x7f && code < 0xa0) || code < 0x20 || code >= 0xf0000;

async function pageTokens(page: PDFPageProxy, includeArtifacts: boolean): Promise<{ tokens: Token[]; unreadable: number }> {
  const viewport = page.getViewport({ scale: 1 });
  const content = await page.getTextContent({ includeMarkedContent: true });
  const fixed = pitches(content.items as (RawTextItem | RawMarked)[]);
  const tokens: Token[] = [];
  let all = 0;
  let bad = 0;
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
    for (const c of item.str) {
      if (c === " ") continue;
      all++;
      if (meaningless(c.codePointAt(0)!)) bad++;
    }
    // Chrome and Word write some characters as the radicals they look like (⽬ for 目): nobody finds those.
    const str = cleanGlyph(item.str, "");
    if (!str || /^\s+$/u.test(str)) {
      if (str) pendingSpace = true;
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
    // From top to bottom the width is one character's and the height is the column's; it hangs from the middle of its top.
    const vertical = style?.vertical === true;
    const height = vertical ? item.width || advLen : item.height || upLen;
    const width = vertical ? item.height : item.width;
    const along: [number, number] = vertical ? [-up[0], -up[1]] : adv;
    const over: [number, number] = vertical ? adv : up;
    if (vertical) [asc, desc] = [0.5, -0.5];

    // Split into whitespace-separated runs.
    const chars = Array.from(str);
    const n = chars.length;
    const shares = vertical ? chars.map(() => 1 / n) : sharesOf(chars, style?.fontFamily === "serif", fixed.get(item.fontName));
    const begins = item.dir === "rtl" && runsLeftward(str) ? fromTheRight(chars, shares) : null;
    let i = 0;
    let across = 0;
    while (i < n) {
      if (/\s/u.test(chars[i]!)) {
        pendingSpace = true;
        across += shares[i]!;
        i++;
        continue;
      }
      let j = i;
      let long = 0;
      while (j < n && !/\s/u.test(chars[j]!)) long += shares[j++]!;
      const first = begins ? begins[i]! : across;
      const t0 = first * width;
      const t1 = (first + long) * width;
      across += long;
      const pts: [number, number][] = [];
      for (const t of [t0, t1]) {
        for (const s of [desc, asc]) {
          const x = e + along[0] * t + over[0] * height * s;
          const y = f + along[1] * t + over[1] * height * s;
          pts.push(viewport.convertToViewportPoint(x, y) as [number, number]);
        }
      }
      const xs = pts.map((p) => p[0] / viewport.width);
      const ys = pts.map((p) => p[1] / viewport.height);
      const box: Box = [clamp01(Math.min(...xs)), clamp01(Math.min(...ys)), clamp01(Math.max(...xs)), clamp01(Math.max(...ys))];
      const [begin, end] = [t0, t1].map((t) => viewport.convertToViewportPoint(e + along[0] * t, f + along[1] * t) as [number, number]) as [[number, number], [number, number]];
      if (box[2] > box[0] || box[3] > box[1]) {
        tokens.push({
          text: chars.slice(i, j).join(""),
          box,
          height,
          ...placeOnLine(begin, end, [((box[0] + box[2]) / 2) * viewport.width, ((box[1] + box[3]) / 2) * viewport.height]),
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
  return { tokens: inReadingOrder(tokens, viewport.width), unreadable: all === 0 ? 0 : bad / all };
}

interface WidgetAnnotation {
  fieldType?: string | null;
  fieldValue?: string | string[] | null;
  /** 2: hidden, 32: not shown on the screen. */
  annotationFlags?: number;
  password?: boolean;
  rect: number[];
}

/** What was written into the fields of a form is no part of the page's content, but everybody sees it there. */
async function fieldWords(page: PDFPageProxy): Promise<TextLayerWord[]> {
  const viewport = page.getViewport({ scale: 1 });
  return ((await page.getAnnotations()) as WidgetAnnotation[]).flatMap((a) => {
    if ((a.fieldType !== "Tx" && a.fieldType !== "Ch") || a.password || ((a.annotationFlags ?? 0) & 34) !== 0) return [];
    const lines = (Array.isArray(a.fieldValue) ? a.fieldValue : [a.fieldValue ?? ""]).join(", ").split(/\r\n?|\n/).filter((l) => l.trim());
    const [x0, y0] = viewport.convertToViewportPoint(a.rect[0]!, a.rect[1]!) as [number, number];
    const [x1, y1] = viewport.convertToViewportPoint(a.rect[2]!, a.rect[3]!) as [number, number];
    const [left, right] = [Math.min(x0, x1) / viewport.width, Math.max(x0, x1) / viewport.width];
    const [top, bottom] = [Math.min(y0, y1) / viewport.height, Math.max(y0, y1) / viewport.height];
    const step = (bottom - top) / lines.length;
    return lines.map((text, i) => ({ text: text.trim(), box: [clamp01(left), clamp01(top + i * step), clamp01(right), clamp01(top + (i + 1) * step)] as Box }));
  });
}

/** With a larger share of characters whose font doesn't say what they are, a page is better read from its picture. */
export const TOO_UNREADABLE = 0.2;

/** Text and word boxes of one page opened with pdf.js. `unreadable`: that share, 0..1. */
export async function extractPage(page: PDFPageProxy, opts: Pick<ExtractTextOptions, "includeArtifacts" | "fields"> = {}): Promise<{ text: string; words: TextLayerWord[]; unreadable: number }> {
  const { tokens, unreadable } = await pageTokens(page, opts.includeArtifacts ?? false);
  // A page without any text of its own is a picture that somebody still has to read, with what was filled in on it.
  const fields = opts.fields === false || tokens.length === 0 ? [] : await fieldWords(page);
  return { text: [assemble(tokens), ...fields.map((f) => f.text)].filter(Boolean).join("\n"), words: [...tokens.map((t) => ({ text: t.text, box: t.box })), ...fields], unreadable };
}

/**
 * Of what was read on the picture of a page, the words that aren't there as text already (`own`: the line of a fax
 * machine): written behind the page they would stand there twice, and be found and copied twice.
 */
export function notYetThere(read: readonly TextLayerWord[], own: readonly TextLayerWord[]): TextLayerWord[] {
  if (!own.length) return [...read];
  return read.filter(({ box: [x0, y0, x1, y1] }) => {
    const there = own.reduce((sum, { box: b }) => sum + Math.max(0, Math.min(x1, b[2]) - Math.max(x0, b[0])) * Math.max(0, Math.min(y1, b[3]) - Math.max(y0, b[1])), 0);
    return there < 0.5 * (x1 - x0) * (y1 - y0);
  });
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
      const { text, words, unreadable } = await extractPage(page, opts);
      page.cleanup();
      out.push({ page: p, text, words, ...(unreadable ? { unreadable } : {}) });
    }
    return out;
  } finally {
    await doc.loadingTask.destroy();
  }
}
