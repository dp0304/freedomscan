/**
 * Column sums (竖式): numbers written under each other, with the sign in front of the last one,
 *
 *      345          23            23
 *    + 278        × 45         5)115
 *    -----        ----           10
 *      623         115           ---
 *                  92             15
 *                 1035            15
 *                                 ---
 *                                  0
 *
 * They are found by position and handed to the same judge as "345 + 278 = 623".
 */
import type { Box } from "@freedomscan/schema";
import { judge, type Ctx, type Judged } from "./judge.ts";
import { rowBox, type Row } from "./layout.ts";
import type { Op } from "./lexer.ts";
import { MESSAGES } from "./messages.ts";
import { explainable } from "./misread.ts";
import type { GTok } from "./parser.ts";
import { cmp, div, eq, floor, isInt, isZero, mul, rat, sub, toDecimalText, type Rat } from "./rational.ts";

export interface ColumnItem {
  judged: Judged;
  number?: string;
  /** Tokens on the page that belong to it. */
  used: number[];
  /** Tokens of the answer. */
  answer: number[];
}

interface Cell {
  row: number;
  /** Token range, with sign and printed number. */
  a: number;
  b: number;
  /** Index of the number itself. */
  num: number;
  op?: Op;
  /** For 5)115: index of the divisor. */
  divisor?: number;
  number?: string;
  /** A drawn line. */
  rule?: boolean;
  /** Place among the cells of its row. */
  k: number;
  n: number;
  x0: number;
  x1: number;
  y0: number;
  y1: number;
}

/** What OCR makes of the division bracket. */
const BRACKET = /^[)⟌√厂丨|「⌐Γ\]}]$/;

function cellsOf(t: readonly GTok[], from: number, to: number): Omit<Cell, "x0" | "x1" | "y0" | "y1" | "k" | "n">[] | null {
  const out: Omit<Cell, "x0" | "x1" | "y0" | "y1" | "k" | "n">[] = [];
  let i = from;
  const row = t[from]!.row;
  const plain = (k: number): boolean => k < to && t[k]!.k === "num" && (t[k]!.form === "int" || t[k]!.form === "dec");
  while (i < to) {
    const a = i;
    let number: string | undefined;
    if (t[i]!.k === "no") {
      number = t[i]!.text;
      i++;
    } else if (t[i]!.k === "lp" && plain(i + 1) && t[i + 2]?.k === "rp" && i + 3 < to) {
      number = `(${t[i + 1]!.text})`;
      i += 3;
    }
    if (i >= to) return null;
    const c = t[i]!;
    if (c.k === "blank" && c.shape === "line") {
      out.push({ row, a, b: i + 1, num: -1, rule: true });
      i++;
      continue;
    }
    const sign = signOf(c);
    // "+•451": a speck between the sign and its number.
    if (sign && !plain(i + 1) && plain(i + 2) && /^[•·.・]$/.test(t[i + 1]!.text)) {
      if (out.length > 0 && !out[out.length - 1]!.op && !out[out.length - 1]!.rule) return null;
      out.push({ row, a, b: i + 3, num: i + 2, op: sign, ...(number ? { number } : {}) });
      i += 3;
      continue;
    }
    if (sign && plain(i + 1)) {
      // A sign between two numbers of one row is an ordinary sum.
      if (out.length > 0 && !out[out.length - 1]!.op && !out[out.length - 1]!.rule) return null;
      out.push({ row, a, b: i + 2, num: i + 1, op: sign, ...(number ? { number } : {}) });
      i += 2;
      continue;
    }
    if (c.k === "rel" && c.rel === "=" && plain(i + 1) && out.length === 0 && i + 2 === to) {
      out.push({ row, a, b: i + 2, num: i + 1 });
      i += 2;
      continue;
    }
    if (!plain(i)) return null;
    const bracket = t[i + 1];
    if (bracket && i + 1 < to && plain(i + 2) && BRACKET.test(bracket.text) && bracket.gap <= 1 && t[i + 2]!.gap <= 1) {
      out.push({ row, a, b: i + 3, num: i + 2, divisor: i, ...(number ? { number } : {}) });
      i += 3;
      continue;
    }
    out.push({ row, a, b: i + 1, num: i, ...(number ? { number } : {}) });
    i++;
  }
  return out;
}

