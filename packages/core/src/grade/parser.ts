/**
 * Maths tokens → expression trees. A worksheet line holds several exercises next to each other, so
 * the parser reads one exercise as far as the grammar goes and says where the next one may start.
 */
import { addV, constant, divV, mulV, negV, powV, sqrtV, subV, unknown, type Value } from "./algebra.ts";
import type { Op, Rel, Tok } from "./lexer.ts";
import { rat, type Rat } from "./rational.ts";
import { dimEq, type Unit } from "./units.ts";

/** A token that knows its row. All indexes in the tree refer to one array for the whole page. */
export interface GTok extends Tok {
  row: number;
}

export type Node =
  | { t: "num"; i: number }
  | { t: "var"; i: number }
  /** An empty place; −1 when OCR lost it ("3 × = 12"). */
  | { t: "blank"; i: number }
  /** 3 m 20 cm; `per` is the unit after a slash (60 km/h). */
  | { t: "qty"; parts: { x: Node; u: number; per?: number }[] }
  | { t: "bin"; op: Op; l: Node; r: Node; i: number }
  | { t: "neg"; x: Node }
  /** ±3 */
  | { t: "pm"; x: Node }
  | { t: "pow"; x: Node; i: number }
  | { t: "sqrt"; x: Node }
  | { t: "pct"; x: Node }
  | { t: "paren"; x: Node; a: number; b: number };

export interface Member {
  /** null: nothing was written here. */
  node: Node | null;
  /** Token range [a, b). */
  a: number;
  b: number;
  /** How many + − × ÷ it contains. */
  ops: number;
  /** Index of the …… and what follows it (null: nothing). */
  remAt?: number;
  rem?: Node | null;
}

export interface Parsed {
  /** The printed number: "3", "(2)". */
  number?: string;
  /** Token range without the printed number. */
  a: number;
  b: number;
  members: Member[];
  /** `rels[k]` stands between member k and k + 1. */
  rels: { rel: Rel; i: number }[];
  /** Index of the empty circle or box between the first two members: 3/4 ○ 2/3, 8 ○ 2 = 4. */
  circle?: number;
}

const startsOperand = (t: Tok | undefined): boolean => !!t && (t.k === "num" || t.k === "lp" || t.k === "blank" || t.k === "var" || t.k === "sqrt");

function smallerUnit(big: Unit[], small: Unit[]): boolean {
  return big.some((a) => small.some((b) => dimEq(a.dim, b.dim) && b.factor.n * a.factor.d < a.factor.n * b.factor.d));
}

export class Parser {
  private i = 0;
  private from = 0;
  private to = 0;
  private ops = 0;
  private inAnswer = false;
  private readonly t: readonly GTok[];

  constructor(tokens: readonly GTok[]) {
    this.t = tokens;
  }

  private at(i: number): GTok | undefined {
    return i >= this.from && i < this.to ? this.t[i] : undefined;
  }

  /** The first exercise in [from, to), or null. */
  next(from: number, to: number): Parsed | null {
    this.from = from;
    this.to = to;
    for (let s = from; s < to; s++) {
      const p = this.tryAt(s);
      if (p) return p;
    }
    return null;
  }

