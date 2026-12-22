/**
 * Fonts for visible text (textToPdf, watermarks, annotations, form values).
 *
 * The 14 standard PDF fonts only cover WinAnsi (Western European). Everything else — Chinese,
 * Japanese, Korean, Cyrillic, Greek, … — needs a Unicode font, which is *injected* so the
 * library ships no multi-megabyte font files:
 *
 *   - per call: `{ font: ttfBytes }` (or an array = fallback chain, tried per character)
 *   - globally: `setFontLoader(async ({ text, purpose, language }) => bytes)`
 *
 * Without a font, non-WinAnsi text fails with `PdfError("font_required")`.
 * fontkit is imported lazily, only when a custom font is embedded.
 */
import { StandardFonts, type PDFDocument, type PDFFont } from "@cantoo/pdf-lib";
import type { FontLoader, FontRequest, FontSource } from "./types.ts";
import { PdfError } from "./errors.ts";

let fontLoader: FontLoader | null = null;

/** Install (or clear with `null`) the app-wide font loader used when text needs a Unicode font. */
export function setFontLoader(loader: FontLoader | null): void {
  fontLoader = loader;
}

const CP1252_EXTRA = new Set([
  0x20ac, 0x201a, 0x0192, 0x201e, 0x2026, 0x2020, 0x2021, 0x02c6, 0x2030, 0x0160, 0x2039, 0x0152, 0x017d, 0x2018, 0x2019, 0x201c,
  0x201d, 0x2022, 0x2013, 0x2014, 0x02dc, 0x2122, 0x0161, 0x203a, 0x0153, 0x017e, 0x0178,
]);

/** Can the standard fonts (WinAnsiEncoding) show this code point? */
export function isWinAnsiCodePoint(cp: number): boolean {
  return (cp >= 0x20 && cp <= 0x7e) || (cp >= 0xa0 && cp <= 0xff) || CP1252_EXTRA.has(cp);
}

export function isWinAnsiText(text: string): boolean {
  for (const ch of text) {
    const cp = ch.codePointAt(0)!;
    if (cp === 0x0a || cp === 0x0d || cp === 0x09) continue;
    if (!isWinAnsiCodePoint(cp)) return false;
  }
  return true;
}

interface FontkitFont {
  postscriptName: string | null;
  hasGlyphForCodePoint(cp: number): boolean;
}
interface FontkitCollection {
  fonts: FontkitFont[];
}
interface FontkitModule {
  create(buffer: Uint8Array, postscriptName?: string): FontkitFont | FontkitCollection | null;
}

let fontkitPromise: Promise<FontkitModule> | null = null;
async function loadFontkit(): Promise<FontkitModule> {
  fontkitPromise ??= import("@cantoo/fontkit").then((m) => ((m as unknown as { default?: FontkitModule }).default ?? (m as unknown as FontkitModule)));
  return fontkitPromise;
}

export interface ResolvedFont {
  pdf: PDFFont;
  /** Does this font have a glyph for the code point? */
  covers(cp: number): boolean;
  standard: boolean;
}

export interface FontSet {
  regular: ResolvedFont[];
  bold: ResolvedFont[];
  italic: ResolvedFont[];
  mono: ResolvedFont[];
  /** No real bold face: draw bold with fill+stroke. */
  fauxBold: boolean;
  /** No real italic face: draw italic with a skewed text matrix. */
  fauxItalic: boolean;
}

export interface FontOptions {
  font?: FontSource | undefined;
  purpose: FontRequest["purpose"];
  language?: string | undefined;
  /** Also prepare bold/italic/mono standard faces (textToPdf). */
  styles?: boolean;
}

function standard(doc: PDFDocument, name: StandardFonts): ResolvedFont {
  return { pdf: doc.embedStandardFont(name), covers: isWinAnsiCodePoint, standard: true };
}

