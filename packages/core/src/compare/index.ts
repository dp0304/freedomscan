/**
 * Two papers side by side: what one of them says that the other one doesn't. Made for a contract that comes back
 * signed, an offer in its second version, a form filled in twice: numbers, amounts and days come whole, and what is
 * only written in another way (1,200 or 1200, 臺 or 台, another line break) is no difference.
 *
 * Text that a reader took from a photo has mistakes of its own. Where the reader was unsure, or the two words are
 * easily taken for each other, a difference is marked as doubtful: whoever compares looks at the picture.
 */
import type { OcrPage } from "../types.ts";
import { findDates } from "../util/dates.ts";
import { findMoney } from "../util/money.ts";
import { fold1to1 } from "../util/text.ts";
import { alignWords, type Match } from "./align.ts";
import { looksAlike } from "./alike.ts";
import { goesOn, openings, paperOf, placesOf, RIGHT_TO_LEFT, sureness, type Line, type Paper, type Place, type Token } from "./tokens.ts";

export type { Place } from "./tokens.ts";

export interface ChangeSide {
  /** The words as printed; empty where the other paper has more. */
  text: string;
  /** The words before and after them, up to the end of the sentence. A wide blank (U+3000) stands where a cell of a table ends. */
  before: string;
  after: string;
  /** Where the words stand, one box for each line. Where there are none: the place they are missing at. */
  places: Place[];
}

export interface Change {
  id: string;
  /** `moved`: the same words stand at another place. */
  kind: "changed" | "added" | "removed" | "moved";
  /** What sort of words: a changed amount matters more than a changed "the". `stamp`: cut into a seal that only one of them has. */
  of: "amount" | "date" | "number" | "tick" | "stamp" | "text";
  a: ChangeSide;
  b: ChangeSide;
  /** May only be a mistake of the reader. */
  doubt: boolean;
  /** Only the number of a clause or of a row, 第八條 → 第七條: what usually happens to all that follow when one is taken out. */
  numbering?: boolean;
}

export interface Comparison {
  changes: Change[];
  /** Share of the words that both have, 0..1: near 0 these are two different papers. */
  alike: number;
  /** Words of either paper. */
  words: { a: number; b: number };
  /** For each page of the first paper the page of the second that says most of the same. */
  beside: Map<number, number>;
  /** How these pages lie on each other, from the words both have: to lay one picture over the other. */
  over: Fit[];
}

/** What stands at `x` on page `a` of the first paper is at `x[0] * x + x[1]` on page `b` of the second (shares of the page), `y` likewise. */
export interface Fit {
  a: number;
  b: number;
  x: [number, number];
  y: [number, number];
}

export interface CompareOptions {
  /** The text came with the file (no reader, no mistakes). */
  exact?: { a?: boolean; b?: boolean };
}

/** A stretch that differs: words `a0` to before `a1` on the left, `b0` to before `b1` on the right. */
interface Gap {
  a0: number;
  a1: number;
  b0: number;
  b1: number;
  kind?: "moved";
}

const weight = (t: Token): number => (t.kind === "char" ? 1 : t.kind === "word" ? 2 : 3);
const heavy = (p: Paper, from: number, to: number): number => {
  let n = 0;
  for (let i = from; i < to; i++) n += weight(p.tokens[i]!);
  return n;
};

export function compareDocuments(first: readonly OcrPage[], second: readonly OcrPage[], o: CompareOptions = {}): Comparison {
  const [left, right] = [paperOf(first), paperOf(second)];
  const inOrder = alignWords(keysOf(left), keysOf(right));
  const { a, b, same } = inPlace(left, right, inOrder);
  const values = { a: valuesIn(a), b: valuesIn(b) };
  const opens = { a: openings(a), b: openings(b) };
  const keys = { a: keysOf(a), b: keysOf(b) };
  const found = renumbered(a, b, otherNumbers(a, b, slid(a, b, together(gapsOf(same, a, b), keys), keys)), opens);
  const gaps = moved(a, whole(a, apart(a, b, joined(a, b, found, opens), opens), values), keys);
  const changes: Change[] = [];
  const others = { a: a.tokens.length === 0 && b.tokens.length > 0 ? 1 : 0, b: b.tokens.length === 0 && a.tokens.length > 0 ? 1 : 0 };
  for (const g of gaps) {
    if (g.kind !== "moved" && isNotation(a, b, g, values)) continue;
    if (g.kind !== "moved") {
      others.a += g.a1 - g.a0;
      others.b += g.b1 - g.b0;
    }
    const kind = g.kind ?? (g.a0 === g.a1 ? "added" : g.b0 === g.b1 ? "removed" : "changed");
    changes.push({
      id: `c${changes.length + 1}`,
      kind,
      of: sortOf(a, b, g, values),
      a: sideOf(a, g.a0, g.a1, opens.a),
      b: sideOf(b, g.b0, g.b1, opens.b),
      doubt: kind !== "moved" && isDoubtful(a, b, g, o),
      ...(kind === "changed" && isNumbering(a, g.a0, g.a1) && isNumbering(b, g.b0, g.b1) ? { numbering: true } : {}),
    });
  }
  const beside = pagesBeside(left, right, inOrder);
  for (const s of stamps(left, right, beside)) changes.push({ id: `c${changes.length + 1}`, of: "stamp", doubt: false, ...s });
  return {
    changes,
    alike: Math.min(1 - others.a / Math.max(1, left.tokens.length), 1 - others.b / Math.max(1, right.tokens.length)),
    words: { a: left.tokens.length, b: right.tokens.length },
    beside,
    over: fitsOf(left, right, inOrder, beside),
  };
}

// Same place -------------------------------------------------------------------------------------------

/** How far a word may be from where it should stand, in shares of the page: a few letters, and less than half a line. */
const NEAR = { x: 0.05, y: 0.013 };
/** Nearer than this, a third of a letter, it stands exactly there. */
const THERE = 0.006;

/**
 * Two readings of one form take its columns and boxes in different orders. A word that stands where it stood is no
 * difference, whatever was read before it: the words around it that are the same on both papers say where that is.
 * Returns both papers without these words.
 */
