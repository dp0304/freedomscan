/**
 * The "glyphless" font of the invisible OCR text layer — the approach Tesseract and OCRmyPDF use:
 *
 *   Type0 /Identity-H  →  CIDFontType2 (DW 500, CIDToGIDMap: every CID → glyph 1)
 *                      →  tiny embedded TrueType whose glyph 1 is blank
 *   + /ToUnicode CMap  →  CID = UTF-16 code unit (identity), supplementary characters mapped via bfchar
 *
 * Text is drawn in render mode 3 (invisible) and scaled (Tz) to each word's box, so every viewer
 * can search, select and copy it — Chinese, Japanese and Korean included — without embedding a
 * real CJK font.
 */
import { PDFArray, PDFDict, PDFName, PDFString, type PDFContext, type PDFRef } from "@cantoo/pdf-lib";
import { identityToUnicodeCMap } from "./cmap.ts";
import { buildTrueType } from "./truetype.ts";
import { latin1Bytes } from "../util/bytes.ts";

export const GLYPHLESS_FONT_NAME = "GlyphLessFont";
/** Advance of every glyph, in 1/1000 em (DW). */
export const GLYPHLESS_ADVANCE = 0.5;

let cachedFontProgram: Uint8Array<ArrayBuffer> | null = null;

/** The embedded TrueType program: .notdef + one blank glyph, 1000 units/em. */
export function glyphlessFontProgram(): Uint8Array<ArrayBuffer> {
  cachedFontProgram ??= buildTrueType({
    familyName: GLYPHLESS_FONT_NAME,
    postScriptName: GLYPHLESS_FONT_NAME,
    unitsPerEm: 1000,
    ascender: 1000,
    // Must be negative: Apple CoreGraphics rejects fonts whose descent is 0 (no text at all in
    // Preview/Spotlight). Tesseract uses -1 for the same reason.
    descender: -1,
    fixedPitch: true,
    glyphs: [{ advance: 500 }, { advance: 500 }],
    cmap: new Map([[0x20, 1]]),
  });
  return cachedFontProgram;
}

let cachedCidToGid: Uint8Array<ArrayBuffer> | null = null;
function cidToGidMap(): Uint8Array<ArrayBuffer> {
  if (!cachedCidToGid) {
    cachedCidToGid = new Uint8Array(65536 * 2);
    for (let i = 1; i < cachedCidToGid.length; i += 2) cachedCidToGid[i] = 1;
  }
  return cachedCidToGid;
}

/**
 * Maps text to 2-byte CIDs. BMP characters map to themselves; supplementary characters (emoji,
 * CJK Extension B…) get CIDs from the otherwise unused surrogate block D800–DFFF.
 */
export class CidEncoder {
  private readonly supplementary = new Map<number, number>();
  private nextCid = 0xd800;

  encode(text: string): number[] {
    const out: number[] = [];
    for (const ch of text) {
      const cp = ch.codePointAt(0)!;
      if (cp <= 0xffff) {
        // Lone surrogates cannot be mapped meaningfully; use U+FFFD.
        out.push(cp >= 0xd800 && cp <= 0xdfff ? 0xfffd : cp);
        continue;
      }
      let cid = this.supplementary.get(cp);
      if (cid === undefined) {
        if (this.nextCid > 0xdfff) {
          out.push(0xfffd);
          continue;
        }
        cid = this.nextCid++;
        this.supplementary.set(cp, cid);
      }
      out.push(cid);
    }
    return out;
  }

  toUnicodeCMap(): string {
    const extra = new Map<number, string>();
    for (const [cp, cid] of this.supplementary) extra.set(cid, String.fromCodePoint(cp));
    return identityToUnicodeCMap(extra);
  }
}

/** Add the glyphless Type0 font to `context`; returns the font dictionary's reference. */
export function addGlyphlessFont(context: PDFContext, encoder: CidEncoder): PDFRef {
  const program = glyphlessFontProgram();
  const fontFile = context.flateStream(program, { Length1: program.length });
  const fontFileRef = context.register(fontFile);
  const cidMapRef = context.register(context.flateStream(cidToGidMap(), {}));
  const toUnicodeRef = context.register(context.flateStream(latin1Bytes(encoder.toUnicodeCMap()), {}));

  const descriptor = context.obj({
    Type: "FontDescriptor",
    FontName: GLYPHLESS_FONT_NAME,
    Flags: 5,
    FontBBox: [0, -1, 500, 1000],
    ItalicAngle: 0,
    Ascent: 1000,
    Descent: -1,
    CapHeight: 1000,
    StemV: 80,
  });
  descriptor.set(PDFName.of("FontFile2"), fontFileRef);
  const descriptorRef = context.register(descriptor);

  const cidSystemInfo = context.obj({ Ordering: PDFString.of("Identity"), Registry: PDFString.of("Adobe"), Supplement: 0 });
  const cidFont = context.obj({
    Type: "Font",
    Subtype: "CIDFontType2",
    BaseFont: GLYPHLESS_FONT_NAME,
    CIDSystemInfo: cidSystemInfo,
    DW: Math.round(GLYPHLESS_ADVANCE * 1000),
  });
  cidFont.set(PDFName.of("FontDescriptor"), descriptorRef);
  cidFont.set(PDFName.of("CIDToGIDMap"), cidMapRef);
  const cidFontRef = context.register(cidFont);

  const type0 = context.obj({ Type: "Font", Subtype: "Type0", BaseFont: GLYPHLESS_FONT_NAME, Encoding: "Identity-H" });
  type0.set(PDFName.of("DescendantFonts"), context.obj([cidFontRef]));
  type0.set(PDFName.of("ToUnicode"), toUnicodeRef);
  return context.register(type0);
}

/** True when `font` (a Type0 dict) is a glyphless text-layer font written by us or Tesseract/OCRmyPDF. */
export function isGlyphlessFont(font: PDFDict): boolean {
  const base = font.lookup(PDFName.of("BaseFont"));
  if (base instanceof PDFName && base.decodeText() === GLYPHLESS_FONT_NAME) return true;
  const descendants = font.lookup(PDFName.of("DescendantFonts"));
  if (descendants instanceof PDFArray) {
    const d = descendants.lookup(0);
    if (d instanceof PDFDict) {
      const b = d.lookup(PDFName.of("BaseFont"));
      if (b instanceof PDFName && b.decodeText() === GLYPHLESS_FONT_NAME) return true;
    }
  }
  return false;
}
