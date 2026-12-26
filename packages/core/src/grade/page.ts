/** One page of a worksheet → exercises: find them, put their rows together, judge them. */
import type { Box, Locale } from "@freedomscan/schema";
import type { TextPage } from "../proof/types.ts";
import { unionBoxes } from "../util/ocr.ts";
import { asConstant, sameRoots, solve } from "./algebra.ts";
import { findColumns } from "./column.ts";
import { addedAcross, isolatedValues, judge, type Ctx, type Judged, type Work } from "./judge.ts";
import { rowBox, rowConfidence, toRows, type Row } from "./layout.ts";
import { lex, type LexOptions, type Tok } from "./lexer.ts";
import { langOf, MESSAGES } from "./messages.ts";
import { alternatives, distance, explainable, possible, readTokens, remainderReading, type Alternative, type Reading, type SwapKey } from "./misread.ts";
import { evaluate, Parser, walk, type GTok, type Node, type Parsed } from "./parser.ts";
import { plainMath } from "./plain.ts";
import { cmp, isInt } from "./rational.ts";
import { lettersAsUnknowns, repair, splitNumbers } from "./repair.ts";
import type { GradeItem } from "./types.ts";

const COMMA_LOCALES = new Set<string>(["de", "fr", "es", "it", "pt"]);