  /** "(2)", "3)", "4.", "5、", ① in front of an exercise. */
  private prefix(i: number): { number: string; end: number; style: string; value: number } | null {
    const a = this.at(i);
    if (!a) return null;
    const small = (t: Tok | undefined): boolean => t?.k === "num" && t.form === "int" && t.text.length <= 2 && t.v!.n > 0n;
    const starts = (k: number): boolean => {
      const n = this.at(k);
      return startsOperand(n) || (n?.k === "op" && (this.at(k + 1)?.gap === 0 || n.op !== "-") && startsOperand(this.at(k + 1)));
    };
    if (a.k === "no") return { number: a.text, end: i + 1, style: "o", value: Number(a.text) };
    const b = this.at(i + 1);
    const c = this.at(i + 2);
    if (a.k === "lp" && small(b) && c?.k === "rp") {
      const n = this.at(i + 3);
      // "(3) + 5" is a sum; "(3) -5 + 8" is number 3.
      const sum = n?.k === "op" && !(n.op === "-" && n.gap > 0 && this.at(i + 4)?.gap === 0);
      if (!sum && starts(i + 3)) return { number: `(${b!.text})`, end: i + 3, style: "()", value: Number(b!.text) };
      return null;
    }
    // "(2 637 − 58 =": the closing bracket was lost; two numbers side by side are no sum.
    if (a.k === "lp" && small(b) && b!.gap === 0 && c?.k === "num" && c.gap > 0) {
      let depth = 1;
      for (let k = i + 1; this.at(k) && depth > 0; k++) {
        if (this.at(k)!.k === "lp") depth++;
        else if (this.at(k)!.k === "rp") depth--;
        else if (this.at(k)!.k === "rel") break;
      }
      if (depth > 0) return { number: `(${b!.text})`, end: i + 2, style: "()", value: Number(b!.text) };
    }
    if (!small(a)) return null;
    if (b?.k === "rp" && starts(i + 2)) return { number: a.text, end: i + 2, style: ")", value: Number(a.text) };
    // "7 13 ÷ 3 =": bracket or point lost. Two whole numbers side by side mean nothing else.
    if (b?.k === "num" && b.form !== "mixed" && b.gap > 0 && c?.k === "op" && startsOperand(this.at(i + 3))) return { number: a.text, end: i + 1, style: " ", value: Number(a.text) };
    if (((b?.k === "text" && (b.text === "." || b.text === ":" || b.text === "。")) || (b?.k === "comma" && b.text === "、")) && b.gap === 0 && starts(i + 2)) {
      return { number: a.text, end: i + 2, style: b.text, value: Number(a.text) };
    }
    return null;
  }

  private tryAt(s: number): Parsed | null {
    this.i = s;
    const pre = this.prefix(s);
    if (pre) this.i = pre.end;
    const a = this.i;
    const first = this.at(a);
    if (!first) return null;
    const members: Member[] = [];
    const rels: Parsed["rels"] = [];
    let circle: number | undefined;
    if (first.k === "rel") {
      // "= 100 + 30" on its own row goes on with the row above.
      members.push({ node: null, a, b: a, ops: 0 });
    } else if (first.k === "op" && first.op !== "-" && first.text !== "±") {
      // "+ 7 = 15", "× 5 = 40": the empty place in front left no trace.
      if (!startsOperand(this.at(a + 1))) return null;
      const m = this.member(false, { t: "blank", i: -1 });
      if (!m.node || this.at(this.i)?.k !== "rel") return null;
      members.push(m);
    } else {
      const m = this.member(false);
      if (!m.node) return null;
      members.push(m);
      const c = this.at(this.i);
      if (c?.k === "blank" && startsOperand(this.at(this.i + 1))) {
        const save = this.i;
        this.i++;
        const right = this.member(false);
        if (right.node) {
          circle = save;
          members.push(right);
        } else this.i = save;
      }
    }
    while (this.at(this.i)?.k === "rel") {
      rels.push({ rel: this.at(this.i)!.rel!, i: this.i });
      this.i++;
      const nextNo = this.prefix(this.i);
      const wide = this.at(this.i)?.gap === 2;
      const counts = !!pre && nextNo?.value === pre.value + 1;
      if (nextNo && (nextNo.style === " " ? wide && counts : nextNo.style === "o" || nextNo.style === ")" || wide || (counts && nextNo.style === pre.style))) {
        members.push({ node: null, a: this.i, b: this.i, ops: 0 });
        break;
      }
      const m = this.member(true);
      members.push(m);
      if (!m.node) break;
    }
    if (rels.length === 0 && circle === undefined && members[0]!.ops === 0) return null;
    return { ...(pre ? { number: pre.number } : {}), a, b: this.i, members, rels, ...(circle !== undefined ? { circle } : {}) };
  }

  private member(inAnswer: boolean, lost?: Node): Member {
    const a = this.i;
    this.ops = 0;
    this.inAnswer = inAnswer;
    const node = this.sum(lost);
    const m: Member = { node, a, b: this.i, ops: this.ops };
    if (node && this.at(this.i)?.k === "rem") {
      m.remAt = this.i;
      this.i++;
      // "4……      8) 342 ÷ 9": what follows is the next exercise, not the remainder.
      m.rem = this.at(this.i)?.gap === 2 && this.prefix(this.i) ? null : this.primary();
      m.b = this.i;
    }
    return m;
  }