function inPlace(a: Paper, b: Paper, same: readonly Match[]): { a: Paper; b: Paper; same: readonly Match[] } {
  const known = same.flatMap((m) => Array.from({ length: m.n }, (_, i): [number, number] => [m.a + i, m.b + i]));
  const forth = new Map(known);
  const back = new Map(known.map(([i, j]) => [j, i]));
  const openA = a.tokens.flatMap((_, i) => (forth.has(i) ? [] : [i]));
  const openB = b.tokens.flatMap((_, j) => (back.has(j) ? [] : [j]));
  if (openA.length === 0 || openB.length === 0) return { a, b, same };

  const spots = { a: new Map<number, Spot | null>(), b: new Map<number, Spot | null>() };
  const spot = (of: "a" | "b", i: number): Spot | null => {
    let s = spots[of].get(i);
    if (s === undefined) {
      const [first] = placesOf(of === "a" ? a : b, i, i + 1);
      s = first ? { page: first.page, x: (first.box[0] + first.box[2]) / 2, y: (first.box[1] + first.box[3]) / 2, w: first.box[2] - first.box[0] } : null;
      spots[of].set(i, s);
    }
    return s;
  };
  // The words that are the same, page by page, seen from either paper.
  const pairs = { a: new Map<number, [Spot, Spot][]>(), b: new Map<number, [Spot, Spot][]>() };
  const asked = { a: new Set(openA.map((i) => a.tokens[i]!.at[0]!.line.page)), b: new Set(openB.map((j) => b.tokens[j]!.at[0]!.line.page)) };
  for (const [i, j] of known) {
    const [x, y] = [a.tokens[i]!.at[0]!.line.page, b.tokens[j]!.at[0]!.line.page];
    if (!asked.a.has(x) && !asked.b.has(y)) continue;
    const [p, q] = [spot("a", i), spot("b", j)];
    if (!p || !q) continue;
    pairs.a.set(x, [...(pairs.a.get(x) ?? []), [p, q]]);
    pairs.b.set(y, [...(pairs.b.get(y) ?? []), [q, p]]);
  }
  const gone = { a: new Set<number>(), b: new Set<number>() };

  const byKey = new Map<string, number[]>();
  b.tokens.forEach((t, j) => byKey.set(t.key, [...(byKey.get(t.key) ?? []), j]));
  /** The word at the place where word `i` should be. Is it taken for another one like it, that one has to look for its own place first. */
  const settle = (i: number, tried: Set<number>): [number, number][] | null => {
    const p = spot("a", i);
    const at = p && expected(p, pairs.a.get(p.page) ?? []);
    if (!at) return null;
    const near = byKey.get(a.tokens[i]!.key)?.flatMap((j): [number, number][] => {
      const q = gone.b.has(j) || tried.has(j) ? null : spot("b", j);
      if (!q || q.page !== at.page || Math.abs(q.x - at.x) > NEAR.x || Math.abs(q.y - at.y) > NEAR.y || changedSides(p, q, at, pairs.a.get(p.page)!)) return [];
      return [[j, Math.abs(q.x - at.x) + 4 * Math.abs(q.y - at.y)]];
    });
    for (const [j] of (near ?? []).sort((x, y) => x[1] - y[1])) {
      const other = back.get(j);
      if (other === undefined) return [[i, j]];
      if (tried.size >= 4) continue;
      const rest = settle(other, new Set([...tried, j]));
      if (rest) return [[i, j], ...rest];
    }
    return null;
  };
  const rest = (i: number): void => {
    if (!byKey.has(a.tokens[i]!.key)) return;
    for (const [x, y] of settle(i, new Set()) ?? []) {
      forth.delete(x);
      back.delete(y);
      gone.a.add(x);
      gone.b.add(y);
    }
  };
  // 第三條 stands in the third row of either paper, whichever clause that is now: its words come first, then the number follows them.
  const numbered = new Map<number, number>();
  for (const i of openA) if (!numbered.has(i)) for (let k = i, end = behindNumber(a, i); k < end; k++) numbered.set(k, end);
  for (const i of openA) if (!numbered.has(i)) rest(i);
  for (const i of openA) if (gone.a.has(numbered.get(i) ?? -1)) rest(i);
  // "Decemb" and "er": one word that the reader broke, and took the second half for another column.
  const broken = (of: "a" | "b", whole: readonly number[], parts: readonly number[]): void => {
    const [p, q, other] = of === "a" ? [a, b, "b" as const] : [b, a, "a" as const];
    for (const i of whole) {
      const key = p.tokens[i]!.key;
      const s = key.length < 4 || gone[of].has(i) ? null : spot(of, i);
      const at = s && expected(s, pairs[of].get(s.page) ?? []);
      if (!at) continue;
      const inside = parts.flatMap((j): [number, Spot][] => {
        const r = gone[other].has(j) ? null : spot(other, j);
        return r && r.page === at.page && Math.abs(r.y - at.y) <= NEAR.y && Math.abs(r.x - at.x) <= at.w / 2 + 0.01 ? [[j, r]] : [];
      });
      if (inside.length < 2 || inside.sort((x, y) => x[1].x - y[1].x).map(([j]) => q.tokens[j]!.key).join("") !== key) continue;
      gone[of].add(i);
      for (const [j] of inside) gone[other].add(j);
    }
  };
  broken("a", openA, openB);
  broken("b", openB, openA);
  if (gone.a.size === 0) return { a, b, same };

  const without = (p: Paper, out: Set<number>): Paper => ({ ...p, tokens: p.tokens.filter((_, i) => !out.has(i)) });
  const newIndex = (p: Paper, out: Set<number>): number[] => {
    let n = 0;
    return p.tokens.map((_, i) => (out.has(i) ? n : n++));
  };
  const [ofA, ofB] = [newIndex(a, gone.a), newIndex(b, gone.b)];
  const left: Match[] = [];
  for (const [i, j] of [...forth].sort((x, y) => x[0] - y[0])) {
    const [x, y] = [ofA[i]!, ofB[j]!];
    const last = left[left.length - 1];
    if (last && last.a + last.n === x && last.b + last.n === y) last.n++;
    else left.push({ a: x, b: y, n: 1 });
  }
  return { a: without(a, gone.a), b: without(b, gone.b), same: left };
}
interface Spot {
  page: number;
  x: number;
  y: number;
  /** Width. */
  w: number;
}

