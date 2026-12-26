/** Compares a read page with the truth: characters, reading order, tables, headings and paragraphs. */
import { lineChars } from "../../src/document.ts";
import type { DocPage, TableBlock, TextBlock } from "../../src/types.ts";
import { editDistance, fold, similarity } from "./alike.ts";
import type { PageTruth, TruthBlock, TruthTable } from "./truth.ts";

type Box = readonly [number, number, number, number];
const overlap = (a: Box, b: Box): number => Math.max(0, Math.min(a[2], b[2]) - Math.max(a[0], b[0])) * Math.max(0, Math.min(a[3], b[3]) - Math.max(a[1], b[1]));
const area = (a: Box): number => Math.max(1, (a[2] - a[0]) * (a[3] - a[1]));
const iou = (a: Box, b: Box): number => overlap(a, b) / (area(a) + area(b) - overlap(a, b));

export interface Score {
  chars: number;
  charErrors: number;
  /** Pairs of neighbouring blocks, and how many follow each other correctly. */
  pairs: number;
  pairsRight: number;
  tables: number;
  tablesFound: number;
  tablesExact: number;
  cells: number;
  cellsStructure: number;
  cellsRight: number;
  falseTables: number;
  headings: number;
  headingsFound: number;
  falseHeadings: number;
  /** Paragraphs, list items, captions: kept as one block with the right text. */
  paragraphs: number;
  paragraphsRight: number;
  stamps: number;
  stampsFound: number;
  figures: number;
  figuresFound: number;
  /** What went wrong, for reading. */
  notes: string[];
}

export const EMPTY: Score = { chars: 0, charErrors: 0, pairs: 0, pairsRight: 0, tables: 0, tablesFound: 0, tablesExact: 0, cells: 0, cellsStructure: 0, cellsRight: 0, falseTables: 0, headings: 0, headingsFound: 0, falseHeadings: 0, paragraphs: 0, paragraphsRight: 0, stamps: 0, stampsFound: 0, figures: 0, figuresFound: 0, notes: [] };

export function add(a: Score, b: Score): Score {
  const out = { ...a, notes: [...a.notes, ...b.notes] };
  for (const k of Object.keys(EMPTY) as (keyof Score)[]) if (k !== "notes") (out[k] as number) = (a[k] as number) + (b[k] as number);
  return out;
}

/** Characters whose centre lies in a box, in reading order. Character by character, because detectors join neighbouring cells. */
function textIn(page: DocPage, box: Box): string {
  const vertical = page.vertical;
  const lines: { key: number; at: number; text: string }[] = [];
  const pad = 3;
  let size = 40;
  for (const l of page.lines) {
    if (l.bounds[2] < box[0] - pad || l.bounds[0] > box[2] + pad || l.bounds[3] < box[1] - pad || l.bounds[1] > box[3] + pad) continue;
    let text = "";
    let x = 0;
    let y = 0;
    for (const c of lineChars(l)) {
      const cx = (c.quad[0].x + c.quad[2].x) / 2;
      const cy = (c.quad[0].y + c.quad[2].y) / 2;
      if (cx < box[0] - pad || cx > box[2] + pad || cy < box[1] - pad || cy > box[3] + pad) continue;
      if (!text) [x, y] = [cx, cy];
      text += c.text;
    }
    if (!text) continue;
    size = Math.min(size, vertical ? l.bounds[2] - l.bounds[0] : l.bounds[3] - l.bounds[1]);
    lines.push({ key: vertical ? -x : y, at: vertical ? y : x, text });
  }
  const step = size * 0.7;
  return lines
    .sort((a, b) => a.key - b.key)
    .reduce<{ key: number; parts: { at: number; text: string }[] }[]>((rows, l) => {
      const row = rows[rows.length - 1];
      if (row && l.key - row.key < step) row.parts.push(l);
      else rows.push({ key: l.key, parts: [l] });
      return rows;
    }, [])
    .map((r) => r.parts.sort((a, b) => a.at - b.at).map((p) => p.text).join(""))
    .join("");
}

