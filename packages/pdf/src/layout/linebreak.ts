/**
 * Greedy line breaking for mixed Latin/CJK text with basic kinsoku (禁則) rules:
 * - Latin: break at spaces; words longer than a line are split by characters
 * - CJK/fullwidth: break between any two characters
 * - closing punctuation never starts a line (it hangs instead); opening brackets never end one
 */
import { isWideBreakable } from "../util/text.ts";

export interface Segment<S> {
  text: string;
  style: S;
}

export interface Fragment<S> {
  text: string;
  style: S;
  width: number;
}

export interface Line<S> {
  fragments: Fragment<S>[];
  width: number;
}

const NO_START = new Set(Array.from("、。，．,.;；:：!！?？)）]］}｝〕〉》」』】〙〗〟’”｠»ー々ゝゞぁぃぅぇぉっゃゅょゎゕゖァィゥェォッャュョヮヵヶ・‐–—…‥%％"));
const NO_END = new Set(Array.from("(（[［{｛〔〈《「『【〘〖〝‘“｟«"));

interface Atom<S> {
  text: string;
  style: S;
  kind: "word" | "space" | "newline";
}

function atomize<S>(segments: Segment<S>[], preserveSpaces: boolean): Atom<S>[] {
  const atoms: Atom<S>[] = [];
  for (const seg of segments) {
    let word = "";
    const flush = () => {
      if (word) atoms.push({ text: word, style: seg.style, kind: "word" });
      word = "";
    };
    for (const ch of seg.text) {
      if (ch === "\n") {
        flush();
        atoms.push({ text: "", style: seg.style, kind: "newline" });
      } else if (ch === " " || ch === "\u00a0" || ch === "\u3000" || ch === "\t") {
        flush();
        const last = atoms[atoms.length - 1];
        if (!preserveSpaces && last && last.kind === "space") continue;
        atoms.push({ text: ch === "\u3000" ? "\u3000" : " ", style: seg.style, kind: "space" });
      } else if (isWideBreakable(ch.codePointAt(0)!)) {
        flush();
        atoms.push({ text: ch, style: seg.style, kind: "word" });
      } else {
        word += ch;
      }
    }
    flush();
  }
  return atoms;
}

export function breakLines<S>(
  segments: Segment<S>[],
  maxWidth: number,
  measure: (text: string, style: S) => number,
  opts: { preserveSpaces?: boolean; firstLineWidth?: number } = {},
): Line<S>[] {
  const atoms = atomize(segments, opts.preserveSpaces ?? false);
  const lines: Line<S>[] = [];
  let cur: Atom<S>[] = [];
  let curW = 0;
  let pendingSpace: Atom<S> | null = null;
  const limit = () => (lines.length === 0 ? (opts.firstLineWidth ?? maxWidth) : maxWidth);
  const w = (a: Atom<S>) => measure(a.text, a.style);

  const endLine = () => {
    lines.push(toLine(cur, measure));
    cur = [];
    curW = 0;
    pendingSpace = null;
  };

  for (const atom of atoms) {
    if (atom.kind === "newline") {
      endLine();
      continue;
    }
    if (atom.kind === "space") {
      if (cur.length === 0 && !opts.preserveSpaces) continue;
      if (opts.preserveSpaces) {
        cur.push(atom);
        curW += w(atom);
      } else pendingSpace = atom;
      continue;
    }
    const aw = w(atom);
    const sw = pendingSpace ? w(pendingSpace) : 0;
    if (cur.length === 0 || curW + sw + aw <= limit() + 1e-6) {
      if (cur.length === 0 && aw > limit()) {
        // Split an over-long word by characters.
        let piece = "";
        for (const ch of atom.text) {
          const pw = measure(piece + ch, atom.style);
          if (piece && pw > limit()) {
            cur.push({ ...atom, text: piece });
            endLine();
            piece = ch;
          } else piece += ch;
        }
        if (piece) {
          cur.push({ ...atom, text: piece });
          curW = measure(piece, atom.style);
        }
        continue;
      }
      if (pendingSpace && cur.length) {
        cur.push(pendingSpace);
        curW += sw;
      }
      pendingSpace = null;
      cur.push(atom);
      curW += aw;
      continue;
    }
    // Doesn't fit.
    const firstCh = Array.from(atom.text)[0] ?? "";
    if (NO_START.has(firstCh) && Array.from(atom.text).length === 1 && !pendingSpace) {
      // Hang closing punctuation at the end of the line.
      cur.push(atom);
      curW += aw;
      continue;
    }
    // Move opening brackets that would end the line to the next one.
    const carry: Atom<S>[] = [];
    while (cur.length > 1 && cur[cur.length - 1]!.kind === "word" && NO_END.has(Array.from(cur[cur.length - 1]!.text).pop() ?? "")) {
      carry.unshift(cur.pop()!);
    }
    endLine();
    for (const c of carry) {
      cur.push(c);
      curW += w(c);
    }
    cur.push(atom);
    curW += aw;
  }
  if (cur.length || lines.length === 0) endLine();
  return lines;
}

function toLine<S>(atoms: Atom<S>[], measure: (text: string, style: S) => number): Line<S> {
  // trim trailing spaces
  while (atoms.length && atoms[atoms.length - 1]!.kind === "space") atoms.pop();
  const fragments: Fragment<S>[] = [];
  for (const a of atoms) {
    const last = fragments[fragments.length - 1];
    if (last && last.style === a.style) last.text += a.text;
    else fragments.push({ text: a.text, style: a.style, width: 0 });
  }
  let width = 0;
  for (const f of fragments) {
    f.width = measure(f.text, f.style);
    width += f.width;
  }
  return { fragments, width };
}
