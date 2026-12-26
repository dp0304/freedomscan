/** Rows of a column → paragraphs, list items and tabbed lines, with alignment and indents. */
import { textWidth } from "../metrics.ts";
import type { Bounds, TextBlock, TextStyle } from "../types.ts";
import { type Item, startsWithLabel } from "./items.ts";
import { type Mark, markOf } from "./marks.ts";
import type { Row } from "./rows.ts";
import { commonStyle, joinPieces } from "./table.ts";
import { CJK_CHAR, HANGUL, joinText, median, wordAtStart } from "./text.ts";

/** One line of a paragraph: pieces with a wide blank between them are set apart with tabs. */
interface TextRow {
  items: Item[];
  text: string;
  tabs: number[];
  x0: number;
  x1: number;
  cy: number;
  y0: number;
  y1: number;
  style: TextStyle;
  mark: Mark | null;
}

/** A finished block in the frame; roles that need the whole page are set later. */
export interface TextDraft {
  items: Item[];
  rows: number;
  box: Bounds;
  text: string;
  mark: Mark | null;
  align: TextBlock["align"];
  indent: TextBlock["indent"];
  lineHeight: number;
  tabs?: number[];
  style: TextStyle;
  runs?: TextBlock["runs"];
  role: TextBlock["role"];
  level?: 1 | 2 | 3;
  vertical?: boolean;
  /** Edges of the column it stands in. */
  left: number;
  right: number;
}

const TAB = 1.3;

function textRow(r: Row, left: number): TextRow {
  const parts: Item[][] = [];
  for (const i of r.items) {
    const last = parts[parts.length - 1];
    if (last && i.x0 - last[last.length - 1]!.x1 < TAB * r.size) last.push(i);
    else parts.push([i]);
  }
  const text = parts.map(joinPieces).join("\t");
  return {
    items: r.items,
    text,
    tabs: parts.slice(1).map((p) => p[0]!.x0 - left),
    x0: r.items[0]!.x0,
    x1: Math.max(...r.items.map((i) => i.x1)),
    cy: r.cy,
    y0: r.y0,
    y1: r.y1,
    style: commonStyle(r.items),
    mark: markOf(text),
  };
}

/** The sentence is over. */
const ENDED = /[。．.！!？?；;：:”」』）)]$/;

/**
 * Width of what would have to fit at the end of the line before (`a`): a word, or one character with the marks that
 * stick to it. Korean breaks at either, as the writer chose; a sentence that goes on may have been broken at a word.
 */
function headWidth(r: TextRow, a: TextRow): number {
  const cjk = CJK_CHAR.test(r.text[0]!);
  const word = cjk
    ? (/^.[、。，．：；？！）」』】》”]*/u.exec(r.text)?.[0] ?? r.text[0]!)
    : HANGUL.test(r.text[0]!)
      ? (ENDED.test(a.text) ? r.text[0]! : /^\S+/.exec(r.text)![0])
      : (/^[^\s\u2e80-\u9fff\uf900-\ufaff\uac00-\ud7a3]+/.exec(wordAtStart(r.text))?.[0] ?? "");
  return (textWidth(word, r.style) + (cjk ? 0.75 : 0.35)) * r.style.size;
}

