/**
 * A page in another language: its texts as pieces with ids, how far each may reach on the paper, and
 * the page put together again with other words. `@freedomscan/studio/words` sets them on its picture.
 *
 *   const pieces = piecesOf(page);                       // for the translator
 *   const jobs = jobsOf(page, pieces, texts);            // for `setWords`
 *   const other = pageIn(page, pieces, texts);           // a DocPage again: Word, text, search
 *   const words = wordsIn(page, pieces, places);         // the text layer of its PDF
 */
import { cellId, columnsAcross } from "./document.ts";
import type { Bounds, DocPage, TextStyle } from "./types.ts";

type Spot = { x: number; y: number };
/** The page's lines are counted upright; the picture may lie on its side. Fractions of the picture as it lies. */
function lay(p: Spot, page: DocPage): Spot {
  const x = p.x / page.width;
  const y = p.y / page.height;
  return page.rotation === 90 ? { x: y, y: 1 - x } : page.rotation === 180 ? { x: 1 - x, y: 1 - y } : page.rotation === 270 ? { x: 1 - y, y: x } : { x, y };
}
/** A stamp lies over it. */
const stamped = (page: DocPage, [x0, y0, x1, y1]: Bounds): boolean => page.blocks.some((b) => b.type === "stamp" && b.box[0] < x1 && b.box[2] > x0 && b.box[1] < y1 && b.box[3] > y0);

export type Corner = [x: number, y: number];

export interface Piece {
  id: string;
  text: string;
  kind: "heading" | "paragraph" | "list" | "row" | "cell" | "caption";
  /** Indices of its printed lines. */
  lines: number[];
  align: "left" | "center" | "right";
  /** How much further in the first line starts, in letter sizes. */
  indent: number;
  /** Where its text may go, in pixels of the upright page. */
  field: Bounds;
  /** The middle of its height is the middle of the field (cells). */
  middle: boolean;
  /** Written from top to bottom. */
  vertical: boolean;
  /** Cells: the space between the printed lines around them, and the table. */
  cell?: Bounds;
  table?: string;
  /** Title of a column. */
  header?: boolean;
  /** Below its title: what stands in one column looks alike. */
  column?: number;
  /** Its typeface has serifs: a whole page tells that better than one line of a photo. */
  serif?: boolean;
  /** Block or cell it is a part of, and what stands between it and the part before. */
  of: string;
  glue: string;
}

/** One piece on the paper, as fractions of the picture as it lies. */
export interface TranslateJob {
  id: string;
  /** What comes off the paper, line by line. */
  lines: { quad: Corner[]; text: string }[];
  text: string;
  align: Piece["align"];
  indent: number;
  middle: boolean;
  /** Lines run from top to bottom: the corners start at their first letter. */
  vertical: boolean;
  /** Titles are bold more often than not. */
  title: boolean;
  serif?: boolean;
  field: Corner[];
  /** Nothing is taken off outside of this. */
  clip?: Corner[];
  /** A stamp lies over it: what has another colour than the letters stays. */
  still?: boolean;
  /** What stands in one table has few sizes, in one column only one. */
  table?: string;
  column?: string;
}

/** Where a piece stands after it was set, as fractions of the picture. */
export interface Place {
  id: string;
  quad: Corner[];
  lines: { text: string; quad: Corner[] }[];
}

/** Texts by the id of their piece. */
export type Texts = Readonly<Record<string, string>>;

const boundsOf = (page: DocPage, lines: readonly number[]): Bounds => {
  const at = lines.flatMap((i) => page.lines[i]?.quad ?? []);
  return [Math.min(...at.map((p) => p.x)), Math.min(...at.map((p) => p.y)), Math.max(...at.map((p) => p.x)), Math.max(...at.map((p) => p.y))];
};
/** Height of a printed line; of one that runs downwards, its width. */
const tallOf = (page: DocPage, i: number): number => {
  const [x0, y0, x1, y1] = boundsOf(page, [i]);
  return page.lines[i]?.vertical ? x1 - x0 : y1 - y0;
};
const bare = (s: string): string => s.replace(/\s+/g, "");

type Part = Pick<Piece, "text" | "lines" | "glue">;

