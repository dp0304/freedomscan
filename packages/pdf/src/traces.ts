/**
 * Signs that a PDF was changed after it was made (P 圖檢測). A PDF keeps more of its past than a
 * picture does:
 *
 *  - "covered": words under an opaque patch. The patch hides them, but they are still in the file.
 *  - "changed": many programs add their changes to the end of the file. The version before is then
 *    still in it, and the words of the two can be compared.
 *  - "mixed": one number whose digits come from two fonts, sizes or heights.
 *
 * The file also says which programs wrote it, and when. None of this proves anything bad: filled-in
 * forms, notes and signatures leave the same traces. And nothing found proves nothing: "print to
 * PDF" makes a new file without a past.
 */
import type { PDFDocumentProxy } from "pdfjs-dist";
import type { Bounds, TextLine } from "@freedomscan/ocr";
import { type Glyph, type PageContent, readContent } from "./convert/pdf/content.ts";
import { glyphLines, usefulGlyphs } from "./convert/pdf/lines.ts";
import { unitBox } from "./convert/pdf/matrix.ts";
import { loadPdfjs, openWithPdfjs } from "./pdfjs.ts";
import type { PdfBytes } from "./types.ts";
import { bytesToLatin1, indexOfBytes, latin1Bytes } from "./util/bytes.ts";

export interface PdfSign {
  kind: "covered" | "changed" | "mixed";
  /** 0-based. */
  page: number;
  /** Fractions of the page as it is displayed. */
  box: Bounds;
  /** The words that stood there, and those that stand there now. Empty: nothing. */
  before: string;
  after: string;
}

/** A page that is one picture: the check for pictures says more about it. */
export interface PdfScan {
  /** 0-based. */
  page: number;
  /** Where the picture lies: fractions of the page as it is displayed. */
  box: Bounds;
  /** Clockwise, from the picture as it is stored to the page as it is displayed. */
  turn: 0 | 90 | 180 | 270;
}

export interface PdfTraces {
  /** By page, from top to bottom. */
  signs: PdfSign[];
  scans: PdfScan[];
  /** A program that is made for changing files. Merging and compressing leave its name too. */
  editor?: string;
  /** ISO date and time without zone, as the file has them. */
  created?: string;
  modified?: string;
  /** How often something was added to the finished file. */
  additions: number;
  /** Pages before those additions, when their number changed. */
  pagesBefore?: number;
  /** Carries a digital signature. */
  signed: boolean;
}

export interface PdfTracesOptions {
  password?: string;
  signal?: AbortSignal;
  /** 0..1 */
  onProgress?: (done: number) => void;
  /** Called between pages. */
  checkpoint?: () => Promise<void>;
}

const DPI = 144;
const EDITORS =
  /photoshop|illustrator|indesign|coreldraw|gimp|inkscape|affinity|pixelmator|canva|figma|acrobat(?!.*(?:distiller|pdfmaker))|foxit|pdf-?xchange|nitro|pdfelement|wondershare|sejda|smallpdf|ilovepdf|pdfescape|pdf ?candy|soda ?pdf|pdf ?expert|master ?pdf|pdfill|pdfpen|xodo|pdf ?architect|pdf24|dochub|wps(?: |$)|libreoffice draw/i;

// ---------------------------------------------------------------------------------------------
// The file
// ---------------------------------------------------------------------------------------------

const END = latin1Bytes("%%EOF");

/** Where the versions before the last one end. */
function olderEnds(pdf: Uint8Array): number[] {
  const ends: number[] = [];
  for (let at = indexOfBytes(pdf, END); at >= 0; at = indexOfBytes(pdf, END, at + END.length)) ends.push(at + END.length);
  // Files made for the web have such a mark at the front, right after the first page.
  if (/\/Linearized\s/.test(bytesToLatin1(pdf, 0, Math.min(2048, pdf.length)))) ends.shift();
  ends.pop();
  return ends.filter((e, i) => (ends[i + 1] ?? pdf.length) - e > 60);
}