/** The sign in front of a number, also as OCR returns it when it stands alone: 一, 十, X, ㄨ. */
function signOf(c: GTok): Op | undefined {
  if (c.k === "op") return c.op;
  if (c.k === "var" || c.k === "text") {
    if (/^[xX×]{1,2}$/.test(c.text)) return "*";
    if (/^[一ㄧー]$/.test(c.text)) return "-";
    if (c.text === "十") return "+";
  }
  return undefined;
}

export function findColumns(t: readonly GTok[], rows: readonly Row[], c: Ctx): ColumnItem[] {
  // A piece of a row between wide gaps counts when it holds nothing but such cells. The sign may
  // stand far left of its number: "X      9".
  const cells: Cell[] = [];
  let i = 0;
  while (i < t.length) {
    let e = i + 1;
    while (e < t.length && t[e]!.row === t[i]!.row && (t[e]!.gap < 2 || (e === i + 1 && signOf(t[i]!) && t[e]!.k === "num"))) e++;
    for (const x of cellsOf(t, i, e) ?? []) {
      const first = t[x.divisor !== undefined ? x.num : x.a]!;
      const last = t[x.b - 1]!;
      const b: Box | undefined = rowBox(rows[x.row]!, first.s, last.e);
      const digits = x.num >= 0 ? t[x.num]! : first;
      const nb = rowBox(rows[x.row]!, digits.s, digits.e);
      cells.push({ ...x, k: 0, n: 0, x0: (nb ?? b)?.[0] ?? digits.s, x1: (b ?? nb)?.[2] ?? last.e, y0: b?.[1] ?? x.row, y1: b?.[3] ?? x.row + 0.8 });
    }
    i = e;
  }
  if (!cells.some((x) => x.op || x.divisor !== undefined)) return [];
  for (const x of cells) {
    const same = cells.filter((y) => y.row === x.row && !y.rule);
    x.k = same.indexOf(x);
    x.n = same.length;
  }
  const drawn = rows.some((r) => r.chars);
  const widths = cells.filter((x) => x.num >= 0).map((x) => (x.x1 - x.x0) / Math.max(1, t[x.num]!.e - t[x.num]!.s)).sort((p, q) => p - q);
  const dw = widths[Math.floor(widths.length / 2)] ?? 1;

  const near = (x: Cell, y: Cell): boolean => {
    if (!drawn) {
      // Text only: OCR and people drop the leading spaces, so the order in the row has to do.
      return x.n === y.n ? x.k === y.k : Math.min(x.x1, y.x1) - Math.max(x.x0, y.x0) > 0;
    }
    const over = Math.min(x.x1, y.x1) - Math.max(x.x0, y.x0);
    return Math.abs(x.x1 - y.x1) < 1.3 * dw || over >= 0.5 * Math.min(x.x1 - x.x0, y.x1 - y.x0);
  };
  const spacing = (up: Cell, down: Cell): number => down.y0 - up.y1;
  /** The next cell above (−1) or below (1); lines are passed over. */
  const neighbour = (x: Cell, dir: 1 | -1, block?: { x0: number; x1: number }): Cell | null => {
    const at: Cell = block ? { ...x, x0: Math.min(x.x0, block.x0), x1: Math.max(x.x1, block.x1) } : x;
    let best: Cell | null = null;
    for (const y of cells) {
      if (y.rule || y === x || (dir === 1 ? y.row <= x.row : y.row >= x.row)) continue;
      if (!near(at, y) && !(block && Math.min(at.x1, y.x1) - Math.max(at.x0, y.x0) > 0)) continue;
      if (!best || (dir === 1 ? y.row < best.row : y.row > best.row)) best = y;
    }
    if (!best) return null;
    if (drawn) {
      const h = Math.max(x.y1 - x.y0, best.y1 - best.y0);
      return (dir === 1 ? spacing(x, best) : spacing(best, x)) <= 1.6 * h ? best : null;
    }
    for (let r = Math.min(x.row, best.row) + 1; r < Math.max(x.row, best.row); r++) if (!cells.some((y) => y.row === r && y.rule)) return null;
    return best;
  };

  const used = new Set<Cell>();
  const out: ColumnItem[] = [];
  const shapes: [Cell, Cell, Cell][] = [];
  const val = (x: Cell): Rat => t[x.num]!.v!;

  /** Build "a + b = r" out of the cells and judge it. */
  const make = (parts: { cell: Cell; tok: number; op?: Op }[], result: { q: Cell; r?: Cell } | null, all: Cell[], explain?: string, factor = 1): void => {
    const toks: GTok[] = [];
    const sign = (op: Op): GTok => ({ k: "op", op, text: op === "*" ? "×" : op === "/" ? "÷" : op, s: 0, e: 0, gap: 1, row: t[parts[0]!.tok]!.row });
    parts.forEach((p, k) => {
      if (k > 0) toks.push(sign(p.op!));
      toks.push({ ...t[p.tok]!, gap: 1 });
    });
    const members = [{ node: tree(parts), a: 0, b: toks.length, ops: parts.length - 1 }];
    const rel = toks.length;
    toks.push({ k: "rel", rel: "=", text: "=", s: 0, e: 0, gap: 1, row: t[parts[0]!.tok]!.row });
    const a = toks.length;
    if (result) {
      toks.push({ ...t[result.q.num]!, gap: 1 });
      const m: { node: { t: "num"; i: number }; a: number; b: number; ops: number; remAt?: number; rem?: { t: "num"; i: number } } = { node: { t: "num", i: a }, a, b: a + 1, ops: 0 };
      if (result.r) {
        toks.push({ k: "rem", text: "……", s: 0, e: 0, gap: 1, row: t[parts[0]!.tok]!.row }, { ...t[result.r.num]!, gap: 1 });
        m.remAt = a + 1;
        m.rem = { t: "num", i: a + 2 };
        m.b = a + 3;
      }
      members.push(m);
    }
    if (!result) members.push({ node: null as never, a, b: a, ops: 0 });
    const blankRow = (x: GTok): boolean => x.e === 0;
    const j = judge({ p: { a: 0, b: toks.length, members, rels: [{ rel: "=", i: rel }] }, ranges: [[0, toks.length]], steps: [] }, { ...c, t: toks, conf: (x) => (blankRow(x) ? undefined : c.conf(x)) });
    if (!j) return;
    for (const x of all) used.add(x);
    const cellTokens = all.flatMap((x) => Array.from({ length: x.b - x.a }, (_, k) => x.a + k));
    // The drawn lines between the numbers belong to it as well.
    const top = Math.min(...all.map((x) => x.row));
    const bottom = Math.max(...all.map((x) => x.row));
    const left = Math.min(...all.map((x) => x.x0));
    const right = Math.max(...all.map((x) => x.x1));
    for (const r of cells) if (r.rule && r.row > top && r.row <= bottom + 1 && (!drawn || (r.x0 < right && r.x1 > left))) cellTokens.push(r.a);
    const number = all.find((x) => x.number)?.number;
    delete j.at;
    out.push({
      judged: { ...j, kind: "column", confidence: Math.round(j.confidence * factor * 100) / 100, ...(explain && j.verdict === "wrong" ? { explanation: explain } : {}) },
      ...(number ? { number } : {}),
      used: cellTokens,
      answer: result ? [result.q.num, ...(result.r ? [result.r.num] : [])] : [],
    });
  };

  const order = [...cells].sort((p, q) => p.row - q.row || p.x0 - q.x0);
  for (const x of order) {
    if (used.has(x)) continue;
    if (x.divisor !== undefined) {
      longDivision(x);
      continue;
    }
    if (!x.op) continue;
    const top = neighbour(x, -1);
    if (!top || top.op || top.divisor !== undefined || (used.has(top) && !out.some((o) => o.answer.includes(top.num)))) continue;
    const parts: { cell: Cell; tok: number; op?: Op }[] = [
      { cell: top, tok: top.num },
      { cell: x, tok: x.num, op: x.op },
    ];
    const all = [top, x];
    let last = x;
    if (x.op === "+" || x.op === "-") {
      for (let n = neighbour(last, 1); n?.op && (n.op === "+" || n.op === "-") && !used.has(n); n = neighbour(last, 1)) {
        parts.push({ cell: n, tok: n.num, op: n.op });
        all.push(n);
        last = n;
      }
    }
    const block = (): { x0: number; x1: number } => ({ x0: Math.min(...all.map((y) => y.x0)), x1: Math.max(...all.map((y) => y.x1)) });
    const total = (ps: typeof parts): Rat | null => {
      let v: Rat | null = t[ps[0]!.tok]!.v!;
      for (const p of ps.slice(1)) {
        const y: Rat = t[p.tok]!.v!;
        if (!v) return null;
        v = p.op === "+" ? add2(v, y) : p.op === "-" ? sub(v, y) : p.op === "*" ? mul(v, y) : div(v, y);
      }
      return v;
    };
    const value = total(parts);
    // Results: one row, or for × with several digits the partial products and their sum.
    const digits = x.op === "*" ? t[x.num]!.text.replace(/[.,]/, "").replace(/0+$/, "").replace(/0/g, "") : "";
    const most = digits.length > 1 ? digits.length + 1 : 1;
    const results: Cell[] = [];
    let from = last;
    while (results.length < most) {
      const n = neighbour(from, 1, block());
      if (!n || used.has(n) || n.divisor !== undefined || (n.op && !(n.op === "+" && most > 1 && results.length > 0))) break;
      // A number with a sign right below it is the top of the next exercise — unless it is the result.
      const below = neighbour(n, 1);
      if (below?.op && !(below.op === "+" && most > 1 && results.length + 1 < most) && !(value && eq(val(n), value))) break;
      results.push(n);
      all.push(n);
      from = n;
      if (most > 1 && results.length === 1 && value && eq(val(n), value)) break;
    }
    // Three and more addends with a single "+" in front of the last one.
    if (x.op === "+" && parts.length === 2 && results.length === 1 && value && !eq(value, val(results[0]!))) {
      const more: Cell[] = [];
      let up = neighbour(top, -1);
      let sum = value;
      while (up && !up.op && !used.has(up) && up.divisor === undefined && more.length < 6) {
        more.unshift(up);
        sum = add2(sum, val(up));
        if (eq(sum, val(results[0]!))) {
          parts.unshift(...more.map((y) => ({ cell: y, tok: y.num })));
          for (const p of parts.slice(1)) p.op = "+";
          all.unshift(...more);
          break;
        }
        up = neighbour(up, -1);
      }
    }
    const result = results[results.length - 1];
    let explain: string | undefined;
    if (result && results.length > 1 && value && !eq(val(result), value)) explain = partialSlip(val(top), t[x.num]!.text, results.slice(0, -1).map(val));
    make(parts, result ? { q: result } : null, all, explain);
    if (result && parts.length === 2 && results.length === 1) shapes.push([top, x, result]);
  }

  // A column whose sign OCR lost, next to complete ones in the same rows: the numbers tell which
  // sign it was.
  for (const [top, mid, res] of shapes) {
    for (const a of cells) {
      if (a.row !== top.row || used.has(a) || a.op || a.rule || a.divisor !== undefined) continue;
      const b = neighbour(a, 1);
      const r = b && neighbour(b, 1);
      if (!b || !r || b.row !== mid.row || r.row !== res.row || b.op || r.op || used.has(b) || used.has(r) || b.divisor !== undefined || r.divisor !== undefined) continue;
      const ways = (["+", "-", "*"] as const).map((op) => ({ op, v: op === "+" ? add2(val(a), val(b)) : op === "-" ? sub(val(a), val(b)) : mul(val(a), val(b)) }));
      const exact = ways.filter((w) => eq(w.v, val(r)));
      const close = ways.filter((w) => explainable(w.v, val(r)));
      const [way] = exact.length === 1 ? exact : exact.length === 0 && close.length === 1 ? close : [];
      if (way) make([{ cell: a, tok: a.num }, { cell: b, tok: b.num, op: way.op }], { q: r }, [a, b, r], undefined, exact.length ? 0.8 : 0.7);
    }
  }

  /** The first partial product that is wrong: 23 × 5 = 115. */
  function partialSlip(a: Rat, multiplier: string, rowsOf: Rat[]): string | undefined {
    const ds = multiplier.replace(/[.,]/, "").split("").reverse();
    const whole = isInt(a) ? a : null;
    if (!whole) return undefined;
    let k = 0;
    for (const d of ds) {
      if (d === "0") continue;
      const given = rowsOf[k++];
      if (!given) return undefined;
      const want = mul(whole, rat(BigInt(d)));
      // The row may carry the zeros of its place: 92 or 920.
      let g = given;
      while (!eq(g, want) && !isZero(g) && isInt(div(g, rat(10n))!)) g = div(g, rat(10n))!;
      if (!eq(g, want)) return MESSAGES[c.lang].isNot(`${toDecimalText(whole)} × ${d}`, toDecimalText(want), toDecimalText(given));
    }
    return undefined;
  }

  function longDivision(x: Cell): void {
    const divisor = t[x.divisor!]!.v!;
    const dividend = val(x);
    if (isZero(divisor)) return;
    const q = neighbour(x, -1);
    const quotient = q && !q.op && q.divisor === undefined && !used.has(q) ? q : null;
    const bracket = t[x.divisor! + 1]!.text;
    const all = [x];
    const steps: Cell[] = [];
    let from = x;
    const block = { x0: x.x0 - dw, x1: x.x1 + dw };
    while (steps.length < 24) {
      const n = neighbour(from, 1, block);
      if (!n || used.has(n) || n.divisor !== undefined || (n.op && n.op !== "-")) break;
      if (drawn && (n.x1 < x.x0 - 0.5 * dw || n.x0 > x.x1 + 3 * dw)) break;
      const below = neighbour(n, 1);
      if (below && (below.divisor !== undefined || (below.op && below.op !== "-"))) break;
      steps.push(n);
      from = n;
    }
    // "5) 115" with nothing above and below is exercise number 5.
    if (!quotient && !steps.length && bracket === ")") return;
    if (quotient) all.unshift(quotient);
    all.push(...steps);
    const parts: { cell: Cell; tok: number; op?: Op }[] = [
      { cell: x, tok: x.num },
      { cell: x, tok: x.divisor!, op: "/" },
    ];
    if (!quotient) {
      make(parts, null, all);
      return;
    }
    const exact = div(dividend, divisor)!;
    const lastStep = steps[steps.length - 1];
    const rest = lastStep && !lastStep.op ? lastStep : undefined;
    const whole = rat(floor(exact));
    const needsRest = eq(val(quotient), whole) ? !eq(whole, exact) : isInt(val(quotient));
    // The number at the bottom is the remainder only when it is smaller than the divisor.
    const r = rest && !isZero(val(rest)) && cmp(val(rest), divisor) < 0 && needsRest ? rest : undefined;
    make(parts, { q: quotient, ...(r ? { r } : {}) }, all);
  }

  return out;
}

const add2 = (a: Rat, b: Rat): Rat => sub(a, { n: -b.n, d: b.d });

type Tree = { t: "num"; i: number } | { t: "bin"; op: Op; l: Tree; r: Tree; i: number };
/** ((a + b) − c): the numbers stand at 0, 2, 4… and the signs between them. */
function tree(parts: { op?: Op }[]): Tree {
  let n: Tree = { t: "num", i: 0 };
  for (let k = 1; k < parts.length; k++) n = { t: "bin", op: parts[k]!.op!, l: n, r: { t: "num", i: 2 * k }, i: 2 * k - 1 };
  return n;
}
