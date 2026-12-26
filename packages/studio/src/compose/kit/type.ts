/**
 * Type for designed pages, on top of `paint/text.ts` (measuring at a reference size, kinsoku,
 * Han/Latin spacing, vertical text):
 *
 *  - display faces that layers don't have (Didone, script, rounded, condensed figures);
 *  - line breaks a designer would make: at phrases and punctuation, lines of similar length,
 *    never a single character left over;
 *  - text that is set smaller until it fits its box;
 *  - tight boxes: `h` runs from the top of the first letter box to the bottom of the last one, so
 *    distances between texts are what you ask for.
 */
import { detectLang, drawText, fontStack, layoutText, REF, splitClusters, type TextLang, type TextLayout, type TextLine, type TextRun } from "../../paint/text.ts";
import type { FontKey } from "../../types.ts";
import type { Ctx, Lang } from "../types.ts";

// ---------------------------------------------------------------------------------------------
// Faces
// ---------------------------------------------------------------------------------------------

/** `sans`, `serif`, `kai`, `hand`, `mono` are the layer fonts; the others are for display. */
export type Face = FontKey | "display" | "book" | "script" | "round" | "geo" | "din" | "dinCondensed";

/** Named families for Apple and Windows first; Android knows only its generic ones (Noto Serif, Dancing Script, Roboto Condensed). */
const LATIN: Record<Exclude<Face, FontKey>, string> = {
  display: `Didot, "Bodoni 72", "Playfair Display", "Bodoni MT", "Noto Serif Display", "Noto Serif", Georgia, serif`,
  book: `"Iowan Old Style", "Palatino Linotype", Palatino, "Book Antiqua", "Noto Serif", Georgia, serif`,
  script: `"Snell Roundhand", "Dancing Script", "Segoe Script", "Lucida Handwriting", "Brush Script MT", cursive`,
  round: `"Arial Rounded MT Bold", "SF Pro Rounded", Nunito, "Varela Round", "Segoe UI", Roboto, sans-serif`,
  geo: `"Avenir Next", Futura, "Century Gothic", Montserrat, "Segoe UI", Roboto, sans-serif`,
  din: `"DIN Alternate", Bahnschrift, "Roboto Condensed", "sans-serif-condensed", "Arial Narrow", sans-serif`,
  dinCondensed: `"DIN Condensed", "Bahnschrift Condensed", Bahnschrift, "Roboto Condensed", "sans-serif-condensed", "Avenir Next Condensed", "Arial Narrow", sans-serif`,
};

const HAN: Record<Exclude<Face, FontKey>, FontKey> = { display: "serif", book: "serif", script: "kai", round: "sans", geo: "sans", din: "sans", dinCondensed: "sans" };
const ROUND_HAN: Record<"zh-Hant" | "zh-Hans", string> = { "zh-Hant": `"Yuanti TC", "Hiragino Maru Gothic ProN", `, "zh-Hans": `"Yuanti SC", "Hiragino Maru Gothic ProN", ` };

const isLayerFont = (f: Face): f is FontKey => !(f in LATIN);

export const textLang = (lang: Lang): TextLang => (lang === "zh-Hans" ? "zh-Hans" : "zh-Hant");

function families(face: Exclude<Face, FontKey>, lang: TextLang): { latin: string; han: string } {
  const han = fontStack(HAN[face], "han", lang);
  return { latin: `${LATIN[face]}, ${han}`, han: face === "round" && lang !== "ja" && lang !== "ko" ? ROUND_HAN[lang] + han : han };
}

// ---------------------------------------------------------------------------------------------
// Measuring (display faces only; the layer fonts are measured by `paint/text.ts`)
// ---------------------------------------------------------------------------------------------

/** Advance and ink box at `REF` px, relative to the origin on the baseline (y down). */
interface Ink {
  width: number;
  left: number;
  right: number;
  top: number;
  bottom: number;
}
type Measurer = (text: string, font: string) => Ink;