/** Words of forms that are spread to fill their line, two letters each. */
const SPREAD = new Set("合计 合計 总计 總計 小计 小計 金额 金額 单价 單價 数量 數量 备注 備註 名称 名稱 姓名 性别 性別 地址 电话 電話 日期 单位 單位 税额 稅額 税率 稅率 品名 规格 規格 序号 序號 编号 編號 项目 項目".split(" "));
/** "名　　称：…": the letters of a label stand apart; they are one word. */
function together(list: readonly number[], page: DocPage): number[][] {
  const text = (i: number): string => page.lines[i]!.text.trim();
  const out: number[][] = [];
  for (const i of list) {
    const before = out[out.length - 1];
    const last = before && page.lines[before[before.length - 1]!]!;
    const here = page.lines[i]!;
    const one = before?.map(text).join("") ?? "";
    const joins = last !== undefined && before!.every((n) => /^\p{Script=Han}$/u.test(text(n))) && (/^\p{Script=Han}\s*[:：]/u.test(text(i)) || SPREAD.has(one + text(i)));
    if (joins && Math.min(boundsOf(page, [i])[3], last.quad[2].y) - Math.max(boundsOf(page, [i])[1], last.quad[0].y) > 0.5 * (here.quad[3].y - here.quad[0].y)) before!.push(i);
    else out.push([i]);
  }
  return out;
}

/**
 * What is set apart on the paper is translated and set by itself: the pieces of a line ("Name:   Date:"),
 * lines that aren't one sentence. The whole when its parts can't be told apart.
 */
function partsOf(text: string, lines: readonly number[], page: DocPage, cell?: Bounds): Part[] {
  const boxOf = (i: number): Bounds => boundsOf(page, [i]);
  const each = (list: readonly number[], glue: string): Part[] => together(list, page).map((g, n) => ({ text: g.map((i) => page.lines[i]!.text).join(""), lines: g, glue: n === 0 ? glue : " " }));
  /** Next to each other with a gap that is no blank between words. */
  const apart = (list: readonly number[]): boolean => {
    const boxes = list.map(boxOf);
    return boxes.length > 1 && boxes.every((b, n) => n === 0 || b[0] - boxes[n - 1]![2] > 0.9 * (b[3] - b[1]));
  };
  /** Labels and values in a cell: a wrapped sentence would fill its lines. */
  const loose = (list: readonly number[]): boolean => {
    if (!cell || list.length < 2) return false;
    const boxes = list.map(boxOf);
    return boxes.slice(0, -1).some((b, n) => boxes[n + 1]![1] < b[3] - 0.4 * (b[3] - b[1]) || b[2] < cell[2] - 0.3 * (cell[2] - cell[0]));
  };
  const whole: Part[] = loose(lines) ? each(lines, "") : [{ text: text.replaceAll("\t", " "), lines: [...lines], glue: "" }];
  const said = text.split(/([\t\n])/);
  const parts: Part[] = [];
  for (let i = 0; i < said.length; i += 2) if (said[i]!.trim()) parts.push({ text: said[i]!.trim(), lines: [], glue: i > 0 ? said[i - 1]! : "" });
  let k = 0;
  let got = "";
  for (const i of lines) {
    const part = parts[k];
    if (!part) return whole;
    part.lines.push(i);
    got += bare(page.lines[i]?.text ?? "");
    if (got === bare(part.text)) (k++, (got = ""));
    else if (!bare(part.text).startsWith(got)) return whole;
  }
  if (k !== parts.length) return whole;
  // Two columns that ended up in one cell, a label with its value.
  const out: Part[] = [];
  for (const p of parts.flatMap((x) => (apart(x.lines) || loose(x.lines) ? each(x.lines, x.glue) : [x]))) {
    const before = out[out.length - 1];
    if (before && p.glue === "\t" && together([...before.lines, ...p.lines], page).length === 1) (before.text += p.text), before.lines.push(...p.lines);
    else out.push(p);
  }
  return out;
}

/**
 * How far a table leans, in pixels down per pixel to the right, by the words in it. Its edges are those in
 * the middle of the table: at its ends the printed ones lie higher or lower.
 */
function leaning(page: DocPage, lines: readonly number[]): number {
  const all = lines.flatMap((i) => {
    const l = page.lines[i];
    if (!l || l.vertical) return [];
    const [wide, down] = [l.quad[1].x - l.quad[0].x, l.quad[1].y - l.quad[0].y];
    return wide > 0 && Math.abs(down) < 0.2 * wide ? [{ wide, lean: down / wide }] : [];
  });
  // Long lines know it better.
  all.sort((a, b) => a.lean - b.lean);
  const half = all.reduce((n, l) => n + l.wide, 0) / 2;
  let sum = 0;
  return all.find((l) => (sum += l.wide) >= half)?.lean ?? 0;
}