/** "D:20261223115800+08'00'" */
function dateOf(v: unknown): string | undefined {
  const m = typeof v === "string" ? /^(?:D:)?(\d{4})(\d\d)(\d\d)(\d\d)?(\d\d)?(\d\d)?/.exec(v) : null;
  return m && +m[2]! <= 12 && +m[3]! <= 31 ? `${m[1]}-${m[2]}-${m[3]}T${m[4] ?? "00"}:${m[5] ?? "00"}:${m[6] ?? "00"}` : undefined;
}

// ---------------------------------------------------------------------------------------------
// One page
// ---------------------------------------------------------------------------------------------

type Found = Omit<PdfSign, "page" | "box"> & { box: Bounds };

const middle = (g: Glyph): [number, number] => (g.font.vertical ? [g.x, g.y + 0.5 * g.size] : [g.x + (g.ux * g.advance) / 2 + g.uy * 0.35 * g.size, g.y + (g.uy * g.advance) / 2 - g.ux * 0.35 * g.size]);
const inside = ([x, y]: [number, number], b: Bounds): boolean => x > b[0] && x < b[2] && y > b[1] && y < b[3];
const wordsOf = (glyphs: readonly Glyph[]): string =>
  glyphLines(glyphs)
    .map((l) => l.text)
    .join(" ")
    .trim();
const bare = (s: string): string => s.replace(/\s+/g, "");
const boxOf = (glyphs: readonly Glyph[]): Bounds => {
  const b = glyphLines(glyphs).map((l) => l.bounds);
  return [Math.min(...b.map((x) => x[0])), Math.min(...b.map((x) => x[1])), Math.max(...b.map((x) => x[2])), Math.max(...b.map((x) => x[3]))];
};

const kindOf = (text: string): string => (/^[\p{N}.,]/u.test(text) ? "number" : /^\p{Script=Han}/u.test(text) ? "han" : /^\p{L}/u.test(text) ? "word" : "other");

/** Words that go on in full sight on the left were cut off by the next column, not covered on purpose. */
function isCutOff(first: Glyph, glyphs: readonly Glyph[], cover: { box: Bounds; z: number }): boolean {
  return glyphs.some((g) => {
    if (g.z > cover.z || g.space || g === first || g.ux < 0.9 || first.ux < 0.9 || Math.abs(g.y - first.y) > 0.1 * first.size) return false;
    const gap = first.x - (g.x + g.advance);
    return gap > -0.3 * first.size && gap < 0.18 * first.size && kindOf(g.text) === kindOf(first.text) && !inside(middle(g), cover.box);
  });
}

function covered(c: PageContent): Found[] {
  const sheet = c.width * c.height;
  const patches = c.fills.flatMap((f) => {
    const b = f.cover;
    if (!b) return [];
    const [w, h] = [b[2] - b[0], b[3] - b[1]];
    // A background behind everything hides nothing on purpose.
    return w > 4 && h > 4 && w * h < 0.45 * sheet ? [{ box: b, z: f.z }] : [];
  });
  if (patches.length === 0) return [];
  const seen = c.glyphs.filter((g) => !g.space && !g.hidden && g.size > 1);
  const top = new Map<Glyph, (typeof patches)[number]>();
  for (const g of seen) {
    const at = middle(g);
    // The last patch over it: words between two patches belong to that one.
    for (const p of patches) if (p.z > g.z && inside(at, p.box)) top.set(g, p);
  }
  const out: Found[] = [];
  for (const p of new Set(top.values())) {
    const under = seen.filter((g) => top.get(g) === p);
    const lines = new Map<string, Glyph[]>();
    for (const g of under) {
      const key = `${Math.round(g.uy)}:${Math.round(g.y / (0.5 * g.size))}`;
      lines.set(key, [...(lines.get(key) ?? []), g]);
    }
    const whole = [...lines.values()].filter((l) => !isCutOff(l.reduce((a, b) => (b.x < a.x ? b : a)), seen, p)).flat();
    if (whole.length === 0) continue;
    const over = seen.filter((g) => g.z > p.z && !top.has(g) && inside(middle(g), p.box));
    const [before, after] = [wordsOf(whole), wordsOf(over)];
    if (!/[\p{L}\p{N}]/u.test(before) || bare(before) === bare(after)) continue;
    out.push({ kind: "covered", box: boxOf([...whole, ...over]), before, after });
  }
  return out;
}

