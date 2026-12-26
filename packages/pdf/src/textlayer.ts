/**
 * The invisible, searchable OCR text layer (§8.5 "every PDF has a searchable text layer", §8.9.2).
 *
 * Each page's words live in one Form XObject (resource name `FsTextLayer`, marked with a
 * `/PieceInfo /Freedomscan` dictionary) drawn after the page image. Per word:
 *
 *   /FsWord BMC  /FsG <size> Tf  <scale> Tz  1 0 0 1 x y Tm  <cids> Tj  [<0020> Tj]  EMC
 *
 * - font: the glyphless Type0 font (see font/glyphless.ts), render mode 3 (invisible)
 * - size = box height, horizontal scale so the word spans exactly its box
 * - a real space glyph separates words of space-using scripts; adjacent CJK words are joined
 *   without a gap so search across OCR word boundaries works in every viewer
 * - the marked-content wrapper keeps each OCR word a separate item for extractors (pdf.js)
 * - tall multi-character boxes are written top-to-bottom (vertical CJK)
 * - a line with Arabic in it is one item, written from left to right as it stands on the paper (`arabicLine`)
 */
import {
  PDFDict,
  PDFName,
  PDFRawStream,
  PDFRef,
  PDFStream,
  PDFString,
  decodePDFRawStream,
  type PDFContext,
  type PDFDocument,
  type PDFPage,
} from "@cantoo/pdf-lib";
import type { TextLayerWord } from "./types.ts";
import { CidEncoder, GLYPHLESS_ADVANCE, addGlyphlessFont } from "./font/glyphless.ts";
import { parseToUnicodeCMap } from "./font/cmap.ts";
import { parseContentStream, isName, isStringToken, type Operand } from "./content/tokenizer.ts";
import { latin1Bytes, bytesToLatin1 } from "./util/bytes.ts";
import { fmt, multiply, applyMatrix, IDENTITY, type Matrix } from "./util/num.ts";
import { codePointLength, isWhitespaceOnly, needsSpaceBetween, onPaper, runsLeftward, stripControlChars } from "./util/text.ts";
import type { Rect } from "./geometry.ts";

export const TEXT_LAYER_RESOURCE = "FsTextLayer";
const FONT_RESOURCE = "FsG";
const WORD_TAG = "FsWord";
const PIECE_KEY = "Freedomscan";

/** A word positioned in PDF user space (y up). */
export interface PlacedWord {
  text: string;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  /** Written top-to-bottom. */
  vertical?: boolean;
}

/** Map words normalized to `rect` (top-left origin) into user space. Drops empty words/boxes. */
export function placeWords(words: readonly TextLayerWord[], rect: Rect): PlacedWord[] {
  const out: PlacedWord[] = [];
  const w = rect.x1 - rect.x0;
  const h = rect.y1 - rect.y0;
  for (const word of words) {
    const text = stripControlChars(word.text ?? "").trim();
    if (!text || !Array.isArray(word.box) || word.box.length !== 4) continue;
    const [a, b, c, d] = word.box.map((v) => (Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : NaN)) as [number, number, number, number];
    if ([a, b, c, d].some(Number.isNaN)) continue;
    const nx0 = Math.min(a, c), nx1 = Math.max(a, c), ny0 = Math.min(b, d), ny1 = Math.max(b, d);
    if (nx1 - nx0 <= 0 || ny1 - ny0 <= 0) continue;
    const pw: PlacedWord = {
      text,
      x0: rect.x0 + nx0 * w,
      x1: rect.x0 + nx1 * w,
      y0: rect.y0 + (1 - ny1) * h,
      y1: rect.y0 + (1 - ny0) * h,
    };
    const bw = pw.x1 - pw.x0;
    const bh = pw.y1 - pw.y0;
    if (bh > bw * 1.5 && codePointLength(text) >= 2 && !runsLeftward(text)) pw.vertical = true;
    out.push(pw);
  }
  return out;
}

