/**
 * The pieces of text on a PDF page in the order they are read in, and the page's text made from them. A PDF may draw its
 * text in any pieces and in any order: browsers place every letter of an Arabic line on its own, beginning at the left end
 * of the line, and every character of a column that runs down.
 */
import type { Box } from "@freedomscan/schema";
import { codePointLength, firstCodePoint, isNoSpaceScript, lastCodePoint, onPaper, runsLeftward } from "./util/text.ts";

export interface Token {
  text: string;
  /** On the displayed page, 0..1. */
  box: Box;
  /** Font height, points. */
  height: number;
  /** Which way its line runs on the displayed page: 0 to the right, 1 down, 2 to the left (upside down), 3 up. */
  way: number;
  /** Where it begins and ends along that way, and where the line lies across it: base line, or its middle in columns. Points. */
  from: number;
  to: number;
  line: number;
  spaceBefore: boolean;
  newLineBefore: boolean;
  /** Follows the piece before it on the same line, whatever the places say. */
  goesOn?: boolean;
}

/** A word's place along and across its line, from the ends of its base line on the displayed page. */
export function placeOnLine([x0, y0]: readonly [number, number], [x1, y1]: readonly [number, number], middle: readonly [number, number]): Pick<Token, "way" | "from" | "to" | "line"> {
  if (Math.abs(x1 - x0) >= Math.abs(y1 - y0)) return x1 >= x0 ? { way: 0, from: x0, to: x1, line: y0 } : { way: 2, from: -x0, to: -x1, line: -y0 };
  return y1 > y0 ? { way: 1, from: y0, to: y1, line: -middle[0] } : { way: 3, from: -y0, to: -y1, line: middle[0] };
}

const onOneLine = (a: Token, b: Token): boolean => a.way === b.way && Math.abs(a.line - b.line) <= 0.6 * Math.max(a.height, b.height);
const isLatin = (t: Token): boolean => /[A-Za-z\u00c0-\u024f]/.test(t.text) && !runsLeftward(t.text);

/** Upright characters right below each other are a column: with numbers lying on their side between them, or without. */
function columns(tokens: readonly Token[], width: number): Token[] {
  const upright = (t: Token): boolean => t.way === 0 && codePointLength(t.text) === 1 && isNoSpaceScript(firstCodePoint(t.text));
  const standing = tokens.map((t): Token | null => (upright(t) ? { ...t, way: 1, from: t.line - 0.86 * t.height, to: t.line + 0.14 * t.height, line: (-(t.box[0] + t.box[2]) / 2) * width } : t.way === 1 ? t : null));
  const follows = (i: number): boolean => {
    const [a, b] = [standing[i - 1], standing[i]];
    return !!a && !!b && (a !== tokens[i - 1] || b !== tokens[i]) && Math.abs(a.line - b.line) < 0.35 * b.height && b.from - a.to > -0.6 * b.height && b.from - a.to < (b.spaceBefore ? 1.6 : 0.6) * b.height;
  };
  return tokens.map((t, i) => {
    const after = follows(i);
    return after || (i + 1 < tokens.length && follows(i + 1)) ? { ...standing[i]!, ...(after ? { goesOn: true, newLineBefore: false } : {}) } : t;
  });
}

/** One line with Arabic or Hebrew in it: whole words, the right one first. */
function leftwardLine(line: readonly Token[]): Token[] {
  const words: Token[][] = [];
  for (const t of [...line].sort((a, b) => a.from - b.from)) {
    const last = words[words.length - 1];
    if (last && t.from - last[last.length - 1]!.to < 0.13 * t.height) last.push(t);
    else words.push([t]);
  }
  const whole = words.map((parts): Token => {
    if (parts.length === 1) return parts[0]!;
    const box = parts.map((p) => p.box).reduce((a, b): Box => [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])]);
    return { ...parts[0]!, text: onPaper(parts.map((p) => onPaper(p.text)).join("")), box, to: parts[parts.length - 1]!.to };
  });
  const out: Token[] = [];
  for (let i = whole.length - 1; i >= 0; i--) {
    // Latin words in a row run from the left.
    let first = i;
    if (isLatin(whole[i]!)) while (first > 0 && isLatin(whole[first - 1]!)) first--;
    out.push(...whole.slice(first, i + 1));
    i = first;
  }
  return out.map((t, i) => (i === 0 ? { ...t, spaceBefore: line[0]!.spaceBefore, newLineBefore: line[0]!.newLineBefore } : { ...t, spaceBefore: true, newLineBefore: false, goesOn: true }));
}

export function inReadingOrder(tokens: readonly Token[], width: number): Token[] {
  const all = columns(tokens, width);
  const out: Token[] = [];
  for (let i = 0; i < all.length; ) {
    let end = i + 1;
    while (end < all.length && !all[end]!.newLineBefore && onOneLine(all[end - 1]!, all[end]!)) end++;
    const line = all.slice(i, end);
    for (const t of line.some((t) => runsLeftward(t.text)) ? leftwardLine(line) : line) out.push(t);
    i = end;
  }
  return out;
}

/** Joins the pieces to the page's text: lines by geometry and the PDF's own breaks, blanks by its marks and the script. */
export function assemble(tokens: readonly Token[]): string {
  let out = "";
  let prev: Token | undefined;
  /** Characters since the last blank or line break. A new font begins a new piece: 第 + 一條 are one run. */
  let run = 0;
  const isRun = (i: number): boolean => codePointLength(tokens[i]!.text) > 1 || (tokens[i + 1] !== undefined && !tokens[i + 1]!.spaceBefore && !tokens[i + 1]!.newLineBefore);
  for (const [i, t] of tokens.entries()) {
    const before = run;
    if (prev) {
      const lineJump = !t.goesOn && (t.newLineBefore || !onOneLine(prev, t) || t.from < prev.from - 0.5 * prev.height);
      if (lineJump || t.spaceBefore) run = 0;
      if (lineJump) out += "\n";
      else if (t.spaceBefore) {
        const cjkPair = isNoSpaceScript(lastCodePoint(prev.text)) && isNoSpaceScript(firstCodePoint(t.text));
        if (!cjkPair) out += " ";
        else {
          // CJK does not use spaces; keep one only for wide gaps (e.g. table columns) …
          const charW = (prev.to - prev.from) / Math.max(1, codePointLength(prev.text));
          const gap = t.from - prev.to;
          if (gap > 1.5 * charW) out += " ";
          // … and the blank as wide as a character that somebody typed: 第一條　房屋所在地. 契 約 書 is one word, spaced out.
          else if (gap > 0.6 * charW && before > 1 && isRun(i)) out += "\u3000";
        }
      }
    }
    out += t.text;
    run += codePointLength(t.text);
    prev = t;
  }
  return out;
}
