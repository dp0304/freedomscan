/** Characters of a PDF page → text lines like the ones the recognizer finds: split where a gap separates columns or cells. */
import type { Bounds, TextLine, TextQuad, TextStyle } from "@freedomscan/ocr";
import { textWidth } from "@freedomscan/ocr";
import type { Glyph } from "./content.ts";

/** Written without blanks. Korean isn't. */
const CJK = /[\u2e80-\u9fff\uf900-\ufaff\uff00-\uffef]/;
/** Quotes are Chinese where their neighbour is. */
const cjkBeside = (c: string, other: string): boolean => CJK.test(c) || (/[\u2018-\u201f\u2026]/.test(c) && CJK.test(other));
/** Extent of a line around its baseline, em. */
const ASCENT = 0.88;
const DESCENT = 0.22;
/** A gap this wide (em) ends a line: justified text stays below it, table cells mostly above. */
const SPLIT = 1.55;

/** A glyph in the frame of its line: `s` along it, `t` across (down). */
interface Placed {
  g: Glyph;
  s: number;
  t: number;
  end: number;
  /** A blank is drawn before it. */
  spaced?: boolean;
}

interface Run {
  t: number;
  size: number;
  items: Placed[];
}

/** Text that belongs to the document: no watermarks, and the text layer of a scan only when nothing else is there. */
export function usefulGlyphs(glyphs: readonly Glyph[]): Glyph[] {
  const oblique = (g: Glyph) => Math.min(Math.abs(g.ux), Math.abs(g.uy)) > 0.12;
  const shown = glyphs.filter((g) => !g.hidden && !(oblique(g) && g.faint) && g.size > 0.5);
  const visible = shown.reduce((n, g) => n + (g.space ? 0 : 1), 0);
  const layer = glyphs.filter((g) => g.hidden && g.size > 0.5);
  const hidden = layer.reduce((n, g) => n + (g.space ? 0 : 1), 0);
  // A scan with a stamp-like page number printed on top still needs its text layer.
  const use = visible >= hidden * 0.5 ? shown : [...shown, ...layer];
  const big = median(use.filter((g) => !g.space).map((g) => g.size));
  return use.filter((g) => !(oblique(g) && g.size > 2.2 * big));
}

function median(v: number[]): number {
  if (!v.length) return 0;
  const s = v.sort((a, b) => a - b);
  return s[s.length >> 1]!;
}

/** Most text runs in this direction: 0 right, 1 down, 2 left, 3 up. */
export function mainDirection(glyphs: readonly Glyph[]): 0 | 1 | 2 | 3 {
  const n = [0, 0, 0, 0];
  for (const g of glyphs) {
    if (g.space || g.font.vertical) continue;
    if (Math.abs(g.ux) > 0.9) n[g.ux > 0 ? 0 : 2]!++;
    else if (Math.abs(g.uy) > 0.9) n[g.uy > 0 ? 1 : 3]!++;
  }
  const best = n.indexOf(Math.max(...n)) as 0 | 1 | 2 | 3;
  return n[best]! > 0.7 * (n[0]! + n[1]! + n[2]! + n[3]!) ? best : 0;
}

export function glyphLines(glyphs: readonly Glyph[]): TextLine[] {
  // One pass per direction; nearly every page has just one.
  const groups = new Map<number, Glyph[]>();
  for (const g of glyphs) {
    const key = Math.round((Math.atan2(g.uy, g.ux) * 180) / Math.PI) * 2 + (g.font.vertical ? 1 : 0);
    const list = groups.get(key);
    if (list) list.push(g);
    else groups.set(key, [g]);
  }
  const out: TextLine[] = [];
  for (const list of groups.values()) out.push(...straightLines(list));
  return out;
}

