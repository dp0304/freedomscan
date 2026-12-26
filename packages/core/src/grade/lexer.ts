/**
 * One line of a worksheet → maths tokens. Knows the notations of school worksheets in our markets
 * and the ways OCR gets them wrong (× read as x / X / ㄨ / 乂, − as 一, + as 十, = as 二, 0 as O, an
 * empty box as 口). A token that had to be reinterpreted is marked `fixed`; it lowers confidence.
 */
import { add, div, fromDecimal, isInt, rat, toDecimalText, type Rat } from "./rational.ts";
import { cjkUnitAt, latinUnit, type Unit } from "./units.ts";
import { isCjk, toHalfWidth } from "../util/text.ts";

export type Rel = "=" | "<" | ">" | "<=" | ">=" | "!=" | "~";
export type Op = "+" | "-" | "*" | "/";
export type NumForm = "int" | "dec" | "frac" | "mixed";

export type TokKind =
  | "num"
  | "op"
  | "lp"
  | "rp"
  | "rel"
  /** …… between quotient and remainder. */
  | "rem"
  | "blank"
  | "var"
  | "unit"
  /** A counting word or unknown unit after a number: 個, 本, (元). Ignored. */
  | "label"
  | "pct"
  | "pow"
  | "sqrt"
  /** ①, ⑵ */
  | "no"
  | "comma"
  | "text";

export interface Tok {
  k: TokKind;
  /** Offsets into the line. */
  s: number;
  e: number;
  /** White space before: 0 none, 1 some, 2 a wide gap (tab, three or more spaces). */
  gap: 0 | 1 | 2;
  text: string;
  v?: Rat;
  form?: NumForm;
  /** "3/4" after "1 ": the two halves, in case they belong to two exercises. */
  halves?: [Tok, Tok];
  op?: Op;
  /** "3:4" */
  ratio?: boolean;
  rel?: Rel;
  shape?: "paren" | "box" | "line" | "circle" | "mark";
  units?: Unit[];
  fixed?: boolean;
  /** The character OCR returned for a sign, when it was not the sign itself: "X" for ×, "一" for −. */
  seen?: string;
}

export interface LexOptions {
  /** "3,5" is three and a half and "1.234" is a thousand (de, fr, es, it, pt). */
  decimalComma?: boolean;
  /** "3·5" is three and a half (British and older Hong Kong books), not a product. */
  middotDecimal?: boolean;
}

const VULGAR: Record<string, [number, number]> = {
  "½": [1, 2], "⅓": [1, 3], "⅔": [2, 3], "¼": [1, 4], "¾": [3, 4], "⅕": [1, 5], "⅖": [2, 5], "⅗": [3, 5], "⅘": [4, 5],
  "⅙": [1, 6], "⅚": [5, 6], "⅐": [1, 7], "⅛": [1, 8], "⅜": [3, 8], "⅝": [5, 8], "⅞": [7, 8], "⅑": [1, 9], "⅒": [1, 10],
};
const SUPER: Record<string, number> = { "²": 2, "³": 3, "⁴": 4, "⁵": 5, "⁶": 6 };
const REM_WORDS = new Set(["r", "R", "rem", "Rem", "remainder", "Rest", "rest", "reste", "resto", "Resto", "Reste"]);
/** Characters OCR returns for ×. ㄨ and メ come from Chinese and Japanese models. */
const TIMES_LIKE = new Set(["x", "X", "χ", "Χ", "х", "Х", "ⅹ", "Ⅹ", "ㄨ", "乂", "メ", "义"]);

type RawTok = Tok & { raw?: "x" | "times" | "han-" | "han+" | "han=" | "kou" | "o" | "colon" | "q" | "dots" | "pm" };

const isDigit = (c: string | undefined): boolean => c !== undefined && c >= "0" && c <= "9";
const isLetter = (c: string | undefined): boolean => c !== undefined && ((c >= "a" && c <= "z") || (c >= "A" && c <= "Z"));