function hexCids(cids: number[]): string {
  let s = "<";
  for (const c of cids) s += c.toString(16).toUpperCase().padStart(4, "0");
  return s + ">";
}

function sameLine(a: PlacedWord, b: PlacedWord): boolean {
  if (a.vertical || b.vertical) return false;
  const overlap = Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0);
  const minH = Math.min(a.y1 - a.y0, b.y1 - b.y0);
  return overlap >= 0.5 * minH && b.x0 >= a.x0 - 0.25 * (a.y1 - a.y0);
}

/**
 * Words of one line that has Arabic in it, from left to right; null for any other line. In a PDF such a line stands as
 * it looks on the paper: viewers find out by themselves in which order it is read, but only when it is in one piece.
 */
function arabicLine(words: readonly PlacedWord[], from: number): PlacedWord[] | null {
  const line = [words[from]!];
  for (let i = from + 1; i < words.length; i++) {
    const [a, b] = [line[line.length - 1]!, words[i]!];
    const height = Math.min(a.y1 - a.y0, b.y1 - b.y0);
    if (a.vertical || b.vertical || Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0) < 0.5 * height) break;
    if (Math.max(a.x0, b.x0) - Math.min(a.x1, b.x1) > 4 * height && !line.some((w) => Math.max(w.x0, b.x0) - Math.min(w.x1, b.x1) <= 4 * height)) break;
    line.push(b);
  }
  return line.some((w) => runsLeftward(w.text)) ? line.sort((a, b) => a.x0 - b.x0) : null;
}

/**
 * Content stream (inside the text-layer form) for the given words. `toUser` maps the space the words
 * are placed in to user space, for pages that are shown turned or cropped (`PageFrame.displayToUser`).
 */
export function textLayerContent(words: readonly PlacedWord[], encoder: CidEncoder, toUser: Matrix = IDENTITY): string {
  const parts: string[] = ["BT", "3 Tr"];
  const at = (m: Matrix) => `${multiply(m, toUser).map((v) => fmt(v)).join(" ")} Tm`;
  let curSize = NaN;
  let curTz = NaN;
  const setSize = (size: number) => {
    const s = fmt(size, 2);
    if (Number(s) !== curSize) {
      parts.push(`/${FONT_RESOURCE} ${s} Tf`);
      curSize = Number(s);
    }
  };
  const setTz = (tz: number) => {
    const s = fmt(tz, 2);
    if (Number(s) !== curTz) {
      parts.push(`${s} Tz`);
      curTz = Number(s);
    }
  };

  for (let i = 0; i < words.length; i++) {
    const w = words[i]!;
    const line = arabicLine(words, i);
    if (line) {
      const y0 = Math.min(...line.map((l) => l.y0));
      const size = Math.max(0.01, Math.max(...line.map((l) => l.y1)) - y0);
      setSize(size);
      parts.push(`/${WORD_TAG} BMC`, at([1, 0, 0, 1, line[0]!.x0, y0]));
      let x = line[0]!.x0;
      line.forEach((l, k) => {
        // A word fills the room up to the blank in front of the next one, so that the line has no jumps.
        const next = line[k + 1];
        const blank = next ? Math.max(0.15 * size, next.x0 - Math.max(x, l.x1)) : 0;
        const end = next ? next.x0 - blank : l.x1;
        const cids = encoder.encode(onPaper(l.text));
        setTz((100 * Math.max(0.05 * size, end - x)) / (Math.max(1, cids.length) * GLYPHLESS_ADVANCE * size));
        parts.push(`${hexCids(cids)} Tj`);
        x += Math.max(0.05 * size, end - x);
        if (!next) return;
        setTz((100 * blank) / (GLYPHLESS_ADVANCE * size));
        parts.push("<0020> Tj");
        x += blank;
      });
      parts.push("EMC");
      i += line.length - 1;
      continue;
    }
    const cids = encoder.encode(w.text);
    if (cids.length === 0) continue;
    parts.push(`/${WORD_TAG} BMC`);
    if (w.vertical) {
      const size = Math.max(0.01, w.x1 - w.x0);
      setSize(size);
      setTz((100 * (w.y1 - w.y0)) / (cids.length * GLYPHLESS_ADVANCE * size));
      parts.push(at([0, -1, 1, 0, w.x0, w.y1]), `${hexCids(cids)} Tj`);
    } else {
      const size = Math.max(0.01, w.y1 - w.y0);
      const next = words[i + 1];
      const onLine = next !== undefined && sameLine(w, next);
      let target = w.x1 - w.x0;
      let space = false;
      if (onLine) {
        const gap = next.x0 - w.x1;
        if (!needsSpaceBetween(w.text, next.text)) {
          if (gap >= 0 && gap <= size) target = next.x0 - w.x0; // join adjacent CJK words seamlessly
        } else space = true;
      }
      setSize(size);
      setTz((100 * Math.max(0.01, target)) / (cids.length * GLYPHLESS_ADVANCE * size));
      parts.push(at([1, 0, 0, 1, w.x0, w.y0]), `${hexCids(cids)} Tj`);
      if (space && next) {
        const gap = Math.max(0.01, next.x0 - w.x1);
        setTz((100 * gap) / (GLYPHLESS_ADVANCE * size));
        parts.push("<0020> Tj");
      }
    }
    parts.push("EMC");
  }
  parts.push("ET");
  return parts.join("\n");
}