const typeface = (style: Partial<TextStyle> | undefined): Pick<Piece, "serif"> => (style?.family ? { serif: style.family === "serif" } : {});

/** Several texts in one cell: a name at its left, a number at its right end. */
function sideOf(page: DocPage, lines: readonly number[], cell: Bounds, usual: Piece["align"]): Piece["align"] {
  const own = boundsOf(page, lines);
  const tall = Math.min(...lines.map((i) => tallOf(page, i)));
  const [before, behind] = [own[0] - cell[0], cell[2] - own[2]];
  return before > 3 * tall && behind < 1.2 * tall ? "right" : behind > 3 * tall && before < 1.2 * tall ? "left" : usual;
}

/** Everything on a page that has words. Stamps stay what they are. */
export function piecesOf(page: DocPage): Piece[] {
  const out: Omit<Piece, "field">[] = [];
  const isVertical = (lines: readonly number[]): boolean => lines.length > 0 && lines.every((i) => page.lines[i]?.vertical);
  for (const b of page.blocks) {
    if (b.type === "stamp") continue;
    if (b.type === "table") {
      const lean = leaning(page, b.cells.flatMap((c) => c.lines));
      const across = columnsAcross(page, b);
      const [midX, midY] = [across, b.rowEdges].map((e) => ((e[0] ?? 0) + (e[e.length - 1] ?? 0)) / 2) as [number, number];
      for (const c of b.cells) {
        if (!c.text.trim() || c.lines.length === 0) continue;
        const of = cellId(b, c);
        const [x0, x1] = [across[c.column] ?? c.box[0], across[c.column + c.columnSpan] ?? c.box[2]].sort((m, n) => m - n) as [number, number];
        const [y0, y1] = [b.rowEdges[c.row] ?? c.box[1], b.rowEdges[c.row + c.rowSpan] ?? c.box[3]];
        const [right, down] = [-lean * ((y0 + y1) / 2 - midY), lean * ((x0 + x1) / 2 - midX)];
        // An edge that isn't printed is a guess: the words know better where they stand.
        const own = boundsOf(page, c.lines);
        const more = 0.2 * Math.min(...c.lines.map((i) => tallOf(page, i)));
        const cell: Bounds = [
          c.borders.left ? x0 + right : Math.min(x0 + right, own[0] - more),
          c.borders.top ? y0 + down : Math.min(y0 + down, own[1] - more),
          c.borders.right ? x1 + right : Math.max(x1 + right, own[2] + more),
          c.borders.bottom ? y1 + down : Math.max(y1 + down, own[3] + more),
        ];
        const parts = partsOf(c.text, c.lines, page, cell);
        parts.forEach((p, n) => out.push({ ...p, id: parts.length > 1 ? `${of}p${n}` : of, kind: "cell", align: parts.length > 1 ? sideOf(page, p.lines, cell, c.align) : c.align, indent: 0, middle: parts.length === 1 && c.valign === "middle", vertical: isVertical(p.lines), of, cell, table: b.id, header: c.row < b.headerRows, ...typeface(c.style), ...(c.row >= b.headerRows && parts.length === 1 && c.columnSpan === 1 ? { column: c.column } : {}) }));
      }
      continue;
    }
    if (b.type === "figure") {
      // Words in a picture have nothing to do with each other.
      const words = b.lines.filter((i) => page.lines[i]?.text.trim());
      words.forEach((i, n) => out.push({ id: `${b.id}p${n}`, text: page.lines[i]!.text, kind: "caption", lines: [i], align: "center", indent: 0, middle: true, vertical: isVertical([i]), of: b.id, glue: n > 0 ? "\n" : "" }));
      continue;
    }
    if (!b.text.trim() || b.lines.length === 0) continue;
    const kind = b.role === "title" || b.role === "heading" ? "heading" : b.role === "list" ? "list" : b.role === "caption" ? "caption" : "paragraph";
    const parts = partsOf(b.text, b.lines, page);
    const tabs = b.text.includes("\t");
    parts.forEach((p, n) =>
      out.push({
        ...p,
        id: parts.length > 1 ? `${b.id}p${n}` : b.id,
        kind: tabs && parts.length > 1 ? "row" : kind,
        align: b.align === "justify" || tabs ? "left" : b.align,
        indent: n === 0 && p.lines.length > 1 && b.style.size > 0 ? b.indent.first / b.style.size : 0,
        middle: false,
        vertical: isVertical(p.lines),
        of: b.id,
        ...typeface(b.style),
      }),
    );
  }
  return fields(page, out);
}