export function scorePage(page: DocPage, truth: PageTruth): Score {
  const s: Score = { ...EMPTY, notes: [] };

  // Characters: one block or table at a time, so that a wrong order is not counted here.
  for (const b of truth.blocks) {
    if (b.role === "figure" || b.role === "stamp") continue;
    const pieces: { text: string; box: Box }[] = b.table ? rowsOf(b.table) : [{ text: b.text, box: b.box }];
    for (const p of pieces) {
      const want = fold(p.text);
      if (!want) continue;
      const got = fold(textIn(page, p.box));
      const e = Math.min(want.length, editDistance(got, want));
      s.chars += want.length;
      s.charErrors += e;
      if (e && s.notes.length < 60) s.notes.push(`text ${e}: "${got.slice(0, 90)}" ≠ "${want.slice(0, 90)}"`);
    }
  }

  // Reading order: in which block of the output does each block's text stand?
  const at = new Map<TruthBlock, number>();
  for (const b of truth.blocks) {
    if (b.role === "figure" || b.role === "stamp" || b.role === "header" || b.role === "footer" || b.role === "pageNumber") continue;
    let best = -1;
    let most = 0;
    page.blocks.forEach((o, i) => {
      if (o.type === "stamp" || o.type === "figure") return;
      const v = overlap(o.box, b.box);
      if (v > most) [most, best] = [v, i];
    });
    if (best < 0) continue;
    const o = page.blocks[best]!;
    // Two texts in one block: their places in its text.
    const inside = Math.max(0, find(fold(o.type === "table" ? "" : o.text), fold(b.text).slice(0, 8)));
    at.set(b, best * 1e5 + inside);
  }
  const order = [...at.values()];
  for (let i = 1; i < order.length; i++) {
    s.pairs++;
    if (order[i]! >= order[i - 1]!) s.pairsRight++;
    else s.notes.push(`order: "${[...at.keys()][i]!.text.slice(0, 20) || "table"}" comes before "${[...at.keys()][i - 1]!.text.slice(0, 20) || "table"}"`);
  }

  // Tables.
  const tables = page.blocks.filter((b): b is TableBlock => b.type === "table");
  const matched = new Set<TableBlock>();
  for (const b of truth.blocks) {
    if (!b.table) continue;
    s.tables++;
    s.cells += b.table.cells.length;
    const best = tables.filter((t) => !matched.has(t)).map((t) => ({ t, v: iou(t.box, b.box) })).sort((x, y) => y.v - x.v)[0];
    if (!best || best.v < 0.3) {
      s.notes.push(`table missing: ${b.table.rows}×${b.table.columns}`);
      continue;
    }
    matched.add(best.t);
    s.tablesFound++;
    const c = compareTable(best.t, b.table);
    s.cellsStructure += c.structure;
    s.cellsRight += c.right;
    if (c.right === b.table.cells.length && best.t.rows === b.table.rows && best.t.columns === b.table.columns) s.tablesExact++;
    else s.notes.push(`table ${best.t.rows}×${best.t.columns} (${best.t.ruling}) for ${b.table.rows}×${b.table.columns}: ${c.right}/${b.table.cells.length} cells; ${c.notes.slice(0, 6).join("; ")}`);
  }
  for (const t of tables) if (!matched.has(t)) {
    s.falseTables++;
    s.notes.push(`false table ${t.rows}×${t.columns} at ${t.box.map(Math.round)}: ${t.cells.map((c) => c.text).join("|").slice(0, 80)}`);
  }

  // Headings and paragraphs.
  const texts = page.blocks.filter((b): b is TextBlock => b.type === "text");
  const isHead = (b: TextBlock) => b.role === "title" || b.role === "heading";
  const taken = new Set<TextBlock>();
  for (const b of truth.blocks) {
    if (b.role === "title" || b.role === "heading") {
      s.headings++;
      const hit = texts.find((t) => isHead(t) && !taken.has(t) && similarity(t.text, b.text) >= 0.85);
      if (hit) {
        s.headingsFound++;
        taken.add(hit);
      } else s.notes.push(`heading missed: "${b.text.slice(0, 40)}" is ${texts.find((t) => fold(t.text).includes(fold(b.text).slice(0, 8)))?.role ?? "gone"}`);
    } else if (b.role === "paragraph" || b.role === "list" || b.role === "caption") {
      if (!fold(b.text)) continue;
      s.paragraphs++;
      // Texts set apart on one line may come as one block with tabs.
      const hit = texts.find((t) => similarity(t.text, b.text) >= 0.9 || (t.text.includes("\t") && t.text.split("\t").some((x) => similarity(x, b.text) >= 0.9)));
      if (hit) s.paragraphsRight++;
      else {
        const near = texts.map((t) => ({ t, v: overlap(t.box, b.box) })).sort((x, y) => y.v - x.v)[0];
        s.notes.push(`${b.role}: "${b.text.slice(0, 50)}" → "${near && near.v > 0 ? `${near.t.role} ${near.t.text.slice(0, 60)}` : "-"}"`);
      }
    }
  }
  for (const t of texts) if (isHead(t) && !taken.has(t)) {
    s.falseHeadings++;
    s.notes.push(`false heading: "${t.text.slice(0, 40)}"`);
  }

  // Stamps and figures by place.
  for (const b of truth.blocks) {
    if (b.role !== "stamp" && b.role !== "figure") continue;
    const found = page.blocks.some((x) => (b.role === "stamp" ? x.type === "stamp" : x.type === "figure") && iou(x.box, b.box) > 0.5);
    if (b.role === "stamp") {
      s.stamps++;
      if (found) s.stampsFound++;
    } else {
      s.figures++;
      if (found) s.figuresFound++;
    }
    if (!found) s.notes.push(`${b.role} missed at ${b.box.map(Math.round)}`);
  }
  return s;
}

/** Position of `key`, allowing one wrong character. */
function find(text: string, key: string): number {
  const exact = text.indexOf(key);
  if (exact >= 0) return exact;
  for (let i = 0; i + key.length <= text.length; i++) {
    let bad = 0;
    for (let k = 0; k < key.length && bad < 3; k++) if (text[i + k] !== key[k]) bad++;
    if (bad <= Math.max(1, Math.floor(key.length / 5))) return i;
  }
  return -1;
}

/** Cells as separate pieces of text. */
const rowsOf = (t: TruthTable): { text: string; box: Box }[] => t.cells.map((c) => ({ text: c.text, box: c.box }));

function compareTable(got: TableBlock, want: TruthTable): { structure: number; right: number; notes: string[] } {
  const by = new Map(got.cells.map((c) => [`${c.row},${c.column}`, c]));
  let structure = 0;
  let right = 0;
  const notes: string[] = [];
  for (const w of want.cells) {
    const g = by.get(`${w.row},${w.column}`);
    if (!g || g.rowSpan !== w.rowSpan || g.columnSpan !== w.columnSpan) {
      notes.push(`${w.row},${w.column} ${w.rowSpan}×${w.columnSpan} "${w.text.slice(0, 16)}" → ${g ? `${g.rowSpan}×${g.columnSpan} "${g.text.slice(0, 16)}"` : "no cell"}`);
      continue;
    }
    structure++;
    if (similarity(g.text, w.text) >= 0.9) right++;
    else notes.push(`${w.row},${w.column} "${w.text.slice(0, 24)}" → "${g.text.slice(0, 24)}"`);
  }
  return { structure, right, notes };
}