function pieceInfo(context: PDFContext): PDFDict {
  const now = PDFString.fromDate(new Date());
  const priv = context.obj({ Role: "TextLayer", Version: 1 });
  const data = context.obj({});
  data.set(PDFName.of("LastModified"), now);
  data.set(PDFName.of("Private"), priv);
  const info = context.obj({});
  info.set(PDFName.of(PIECE_KEY), data);
  return info;
}

/**
 * Create the text-layer Form XObject for `words` covering `bbox` (user space). The words are in user
 * space too unless `toUser` says otherwise. Returns undefined when there are no words.
 */
export function createTextLayerForm(
  doc: PDFDocument,
  words: readonly PlacedWord[],
  bbox: Rect,
  font: { ref: PDFRef; encoder: CidEncoder },
  toUser?: Matrix,
): PDFRef | undefined {
  if (words.length === 0) return undefined;
  const content = textLayerContent(words, font.encoder, toUser);
  const ctx = doc.context;
  const fonts = ctx.obj({});
  fonts.set(PDFName.of(FONT_RESOURCE), font.ref);
  const resources = ctx.obj({});
  resources.set(PDFName.of("Font"), fonts);
  const stream = ctx.flateStream(latin1Bytes(content), {
    Type: "XObject",
    Subtype: "Form",
    FormType: 1,
    BBox: [bbox.x0, bbox.y0, bbox.x1, bbox.y1],
  });
  stream.dict.set(PDFName.of("Resources"), resources);
  stream.dict.set(PDFName.of("PieceInfo"), pieceInfo(ctx));
  stream.dict.set(PDFName.of("LastModified"), PDFString.fromDate(new Date()));
  return ctx.register(stream);
}

/**
 * Builds text layers for many pages sharing one glyphless font. The font (with its ToUnicode
 * CMap) must be finalized after all words are encoded, so pages are collected first.
 */
export class TextLayerWriter {
  private readonly encoder = new CidEncoder();
  private readonly fontRef: PDFRef;
  private readonly doc: PDFDocument;
  private used = false;

  constructor(doc: PDFDocument) {
    this.doc = doc;
    // Reserve the font object now; its content is assigned in finish().
    this.fontRef = doc.context.nextRef();
  }

  /** `words` as a form to be drawn somewhere else than on top of a page. Undefined without words. */
  form(words: readonly PlacedWord[], bbox: Rect, toUser?: Matrix): PDFRef | undefined {
    const formRef = createTextLayerForm(this.doc, words, bbox, { ref: this.fontRef, encoder: this.encoder }, toUser);
    if (formRef) this.used = true;
    return formRef;
  }

