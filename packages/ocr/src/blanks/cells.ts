/** Which empty cells of a table are there to be filled in, and what they ask for. */
import type { Box } from "./ink.ts";
import { holds, type Piece } from "./pieces.ts";
import type { Comb, Tick } from "./shapes.ts";

/** A cell with what is in it. */
export interface Slot extends Box {
  text: string;
  pieces: Piece[];
  /** Something to fill in stands in it: boxes, small cells, lines, room between two words. */
  open: boolean;
}

export interface CellName {
  label: string;
  /** The cell that names the row or the group of rows. */
  section?: string;
}

const overlap = (a0: number, a1: number, b0: number, b1: number): number => Math.min(a1, b1) - Math.max(a0, b0);
const NUMERIC = /^[\s\d.,:：%/$€£¥￥+\-–−()~～NTUSD元]+$/;
/** Columns that are filled in although the rows are printed: how many, a signature, a tick. */
const INPUT = /數量|数量|訂購|订购|件數|件数|簽|签|確認|确认|勾選|勾选|是否|小計|小计|合計|合计|結果|结果|評分|评分|\b(?:qty|quantity|order(?:ed)?|total|amount|sign(?:ature|ed)?|initials?|check(?:ed)?|yes|no|menge|anzahl|summe|unterschrift|bemerkung|quantit[ée]|cantidad|firma|quantit[àa]|quantidade|assinatura)\b|数|個数|수량|서명/i;
const REMARK = /備註|备注|說明|说明|備考|비고|remarks?|notes?|comments?|bemerkung|remarque|observa|note/i;

/** Print that nobody could read. */
export const UNREAD = "\ufffd";