/** Where a word should stand on the other paper: as far away as its neighbours have moved. */
function expected(p: Spot, pairs: readonly [Spot, Spot][]): Spot | null {
  const near = pairs.map(([q, r]) => ({ d: Math.abs(q.x - p.x) + 4 * Math.abs(q.y - p.y), page: r.page, dx: r.x - q.x, dy: r.y - q.y })).sort((x, y) => x.d - y.d).slice(0, 9);
  const count = new Map<number, number>();
  for (const n of near) count.set(n.page, (count.get(n.page) ?? 0) + 1);
  const [page] = [...count].sort((x, y) => y[1] - x[1])[0] ?? [];
  if (page === undefined) return null;
  const own = near.filter((n) => n.page === page);
  const middle = (v: number[]): number => v.sort((x, y) => x - y)[v.length >> 1]!;
  return { page, x: p.x + middle(own.map((n) => n.dx)), y: p.y + middle(own.map((n) => n.dy)), w: p.w };
}

/**
 * 三月二日 → 二月三日, 甲付乙收 → 乙付甲收: of two words of one line, one was left of the other and is right of it now.
 * No reader takes the words of a line in another order, so somebody changed them, near as they are to where they stood.
 */
function changedSides(p: Spot, q: Spot, at: Spot, pairs: readonly [Spot, Spot][]): boolean {
  if (Math.abs(q.x - at.x) < THERE) return false;
  return pairs.some(
    ([r, s]) =>
      s.page === q.page &&
      Math.abs(r.y - p.y) < NEAR.y &&
      Math.abs(s.y - q.y) < NEAR.y &&
      (r.x - p.x) * (s.x - q.x) < 0 &&
      // Not one that was taken for its like in another column.
      Math.abs(s.x - r.x - (at.x - p.x)) <= NEAR.x + p.w,
  );
}

function gapsOf(same: readonly Match[], a: Paper, b: Paper): Gap[] {
  const out: Gap[] = [];
  let [x, y] = [0, 0];
  for (const m of [...same, { a: a.tokens.length, b: b.tokens.length, n: 0 }]) {
    if (m.a > x || m.b > y) out.push({ a0: x, a1: m.a, b0: y, b1: m.b });
    x = m.a + m.n;
    y = m.b + m.n;
  }
  return out;
}

/** What the words of either paper are put in order by ({@link keysOf}). */
interface Keys {
  a: readonly string[];
  b: readonly string[];
}

/** Two pieces that were put in, with a word between them that both papers have by chance, are one where the word stands in the second piece as well: […由] 雙方 [另行… 雙方] is […由雙方另行…] 雙方. */
function together(gaps: readonly Gap[], keys: Keys): Gap[] {
  const out: Gap[] = [];
  const side = (g: Gap): "a" | "b" | null => (g.a0 === g.a1 ? "b" : g.b0 === g.b1 ? "a" : null);
  for (const g of gaps) {
    let now = g;
    for (let last = out[out.length - 1]; last; last = out[out.length - 1]) {
      const of = side(now);
      const room = now.a0 - last.a1;
      if (!of || side(last) !== of || room > 400) break;
      const [key, from, to, end] = of === "a" ? [keys.a, last.a0, last.a1, now.a1] : [keys.b, last.b0, last.b1, now.b1];
      const slides = (at: number, by: number): boolean => {
        for (let k = 0; k < room; k++) if (key[at + k] !== key[by + k]) return false;
        return true;
      };
      // The second one up to the first, or the first one down to the second.
      if (slides(to, end - room)) now = { a0: last.a0, a1: now.a1 - room, b0: last.b0, b1: now.b1 - room };
      else if (slides(from, to)) now = { a0: last.a0 + room, a1: now.a1, b0: last.b0 + room, b1: now.b1 };
      else break;
      out.pop();
    }
    out.push(now);
  }
  return out;
}

/**
 * A row that was put in can often be read from several places: 第[三條 … 第]二條 is [第三條 …] 第二條. The one that
 * begins a line or a sentence is what somebody wrote.
 */
function slid(a: Paper, b: Paper, gaps: readonly Gap[], keys: Keys): Gap[] {
  const out: Gap[] = [];
  gaps.forEach((g, i) => {
    const p = g.a0 === g.a1 ? b : g.b0 === g.b1 ? a : null;
    const key = p === b ? keys.b : keys.a;
    const last = out[out.length - 1];
    if (!p) return out.push(g);
    const [from, to] = p === b ? [g.b0, g.b1] : [g.a0, g.a1];
    const left = Math.min(400, g.a0 - (last ? last.a1 : 0));
    const right = Math.min(400, (gaps[i + 1]?.a0 ?? a.tokens.length) - g.a1);
    let [by, good] = [0, beginning(p, from)];
    const look = (k: number): void => {
      const n = beginning(p, from + k);
      if (n > good) [by, good] = [k, n];
    };
    for (let k = 1; k <= left && key[from - k] === key[to - k]; k++) look(-k);
    for (let k = 1; k <= right && key[from + k - 1] === key[to + k - 1]; k++) look(k);
    return out.push({ a0: g.a0 + by, a1: g.a1 + by, b0: g.b0 + by, b1: g.b1 + by });
  });
  return out;
}

/** 3: a line begins with this word, 2: a sentence, 1: a part of one. */
function beginning(p: Paper, i: number): number {
  const t = p.tokens[i];
  if (!t) return 0;
  const { line, start } = t.at[0]!;
  if (!/[\p{L}\p{N}]/u.test(line.text.slice(0, start))) return 3;
  const sign = line.text.slice(0, start).trimEnd().slice(-1);
  return /[。；;.!?！？]/.test(sign) ? 2 : /[\p{L}\p{N}]/u.test(sign) ? 0 : 1;
}

/** Where words begin a paragraph, a row or a cell of their own ({@link openings}). */
interface Opens {
  a: Uint8Array;
  b: Uint8Array;
}

/** 第三條, 3., (二), 3.1), § 4 */
const NUMBER = /^[^\p{L}\p{N}]*?(?:第\s*[\d〇零一二三四五六七八九十百]{1,5}\s*[條条章节節款項项目編编]|(?:article|section|clause|chapter|§)\s*\d{1,3}(?:\.\d{1,3})*|(?:\d{1,3}(?:\.\d{1,3})*|[一二三四五六七八九十]{1,3}|[a-z]|[ivx]{1,5})(?=[.)）、．:：](?!\d)))/iu;

