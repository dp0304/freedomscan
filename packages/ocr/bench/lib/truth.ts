/**
 * The true content of a rendered page, read from the DOM. `readTruth` runs inside the browser (it
 * is serialized), so it must not use anything from this module.
 *
 * Markup: headings are h1–h4, paragraphs p, list items li, tables table; `data-r` names a role
 * (title, heading, paragraph, list, caption, header, footer, pageNumber, stamp, figure, form)
 * where the tag does not say it, `data-skip` hides decoration. DOM order is the reading order.
 */
export type Box = [number, number, number, number];

export interface TruthBlock {
  role: "title" | "heading" | "paragraph" | "list" | "caption" | "header" | "footer" | "pageNumber" | "stamp" | "figure" | "form" | "table";
  /** Text as displayed; "\n" for line breaks that are meant, "" for tables. */
  text: string;
  box: Box;
  align?: string;
  bold?: boolean;
  /** px */
  fontSize?: number;
  table?: TruthTable;
  /** Data for the invoice and statement benches. */
  data?: string;
}

export interface TruthCell {
  row: number;
  column: number;
  rowSpan: number;
  columnSpan: number;
  text: string;
  box: Box;
}

export interface TruthTable {
  rows: number;
  columns: number;
  headerRows: number;
  cells: TruthCell[];
}

export interface PageTruth {
  width: number;
  height: number;
  blocks: TruthBlock[];
}

/** Runs in the page. `k` = device px per CSS px. */
export function readTruth(k: number): PageTruth {
  const box = (r: DOMRect): [number, number, number, number] => [r.left * k, r.top * k, r.right * k, r.bottom * k];
  // Box of the text itself, not of the element (centred lines, short last lines).
  const textBox = (e: Element): [number, number, number, number] => {
    const range = document.createRange();
    range.selectNodeContents(e);
    const rects = [...range.getClientRects()].filter((r) => r.width > 0.5 && r.height > 0.5);
    if (!rects.length) return box(e.getBoundingClientRect());
    const x0 = Math.min(...rects.map((r) => r.left));
    const y0 = Math.min(...rects.map((r) => r.top));
    const x1 = Math.max(...rects.map((r) => r.right));
    const y1 = Math.max(...rects.map((r) => r.bottom));
    return [x0 * k, y0 * k, x1 * k, y1 * k];
  };
  const clean = (s: string): string =>
    s
      .replace(/[ \t\u00a0]+/g, " ")
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean)
      .join("\n");
  const text = (e: Element): string => clean((e as HTMLElement).innerText ?? e.textContent ?? "");
  const TAG: Record<string, string> = { H1: "title", H2: "heading", H3: "heading", H4: "heading", P: "paragraph", LI: "list", TABLE: "table", FIGCAPTION: "caption", CAPTION: "caption" };
  const blocks: unknown[] = [];
  const walk = (e: Element): void => {
    const h = e as HTMLElement;
    if (h.dataset?.skip !== undefined) return;
    const role = h.dataset?.r ?? TAG[e.tagName];
    if (role) {
      const cs = getComputedStyle(e);
      const base = {
        role,
        box: role === "table" || role === "figure" || role === "stamp" ? box(e.getBoundingClientRect()) : textBox(e),
        align: cs.textAlign,
        bold: Number(cs.fontWeight) >= 600,
        fontSize: parseFloat(cs.fontSize) * k,
        ...(h.dataset.data ? { data: h.dataset.data } : {}),
      };
      if (role === "table") {
        const caption = e.querySelector("caption");
        if (caption) walk(caption);
        const t = e as HTMLTableElement;
        const used: boolean[][] = [];
        const cells: unknown[] = [];
        let header = 0;
        [...t.rows].forEach((tr, r) => {
          used[r] ??= [];
          let c = 0;
          if (tr.parentElement?.tagName === "THEAD" || [...tr.cells].every((x) => x.tagName === "TH")) header = Math.max(header, r + 1);
          for (const td of [...tr.cells]) {
            while (used[r]![c]) c++;
            for (let y = 0; y < td.rowSpan; y++) for (let x = 0; x < td.colSpan; x++) (used[r + y] ??= [])[c + x] = true;
            cells.push({ row: r, column: c, rowSpan: td.rowSpan, columnSpan: td.colSpan, text: text(td), box: box(td.getBoundingClientRect()) });
            c += td.colSpan;
          }
        });
        blocks.push({ ...base, text: "", table: { rows: t.rows.length, columns: Math.max(...used.map((u) => u.length)), headerRows: header, cells } });
        return;
      }
      if (role === "list" && cs.listStyleType !== "none" && !h.dataset.r) {
        // The mark is drawn by the browser and not part of the text.
        const i = [...(e.parentElement?.children ?? [])].indexOf(e);
        const start = (e.parentElement as HTMLOListElement).start || 1;
        const mark = e.parentElement?.tagName === "OL" ? `${start + i}. ` : "• ";
        blocks.push({ ...base, text: mark + text(e) });
        return;
      }
      blocks.push({ ...base, text: text(e) });
      return;
    }
    for (const c of [...e.children]) walk(c);
  };
  walk(document.body);
  return { width: window.innerWidth * k, height: window.innerHeight * k, blocks } as PageTruth;
}