async function embedCustom(doc: PDFDocument, bytes: Uint8Array): Promise<ResolvedFont> {
  const fontkit = await loadFontkit();
  doc.registerFontkit(fontkit as unknown as Parameters<PDFDocument["registerFontkit"]>[0]);
  let face: FontkitFont | null;
  let isCollection = false;
  try {
    const opened = fontkit.create(bytes);
    isCollection = !!opened && "fonts" in opened;
    face = opened && "fonts" in opened ? (opened.fonts[0] ?? null) : opened;
  } catch (e) {
    throw new PdfError("invalid_argument", `The font could not be read (TTF/OTF/TTC expected): ${e instanceof Error ? e.message : String(e)}`, undefined, { cause: e });
  }
  if (!face) throw new PdfError("invalid_argument", "The font could not be read (empty font collection)");
  const pdf = await doc.embedFont(bytes, {
    subset: true,
    ...(isCollection && face.postscriptName ? { postscriptName: face.postscriptName } : {}),
  });
  const f = face;
  return { pdf, covers: (cp) => cp === 0x20 || f.hasGlyphForCodePoint(cp), standard: false };
}

/** Resolve the fonts needed to draw `text`. Throws `font_required` when no font can show it. */
export async function resolveFonts(doc: PDFDocument, text: string, opts: FontOptions): Promise<FontSet> {
  const needsUnicode = !isWinAnsiText(text);
  let source: FontSource | null | undefined = opts.font;
  if (!source && needsUnicode && fontLoader) {
    source = await fontLoader({ text, purpose: opts.purpose, ...(opts.language ? { language: opts.language } : {}) });
  }
  const sources = source ? (Array.isArray(source) ? source : [source]) : [];
  if (needsUnicode && sources.length === 0) {
    const sample = Array.from(text).find((ch) => !isWinAnsiCodePoint(ch.codePointAt(0)!) && !/\s/.test(ch)) ?? "?";
    throw new PdfError(
      "font_required",
      `The text contains characters (for example "${sample}") that the built-in PDF fonts cannot show. Provide a Unicode font (TTF/OTF) with the "font" option or setFontLoader().`,
      { sample },
    );
  }
  const custom: ResolvedFont[] = [];
  for (const bytes of sources) {
    if (!(bytes instanceof Uint8Array) || bytes.length === 0) throw new PdfError("invalid_argument", "Font bytes are empty");
    custom.push(await embedCustom(doc, bytes));
  }
  const helv = standard(doc, StandardFonts.Helvetica);
  if (!opts.styles) {
    return { regular: [...custom, helv], bold: [...custom, helv], italic: [...custom, helv], mono: [...custom, helv], fauxBold: true, fauxItalic: true };
  }
  if (custom.length > 0) {
    const courier = standard(doc, StandardFonts.Courier);
    return { regular: [...custom, helv], bold: [...custom, helv], italic: [...custom, helv], mono: [courier, ...custom], fauxBold: true, fauxItalic: true };
  }
  return {
    regular: [helv],
    bold: [standard(doc, StandardFonts.HelveticaBold)],
    italic: [standard(doc, StandardFonts.HelveticaOblique)],
    mono: [standard(doc, StandardFonts.Courier)],
    fauxBold: false,
    fauxItalic: false,
  };
}

export interface Run {
  font: ResolvedFont;
  text: string;
}

/** Split text into runs, choosing per character the first font in `chain` that has the glyph. */
export function fontRuns(chain: ResolvedFont[], text: string): Run[] {
  const runs: Run[] = [];
  for (const ch of text) {
    const cp = ch.codePointAt(0)!;
    let font = chain.find((f) => f.covers(cp));
    let out = ch;
    if (!font) {
      // Nothing can show it: prefer a custom font (renders .notdef, text still extractable),
      // otherwise substitute "?" so the standard font does not throw.
      font = chain.find((f) => !f.standard);
      if (!font) {
        font = chain[0]!;
        out = "?";
      }
    }
    const last = runs[runs.length - 1];
    if (last && last.font === font) last.text += out;
    else runs.push({ font, text: out });
  }
  return runs;
}

const widthCache = new WeakMap<PDFFont, Map<string, number>>();

/** Width (points) of `text` at `size` in `chain`, cached per character (kerning ignored). */
export function textWidth(chain: ResolvedFont[], text: string, size: number): number {
  let w = 0;
  for (const run of fontRuns(chain, text)) {
    let cache = widthCache.get(run.font.pdf);
    if (!cache) {
      cache = new Map();
      widthCache.set(run.font.pdf, cache);
    }
    for (const ch of run.text) {
      let cw = cache.get(ch);
      if (cw === undefined) {
        try {
          cw = run.font.pdf.widthOfTextAtSize(ch, 1000) / 1000;
        } catch {
          cw = 0.5;
        }
        cache.set(ch, cw);
      }
      w += cw * size;
    }
  }
  return w;
}