/** Digits from `i`, with O → 0 and l, I → 1 where they stand between digits. */
function digitRun(h: string, i: number): { digits: string; end: number; fixed: boolean } {
  let digits = "";
  let fixed = false;
  let j = i;
  for (; j < h.length; j++) {
    const c = h[j]!;
    const next = h[j + 1];
    if (isDigit(c)) digits += c;
    else if ((c === "O" || c === "o") && digits !== "" && !(isLetter(next) && next !== "O" && next !== "o")) {
      digits += "0";
      fixed = true;
    } else if ((c === "l" || c === "I") && isDigit(next)) {
      digits += "1";
      fixed = true;
    } else break;
  }
  return { digits, end: j, fixed };
}

function lexNumber(h: string, i: number, opts: LexOptions): RawTok | null {
  const start = i;
  let int = "";
  let frac = "";
  let fixed = false;
  let end = i;
  if (isDigit(h[i]) || h[i] === "l" || h[i] === "I") {
    const r = digitRun(h, i);
    if (!r.digits) return null;
    int = r.digits;
    end = r.end;
    fixed = r.fixed;
  } else if ((h[i] === "O" || h[i] === "o") && (h[i + 1] === "." || h[i + 1] === ",") && isDigit(h[i + 2])) {
    int = "0";
    end = i + 1;
    fixed = true;
  }
  const thousands = opts.decimalComma ? "." : ",";
  const decimal = opts.decimalComma ? "," : ".";
  // 1,234,567: groups of three after 1–3 digits that do not start with 0.
  if (int && int.length <= 3 && int[0] !== "0" && !fixed) {
    let j = end;
    let groups = "";
    while ((h[j] === thousands || h[j] === "\u00a0" || h[j] === "\u202f") && /^\d{3}(?!\d)/.test(h.slice(j + 1, j + 5))) {
      groups += h.slice(j + 1, j + 4);
      j += 4;
    }
    if (groups) {
      int += groups;
      end = j;
    }
  }
  const sep = h[end];
  // Where the comma is the decimal sign, "3.5" still means three and a half (it is no group of three).
  const isPoint = sep === decimal || (opts.middotDecimal && sep === "·") || (opts.decimalComma && sep === ".");
  if (isPoint && (isDigit(h[end + 1]) || (int !== "" && (h[end + 1] === "O" || h[end + 1] === "o")))) {
    const r = isDigit(h[end + 1]) ? digitRun(h, end + 1) : { digits: "0", end: end + 2, fixed: true };
    // "1.2.3" is a section number, not a decimal.
    if (h[r.end] === "." && isDigit(h[r.end + 1])) return null;
    frac = r.digits;
    end = r.end;
    fixed ||= r.fixed;
  }
  if (!int && !frac) return null;
  if (int.length + frac.length > 24) return null;
  return {
    k: "num",
    s: start,
    e: end,
    gap: 0,
    text: h.slice(start, end),
    v: fromDecimal(int, frac),
    form: frac ? "dec" : "int",
    ...(fixed ? { fixed } : {}),
  };
}