/** Is the comma the decimal sign on this page? */
function decimalComma(text: string, locale?: Locale): boolean {
  const dot = /\d\.\d/.test(text);
  if (locale && COMMA_LOCALES.has(locale)) return !(dot && !/\d,\d/.test(text));
  // "1,5 + 2,5": a comma number in front of a sign. In "=83,52-17" the comma separates.
  return !dot && /(?:^|[\s+\-−×÷*/:(])\d+,\d{1,2}\s*[+\-−×÷*/=]/m.test(text);
}

const DEFAULT_MARK: Partial<Record<Locale, string>> = { "zh-Hant": "……", "zh-Hans": "……", ja: "あまり", ko: "…" };

/** How this page writes remainders. */
function remainderMark(t: readonly Tok[], locale: Locale | undefined, text: string): string {
  const m = t.find((x) => x.k === "rem");
  if (m) return /^[A-Za-z]/.test(m.text) ? ` ${m.text} ` : /[…⋯‥.·•・∙。]/.test(m.text) ? "……" : m.text;
  if (locale && locale !== "en") return DEFAULT_MARK[locale] ?? " R ";
  return /[\u4e00-\u9fff]/.test(text) ? "……" : " R ";
}

interface Found {
  row: number;
  x: number;
  /** A number or fraction by itself in front of the "=": 4/13 = 9/26. */
  bare?: boolean;
  item: Omit<GradeItem, "id">;
}

export interface PageOptions {
  locale?: Locale;
  /** Also return expressions without "=", with their value (for `solveArithmetic`). */
  open?: boolean;
}

export function gradePage(page: TextPage, opts: PageOptions): Omit<GradeItem, "id">[] {
  const source: TextPage = page.lines?.length ? page : { ...page, text: plainMath(page.text) };
  const rows = toRows([source]);
  const text = rows.map((r) => r.text).join("\n");
  const lexOpts: LexOptions = { decimalComma: decimalComma(text, opts.locale) };
  const t = lettersAsUnknowns(rows.flatMap((r, row) => lex(r.text, lexOpts).map((x) => ({ ...x, row }))));
  const run = (tokens: GTok[]): Omit<GradeItem, "id">[] => new Page(page.page, rows, repair(tokens), text, lexOpts, opts).items();
  // "1.36+47=83": the point belongs to the printed number when the numbers count on. A page of
  // decimals can count on by chance (1.5 + 2.3, 2.5 + 1.1), so both ways are tried.
  const split = splitNumbers(t);
  const items = run(split);
  if (split === t) return items;
  const plain = run(t);
  const right = (v: Omit<GradeItem, "id">[]): number => v.filter((x) => x.verdict === "right").length;
  return right(plain) > right(items) ? plain : items;
}

/** Vision only knows 0.3, 0.5 and 1: a class, not a probability. Then it says nothing about a digit. */
function gradedConfidence(rows: readonly Row[]): boolean {
  const seen = new Set<number>();
  for (const r of rows) for (const c of r.chars ?? []) if (c.conf !== undefined) seen.add(Math.round(c.conf * 100));
  return [...seen].some((x) => x !== 30 && x !== 50 && x !== 100);
}

/** An exercise with the tokens it is read from. */
interface Part {
  w: Work;
  c: Ctx;
  plain: Judged | null;
  /** Below 1 when "=" had to be guessed. */
  factor: number;
  alts: Alternative[];
}

class Page {
  private readonly no: number;
  private readonly rows: readonly Row[];
  private readonly t: readonly GTok[];
  private readonly lexOpts: LexOptions;
  private readonly opts: PageOptions;
  private readonly c: Ctx;
  private readonly found: Found[] = [];
  private onlyPlus = false;

  constructor(no: number, rows: readonly Row[], t: readonly GTok[], text: string, lexOpts: LexOptions, opts: PageOptions) {
    this.no = no;
    this.rows = rows;
    this.t = t;
    this.lexOpts = lexOpts;
    this.opts = opts;
    const hasRemainder = t.some((x) => x.k === "rem");
    const partsInAnswers = t.some((x, i) => x.k === "num" && x.form !== "int" && t[i - 1]?.k === "rel");
    const graded = gradedConfidence(rows);
    this.c = {
      t,
      lang: langOf(opts.locale),
      remMark: remainderMark(t, opts.locale, text),
      remainders: hasRemainder || !partsInAnswers,
      comma: lexOpts.decimalComma ?? false,
      conf: (x) => (graded ? rowConfidence(rows[x.row]!, x.s, x.e) : undefined),
      drawn: rows.some((r) => r.chars),
    };
  }

  private add(j: Judged, number: string | undefined, tokens: readonly GTok[], answer: readonly GTok[], bare = false): void {
    const box = boxOf(this.rows, tokens);
    const answerBox = boxOf(this.rows, answer);
    const first = tokens.reduce((p, q) => (q.row < p.row || (q.row === p.row && q.s < p.s) ? q : p));
    this.found.push({
      row: first.row,
      x: box?.[0] ?? first.s,
      ...(bare ? { bare } : {}),
      item: {
        page: this.no,
        ...(box ? { box } : {}),
        ...(answerBox && j.answer !== null ? { answerBox } : {}),
        ...(number ? { number } : {}),
        question: j.question,
        answer: j.answer,
        verdict: j.verdict,
        ...(j.correct !== undefined && j.correct !== "" ? { correct: j.correct } : {}),
        ...(j.explanation ? { explanation: j.explanation } : {}),
        source: "rules",
        confidence: j.confidence,
        subject: "math",
        kind: j.kind,
      },
    });
  }

  /** An item read from its own list of tokens. */
  private addReading(r: Reading, number: string | undefined, factor: number): void {
    const confidence = Math.round(r.j.confidence * factor * 100) / 100;
    const doubtful = r.j.verdict === "wrong" && confidence < 0.45;
    const j: Judged = { ...r.j, confidence, ...(doubtful ? { verdict: "unsure", explanation: MESSAGES[this.c.lang].unclear } : {}) };
    this.add(j, r.p.number ?? number, r.toks.slice(r.p.a, r.p.b), r.j.at ? r.toks.slice(r.j.at[0], r.j.at[1]) : []);
  }

  items(): Omit<GradeItem, "id">[] {
    const { t, rows, c } = this;
    const used = new Set<number>();
    for (const x of findColumns(t, rows, c)) {
      for (const i of x.used) used.add(i);
      this.add(x.judged, x.number, x.used.map((i) => t[i]!), x.answer.map((i) => t[i]!));
    }

    const parser = new Parser(t);
    const frags: Parsed[] = [];
    for (let i = 0; i < t.length; ) {
      if (used.has(i)) {
        i++;
        continue;
      }
      let e = i;
      while (e < t.length && t[e]!.row === t[i]!.row && !used.has(e)) e++;
      let at = i;
      while (at < e) {
        const p = parser.next(at, e);
        if (!p) break;
        frags.push(p);
        at = Math.max(p.b, at + 1);
      }
      i = e;
    }

    const parts: Part[] = [];
    const works = link(frags, c, rows);
    const starts = new Set(frags.map((f) => f.a));
    const regular = works.filter((w) => w.p.rels.length > 0).length;
    for (const w of works) {
      if (w.p.rels.length === 0 && w.p.circle === undefined) {
        const guess = this.lostEquals(w.p, starts);
        if (guess && (guess.r.j.verdict === "right" || guess.sure || (guess.firm && regular >= 3))) {
          parts.push({ w: { p: guess.r.p, ranges: [[guess.r.p.a, guess.r.p.b]], steps: [] }, c: { ...c, t: guess.r.toks }, plain: guess.r.j, factor: guess.r.j.verdict === "right" ? 0.85 : 0.75, alts: [] });
        } else if (this.opts.open) parts.push({ w: closed(w), c, plain: null, factor: 1, alts: [] });
        continue;
      }
      for (const x of splitChains(w, c)) parts.push({ w: x, c, plain: null, factor: 1, alts: [] });
    }
    this.decide(parts);
    this.halves();
    return this.found.sort((a, b) => a.row - b.row || a.x - b.x).map((f) => f.item);
  }

  /**
   * "4/13 = 9/26" on a scan is more likely the second half of "5/13 + 4/13 = 9/26", with the sign
   * between the fractions not recognised, than an exercise of its own. Unless the page is about
   * reducing fractions: then others like it are right.
   */
  private halves(): void {
    const bare = this.found.filter((f) => f.bare);
    if (!this.c.drawn || bare.filter((f) => f.item.verdict === "right").length >= 2) return;
    for (const f of bare) if (f.item.verdict === "wrong") f.item = { ...f.item, verdict: "unsure", explanation: MESSAGES[this.c.lang].unclear, confidence: 0.4 };
  }

  /**
   * "375 + 72 447": OCR lost the "=" (handwriting ran into it), or read it as "−": "62− 330".
   * `sure`: the signs of the item can only be explained this way. `firm`: worth showing when wrong.
   */
  private lostEquals(p: Parsed, starts: ReadonlySet<number>): { r: Reading; sure: boolean; firm: boolean } | null {
    const { t, c } = this;
    const m = p.members[0]!;
    if (!m.node || m.ops === 0) return null;
    const from = p.a;
    const equals = (x: GTok): GTok => ({ k: "rel", rel: "=", text: "=", s: x.e, e: x.e, gap: 1, row: x.row, fixed: true });
    const next = t[p.b];
    if (next && next.k === "num" && next.row === t[p.a]!.row && !starts.has(p.b) && next.gap < 2) {
      const after = t[p.b + 1];
      const printed = after && after.row === next.row && after.gap === 0 && (after.k === "rp" || after.text === "." || after.text === "、" || after.text === ":");
      if (!printed) {
        let e = p.b + 1;
        // 3……2, 5 cm
        while (t[e] && t[e]!.row === next.row && t[e]!.gap < 2 && (t[e]!.k === "rem" || t[e]!.k === "unit" || t[e]!.k === "label" || (t[e]!.k === "num" && t[e - 1]!.k === "rem"))) e++;
        const r = readTokens([...t.slice(from, p.b), equals(t[p.b - 1]!), ...t.slice(p.b, e)], c);
        if (r) return { r: number(r, p), sure: false, firm: m.ops > 0 && e - p.b <= 3 };
      }
    }
    // The last sign is a minus that sits closer to the question than to the answer.
    const z = t[p.b - 1]!;
    const s = t[p.b - 2];
    if (m.ops >= 2 && z.k === "num" && s?.k === "op" && s.op === "-") {
      const r = readTokens([...t.slice(from, p.b - 2), { ...equals(t[p.b - 3]!), s: s.s, e: s.e }, z], c);
      if (r && (r.j.verdict === "right" || (s.gap === 0 && z.gap > 0 && r.j.answer !== null))) return { r: number(r, p), sure: false, firm: true };
    }
    return null;

    function number(r: Reading, q: Parsed): Reading {
      return q.number ? { ...r, p: { ...r.p, number: q.number } } : r;
    }
  }

  /** Judge all parts, let the page vote on misread signs, and keep the best reading of each. */
  private decide(parts: Part[]): void {
    const pro = new Map<SwapKey, number>();
    const con = new Map<SwapKey, number>();
    const count = (m: Map<SwapKey, number>, k: SwapKey): void => void m.set(k, (m.get(k) ?? 0) + 1);
    const tokensOf = (x: Part): GTok[] | null => (x.w.ranges.length === 1 && !x.w.steps.length ? x.c.t.slice(x.w.p.a, x.w.p.b) : null);
    for (const x of parts) {
      x.plain ??= judge(x.w, x.c);
      const toks = tokensOf(x);
      if (!toks) continue;
      if (x.plain?.verdict === "right") {
        for (const k of possible(toks)) count(con, k);
        continue;
      }
      x.alts = alternatives(toks, this.c);
      const seen = new Set<SwapKey>();
      for (const a of x.alts) {
        if (seen.has(a.key) || !(a.certain || (a.key === "x+" ? a.j.verdict === "right" || addedAcross(a.toks) : a.j.verdict === "right" && !explainable(x.plain?.want, x.plain?.got)))) continue;
        seen.add(a.key);
        count(pro, a.key);
      }
    }
    // A page of additions with one lone "X" and no real × anywhere: that X was a + as well.
    const signs = parts.map((x) => x.c.t.slice(x.w.p.a, x.w.p.b).filter((k) => k.k === "op"));
    const additions = signs.filter((v) => v.some((k) => k.op === "+")).length;
    const times = signs.filter((v) => v.some((k) => k.op === "*"));
    this.onlyPlus = additions >= 3 && additions > times.length * 2 && times.every((v) => v.every((k) => k.op !== "*" || k.seen !== undefined));
    const votes = (k: SwapKey): number => pro.get(k) ?? 0;
    const against = (k: SwapKey): number => con.get(k) ?? 0;

    for (const x of parts) {
      const { plain } = x;
      const printed = x.w.p.number;
      if (plain?.verdict !== "right") {
        const other = reread(x.w, x.c, this.rows, this.lexOpts);
        if (other) {
          for (const o of other) this.addReading(o, o.p.number, 0.93);
          continue;
        }
        const alt = this.choose(x, votes, against);
        if (alt) {
          this.addReading(alt.a, printed, alt.factor * x.factor);
          continue;
        }
        const toks = tokensOf(x);
        const rem = toks ? remainderReading(toks, this.c) : null;
        if (rem?.j.verdict === "right") {
          this.addReading(rem, printed, 0.85);
          continue;
        }
      }
      if (!plain) continue;
      const ct = x.c.t;
      const confidence = Math.round(plain.confidence * x.factor * 100) / 100;
      const doubtful = plain.verdict === "wrong" && (confidence < 0.45 || (x.c.drawn && lostDenominator(plain, ct.slice(x.w.p.a, x.w.p.b))));
      this.add({ ...plain, confidence: doubtful ? Math.min(confidence, 0.45) : confidence, ...(doubtful ? { verdict: "unsure", explanation: MESSAGES[this.c.lang].unclear } : {}) }, printed, x.w.ranges.flatMap(([a, b]) => ct.slice(a, b)), plain.at ? ct.slice(plain.at[0], plain.at[1]) : [], isBare(x));
    }

    function isBare(x: Part): boolean {
      const p = x.w.p;
      return p.members.length === 2 && p.members[0]!.ops === 0 && p.rels[0]?.rel === "=" && x.w.steps.length === 0 && !x.c.t.slice(p.a, p.b).some((k) => k.k === "unit" || k.k === "var" || k.k === "blank");
    }
  }

  /** A misread sign that explains the item better than a mistake would. */
  private choose(x: Part, votes: (k: SwapKey) => number, against: (k: SwapKey) => number): { a: Alternative; factor: number } | null {
    const { plain, alts } = x;
    if (!alts.length) return null;
    const best = (v: Alternative[]): Alternative | undefined => [...v].sort((a, b) => votes(b.key) - votes(a.key))[0];
    const good = best(alts.filter((a) => a.j.verdict === "right"));
    if (good) {
      const n = votes(good.key);
      // Pupils do add where they should multiply; only a whole page of it is a misread sign.
      if (good.key === "x+") return (n >= 2 && against(good.key) === 0) || this.onlyPlus ? { a: good, factor: 0.85 } : null;
      if (good.certain || n >= 2) return { a: good, factor: 0.95 };
      return explainable(plain?.want, plain?.got) ? null : { a: good, factor: 0.8 };
    }
    const sure = best(alts.filter((a) => a.certain));
    if (sure) return { a: sure, factor: 0.85 };
    const wrong = best(alts.filter((a) => votes(a.key) >= (a.key === "x+" ? 2 : 1)));
    if (!wrong) return null;
    const alone = against(wrong.key) === 0 && votes(wrong.key) >= 2;
    if (wrong.j.answer === null || !plain || plain.answer === null) return alone ? { a: wrong, factor: 0.85 } : null;
    if (wrong.key === "x+") return alone ? { a: wrong, factor: 0.8 } : null;
    if (explainable(plain.want, plain.got) && !explainable(wrong.j.want, wrong.j.got)) return null;
    const d0 = distance(plain);
    const d1 = distance(wrong.j);
    return d0 && d1 && cmp(d1, d0) < 0 ? { a: wrong, factor: alone ? 0.8 : 0.65 } : null;
  }
}

/** 7/11 + 3/11 = "10": the numerator of the right answer. The line and the 11 below it were not recognised. */
function lostDenominator(j: Judged, toks: readonly GTok[]): boolean {
  if (!j.want || !j.got || isInt(j.want) || !isInt(j.got)) return false;
  const below = new Set<bigint>([j.want.d, ...toks.filter((x) => x.k === "num" && x.v && !isInt(x.v)).map((x) => x.v!.d)]);
  return [...below].some((d) => j.want!.n * d === j.got!.n * j.want!.d);
}

function boxOf(rows: readonly Row[], tokens: readonly GTok[]): Box | undefined {
  return unionBoxes(tokens.map((x) => rowBox(rows[x.row]!, x.s, x.e)));
}

/** An expression without "=" gets one, so that it can be judged as a blank. */
function closed(w: Work): Work {
  const p = w.p;
  return { ...w, p: { ...p, rels: [{ rel: "=", i: p.b }], members: [...p.members, { node: null, a: p.b, b: p.b, ops: 0 }] } };
}

// ---------------------------------------------------------------------------------------------
// Rows that belong together
// ---------------------------------------------------------------------------------------------

interface Place {
  row: number;
  x0: number;
  x1: number;
}

function link(frags: Parsed[], c: Ctx, rows: readonly Row[]): Work[] {
  const { t } = c;
  const drawn = rows.some((r) => r.chars);
  const place = (p: Parsed): Place => {
    const a = t[p.a]!;
    const z = t[p.b - 1]!;
    const b = drawn ? rowBox(rows[a.row]!, a.s, z.e) : undefined;
    return { row: a.row, x0: b?.[0] ?? a.s, x1: b?.[2] ?? z.e };
  };
  const works: (Work & { last: Place; first: Place })[] = [];
  const letter = (p: Parsed): string | null => {
    let v: string | null = null;
    for (const m of p.members) walk(m.node, (n) => n.t === "var" && (v = t[n.i]!.text));
    return v;
  };
  const env = { t, unit: (u: import("./units.ts").Unit[]) => u[0]! };
  const value = (n: Node): ReturnType<typeof asConstant> => {
    const v = evaluate(n, env);
    return v ? asConstant(v) : null;
  };
  /** Is `f` under (or right of) the work, close enough to go on with it? */
  const near = (w: (typeof works)[number], f: Place): number | null => {
    const down = f.row - w.last.row;
    if (down < 0 || down > 2) return null;
    if (down === 0) return f.x0 >= w.last.x1 ? 0.5 : null;
    const over = Math.min(w.first.x1, f.x1) - Math.max(w.first.x0, f.x0);
    const width = Math.max(1e-6, Math.min(w.first.x1 - w.first.x0, f.x1 - f.x0));
    const left = Math.abs(w.first.x0 - f.x0);
    if (over / width < 0.3 && left > width) return null;
    return down + left;
  };
  const nearest = (f: Place, ok: (w: (typeof works)[number]) => boolean): (typeof works)[number] | undefined => {
    let best: (typeof works)[number] | undefined;
    let cost = Infinity;
    for (const w of works) {
      if (!ok(w)) continue;
      const d = near(w, f);
      if (d !== null && d < cost) [best, cost] = [w, d];
    }
    return best;
  };

  for (const f of frags) {
    const at = place(f);
    if (f.members[0]!.node === null) {
      // "= 100 + 30": a further step of the sum above.
      const w = nearest(at, (x) => letter(x.p) === null && x.p.circle === undefined && x.p.rels.every((r) => r.rel === "=" || r.rel === "~") && x.last.row < at.row);
      if (!w || f.members.length < 2) continue;
      const p = w.p;
      if (p.members[p.members.length - 1]!.node === null) {
        p.members.pop();
        p.rels.pop();
      }
      p.members.push(...f.members.slice(1));
      p.rels.push(...f.rels);
      w.ranges.push([f.a, f.b]);
      w.last = at;
      continue;
    }
    const v = letter(f);
    if (v && f.rels.length === 1 && f.rels[0]!.rel === "=" && !f.number) {
      const w = nearest(at, (x) => letter(x.p) === v && x.p.rels.length === 1);
      if (w && isStep(w, f)) {
        w.steps.push(f);
        w.ranges.push([f.a, f.b]);
        w.last = at;
        continue;
      }
    }
    works.push({ p: { ...f, members: [...f.members], rels: [...f.rels] }, ranges: [[f.a, f.b]], steps: [], last: at, first: at });
  }
  return works;

  /** Does `f` go on with the equation, or is it the next exercise? */
  function isStep(w: Work, f: Parsed): boolean {
    const answered = w.steps.some((s) => isolatedValues(s, value));
    if (isolatedValues(f, value)) return true;
    if (answered) return false;
    if (w.p.number) return true;
    const roots = (p: Parsed): ReturnType<typeof solve> => {
      const [l, r] = p.members.map((m) => (m.node ? evaluate(m.node, env) : null));
      return l && r ? solve(l, r) : null;
    };
    const a = roots(w.p);
    const b = roots(f);
    const terms = (p: Parsed): string => t.slice(p.a, p.b).map((x) => x.text).join("");
    const above = w.steps[w.steps.length - 1] ?? w.p;
    const simpler = f.b - f.a < above.b - above.a;
    // x + 5 = 12 → x + 5 − 5 = 12 − 5: longer, but it repeats the line above.
    const repeats = f.b - f.a > above.b - above.a && terms(f).startsWith(terms({ ...above, b: above.members[0]!.b }));
    // Two exercises may have the same solution by chance; a step is simpler as well.
    if (a && b && sameRoots(a, b)) return simpler || repeats;
    // "2x + 5 = 15" and below it "2x = 20": simpler, with the same 2x.
    const head = /\d*[a-z]/i.exec(terms(f))?.[0];
    return simpler && !!head && terms(w.p).includes(head);
  }
}

/**
 * "36+47=      52-17=35": two exercises, the first one left blank. Read as one chain it would be
 * wrong; it is split where a wide gap, or nothing in common, separates the parts.
 */
function splitChains(w: Work, c: Ctx): Work[] {
  const { p } = w;
  if (p.members.length < 3 || w.ranges.length > 1 || w.steps.length || p.circle !== undefined || p.rels.some((r) => r.rel !== "=")) return [w];
  const env = { t: c.t, unit: (u: import("./units.ts").Unit[]) => u[0]! };
  const vs = p.members.map((m) => {
    const v = m.node ? evaluate(m.node, env) : null;
    return v ? asConstant(v) : null;
  });
  const numbers = (k: number): Set<string> => new Set(c.t.slice(p.members[k]!.a, p.members[k]!.b).filter((x) => x.k === "num").map((x) => x.text));
  for (let k = 1; k < p.members.length - 1; k++) {
    const m = p.members[k]!;
    if (!m.node || m.ops === 0 || !vs[k - 1] || !vs[k] || same(vs[k - 1]!, vs[k]!)) continue;
    const wide = c.t[m.a]!.gap === 2;
    const before = numbers(k - 1);
    const shared = [...numbers(k)].some((x) => before.has(x));
    if (!wide && (shared || !vs[k + 1] || !same(vs[k]!, vs[k + 1]!))) continue;
    const head: Parsed = { ...p, b: m.a, members: [...p.members.slice(0, k), { node: null, a: m.a, b: m.a, ops: 0 }], rels: p.rels.slice(0, k) };
    const tail: Parsed = { a: m.a, b: p.b, members: p.members.slice(k), rels: p.rels.slice(k) };
    return [{ p: head, ranges: [[head.a, head.b]], steps: [] }, ...splitChains({ p: tail, ranges: [[tail.a, tail.b]], steps: [] }, c)];
  }
  return [w];
}

const same = (a: { n: bigint; d: bigint }, b: { n: bigint; d: bigint }): boolean => a.n === b.n && a.d === b.d;

// ---------------------------------------------------------------------------------------------
// Another way to read the same characters
// ---------------------------------------------------------------------------------------------

/** When the plain reading is not right: is there another one that is? */
function reread(w: Work, c: Ctx, rows: readonly Row[], lexOpts: LexOptions): Reading[] | null {
  if (w.ranges.length > 1 || w.steps.length) return null;
  const a = c.t[w.p.a];
  const z = c.t[w.p.b - 1];
  if (!a || !z || a.row !== z.row) return null;
  const row = rows[a.row]!;
  const text = row.text.slice(a.s, z.e);
  const tries: { text: string; skip: number; number?: string; opts?: LexOptions; halves?: boolean }[] = [];
  const no = w.p.number ? null : /^\s*(\d{1,2})\s*[.:．：]\s*(?=[\d(（])/.exec(text);
  if (no) tries.push({ text: text.slice(no[0].length), skip: no[0].length, number: no[1]! });
  const tick = /^[√vV]\s*/.exec(text);
  if (tick) tries.push({ text: text.slice(tick[0].length), skip: tick[0].length });
  if (/\d·\d/.test(text)) tries.push({ text, skip: 0, opts: { middotDecimal: true } });
  if (/\d[.,]\d{3}/.test(text)) tries.push({ text, skip: 0, opts: { decimalComma: !lexOpts.decimalComma } });
  if (/\d\s+\d+\/\d/.test(text)) tries.push({ text, skip: 0, halves: true });
  for (const x of tries) {
    let toks: GTok[] = lex(x.text, { ...lexOpts, ...x.opts }).map((k) => ({ ...k, s: k.s + a.s + x.skip, e: k.e + a.s + x.skip, row: a.row }));
    if (x.halves) toks = toks.flatMap((k) => (k.halves ? k.halves.map((h) => ({ ...h, s: h.s + a.s + x.skip, e: h.e + a.s + x.skip, row: a.row })) : [k]));
    const parser = new Parser(toks);
    const ctx: Ctx = { ...c, t: toks };
    const out: Reading[] = [];
    let at = 0;
    let ok = true;
    while (ok && at < toks.length) {
      const p = parser.next(at, toks.length);
      if (!p) break;
      at = Math.max(p.b, at + 1);
      if (!p.rels.length && p.circle === undefined) continue;
      const j = judge({ p, ranges: [[p.a, p.b]], steps: [] }, ctx);
      if (j?.verdict !== "right") ok = false;
      else {
        const number = p.number ?? (out.length === 0 ? (x.number ?? w.p.number) : undefined);
        out.push({ j, p: { ...p, ...(number ? { number } : {}) }, toks });
      }
    }
    if (ok && out.length) return out;
  }
  return null;
}