/** Node has no fonts: good enough to test layouts. */
const roughMeasurer: Measurer = (text) => {
  let w = 0;
  for (const ch of text) w += HAN_RE.test(ch) ? REF : ch === " " ? REF * 0.28 : REF * 0.55;
  return { width: w, left: 0, right: w, top: -0.75 * REF, bottom: 0.1 * REF };
};

let measurer: Measurer | null = null;
function canvasMeasurer(): Measurer {
  if (typeof OffscreenCanvas === "undefined") return roughMeasurer;
  const g = new OffscreenCanvas(1, 1).getContext("2d") as (OffscreenCanvasRenderingContext2D & { textRendering?: string }) | null;
  if (!g) return roughMeasurer;
  if ("textRendering" in g) g.textRendering = "geometricPrecision";
  let current = "";
  return (text, font) => {
    if (font !== current) g.font = current = font;
    const m = g.measureText(text);
    return { width: m.width, left: -m.actualBoundingBoxLeft, right: m.actualBoundingBoxRight, top: -m.actualBoundingBoxAscent, bottom: m.actualBoundingBoxDescent };
  };
}
const widths = new Map<string, number>();
function widthOf(text: string, font: string): number {
  const key = `${font}\n${text}`;
  let w = widths.get(key);
  if (w === undefined) {
    if (widths.size > 8000) widths.clear();
    w = (measurer ??= canvasMeasurer())(text, font).width;
    widths.set(key, w);
  }
  return w;
}

/** Advance of a string at `REF` px in a font from `fontFor`. */
export const advance = (text: string, font: string): number => widthOf(text, font);

/** CSS font at `REF` px. `context` is the text around it: Japanese and Korean are recognised by it. */
export function fontFor(style: Pick<TypeSpec, "face" | "weight" | "italic" | "lang">, han: boolean, context = ""): string {
  const lang = detectLang(context, textLang(style.lang));
  const stack = isLayerFont(style.face) ? fontStack(style.face, han ? "han" : "latin", lang) : families(style.face, lang)[han ? "han" : "latin"];
  return `${style.italic ? "italic " : ""}${style.weight ?? 400} ${REF}px ${stack}`;
}

/** Ink box of a short string, in em of `size` 1: for optical centring of single letters and digits. */
export function inkOf(text: string, spec: Pick<TypeSpec, "face" | "weight" | "italic" | "lang">): { left: number; right: number; top: number; bottom: number; width: number } {
  const lang = textLang(spec.lang);
  const han = /[\u2e80-\u9fff\uf900-\ufaff]/.test(text);
  const stack = isLayerFont(spec.face) ? fontStack(spec.face, han ? "han" : "latin", lang) : families(spec.face, lang)[han ? "han" : "latin"];
  const m = (measurer ??= canvasMeasurer())(text, `${spec.italic ? "italic " : ""}${spec.weight ?? 400} ${REF}px ${stack}`);
  return { left: m.left / REF, right: m.right / REF, top: m.top / REF, bottom: m.bottom / REF, width: m.width / REF };
}

// ---------------------------------------------------------------------------------------------
// Specification
// ---------------------------------------------------------------------------------------------

export interface TypeSpec {
  face: Face;
  size: number;
  weight?: number;
  italic?: boolean;
  lang: Lang;
  /** Extra space between characters, em. */
  tracking?: number;
  /** Multiple of `size`, default 1.5. */
  lineHeight?: number;
  align?: "left" | "center" | "right" | "justify";
  /** Columns from right to left. */
  vertical?: boolean;
  /** Longest line (column height when vertical). */
  maxWidth?: number;
  maxLines?: number;
  /** `phrase` (default): even lines broken at phrases; `fill`: as much as fits on every line (running text). */
  breaks?: "phrase" | "fill";
}

