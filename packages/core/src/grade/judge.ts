/**
 * Right, wrong or unsure: exact arithmetic on what was read. "Wrong" is only said when the reading
 * is good enough; a sum that becomes right with one easily confused digit gets a lower confidence.
 */
import { asConstant, sameRoots, satisfies, solve, unknown, valueAt, type Value } from "./algebra.ts";
import { numberText, type NumForm, type Op, type Rel, type Tok } from "./lexer.ts";
import { MESSAGES, type Lang } from "./messages.ts";
import { evaluate, unitTokens, walk, type Env, type GTok, type Member, type Node, type Parsed } from "./parser.ts";
import { abs, add, cmp, div, eq, floor, fromDecimal, isInt, isZero, mul, ONE, rat, round, sub, terminates, toDecimalText, toFractionText, toMixedText, type Rat } from "./rational.ts";
import type { GradeKind, GradeVerdict } from "./types.ts";
import { dimEq, hasDim, NO_DIM, type Dim, type Unit } from "./units.ts";

export interface Ctx {
  t: readonly GTok[];
  lang: Lang;
  /** "……", " R ", "あまり": as on this page. */
  remMark: string;
  /** Divisions that do not come out even get a remainder (else a decimal). */
  remainders: boolean;
  /** Write 3,5 instead of 3.5. */
  comma: boolean;
  /** OCR confidence of one token; undefined when unknown. */
  conf: (t: GTok) => number | undefined;
  /** The page is a scan: a light sign may be on the paper and still be missing here. */
  drawn: boolean;
}

/** One exercise with the rows that belong to it. */
export interface Work {
  p: Parsed;
  /** Token ranges on the page, first the question. */
  ranges: [number, number][];
  /** Further lines of an equation: 2x = 10, x = 5. */
  steps: Parsed[];
}

export interface Judged {
  kind: GradeKind;
  verdict: GradeVerdict;
  question: string;
  answer: string | null;
  correct?: string;
  explanation?: string;
  confidence: number;
  /** Token range of the answer. */
  at?: [number, number];
  /** What the question comes to and what was written, for weighing other readings. */
  want?: Rat;
  got?: Rat;
}

// ---------------------------------------------------------------------------------------------
// Printing
// ---------------------------------------------------------------------------------------------

const RELS: Record<Rel, string> = { "=": "=", "<": "<", ">": ">", "<=": "≤", ">=": "≥", "!=": "≠", "~": "≈" };
const isCjkText = (s: string): boolean => s.charCodeAt(0) >= 0x2e80;

function numText(t: Tok): string {
  return t.fixed ? numberText(t.v!, t.form!) : t.text;
}

