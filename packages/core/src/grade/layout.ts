/**
 * OCR output → rows of text in which every character knows its place on the page. OCR engines return
 * the printed question and the handwritten answer as separate lines, and stacked fractions as three
 * lines; both are put back together here.
 */
import type { Box } from "@freedomscan/schema";
import type { OcrPage } from "../types.ts";
import { toDocLines, unionBoxes } from "../util/ocr.ts";
import { isCjk } from "../util/text.ts";
import type { TextPage } from "../proof/types.ts";

export interface Row {
  page: number;
  /** Position of the row on its page. */
  index: number;
  text: string;
  /** Undefined for text without boxes. */
  chars?: { box: Box | undefined; conf?: number }[];
}

export function rowBox(row: Row, s: number, e: number): Box | undefined {
  if (!row.chars) return undefined;
  return unionBoxes(row.chars.slice(Math.max(0, s), e).map((c) => c.box));
}

/** Lowest OCR confidence in a range: one doubtful digit is enough to doubt the number. */
export function rowConfidence(row: Row, s: number, e: number): number | undefined {
  let min: number | undefined;
  for (const c of row.chars?.slice(Math.max(0, s), e) ?? []) if (c.conf !== undefined && (min === undefined || c.conf < min)) min = c.conf;
  return min;
}

interface Word {
  text: string;
  box: Box;
  conf?: number;
  /** Index of the OCR line, and offset in its text (−1 when unknown). */
  line: number;
  at: number;
  /** For a rebuilt fraction: numerator, bar, denominator. */
  parts?: { text: string; box: Box; conf?: number }[];
}

const w = (b: Box): number => b[2] - b[0];
const hgt = (b: Box): number => b[3] - b[1];
const cx = (b: Box): number => (b[0] + b[2]) / 2;
const cy = (b: Box): number => (b[1] + b[3]) / 2;

/** Width of a text in units of one digit. */
function units(s: string): number {
  let n = 0;
  for (const ch of s) n += isCjk(ch.codePointAt(0)!) ? 2 : 1;
  return Math.max(1, n);
}

function median(v: number[]): number {
  if (v.length === 0) return 0;
  const s = [...v].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)]!;
}