export interface TypeBlock {
  layout: TextLayout;
  size: number;
  /** The longest line; columns when vertical. */
  w: number;
  h: number;
  lines: number;
  /** Text was cut with "…". */
  cut: boolean;
  /** Loose space of the layout before the first letter box. */
  trim: number;
  align: "left" | "center" | "right" | "justify";
}

const HAN_RE = /[\u2e80-\u2fdf\u3005-\u3007\u3041-\u30ff\u3400-\u9fff\uf900-\ufaff]|[\ud840-\ud87f]/;
export const hasHan = (text: string): boolean => HAN_RE.test(text);
const CLOSING = "，。、；：！？…—」』）》〉】〕”’・·,.;:!?)]}%％～";
const OPENING = "「『（《〈【〔“‘([{";
const STOP_END = /[，。、；：]$/;

export function type(text: string, spec: TypeSpec): TypeBlock {
  const clean = tidy(text);
  const broken = spec.maxWidth !== undefined && spec.breaks !== "fill" ? phraseBreaks(clean, spec) : clean;
  const layout = lay(broken, spec);
  const lh = layout.lineHeight;
  const trim = (lh - spec.size) / 2;
  const across = lh * layout.lines.length - (lh - spec.size);
  const align = spec.align ?? "left";
  // Simplified fonts put 「，」 and 「。」 in the lower left of their square: a centred line that ends in one looks pushed to the left.
  if (align === "center" && spec.lang === "zh-Hans" && !spec.vertical) for (const l of layout.lines) if (STOP_END.test(l.runs[l.runs.length - 1]?.text ?? "")) shift(l, spec.size * 0.22);
  return {
    layout,
    size: spec.size,
    w: spec.vertical ? across : layout.natural,
    h: spec.vertical ? layout.natural : across,
    lines: layout.lines.length,
    cut: layout.cut,
    trim,
    align,
  };
}

function shift(line: TextLine, dx: number): void {
  line.x += dx;
  for (const r of line.runs) r.x += dx;
}

/** Users paste all kinds of things: no tabs, no trailing spaces, at most one empty line. */
const tidy = (s: string): string => s.replace(/\r\n?/g, "\n").replace(/\t/g, "  ").replace(/[ \u3000]+$/gm, "").replace(/^\n+|\n+$/g, "").replace(/\n{3,}/g, "\n\n");

function lay(text: string, spec: TypeSpec): TextLayout {
  const lineHeight = spec.lineHeight ?? 1.5;
  if (!isLayerFont(spec.face)) return layoutFace(text, spec, lineHeight);
  return layoutText(text, {
    font: spec.face,
    size: spec.size,
    weight: (spec.weight ?? 400) as 400,
    lineHeight,
    lang: detectLang(text, textLang(spec.lang)),
    align: spec.align ?? "left",
    ...(spec.italic ? { italic: true } : {}),
    ...(spec.tracking ? { letterSpacing: spec.tracking } : {}),
    ...(spec.vertical ? { vertical: true } : {}),
    ...(spec.maxWidth !== undefined ? { maxWidth: spec.maxWidth } : {}),
    ...(spec.maxLines ? { maxLines: spec.maxLines } : {}),
  });
}

export interface FitSpec extends TypeSpec {
  maxWidth: number;
  maxHeight?: number;
  /** Smallest size tried, default 55 % of `size`. Then the text is cut. */
  min?: number;
}

const WORD = /[^\s\-\u2010-\u2015/\u2e80-\uffef]{3,}/g;
/** Widest word outside Chinese, in em. */
function widestWord(text: string, spec: TypeSpec): number {
  const words = text.match(WORD);
  if (!words) return 0;
  const font = fontFor(spec, false, text);
  return words.reduce((w, word) => Math.max(w, advance(word, font) / REF + (spec.tracking ?? 0) * (word.length - 1)), 0);
}