/** "4.1 The landlord repairs …": nothing behind the number says that it is one of a clause. The one before or after it does. */
const LEVELS = /^[^\p{L}\p{N}]*?(\d{1,2}(?:\.\d{1,2}){1,3})(?=\s+["“„«(（]?\p{L}|\p{Script=Han})/u;
/** All of those on a paper. */
const SERIES = new WeakMap<Paper, Set<string>>();
function levelled(p: Paper, text: string): RegExpExecArray | null {
  const m = LEVELS.exec(text);
  if (!m) return null;
  let all = SERIES.get(p);
  if (!all) SERIES.set(p, (all = new Set(p.lines.flatMap(({ line }) => LEVELS.exec(line.text)?.[1] ?? []))));
  const at = m[1]!.lastIndexOf(".") + 1;
  const [above, own] = [m[1]!.slice(0, at), Number(m[1]!.slice(at))];
  return all.has(above + (own + 1)) || all.has(above + (own - 1)) ? m : null;
}

/** The first word behind the number of a clause that begins with word `at`; `at` itself where none does. */
function behindNumber(p: Paper, at: number): number {
  const t = p.tokens[at];
  if (!t) return at;
  const { line, start } = t.at[0]!;
  const number = /[\p{L}\p{N}]/u.test(line.text.slice(0, start)) ? null : (NUMBER.exec(line.text) ?? levelled(p, line.text));
  if (!number || runsOn(p, at)) return at;
  let to = at;
  while (p.tokens[to]?.at[0]!.line === line && p.tokens[to]!.at[0]!.end <= number[0].length) to++;
  return to;
}
/**
 * "… is paid by the / 15. of every month", 依本契約 / 第五條之規定: the line above is full and its sentence isn't over, so
 * this is the number of no clause, and another one is a change like any other.
 */
function runsOn(p: Paper, at: number): boolean {
  const before = p.tokens[at - 1]?.at;
  const { line: above, end } = before?.[before.length - 1] ?? {};
  if (!above?.box || above.page !== p.tokens[at]!.at[0]!.line.page || /[。．.;；:：!?！？]/.test(above.text.slice(end))) return false;
  let edges = EDGES.get(p);
  if (!edges) {
    edges = new Map();
    for (const { line } of p.lines) if (line.box) edges.set(line.page, Math.max(edges.get(line.page) ?? 0, line.box[2]));
    EDGES.set(p, edges);
  }
  return above.box[2] - above.box[0] > 0.5 && edges.get(above.page)! - above.box[2] < 0.04;
}
/** Where the text of each page ends on the right. */
const EDGES = new WeakMap<Paper, Map<number, number>>();

/** The number itself, without 第 and 條, "Article". */
const COUNT = /^(?:\d+(?:\.\d+)*|[〇零一二三四五六七八九十百]|[a-z]|[ivx]{1,5})$/;

/** The numbers of the clauses, as words `from` to before `to`. */
function clauseNumbers(p: Paper): [number, number][] {
  return p.tokens.flatMap((t, i): [number, number][] => {
    if (i > 0 && p.tokens[i - 1]!.at[0]!.line === t.at[0]!.line) return [];
    const end = behindNumber(p, i);
    let [from, to] = [i, end];
    while (from < end && !COUNT.test(p.tokens[from]!.key)) from++;
    while (to > from && !COUNT.test(p.tokens[to - 1]!.key)) to--;
    return to > from ? [[from, to]] : [];
  });
}

/**
 * What the words are put in order by. The number of a clause doesn't say which clause it is: when one is taken out all
 * that follow get another one. So any number is like any other here, and {@link otherNumbers} tells them apart later.
 */
function keysOf(p: Paper): string[] {
  const keys = p.tokens.map((t) => t.key);
  for (const [from, to] of clauseNumbers(p)) keys.fill("\u0000", from, to);
  return keys;
}

/** 第[八]條 → 第[七]條, where the clause is the same. */
function otherNumbers(a: Paper, b: Paper, gaps: readonly Gap[]): Gap[] {
  const out: Gap[] = [];
  let [x, y] = [0, 0];
  for (const g of [...gaps, { a0: a.tokens.length, a1: a.tokens.length, b0: b.tokens.length, b1: b.tokens.length }]) {
    for (; x < g.a0; x++, y++) if (a.tokens[x]!.key !== b.tokens[y]!.key) out.push({ a0: x, a1: x + 1, b0: y, b1: y + 1 });
    // "§ 1" that was read as "4 1" is no number of a clause, but the 1 is still the same.
    out.push(...trimmed(a, b, g));
    [x, y] = [g.a1, g.b1];
  }
  return out;
}

/**
 * 第六條 [… 第七條] … : a clause was taken out and the next one has its number now. What somebody did is
 * [第六條 …] and 七 → 六.
 */
function renumbered(a: Paper, b: Paper, gaps: readonly Gap[], opens: Opens): Gap[] {
  return gaps.flatMap((g, i): Gap[] => {
    const inA = g.b0 === g.b1;
    if (!inA && g.a0 !== g.a1) return [g];
    const [p, from, to, at] = inA ? [a, g.a0, g.a1, g.b0] : [b, g.b0, g.b1, g.a0];
    const [mine, other] = inA ? [opens.a, opens.b] : [opens.b, opens.a];
    // The clause that begins inside, and the one the change begins in.
    let next = to - 1;
    while (next > from && !mine[next]) next--;
    let first = from;
    while (first > 0 && from - first < 6 && !mine[first]) first--;
    const n = from - first;
    const last = gaps[i - 1];
    if (next <= from || n === 0 || !mine[first] || !other[at - n] || (last && Math.max(inA ? last.a1 : last.b1) > first)) return [g];
    if (behindNumber(p, first) !== from || behindNumber(p, next) !== to) return [g];
    const [taken, number]: [Gap, Gap] = inA
      ? [{ a0: first, a1: next, b0: at - n, b1: at - n }, { a0: next, a1: to, b0: at - n, b1: at }]
      : [{ a0: at - n, a1: at - n, b0: first, b1: next }, { a0: at - n, a1: at, b0: next, b1: to }];
    return [taken, ...trimmed(a, b, number)];
  });
}

/** Without the words at both ends that are the same. */
function trimmed(a: Paper, b: Paper, g: Gap): Gap[] {
  let { a0, a1, b0, b1 } = g;
  while (a0 < a1 && b0 < b1 && a.tokens[a0]!.key === b.tokens[b0]!.key) [a0, b0] = [a0 + 1, b0 + 1];
  while (a0 < a1 && b0 < b1 && a.tokens[a1 - 1]!.key === b.tokens[b1 - 1]!.key) [a1, b1] = [a1 - 1, b1 - 1];
  return a0 < a1 || b0 < b1 ? [{ ...g, a0, a1, b0, b1 }] : [];
}

/** A change that runs over the end of a paragraph or a cell, on both papers, is one here and one there. */
function apart(a: Paper, b: Paper, gaps: readonly Gap[], opens: Opens): Gap[] {
  return gaps.flatMap((g): Gap[] => {
    const cuts = (of: Uint8Array, from: number, to: number): number[] => {
      const out: number[] = [];
      for (let i = from; i <= to; i++) if (of[i]) out.push(i);
      return out;
    };
    const [x, y] = [cuts(opens.a, g.a0, g.a1), cuts(opens.b, g.b0, g.b1)];
    if (x.length === 0 || y.length === 0) return [g];
    // As many on either side: one belongs to the other. Otherwise only the first and the last are certain.
    const pairs = x.length === y.length ? x.map((k, i): [number, number] => [k, y[i]!]) : [[x[0]!, y[0]!] as [number, number], [x[x.length - 1]!, y[y.length - 1]!] as [number, number]];
    const out: Gap[] = [];
    let [i, j] = [g.a0, g.b0];
    for (const [k, l] of [...pairs, [g.a1, g.b1] as [number, number]]) {
      const last = out[out.length - 1];
      // Gone here and new right behind it: one instead of the other.
      if (last && ((last.a0 === last.a1 && l === j && k > i) || (last.b0 === last.b1 && k === i && l > j)) && last.a1 === i && last.b1 === j) [last.a1, last.b1] = [k, l];
      else if (k > i || l > j) out.push(...trimmed(a, b, { a0: i, a1: k, b0: j, b1: l }));
      [i, j] = [k, l];
    }
    return out;
  });
}

/** 三十日 → 四十五日 is one change, not 三 → 四 and a new 五: a few equal words between two changes belong to them. */
function joined(a: Paper, b: Paper, gaps: Gap[], opens: Opens): Gap[] {
  let list = gaps;
  // Not the last word of one paragraph and the first of the next, nor two cells of a table.
  const divided = (last: Gap, g: Gap): boolean => opens.a.subarray(last.a1, g.a0 + 1).includes(1) || opens.b.subarray(last.b1, g.b0 + 1).includes(1);
  // Two ticked boxes stay two changes.
  const ticks = (g: Gap): boolean => a.tokens.slice(g.a0, g.a1).some((t) => t.kind === "tick") || b.tokens.slice(g.b0, g.b1).some((t) => t.kind === "tick");
  // 3：7 → 7：3 is one change, not a 3 that is gone and a 3 that is new.
  const swap = (x: Gap, y: Gap): boolean => {
    const [gone, come] = x.b0 === x.b1 && y.a0 === y.a1 ? [x, y] : x.a0 === x.a1 && y.b0 === y.b1 ? [y, x] : [];
    return gone !== undefined && gone.a1 > gone.a0 && a.tokens.slice(gone.a0, gone.a1).map((t) => t.key).join("\u0001") === b.tokens.slice(come!.b0, come!.b1).map((t) => t.key).join("\u0001");
  };
  for (let round = 0; round < 4; round++) {
    const out: Gap[] = [];
    for (const g of list) {
      const last = out[out.length - 1];
      if (last && !ticks(last) && !ticks(g) && !divided(last, g)) {
        const between = heavy(a, last.a1, g.a0);
        const own = Math.min(Math.max(heavy(a, last.a0, last.a1), heavy(b, last.b0, last.b1)), Math.max(heavy(a, g.a0, g.a1), heavy(b, g.b0, g.b1)));
        if (between <= own && between <= 5 && (swap(last, g) || !a.tokens.slice(last.a1, g.a0).some((t) => t.kind === "number" && t.key !== "%"))) {
          last.a1 = g.a1;
          last.b1 = g.b1;
          continue;
        }
      }
      out.push({ ...g });
    }
    if (out.length === list.length) return out;
    list = out;
  }
  return list;
}

// Whole values ----------------------------------------------------------------------------------------

interface Value {
  from: number;
  to: number;
  of: "amount" | "date" | "clause";
  /** The same for the same day or amount, however it is written. */
  is: string;
}

/** Days, amounts and the numbers of clauses, as words `from` to before `to`. */
function valuesIn(p: Paper): Value[] {
  const found: Value[] = [];
  let next = 0;
  for (const { line, start } of p.lines) {
    const text = line.text;
    while (next < p.tokens.length && p.tokens[next]!.start < start) next++;
    const add = (s: number, e: number, of: Value["of"], is: string): void => {
      let from = next;
      while (from < p.tokens.length && p.tokens[from]!.end <= start + s) from++;
      let to = from;
      while (to < p.tokens.length && p.tokens[to]!.start < start + e) to++;
      if (to > from && !found.some((f) => f.from < to && from < f.to)) found.push({ from, to, of, is });
    };
    for (const d of findDates(text, { monthPrecision: true, roc: /民國|民国/.test(text) })) add(/[中][華华]$/.test(text.slice(0, d.start)) ? d.start - 2 : d.start, d.end, "date", d.iso);
    for (const m of findMoney(text)) if (m.explicit) add(m.start, m.end, "amount", `${m.currency ?? ""}${m.amount}`);
  }
  // 第[十一]條 → 第[十]條 is another number, not a 一 that is gone.
  for (const [from, to] of clauseNumbers(p)) if (!found.some((f) => f.from < to && from < f.to)) found.push({ from, to, of: "clause", is: p.tokens.slice(from, to).map((t) => t.key).join(" ") });
  return found.sort((x, y) => x.from - y.from);
}

/** Changes grow over the whole day or amount they are in: 2026年1月5日 → 2026年1月15日, not a lonely 5 → 15. */
function whole(a: Paper, gaps: Gap[], values: { a: Value[]; b: Value[] }): Gap[] {
  const out: Gap[] = [];
  gaps.forEach((gap, i) => {
    const g = { ...gap };
    const last = out[out.length - 1];
    const next = gaps[i + 1];
    // Equal words before and after, which can come along on both sides.
    const roomBefore = g.a0 - (last ? last.a1 : 0);
    const roomAfter = (next ? next.a0 : a.tokens.length) - g.a1;
    let [back, on] = [0, 0];
    const look = (list: readonly Value[], from: number, to: number): void => {
      for (const v of list) {
        // A new word right beside a day is not in it.
        const touches = from === to ? v.from < from && from < v.to : v.from < to && from < v.to;
        if (!touches) continue;
        back = Math.max(back, from - v.from);
        on = Math.max(on, v.to - to);
      }
    };
    look(values.a, g.a0, g.a1);
    look(values.b, g.b0, g.b1);
    g.a0 -= Math.min(back, roomBefore);
    g.b0 -= Math.min(back, roomBefore);
    g.a1 += Math.min(on, roomAfter);
    g.b1 += Math.min(on, roomAfter);
    // Two changes in one value are one.
    if (last && back > 0 && back >= roomBefore && inOne(values.a, last.a0, g.a1) && inOne(values.b, last.b0, g.b1)) {
      last.a1 = g.a1;
      last.b1 = g.b1;
    } else out.push(g);
  });
  // Grown over their neighbours: put together.
  return out.reduce<Gap[]>((list, g) => {
    const last = list[list.length - 1];
    if (last && (g.a0 < last.a1 || g.b0 < last.b1)) {
      last.a1 = Math.max(last.a1, g.a1);
      last.b1 = Math.max(last.b1, g.b1);
    } else list.push(g);
    return list;
  }, []);
}
const inOne = (list: readonly Value[], from: number, to: number): boolean => from === to || list.some((v) => v.from <= from && to <= v.to);

/** Written in another way, but the same: 2026/1/5 and 2026年1月5日, "e-mail" and "email", a word cut by a line. */
function isNotation(a: Paper, b: Paper, g: Gap, values: { a: Value[]; b: Value[] }): boolean {
  if (g.a0 === g.a1 || g.b0 === g.b1) return false;
  const squeeze = (p: Paper, from: number, to: number): string => p.tokens.slice(from, to).map((t) => t.key).join("");
  if (squeeze(a, g.a0, g.a1) === squeeze(b, g.b0, g.b1)) return true;
  const only = (list: readonly Value[], from: number, to: number): Value | undefined => list.find((v) => v.from === from && v.to === to);
  const [left, right] = [only(values.a, g.a0, g.a1), only(values.b, g.b0, g.b1)];
  return left !== undefined && right !== undefined && left.of === right.of && left.is === right.is;
}

function sortOf(a: Paper, b: Paper, g: Gap, values: { a: Value[]; b: Value[] }): Change["of"] {
  // The number of a clause that is new or gone says nothing about what it is about.
  const [i, j] = [g.b0 === g.b1 ? behindNumber(a, g.a0) : g.a0, g.a0 === g.a1 ? behindNumber(b, g.b0) : g.b0];
  const mine = [...a.tokens.slice(i < g.a1 ? i : g.a0, g.a1), ...b.tokens.slice(j < g.b1 ? j : g.b0, g.b1)];
  if (mine.length > 24) return "text";
  const has = (of: Value["of"]): boolean => values.a.some((v) => v.of === of && v.from < g.a1 && g.a0 < v.to) || values.b.some((v) => v.of === of && v.from < g.b1 && g.b0 < v.to);
  if (has("amount")) return "amount";
  if (has("date")) return "date";
  if (mine.some((t) => t.kind === "money")) return "amount";
  if (mine.some((t) => t.kind === "number" || (t.kind === "word" && /\d/.test(t.key)))) return "number";
  // 三十日 → 四十五日
  if (mine.length > 0 && mine.every((t) => /^[〇零一二三四五六七八九十百千万亿两壹贰叁肆伍陆柒捌玖拾佰仟]$/.test(t.key))) return "number";
  return mine.length > 0 && mine.every((t) => t.kind === "tick") ? "tick" : "text";
}

/** 第[八]條, [3]. at the beginning of a line. */
function isNumbering(p: Paper, from: number, to: number): boolean {
  if (to <= from) return false;
  let first = from;
  while (first > 0 && from - first < 4 && p.tokens[first - 1]!.at[0]!.line === p.tokens[from]!.at[0]!.line) first--;
  return behindNumber(p, first) >= to;
}

// Moved words -------------------------------------------------------------------------------------------

/** So many words in a row are no accident. */
const ROW = 6;
const LEAST = 14;

/** Taken out here and put in there: one move instead of two changes. A clause takes its number along, whatever that is now. */
function moved(a: Paper, gaps: Gap[], keys: Keys): Gap[] {
  let list = gaps;
  for (let round = 0; round < 40; round++) {
    const found = longest(a, list, keys);
    if (!found) break;
    const { from, to, n, out, into } = found;
    const next: Gap[] = [];
    for (const g of list) {
      if (g !== out && g !== into) {
        next.push(g);
        continue;
      }
      // What is left of a change before and after the words that moved.
      const [cutA, cutB] = [g === out, g === into];
      const before = { a0: g.a0, a1: cutA ? from : cutB ? g.a1 : g.a1, b0: g.b0, b1: cutB ? to : g.b1 };
      const after = { a0: cutA ? from + n : g.a1, a1: g.a1, b0: cutB ? to + n : g.b1, b1: g.b1 };
      if (before.a1 > before.a0 || before.b1 > before.b0) next.push(before);
      // The move is told once, where the words stand now.
      if (cutB) next.push({ a0: from, a1: from + n, b0: to, b1: to + n, kind: "moved" });
      if (after.a1 > after.a0 || after.b1 > after.b0) next.push(after);
    }
    list = next;
  }
  return list;
}

/** The longest row of words that was taken out in one place and put in at another. */
function longest(a: Paper, gaps: readonly Gap[], keys: Keys): { from: number; to: number; n: number; out: Gap; into: Gap } | null {
  const rows = new Map<string, [number, Gap][]>();
  const open = gaps.filter((g) => g.kind !== "moved");
  for (const g of open) {
    for (let i = g.b0; i + ROW <= g.b1; i++) {
      const k = keys.b.slice(i, i + ROW).join("\u0001");
      const known = rows.get(k);
      if (!known) rows.set(k, [[i, g]]);
      else if (known.length < 6) known.push([i, g]);
    }
  }
  let best: { from: number; to: number; n: number; out: Gap; into: Gap } | null = null;
  for (const g of open) {
    for (let i = g.a0; i + ROW <= g.a1; i++) {
      for (const [j, into] of rows.get(keys.a.slice(i, i + ROW).join("\u0001")) ?? []) {
        if (into === g) continue;
        let n = ROW;
        while (i + n < g.a1 && j + n < into.b1 && keys.a[i + n] === keys.b[j + n]) n++;
        if (n > (best?.n ?? 0) && heavy(a, i, i + n) >= LEAST) best = { from: i, to: j, n, out: g, into };
      }
    }
  }
  return best;
}

// One side of a change ----------------------------------------------------------------------------------

const AROUND = 26;

function sideOf(p: Paper, from: number, to: number, opens: Uint8Array): ChangeSide {
  const [first, last] = [p.tokens[from], p.tokens[to - 1]];
  const prev = p.tokens[from - 1];
  // Nothing here: the place between the two words that are neighbours now, or the end of the paragraph before.
  const over = to === from && from > 0 && opens[from] === 1 ? prev!.at[prev!.at.length - 1]! : null;
  const start = to > from ? first!.start : (prev?.end ?? 0) + (over ? over.line.text.trimEnd().length - over.end : 0);
  const end = to > from ? last!.end : start;
  const text = wordsOf(p, from, to);
  const places = to > from ? placesOf(p, from, to) : over && endsRight(over.line) ? [behind(over.line)] : caret(p, from);
  const [low, high] = paragraphAt(p, over ? start - 1 : start, end);
  // From the last full stop on, or so many characters.
  let head = p.text.slice(Math.max(low, start - AROUND), start);
  const said = over ? head.replace(/[。；.;]\s*$/, "") : head;
  const stop = Math.max(...["。", "；", "\n", ". ", "; "].map((s) => (said.lastIndexOf(s) < 0 ? -1 : said.lastIndexOf(s) + s.length)));
  if (stop > 0) head = head.slice(stop);
  else if (start - AROUND > low) head = `…${head.replace(/^[\p{L}\p{N}]+(?=\s)/u, "").trimStart()}`;
  let tail = p.text.slice(end, Math.min(high, end + AROUND));
  // The point behind "3" is no full stop.
  const sign = isNumbering(p, from, to) ? 1 : 0;
  const till = tail.slice(sign).search(/[。；]|[.;](?=\s)/) + sign;
  if (till >= sign) tail = tail.slice(0, till + 1);
  else if (end + AROUND < high) tail = `${tail.replace(/(?<=\s)[\p{L}\p{N}]+$/u, "").trimEnd()}…`;
  return { text, before: head.trimStart(), after: tail, places };
}

/** From where to where the lines around a place are one paragraph (or one row of a table). */
function paragraphAt(p: Paper, start: number, end: number): [number, number] {
  const { lines } = p;
  if (lines.length === 0) return [0, 0];
  const lineOf = (at: number): number => {
    let i = lines.length - 1;
    while (i > 0 && lines[i]!.start > at) i--;
    return i;
  };
  let first = lineOf(start);
  let last = Math.max(first, lineOf(Math.max(start, end - 1)));
  const known = () => lines.slice(first, last + 1).map((l) => l.line);
  const endOf = (i: number) => lines[i]!.start + lines[i]!.line.text.length;
  // No further than the words that are shown.
  while (first > 0 && lines[first]!.start >= start - AROUND && goesOn(lines[first - 1]!.line, lines[first]!.line, known())) first--;
  while (last < lines.length - 1 && endOf(last) <= end + AROUND && goesOn(lines[last]!.line, lines[last + 1]!.line, known())) last++;
  return [lines[first]!.start, endOf(last)];
}

/** As printed, signs included, but without words between them that are no difference (`inPlace`) and stand somewhere else on the page. */
function wordsOf(p: Paper, from: number, to: number): string {
  let out = "";
  for (let i = from; i < to; i++) {
    const t = p.tokens[i]!;
    const last = i > from ? p.tokens[i - 1]! : null;
    const between = last ? p.text.slice(last.end, t.start) : "";
    // 三[月]二日: a word in the middle of them belongs to what is shown.
    const beside = last !== null && last.at[last.at.length - 1]!.line === t.at[0]!.line && between.length <= AROUND / 2;
    out += (!beside && /[\p{L}\p{N}]/u.test(between) ? " " : between) + p.text.slice(t.start, t.end);
  }
  return out;
}

/** A narrow place where words are missing: behind the word before, or in front of the first one. */
function caret(p: Paper, at: number): Place[] {
  const [prev, next] = [at > 0 ? placesOf(p, at - 1, at) : [], at < p.tokens.length ? placesOf(p, at, at + 1) : []];
  const last = prev[prev.length - 1];
  if (last) return [{ page: last.page, box: [last.box[2], last.box[1], Math.min(1, last.box[2] + THIN), last.box[3]] }];
  return next[0] ? [{ page: next[0].page, box: [Math.max(0, next[0].box[0] - THIN), next[0].box[1], next[0].box[0], next[0].box[3]] }] : [];
}
const THIN = 0.004;
/** The end of a whole line, its full stop included. */
const behind = ({ page, box }: Line): Place => ({ page, box: [box![2], box![1], Math.min(1, box![2] + THIN), box![3]] });
const endsRight = ({ box, text }: Line): boolean => box !== undefined && !RIGHT_TO_LEFT.test(text) && !(text.length > 1 && box[2] - box[0] < 0.6 * (box[3] - box[1]));

// Stamps ------------------------------------------------------------------------------------------------

/** Seals that only one of the papers has. The same place counts, not what the reader made of the words around the edge. */
function stamps(a: Paper, b: Paper, beside: ReadonlyMap<number, number>): Pick<Change, "kind" | "a" | "b">[] {
  const middle = (l: Line): [number, number] => (l.box ? [(l.box[0] + l.box[2]) / 2, (l.box[1] + l.box[3]) / 2] : [0.5, 0.5]);
  const left = new Set(b.stamps);
  const out: Pick<Change, "kind" | "a" | "b">[] = [];
  const back = new Map([...beside].map(([x, y]) => [y, x]));
  const side = (l: Line): ChangeSide => ({ text: l.text.trim(), before: "", after: "", places: l.box ? [{ page: l.page, box: l.box }] : [] });
  // Where it would be on the other paper.
  const none = (l: Line, page: number | undefined): ChangeSide => ({ text: "", before: "", after: "", places: l.box && page !== undefined ? [{ page, box: l.box }] : [] });
  for (const s of a.stamps) {
    const [x, y] = middle(s);
    const twin = [...left].find((l) => l.page === (beside.get(s.page) ?? s.page) && Math.abs(middle(l)[0] - x) < 0.12 && Math.abs(middle(l)[1] - y) < 0.09);
    if (twin) left.delete(twin);
    else out.push({ kind: "removed", a: side(s), b: none(s, beside.get(s.page)) });
  }
  for (const s of left) out.push({ kind: "added", a: none(s, back.get(s.page)), b: side(s) });
  // A red spot nobody can read is not worth a word.
  return out.filter((c) => (c.a.text + c.b.text).replace(/[^\p{L}\p{N}]/gu, "").length >= 2);
}

// Doubt -------------------------------------------------------------------------------------------------

/** Below this the reader was guessing. */
const UNSURE = 0.72;

function isDoubtful(a: Paper, b: Paper, g: Gap, o: CompareOptions): boolean {
  if (o.exact?.a && o.exact.b) return false;
  const least = Math.min(o.exact?.a ? 1 : sureness(a, g.a0, g.a1), o.exact?.b ? 1 : sureness(b, g.b0, g.b1));
  const size = Math.max(g.a1 - g.a0, g.b1 - g.b0);
  if (size > 6) return false;
  if (least < UNSURE) return true;
  // The sign of a box is easily overlooked by the reader; a box that is ticked here and empty there is not.
  const onlyTicks = [...a.tokens.slice(g.a0, g.a1), ...b.tokens.slice(g.b0, g.b1)].every((t) => t.kind === "tick");
  if (onlyTicks && (g.a0 === g.a1 || g.b0 === g.b1)) return !(g.a0 === g.a1 ? o.exact?.a : o.exact?.b);
  const said = (p: Paper, from: number, to: number): string => fold1to1(p.tokens.slice(from, to).map((t) => t.key).join(""));
  const [x, y] = [said(a, g.a0, g.a1), said(b, g.b0, g.b1)];
  if (x && y) return looksAlike(x, y);
  // One stroke more: a line of a table, a speck.
  return /^[1il|\-_.一丨丶]$/.test(x || y);
}

// Pages -------------------------------------------------------------------------------------------------

function pagesBeside(a: Paper, b: Paper, same: readonly Match[]): Map<number, number> {
  const count = new Map<number, Map<number, number>>();
  for (const m of same) {
    for (let i = 0; i < m.n; i++) {
      const x = a.tokens[m.a + i]!.at[0]!.line.page;
      const y = b.tokens[m.b + i]!.at[0]!.line.page;
      const row = count.get(x) ?? new Map<number, number>();
      row.set(y, (row.get(y) ?? 0) + 1);
      count.set(x, row);
    }
  }
  return new Map([...count].map(([x, row]) => [x, [...row].reduce((p, q) => (q[1] > p[1] ? q : p))[0]]));
}

/** Words looked at on each page: more don't make it truer. */
const DOTS = 240;

function fitsOf(a: Paper, b: Paper, same: readonly Match[], beside: ReadonlyMap<number, number>): Fit[] {
  const by = new Map<number, [number, number][]>();
  for (const m of same) {
    for (let i = 0; i < m.n; i++) {
      const [x, y] = [a.tokens[m.a + i]!.at[0]!.line.page, b.tokens[m.b + i]!.at[0]!.line.page];
      if (beside.get(x) !== y) continue;
      const row = by.get(x);
      if (row) row.push([m.a + i, m.b + i]);
      else by.set(x, [[m.a + i, m.b + i]]);
    }
  }
  return [...by].flatMap(([page, all]): Fit[] => {
    const step = Math.max(1, Math.floor(all.length / DOTS));
    const dots = all.filter((_, i) => i % step === 0).flatMap(([i, j]) => {
      const [p, q] = [placesOf(a, i, i + 1)[0], placesOf(b, j, j + 1)[0]];
      return p && q ? [{ p: p.box, q: q.box }] : [];
    });
    const along = (k: 0 | 1): [number, number] | null => straight(dots.map((d) => [(d.p[k] + d.p[k + 2]!) / 2, (d.q[k] + d.q[k + 2]!) / 2]));
    const [x, y] = [along(0), along(1)];
    return x && y ? [{ a: page, b: beside.get(page)!, x, y }] : [];
  });
}

/** The straight line that most of the pairs lie on; words taken for others lie far from it and don't count. */
function straight(pairs: readonly (readonly [number, number])[]): [number, number] | null {
  if (pairs.length < 6) return null;
  const middle = (v: number[]): number => v.sort((x, y) => x - y)[v.length >> 1]!;
  const row = [...pairs].sort((p, q) => p[0] - q[0]);
  const half = row.length >> 1;
  const slopes = row.slice(half).flatMap((q, i) => (q[0] - row[i]![0] > 0.08 ? [(q[1] - row[i]![1]) / (q[0] - row[i]![0])] : []));
  // All in one row or column: how large the page is can't be told from that.
  const tellsSize = slopes.length >= 4;
  let k = tellsSize ? middle(slopes) : 1;
  let d = middle(pairs.map(([x, y]) => y - k * x));
  for (let round = 0; round < 3; round++) {
    const off = pairs.map(([x, y]) => Math.abs(y - k * x - d));
    const limit = Math.max(0.003, 2.5 * middle([...off]));
    const near = pairs.filter((_, i) => off[i]! <= limit);
    const [mx, my] = [0, 1].map((n) => near.reduce((sum, p) => sum + p[n]!, 0) / near.length) as [number, number];
    const wide = near.reduce((sum, p) => sum + (p[0] - mx) ** 2, 0);
    if (tellsSize && wide / near.length > 0.0009) k = near.reduce((sum, p) => sum + (p[0] - mx) * (p[1] - my), 0) / wide;
    d = my - k * mx;
  }
  return k > 0.5 && k < 2 ? [k, d] : null;
}