/** The family without weight, style and what foundries add: "Arial-BoldMT" and "ArialMT" are one. */
const familyOf = (name: string): string =>
  name
    .toLowerCase()
    .replace(/(?:[-_, ]*(?:regular|normal|roman|book|medium|demi|semi|extra|ultra|bold|black|heavy|light|thin|italic|oblique|slanted|psmt|ps|mt|w\d))+$/g, "")
    .replace(/[^a-z0-9\u3400-\u9fff]/g, "");

/** What people see: not what lies under anything, however large. */
const inSight = (c: PageContent): Glyph[] => usefulGlyphs(c.glyphs.filter((g) => !c.fills.some((f) => f.cover && f.z > g.z && inside(middle(g), f.cover))));

function mixed(glyphs: readonly Glyph[]): Found[] {
  const seen = glyphs.filter((g) => !g.space && !g.hidden && g.ux > 0.99);
  const byRow = new Map<number, Glyph[]>();
  for (const g of seen) {
    // Two rows a glyph could belong to: small steps of the baseline must not tear a number apart.
    const row = Math.round(g.y / 4);
    for (const r of [row, row + 1]) byRow.set(r, [...(byRow.get(r) ?? []), g]);
  }
  const out = new Map<string, Found>();
  for (const row of byRow.values()) {
    const sorted = row.sort((a, b) => a.x - b.x);
    let run: Glyph[] = [];
    const flush = () => {
      const digits = run.filter((g) => /^\d+$/.test(g.text));
      if (digits.length >= 3) {
        const size = Math.max(...digits.map((g) => g.size));
        const small = Math.min(...digits.map((g) => g.size));
        const fonts = new Set(digits.map((g) => familyOf(g.font.name)));
        const weights = new Set(digits.map((g) => g.font.bold || g.strong));
        const ys = digits.map((g) => g.y);
        const steps = Math.max(...ys) - Math.min(...ys);
        const colors = new Set(digits.map((g) => String((g.color ?? [0, 0, 0]).map((v) => Math.round(v / 40)))));
        // Raised cents and exponents are smaller on purpose.
        if (small > 0.8 * size && ((fonts.size > 1 && !fonts.has("")) || weights.size > 1 || small < 0.94 * size || steps > 0.06 * size || colors.size > 1)) {
          const text = run.map((g) => g.text).join("");
          out.set(`${Math.round(run[0]!.x)}:${text}`, { kind: "mixed", box: boxOf(run), before: "", after: text });
        }
      }
      run = [];
    };
    for (const g of sorted) {
      const last = run[run.length - 1];
      const gap = last ? g.x - (last.x + last.advance) : 0;
      if (last && (gap > 0.16 * g.size || gap < -0.4 * g.size || Math.abs(g.y - last.y) > 0.35 * g.size)) flush();
      if (/^[\d.,]+$/.test(g.text)) run.push(g);
      else flush();
    }
    flush();
  }
  return [...out.values()];
}

/** The picture that fills the page, when there is no other text on it than a hidden layer. */
function scanOf(c: PageContent, page: number): PdfScan | null {
  if (c.glyphs.some((g) => !g.hidden && !g.space)) return null;
  const area = (b: Bounds): number => (b[2] - b[0]) * (b[3] - b[1]);
  const p = c.pictures.reduce<PageContent["pictures"][number] | null>((a, b) => (a && area(a.box) >= area(b.box) ? a : b), null);
  if (!p || area(p.box) < 0.8 * c.width * c.height) return null;
  const [a, b, cx, d] = p.matrix;
  const flat = Math.abs(b) + Math.abs(cx) < 0.02 * (Math.abs(a) + Math.abs(d));
  const aside = Math.abs(a) + Math.abs(d) < 0.02 * (Math.abs(b) + Math.abs(cx));
  // The unit square stands upright, the page counts downwards; a mirrored picture is nobody's scan.
  const turn = flat && a > 0 && d < 0 ? 0 : flat && a < 0 && d > 0 ? 180 : aside && b > 0 && cx > 0 ? 90 : aside && b < 0 && cx < 0 ? 270 : null;
  const [x0, y0, x1, y1] = unitBox(p.matrix);
  return turn === null ? null : { page, box: [x0 / c.width, y0 / c.height, x1 / c.width, y1 / c.height], turn };
}