/** `inked`: whether there is print in a cell although no text was read there. */
export function slotsOf(cells: readonly Box[], pieces: readonly Piece[], ticks: readonly Tick[], combs: readonly Comb[], open: readonly Box[], inked: (c: Box) => boolean): Slot[] {
  const inside = (b: Box, c: Box) => holds(c, (b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2);
  const home = (b: Box) => cells.find((c) => c !== b && inside(b, c));
  const full = new Set([...ticks, ...combs, ...open].map(home));
  return cells.map((c) => {
    const own = pieces.filter((p) => p.cell === c).sort((a, b) => (Math.abs(a.cy - b.cy) < 0.5 * a.em ? a.x0 - b.x0 : a.cy - b.cy));
    const text = own.map((p) => p.text).join(own.some((p) => /[\u2e80-\u9fff\uac00-\ud7a3]/.test(p.text)) ? "" : " ").replace(/[□☐▢◻○◯◦]/g, "").trim();
    return { ...c, pieces: own, text: text || (!full.has(c) && inked(c) ? UNREAD : ""), open: full.has(c) };
  });
}

export class Table {
  private readonly slots: readonly Slot[];
  private readonly em: number;
  /** Cells below a row of titles → their title. */
  private readonly titles = new Map<Slot, Slot>();
  private readonly bodies = new Map<Slot, Slot[]>();

  constructor(slots: readonly Slot[], em: number) {
    this.slots = slots;
    this.em = em;
    for (const row of this.rows()) this.readTitles(row);
  }

  private contains(a: Box, b: Box): boolean {
    return a.x0 <= b.x0 + 2 && a.x1 >= b.x1 - 2 && a.y0 <= b.y0 + 2 && a.y1 >= b.y1 - 2;
  }

  private beside(s: Slot, dir: "left" | "right" | "up" | "down"): Slot | undefined {
    const near = 0.5 * this.em;
    let best: Slot | undefined;
    let most = 0;
    for (const t of this.slots) {
      if (t === s) continue;
      const gap = dir === "left" ? s.x0 - t.x1 : dir === "right" ? t.x0 - s.x1 : dir === "up" ? s.y0 - t.y1 : t.y0 - s.y1;
      if (Math.abs(gap) > near || this.contains(s, t) || this.contains(t, s)) continue;
      const flat = dir === "left" || dir === "right";
      const o = flat ? overlap(s.y0, s.y1, t.y0, t.y1) / Math.min(s.y1 - s.y0, t.y1 - t.y0) : overlap(s.x0, s.x1, t.x0, t.x1) / Math.min(s.x1 - s.x0, t.x1 - t.x0);
      if (o > 0.5 && o > most) [best, most] = [t, o];
    }
    return best;
  }

  private sameColumn(a: Slot, b: Slot): boolean {
    return Math.abs(a.x0 - b.x0) < 0.5 * this.em && Math.abs(a.x1 - b.x1) < 0.5 * this.em;
  }

  private sameRow(a: Slot, b: Slot): boolean {
    return Math.abs(a.y0 - b.y0) < 0.45 * this.em && Math.abs(a.y1 - b.y1) < 0.45 * this.em;
  }

  /** Cells of equal height side by side, from left to right. */
  private rows(): Slot[][] {
    const done = new Set<Slot>();
    const out: Slot[][] = [];
    for (const s of this.slots.slice().sort((a, b) => a.y0 - b.y0 || a.x0 - b.x0)) {
      if (done.has(s)) continue;
      const row = [s];
      done.add(s);
      for (let r = this.beside(s, "right"); r && this.sameRow(s, r) && !done.has(r); r = this.beside(r, "right")) {
        row.push(r);
        done.add(r);
      }
      for (let l = this.beside(s, "left"); l && this.sameRow(s, l) && !done.has(l); l = this.beside(l, "left")) {
        row.unshift(l);
        done.add(l);
      }
      out.push(row);
    }
    return out;
  }

  /** A row where every cell holds words, with cells of the same width under most of them. The corner of a table may be empty. */
  private readTitles(row: Slot[]): void {
    const own = row.filter((s, i) => s.text || i > 0);
    if (own.length < 2 || own.some((s) => !s.text || s.open || NUMERIC.test(s.text) || s.text.length > 40)) return;
    // Under a row of titles there are no others: these are values.
    if (own.some((s) => this.titles.has(s))) return;
    // The list ends where a cell reaches over two of its columns: a total, a line for signatures.
    const wide = this.slots.filter((c) => c.y0 > own[0]!.y0 && own.filter((t) => (t.x0 + t.x1) / 2 > c.x0 && (t.x0 + t.x1) / 2 < c.x1).length > 1 && !own.some((t) => this.contains(c, t)));
    const below = own.map((s) => {
      const list: Slot[] = [];
      for (let d = this.beside(s, "down"); d && this.sameColumn(s, d); d = this.beside(d, "down")) {
        const at = d;
        if (wide.some((c) => overlap(c.y0, c.y1, at.y0, at.y1) > 0.5 * (at.y1 - at.y0))) break;
        list.push(d);
      }
      return list;
    });
    if (below.filter((l) => l.length).length < 0.6 * own.length || own.length < 2) return;
    own.forEach((s, i) => {
      this.bodies.set(s, below[i]!);
      for (const d of below[i]!) this.titles.set(d, s);
    });
  }

  private rowOf(s: Slot): Slot[] {
    const out: Slot[] = [];
    for (let l = this.beside(s, "left"); l && out.length < 40; l = this.beside(l, "left")) out.unshift(l);
    out.push(s);
    for (let r = this.beside(s, "right"); r && out.length < 80; r = this.beside(r, "right")) out.push(r);
    return out;
  }

  /** The words at the start of its row, and the title of its column: for the boxes of a list of questions. */
  crossing(s: Slot): { row?: string; column?: string } {
    const title = this.titles.get(s)?.text;
    const head = this.rowOf(s).find((c) => c.text && !NUMERIC.test(c.text) && c.x1 <= s.x0 + 4);
    return { ...(head ? { row: head.text } : {}), ...(title ? { column: title } : {}) };
  }

  /** The label of the cell at the left, for what stands inside a cell. */
  named(s: Slot): CellName | null {
    const l = this.beside(s, "left");
    if (!l || !l.text || l.open || this.titles.has(l) || NUMERIC.test(l.text)) return null;
    return { label: l.text, ...this.section(l) };
  }

  /** The cell over several rows at the left of a box that has its label inside. */
  beyond(s: Slot): { section?: string } {
    return this.section(s);
  }

  /** A cell over several rows at the left of a label: 「緊急聯絡人」 beside name and telephone. */
  private section(l: Slot): { section?: string } {
    const s = this.beside(l, "left");
    return s?.text && !s.open && !NUMERIC.test(s.text) && s.y1 - s.y0 > 1.6 * (l.y1 - l.y0) ? { section: s.text } : {};
  }

  /** What an empty cell asks for; null: it is just empty. */
  name(s: Slot): CellName | null {
    const title = this.titles.get(s);
    const l = this.beside(s, "left");
    if (title) return this.underTitle(s, title);
    if (l?.text && !l.open && !this.titles.has(l) && !NUMERIC.test(l.text) && l.text.length <= 60 && !/[。]$/.test(l.text)) return { label: l.text, ...this.section(l) };
    const u = this.beside(s, "up");
    if (u?.text && !u.open && !this.titles.has(u) && this.sameColumn(u, s) && !NUMERIC.test(u.text) && u.text.length <= 40 && (!l || l.text === "")) return { label: u.text };
    return null;
  }

  private underTitle(s: Slot, title: Slot): CellName | null {
    const row = this.rowOf(s);
    const first = row.find((c) => c.text && !NUMERIC.test(c.text) && c.x1 <= s.x0 + 4 && !c.open);
    const group = [...this.bodies.keys()].filter((t) => this.sameRow(t, title)).sort((a, b) => a.x0 - b.x0);
    const column = (t: Slot) => this.bodies.get(t) ?? [];
    // Printed values make it a list to read, not to fill in. The first columns may number the rows and name the things.
    const values = group.slice(1).flatMap(column).filter((c) => c.text && !c.open);
    const start = this.beside(group[0]!, "left");
    // The words at the start of the row say whom or what it is about; so does a cell beside the whole list.
    const about = first && first.x1 <= group[0]!.x1 + 4 ? first.text : start?.text && start.y1 - start.y0 > 1.6 * (title.y1 - title.y0) ? start.text : undefined;
    const name: CellName = { label: title.text, ...(about ? { section: about } : {}) };
    if (!values.length) return name;
    if (column(title).some((c) => c.text) || !row.some((c) => c.text)) return null;
    const open = (t: Slot) => !column(t).some((c) => c.text) && INPUT.test(t.text) && !REMARK.test(t.text);
    return open(title) || (REMARK.test(title.text) && group.some(open)) ? name : null;
  }
}