/** A full stop, not a bracket or a colon. */
const STOPPED = /[。．.！!？?][」』”")）]?$/;
/** What a sentence can begin with: no small letter, no comma. */
const BEGINS = /^["'“„«「『(（¿¡]?[\p{Lu}\p{Lt}\p{Lo}\p{N}§]/u;
/** "Bailleur : …", "TERM: …", "Diagnosis: …": a line of a form, or a clause with its name in front. (Not "14:08", not "http:".) */
const LABEL = /^(?!https?:)[\p{Lu}\p{Lt}\p{Lo}][^:：。，；;!?！？]{0,40}?(?:(?<!\d)[:：]|[:：](?!\d))/u;
const labelled = (text: string): boolean => {
  const m = LABEL.exec(text);
  return m !== null && m[0].trim().split(/\s+/).length <= 7;
};
/** An address of the web or of mail, a telephone number: a line for itself. */
const ADDRESS = /^(?:(?:e-?mail|mail|web)\s*[:：]?\s*)?(?:[^\s@]+@[^\s@]+\.[a-z]{2,}|(?:https?:\/\/|www\.)\S+)$/i;
const NUMBERS = /^[+(\d][\d\s().+\-–/]{5,}$/;
const CODE = /^[a-z\d\-./#*()№]*\d[a-z\d\-./#*()№]*$/i;
/** Mostly digits: a number and what it is, a day, an amount. */
const counts = (text: string): boolean => (text.match(/\d/g)?.length ?? 0) > 0.4 * text.replace(/\s/g, "").length;
/** Set in capitals throughout, as slogans and names on receipts are. */
const inCapitals = (text: string): boolean | null => {
  const letters = text.replace(/[^\p{Lu}\p{Ll}]/gu, "");
  return letters.length < 8 ? null : !/\p{Ll}/u.test(letters);
};
/** One of them is no sentence that could run on in the other: on letterheads, cards and receipts. */
function apart(a: string, b: string): boolean {
  if (ADDRESS.test(a) || (ADDRESS.test(b) && /\d{3}/.test(a)) || (NUMBERS.test(b) && /\d$/.test(a)) || (CODE.test(a) && CODE.test(b)) || (counts(a) && counts(b))) return true;
  const [x, y] = [inCapitals(a), inCapitals(b)];
  return x !== null && y !== null && x !== y && !/^\p{Ll}/u.test(b);
}

/** A line that is full although its sentence has not ended: the next one carries it on. */
const unfinished = (a: TextRow, b: TextRow, right: number): boolean => right - a.x1 < headWidth(b, a) && !ENDED.test(a.text);

/** Room at the end of a line for a syllable with a mark: who broke it there breaks between words. */
const SYLLABLE = 1.5;

/** Korean lines that break between words only: they often end although the next syllable would have fitted. */
function breaksAtWords(paragraphs: readonly (readonly TextRow[])[], right: number): boolean {
  let lines = 0;
  let early = 0;
  for (const p of paragraphs) {
    const edge = p.length > 2 ? Math.max(...p.map((r) => r.x1)) : right;
    for (let i = 1; i < p.length; i++) {
      if (!HANGUL.test(p[i - 1]!.text.slice(-1)) || !HANGUL.test(p[i]!.text[0]!)) continue;
      lines++;
      if (edge - p[i - 1]!.x1 > SYLLABLE * p[i - 1]!.style.size) early++;
    }
  }
  return early > 0.25 * lines;
}

/**
 * `limit`: how far the lines could have reached. Where that is further than any of them does and no sentence runs from
 * one to the next, none was wrapped: each is a text of its own ("Bailleur : …", "Loyer mensuel : …").
 */
export function paragraphs(rows: readonly Row[], left: number, right: number, limit = right): TextDraft[] {
  const list = rows.map((r) => textRow(r, left));
  // Usual distance of lines of the same size.
  const steps = list.slice(1).flatMap((r, i) => {
    const d = (r.cy - list[i]!.cy) / list[i]!.style.size;
    return Math.abs(r.style.size / list[i]!.style.size - 1) < 0.1 && d < 2.6 ? [d] : [];
  });
  const usual = median(steps) || 1.6;
  const kinds = new Map<string, number>();
  for (const r of list) if (r.mark) kinds.set(r.mark.kind, (kinds.get(r.mark.kind) ?? 0) + 1);

  const labels = list.filter((r) => labelled(r.text)).length;
  if (labels) kinds.set("label", labels);
  if (list.length > 2 && limit - right > 4 * median(list.map((r) => r.style.size)) && !list.some((r, i) => i > 0 && runsOn(list[i - 1]!, r, right))) kinds.set("alone", 1);
  const gap = paragraphGap(list, right);
  /** How many lines reach the edge: a single one says nothing about it. */
  const full = (r: TextRow): boolean => list.some((o) => o !== r && o.x1 > r.x1 - 0.8 * r.style.size);

  // Stretches that could be one paragraph as far as distance and type go; each has its own right edge.
  const runs: TextRow[][] = [];
  list.forEach((r, i) => {
    const p = list[i - 1];
    const d = p ? (r.cy - p.cy) / Math.min(p.style.size, r.style.size) : 0;
    const run = runs[runs.length - 1];
    const open = !!run && unfinished(p!, r, right);
    // Weight is measured line by line, and a bold word in the middle is enough to tip one over.
    const weight = run && (r.style.bold === p!.style.bold || r.style.bold === run[0]!.style.bold || Math.min(r.text.length, p!.text.length) < 4 || (open && !p!.style.bold));
    // Justified lines are stretched, which looks like a larger size; one or two characters left over for the last line are too few to measure one.
    const near = open ? (r.text.length < 8 ? 0.3 : 0.2) : 0.11;
    const same = p && Math.abs(r.style.size / p.style.size - 1) < near && weight && !r.tabs.length && !p.tabs.length;
    if (same && d < Math.max(1.32 * usual, 1.45) && d < 2.7 && d < gap) run!.push(r);
    else runs.push([r]);
  });
  const indents: number[] = [];
  const out: TextRow[][] = [];
  for (const run of runs) {
    const ends = run.map((r) => r.x1).sort((a, b) => b - a);
    const em = run[0]!.style.size;
    // Two lines that end at the same place show the edge; otherwise it is the column's.
    const edge = run.length >= 3 && ends[0]! - ends[1]! < 0.8 * em && ends[0]! - run[0]!.x0 > 8 * em ? ends[0]! : right;
    let cur: TextRow[] = [];
    run.forEach((r, i) => {
      const a = run[i - 1];
      if (a && goesOn(cur, a, r, run[i + 1], edge, left, right, em, kinds, limit, full(a))) cur.push(r);
      else out.push((cur = [r]));
    });
  }
  for (const p of out) if (p.length > 1 && p[0]!.x0 - p[1]!.x0 > 0.8 * p[0]!.style.size) indents.push(p[0]!.x0 - p[1]!.x0);
  const firstIndent = median(indents);
  const words = breaksAtWords(out, right);
  return out.map((p) => draft(p, left, right, firstIndent, words));
}

/** The sentence of `a` runs on in `b`, as far as the letters tell. */
const runsOn = (a: TextRow, b: TextRow, right: number): boolean => /^\p{Ll}/u.test(b.text) || (/^\p{Lo}/u.test(b.text) && unfinished(a, b, right));

/**
 * The distance (in letter sizes) from which on two lines belong to two paragraphs, where the lines of one stand closer
 * together than the paragraphs do. Infinity when the page doesn't tell.
 */
function paragraphGap(list: readonly TextRow[], right: number): number {
  const steps = list.slice(1).flatMap((b, i) => {
    const a = list[i]!;
    const d = (b.cy - a.cy) / Math.min(a.style.size, b.style.size);
    return Math.abs(b.style.size / a.style.size - 1) < 0.1 && d > 0.9 && d < 2.7 && !a.tabs.length && !b.tabs.length ? [{ d, on: runsOn(a, b, right) }] : [];
  });
  steps.sort((a, b) => a.d - b.d);
  let at = 0;
  let most = 1.12;
  for (let i = 1; i < steps.length; i++) if (steps[i]!.d / steps[i - 1]!.d > most) [at, most] = [i, steps[i]!.d / steps[i - 1]!.d];
  if (at === 0) return Infinity;
  const [near, far] = [steps.slice(0, at), steps.slice(at)];
  // Lines set wide apart are no paragraphs of their own while their sentences run from one to the next.
  if (!near.some((s) => s.on) || far.filter((s) => s.on).length > 0.1 * far.length) return Infinity;
  return (near[at - 1]!.d + far[0]!.d) / 2;
}

/** Does `b` carry on the paragraph that ends with `a`? `known`: other lines end where `a` does, or further right. */
function goesOn(cur: readonly TextRow[], a: TextRow, b: TextRow, after: TextRow | undefined, edge: number, left: number, right: number, em: number, kinds: ReadonlyMap<string, number>, limit: number, known: boolean): boolean {
  if (apart(a.text, b.text)) return false;
  const centered = (r: TextRow) => {
    const [l, e] = [r.x0 - left, right - r.x1];
    return (Math.abs(l - e) < 1.2 * em && l > 1.5 * em) || (Math.abs(l - e) < 0.6 * em && l > 0.9 * em);
  };
  // Centred lines: only a long one is wrapped.
  if (centered(a) && centered(b) && (!after || centered(after))) {
    const room = right - left - (a.x1 - a.x0);
    return room < headWidth(b, a) || (!CJK_CHAR.test(a.text) && a.x1 - a.x0 > 0.7 * (right - left)) || /[-–—,、（(]$/.test(a.text);
  }
  if (edge - a.x1 > headWidth(b, a)) return false;
  if (kinds.has("alone")) return false;
  // 「出生 …」 and 「住址 …」 are two lines of a form, however full the first one is.
  if (startsWithLabel(cur[0]!.text) && startsWithLabel(b.text)) return false;
  if ((kinds.get("label") ?? 0) > 1 && labelled(b.text) && (labelled(cur[0]!.text) || STOPPED.test(a.text))) return false;
  // The longest line of all ends with its sentence, and the paper goes on at its right: nothing says that it was full.
  const next = CJK_CHAR.test(b.text[0]!) ? 1.15 * b.style.size : headWidth(b, a);
  if (!known && limit - a.x1 > next && STOPPED.test(a.text) && BEGINS.test(b.text)) return false;
  // Signature and date at the right edge are lines of their own.
  if (a.x0 - left > 0.35 * (right - left)) return false;
  const body = cur.length > 1 ? cur[1]!.x0 : null;
  const hanging = cur[0]!.mark ? b.x0 - cur[0]!.x0 : 0;
  if (b.mark && (b.mark.kind === "bullet" || (kinds.get(b.mark.kind) ?? 0) > 1) && (cur[0]!.mark || Math.abs(b.x0 - cur[0]!.x0) < 0.8 * em || b.x0 - (body ?? b.x0) > 0.8 * em)) return false;
  if (body !== null) return Math.abs(b.x0 - body) < 0.8 * em;
  if (hanging > 0.6 * em) return hanging < 7 * em;
  // The second line starts at the left of the first, or further left when the first is indented.
  return b.x0 - a.x0 < 0.8 * em && a.x0 - b.x0 < 5 * em;
}

function draft(p: readonly TextRow[], left: number, right: number, firstIndent: number, words: boolean): TextDraft {
  const items = p.flatMap((r) => r.items);
  const n = p.length;
  const first = p[0]!;
  const em = first.style.size;
  const box: Bounds = [Math.min(...p.map((r) => r.x0)), Math.min(...p.map((r) => r.y0)), Math.max(...p.map((r) => r.x1)), Math.max(...p.map((r) => r.y1))];
  const spread = (v: number[]) => Math.max(...v) - Math.min(...v);
  let align: TextBlock["align"] = "left";
  if (n > 1) {
    const lefts = p.slice(1).map((r) => r.x0);
    const ends = p.slice(0, -1).map((r) => r.x1);
    const middle = p.map((r) => (r.x0 + r.x1) / 2);
    if (spread(middle) < 0.7 * em && spread(p.map((r) => r.x0)) > 1.2 * em && Math.abs(first.x0 - left - (right - first.x1)) < 1.6 * em) align = "center";
    else if (spread(p.map((r) => r.x1)) < 0.5 * em && spread(p.map((r) => r.x0)) > 1.2 * em && lefts[0]! > first.x0 + em) align = "right";
    else if (spread(ends) < 1.05 * em && right - Math.max(...ends) < 1.1 * em) align = "justify";
  } else if (!first.tabs.length) {
    const l = first.x0 - left;
    const r = right - first.x1;
    // An indented sentence can happen to end as far from the edge as it starts.
    const sentence = Math.abs(l - 2 * em) < 0.4 * em && /[。；，：;,:]$/.test(first.text);
    if (!sentence && ((l > 1.4 * em && r > 1.4 * em && Math.abs(l - r) <= Math.max(0.9 * em, 0.05 * (right - left))) || (l > 0.9 * em && r > 0.6 * em && Math.abs(l - r) < 0.6 * em))) align = "center";
    else if (r < 1.2 * em && l > 0.4 * (right - left)) align = "right";
  }
  const indent = { left: 0, right: 0, first: 0 };
  if (align === "left" || align === "justify") {
    const body = n > 1 ? median(p.slice(1).map((r) => r.x0)) : first.x0 - left > 0.8 * em && Math.abs(first.x0 - left - firstIndent) < 0.6 * em ? left : first.x0;
    indent.left = body - left;
    indent.first = first.x0 - body;
    indent.right = right - box[2];
  }
  const text = p.reduce((s, r) => joinText(s, r.text, words), "");
  const look = n === 1 && items.length > 1 ? runsOf(items, text) : null;
  return {
    items,
    rows: n,
    box,
    text,
    mark: first.mark,
    align,
    indent,
    lineHeight: n > 1 ? (p[n - 1]!.cy - first.cy) / (n - 1) : 0,
    ...(first.tabs.length ? { tabs: first.tabs } : {}),
    style: look?.style ?? commonStyle(items),
    ...(look ? { runs: look.runs } : {}),
    role: "paragraph",
    left,
    right,
  };
}

/** Texts on one line that differ in weight, colour or size: the longest gives the style, the others become runs. */
function runsOf(items: readonly Item[], text: string): { style: TextStyle; runs: NonNullable<TextBlock["runs"]> } | null {
  const main = items.reduce((a, b) => (b.text.length > a.text.length ? b : a)).style;
  const ink = (s: TextStyle) => s.color ?? [0, 0, 0];
  const runs: NonNullable<TextBlock["runs"]> = [];
  let at = 0;
  for (const i of items) {
    const start = text.indexOf(i.text, at);
    if (start < 0) return null;
    at = start + i.text.length;
    const s = i.style;
    const other = s.bold !== main.bold || Math.abs(s.size / main.size - 1) > 0.12 || ink(s).some((v, c) => Math.abs(v - ink(main)[c]!) > 60);
    if (other) runs.push({ start, end: at, style: Math.abs(s.size / main.size - 1) > 0.12 ? s : { ...s, size: main.size } });
  }
  return runs.length ? { style: main, runs } : null;
}

/** Text that stands on its own: a turned label, a line of a figure. */
export function single(item: Item, left: number, right: number): TextDraft {
  return {
    items: [item],
    rows: 1,
    box: [item.x0, item.y0, item.x1, item.y1],
    text: item.text,
    mark: null,
    align: "left",
    indent: { left: item.x0 - left, right: right - item.x1, first: 0 },
    lineHeight: 0,
    style: item.style,
    role: "paragraph",
    vertical: true,
    left,
    right,
  };
}