/** How far each piece may reach before it meets something else. */
function fields(page: DocPage, pieces: Omit<Piece, "field">[]): Piece[] {
  const own = pieces.map((p) => boundsOf(page, p.lines));
  const taken = new Set(pieces.flatMap((p) => p.lines));
  /** Everything one must not run into, with the piece it belongs to. */
  const things: { box: Bounds; of: number }[] = [
    ...pieces.flatMap((p, of) => p.lines.map((i) => ({ box: boundsOf(page, [i]), of }))),
    ...page.lines.flatMap((_, i) => (taken.has(i) ? [] : [{ box: boundsOf(page, [i]), of: -1 }])),
    ...page.blocks.flatMap((b) => (b.type === "table" || (b.type === "figure" && b.lines.length === 0) ? [{ box: b.box, of: -1 }] : [])),
  ];
  const [left, right] = [Math.min(page.width, ...own.map((b) => b[0])), Math.max(0, ...own.map((b) => b[2]))];
  return pieces.map((p, n) => {
    const [x0, y0, x1, y1] = own[n]!;
    const tall = Math.max(1, Math.min(...p.lines.map((i) => tallOf(page, i))));
    const { cell } = p;
    if (p.vertical) return { ...p, field: own[n]! };
    let [a, t, b, c] = cell ? [cell[0] + 0.25 * tall, p.middle ? cell[1] + 0.12 * tall : y0, cell[2] - 0.25 * tall, cell[3] - 0.12 * tall] : [left, y0, right, Math.min(page.height, y1 + 1.6 * tall)];
    for (const { box, of } of things) {
      if (of === n || (cell && of === -1)) continue;
      if (Math.min(y1, box[3]) - Math.max(y0, box[1]) > 0.2 * Math.min(tall, box[3] - box[1])) {
        if (box[0] >= x1 - 0.4 * tall) b = Math.min(b, box[0] - 0.6 * tall);
        if (box[2] <= x0 + 0.4 * tall) a = Math.max(a, box[2] + 0.6 * tall);
      }
    }
    if (p.lines.length === 1 && !cell && p.kind !== "heading" && p.kind !== "list") {
      // A short label doesn't become a sentence across the whole form. (Headings and the entries of a list have their line for themselves.)
      const more = Math.max(7 * tall, 0.9 * (x1 - x0));
      [a, b] = [Math.max(a, x0 - more), Math.min(b, x1 + more)];
    }
    [a, b] = [Math.min(a, x0), Math.max(b, x1)];
    for (const { box, of } of things) if (of !== n && !(cell && of === -1) && Math.min(b, box[2]) - Math.max(a, box[0]) > 0.3 * tall && box[1] >= y1 - 0.4 * tall) c = Math.min(c, box[1] - 0.2 * tall);
    return { ...p, field: [a, Math.min(t, y0), b, Math.max(c, y1)] };
  });
}

/** What the engine has to set: pieces whose translation is different from what is printed. */
export function jobsOf(page: DocPage, pieces: readonly Piece[], texts: Texts): TranslateJob[] {
  const corner = (p: { x: number; y: number }): Corner => {
    const q = lay(p, page);
    return [q.x, q.y];
  };
  const box = ([x0, y0, x1, y1]: Bounds): Corner[] => [corner({ x: x0, y: y0 }), corner({ x: x1, y: y0 }), corner({ x: x1, y: y1 }), corner({ x: x0, y: y1 })];
  return pieces.flatMap((p) => {
    const text = texts[p.id]?.trim();
    if (!text || bare(text) === bare(p.text)) return [];
    const air = Math.max(4, 0.1 * Math.min(...p.lines.map((i) => tallOf(page, i))));
    const inner: Bounds | null = p.cell ? [p.cell[0] + air, p.cell[1] + air, p.cell[2] - air, p.cell[3] - air] : null;
    /** The line around a cell must not be taken for a letter. */
    const within = (q: { x: number; y: number }) => (inner ? { x: Math.min(inner[2], Math.max(inner[0], q.x)), y: Math.min(inner[3], Math.max(inner[1], q.y)) } : q);
    const lines = p.lines.flatMap((i) => {
      const l = page.lines[i];
      if (!l) return [];
      const [a, b, c, d] = l.quad;
      return [{ quad: (p.vertical ? [b, c, d, a] : [a, b, c, d]).map((q) => corner(within(q))), text: l.text }];
    });
    return [
      {
        id: p.id,
        lines,
        text,
        align: p.align,
        indent: p.indent,
        middle: p.middle,
        vertical: p.vertical,
        title: p.kind === "heading" || p.header === true,
        ...(p.serif === undefined ? {} : { serif: p.serif }),
        field: box(inner ? [Math.max(inner[0], p.field[0]), Math.max(inner[1], p.field[1]), Math.min(inner[2], p.field[2]), Math.min(inner[3], p.field[3])] : p.field),
        ...(inner ? { clip: box(inner) } : {}),
        ...(p.lines.some((i) => stamped(page, boundsOf(page, [i]))) ? { still: true } : {}),
        ...(p.table ? { table: p.table } : {}),
        ...(p.table && p.column !== undefined ? { column: `${p.table}/${p.column}` } : {}),
      },
    ];
  });
}