  private sum(lost?: Node): Node | null {
    const op0 = lost ? this.at(this.i) : undefined;
    let left = lost && (op0!.op === "+" || op0!.op === "-") ? lost : this.product(lost);
    if (!left) return null;
    for (;;) {
      const op = this.at(this.i);
      if (op?.k !== "op" || (op.op !== "+" && op.op !== "-") || op.text === "±") break;
      // "= 83      -2 + 6 =": a wide gap, then a minus that belongs to its number.
      if (this.inAnswer && op.gap === 2 && this.at(this.i + 1)?.gap === 0) break;
      const save = this.i;
      this.i++;
      let right = this.product();
      if (!right && this.at(this.i)?.k === "rel") right = { t: "blank", i: -1 };
      if (!right) {
        this.i = save;
        break;
      }
      left = { t: "bin", op: op.op, l: left, r: right, i: save };
      this.ops++;
    }
    return left;
  }

  private product(lost?: Node): Node | null {
    let left = lost ?? this.unary();
    if (!left) return null;
    for (;;) {
      const op = this.at(this.i);
      if (op?.k === "op" && (op.op === "*" || op.op === "/")) {
        const save = this.i;
        this.i++;
        let right = this.unary();
        if (!right && this.at(this.i)?.k === "rel") right = { t: "blank", i: -1 };
        if (!right) {
          this.i = save;
          break;
        }
        left = { t: "bin", op: op.op, l: left, r: right, i: save };
        this.ops++;
        continue;
      }
      // 3x, 2(x + 1), (x + 1)(x − 2), 2√9: written without a sign, and without a space.
      if (op && op.gap === 0 && left.t !== "qty" && (op.k === "var" || op.k === "sqrt" || op.k === "lp")) {
        const bareNumber = op.k === "lp" && this.at(this.i + 1)?.k === "num" && this.at(this.i + 2)?.k === "rp";
        if (!bareNumber && !(left.t === "blank")) {
          const save = this.i;
          const right = this.primary();
          if (right) {
            left = { t: "bin", op: "*", l: left, r: right, i: save };
            this.ops++;
            continue;
          }
          this.i = save;
        }
      }
      break;
    }
    return left;
  }

  private unary(): Node | null {
    const op = this.at(this.i);
    if (op?.k === "op" && (op.op === "-" || op.op === "+")) {
      const save = this.i;
      this.i++;
      // 5 × −3, but not "× +−3": two signs in a row are specks or misread.
      if (this.at(this.i)?.k === "op") {
        this.i = save;
        return null;
      }
      const x = this.unary();
      if (!x) {
        this.i = save;
        return null;
      }
      return op.text === "±" ? { t: "pm", x } : op.op === "-" ? { t: "neg", x } : x;
    }
    return this.primary();
  }

  private primary(): Node | null {
    const start = this.i;
    const tok = this.at(start);
    if (!tok) return null;
    let node: Node;
    switch (tok.k) {
      case "num":
      case "var":
      case "blank":
        node = { t: tok.k, i: start };
        this.i++;
        break;
      case "sqrt": {
        this.i++;
        const x = this.primary();
        if (!x) {
          this.i = start;
          return null;
        }
        node = { t: "sqrt", x };
        break;
      }
      case "lp": {
        this.i++;
        const wasAnswer = this.inAnswer;
        this.inAnswer = false;
        const x = this.sum();
        this.inAnswer = wasAnswer;
        if (!x || this.at(this.i)?.k !== "rp") {
          this.i = start;
          return null;
        }
        this.i++;
        node = { t: "paren", x, a: start, b: this.i };
        break;
      }
      default:
        return null;
    }
    node = this.units(node);
    for (;;) {
      const n = this.at(this.i);
      if (n?.k === "pct") node = { t: "pct", x: node };
      else if (n?.k === "pow") node = { t: "pow", x: node, i: this.i };
      else if (n?.k !== "label") break;
      this.i++;
    }
    return node;
  }

