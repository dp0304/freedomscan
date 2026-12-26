/**
 * Paragraphs with bold, coloured and underlined parts, justified lines and first-line indents:
 * running text of letters, forms and résumés. Lengths are in the unit of `size`.
 *
 * Chinese follows the usual rules: no closing mark at the start of a line, no opening mark at its
 * end, a hair of space between Han and Latin, and marks at the end of a line may give up their
 * empty half when the line would otherwise break badly.
 */
import { REF, splitClusters } from "../../paint/text.ts";
import type { Ctx, Lang } from "../types.ts";
import { advance, type Face, fontFor, hasHan } from "./type.ts";

export interface Span {
  text: string;
  weight?: number;
  italic?: boolean;
  color?: string;
  underline?: boolean;
  /** Kept on one line if possible (names, dates). */
  whole?: boolean;
}

export interface RichSpec {
  face: Face;
  size: number;
  lang: Lang;
  color: string;
  weight?: number;
  /** Multiple of `size`, default 1.6. */
  lineHeight?: number;
  /** Longest line. */
  maxWidth: number;
  align?: "left" | "center" | "right" | "justify";
  /** First line, em. */
  indent?: number;
  /** Extra space between characters, em. */
  tracking?: number;
  maxLines?: number;
}

interface Glyph {
  s: string;
  /** Advance, em. */
  w: number;
  /** Extra space before it (Han next to Latin), em; dropped at the start of a line. */
  pre: number;
  space: boolean;
  han: boolean;
  /** Empty half at the end of a mark such as 「。」, em: may hang out at the end of a line. */
  slack: number;
  font: string;
  span: Span;
}
interface Line {
  glyphs: Glyph[];
  /** Offset of the line, unit of `size`. */
  x: number;
  /** Extra space at every joint when justified, unit of `size`. */
  stretch: number;
  w: number;
}

export interface RichBlock {
  w: number;
  /** From the top of the first letter box to the bottom of the last. */
  h: number;
  lines: number;
  size: number;
  /** Distance between two lines. */
  pitch: number;
  cut: boolean;
  /** Draw lines `from` (0-based) up to `to`; the first one drawn starts at `y`. */
  paint(ctx: Ctx, x: number, y: number, from?: number, to?: number): void;
}

