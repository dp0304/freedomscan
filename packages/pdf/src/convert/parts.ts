/** Pieces of a page that several writers place the same way: runs of one style, separating lines. */
import type { DocBlock, DocPage, PageRule, TextBlock, TextStyle } from "@freedomscan/ocr";

/** Text of a block (or its part from `start` to `end`) in pieces of one style. */
export function styledParts(b: TextBlock, start = 0, end = b.text.length): { text: string; style: TextStyle }[] {
  const out: { text: string; style: TextStyle }[] = [];
  let at = start;
  const push = (to: number, style: TextStyle) => {
    if (to > at) out.push({ text: b.text.slice(at, to), style });
    at = Math.max(at, to);
  };
  for (const r of b.runs ?? []) {
    if (r.end <= start || r.start >= end) continue;
    push(Math.max(at, r.start), b.style);
    push(Math.min(end, r.end), r.style);
  }
  push(end, b.style);
  return out;
}

/** Separating lines by the block they stand above; lines below everything belong to "". */
export function rulesByBlock(page: DocPage, blocks: readonly DocBlock[]): Map<string, PageRule[]> {
  const out = new Map<string, PageRule[]>();
  for (const r of page.rules ?? []) {
    const y = (r.y0 + r.y1) / 2;
    const below = blocks
      .filter((b) => b.type !== "stamp" && (b.box[1] + b.box[3]) / 2 > y && Math.min(b.box[2], r.x1) - Math.max(b.box[0], r.x0) > 0)
      .sort((a, b) => a.box[1] - b.box[1])[0];
    const key = below?.id ?? "";
    out.set(key, [...(out.get(key) ?? []), r]);
  }
  return out;
}
