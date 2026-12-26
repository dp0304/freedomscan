/** Lines as one text: phrases of a contract wrap across them. */
import type { Span } from "./shared.ts";
import type { DocLine } from "../util/ocr.ts";

export interface Joined {
  text: string;
  folded: string;
  starts: number[];
  lines: DocLine[];
}

export function joinLines(lines: DocLine[]): Joined {
  let text = "";
  let folded = "";
  const starts: number[] = [];
  for (const l of lines) {
    if (text) {
      text += " ";
      folded += " ";
    }
    starts.push(text.length);
    text += l.text;
    folded += l.folded;
  }
  return { text, folded, starts, lines };
}

/** Map a range of joined text back to per-line spans. */
export function joinedSpans(j: Joined, start: number, end: number): Span[] {
  const out: Span[] = [];
  j.lines.forEach((line, i) => {
    const ls = j.starts[i]!;
    const s = Math.max(start, ls);
    const e = Math.min(end, ls + line.text.length);
    if (s < e) out.push({ line, start: s - ls, end: e - ls });
  });
  return out;
}