/** The page with the other words: same blocks, same places. What has no translation stays. */
export function pageIn(page: DocPage, pieces: readonly Piece[], texts: Texts): DocPage {
  const said = (of: string): string | null => {
    const own = pieces.filter((p) => p.of === of);
    return own.some((p) => texts[p.id] !== undefined) ? own.map((p) => p.glue + (texts[p.id] ?? p.text)).join("") : null;
  };
  return {
    ...page,
    blocks: page.blocks.map((b) => {
      if (b.type === "table") return { ...b, cells: b.cells.map((c) => ({ ...c, text: said(cellId(b, c)) ?? c.text })) };
      const text = said(b.id);
      if (text === null) return b;
      // Marks for parts of the old text mean nothing in the new one.
      return b.type === "text" ? { ...b, text, runs: undefined } : { ...b, text };
    }),
  };
}

/** The printed lines of a piece, as fractions of the picture. */
export const linesAt = (page: DocPage, piece: Piece): Corner[][] =>
  piece.lines.flatMap((i) => {
    const l = page.lines[i];
    return l ? [l.quad.map((q): Corner => { const p = lay(q, page); return [p.x, p.y]; })] : [];
  });

/** The piece under a finger. `aspect` = width / height of the page; `reach` in page widths. */
export function pieceAt(places: readonly Pick<Place, "id" | "quad">[], x: number, y: number, aspect: number, reach: number): string | null {
  let best: string | null = null;
  let least = reach;
  const px = x, py = y / aspect;
  for (const { id, quad } of places) {
    const q = quad.map(([a, b]) => [a, b / aspect] as const);
    // Outside of an edge by how much; the corners run clockwise.
    let out = -Infinity;
    for (let i = 0; i < q.length; i++) {
      const [ax, ay] = q[i]!, [bx, by] = q[(i + 1) % q.length]!;
      const long = Math.hypot(bx - ax, by - ay) || 1;
      out = Math.max(out, ((py - ay) * (bx - ax) - (px - ax) * (by - ay)) / -long);
    }
    if (out < least) (least = Math.max(0, out)), (best = id);
    if (out <= 0) return id;
  }
  return best;
}

type Box = [x0: number, y0: number, x1: number, y1: number];
const boxOf = (quad: readonly Corner[]): Box => [Math.min(...quad.map((q) => q[0])), Math.min(...quad.map((q) => q[1])), Math.max(...quad.map((q) => q[0])), Math.max(...quad.map((q) => q[1]))];

/** What can be read on the page after it was set, line by line, as fractions of the picture: the new words where they stand, everything else where it was. */
export function wordsIn(page: DocPage, pieces: readonly Piece[], places: readonly Place[]): { text: string; box: Box }[] {
  const set = new Map(places.map((p) => [p.id, p]));
  const old = (i: number) => {
    const l = page.lines[i]!;
    return l.text.trim() ? [{ text: l.text, box: boxOf(l.quad.map((q): Corner => { const p = lay(q, page); return [p.x, p.y]; })) }] : [];
  };
  const own = new Set(pieces.flatMap((p) => p.lines));
  return [
    ...pieces.flatMap((p) => set.get(p.id)?.lines.filter((l) => l.text).map((l) => ({ text: l.text, box: boxOf(l.quad) })) ?? p.lines.flatMap(old)),
    ...page.lines.flatMap((_, i) => (own.has(i) ? [] : old(i))),
  ];
}