const SIMPLE: Record<string, Partial<RawTok> & { k: TokKind }> = {
  "+": { k: "op", op: "+" },
  "＋": { k: "op", op: "+" },
  "±": { k: "op", op: "+", raw: "pm" },
  "-": { k: "op", op: "-" },
  "−": { k: "op", op: "-" },
  "–": { k: "op", op: "-" },
  "—": { k: "op", op: "-" },
  "‐": { k: "op", op: "-" },
  "‑": { k: "op", op: "-" },
  "－": { k: "op", op: "-" },
  "ー": { k: "op", op: "-", fixed: true },
  "×": { k: "op", op: "*", raw: "times" },
  "✕": { k: "op", op: "*", raw: "times" },
  "✖": { k: "op", op: "*", raw: "times" },
  "⨯": { k: "op", op: "*", raw: "times" },
  "*": { k: "op", op: "*" },
  "·": { k: "op", op: "*" },
  "⋅": { k: "op", op: "*" },
  "∙": { k: "op", op: "*" },
  "•": { k: "op", op: "*" },
  "・": { k: "op", op: "*" },
  "÷": { k: "op", op: "/" },
  "➗": { k: "op", op: "/" },
  "/": { k: "op", op: "/" },
  "∕": { k: "op", op: "/" },
  "⁄": { k: "op", op: "/" },
  "(": { k: "lp" },
  "[": { k: "lp" },
  "{": { k: "lp" },
  "〔": { k: "lp" },
  "【": { k: "lp" },
  ")": { k: "rp" },
  "]": { k: "rp" },
  "}": { k: "rp" },
  "〕": { k: "rp" },
  "】": { k: "rp" },
  "=": { k: "rel", rel: "=" },
  "﹦": { k: "rel", rel: "=" },
  "<": { k: "rel", rel: "<" },
  "〈": { k: "rel", rel: "<", fixed: true },
  "‹": { k: "rel", rel: "<", fixed: true },
  ">": { k: "rel", rel: ">" },
  "〉": { k: "rel", rel: ">", fixed: true },
  "›": { k: "rel", rel: ">", fixed: true },
  "≤": { k: "rel", rel: "<=" },
  "≦": { k: "rel", rel: "<=" },
  "⩽": { k: "rel", rel: "<=" },
  "≥": { k: "rel", rel: ">=" },
  "≧": { k: "rel", rel: ">=" },
  "⩾": { k: "rel", rel: ">=" },
  "≠": { k: "rel", rel: "!=" },
  "≈": { k: "rel", rel: "~" },
  "≒": { k: "rel", rel: "~" },
  "≅": { k: "rel", rel: "~" },
  "%": { k: "pct" },
  "√": { k: "sqrt" },
  "□": { k: "blank", shape: "box" },
  "☐": { k: "blank", shape: "box" },
  "▢": { k: "blank", shape: "box" },
  "◻": { k: "blank", shape: "box" },
  "◽": { k: "blank", shape: "box" },
  "⬜": { k: "blank", shape: "box" },
  "▭": { k: "blank", shape: "box" },
  "○": { k: "blank", shape: "circle" },
  "◯": { k: "blank", shape: "circle" },
  "〇": { k: "blank", shape: "circle" },
  "⭕": { k: "blank", shape: "circle" },
  "⊙": { k: "blank", shape: "circle" },
  ",": { k: "comma" },
  "、": { k: "comma" },
  ";": { k: "comma" },
  "，": { k: "comma" },
  "；": { k: "comma" },
};

/** ① ⑴ ⒈ ❶ → 1 … */
function circledNumber(cp: number): number | null {
  for (const [from, to] of [[0x2460, 0x2473], [0x2474, 0x2487], [0x2488, 0x249b], [0x2776, 0x277f]] as const) {
    if (cp >= from && cp <= to) return cp - from + 1;
  }
  return null;
}