function straightLines(glyphs: readonly Glyph[]): TextLine[] {
  const { ux, uy } = glyphs[0]!;
  // Consecutive characters on one baseline.
  const runs: Run[] = [];
  let run: Run | null = null;
  for (const g of glyphs) {
    const s = g.x * ux + g.y * uy;
    const t = -g.x * uy + g.y * ux;
    const last = run?.items[run.items.length - 1];
    if (!run || !last || Math.abs(t - run.t) > 0.08 * g.size || Math.abs(g.size - run.size) > 0.12 * g.size || s < last.s - 0.3 * g.size || s > last.end + 3 * g.size) {
      run = { t, size: g.size, items: [] };
      runs.push(run);
    }
    run.items.push({ g, s, t, end: s + g.advance });
  }
  const solid = runs.filter((r) => r.items.some((i) => !i.g.space));
  solid.sort((a, b) => a.t - b.t || a.items[0]!.s - b.items[0]!.s);

  // Runs on the same baseline form a row; raised and lowered figures (m², CO₂) join the row they touch.
  const rows: { t: number; size: number; runs: Run[] }[] = [];
  const small: Run[] = [];
  for (const r of solid) {
    let row = null;
    for (let k = rows.length - 1; k >= 0 && k > rows.length - 8; k--) {
      const c = rows[k]!;
      if (Math.abs(c.t - r.t) <= 0.28 * Math.min(c.size, r.size)) {
        row = c;
        break;
      }
    }
    if (row) {
      row.runs.push(r);
      if (r.size > row.size) {
        row.size = r.size;
        row.t = r.t;
      }
    } else rows.push({ t: r.t, size: r.size, runs: [r] });
  }
  for (const row of rows.slice()) {
    // A short, smaller row close above or below a neighbour is a super- or subscript of it.
    const chars = row.runs.reduce((n, r) => n + r.items.length, 0);
    if (chars > 12) continue;
    const host = rows.find((h) => h !== row && h.size > 1.25 * row.size && Math.abs(h.t - row.t) < 0.62 * h.size && row.runs.every((r) => touches(h.runs, r, h.size)));
    if (!host) continue;
    small.push(...row.runs);
    host.runs.push(...row.runs);
    rows.splice(rows.indexOf(row), 1);
  }

  const out: TextLine[] = [];
  for (const row of rows) {
    const items = row.runs.flatMap((r) => r.items).sort((a, b) => a.s - b.s || a.end - b.end);
    let piece: Placed[] = [];
    let end = -Infinity;
    let doubled = 0;
    const flush = () => {
      const line = toLine(piece, row.t, row.size, ux, uy, doubled > 0.6 * piece.length);
      if (line) out.push(line);
      piece = [];
      doubled = 0;
    };
    let blank = false;
    for (const it of items) {
      if (it.g.space) {
        blank = true;
        continue;
      }
      it.spaced = blank;
      blank = false;
      const prev = piece[piece.length - 1];
      // The same character printed twice, slightly shifted, is bold type.
      if (prev && prev.g.text === it.g.text && it.s - prev.s < 0.2 * it.g.size && it.s - prev.s < 0.5 * Math.max(0.1, prev.end - prev.s)) {
        doubled++;
        continue;
      }
      const size = Math.max(it.g.size, prev?.g.size ?? 0);
      if (prev && it.s - end > SPLIT * size) flush();
      piece.push(it);
      end = Math.max(piece.length === 1 ? -Infinity : end, it.end);
    }
    flush();
  }
  return out;
}

const touches = (runs: readonly Run[], r: Run, size: number): boolean => {
  const a = r.items[0]!.s;
  const b = r.items[r.items.length - 1]!.end;
  return runs.some((h) => h !== r && a < h.items[h.items.length - 1]!.end + 0.45 * size && b > h.items[0]!.s - 0.45 * size);
};