// ---------------------------------------------------------------------------------------------
// Two versions
// ---------------------------------------------------------------------------------------------

const inWord = (ch: string | undefined): boolean => ch !== undefined && /[\p{Script=Latin}\p{N}.,]/u.test(ch);

/** The words that differ within a line, not the whole line. */
function narrowed(was: TextLine, is: TextLine): Found {
  const [o, n] = [Array.from(was.text), Array.from(is.text)];
  const least = Math.min(o.length, n.length);
  let a = 0;
  while (a < least && o[a] === n[a]) a++;
  let b = 0;
  while (b < least - a && o[o.length - 1 - b] === n[n.length - 1 - b]) b++;
  while (a > 0 && inWord(n[a - 1]) && (inWord(n[a]) || inWord(o[a]))) a--;
  while (b > 0 && inWord(n[n.length - b]) && (inWord(n[n.length - b - 1]) || inWord(o[o.length - b - 1]))) b--;
  const before = o.slice(a, o.length - b).join("").trim();
  const after = n.slice(a, n.length - b).join("").trim();
  const line = after ? is : was;
  const [from, to] = after ? [a, n.length - b] : [a, o.length - b];
  const { bounds: r, spans } = line;
  if (line.vertical || spans.length < 2 * to || to <= from) return { kind: "changed", box: r, before, after };
  const w = r[2] - r[0];
  return { kind: "changed", box: [r[0] + spans[2 * from]! * w, r[1], r[0] + spans[2 * to - 1]! * w, r[3]], before, after };
}

const shared = (a0: number, a1: number, b0: number, b1: number): number => Math.min(a1, b1) - Math.max(a0, b0);

function differences(was: readonly TextLine[], is: readonly TextLine[]): Found[] {
  const old = new Set(was);
  const left: TextLine[] = [];
  const near = (a: Bounds, b: Bounds): boolean => a.every((v, i) => Math.abs(v - b[i]!) < 4);
  for (const l of is) {
    const same = [...old].find((o) => o.text === l.text && near(o.bounds, l.bounds));
    if (same) old.delete(same);
    else left.push(l);
  }
  // The same words at another place are no other words.
  const fresh = left.filter((l) => {
    const same = [...old].find((o) => bare(o.text) === bare(l.text));
    if (same) old.delete(same);
    return !same;
  });
  const out: Found[] = [];
  for (const l of fresh) {
    const place = [...old].find((o) => shared(o.bounds[1], o.bounds[3], l.bounds[1], l.bounds[3]) > 0.5 * Math.min(o.bounds[3] - o.bounds[1], l.bounds[3] - l.bounds[1]) && shared(o.bounds[0], o.bounds[2], l.bounds[0], l.bounds[2]) > 0);
    if (place) old.delete(place);
    out.push(place ? narrowed(place, l) : { kind: "changed", box: l.bounds, before: "", after: l.text });
  }
  for (const o of old) out.push({ kind: "changed", box: o.bounds, before: o.text, after: "" });
  return out.filter((d) => /[\p{L}\p{N}]/u.test(d.before + d.after));
}

// ---------------------------------------------------------------------------------------------
// All of it
// ---------------------------------------------------------------------------------------------

/** Signs per page that are worth telling; a page that was made anew has hundreds. */
const MOST = 40;

/** The first version in the file that can still be opened. */
async function firstVersion(pdf: Uint8Array, ends: readonly number[], password?: string): Promise<PDFDocumentProxy | null> {
  for (const end of ends) {
    try {
      const doc = await openWithPdfjs(pdf.subarray(0, end), { fontDetails: true, ...(password !== undefined ? { password } : {}) });
      if (doc.numPages > 0) return doc;
      await doc.loadingTask.destroy();
    } catch {
      // not a version of its own: the mark stood in an attachment, or the file is damaged
    }
  }
  return null;
}