/** First pass: characters → tokens, leaving what depends on the neighbours marked `raw`. */
function scan(h: string, opts: LexOptions): RawTok[] {
  const out: RawTok[] = [];
  let i = 0;
  let spaces = 0;
  const push = (t: Omit<RawTok, "gap">): void => {
    out.push({ ...t, gap: spaces >= 3 ? 2 : spaces > 0 ? 1 : 0 });
    spaces = 0;
    i = t.e;
  };
  while (i < h.length) {
    const c = h[i]!;
    if (c === " " || c === "\u00a0" || c === "\u2009" || c === "\u202f") {
      spaces++;
      i++;
      continue;
    }
    if (c === "\t" || c === "\n" || c === "\r") {
      spaces += 3;
      i++;
      continue;
    }
    const prev = out[out.length - 1];
    // Numbers.
    const num = isDigit(c) || (c === "." && isDigit(h[i + 1]) && !isDigit(h[i - 1])) || ((c === "O" || c === "o") && /^[.,]\d/.test(h.slice(i + 1, i + 3))) || ((c === "l" || c === "I") && isDigit(h[i + 1]) && !isLetter(h[i - 1]));
    if (num) {
      // ".1/5": a speck in front of a fraction.
      if (c === "." && /^\.\d{1,3}\/\d/.test(h.slice(i))) {
        i++;
        continue;
      }
      const t = lexNumber(h, i, opts);
      if (t) {
        push(t);
        continue;
      }
    }
    if (VULGAR[c]) {
      const [n, d] = VULGAR[c]!;
      push({ k: "num", s: i, e: i + 1, text: `${n}/${d}`, v: rat(BigInt(n), BigInt(d)), form: "frac" });
      continue;
    }
    if (SUPER[c]) {
      push({ k: "pow", s: i, e: i + 1, text: c, v: rat(BigInt(SUPER[c]!)) });
      continue;
    }
    if (c === "^" && isDigit(h[i + 1])) {
      const r = digitRun(h, i + 1);
      push({ k: "pow", s: i, e: r.end, text: h.slice(i, r.end), v: fromDecimal(r.digits) });
      continue;
    }
    // …… · .. · ··· : remainder mark, or a dotted line to write on.
    const dots = /^(?:[…⋯‥]+|[.:]{2,}|[·•・∙]{2,}|。{2,})(?:\s*[…⋯‥.:·•・∙]+)*/.exec(h.slice(i));
    if (dots) {
      push({ k: "rem", s: i, e: i + dots[0].length, text: dots[0], raw: "dots" });
      continue;
    }
    const line = /^(?:_\s?)+_?|^[-—–─━]{3,}|^[—─━]{2,}/.exec(h.slice(i));
    if (line && (c !== "_" || line[0].length > 0)) {
      push({ k: "blank", s: i, e: i + line[0].trimEnd().length, text: line[0].trimEnd(), shape: "line" });
      continue;
    }
    if (c === "=" || c === "﹦") {
      let e = i + 1;
      while (h[e] === "=") e++;
      push({ k: "rel", s: i, e, text: "=", rel: "=" });
      continue;
    }
    if (c === "(" || c === "[" || c === "{" || c === "〔" || c === "【") {
      const empty = /^[([{〔【][\s_.…?·]*[)\]}〕】]/.exec(h.slice(i));
      if (empty) {
        push({ k: "blank", s: i, e: i + empty[0].length, text: "( )", shape: "paren" });
        continue;
      }
    }
    if (c === ":" || c === "∶") {
      push({ k: "text", s: i, e: i + 1, text: ":", raw: "colon" });
      continue;
    }
    if (c === "?") {
      push({ k: "text", s: i, e: i + 1, text: "?", raw: "q" });
      continue;
    }
    if (/[✓✔☑✗✘✅❌]/.test(c)) {
      // A teacher's mark: not part of the sum.
      i++;
      continue;
    }
    const simple = SIMPLE[c];
    if (simple) {
      push({ s: i, e: i + 1, text: c, ...simple });
      continue;
    }
    const no = circledNumber(h.charCodeAt(i));
    if (no !== null) {
      push({ k: "no", s: i, e: i + 1, text: String(no) });
      continue;
    }
    if (TIMES_LIKE.has(c) && !isLetter(h[i + 1]) && !isLetter(h[i - 1])) {
      push({ k: "var", s: i, e: i + 1, text: "x", raw: "x", seen: c, ...(c === "x" || c === "X" ? {} : { fixed: true }) });
      continue;
    }
    if (isLetter(c)) {
      let e = i;
      while (isLetter(h[e])) e++;
      const word = h.slice(i, e);
      // cm2, m³
      if (/^(?:mm|cm|dm|m|km)$/i.test(word) && /^[23²³](?![0-9A-Za-z.])/.test(h.slice(e, e + 2)) && prev && prev.k !== "text") {
        const p = h[e] === "2" || h[e] === "²" ? "²" : "³";
        const u = latinUnit(word.toLowerCase() + p);
        if (u) {
          push({ k: "unit", s: i, e: e + 1, text: word + p, units: [u] });
          continue;
        }
      }
      const afterNumber = prev && (prev.k === "num" || prev.k === "blank" || prev.k === "rp" || prev.raw === "q" || (prev.k === "op" && prev.text === "/"));
      if (REM_WORDS.has(word) && prev && (prev.k === "num" || prev.k === "blank" || prev.k === "rp") && /^\s*[\d(_□]/.test(h.slice(e))) {
        push({ k: "rem", s: i, e, text: word });
        continue;
      }
      const u = afterNumber ? latinUnit(word) : undefined;
      if (u) {
        push({ k: "unit", s: i, e, text: word, units: [u] });
        continue;
      }
      if (word === "O" || word === "o") {
        push({ k: "blank", s: i, e, text: "○", shape: "circle", raw: "o", fixed: true });
        continue;
      }
      push(word.length === 1 ? { k: "var", s: i, e, text: word } : { k: "text", s: i, e, text: word });
      continue;
    }
    if (isCjk(h.codePointAt(i)!)) {
      const rest = h.slice(i);
      const special = /^(?:余|餘|あまり|나머지)/.exec(rest);
      if (special && prev && (prev.k === "num" || prev.k === "blank" || prev.k === "rp" || prev.k === "label" || prev.k === "unit")) {
        push({ k: "rem", s: i, e: i + special[0].length, text: special[0] });
        continue;
      }
      if (rest.startsWith("分之") || c === "又") {
        const len = c === "又" ? 1 : 2;
        push({ k: "text", s: i, e: i + len, text: h.slice(i, i + len) });
        continue;
      }
      if (prev && (prev.k === "num" || prev.k === "blank" || prev.k === "rp" || prev.raw === "q" || (prev.k === "op" && prev.text === "/"))) {
        const u = cjkUnitAt(h, i);
        // "3分之1" is a fraction, not three minutes.
        if (u && !(h[i] === "分" && h[i + 1] === "之")) {
          push({ k: "unit", s: i, e: i + u.length, text: h.slice(i, i + u.length), units: u.units });
          continue;
        }
      }
      let e = i;
      while (e < h.length && isCjk(h.codePointAt(e)!) && !(e > i && (h.startsWith("分之", e) || h[e] === "又"))) e += h.codePointAt(e)! > 0xffff ? 2 : 1;
      const run = h.slice(i, e);
      if (run.length === 1) {
        const raw = run === "一" || run === "ㄧ" ? "han-" : run === "十" ? "han+" : run === "二" || run === "ニ" ? "han=" : run === "口" || run === "囗" || run === "ロ" ? "kou" : undefined;
        if (raw) {
          push({ k: "text", s: i, e, text: run, raw });
          continue;
        }
      }
      const label = prev && (prev.k === "num" || prev.k === "rp" || prev.k === "blank" || prev.k === "unit") && spaces <= 1 && run.length <= 3;
      push({ k: label ? "label" : "text", s: i, e, text: run });
      continue;
    }
    push({ k: "text", s: i, e: i + (h.codePointAt(i)! > 0xffff ? 2 : 1), text: c });
  }
  return out;
}

const endsOperand = (t: Tok | undefined): boolean => !!t && (t.k === "num" || t.k === "rp" || t.k === "pct" || t.k === "pow" || t.k === "unit" || t.k === "blank" || t.k === "var" || t.k === "label");
const startsOperand = (t: Tok | undefined): boolean => !!t && (t.k === "num" || t.k === "lp" || t.k === "blank" || t.k === "var" || t.k === "sqrt");

/** Second pass: decide what depends on the neighbours. */
function resolve(raw: RawTok[]): RawTok[] {
  const t = raw;
  for (let i = 0; i < t.length; i++) {
    const cur = t[i]!;
    const prev = t[i - 1];
    const next = t[i + 1];
    switch (cur.raw) {
      case "x": {
        // Between two operands it is ×: "3 x 4", "2 x x" (two times the unknown). In "3x x 2" the
        // first one is written close to its number, so it is the unknown.
        const ownFactor = cur.gap === 0 && next?.raw === "x" && next.gap > 0;
        if (endsOperand(prev) && startsOperand(next) && !ownFactor) Object.assign(cur, { k: "op", op: "*", text: "×" });
        break;
      }
      case "times": {
        if (endsOperand(prev) && startsOperand(next)) break;
        if (!endsOperand(prev) && (next?.k === "op" || next?.k === "rel")) Object.assign(cur, { k: "var", text: "x", op: undefined, fixed: true });
        break;
      }
      case "han-":
      case "han+": {
        if (endsOperand(prev) && startsOperand(next)) Object.assign(cur, { k: "op", op: cur.raw === "han-" ? "-" : "+", seen: cur.text, fixed: true });
        break;
      }
      case "pm": {
        // "85 × 7 ± 595": an "=" with handwriting over it. In "x = 3 ± 2" there is one before.
        const before = t.slice(0, i);
        const open = before.slice(before.map((x) => x.k === "rel" || x.gap === 2).lastIndexOf(true) + 1);
        if (endsOperand(prev) && startsOperand(next) && open.some((x) => x.k === "op") && !before.slice(-6).some((x) => x.k === "rel")) Object.assign(cur, { k: "rel", rel: "=", op: undefined, text: "=", fixed: true });
        break;
      }
      case "han=": {
        const hasOp = t.slice(Math.max(0, i - 8), i).some((x) => x.k === "op");
        if (endsOperand(prev) && (startsOperand(next) || next?.k === "op" || (!next && hasOp))) Object.assign(cur, { k: "rel", rel: "=", fixed: true });
        break;
      }
      case "kou": {
        const near = (x: Tok | undefined): boolean => !!x && (x.k === "op" || x.k === "rel");
        if (near(prev) || near(next)) Object.assign(cur, { k: "blank", shape: "box", fixed: true });
        break;
      }
      case "q": {
        const near = (x: Tok | undefined): boolean => !!x && (x.k === "op" || x.k === "rel");
        if (near(prev) || near(next)) Object.assign(cur, { k: "blank", shape: "mark" });
        break;
      }
      case "colon": {
        if (prev?.k === "num" && (next?.k === "num" || next?.k === "blank")) Object.assign(cur, { k: "op", op: "/", ratio: true });
        else if (prev?.k === "blank" && next?.k === "num") Object.assign(cur, { k: "op", op: "/", ratio: true });
        break;
      }
      case "dots": {
        // After "=" (or without a number before it) dots are a line to write on.
        const before = endsOperand(prev) && prev!.k !== "var";
        if (!before || !(startsOperand(next) || next === undefined)) Object.assign(cur, { k: before ? "text" : "blank", shape: "line" });
        else if (next === undefined) Object.assign(cur, { k: "text" });
        break;
      }
      case "o": {
        // A lone O is a circle to fill in only between two operands.
        if (!(endsOperand(prev) && startsOperand(next))) Object.assign(cur, { k: "text" });
        break;
      }
      default:
    }
  }
  return t;
}

const joined = (a: Tok, b: Tok, extra: Partial<Tok>): Tok => ({
  ...a,
  e: b.e,
  ...(a.fixed || b.fixed ? { fixed: true } : {}),
  ...extra,
});

/** Third pass: fractions and mixed numbers, units in brackets, circles that were filled in. */
function combine(t: Tok[]): Tok[] {
  const out: Tok[] = [];
  for (let i = 0; i < t.length; i++) {
    const a = t[i]!;
    const b = t[i + 1];
    const c = t[i + 2];
    const last = out[out.length - 1];
    // 3/4 written without spaces is one number: 12 ÷ 3/4 is 16.
    if (a.k === "num" && a.form === "int" && b?.k === "op" && b.text !== "÷" && b.op === "/" && !b.ratio && b.gap === 0 && c?.k === "num" && c.form === "int" && c.gap === 0 && c.v!.n !== 0n && last?.k !== "pow") {
      // …but not 12/4/2, and not the date 3/14/2026.
      const chain = (last?.k === "op" && last.text === "/" && a.gap === 0) || (t[i + 3]?.k === "op" && t[i + 3]!.text === "/" && t[i + 3]!.gap === 0 && t[i + 4]?.k === "num");
      if (!chain) {
        out.push(joined(a, c, { v: div(a.v!, c.v!)!, form: "frac", text: `${a.text}/${c.text}` }));
        i += 2;
        continue;
      }
    }
    // 4分之3
    if (a.k === "num" && a.form === "int" && b?.text === "分之" && c?.k === "num" && c.form === "int" && a.v!.n !== 0n) {
      out.push(joined(a, c, { v: div(c.v!, a.v!)!, form: "frac", text: `${c.text}/${a.text}` }));
      i += 2;
      continue;
    }
    // ( > )
    if (a.k === "lp" && b?.k === "rel" && c?.k === "rp") {
      out.push(joined(a, c, { k: "rel", rel: b.rel!, text: b.text }));
      i += 2;
      continue;
    }
    // x1 = 3, x2 = -3: the digit is an index.
    if (a.k === "var" && b?.k === "num" && b.gap === 0 && b.form === "int" && b.text.length === 1 && c?.k === "rel") {
      out.push(joined(a, b, {}));
      i += 1;
      continue;
    }
    // (個), (cm), （元）
    if (a.k === "lp" && b && (b.k === "label" || b.k === "unit" || b.k === "text" || (b.k === "var" && latinUnit(b.text))) && c?.k === "rp" && endsOperand(last)) {
      out.push(joined(a, c, { k: "label", text: `(${b.text})` }));
      i += 2;
      continue;
    }
    // The circle and the sign that was written into it.
    if (a.k === "blank" && a.shape === "circle" && b?.k === "rel" && b.gap === 0 && b.rel !== "=" && c && startsOperand(c)) {
      out.push(joined(a, b, { k: "rel", rel: b.rel!, text: b.text }));
      i += 1;
      continue;
    }
    if (a.k === "rel" && b?.k === "blank" && b.shape === "circle" && b.gap === 0 && a.rel !== "=" && c && startsOperand(c)) {
      out.push(joined(a, b, {}));
      i += 1;
      continue;
    }
    // "< =" and "> =" printed as two signs.
    if (a.k === "rel" && b?.k === "rel" && b.gap === 0 && b.rel === "=" && (a.rel === "<" || a.rel === ">")) {
      out.push(joined(a, b, { rel: a.rel === "<" ? "<=" : ">=" }));
      i += 1;
      continue;
    }
    out.push(a);
  }
  // Mixed numbers: 1 1/2, 1½, 1又1/2.
  const res: Tok[] = [];
  for (let i = 0; i < out.length; i++) {
    const a = out[i]!;
    const and = out[i + 1]?.text === "又" ? 1 : 0;
    const f = out[i + 1 + and];
    const proper = f?.k === "num" && f.form === "frac" && f.v!.n > 0n && f.v!.n < f.v!.d;
    if (a.k === "num" && a.form === "int" && proper && (and || f!.gap < 2) && res[res.length - 1]?.k !== "pow") {
      res.push(joined(a, f!, { v: add(a.v!, f!.v!), form: "mixed", text: `${a.text} ${f!.text}`, ...(and ? {} : { halves: [a, f!] as [Tok, Tok] }) }));
      i += 1 + and;
      continue;
    }
    res.push(a);
  }
  return res;
}

export function lex(text: string, opts: LexOptions = {}): Tok[] {
  // A full-width comma separates two exercises; it must not become part of a number.
  const toks = combine(resolve(scan(toHalfWidth(text.replace(/，/g, "、")), opts)));
  // `raw` was only needed here.
  for (const t of toks as RawTok[]) delete t.raw;
  return toks;
}

/** How a number was meant to look: "7", "3.5", "3/4", "1 1/2". */
export function numberText(v: Rat, form: NumForm): string {
  if (isInt(v)) return v.n.toString();
  if (form === "dec" || form === "int") return toDecimalText(v, 4);
  return `${v.n}/${v.d}`;
}