/** The largest setting that fits: tries the wanted size, then smaller ones; below `min` the text is cut with "…". */
export function typeFit(text: string, spec: FitSpec): TypeBlock {
  const min = spec.min ?? spec.size * 0.55;
  const room = spec.maxHeight ?? Infinity;
  let size = spec.size;
  // Smaller type comes before a broken word. A word too long even for that (an address) breaks at full size.
  const whole = spec.vertical ? Infinity : (spec.maxWidth * 0.995) / Math.max(1e-6, widestWord(text, spec));
  if (whole < size && whole >= min) size = whole;
  for (;;) {
    const lines = linesIn(room, size, spec.lineHeight ?? 1.5);
    const limit = Math.min(spec.maxLines ?? Infinity, lines);
    const now: TypeSpec = { ...spec, size, ...(limit < Infinity ? { maxLines: Math.max(1, limit) } : {}) };
    let b = type(text, now);
    // Phrases take more lines than filled ones: whole text in uneven lines is better than cut text.
    if (b.cut && spec.breaks !== "fill" && limit > 1) b = type(text, { ...now, breaks: "fill" });
    const along = spec.vertical ? b.h : b.w;
    if ((!b.cut && along <= spec.maxWidth + size * 0.3) || size <= min) return b;
    size = Math.max(min, size * 0.94);
  }
}
const linesIn = (room: number, size: number, lh: number): number => (room === Infinity ? Infinity : Math.floor((room - size) / (size * lh) + 1 + 1e-6));

// ---------------------------------------------------------------------------------------------
// Drawing
// ---------------------------------------------------------------------------------------------

/** A colour, or a gradient made for the block (`w`, `h` in the units of the returned gradient). */
export type Fill = string | ((ctx: Ctx, w: number, h: number) => CanvasGradient);

export interface PutOptions {
  /** What `x` means; default: the block's own alignment. */
  anchor?: "left" | "center" | "right";
  outline?: { color: string; width: number };
}

/** Draw with the block's top at `y` and its left edge, middle or right edge at `x`. Returns the bottom. */
/** 「（C1）」 at a right edge: the empty half of the closing mark stands outside. */
function hangs(b: TypeBlock): number {
  const runs = b.layout.lines[0]?.runs;
  return !b.layout.vertical && b.lines === 1 && /[」』）》〉】〕]$/.test(runs?.[runs.length - 1]?.text ?? "") ? b.size * 0.42 : 0;
}

export function put(ctx: Ctx, b: TypeBlock, x: number, y: number, fill: Fill, o: PutOptions = {}): number {
  const anchor = o.anchor ?? (b.align === "center" ? "center" : b.align === "right" ? "right" : "left");
  const left = anchor === "center" ? x - b.w / 2 : anchor === "right" ? x - b.w + hangs(b) : x;
  const l = b.layout;
  // The layout may be wider than its longest line (`maxWidth`): find where the lines really are.
  const slack = l.vertical ? 0 : b.align === "center" ? (l.width - b.w) / 2 : b.align === "right" ? l.width - b.w : 0;
  const lead = l.vertical && b.align === "center" ? (l.height - b.h) / 2 : 0;
  const k = l.size / REF;
  const color = typeof fill === "string" ? fill : (fill(ctx, b.w / k, b.h / k) as unknown as string);
  const ox = l.vertical ? left - b.trim : left - slack;
  const oy = l.vertical ? y - lead : y - b.trim;
  drawText(ctx, l, ox, oy, { color, ...(o.outline ? { outline: o.outline } : {}) });
  return y + b.h;
}

// ---------------------------------------------------------------------------------------------
// Line breaks
// ---------------------------------------------------------------------------------------------

let words: { segment(s: string): Iterable<{ segment: string }> } | null | undefined;
function wordsOf(text: string): string[] {
  if (words === undefined) {
    const I = Intl as unknown as { Segmenter?: new (l: string, o: object) => { segment(s: string): Iterable<{ segment: string }> } };
    words = I.Segmenter ? new I.Segmenter("zh", { granularity: "word" }) : null;
  }
  return words ? Array.from(words.segment(text), (s) => s.segment) : splitClusters(text);
}