const BAR = /^[-—–−一ー_─━]+$/;
const INTEGER = /^\d{1,4}$/;
/** Signs, with the characters OCR returns for them (一 for −, 十 for +, 二 for =, ㄨ for ×). */
const MATH = /^[+\-−–×÷=<>＋－＝＜＞*xX()（）≈○◯□\d.•一ー十二ニㄨ乂メ]+$/;
/** An OCR word that ends an expression, so that a number right of it is an answer in the same row. */
const OPEN_END = /[=＝+\-−–×÷(（二]$/;

/** Find numerator above denominator, with a bar or a sign at half height next to them. */
function stackFractions(words: Word[]): Word[] {
  const nums = words.filter((x) => INTEGER.test(x.text));
  if (nums.length < 2) return words;
  const used = new Set<Word>();
  const made: Word[] = [];
  const candidates: { top: Word; bottom: Word; bar?: Word; score: number }[] = [];
  for (const top of nums) {
    for (const bottom of nums) {
      if (top === bottom) continue;
      const h = (hgt(top.box) + hgt(bottom.box)) / 2;
      const gap = bottom.box[1] - top.box[3];
      if (gap < -0.25 * h || gap > 1.1 * h) continue;
      if (Math.abs(cx(top.box) - cx(bottom.box)) > 0.45 * Math.max(w(top.box), w(bottom.box))) continue;
      if (Math.max(hgt(top.box), hgt(bottom.box)) > 1.8 * Math.min(hgt(top.box), hgt(bottom.box))) continue;
      const mid = (top.box[3] + bottom.box[1]) / 2;
      const left = Math.min(top.box[0], bottom.box[0]);
      const right = Math.max(top.box[2], bottom.box[2]);
      const bar = words.find((x) => BAR.test(x.text) && Math.abs(cy(x.box) - mid) < 0.5 * h && x.box[0] < right && x.box[2] > left && w(x.box) >= 0.7 * Math.max(w(top.box), w(bottom.box)));
      candidates.push({ top, bottom, ...(bar ? { bar } : {}), score: (bar ? 10 : 0) - Math.abs(gap) / h - Math.abs(cx(top.box) - cx(bottom.box)) / h });
    }
  }
  candidates.sort((a, b) => b.score - a.score);
  // Without a bar there must be a sign (or another fraction beside a sign) at half height.
  const digitW = median(nums.map((n) => w(n.box) / n.text.length));
  const anchored = (c: { top: Word; bottom: Word }): boolean => {
    const mid = (c.top.box[3] + c.bottom.box[1]) / 2;
    const h = (hgt(c.top.box) + hgt(c.bottom.box)) / 2;
    const left = Math.min(c.top.box[0], c.bottom.box[0]);
    const right = Math.max(c.top.box[2], c.bottom.box[2]);
    return words.some((x) => {
      if (x === c.top || x === c.bottom || !MATH.test(x.text)) return false;
      if (Math.abs(cy(x.box) - mid) > 0.45 * h) return false;
      const dist = x.box[0] >= right ? x.box[0] - right : left >= x.box[2] ? left - x.box[2] : -1;
      return dist >= 0 && dist < 3.5 * digitW;
    });
  };
  /** "… = 50" above "… = 22": answers of two rows, each beside its own "=". */
  const inRows = (c: { top: Word; bottom: Word }): boolean =>
    [c.top, c.bottom].every((n) =>
      words.some((x) => {
        if (x === c.top || x === c.bottom || !OPEN_END.test(x.text)) return false;
        const dist = n.box[0] - x.box[2];
        return Math.abs(cy(x.box) - cy(n.box)) < 0.35 * Math.max(hgt(n.box), hgt(x.box)) && dist > -0.5 * digitW && dist < 3.5 * digitW;
      }),
    );
  for (const c of candidates) {
    if (used.has(c.top) || used.has(c.bottom)) continue;
    if (!c.bar && (!anchored(c) || inRows(c))) continue;
    used.add(c.top);
    used.add(c.bottom);
    if (c.bar) used.add(c.bar);
    const box = unionBoxes([c.top.box, c.bottom.box])!;
    const barBox: Box = c.bar?.box ?? [box[0], c.top.box[3], box[2], c.bottom.box[1]];
    const conf = [c.top.conf, c.bottom.conf].filter((x): x is number => x !== undefined);
    made.push({
      text: `${c.top.text}/${c.bottom.text}`,
      box,
      ...(conf.length ? { conf: Math.min(...conf) } : {}),
      line: -1,
      at: -1,
      parts: [
        { text: c.top.text, box: c.top.box, ...(c.top.conf !== undefined ? { conf: c.top.conf } : {}) },
        { text: "/", box: barBox },
        { text: c.bottom.text, box: c.bottom.box, ...(c.bottom.conf !== undefined ? { conf: c.bottom.conf } : {}) },
      ],
    });
  }
  return made.length ? [...words.filter((x) => !used.has(x)), ...made] : words;
}

const normConf = (c: number | undefined): number | undefined => (c === undefined ? undefined : c > 1 ? c / 100 : c);

function rowsWithBoxes(page: OcrPage): Row[] {
  const lines = toDocLines([page]);
  let words: Word[] = [];
  lines.forEach((l, li) => {
    if (l.words?.length && l.wordOffsets!.every((o) => o >= 0)) {
      l.words.forEach((x, k) => {
        const c = normConf(x.confidence);
        if (x.text.trim()) words.push({ text: x.text, box: x.box, ...(c !== undefined ? { conf: c } : {}), line: li, at: l.wordOffsets![k]! });
      });
    } else if (l.box && l.text.trim()) words.push({ text: l.text, box: l.box, line: li, at: 0 });
  });
  words = words.filter((x) => Array.isArray(x.box) && x.box.length === 4 && w(x.box) > 0 && hgt(x.box) > 0);
  if (words.length === 0) return [];
  words = stackFractions(words);

  // Units that stay together: the rest of each OCR line, and each rebuilt fraction.
  interface Piece { words: Word[]; box: Box; mid: number; h: number }
  const pieces: Piece[] = [];
  const byLine = new Map<number, Word[]>();
  for (const x of words) {
    if (x.parts) pieces.push({ words: [x], box: x.box, mid: cy(x.box), h: hgt(x.box) / 2.4 });
    else byLine.set(x.line, [...(byLine.get(x.line) ?? []), x]);
  }
  for (const ws of byLine.values()) {
    const box = unionBoxes(ws.map((x) => x.box))!;
    // The median word is steadier than the box when one tall bracket is in the line.
    pieces.push({ words: ws, box, mid: median(ws.map((x) => cy(x.box))), h: median(ws.map((x) => hgt(x.box))) });
  }
  pieces.sort((a, b) => a.mid - b.mid);
  const groups: { pieces: Piece[]; mid: number; h: number }[] = [];
  for (const p of pieces) {
    // The nearest row, when the middle lines are closer than half a line height.
    let best: (typeof groups)[number] | undefined;
    for (const g of groups.slice(-4)) {
      const d = Math.abs(g.mid - p.mid);
      const near = d <= 0.5 * Math.min(Math.max(g.h, p.h), 1.8 * Math.min(g.h, p.h));
      const clash = g.pieces.some((o) => Math.min(o.box[2], p.box[2]) - Math.max(o.box[0], p.box[0]) > 0.4 * Math.min(w(o.box), w(p.box)));
      if (near && !clash && (!best || d < Math.abs(best.mid - p.mid))) best = g;
    }
    if (best) {
      best.pieces.push(p);
      const n = best.pieces.length;
      best.mid += (p.mid - best.mid) / n;
      best.h = Math.max(best.h, p.h);
    } else groups.push({ pieces: [p], mid: p.mid, h: p.h });
  }
  groups.sort((a, b) => a.mid - b.mid);

  return groups.map((g, index) => {
    const ws = g.pieces.flatMap((p) => p.words).sort((a, b) => a.box[0] - b.box[0]);
    const digitW = median(ws.map((x) => w(x.box) / units(x.parts ? x.parts[0]!.text : x.text))) || 0.01;
    let text = "";
    const chars: NonNullable<Row["chars"]> = [];
    ws.forEach((x, k) => {
      const prev = ws[k - 1];
      if (prev) {
        const gap = x.box[0] - prev.box[2];
        let sep: string;
        if (gap > 3.2 * digitW) sep = "\t";
        else if (x.line >= 0 && prev.line === x.line && x.at >= prev.at + prev.text.length) sep = lines[x.line]!.text.slice(prev.at + prev.text.length, x.at).replace(/\n/g, " ");
        else sep = gap > 0.25 * digitW ? " " : "";
        for (const ch of sep) {
          text += ch;
          chars.push({ box: undefined });
        }
      }
      for (const part of x.parts ?? [{ text: x.text, box: x.box, ...(x.conf !== undefined ? { conf: x.conf } : {}) }]) {
        const total = units(part.text);
        let done = 0;
        for (const ch of part.text) {
          const u = isCjk(ch.codePointAt(0)!) ? 2 : 1;
          const x0 = part.box[0] + (w(part.box) * done) / total;
          const x1 = part.box[0] + (w(part.box) * (done + u)) / total;
          for (let q = 0; q < ch.length; q++) chars.push({ box: [x0, part.box[1], x1, part.box[3]], ...(part.conf !== undefined ? { conf: part.conf } : {}) });
          text += ch;
          done += u;
        }
      }
    });
    return { page: page.page, index, text, chars };
  });
}

export function toRows(pages: readonly TextPage[]): Row[] {
  const out: Row[] = [];
  for (const p of pages) {
    const rows = p.lines?.length ? rowsWithBoxes({ page: p.page, text: p.text, lines: p.lines }) : [];
    if (rows.length) out.push(...rows);
    else p.text.split(/\r?\n/).forEach((text, index) => out.push({ page: p.page, index, text }));
  }
  return out;
}
