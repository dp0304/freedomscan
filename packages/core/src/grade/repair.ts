/**
 * Mends the token rows of a page before they are parsed: printed numbers that OCR glued to the
 * exercise, digits it pulled apart, brackets it lost. Every mended token is marked `fixed`.
 */
import { lex, type Tok } from "./lexer.ts";
import type { GTok } from "./parser.ts";

/** On a page that says "m = 4", the m in "3m = 12" is an unknown and not a metre. */
export function lettersAsUnknowns(t: GTok[]): GTok[] {
  const names = new Set<string>();
  t.forEach((x, i) => {
    const next = t[i + 1];
    if (next?.k !== "rel" || next.rel !== "=" || next.row !== x.row) return;
    if (x.k === "var") names.add(x.text);
    // "3m=12  m=4" in one row: the second m stands behind a number without belonging to it.
    else if (x.k === "unit" && x.units![0]!.letter && x.gap > 0 && next.gap === 0 && t[i - 1]?.k === "num" && t[i - 2]?.k === "rel" && t[i - 2]!.row === x.row && t[i + 2]?.k === "num") names.add(x.text);
  });
  if (!names.size) return t;
  return t.map((x) => (x.k === "unit" && names.has(x.text) && x.units![0]!.letter ? { ...x, k: "var" as const } : x));
}

/**
 * "1.36+47=83" is exercise 1, not 1.36 + 47, when the rows around it count on: 1. 2. 3.
 * Returns the same array when there is nothing to split.
 */
export function splitNumbers(t: GTok[]): GTok[] {
  const starts: { i: number; n: number; glued: boolean }[] = [];
  t.forEach((x, i) => {
    if (x.k !== "num") return;
    const prev = t[i - 1];
    // At the start of a row, after a wide gap, or after the answer before it: "=245 2.721−79".
    if (prev?.row === x.row && x.gap < 2 && !(x.gap > 0 && (prev.k === "num" || prev.k === "unit" || prev.k === "label" || prev.k === "rp"))) return;
    const glued = /^(\d{1,2})\.\d+$/.exec(x.text);
    if (glued) starts.push({ i, n: Number(glued[1]), glued: true });
    else if (x.form === "int" && x.text.length <= 2 && t[i + 1]?.text === "." && t[i + 1]!.gap === 0) starts.push({ i, n: Number(x.text), glued: false });
  });
  const split = new Set<number>();
  starts.forEach((s, k) => {
    const prev = starts[k - 1];
    const next = starts[k + 1];
    if (s.glued && s.n > 0 && (prev?.n === s.n - 1 || next?.n === s.n + 1)) split.add(s.i);
  });
  if (!split.size) return t;
  return t.flatMap((x, i) => (split.has(i) ? splitAtPoint(x) : [x]));
}

function splitAtPoint(x: GTok): GTok[] {
  const cut = x.text.indexOf(".");
  const [n] = lex(x.text.slice(0, cut));
  const [rest] = lex(x.text.slice(cut + 1));
  if (!n || !rest) return [x];
  return [
    { ...n, s: x.s, e: x.s + cut, gap: x.gap, row: x.row },
    { k: "text", text: ".", s: x.s + cut, e: x.s + cut + 1, gap: 0, row: x.row },
    { ...rest, s: x.s + cut + 1, e: x.e, gap: 1, row: x.row },
  ];
}

const isNum = (x: Tok | undefined): boolean => x?.k === "num";
const operandEnd = (x: Tok | undefined): boolean => !!x && (x.k === "num" || x.k === "rp" || x.k === "blank" || x.k === "var" || x.k === "unit" || x.k === "pct");
const mark = (like: GTok, k: "lp" | "rp", at: number, gap: 0 | 1 | 2 = 0): GTok => ({ k, text: k === "lp" ? "(" : ")", s: at, e: at, gap, row: like.row, fixed: true });

/** "(6470−23=": number 6 without its closing bracket, when (5) came before. */
function splitBracketNumbers(t: GTok[]): GTok[] {
  const out: GTok[] = [];
  let last: number | undefined;
  t.forEach((x, i) => {
    const prev = t[i - 1];
    if (prev?.k === "lp" && prev.row === x.row && isNum(x) && x.form === "int" && x.gap === 0) {
      const closed = t[i + 1]?.k === "rp" && t[i + 1]!.row === x.row;
      if (closed && x.text.length <= 2) last = Number(x.text);
      else if (last !== undefined && t[i + 1]?.k === "num" && x.text === String(last + 1)) last++;
      else if (last !== undefined && !closed && closes(t, i) < 0) {
        const no = String(last + 1);
        const rest = x.text.slice(no.length);
        if (x.text.startsWith(no) && /^[1-9]/.test(rest)) {
          const [a] = lex(no);
          const [b] = lex(rest);
          const cut = x.s + no.length;
          last++;
          out.push({ ...a!, s: x.s, e: cut, gap: 0, row: x.row }, mark(x, "rp", cut), { ...b!, s: cut, e: x.e, gap: 1, row: x.row });
          return;
        }
      }
    }
    out.push(x);
  });
  return out;
}