interface Piece {
  s: string;
  /** Cost of ending a line after this piece. */
  cost: number;
}

/** Cut a paragraph where a line may end, with how bad that would look. */
function pieces(text: string, longest: (s: string) => boolean): Piece[] {
  const out: Piece[] = [];
  const add = (s: string, cost: number) => {
    if (!s) return;
    const last = out[out.length - 1];
    // Closing marks stay with what is before them, opening marks with what follows.
    if (last && (CLOSING.includes(s[0] as string) || OPENING.includes(last.s[last.s.length - 1] as string))) {
      last.s += s;
      last.cost = cost;
    } else out.push({ s, cost });
  };
  // Phrases end at punctuation or a space.
  const phrases = text.match(hasHan(text) ? /[^，。、；：！？!?;\s]*[，。、；：！？!?;…—」』）》”]*\s*/g : /\S+\s*/g) ?? [text];
  for (const p of phrases) {
    if (!p) continue;
    const comma = /[、]\s*$/.test(p);
    const end = /[，。；：！？!?;…」』）》”]\s*$/.test(p) || (!hasHan(p) && /[,.:]["’”)]?\s*$/.test(p)) ? 0 : comma ? 0.12 : /\s$/.test(p) ? (hasHan(p) ? 0.05 : 0.2) : 0.3;
    if (hasHan(p) && longest(p.trimEnd())) {
      const w = wordsOf(p);
      w.forEach((s, i) => add(s, i === w.length - 1 ? end : 0.3));
    } else add(p, end);
  }
  return out;
}

/** Put "\n" where a careful typesetter would break, given the longest line allowed. */
export function phraseBreaks(text: string, spec: TypeSpec): string {
  const max = spec.maxWidth as number;
  const { maxWidth: _w, maxLines: _l, ...free } = spec;
  const cache = new Map<string, number>();
  const width = (s: string): number => {
    let v = cache.get(s);
    if (v === undefined) cache.set(s, (v = lay(s, { ...free, align: "left" }).natural));
    return v;
  };
  return text
    .split("\n")
    .map((par) => {
      if (!par || width(par) <= max) return par;
      const list = pieces(par, (s) => width(s) > max * 0.96);
      // Very long texts are running text: filling the lines is right there, and quicker.
      if (list.length > 70) return par;
      return balance(list, max, width);
    })
    .join("\n");
}

function balance(list: Piece[], max: number, width: (s: string) => number): string {
  const n = list.length;
  const line = (i: number, j: number): string => list.slice(i, j).map((p) => p.s).join("").trimEnd();
  const w: number[][] = Array.from({ length: n }, () => []);
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j <= n; j++) {
      const v = width(line(i, j));
      (w[i] as number[])[j] = v;
      if (v > max && j > i + 1) break;
    }
  }
  const total = width(line(0, n));
  // Fewest lines possible, by filling.
  let fewest = 0;
  for (let i = 0; i < n; ) {
    let j = i + 1;
    while (j < n && ((w[i] as number[])[j + 1] ?? Infinity) <= max) j++;
    i = j;
    fewest++;
  }
  let best: { cost: number; cuts: number[] } | null = null;
  for (let lines = fewest; lines <= Math.min(n, fewest + 2); lines++) {
    const mean = total / lines;
    // Two lines are read as two phrases; in more of them an even edge matters more.
    const sense = lines === 2 ? 1.6 : 1;
    // cost[k][j]: best way to put the first j pieces on k lines.
    const cost: number[][] = Array.from({ length: lines + 1 }, () => new Array<number>(n + 1).fill(Infinity));
    const from: number[][] = Array.from({ length: lines + 1 }, () => new Array<number>(n + 1).fill(-1));
    (cost[0] as number[])[0] = 0;
    for (let k = 1; k <= lines; k++) {
      for (let i = 0; i < n; i++) {
        const base = (cost[k - 1] as number[])[i] as number;
        if (base === Infinity) continue;
        for (let j = i + 1; j <= n; j++) {
          const v = (w[i] as number[])[j];
          if (v === undefined || (v > max && j > i + 1)) break;
          const off = (v - mean) / mean;
          const c = base + off * off + (j < n ? (list[j - 1] as Piece).cost * sense : 0) + (v < max * 0.22 ? 0.4 : 0);
          if (c < ((cost[k] as number[])[j] as number)) {
            (cost[k] as number[])[j] = c;
            (from[k] as number[])[j] = i;
          }
        }
      }
    }
    const c = (cost[lines] as number[])[n] as number;
    if (c === Infinity) continue;
    const score = c / lines + (lines - fewest) * 0.09;
    if (!best || score < best.cost) {
      const cuts: number[] = [];
      for (let k = lines, j = n; k > 0; k--) {
        cuts.unshift(j);
        j = (from[k] as number[])[j] as number;
      }
      best = { cost: score, cuts };
    }
  }
  if (!best) return list.map((p) => p.s).join("");
  let i = 0;
  return best.cuts
    .map((j) => {
      const s = line(i, j);
      i = j;
      return s;
    })
    .join("\n");
}

