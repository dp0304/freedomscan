/** Relations between pages: running headers and footers, tables that carry on. */
import type { DocBlock, DocPage, TableBlock, TextBlock } from "../types.ts";
import { PAGE_NUMBER } from "./roles.ts";

const furniture = (b: DocBlock): boolean => b.type === "text" && (b.role === "header" || b.role === "footer" || b.role === "pageNumber");

/** Texts that differ only in their numbers ("Page 3 of 9") are the same line of furniture. */
const pattern = (s: string): string => s.replace(/\d+/g, "#").replace(/\s+/g, "");

/** Letters at the same place, for texts with a misread character. */
function alike(a: string, b: string): boolean {
  if (a === b) return true;
  if (a.length < 6 || Math.abs(a.length - b.length) > 1) return false;
  let same = 0;
  for (let i = 0; i < Math.min(a.length, b.length); i++) if (a[i] === b[i]) same++;
  return same >= 0.85 * Math.max(a.length, b.length);
}

/** Text blocks from the edge inward, up to the first table, picture or large gap in what repeats. */
function edgeTexts(p: DocPage, top: boolean): TextBlock[] {
  const list = p.blocks.filter((b): b is TextBlock => b.type === "text" && !b.vertical && (top ? b.box[3] < 0.2 * p.height : b.box[1] > 0.8 * p.height));
  return list.sort((a, b) => (top ? a.box[1] - b.box[1] : b.box[3] - a.box[3])).slice(0, 4);
}

/** Lines at the top or bottom that stand at the same place on other pages: their role on each page. */
function repeated(pages: readonly DocPage[]): Map<TextBlock, "header" | "footer" | "pageNumber"> {
  const out = new Map<TextBlock, "header" | "footer" | "pageNumber">();
  if (pages.length < 2) return out;
  for (const top of [true, false]) {
    const all = pages.map((p) => edgeTexts(p, top).map((b) => ({ b, key: pattern(b.text), y: (top ? b.box[1] : b.box[3]) / p.height, x: (b.box[0] + b.box[2]) / 2 / p.width })));
    all.forEach((mine, i) => {
      for (const m of mine) {
        // Left and right pages mirror their headers; the next page with the same layout is two further.
        const others = all.filter((list, k) => k !== i && Math.abs(k - i) <= 3 && list.some((o) => alike(o.key, m.key) && Math.abs(o.y - m.y) < 0.025 && (Math.abs(o.x - m.x) < 0.06 || Math.abs(o.x + m.x - 1) < 0.06)));
        const number = PAGE_NUMBER.test(m.b.text.trim());
        // A title over the table on both pages of a statement is content on the first page only: it stays there.
        if (!others.length || (m.b.role === "title" && !number)) continue;
        out.set(m.b, number ? "pageNumber" : top ? "header" : "footer");
      }
    });
    // Only an unbroken run from the edge is furniture; a repeated line below a different one is content.
    for (const mine of all) {
      let inner = false;
      for (const m of mine) {
        if (inner && !furniture(m.b)) out.delete(m.b);
        if (!out.has(m.b) && !furniture(m.b)) inner = true;
      }
    }
  }
  return out;
}

/** Same number of columns at about the same places. */
function sameColumns(a: TableBlock, b: TableBlock): boolean {
  if (a.columns !== b.columns) return false;
  const rel = (t: TableBlock) => {
    const [l, r] = [t.columnEdges[0]!, t.columnEdges[t.columns]!];
    return t.columnEdges.map((x) => (x - l) / Math.max(1, r - l));
  };
  const x = rel(a);
  const y = rel(b);
  return x.every((v, i) => Math.abs(v - y[i]!) < 0.07);
}

const content = (p: DocPage): DocBlock[] => p.blocks.filter((b) => !furniture(b) && b.type !== "stamp");

export function linkPages(pages: readonly DocPage[]): DocPage[] {
  const roles = repeated(pages);
  const out = pages.map((p) => (p.blocks.some((b) => roles.has(b as TextBlock)) ? { ...p, blocks: p.blocks.map((b): DocBlock => withRole(b, roles.get(b as TextBlock))) } : p));
  for (let i = 1; i < out.length; i++) {
    const prev = content(out[i - 1]!);
    const next = content(out[i]!);
    const a = prev[prev.length - 1];
    const b = next.find((x) => x.type === "table");
    // Above a table that carries on only its own caption or repeated page titles may stand.
    const above = b ? next.slice(0, next.indexOf(b)) : [];
    if (!a || a.type !== "table" || !b || b.type !== "table" || !sameColumns(a, b)) continue;
    const page = out[i]!;
    if (above.length > 3 || above.some((x) => x.type !== "text" || x.text.length > 80) || b.box[1] > 0.4 * page.height) continue;
    if (above.length && !above.every((x) => out[i - 1]!.blocks.some((y) => y.type === "text" && x.type === "text" && alike(pattern(y.text), pattern(x.text))))) continue;
    out[i] = { ...page, blocks: page.blocks.map((x) => (x === b ? { ...b, continues: a.id } : x)) };
  }
  return out;
}

function withRole(b: DocBlock, role: "header" | "footer" | "pageNumber" | undefined): DocBlock {
  if (!role || b.type !== "text") return b;
  const { level: _, marker: __, ...rest } = b;
  return { ...rest, role };
}