/** Index of the bracket that closes the one before `i`, within the exercise; −1 when there is none. */
function closes(t: readonly GTok[], i: number): number {
  let depth = 1;
  for (let k = i; k < t.length && t[k]!.row === t[i]!.row; k++) {
    if (t[k]!.k === "lp") depth++;
    else if (t[k]!.k === "rp" && --depth === 0) return k;
    else if (t[k]!.k === "rel" || (k > i && t[k]!.gap === 2)) return -1;
  }
  return -1;
}

/** "= 1 1.7": a number that OCR pulled apart. */
function joinDigits(t: GTok[]): GTok[] {
  const out: GTok[] = [];
  for (let i = 0; i < t.length; i++) {
    const a = t[i]!;
    const b = t[i + 1];
    const c = t[i + 2];
    const last = out[out.length - 1];
    const ends = !c || c.row !== a.row || c.gap === 2;
    if (last?.k === "rel" && last.row === a.row && isNum(a) && a.form === "int" && isNum(b) && b!.row === a.row && b!.gap === 1 && (b!.form === "int" || b!.form === "dec") && ends) {
      const [n] = lex(a.text + b!.text);
      if (n?.k === "num") {
        out.push({ ...n, s: a.s, e: b!.e, gap: a.gap, row: a.row, fixed: true });
        i++;
        continue;
      }
    }
    out.push(a);
  }
  return out;
}

const timesOrOver = (x: Tok): boolean => x.k === "op" && (x.op === "*" || x.op === "/");
const plusOrMinus = (x: Tok, before: Tok | undefined): boolean => x.k === "op" && (x.op === "+" || x.op === "-") && operandEnd(before);

/**
 * A bracket without its partner. The missing one goes where brackets make a difference:
 * "(7 + 6 × 8" → (7 + 6) × 8, "20 − (3 + 5 =" → 20 − (3 + 5) =, "7 + 6) × 8" → (7 + 6) × 8.
 */
function closeBrackets(t: GTok[]): GTok[] {
  const add = new Map<number, GTok[]>();
  const put = (at: number, x: GTok): void => void add.set(at, [...(add.get(at) ?? []), x]);
  for (let a = 0; a < t.length; ) {
    // One exercise: up to a wide gap or the end of the row, both sides of "=" on their own.
    let e = a + 1;
    while (e < t.length && t[e]!.row === t[a]!.row && t[e]!.gap < 2 && t[e]!.k !== "rel") e++;
    const open: number[] = [];
    for (let i = a; i < e; i++) {
      if (t[i]!.k === "lp") open.push(i);
      else if (t[i]!.k === "rp" && open.length) open.pop();
      else if (t[i]!.k === "rp") {
        // "7)" at the start is a printed number.
        if (i === a + 1 && isNum(t[a]) && t[a]!.text.length <= 2) {
          a = i + 1;
          continue;
        }
        let at = -1;
        let signs = 0;
        for (let k = i - 1; k >= a; k--) {
          if (timesOrOver(t[k]!) && signs > 0) {
            at = k + 1;
            break;
          }
          if (plusOrMinus(t[k]!, t[k - 1])) {
            signs++;
            // 20 − 3 + 5) =
            if (signs > 1 && t[k]!.op === "-" && !(t[i + 1] && timesOrOver(t[i + 1]!))) {
              at = k + 1;
              break;
            }
          }
          if (t[k]!.k === "lp" || (k > a && t[k - 1]!.k === "text")) break;
          if (k === a && signs > 0) at = a;
        }
        if (at >= 0) put(at, mark(t[at]!, "lp", t[at]!.s, t[at]!.gap));
      }
    }
    for (const i of open) {
      // "(2 637 − 58": a printed number.
      if (i + 2 < e && isNum(t[i + 1]) && isNum(t[i + 2])) continue;
      let sign = false;
      let any = false;
      let at = e;
      for (let k = i + 1; k < e; k++) {
        if (timesOrOver(t[k]!) && sign) {
          at = k;
          break;
        }
        if (t[k]!.k === "op") any = true;
        if (plusOrMinus(t[k]!, t[k - 1])) sign = true;
      }
      if (any && operandEnd(t[at - 1])) put(at, mark(t[at - 1]!, "rp", t[at - 1]!.e));
    }
    a = e < t.length && t[e]!.row === t[Math.min(a, t.length - 1)]?.row && t[e]!.k === "rel" ? e + 1 : e;
  }
  if (!add.size) return t;
  const out: GTok[] = [];
  for (let i = 0; i <= t.length; i++) {
    for (const x of add.get(i) ?? []) out.push(x);
    if (i < t.length) out.push(t[i]!);
  }
  return out;
}

export function repair(t: GTok[]): GTok[] {
  return closeBrackets(joinDigits(splitBracketNumbers(t)));
}