  /** Add `words` (user space, or see `toUser`) to `page` as a text-layer form drawn after existing content. */
  addToPage(page: PDFPage, words: readonly PlacedWord[], bbox: Rect, toUser?: Matrix): boolean {
    const formRef = this.form(words, bbox, toUser);
    if (formRef) attachForm(this.doc, page, formRef);
    return formRef !== undefined;
  }

  /** Point an existing text-layer form object at a new word list (empty list → empty form). */
  replaceForm(formRef: PDFRef, words: readonly PlacedWord[], bbox: Rect): void {
    const ctx = this.doc.context;
    const newRef = createTextLayerForm(this.doc, words, bbox, { ref: this.fontRef, encoder: this.encoder });
    if (newRef) {
      ctx.assign(formRef, ctx.lookup(newRef)!);
      ctx.delete(newRef);
      this.used = true;
    } else {
      ctx.assign(formRef, ctx.flateStream(new Uint8Array(0), { Type: "XObject", Subtype: "Form", FormType: 1, BBox: [bbox.x0, bbox.y0, bbox.x1, bbox.y1] }));
    }
  }

  /** Writes the shared font object (call once, after all pages). */
  finish(): void {
    if (!this.used) return;
    const ctx = this.doc.context;
    const tmpRef = addGlyphlessFont(ctx, this.encoder);
    const font = ctx.lookup(tmpRef);
    if (font) {
      ctx.assign(this.fontRef, font);
      ctx.delete(tmpRef);
    }
  }
}

/** Register `formRef` under a fresh `FsTextLayer…` key and draw it at the end of the page. */
export function attachForm(doc: PDFDocument, page: PDFPage, formRef: PDFRef): string {
  const ctx = doc.context;
  page.node.normalize();
  const resources = page.node.Resources()!;
  let xobjects = resources.lookup(PDFName.of("XObject"));
  if (!(xobjects instanceof PDFDict)) {
    xobjects = ctx.obj({});
    resources.set(PDFName.of("XObject"), xobjects);
  }
  const xo = xobjects as PDFDict;
  let key = TEXT_LAYER_RESOURCE;
  for (let n = 2; xo.has(PDFName.of(key)); n++) key = `${TEXT_LAYER_RESOURCE}${n}`;
  xo.set(PDFName.of(key), formRef);
  const content = ctx.flateStream(latin1Bytes(`q\n/${key} Do\nQ\n`), {});
  page.node.addContentStream(ctx.register(content));
  return key;
}

/** True when a form XObject is one of our text layers. */
export function isTextLayerForm(stream: PDFStream): boolean {
  const piece = stream.dict.lookup(PDFName.of("PieceInfo"));
  if (!(piece instanceof PDFDict)) return false;
  const data = piece.lookup(PDFName.of(PIECE_KEY));
  if (!(data instanceof PDFDict)) return false;
  const priv = data.lookup(PDFName.of("Private"));
  if (!(priv instanceof PDFDict)) return false;
  const role = priv.lookup(PDFName.of("Role"));
  return role instanceof PDFName && role.decodeText() === "TextLayer";
}

export function decodeStream(stream: PDFStream): Uint8Array {
  if (stream instanceof PDFRawStream) return decodePDFRawStream(stream).decode();
  return stream.getContents();
}

function fontDecoder(fontDict: PDFDict | undefined): (code: number) => string | undefined {
  if (!fontDict) return (c) => String.fromCharCode(c);
  const tu = fontDict.lookup(PDFName.of("ToUnicode"));
  if (tu instanceof PDFStream) {
    try {
      const map = parseToUnicodeCMap(bytesToLatin1(decodeStream(tu)));
      return (c) => map(c);
    } catch {
      /* fall through to identity */
    }
  }
  return (c) => String.fromCharCode(c);
}