const HAN_CHAR = /[\u2e80-\u2fdf\u3000-\u30ff\u3400-\u9fff\uf900-\ufaff\uff00-\uffef]|[\ud840-\ud87f][\udc00-\udfff]/;
const NO_START = "，。、；：！？…—」』）》〉】〕”’·・,.;:!?)]}%％～〃々";
const NO_END = "「『（《〈【〔“‘([{";
/** Marks with an empty right half. Simplified fonts put 「，。」 at the left of their square, Traditional ones in the middle. */
const CLOSED = "」』）》〉】〕”’";
const STOPS = "，。、；：";
const emptyRight = (c: string, lang: Lang): number => (CLOSED.includes(c) ? 0.42 : STOPS.includes(c) ? (lang === "zh-Hans" ? 0.42 : 0.28) : 0);
const LETTERS = /[A-Za-z0-9À-ɏ%°$€£¥@#&+]/;

function glyphsOf(spans: readonly Span[], spec: RichSpec): Glyph[] {
  const out: Glyph[] = [];
  const whole = spans.map((s) => s.text).join("");
  const track = spec.tracking ?? 0;
  for (const span of spans) {
    const style = { face: spec.face, weight: span.weight ?? spec.weight ?? 400, italic: span.italic === true, lang: spec.lang };
    const latin = fontFor(style, false, whole);
    const han = fontFor(style, true, whole);
    for (const part of span.text.match(/[ \u00a0\u2002]|\n|[^\s\u00a0\u2002\u2e80-\u2fdf\u3000-\u30ff\u3400-\u9fff\uf900-\ufaff\uff00-\uffef\ud840-\ud87f]+|[\s\S]/gu) ?? []) {
      if (part === "\n") {
        out.push({ s: "\n", w: 0, pre: 0, space: true, han: false, slack: 0, font: latin, span });
        continue;
      }
      const space = /^[ \u00a0\u2002]$/.test(part);
      const isHan = !space && HAN_CHAR.test(part);
      const last = out[out.length - 1];
      const joint = last && !last.space && last.han !== isHan && !space && ((last.han && LETTERS.test(part[0] as string) && !NO_START.includes(last.s) && !NO_END.includes(last.s)) || (isHan && LETTERS.test(last.s.slice(-1)) && !NO_START.includes(part) && !NO_END.includes(part)));
      const pre = joint ? 0.14 : 0;
      if (isHan || space) {
        const font = isHan ? han : latin;
        out.push({ s: part, w: advance(part, font) / REF + track, pre, space, han: isHan, slack: isHan ? emptyRight(part, spec.lang) : 0, font, span });
        // Two marks in a row share one empty half: 「（甲），乙」.
        if (isHan && last?.han && CLOSED.includes(last.s) && (NO_START.includes(part) || NO_END.includes(part))) {
          last.w -= 0.4;
          last.slack = 0;
        }
      } else out.push({ s: part, w: advance(part, latin) / REF + track * [...part].length, pre, space: false, han: false, slack: 0, font: latin, span });
    }
  }
  return out;
}

const NBSP = "\u00a0";
/** Stay with the number before them: 7 月, 88 號, 3 天. */
const UNITS = "年月日時时分秒天週周號号樓楼層层棟栋室歲岁元萬万億亿份張张條条個个人位次件頁页期屆届公米％";

/** 0: a line may not end between glyph `i - 1` and `i`; 1: only if it would be very short otherwise; 2: it may. */
function breakAt(list: readonly Glyph[], i: number): 0 | 1 | 2 {
  const a = list[i - 1] as Glyph;
  const b = list[i] as Glyph;
  const same = a.span === b.span;
  if (same && (a.s === NBSP || b.s === NBSP)) return 0;
  // A hard space holds its own words together; a filled-in value as a whole may start a new line.
  if (b.space) return b.s === NBSP && b.span.underline === true && !a.space && !NO_END.includes(a.s.slice(-1)) ? 2 : 0;
  if (a.s === NBSP && !a.span.underline) return 0;
  if (NO_START.includes(b.s[0] as string)) return 0;
  const before = a.space ? list[i - 2] : a;
  if (before && /\d$/.test(before.s) && UNITS.includes(b.s)) return 0;
  const free = a.space || (!NO_END.includes(a.s.slice(-1)) && (a.han || b.han || a.s.endsWith("-") || a.s.endsWith("/")));
  return !free ? 0 : same && a.span.whole ? 1 : 2;
}

export function rich(content: string | readonly Span[], spec: RichSpec): RichBlock {
  const spans: readonly Span[] = typeof content === "string" ? [{ text: content }] : content;
  const { size } = spec;
  const pitch = (spec.lineHeight ?? 1.6) * size;
  const max = spec.maxWidth / size;
  const list = glyphsOf(spans.map((s) => (s.whole && [...s.text].length * 0.9 > max * 0.6 ? { ...s, whole: false } : s)), spec);
  const lines: Line[] = [];
  const indent = spec.indent ?? 0;
  const lengthOf = (g: readonly Glyph[]): number => g.reduce((a, v, k) => a + v.w + (k ? v.pre : 0), 0) - (spec.tracking && g.length ? spec.tracking : 0);

  // First where the lines end…
  const raw: { glyphs: Glyph[]; first: boolean; end: boolean; ragged?: boolean }[] = [];
  let first = true;
  let i = 0;
  while (i < list.length || raw.length === 0) {
    const lead: number = first ? indent : 0;
    const start = i;
    let w = 0;
    let good = -1;
    let goodW = 0;
    let poor = -1;
    let end = false;
    while (i < list.length) {
      const g = list[i] as Glyph;
      if (g.s === "\n") {
        end = true;
        break;
      }
      const add = g.w + (i > start ? g.pre : 0);
      if (w + add - g.slack > max - lead + 1e-6 && i > start && !g.space) break;
      w += add;
      i++;
      const may = i < list.length ? breakAt(list, i) : 0;
      if (may === 2) {
        good = i;
        goodW = w;
      } else if (may === 1) poor = i;
    }
    if (end || i >= list.length) {
      const glyphs = list.slice(start, i);
      const wide: boolean = glyphs.length === 1 && lengthOf(glyphs) > max - lead + 0.01;
      if (wide) {
        i = chop(list, start, max - lead);
        raw.push({ glyphs: list.slice(start, i), first, end: false });
        first = false;
        continue;
      }
      if (end) i++;
      raw.push({ glyphs, first, end: true });
      first = true;
      if (i >= list.length) break;
      continue;
    }
    // Better a date over two lines than a line that is a quarter empty.
    if (poor > good && goodW < (max - lead) * 0.8) i = poor;
    else if (good > start) i = good;
    else if (i === start + 1 || !(list[start] as Glyph).han) i = chop(list, start, max - lead);
    raw.push({ glyphs: list.slice(start, i), first, end: false });
    first = false;
    while (i < list.length && (list[i] as Glyph).s === " ") i++;
  }
  for (const l of raw) while (l.glyphs.length > 0 && (l.glyphs[l.glyphs.length - 1] as Glyph).s === " ") l.glyphs.pop();
  // …then no paragraph ends with one lonely word or character.
  raw.forEach((l, n) => {
    const above = raw[n - 1];
    if (!l.end || l.first || !above) return;
    const tail = lengthOf(l.glyphs);
    const short = above.first; // Two lines in all: a list item, a remark.
    const at = short && tail < max * 0.34 ? senseBreak(above.glyphs, max - tail, max, lengthOf) : tail <= Math.min(l.glyphs[0]?.han === false && !l.glyphs.some((g) => g.han) ? 2.4 : 3.3, max * 0.16) ? tailBreak(above.glyphs, max, lengthOf) : -1;
    if (at < 0) return;
    const moved = above.glyphs.slice(at);
    const glue: Glyph[] = (l.glyphs[0]?.han ?? true) || moved[moved.length - 1]?.han ? [] : [{ s: " ", w: advance(" ", (l.glyphs[0] as Glyph).font) / REF, pre: 0, space: true, han: false, slack: 0, font: (l.glyphs[0] as Glyph).font, span: (l.glyphs[0] as Glyph).span }];
    l.glyphs = [...moved, ...glue, ...l.glyphs];
    above.glyphs.length = at;
    above.ragged = short;
    while (above.glyphs.length > 0 && (above.glyphs[above.glyphs.length - 1] as Glyph).s === " ") above.glyphs.pop();
  });
  for (const l of raw) {
    const { glyphs } = l;
    const lead = l.first ? indent : 0;
    // An opening mark at the start of a line stands at the edge, without its empty half.
    const pull = !l.first && glyphs[0]?.han && NO_END.includes(glyphs[0].s) && spec.align !== "center" && spec.align !== "right" ? 0.42 : 0;
    const w = lengthOf(glyphs) - pull;
    const room = max - lead;
    let x = lead - pull;
    let stretch = 0;
    const hang = glyphs.length ? (glyphs[glyphs.length - 1] as Glyph).slack : 0;
    if (spec.align === "center") x = (max - w + hang * 0.6) / 2;
    else if (spec.align === "right") x = max - w;
    else if (spec.align === "justify" && !l.end && !l.ragged && w > room * 0.7) {
      // Only between Han characters and at spaces: letters of a word stay together. The empty half of a last mark hangs out.
      const joints = glyphs.filter((g, k) => k > 0 && elastic(glyphs[k - 1] as Glyph, g)).length;
      const each = joints > 0 ? (room - w + hang) / joints : 0;
      // A line that would have to be pulled wide apart stays ragged.
      if (each < 0.21) stretch = each;
    }
    lines.push({ glyphs, x: x * size, stretch: stretch * size, w: w * size });
  }
  let cut = false;
  if (spec.maxLines && lines.length > spec.maxLines) {
    cut = true;
    lines.length = spec.maxLines;
    const last = lines[lines.length - 1] as Line;
    const g = last.glyphs[last.glyphs.length - 1];
    if (g) {
      while (last.glyphs.length > 1 && lengthOf(last.glyphs) + 1 > max) last.glyphs.pop();
      last.glyphs.push({ ...g, s: "…", w: advance("…", g.font) / REF, pre: 0, slack: 0, han: false, space: false });
      last.stretch = 0;
      last.w = lengthOf(last.glyphs) * size;
    }
  }
  const h = pitch * lines.length - (pitch - size);
  return {
    w: Math.max(0, ...lines.map((l) => l.w + (spec.align === "center" || spec.align === "right" ? 0 : l.x))),
    h,
    lines: lines.length,
    size,
    pitch,
    cut,
    paint: (ctx, x, y, from = 0, to = lines.length) => paintLines(ctx, lines, spec, x, y, from, to, pitch),
  };
}

/** The last word of a line, to keep a lonely one below company. -1: better leave it alone. */
function tailBreak(line: readonly Glyph[], max: number, lengthOf: (g: readonly Glyph[]) => number): number {
  let at = line.length - 1;
  while (at > 1 && breakAt(line, at) < 2) at--;
  return at < line.length * 0.6 || lengthOf(line.slice(at)) > max * 0.34 ? -1 : at;
}
/**
 * Where a text of two lines breaks when the second would hold only a few characters: after a mark
 * if there is one in the second half of the line, else so that a third of it moves down.
 */
function senseBreak(line: readonly Glyph[], room: number, max: number, lengthOf: (g: readonly Glyph[]) => number): number {
  const text = line.map((g) => g.s).join("");
  if (!hasHan(text)) return lengthOf(line) + (max - room) > max * 1.12 ? -1 : tailBreak(line, max, lengthOf);
  let even = -1;
  for (let at = line.length - 1; at > 1; at--) {
    const moved = lengthOf(line.slice(at));
    if (moved > room) break;
    if (lengthOf(line.slice(0, at)) < max * 0.5) break;
    if (breakAt(line, at) < 2) continue;
    if (STOPS.includes((line[at - 1] as Glyph).s) && moved + (max - room) > max * 0.2) return at;
    if (even < 0 && moved + (max - room) >= max * 0.3) even = at;
  }
  return even;
}

const elastic = (a: Glyph, b: Glyph): boolean => a.space || ((a.han || b.han) && !b.space);

/** A word longer than the line: as many letters as fit, the rest becomes a word of its own. */
function chop(list: Glyph[], at: number, room: number): number {
  const g = list[at] as Glyph;
  if (g.w <= room || g.space) return at + 1;
  const letters = splitClusters(g.s);
  if (letters.length < 2) return at + 1;
  let n = 1;
  while (n < letters.length && advance(letters.slice(0, n + 1).join(""), g.font) / REF <= room) n++;
  const a = letters.slice(0, n).join("");
  const b = letters.slice(n).join("");
  if (!b) return at + 1;
  list.splice(at, 1, { ...g, s: a, w: advance(a, g.font) / REF }, { ...g, s: b, w: advance(b, g.font) / REF, pre: 0 });
  return at + 1;
}

function paintLines(ctx: Ctx, lines: readonly Line[], spec: RichSpec, x: number, y: number, from: number, to: number, pitch: number): void {
  const { size } = spec;
  const k = size / REF;
  const track = (spec.tracking ?? 0) * REF;
  ctx.save();
  ctx.textAlign = "left";
  ctx.textBaseline = "alphabetic";
  for (let n = from; n < Math.min(to, lines.length); n++) {
    const l = lines[n] as Line;
    const base = y + (n - from) * pitch + 0.88 * size;
    let pos = x + l.x;
    // Underlines run through under the spaces between underlined words.
    let line: { x: number; color: string } | null = null;
    const flush = (end: number): void => {
      if (!line) return;
      ctx.fillStyle = line.color;
      ctx.fillRect(line.x, base + 0.185 * size, end - line.x, size * 0.045);
      line = null;
    };
    l.glyphs.forEach((g, i) => {
      if (i) {
        const joint = (elastic(l.glyphs[i - 1] as Glyph, g) ? l.stretch : 0) + g.pre * size;
        if (line && !g.span.underline) flush(pos);
        pos += joint;
      }
      const color = g.span.color ?? spec.color;
      if (g.span.underline && !line) line = { x: pos, color };
      else if (!g.span.underline) flush(pos);
      if (g.s.trim()) {
        ctx.save();
        ctx.translate(pos, base);
        ctx.scale(k, k);
        ctx.font = g.font;
        ctx.fillStyle = color;
        if (track && !g.han && g.s.length > 1) {
          let lx = 0;
          for (const c of splitClusters(g.s)) {
            ctx.fillText(c, lx, 0);
            lx += advance(c, g.font) + track;
          }
        } else ctx.fillText(g.s, 0, 0);
        ctx.restore();
      }
      pos += g.w * size;
    });
    flush(pos - (spec.tracking ?? 0) * size);
  }
  ctx.restore();
}

/** Whether running text of this language is set justified: Chinese is, short English lines get rivers. */
export const runningAlign = (text: string): "justify" | "left" => (hasHan(text) ? "justify" : "left");