export async function inspectPdf(pdf: PdfBytes, opts: PdfTracesOptions = {}): Promise<PdfTraces> {
  const pdfjs = await loadPdfjs();
  const secret = opts.password !== undefined ? { password: opts.password } : {};
  const ends = olderEnds(pdf);
  const signed = indexOfBytes(pdf, latin1Bytes("/ByteRange")) >= 0;
  const doc = await openWithPdfjs(pdf, { fontDetails: true, ...secret });
  const old = ends.length > 0 ? await firstVersion(pdf, ends, opts.password) : null;
  try {
    const signs: PdfSign[] = [];
    const scans: PdfScan[] = [];
    for (let i = 0; i < doc.numPages; i++) {
      if (opts.signal?.aborted) throw (opts.signal.reason as unknown) ?? new Error("Aborted");
      await opts.checkpoint?.();
      const page = await doc.getPage(i + 1);
      const c = await readContent(pdfjs, doc, page, DPI);
      const scan = scanOf(c, i);
      if (scan) scans.push(scan);
      const seen = inSight(c);
      const found = [...covered(c), ...mixed(seen)];
      const at = old && page.ref ? await old.getPageIndex(page.ref).catch(() => -1) : -1;
      if (old && at >= 0) {
        const before = await old.getPage(at + 1);
        const was = await readContent(pdfjs, old, before, DPI);
        before.cleanup();
        let is = glyphLines(seen);
        if (signed) {
          // What a signature writes on the page belongs to it.
          const v = page.getViewport({ scale: DPI / 72 });
          const own = ((await page.getAnnotations()) as { fieldType?: string; rect: number[] }[]).filter((a) => a.fieldType === "Sig").map((a) => {
            const [x0, y0] = v.convertToViewportPoint(a.rect[0]!, a.rect[1]!) as [number, number];
            const [x1, y1] = v.convertToViewportPoint(a.rect[2]!, a.rect[3]!) as [number, number];
            return [Math.min(x0, x1) - 2, Math.min(y0, y1) - 2, Math.max(x0, x1) + 2, Math.max(y0, y1) + 2] as Bounds;
          });
          is = is.filter((l) => !own.some((b) => inside([(l.bounds[0] + l.bounds[2]) / 2, (l.bounds[1] + l.bounds[3]) / 2], b)));
        }
        found.push(...differences(glyphLines(inSight(was)), is));
      }
      page.cleanup();
      const clip = (x: number) => Math.min(1, Math.max(0, x));
      signs.push(
        ...found
          .map(({ box: b, ...f }) => ({ ...f, page: i, box: [clip(b[0] / c.width), clip(b[1] / c.height), clip(b[2] / c.width), clip(b[3] / c.height)] as Bounds }))
          .sort((a, b) => a.box[1] - b.box[1] || a.box[0] - b.box[0])
          .slice(0, MOST),
      );
      opts.onProgress?.((i + 1) / doc.numPages);
    }
    const { info } = (await doc.getMetadata().catch(() => ({ info: {} }))) as { info: { Producer?: unknown; Creator?: unknown; CreationDate?: unknown; ModDate?: unknown } };
    const editor = [info.Producer, info.Creator].find((v): v is string => typeof v === "string" && EDITORS.test(v));
    const [created, modified] = [dateOf(info.CreationDate), dateOf(info.ModDate)];
    return {
      signs,
      scans,
      ...(editor ? { editor: editor.replace(/\s+/g, " ").trim().slice(0, 60) } : {}),
      ...(created ? { created } : {}),
      ...(modified ? { modified } : {}),
      additions: ends.length,
      ...(old && old.numPages !== doc.numPages ? { pagesBefore: old.numPages } : {}),
      signed,
    };
  } finally {
    await old?.loadingTask.destroy();
    await doc.loadingTask.destroy();
  }
}