  /** The unit after a number, and further smaller parts: 3 m 20 cm, 2 小時 30 分. */
  private units(x: Node): Node {
    const first = this.at(this.i);
    if (first?.k !== "unit") return x;
    const parts: { x: Node; u: number; per?: number }[] = [];
    const take = (n: Node): void => {
      const part: { x: Node; u: number; per?: number } = { x: n, u: this.i };
      this.i++;
      const slash = this.at(this.i);
      if (slash?.k === "op" && slash.text === "/" && slash.gap === 0 && this.at(this.i + 1)?.k === "unit") {
        part.per = this.i + 1;
        this.i += 2;
      }
      parts.push(part);
    };
    take(x);
    for (;;) {
      const last = this.t[parts[parts.length - 1]!.u]!;
      const n = this.at(this.i);
      const save = this.i;
      if (parts[parts.length - 1]!.per !== undefined) break;
      if (n?.k === "num" || n?.k === "blank") {
        const u = this.at(this.i + 1);
        if (u?.k !== "unit" || !smallerUnit(last.units!, u.units!)) break;
        this.i++;
        take({ t: n.k, i: save });
      } else if (n?.k === "lp" && this.at(this.i + 1)?.k === "num" && this.at(this.i + 2)?.k === "rp") {
        const u = this.at(this.i + 3);
        if (u?.k !== "unit" || !smallerUnit(last.units!, u.units!)) break;
        this.i += 3;
        take({ t: "paren", x: { t: "num", i: save + 1 }, a: save, b: save + 3 });
      } else break;
    }
    return { t: "qty", parts };
  }
}

// ---------------------------------------------------------------------------------------------
// Evaluation
// ---------------------------------------------------------------------------------------------

export interface Env {
  t: readonly GTok[];
  /** Other numbers for some tokens, to try out a misreading. */
  over?: ReadonlyMap<number, Rat>;
  /** What stands in the empty places (default: nothing can be computed). */
  blank?: (i: number) => Value | null;
  /** Another operator for one token, to try out a misreading. */
  op?: { i: number; op: Op };
  unit: (candidates: Unit[]) => Unit;
}

export function evaluate(n: Node, env: Env): Value | null {
  switch (n.t) {
    case "num": {
      const v = env.over?.get(n.i) ?? env.t[n.i]!.v;
      return v ? constant(v) : null;
    }
    case "var":
      return unknown();
    case "blank":
      return env.blank ? env.blank(n.i) : null;
    case "qty": {
      let sum: Value | null = null;
      for (const p of n.parts) {
        const x = evaluate(p.x, env);
        if (!x) return null;
        const u = env.unit(env.t[p.u]!.units!);
        let q = mulV(x, constant(u.factor, u.dim));
        if (q && p.per !== undefined) {
          const per = env.unit(env.t[p.per]!.units!);
          q = divV(q, constant(per.factor, per.dim));
        }
        if (!q) return null;
        sum = sum ? addV(sum, q) : q;
        if (!sum) return null;
      }
      return sum;
    }
    case "bin": {
      const l = evaluate(n.l, env);
      const r = evaluate(n.r, env);
      if (!l || !r) return null;
      const op = env.op?.i === n.i ? env.op.op : n.op;
      return op === "+" ? addV(l, r) : op === "-" ? subV(l, r) : op === "*" ? mulV(l, r) : divV(l, r);
    }
    case "neg": {
      const x = evaluate(n.x, env);
      return x && negV(x);
    }
    case "pm":
      return null;
    case "pow": {
      const x = evaluate(n.x, env);
      return x && powV(x, env.t[n.i]!.v!);
    }
    case "sqrt": {
      const x = evaluate(n.x, env);
      return x && sqrtV(x);
    }
    case "pct": {
      const x = evaluate(n.x, env);
      return x && mulV(x, constant(rat(1n, 100n)));
    }
    case "paren":
      return evaluate(n.x, env);
  }
}

/** Every node of a tree, parents first. */
export function walk(n: Node | null | undefined, fn: (n: Node) => void): void {
  if (!n) return;
  fn(n);
  switch (n.t) {
    case "bin":
      walk(n.l, fn);
      walk(n.r, fn);
      break;
    case "qty":
      for (const p of n.parts) walk(p.x, fn);
      break;
    case "neg":
    case "pm":
    case "pow":
    case "sqrt":
    case "pct":
    case "paren":
      walk(n.x, fn);
      break;
    default:
  }
}

/** The unit a tree is written in, for giving the right answer in the same unit. */
export function unitTokens(n: Node | null | undefined): number[] {
  const out: number[] = [];
  walk(n, (x) => {
    if (x.t === "qty") for (const p of x.parts) out.push(p.u);
  });
  return out;
}