// ---------------------------------------------------------------------------------------------
// Layout of display faces
// ---------------------------------------------------------------------------------------------

interface Token {
  /** Characters with their font and advance (tracking not included). */
  glyphs: { s: string; font: string; w: number; han: boolean }[];
  space: boolean;
}

/** Simple horizontal or vertical setting of titles and Latin texts in a face `paint` doesn't have. */
function layoutFace(text: string, spec: TypeSpec, lineHeight: number): TextLayout {
  const lang = detectLang(text, textLang(spec.lang));
  const f = families(spec.face as Exclude<Face, FontKey>, lang);
  const head = `${spec.italic ? "italic " : ""}${spec.weight ?? 400} ${REF}px `;
  const latin = head + f.latin;
  const han = head + f.han;
  const track = (spec.tracking ?? 0) * REF;
  const k = spec.size / REF;
  const max = spec.maxWidth === undefined ? Infinity : spec.maxWidth / k;

  const lines: Token[][] = [];
  for (const par of text.split("\n")) lines.push(...fillFace(tokens(par, latin, han), max, track, spec.vertical === true));

  let cut = false;
  if (spec.maxLines && lines.length > spec.maxLines) {
    cut = true;
    lines.length = spec.maxLines;
    const last = lines[lines.length - 1] as Token[];
    const dots: Token = { glyphs: [{ s: "…", font: latin, w: widthOf("…", latin), han: false }], space: false };
    while (last.length > 0 && lengthOf([...last, dots], track, spec.vertical === true) > max) {
      const t = last[last.length - 1] as Token;
      if (t.glyphs.length > 1) t.glyphs.pop();
      else last.pop();
    }
    while (last.length > 0 && (last[last.length - 1] as Token).space) last.pop();
    last.push(dots);
  }

  const lh = lineHeight * REF;
  const lengths = lines.map((l) => lengthOf(l, track, spec.vertical === true));
  const natural = Math.max(0, ...lengths);
  const along = spec.maxWidth === undefined ? natural : max;
  const across = lh * lines.length;
  const out = lines.map((l, i): TextLine => {
    const free = along - (lengths[i] as number);
    let pos = spec.align === "center" ? free / 2 : spec.align === "right" ? free : 0;
    const x0 = pos;
    const base = spec.vertical ? across - lh * (i + 0.5) : lh * i + (lh - REF) / 2 + 0.88 * REF;
    const runs: TextRun[] = [];
    let any = false;
    for (const g of l.flatMap((t) => t.glyphs)) {
      any ||= g.han;
      if (spec.vertical) {
        if (g.s.trim()) {
          if (g.han || g.s.length === 1) runs.push({ text: g.s, font: g.font, x: (base - g.w / 2) * k, y: (pos + 0.88 * REF) * k });
          else runs.push({ text: g.s, font: g.font, x: base * k, y: pos * k, turned: true });
        }
        pos += (g.han || g.s.length === 1 ? REF : g.w) + track;
        continue;
      }
      const last = runs[runs.length - 1];
      if (g.s.trim()) {
        // Untracked words are drawn in one piece, so the font's kerning and joins are kept.
        if (last && !track && last.font === g.font && !g.han && l.length === 1) last.text += g.s;
        else runs.push({ text: g.s, font: g.font, x: pos * k, y: base * k });
      }
      pos += g.w + track;
    }
    return { start: 0, end: 0, x: x0 * k, width: (lengths[i] as number) * k, baseline: base * k, runs, han: any };
  });
  return {
    size: spec.size,
    width: (spec.vertical ? across : along) * k,
    height: (spec.vertical ? along : across) * k,
    natural: natural * k,
    lineHeight: lh * k,
    vertical: spec.vertical === true,
    lines: out,
    cut,
  };
}