const num = (o: Operand | undefined, d = 0): number => (typeof o === "number" ? o : d);

/**
 * Read the words of a text-layer form back (user space, after `ctm`). Only understands what
 * `textLayerContent` writes (plus harmless variations); returns null if the content is foreign.
 */
export function readTextLayerWords(stream: PDFStream, ctm: Matrix = IDENTITY): PlacedWord[] | null {
  let ops;
  try {
    ops = parseContentStream(decodeStream(stream));
  } catch {
    return null;
  }
  const resources = stream.dict.lookup(PDFName.of("Resources"));
  const fonts = resources instanceof PDFDict ? resources.lookup(PDFName.of("Font")) : undefined;
  const decoders = new Map<string, (c: number) => string | undefined>();
  let decode: (c: number) => string | undefined = (c) => String.fromCharCode(c);
  let size = 0;
  let tz = 1;
  let tm: Matrix = IDENTITY;
  const words: PlacedWord[] = [];

  for (const { op, args } of ops) {
    switch (op) {
      case "Tf": {
        const name = isName(args[0]) ? args[0].name : "";
        size = num(args[1]);
        let d = decoders.get(name);
        if (!d) {
          const f = fonts instanceof PDFDict ? fonts.lookup(PDFName.of(name)) : undefined;
          d = fontDecoder(f instanceof PDFDict ? f : undefined);
          decoders.set(name, d);
        }
        decode = d;
        break;
      }
      case "Tz":
        tz = num(args[0], 100) / 100;
        break;
      case "Tm":
        tm = args.slice(0, 6).map((a) => num(a)) as Matrix;
        break;
      case "Td":
        tm = [tm[0], tm[1], tm[2], tm[3], tm[4] + num(args[0]) * tm[0] + num(args[1]) * tm[2], tm[5] + num(args[0]) * tm[1] + num(args[1]) * tm[3]];
        break;
      case "Tj": {
        const s = args[0];
        if (!isStringToken(s)) break;
        const b = s.bytes;
        let text = "";
        let n = 0;
        for (let i = 0; i + 1 < b.length; i += 2) {
          text += decode((b[i]! << 8) | b[i + 1]!) ?? "";
          n++;
        }
        const advance = n * GLYPHLESS_ADVANCE * size * tz;
        // advance the text matrix like a viewer would
        const full = multiply(tm, ctm);
        tm = [tm[0], tm[1], tm[2], tm[3], tm[4] + advance * tm[0], tm[5] + advance * tm[1]];
        if (isWhitespaceOnly(text)) break;
        const corners = [
          applyMatrix(full, 0, 0),
          applyMatrix(full, advance, 0),
          applyMatrix(full, 0, size),
          applyMatrix(full, advance, size),
        ];
        const xs = corners.map((c) => c[0]);
        const ys = corners.map((c) => c[1]);
        const vertical = Math.abs(full[1]) > Math.abs(full[0]);
        words.push({ text: onPaper(text.trim()), x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys), ...(vertical ? { vertical } : {}) });
        break;
      }
      case "TJ":
      case "'":
      case '"':
        return null; // not written by us
      default:
        break;
    }
  }
  return words;
}

/** Find text-layer forms referenced from the page's own resources (not nested). */
export function findTextLayerForms(page: PDFPage): { key: string; ref: PDFRef | undefined; stream: PDFStream }[] {
  const resources = page.node.Resources();
  if (!resources) return [];
  const xo = resources.lookup(PDFName.of("XObject"));
  if (!(xo instanceof PDFDict)) return [];
  const out: { key: string; ref: PDFRef | undefined; stream: PDFStream }[] = [];
  for (const [k, v] of xo.entries()) {
    const stream = xo.lookup(k);
    if (stream instanceof PDFStream && isTextLayerForm(stream)) {
      out.push({ key: k.decodeText(), ref: v instanceof PDFRef ? v : undefined, stream });
    }
  }
  return out;
}