/** Tokens as clean text; tokens inside `hide` ranges become "( )". */
export function print(t: readonly Tok[], a: number, b: number, hide: readonly [number, number][] = []): string {
  let out = "";
  for (let i = a; i < b; i++) {
    const h = hide.find(([x]) => x === i);
    if (h) {
      out += out && !/[\s(]$/.test(out) ? " ( )" : "( )";
      i = h[1] - 1;
      continue;
    }
    const k = t[i]!;
    const prev = i > a ? t[i - 1] : undefined;
    switch (k.k) {
      case "num":
        out += /[\dA-Za-z.%)²³]$/.test(out) ? ` ${numText(k)}` : numText(k);
        break;
      case "op": {
        const unary = !prev || prev.k === "rel" || prev.k === "lp" || prev.k === "op";
        const sign = k.op === "*" ? "×" : k.op === "/" ? (k.ratio ? ":" : k.text === "÷" || k.gap > 0 ? "÷" : "/") : k.text === "±" ? "±" : k.op!;
        out += unary || sign === "/" || sign === ":" ? sign : ` ${sign} `;
        break;
      }
      case "rel":
        out += ` ${RELS[k.rel!]} `;
        break;
      case "rem":
        out += /^[A-Za-z]/.test(k.text) ? ` ${k.text} ` : isCjkText(k.text) && !/[…⋯]/.test(k.text) ? k.text : "……";
        break;
      case "blank":
        out += (out && !/\s$/.test(out) && !/[(/:]$/.test(out) ? " " : "") + (k.shape === "circle" ? "○" : k.shape === "box" ? "□" : "( )");
        break;
      case "unit":
        out += isCjkText(k.text) || k.text === "°" || prev?.text === "/" ? k.text : ` ${k.text}`;
        break;
      case "lp":
        out += prev?.k === "unit" && !isCjkText(prev.text) ? " (" : "(";
        break;
      case "rp":
        out += ")";
        break;
      case "pct":
        out += "%";
        break;
      case "pow":
        out += k.text;
        break;
      case "sqrt":
        out += "√";
        break;
      case "comma":
        out += ", ";
        break;
      default:
        out += k.text;
    }
  }
  return out.replace(/ {2,}/g, " ").trim();
}

interface Style {
  form?: NumForm;
  /** Decimals written. */
  places?: number;
  /** 1,234 */
  grouped?: boolean;
}

function styleOf(t: readonly Tok[], a: number, b: number): Style {
  const s: Style = {};
  const rank: Record<NumForm, number> = { int: 0, dec: 1, frac: 2, mixed: 3 };
  for (let i = a; i < b; i++) {
    const k = t[i]!;
    if (k.k !== "num") continue;
    if (s.form === undefined || rank[k.form!] > rank[s.form]) s.form = k.form!;
    if (k.form === "dec") s.places = Math.max(s.places ?? 0, /[.,·](\d+)$/.exec(k.text)?.[1]?.length ?? 0);
    if (/^\d{1,3}([.,]\d{3})+/.test(k.text)) s.grouped = true;
  }
  return s;
}

class Printer {
  private readonly c: Ctx;
  constructor(c: Ctx) {
    this.c = c;
  }

  num(r: Rat, like: Style, question: Style): string {
    let s: string;
    const form = like.form && like.form !== "int" ? like.form : isInt(r) ? "int" : question.form;
    if (isInt(r)) s = r.n.toString();
    else if (form === "frac") s = toFractionText(r);
    else if (form === "mixed") s = toMixedText(r);
    else if (terminates(r) && toDecimalText(r).replace(/^.*\./, "").length <= 6) s = toDecimalText(r);
    else if (form === "dec") s = `≈${toDecimalText(round(r, Math.max(2, like.places ?? question.places ?? 2)))}`;
    else s = toFractionText(r);
    return this.finish(s, like.grouped || question.grouped);
  }

  /** Plain decimal for explanations: "0.75", "≈0.667". */
  decimal(r: Rat): string {
    const exact = terminates(r) && toDecimalText(r).replace(/^.*\./, "").length <= 4;
    return this.finish(exact ? toDecimalText(r) : `≈${toDecimalText(round(r, 3))}`);
  }

  exact(r: Rat): string {
    return this.finish(isInt(r) || (terminates(r) && toDecimalText(r).length <= 9) ? toDecimalText(r) : toMixedText(r));
  }

  private finish(s: string, grouped?: boolean): string {
    let out = s;
    const dec = this.c.comma ? "," : ".";
    const [int, frac] = out.split(".") as [string, string | undefined];
    const g = grouped && !out.includes("/") ? int.replace(/\B(?=(\d{3})+(?!\d))/g, this.c.comma ? "." : ",") : int;
    out = frac !== undefined ? `${g}${dec}${frac}` : g;
    return out;
  }

  /** A quantity in the units of `units` (token indexes, biggest first). */
  quantity(v: Rat, units: number[], pick: (u: Unit[]) => Unit, like: Style, question: Style): string {
    const parts: string[] = [];
    let rest = v;
    units.forEach((u, k) => {
      const tok = this.c.t[u]!;
      const unit = pick(tok.units!);
      const n = div(rest, unit.factor)!;
      const last = k === units.length - 1;
      const x = last ? n : rat(floor(n));
      if (!last) rest = sub(rest, mul(x, unit.factor));
      const text = this.num(x, last ? like : {}, question);
      parts.push(isCjkText(tok.text) || tok.text === "°" ? `${text}${tok.text}` : `${text} ${tok.text}`);
    });
    return parts.join(parts.some((p) => /[\u2e80-\uffff]$/.test(p)) ? "" : " ");
  }
}

// ---------------------------------------------------------------------------------------------
// Judging
// ---------------------------------------------------------------------------------------------

const DIMLESS: Unit = { id: "", dim: NO_DIM, factor: ONE };

/** 分 is money next to 元 and time next to 秒. */
function unitPicker(t: readonly Tok[], ranges: readonly [number, number][]): (u: Unit[]) => Unit {
  const dims: Dim[] = [];
  for (const [a, b] of ranges) for (let i = a; i < b; i++) if (t[i]!.units?.length === 1) dims.push(t[i]!.units![0]!.dim);
  return (u) => (u.length === 1 ? u[0]! : (u.find((x) => dims.some((d) => dimEq(d, x.dim))) ?? u[0]!));
}

/** Digits that handwriting and OCR mix up. */
const CONFUSED: Record<string, string> = { "0": "689", "1": "74", "2": "73", "3": "85", "4": "91", "5": "36", "6": "058", "7": "129", "8": "360", "9": "470" };

export function variants(t: Tok): Rat[] {
  const out: Rat[] = [];
  const parse = (s: string): Rat | null => {
    const m = /^(\d+)(?:[.,·](\d+))?$/.exec(s);
    if (m) return fromDecimal(m[1]!, m[2]);
    const f = /^(?:(\d+) )?(\d+)\/(\d+)$/.exec(s);
    if (!f || BigInt(f[3]!) === 0n) return null;
    const v = rat(BigInt(f[2]!), BigInt(f[3]!));
    return f[1] ? add(v, rat(BigInt(f[1]))) : v;
  };
  const s = numText(t);
  for (let i = 0; i < s.length; i++) {
    for (const d of CONFUSED[s[i]!] ?? "") {
      const v = parse(s.slice(0, i) + d + s.slice(i + 1));
      if (v) out.push(v);
    }
  }
  // A decimal point that was not seen.
  if (t.form === "int" && s.length >= 2 && s.length <= 6 && /^\d+$/.test(s)) for (let i = 1; i < s.length; i++) out.push(fromDecimal(s.slice(0, i), s.slice(i)));
  return out;
}

/** 3/7 + 1/7 = 4/14: numerators and denominators added, a mistake pupils often make. */
export function addedAcross(t: readonly Tok[]): boolean {
  const f = (x: Tok | undefined): [bigint, bigint] | null => {
    const m = x?.k === "num" ? /^(\d+)\/(\d+)$/.exec(x.text) : null;
    return m ? [BigInt(m[1]!), BigInt(m[2]!)] : null;
  };
  const [a, b, r] = [f(t[0]), f(t[2]), f(t[4])];
  return t.length === 5 && !!a && !!b && !!r && t[1]!.op === "+" && t[3]!.k === "rel" && r[0] === a[0] + b[0] && r[1] === a[1] + b[1];
}

/**
 * "109" where 1098 is right: OCR may have dropped a digit. A missing 0 (300 × 4 = 120) is a mistake
 * pupils really make, so it does not count.
 */
function lostDigit(given: string, right: string): boolean {
  const a = given.replace(/\D/g, "");
  const b = right.replace(/\D/g, "");
  if (a.length < 2 || b.length !== a.length + 1) return false;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  if (b[i] === "0") return false;
  // One more digit may be wrong because the pupil was wrong: 1097 → 109, right is 1098.
  return a.slice(i) === b.slice(i + 1);
}

export function judge(w: Work, c: Ctx): Judged | null {
  const j = new Judge(w, c);
  return j.run();
}

class Judge {
  private readonly w: Work;
  private readonly p: Parsed;
  private readonly c: Ctx;
  private readonly t: readonly GTok[];
  private readonly env: Env;
  private readonly out: Printer;
  private readonly m;
  private readonly nums: number[] = [];

  constructor(w: Work, c: Ctx) {
    this.w = w;
    this.p = w.p;
    this.c = c;
    this.t = c.t;
    this.env = { t: c.t, unit: unitPicker(c.t, w.ranges) };
    this.out = new Printer(c);
    this.m = MESSAGES[c.lang];
    for (const [a, b] of w.ranges) for (let i = a; i < b; i++) if (this.t[i]!.k === "num") this.nums.push(i);
  }

  run(): Judged | null {
    const { p } = this;
    const letters = new Set<string>();
    let blanks = 0;
    for (const m of p.members) {
      for (const n of [m.node, m.rem]) {
        walk(n, (x) => {
          if (x.t === "var") letters.add(this.t[x.i]!.text);
          else if (x.t === "blank") blanks++;
        });
      }
    }
    if (letters.size > 1) return null;
    if (letters.size === 1) return blanks ? null : this.equation([...letters][0]!);
    if (p.circle !== undefined || p.rels.some((r) => r.rel !== "=" && r.rel !== "~")) return this.comparison(blanks);
    if (p.members.some((m) => m.remAt !== undefined)) return this.remainder();
    if (blanks) return this.blank(blanks);
    return this.sum();
  }

  // --- helpers ---------------------------------------------------------------------------------

  private value(n: Node | null | undefined, env: Env = this.env): Rat | null {
    const v = n ? evaluate(n, env) : null;
    return v ? asConstant(v) : null;
  }

  /** `print` over a member. */
  private text(m: Member): string {
    return print(this.t, m.a, m.b);
  }

  /** One doubtful digit is enough to doubt the item. */
  private lowest(a: number, b: number): number | undefined {
    let low: number | undefined;
    for (let i = a; i < b; i++) {
      const x = this.c.conf(this.t[i]!);
      if (x !== undefined && (low === undefined || x < low)) low = x;
    }
    return low;
  }

  private confidence(verdict: GradeVerdict, near = 1): number {
    let v = 0.97;
    let low: number | undefined;
    for (const [a, b] of this.w.ranges) {
      const x = this.lowest(a, b);
      if (x !== undefined && (low === undefined || x < low)) low = x;
      for (let i = a; i < b; i++) if (this.t[i]!.fixed) v *= 0.9;
    }
    if (low !== undefined && low < 0.9) v *= 0.45 + 0.55 * (low / 0.9);
    v *= near;
    if (verdict === "unsure") v = Math.min(v, 0.5);
    return Math.round(v * 100) / 100;
  }

  /** Finish a "wrong": doubtful readings become "unsure". */
  private wrong(j: Omit<Judged, "verdict" | "confidence">, holds: ((env: Env) => boolean) | null): Judged {
    let near = holds ? this.nearMiss(holds, j.at) : 1;
    if (typeof near === "string") return { ...j, verdict: "unsure", confidence: 0.5, explanation: this.m.ifSign(near) };
    if (near === 1 && j.answer && j.correct && lostDigit(j.answer, j.correct)) near = j.at && this.lowest(j.at[0], j.at[1]) !== undefined ? 0.7 : 0.45;
    const confidence = this.confidence("wrong", near);
    const at = j.at ? this.lowest(j.at[0], j.at[1]) : undefined;
    if (confidence < 0.45 || (at !== undefined && at < 0.4)) return { ...j, verdict: "unsure", confidence: Math.min(confidence, 0.5), explanation: this.m.unclear };
    return { ...j, verdict: "wrong", confidence };
  }

  /**
   * Would it be right with one confused digit? Then the confidence is multiplied by the returned
   * factor; handwriting is misread more often than print. A sign when ÷ was read as + or −.
   */
  private nearMiss(holds: (env: Env) => boolean, at: [number, number] | undefined): number | string {
    const written = (i: number): boolean => !!at && i >= at[0] && i < at[1];
    for (const i of [...this.nums].sort((a, b) => Number(written(b)) - Number(written(a)))) {
      for (const v of variants(this.t[i]!)) if (holds({ ...this.env, over: new Map([[i, v]]) })) return written(i) ? 0.75 : 0.88;
    }
    for (const [a, b] of this.w.ranges) {
      for (let i = a; i < b; i++) {
        const t = this.t[i]!;
        if (t.k !== "op" || (t.op !== "+" && t.op !== "-")) continue;
        if (holds({ ...this.env, op: { i, op: "/" as Op } })) return "÷";
      }
    }
    return 1;
  }

  /** Brackets with only a number in them, inside a longer expression: places that were filled in. */
  private slots(): { m: number; a: number; b: number; node: Node }[] {
    const out: { m: number; a: number; b: number; node: Node }[] = [];
    this.p.members.forEach((m, k) => {
      for (const root of [m.node, m.rem]) {
        walk(root, (n) => {
          if (n.t === "paren" && n.x.t === "num" && !(n === m.node && m.rem === undefined)) out.push({ m: k, a: n.a, b: n.b, node: n });
        });
      }
    });
    return out;
  }

  // --- sums ------------------------------------------------------------------------------------

  /** 36 + 47 = 83, also with units, in several steps, or with the answer in the middle. */
  private sum(): Judged | null {
    const { p } = this;
    const ms = p.members;
    if (ms.length < 2) return null;
    const first = ms[0]!;
    const last = ms[ms.length - 1]!;
    if (!first.node) return null;
    const vs = ms.map((m) => (m.node ? evaluate(m.node, this.env) : null));
    const v0 = vs[0];
    if (!v0) return null;
    const r0 = asConstant(v0);
    if (!r0) return null;
    const units = ms.map((m) => unitTokens(m.node));
    const qs = styleOf(this.t, first.a, first.b);

    if (!last.node) {
      // Nothing written after the last "=".
      if (first.ops === 0 && !units[0]!.length) return null;
      const correct = this.correctFor(v0, r0, first, null, qs);
      const text = `${print(this.t, first.a, first.b)} =`;
      const kind: GradeKind = "expression";
      return { kind, verdict: "unsure", question: text, answer: null, ...(correct ? { correct } : {}), confidence: this.confidence("unsure") };
    }
    const rs = vs.map((v) => (v ? asConstant(v) : null));
    if (rs.some((r) => r === null)) return null;

    const slots = this.slots();
    const slot = slots.length === 1 ? slots[0] : undefined;
    const allSlots = slots.length > 1 && slots.every((s) => s.m === ms.length - 1);
    const hasUnits = units.some((u) => u.length > 0);
    const conversion = first.ops === 0 && last.ops === 0;
    if (conversion && !slot && !hasUnits) {
      // 3/4 = 0.75, 25% = 1/4 are exercises; "12 = 12" is not.
      const form = (m: Member): string => {
        let f = "";
        walk(m.node, (n) => (f += n.t === "pct" ? "%" : n.t === "num" ? this.t[n.i]!.form : ""));
        return f;
      };
      if (form(first) === form(last) && !/frac|mixed/.test(form(first))) return null;
      // "6/11 = 9": more likely the rest of something that was not read than an exercise.
      if (/frac|mixed/.test(form(first)) && form(last) === "int" && !isInt(r0)) return { kind: "conversion", verdict: "unsure", question: `${print(this.t, first.a, first.b)} =`, answer: this.text(last), at: [last.a, last.b], explanation: this.m.unclear, confidence: 0.4 };
    }
    const kind: GradeKind = slot && !conversion ? "blank" : conversion ? "conversion" : "expression";

    // What was asked and what was written.
    let question: string;
    let answer: string;
    let at: [number, number];
    if (slot) {
      question = print(this.t, p.a, p.b, [[slot.a, slot.b]]);
      answer = print(this.t, slot.a + 1, slot.b - 1);
      at = [slot.a, slot.b];
    } else if (allSlots) {
      question = print(this.t, p.a, p.b, slots.map((s) => [s.a, s.b] as [number, number]));
      answer = this.text(last).replace(/[()]/g, "");
      at = [last.a, last.b];
    } else {
      question = `${print(this.t, first.a, first.b)} ${RELS[p.rels[0]!.rel]}`;
      answer = this.text(last).replace(/^\((.*)\)$/, "$1");
      at = [last.a, last.b];
    }
    const base: Omit<Judged, "verdict" | "confidence"> & { answer: string; at: [number, number] } = { kind, question, answer, at };

    // Units on both sides must fit; a unit on one side only is a label.
    const dims = vs.map((v) => v!.dim);
    const withDim = dims.filter(hasDim);
    let same = (env: Env): boolean => {
      const x = ms.map((m) => this.value(m.node, env));
      return x.every((v) => v !== null && eq(v, x[0]!));
    };
    if (withDim.length > 0 && withDim.length < dims.length) {
      if (units.some((u) => u.length > 1)) return { ...base, verdict: "unsure", confidence: this.confidence("unsure") };
      const plain: Env = { ...this.env, unit: () => DIMLESS };
      const inner = same;
      same = (env) => inner({ ...env, unit: plain.unit });
      if (same(this.env)) return this.right(base, last, first, rs[rs.length - 1]!);
      const v = this.value(first.node, plain)!;
      const correct = this.out.num(v, styleOf(this.t, last.a, last.b), qs);
      return this.wrong({ ...base, correct: this.withLabel(correct, last), explanation: this.m.isNot(print(this.t, first.a, first.b), correct, answer) }, same);
    }
    if (withDim.length > 1 && withDim.some((d) => !dimEq(d, withDim[0]!))) {
      // 3 cm × 4 cm = 12 cm
      const stripped: Env = { ...this.env, unit: () => DIMLESS };
      if (first.ops === 0) return null;
      const correct = this.correctFor(v0, r0, first, null, qs);
      if (!correct) return null;
      const unitOnly = same(stripped);
      return this.wrong({ ...base, correct, explanation: unitOnly ? this.m.unitWrong(correct.replace(/^[\d.,/ ]+/, "")) : this.m.isNot(print(this.t, first.a, first.b), correct, answer) }, null);
    }

    // Rounded results.
    const lastRel = p.rels[p.rels.length - 1]!.rel;
    const rLast = rs[rs.length - 1]!;
    if (!slot && !hasUnits) Object.assign(base, { want: r0, got: rLast });
    if (lastRel === "~") return this.approx(base, r0, rLast, first, last);

    if (same(this.env)) {
      if (last.ops > 0 && first.ops > 0 && !slot && !this.ratio(last)) {
        const correct = this.correctFor(v0, r0, first, null, qs);
        return { ...base, verdict: "unsure", ...(correct ? { correct } : {}), explanation: this.m.unfinished, confidence: this.confidence("unsure") };
      }
      return this.right(base, last, first, rLast);
    }

    if (slot) {
      const correct = this.solveFor(slot.node, styleOf(this.t, slot.a, slot.b));
      if (!correct) return { ...base, verdict: "unsure", confidence: this.confidence("unsure") };
      const full = question.replace("( )", correct);
      return this.wrong({ ...base, correct, explanation: conversion && !hasUnits ? `${full}` : full.endsWith(".") ? full : this.sentence(full) }, same);
    }

    const ls = styleOf(this.t, last.a, last.b);
    // "10 ÷ 3 = 3.33": not exact, but not a mistake either.
    if (ls.form === "dec" && !eq(r0, rLast) && eq(round(this.inUnit(r0, units[units.length - 1]!), ls.places ?? 2), this.inUnit(rLast, units[units.length - 1]!)) && rs.slice(1, -1).every((r) => eq(r!, r0))) {
      return { ...base, verdict: "unsure", correct: this.correctFor(v0, r0, first, last, qs)!, explanation: this.m.rounded(this.out.exact(this.inUnit(r0, units[units.length - 1]!))), confidence: 0.5 };
    }
    // 17 ÷ 5 = 3
    const d = this.division(first.node);
    if (d && isInt(rLast) && !isInt(r0) && ms.length === 2 && this.c.remainders) {
      const q = rat(floor(r0));
      const r = sub(d.a, mul(q, d.b));
      const correct = this.withLabel(`${this.out.num(q, {}, {})}${this.c.remMark}${this.out.num(r, {}, {})}`, last);
      // "4……3" with faint dots comes out of OCR as "4"; that is no reason for a red mark.
      if (this.c.drawn && eq(q, rLast)) return { ...base, kind: "remainder", verdict: "unsure", correct, explanation: this.m.remainderUnseen(this.out.num(r, {}, {})), confidence: 0.5 };
      return this.wrong({ ...base, kind: "remainder", correct, explanation: eq(q, rLast) ? this.m.remainderMissing(this.out.num(r, {}, {})) : this.m.isNot(print(this.t, first.a, first.b), correct, answer) }, same);
    }
    const correct = this.correctFor(v0, r0, first, last, qs) ?? "";
    // Which step went wrong?
    let explanation: string;
    const bad = rs.findIndex((r, k) => k > 0 && !eq(r!, rs[k - 1]!));
    if (ms.length > 2) explanation = this.m.step(bad);
    else {
      explanation = this.m.isNot(print(this.t, first.a, first.b), correct, answer);
      const hint = addedAcross(this.t.slice(first.a, last.b)) ? this.m.denominators : this.slip(first.node, r0, rLast);
      if (hint) explanation += this.c.lang === "en" ? ` ${hint}` : hint;
    }
    return this.wrong({ ...base, correct, explanation }, same);
  }

  /** 9:12 is a finished answer although there is something to divide in it. */
  private ratio(m: Member): boolean {
    for (let i = m.a; i < m.b; i++) if (this.t[i]!.k === "op" && !this.t[i]!.ratio) return false;
    return true;
  }

  private sentence(s: string): string {
    return this.c.lang === "en" ? `${s}.` : `${s}。`;
  }

  /** Value in the (single) unit of the answer. */
  private inUnit(v: Rat, units: number[]): Rat {
    if (units.length !== 1) return v;
    return div(v, this.env.unit(this.t[units[0]!]!.units!).factor)!;
  }

  private right(base: Omit<Judged, "verdict" | "confidence">, last: Member, first: Member, v: Rat): Judged {
    const n = last.node?.t === "paren" ? last.node.x : last.node;
    const tok = n?.t === "num" ? this.t[n.i]! : undefined;
    let explanation: string | undefined;
    let correct: string | undefined;
    if (tok && (tok.form === "frac" || tok.form === "mixed") && first.ops > 0) {
      const f = /(\d+)\/(\d+)$/.exec(tok.text);
      if (f && BigInt(f[2]!) > 0n) {
        const reduced = rat(BigInt(f[1]!), BigInt(f[2]!));
        if (reduced.d !== BigInt(f[2]!)) {
          correct = isInt(v) ? v.n.toString() : tok.form === "mixed" ? toMixedText(v) : toFractionText(v);
          explanation = this.m.reduce(correct);
        }
      }
    }
    return { ...base, verdict: "right", ...(correct ? { correct } : { ...(base.answer ? { correct: base.answer } : {}) }), ...(explanation ? { explanation } : {}), confidence: this.confidence("right") };
  }

  /** The value of the first member, written like the answer. */
  private correctFor(v: Value, r: Rat, first: Member, last: Member | null, qs: Style): string | null {
    const like = last ? styleOf(this.t, last.a, last.b) : {};
    if (hasDim(v.dim)) {
      const wanted = last ? unitTokens(last.node) : [];
      if (wanted.length && wanted.every((u) => dimEq(this.env.unit(this.t[u]!.units!).dim, v.dim))) return this.out.quantity(r, wanted, this.env.unit, like, qs);
      // No answer yet: the unit of the question, or its square or cube.
      const asked = unitTokens(first.node);
      const fit = asked.filter((u) => dimEq(this.env.unit(this.t[u]!.units!).dim, v.dim));
      if (fit.length) return this.out.quantity(r, [fit[fit.length - 1]!], this.env.unit, like, qs);
      const base = asked[0] !== undefined ? this.t[asked[0]]! : undefined;
      const u = base ? this.env.unit(base.units!) : undefined;
      if (base && u && u.dim[0] === 1 && (v.dim[0] === 2 || v.dim[0] === 3) && v.dim.slice(1).every((x) => x === 0)) {
        const k = v.dim[0];
        const f = k === 2 ? mul(u.factor, u.factor) : mul(u.factor, mul(u.factor, u.factor));
        const n = this.out.num(div(r, f)!, like, qs);
        return isCjkText(base.text) ? `${n}${k === 2 ? "平方" : "立方"}${base.text}` : `${n} ${base.text}${k === 2 ? "²" : "³"}`;
      }
      return null;
    }
    const d = this.division(first.node);
    const wantsRemainder = d && isInt(d.a) && isInt(d.b) && !isInt(r) && this.c.remainders && (!like.form || like.form === "int");
    if (wantsRemainder) {
      const q = rat(floor(r));
      return `${this.out.num(q, {}, {})}${this.c.remMark}${this.out.num(sub(d.a, mul(q, d.b)), {}, {})}`;
    }
    return this.withLabel(this.out.num(r, like, qs), last);
  }

  /** 5 → 5個, as the pupil wrote it. */
  private withLabel(s: string, last: Member | null): string {
    let out = s;
    if (last) for (let i = last.a; i < last.b; i++) if (this.t[i]!.k === "label") out += this.t[i]!.text;
    return out;
  }

  /** a and b when the tree is just a ÷ b. */
  private division(n: Node | null): { a: Rat; b: Rat } | null {
    if (n?.t !== "bin" || n.op !== "/" || this.t[n.i]!.ratio || this.t[n.i]!.text === "/") return null;
    const a = this.value(n.l);
    const b = this.value(n.r);
    return a && b && !isZero(b) && a.n >= 0n && b.n > 0n ? { a, b } : null;
  }

  /** The value a filled-in place should have. */
  private solveFor(slot: Node, like: Style): string | null {
    const { p } = this;
    const swap = (n: Node): Node => {
      if (n === slot) return { t: "blank", i: 0 };
      switch (n.t) {
        case "bin":
          return { ...n, l: swap(n.l), r: swap(n.r) };
        case "qty":
          return { ...n, parts: n.parts.map((x) => ({ ...x, x: swap(x.x) })) };
        case "neg":
        case "pm":
        case "pow":
        case "sqrt":
        case "pct":
        case "paren":
          return { ...n, x: swap(n.x) };
        default:
          return n;
      }
    };
    const env: Env = { ...this.env, blank: () => unknown() };
    const vs = p.members.map((m) => (m.node ? evaluate(swap(m.node), env) : null));
    if (vs.some((v) => !v)) return null;
    const known = vs.findIndex((v) => asConstant(v!) !== null);
    const open = vs.findIndex((v) => asConstant(v!) === null);
    if (open < 0 || known < 0) return null;
    const roots = solve(vs[open]!, vs[known]!);
    if (roots?.kind !== "some") return null;
    const x = roots.roots.find((r) => r.n >= 0n) ?? roots.roots[0];
    return x ? this.out.num(x, like, styleOf(this.t, p.a, p.b)) : null;
  }

  private approx(base: Omit<Judged, "verdict" | "confidence">, r0: Rat, given: Rat, first: Member, last: Member): Judged {
    const ls = styleOf(this.t, last.a, last.b);
    // Rounded to some place: decimals, or tens, hundreds, thousands…
    for (let k = ls.places ?? 0; k >= -8; k--) if (eq(round(r0, k), given)) return { ...base, verdict: "right", correct: base.answer!, confidence: this.confidence("right") };
    // Estimated with rounded numbers: 398 + 203 ≈ 400 + 200.
    const lead = (keep: number): Rat | null => {
      const over = new Map<number, Rat>();
      for (let i = first.a; i < first.b; i++) {
        const v = this.t[i]!.v;
        if (this.t[i]!.k !== "num" || !v || isZero(v)) continue;
        const digits = toDecimalText(floorAbs(v)).length;
        over.set(i, round(v, keep - digits));
      }
      return this.value(first.node, { ...this.env, over });
    };
    for (const keep of [1, 2]) {
      const e = lead(keep);
      if (e && eq(e, given)) return { ...base, verdict: "right", correct: base.answer!, confidence: this.confidence("right") };
    }
    const off = isZero(r0) ? ONE : abs(div(sub(given, r0), r0)!);
    const exact = this.out.exact(r0);
    if (cmp(off, rat(1n, 10n)) <= 0) return { ...base, verdict: "unsure", explanation: this.m.estimate(exact), confidence: this.confidence("unsure") };
    const e = lead(1);
    return this.wrong({ ...base, correct: this.out.exact(e ?? r0), explanation: this.m.estimate(exact) }, null);
  }

  /** A typical slip behind a wrong sum: off by exactly 10, 100… */
  private slip(n: Node | null, right: Rat, given: Rat): string | null {
    if (n?.t !== "bin" || (n.op !== "+" && n.op !== "-") || !isInt(right) || !isInt(given)) return null;
    const diff = given.n - right.n;
    let mag = diff < 0n ? -diff : diff;
    if (mag < 10n) return null;
    while (mag % 10n === 0n) mag /= 10n;
    if (mag !== 1n) return null;
    if (n.op === "+" && diff < 0n) return this.m.carry;
    if (n.op === "-" && diff > 0n) return this.m.borrow;
    return null;
  }

  // --- empty places ----------------------------------------------------------------------------

  private blank(count: number): Judged | null {
    const { p } = this;
    const question = print(this.t, p.a, p.b).replace(/\s*=\s*$/, " =");
    // An empty place that OCR lost altogether has no token to print.
    const lost = p.members.some((m) => {
      let l = false;
      walk(m.node, (n) => (l ||= n.t === "blank" && n.i < 0));
      return l;
    });
    const shown = lost ? this.printLost() : question;
    const base = { kind: "blank" as GradeKind, verdict: "unsure" as GradeVerdict, question: shown, answer: null, confidence: this.confidence("unsure") };
    const env: Env = { ...this.env, blank: () => unknown() };
    const vs = p.members.map((m) => (m.node ? evaluate(m.node, env) : null));
    const units = p.members.some((m) => unitTokens(m.node).length > 0);
    const ops = p.members.reduce((s, m) => s + m.ops, 0);
    if (units && ops === 0) base.kind = "conversion";
    if (count === 1 && p.members.length >= 2) {
      const known = vs.findIndex((v) => v && asConstant(v) !== null);
      const open = vs.findIndex((v) => v && asConstant(v) === null);
      const roots = known >= 0 && open >= 0 ? solve(vs[open]!, vs[known]!) : null;
      const x = roots?.kind === "some" ? (roots.roots.find((r) => r.n >= 0n) ?? roots.roots[0]) : undefined;
      if (!x) return known >= 0 && open >= 0 ? base : null;
      const qs = styleOf(this.t, p.a, p.b);
      // A bare "36 + 47 = ( )" is the plain exercise.
      const whole = p.members[open]!.node?.t === "blank";
      if (whole && ops > 0) {
        base.kind = "expression";
        const f = p.members[known]!;
        const correct = this.correctFor(vs[known]!, asConstant(vs[known]!)!, f, null, qs);
        return { ...base, ...(correct ? { correct } : {}) };
      }
      return { ...base, correct: this.out.num(x, {}, qs) };
    }
    // 320 cm = ( ) m ( ) cm
    if (count > 1 && p.members.length === 2) {
      const [l, r] = p.members as [Member, Member];
      const known = asConstantOf(vs[0]) !== null ? l : asConstantOf(vs[1]) !== null ? r : null;
      const open = known === l ? r : l;
      if (known && open.node?.t === "qty" && open.node.parts.every((x) => x.x.t === "blank")) {
        const v = asConstantOf(known === l ? vs[0] : vs[1])!;
        return { ...base, correct: this.out.quantity(v, open.node.parts.map((x) => x.u), this.env.unit, {}, styleOf(this.t, p.a, p.b)) };
      }
      return base;
    }
    return null;
  }

  private printLost(): string {
    const { p } = this;
    const side = (m: Member): string => {
      const s = print(this.t, m.a, m.b);
      let first = false;
      walk(m.node, (n) => (first ||= n.t === "bin" && n.l.t === "blank" && n.l.i < 0));
      return first ? `( )${s.startsWith(" ") ? "" : " "}${s.replace(/^([+\-×÷])\s*/, "$1 ")}` : `${s} ( )`;
    };
    return p.members
      .map((m) => {
        let l = false;
        walk(m.node, (n) => (l ||= n.t === "blank" && n.i < 0));
        return l ? side(m) : print(this.t, m.a, m.b);
      })
      .join(" = ");
  }

  // --- remainders ------------------------------------------------------------------------------

  private remainder(): Judged | null {
    const { p } = this;
    const first = p.members[0]!;
    const last = p.members[p.members.length - 1]!;
    const d = this.division(first.node);
    if (!d || p.members.length !== 2 || last.remAt === undefined) return null;
    const exact = div(d.a, d.b)!;
    const q = rat(floor(exact));
    const r = sub(d.a, mul(q, d.b));
    const mark = this.c.remMark;
    const n = (x: Rat): string => this.out.num(x, {}, {});
    const correct = isZero(r) ? n(q) : `${n(q)}${mark}${n(r)}`;
    const question = `${print(this.t, first.a, first.b)} =`;
    const given = this.value(last.node);
    const rest = this.value(last.rem);
    const at: [number, number] = [last.a, last.b];
    if (last.node?.t === "blank" || last.rem?.t === "blank" || !last.rem) {
      if (given && !last.rem) {
        // "3 ……" and nothing behind it.
        return { kind: "remainder", question, answer: `${n(given)}${mark}`, verdict: "unsure", correct, explanation: this.m.unfinished, confidence: 0.5, at };
      }
      return { kind: "remainder", question, answer: null, verdict: "unsure", correct, confidence: this.confidence("unsure") };
    }
    if (!given || !rest) return null;
    const answer = `${print(this.t, last.a, last.remAt).replace(/^\((.*)\)$/, "$1")}${mark}${print(this.t, last.remAt + 1, last.b).replace(/^\((.*)\)$/, "$1")}`;
    const base = { kind: "remainder" as GradeKind, question, answer, at };
    const holds = (env: Env): boolean => {
      const a = this.value(first.node!.t === "bin" ? first.node!.l : null, env);
      const b = this.value(first.node!.t === "bin" ? first.node!.r : null, env);
      const x = this.value(last.node, env);
      const y = this.value(last.rem, env);
      return !!a && !!b && !!x && !!y && isInt(x) && y.n >= 0n && cmp(y, b) < 0 && eq(add(mul(x, b), y), a);
    };
    if (holds(this.env)) return { ...base, verdict: "right", correct: answer, confidence: this.confidence("right") };
    let explanation: string;
    if (cmp(rest, d.b) >= 0 && eq(add(mul(given, d.b), rest), d.a)) explanation = this.m.remainderTooBig(n(d.b));
    else if (eq(given, q)) explanation = isZero(r) ? this.m.noRemainder : this.m.onlyRemainderWrong(n(r));
    else explanation = this.m.isNot(print(this.t, first.a, first.b), correct, answer);
    return this.wrong({ ...base, correct, explanation }, holds);
  }

  // --- comparisons -----------------------------------------------------------------------------

  private comparison(blanks: number): Judged | null {
    const { p } = this;
    const [l, r] = p.members as [Member, Member | undefined];
    if (!l.node || !r) return null;
    if (p.circle !== undefined && p.members.length === 3 && p.rels[0]?.rel === "=") return this.missingOperator();
    if (blanks || !r.node) {
      // 8 > ( ): many answers are right.
      if (p.members.length !== 2 || p.rels.length !== 1) return null;
      const known = this.value(l.node) ? l : r.node && this.value(r.node) ? r : null;
      const question = print(this.t, p.a, p.b) + (r.node ? "" : " ( )");
      if (!known) return null;
      const flip: Partial<Record<Rel, Rel>> = { "<": ">", ">": "<", "<=": ">=", ">=": "<=" };
      const rel = p.rels[0]!.rel;
      const sign = RELS[known === r ? rel : (flip[rel] ?? rel)];
      const open = known === l ? r.node : l.node;
      const simple = !open || open.t === "blank";
      return { kind: "comparison", verdict: "unsure", question, answer: null, ...(simple ? { explanation: this.m.anyNumber(sign, this.text(known)) } : {}), confidence: 0.5 };
    }
    const rel = (env: Env, a: Member, b: Member): -1 | 0 | 1 | null => {
      const x = this.value(a.node, env);
      const y = this.value(b.node, env);
      return x && y ? cmp(x, y) : null;
    };
    const values = p.members.map((m) => (m.node ? evaluate(m.node, this.env) : null));
    if (values.some((v) => !v || !dimEq(v.dim, values[0]!.dim))) return null;
    const actual = rel(this.env, l, r);
    if (actual === null) return null;
    const sign = actual < 0 ? "<" : actual > 0 ? ">" : "=";
    if (p.circle !== undefined) {
      return { kind: "comparison", verdict: "unsure", question: `${this.text(l)} ○ ${this.text(r)}`, answer: null, correct: sign, confidence: this.confidence("unsure") };
    }
    const fits = (s: -1 | 0 | 1 | null, k: Rel): boolean => {
      if (s === null) return false;
      return k === "<" ? s < 0 : k === ">" ? s > 0 : k === "<=" ? s <= 0 : k === ">=" ? s >= 0 : k === "!=" ? s !== 0 : s === 0;
    };
    const holds = (env: Env): boolean => p.rels.every((x, k) => !!p.members[k + 1]?.node && fits(rel(env, p.members[k]!, p.members[k + 1]!), x.rel));
    if (p.rels.length > 1) {
      // 1/2 < 2/3 < 3/4
      const question = print(this.t, p.a, p.b);
      const base = { kind: "comparison" as GradeKind, question, answer: p.rels.map((x) => RELS[x.rel]).join(" "), at: [p.a, p.b] as [number, number] };
      if (p.members.some((m) => !m.node)) return null;
      if (holds(this.env)) return { ...base, verdict: "right", confidence: this.confidence("right") };
      const signs = p.rels.map((_, k) => {
        const s = rel(this.env, p.members[k]!, p.members[k + 1]!)!;
        return s < 0 ? "<" : s > 0 ? ">" : "=";
      });
      return this.wrong({ ...base, correct: signs.join(" ") }, null);
    }
    const x = p.rels[0]!;
    const base = { kind: "comparison" as GradeKind, question: `${this.text(l)} ○ ${this.text(r)}`, answer: RELS[x.rel], at: [x.i, x.i + 1] as [number, number] };
    if (holds(this.env)) return { ...base, verdict: "right", correct: RELS[x.rel], confidence: this.confidence("right") };
    const show = (m: Member): string => {
      const v = this.value(m.node)!;
      const u = unitTokens(m.node);
      if (u.length) return this.text(m);
      return m.node!.t === "num" && this.t[m.node!.i]!.form === "int" ? this.text(m) : this.out.decimal(v);
    };
    return this.wrong({ ...base, correct: sign, explanation: this.m.compare(this.text(l), show(l), this.text(r), show(r), sign) }, null);
  }

  /** 8 ○ 2 = 4 */
  private missingOperator(): Judged | null {
    const [l, r, res] = this.p.members as [Member, Member, Member];
    const a = this.value(l.node);
    const b = this.value(r.node);
    const c = this.value(res.node);
    const question = `${this.text(l)} ○ ${this.text(r)} = ${res.node ? this.text(res) : "( )"}`;
    if (!a || !b || !c) return null;
    const ways: string[] = [];
    if (eq(add(a, b), c)) ways.push("+");
    if (eq(sub(a, b), c)) ways.push("-");
    if (eq(mul(a, b), c)) ways.push("×");
    const q = div(a, b);
    if (q && eq(q, c)) ways.push("÷");
    return { kind: "blank", verdict: "unsure", question, answer: null, ...(ways.length ? { correct: ways.join(" / ") } : {}), confidence: 0.5 };
  }

  // --- equations -------------------------------------------------------------------------------

  private equation(name: string): Judged | null {
    const { p, w } = this;
    if (p.members.length !== 2 || p.rels[0]?.rel !== "=" || !p.members[0]!.node || !p.members[1]!.node) return null;
    const side = (q: Parsed): [Value, Value] | null => {
      const l = q.members[0]?.node ? evaluate(q.members[0].node, this.env) : null;
      const r = q.members[1]?.node ? evaluate(q.members[1].node, this.env) : null;
      return l && r ? [l, r] : null;
    };
    const eq0 = side(p);
    if (!eq0) return null;
    const roots = solve(eq0[0], eq0[1]);
    if (!roots || roots.kind === "all") return null;
    const question = print(this.t, p.a, p.b);
    // "x = 7" with nothing before it is an answer, not a question.
    if (this.isolated(p) !== null) return null;
    const x = (r: Rat): string => `${name} = ${this.out.num(r, {}, styleOf(this.t, p.a, p.b))}`;
    const correct = roots.kind === "some" && roots.roots.length ? roots.roots.map(x).join(this.c.lang === "en" ? " or " : " 或 ") : undefined;
    const base = { kind: "equation" as GradeKind, question };
    // The answer is in the last line(s) of the form x = number.
    const given: { v: Rat; from: Parsed; done: boolean }[] = [];
    for (const s of w.steps) {
      const v = this.isolated(s);
      if (v) for (const y of v) given.push({ v: y, from: s, done: s.members[0]!.ops + s.members[1]!.ops === 0 });
    }
    const final = given.length ? given[given.length - 1]! : undefined;
    if (!final) return { ...base, verdict: "unsure", answer: null, ...(correct ? { correct } : roots.kind === "none" ? { explanation: this.m.noSolution } : {}), confidence: this.confidence("unsure") };
    // x = 12 − 5 and then x = 7 is one answer; x1 = 3, x2 = −3 are two.
    const finals = given.filter((g) => g.done);
    const answers = finals.length ? finals.filter((g, i) => finals.findIndex((o) => eq(o.v, g.v)) === i) : [final];
    const at: [number, number] = [answers[0]!.from.a, answers[answers.length - 1]!.from.b];
    const answer = answers.map((a) => x(a.v)).join(this.c.lang === "en" ? " or " : " 或 ");
    if (roots.kind === "none") return this.wrong({ ...base, answer, at, explanation: this.m.noSolution }, null);
    if (roots.irrational) return { ...base, verdict: "unsure", answer, at, confidence: 0.5 };
    const ok = answers.every((a) => satisfies(eq0[0], eq0[1], a.v));
    if (!ok) {
      const bad = answers.find((a) => !satisfies(eq0[0], eq0[1], a.v))!;
      const l = valueAt(eq0[0], bad.v);
      const r = valueAt(eq0[1], bad.v);
      const holds = (env: Env): boolean => {
        const l0 = evaluate(p.members[0]!.node!, env);
        const r0 = evaluate(p.members[1]!.node!, env);
        const f = final.from;
        const rhs = f.members[0]!.node!.t === "var" ? f.members[1]!.node! : f.members[0]!.node!;
        const v = this.value(rhs, env);
        return !!l0 && !!r0 && !!v && satisfies(l0, r0, v);
      };
      return this.wrong({ ...base, answer, at, ...(correct ? { correct } : {}), ...(l && r ? { explanation: this.m.substitute(name, this.out.num(bad.v, {}, {}), this.out.exact(l), this.out.exact(r)) } : {}) }, holds);
    }
    // Right answer: do the lines before it follow?
    const wrongStep = w.steps.findIndex((s) => {
      const sv = side(s);
      const rs = sv ? solve(sv[0], sv[1]) : null;
      if (!rs || this.isolated(s)) return false;
      return !sameRoots(rs, roots);
    });
    if (wrongStep >= 0) return { ...base, verdict: "unsure", answer, at, ...(correct ? { correct } : {}), explanation: this.m.eqStep(wrongStep + 1), confidence: 0.5 };
    if (roots.roots.length > answers.length) {
      const other = roots.roots.find((r) => !answers.some((a) => eq(a.v, r)))!;
      return { ...base, verdict: "unsure", answer, at, ...(correct ? { correct } : {}), explanation: this.m.alsoSolution(x(other)), confidence: 0.5 };
    }
    if (!finals.length) return { ...base, verdict: "unsure", answer: print(this.t, final.from.a, final.from.b), at, ...(correct ? { correct } : {}), explanation: this.m.unfinished, confidence: 0.5 };
    return { ...base, verdict: "right", answer, at, correct: answer, confidence: this.confidence("right") };
  }

  /** The value(s) of "x = 7", "7 = x", "x = ±3"; null for anything else. */
  private isolated(q: Parsed): Rat[] | null {
    return isolatedValues(q, (n) => this.value(n));
  }
}

export function isolatedValues(q: Parsed, value: (n: Node) => Rat | null): Rat[] | null {
  if (q.members.length !== 2 || q.rels[0]?.rel !== "=") return null;
  const [l, r] = q.members.map((m) => m.node) as [Node | null, Node | null];
  const other = l?.t === "var" ? r : r?.t === "var" ? l : null;
  if (!other) return null;
  if (other.t === "pm") {
    const v = value(other.x);
    return v ? [v, { n: -v.n, d: v.d }] : null;
  }
  const v = value(other);
  return v ? [v] : null;
}

const asConstantOf = (v: Value | null | undefined): Rat | null => (v ? asConstant(v) : null);
const floorAbs = (r: Rat): Rat => rat(floor(abs(r)));