function tokens(par: string, latin: string, han: string): Token[] {
  const out: Token[] = [];
  let glue = false;
  const parts = par.match(/\s+|[^\s\u2e80-\u9fff\uf900-\ufaff\uff00-\uffef]+|[\u2e80-\u9fff\uf900-\ufaff\uff00-\uffef]/g) ?? [];
  for (const p of parts) {
    const space = !p.trim();
    const isHan = !space && /[\u2e80-\u9fff\uf900-\ufaff\uff00-\uffef]/.test(p);
    const font = isHan ? han : latin;
    const glyphs = isHan || space ? [{ s: p, font, w: widthOf(p, font), han: isHan }] : letters(p, font);
    const last = out[out.length - 1];
    if (last && !space && !last.space && (glue || CLOSING.includes(p[0] as string))) last.glyphs.push(...glyphs);
    else out.push({ glyphs, space });
    glue = OPENING.includes(p[p.length - 1] as string);
  }
  return out;
}

/** Letters with the advances they have inside the word (kerning kept). */
function letters(word: string, font: string): { s: string; font: string; w: number; han: boolean }[] {
  let done = "";
  let before = 0;
  return splitClusters(word).map((s) => {
    done += s;
    const total = widthOf(done, font);
    const w = total - before;
    before = total;
    return { s, font, w, han: false };
  });
}

function lengthOf(line: Token[], track: number, vertical: boolean): number {
  let w = 0;
  let n = 0;
  for (const t of line) {
    for (const g of t.glyphs) {
      w += vertical && (g.han || g.s.length === 1) ? REF : g.w;
      n++;
    }
  }
  return w + Math.max(0, n - 1) * track;
}

function fillFace(list: Token[], max: number, track: number, vertical: boolean): Token[][] {
  const lines: Token[][] = [];
  let line: Token[] = [];
  const flush = () => {
    while (line.length > 0 && (line[line.length - 1] as Token).space) line.pop();
    lines.push(line);
    line = [];
  };
  for (const t of list) {
    if (t.space) {
      if (line.length > 0) line.push(t);
      continue;
    }
    if (line.length > 0 && lengthOf([...line, t], track, vertical) > max + 0.4) flush();
    if (lengthOf([t], track, vertical) <= max + 0.4) {
      line.push(t);
      continue;
    }
    // A word longer than the line: letter by letter.
    for (const g of t.glyphs) {
      const one: Token = { glyphs: [g], space: false };
      if (line.length > 0 && lengthOf([...line, one], track, vertical) > max + 0.4) flush();
      line.push(one);
    }
  }
  flush();
  return lines;
}