/** A printed line as the page itself knows it: what a reader without any mistake would return. */
export interface TruthLine {
  text: string;
  box: Box;
  /** Start and end of each character of `Array.from(text)`, as fractions of the line's width from its left end. */
  spans: number[];
}

/** Runs in the page. Lines of every block, cut where a gap is wide enough that a reader sees two pieces. */
export function readLines(k: number): TruthLine[] {
  type Char = { c: string; x0: number; x1: number; y0: number; y1: number; size: number };
  const lines: { chars: Char[]; block: Element; node?: Node }[] = [];
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  const range = document.createRange();
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    let block = n.parentElement!;
    // In Arabic a number jumps to the other side of the words before it; it stays in their line.
    const jumps = /[\u0590-\u06ff]/.test(n.textContent ?? "");
    let blanks = 0;
    const size = parseFloat(getComputedStyle(block).fontSize);
    while (getComputedStyle(block).display === "inline" && block.parentElement) block = block.parentElement;
    let at = 0;
    for (const c of Array.from(n.textContent ?? "")) {
      range.setStart(n, at);
      at += c.length;
      range.setEnd(n, at);
      const last = lines[lines.length - 1];
      if (/\s/.test(c)) {
        blanks++;
        if (last?.block === block && last.chars.length && last.chars[last.chars.length - 1]!.c !== " ") last.chars.push({ ...last.chars[last.chars.length - 1]!, c: " " });
        continue;
      }
      const rects = [...range.getClientRects()];
      const r = rects[rects.length - 1] ?? range.getBoundingClientRect();
      const prev = last?.block === block ? last.chars.filter((x) => x.c !== " ").pop() : undefined;
      // A vowel sign has no width of its own; it stands with the letter before it.
      const char = { c, x0: r.left, x1: r.right, y0: r.top, y1: r.bottom, size };
      const gap = prev ? Math.max(char.x0 - prev.x1, prev.x0 - char.x1) : 0;
      const same = prev && Math.min(prev.y1, char.y1) - Math.max(prev.y0, char.y0) > 0.4 * Math.min(prev.y1 - prev.y0, char.y1 - char.y0 || 1) && (gap < 1.7 * Math.max(size, prev.size) || (jumps && last!.node === n && blanks < 2));
      blanks = 0;
      if (same) last!.chars.push(char);
      else lines.push({ chars: [char], block, node: n });
    }
  }
  return lines.flatMap(({ chars }) => {
    while (chars.length && chars[chars.length - 1]!.c === " ") chars.pop();
    if (!chars.length) return [];
    const [x0, y0, x1, y1] = [Math.min(...chars.map((c) => c.x0)), Math.min(...chars.map((c) => c.y0)), Math.max(...chars.map((c) => c.x1)), Math.max(...chars.map((c) => c.y1))];
    return [{ text: chars.map((c) => c.c).join(""), box: [x0 * k, y0 * k, x1 * k, y1 * k] as [number, number, number, number], spans: chars.flatMap((c) => [(c.x0 - x0) / (x1 - x0 || 1), (c.x1 - x0) / (x1 - x0 || 1)]) }];
  });
}
