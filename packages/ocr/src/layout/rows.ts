/** Lines of print: everything that stands at the same height, from left to right. */
import type { Item } from "./items.ts";

export interface Row {
  /** Sorted from left to right. */
  items: Item[];
  y0: number;
  y1: number;
  cy: number;
  size: number;
}

/** A piece of a row between two blanks. Several pieces can belong to one item. */
export interface Piece {
  item: Item;
  x0: number;
  x1: number;
  /** First and last + 1 character in the item. */
  from: number;
  to: number;
}

export const isAcross = (i: Item): boolean => !i.turned;

export function visualRows(items: readonly Item[]): Row[] {
  const rows: Row[] = [];
  for (const i of items.slice().sort((a, b) => a.cy - b.cy)) {
    let best: Row | null = null;
    let bestShare = 0.55;
    for (let k = rows.length - 1; k >= 0 && k > rows.length - 7; k--) {
      const r = rows[k]!;
      const small = Math.min(i.size, r.size) * 1.2;
      const overlap = Math.min(i.cy + 0.6 * i.size, r.cy + 0.6 * r.size) - Math.max(i.cy - 0.6 * i.size, r.cy - 0.6 * r.size);
      if (overlap / small < bestShare) continue;
      // Text above text is two rows, however close they are.
      if (r.items.some((o) => Math.min(o.x1, i.x1) - Math.max(o.x0, i.x0) > 0.3 * small)) continue;
      best = r;
      bestShare = overlap / small;
    }
    if (best) best.items.push(i);
    else rows.push((best = { items: [i], y0: 0, y1: 0, cy: i.cy, size: i.size }));
    settle(best);
  }
  for (const r of rows) r.items.sort((a, b) => a.x0 - b.x0);
  return rows.sort((a, b) => a.cy - b.cy);
}

function settle(r: Row): void {
  let w = 0;
  let c = 0;
  let s = 0;
  for (const i of r.items) {
    const n = Math.min(12, i.text.length) + 1;
    w += n;
    c += i.cy * n;
    s += i.size * n;
  }
  r.cy = c / w;
  r.size = s / w;
  r.y0 = Math.min(...r.items.map((i) => i.y0));
  r.y1 = Math.max(...r.items.map((i) => i.y1));
}

export function piecesOf(row: Pick<Row, "items">): Piece[] {
  const out: Piece[] = [];
  for (const item of row.items) {
    let from = 0;
    let x0 = item.x0;
    for (const g of item.gaps) {
      out.push({ item, x0, x1: g.x0, from, to: g.index });
      from = g.index;
      x0 = g.x1;
    }
    out.push({ item, x0, x1: item.x1, from, to: Array.from(item.text).length });
  }
  return out;
}