function toLine(items: Placed[], t: number, size: number, ux: number, uy: number, doubled: boolean): TextLine | null {
  if (!items.length) return null;
  const gaps: number[] = [];
  for (let i = 1; i < items.length; i++) gaps.push((items[i]!.s - items[i - 1]!.end) / items[i]!.g.size);
  // Letter-spaced words have the same gap everywhere: only what is wider separates words. How far letters are spaced is told
  // by letters: not by the dots that lead to a price, nor by the signs of a sum, and not where a blank is drawn.
  const between = gaps.filter((_, i) => inWord(items[i]!, items[i + 1]!)).sort((a, b) => a - b);
  const tracking = Math.min(Math.max(0, between[between.length >> 2] ?? 0), 0.6);
  // A Chinese title or label is spread with blanks as well: 姓　名.
  const spread = Math.min(Math.max(0, median(gaps.slice())), 0.6);
  const letters = spreadOut(items, gaps);
  const s0 = items[0]!.s;
  const s1 = Math.max(...items.map((i) => i.end));
  const len = Math.max(s1 - s0, 1e-3);
  let text = "";
  const spans: number[] = [];
  const add = (chars: string, a: number, b: number) => {
    const list = Array.from(chars);
    list.forEach((c, k) => {
      text += c;
      spans.push((a + ((b - a) * k) / list.length - s0) / len, (a + ((b - a) * (k + 1)) / list.length - s0) / len);
    });
  };
  items.forEach((it, i) => {
    const prev = items[i - 1];
    if (prev) {
      const gap = gaps[i - 1]!;
      const cjk = Number(cjkBeside(prev.g.text, it.g.text)) + Number(cjkBeside(it.g.text, prev.g.text));
      // Between Chinese and a number many programs leave a quarter of a character by themselves (2月5日), so a gap says little
      // there. A drawn blank does, except in the text layer of a scan, which has one between any two words.
      const drawn = it.spaced && !(cjk && it.g.hidden);
      const least = cjk === 2 ? Math.max(0.55, spread + 0.45) : drawn ? Math.max(0.1, tracking + 0.08) : cjk && !it.g.hidden ? Math.max(0.36, tracking + 0.34) : Math.max(0.16, tracking + 0.14);
      if (gap > least && !letters.has(i - 1)) add(" ", prev.end, it.s);
    }
    add(it.g.text, it.s, it.end);
  });

  const [lo, hi] = items[0]!.g.font.vertical ? [-0.5 * size, 0.5 * size] : [-ASCENT * size, DESCENT * size];
  const at = (s: number, v: number) => ({ x: s * ux - (t + v) * uy, y: s * uy + (t + v) * ux });
  const vertical = uy > 0.9;
  // Text that runs down the page keeps its corners as displayed (first corner top-left).
  const quad: TextQuad = vertical ? [at(s0, hi), at(s0, lo), at(s1, lo), at(s1, hi)] : [at(s0, lo), at(s1, lo), at(s1, hi), at(s0, hi)];
  const bounds: Bounds = [Math.min(...quad.map((p) => p.x)), Math.min(...quad.map((p) => p.y)), Math.max(...quad.map((p) => p.x)), Math.max(...quad.map((p) => p.y))];
  return { text, quad, bounds, confidence: 1, vertical, spans, scores: new Array<number>(spans.length / 2).fill(1), style: styleOf(items, size, len, text, doubled) };
}

function styleOf(items: readonly Placed[], size: number, length: number, text: string, doubled: boolean): TextStyle {
  const main = vote(items, (i) => i.g.font).g.font;
  const color = vote(items, (i) => String(i.g.color ?? "")).g.color;
  const bold = items.filter((i) => i.g.font.bold || i.g.strong).length > items.length / 2 || doubled;
  let em = vote(items, (i) => Math.round(i.g.size * 4)).g.size;
  if (main.type3) {
    // Type 3 fonts choose their own units: check the size against the width of the text.
    const natural = textWidth(text, { family: main.family, bold }) || 1;
    const byWidth = length / natural;
    if (em > 1.6 * byWidth || em < 0.6 * byWidth) em = byWidth;
  }
  return {
    size: em || size,
    bold,
    ...(items.filter((i) => i.g.font.italic).length > items.length / 2 ? { italic: true } : {}),
    family: main.family,
    ...(main.name ? { font: main.name } : {}),
    ...(color ? { color } : {}),
  };
}

/** Two letters or digits side by side that no blank parts: they may be of one word. */
const inWord = (a: Placed, b: Placed): boolean => !b.spaced && /^[\p{L}\p{N}]\p{M}*$/u.test(a.g.text) && /^[\p{L}\p{N}]\p{M}*$/u.test(b.g.text);

/** Gaps between letters or digits that are spread evenly, one to a box of a form or as a title: three or more alike in a row. */
function spreadOut(items: readonly Placed[], gaps: readonly number[]): Set<number> {
  const out = new Set<number>();
  const plain = (i: number) => inWord(items[i]!, items[i + 1]!);
  let from = 0;
  for (let i = 1; i <= gaps.length; i++) {
    if (i < gaps.length && plain(i) && plain(i - 1) && Math.abs(gaps[i]! - gaps[i - 1]!) < 0.06) continue;
    if (i - from >= 3) for (let k = from; k < i; k++) out.add(k);
    from = i;
  }
  return out;
}

/** The item whose key is most frequent. */
function vote<T, K>(items: readonly T[], key: (t: T) => K): T {
  const n = new Map<K, { item: T; count: number }>();
  let best: { item: T; count: number } | undefined;
  for (const i of items) {
    const k = key(i);
    const e = n.get(k) ?? { item: i, count: 0 };
    e.count++;
    n.set(k, e);
    if (!best || e.count > best.count) best = e;
  }
  return best!.item;
}
