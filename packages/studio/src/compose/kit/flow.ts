/**
 * Content over pages: things of known height are stacked into columns, headings stay with what
 * follows them, paragraphs break between lines but never leave a single line behind.
 */
import type { Ctx } from "../types.ts";
import type { RichBlock } from "./rich.ts";
import { type Fill, put, type TypeBlock } from "./type.ts";

export interface Item {
  h: number;
  /** Space above; dropped at the top of a column, multiplied by the column's `air`. */
  before: number;
  /** Must not be the last thing in a column. */
  keep?: boolean;
  /** Smallest piece that may stand at the end of a column (default: all of it). */
  min?: number;
  /** `gap` is the space really left above it. */
  paint(ctx: Ctx, x: number, y: number, gap: number): void;
  /** Cut so that the first part is at most `room` high. `null`: not here. */
  split?(room: number): readonly [Item, Item] | null;
}

export interface Placed {
  item: Item;
  y: number;
  gap: number;
}
export interface Column {
  items: Placed[];
  /** Height used. */
  used: number;
  /** Sum of the gaps, before `air`. */
  gaps: number;
}

/** Fill columns of the given heights (`height(0)`, `height(1)`…). */
export function fillColumns(items: readonly Item[], height: (column: number) => number, air = 1): Column[] {
  const queue = [...items];
  const columns: Column[] = [{ items: [], used: 0, gaps: 0 }];
  let guard = 0;
  while (queue.length > 0 && guard++ < 20_000) {
    const col = columns[columns.length - 1] as Column;
    const room = height(columns.length - 1);
    const item = queue[0] as Item;
    const gap = col.items.length === 0 ? 0 : item.before * air;
    const y = col.used + gap;
    // What has to fit together: this one, everything it is tied to, and the first piece after that.
    let need = item.keep ? item.h : (item.min ?? item.h);
    for (let i = 0; (queue[i] as Item).keep && queue[i + 1]; i++) {
      const next = queue[i + 1] as Item;
      need += next.before * air + (next.keep ? next.h : (next.min ?? next.h));
    }
    const empty = col.items.length === 0;
    if (y + need > room + 1e-6 && !empty) {
      columns.push({ items: [], used: 0, gaps: 0 });
      continue;
    }
    if (y + item.h > room + 1e-6) {
      const parts = item.split?.(room - y);
      if (parts) {
        col.items.push({ item: parts[0], y, gap });
        col.used = y + parts[0].h;
        queue[0] = { ...parts[1], before: 0 };
        columns.push({ items: [], used: 0, gaps: 0 });
        continue;
      }
      if (!empty) {
        columns.push({ items: [], used: 0, gaps: 0 });
        continue;
      }
    }
    col.items.push({ item, y, gap });
    col.gaps += empty ? 0 : item.before;
    col.used = y + item.h;
    queue.shift();
  }
  return columns;
}

export function paintColumn(ctx: Ctx, column: Column | undefined, x: number, y: number): void {
  for (const p of column?.items ?? []) p.item.paint(ctx, x, y + p.y, p.gap);
}

/**
 * One column over pages, set the way a designer would leave it: a short text gets a little more
 * air on its page, and a few lines too many are pulled back instead of starting an almost empty page.
 * `make(k)` gives the content with type sizes multiplied by `k`. `pull`: how full the last page may
 * be (0…1) for the text to be tightened so that it fits on one page less.
 */
export function settle(make: (k: number) => Item[], height: (page: number) => number, o: { spread?: number; pull?: number; smallest?: number } = {}): { columns: Column[]; k: number; air: number } {
  let k = 1;
  let columns = fillColumns(make(1), height);
  const last = columns[columns.length - 1] as Column;
  if (columns.length > 1 && last.used < height(columns.length - 1) * (o.pull ?? 0.24)) {
    // Less air first, then smaller type as well.
    for (const [s, air] of [[1, 0.9], [0.98, 0.86], [0.96, 0.82], [0.94, 0.8], [0.92, 0.76], [0.9, 0.74], [0.88, 0.7], [0.86, 0.68]] as const) {
      if (s < (o.smallest ?? 0.9)) break;
      const tight = fillColumns(make(s), height, air);
      if (tight.length >= columns.length) continue;
      // Give back what is left over.
      const c = tight[tight.length - 1] as Column;
      const free = height(tight.length - 1) - c.used;
      const more = tight.length === 1 && c.gaps > 0 ? Math.min(1, air + (free * 0.9) / c.gaps) : air;
      const eased = more > air ? fillColumns(make(s), height, more) : tight;
      return eased.length === tight.length ? { columns: eased, k: s, air: more } : { columns: tight, k: s, air };
    }
  }
  if (columns.length === 1) {
    const free = height(0) - last.used;
    const spread = o.spread ?? 1.7;
    if (free > 0 && last.gaps > 0 && spread > 1) {
      // A slightly larger setting first, then more space between the parts.
      for (const s of [1.06, 1.03]) {
        const larger = fillColumns(make(s), height);
        if (larger.length === 1 && height(0) - (larger[0] as Column).used > height(0) * 0.03) {
          columns = larger;
          k = s;
          break;
        }
      }
      const c = columns[0] as Column;
      const air = Math.min(spread, 1 + ((height(0) - c.used) * 0.86) / Math.max(1e-6, c.gaps));
      return { columns: fillColumns(make(k), height, air), k, air };
    }
  }
  return { columns, k, air: 1 };
}

// ---------------------------------------------------------------------------------------------
// Items
// ---------------------------------------------------------------------------------------------

export interface TextItem {
  before?: number;
  keep?: boolean;
  /** Offset from the column's left edge. */
  dx?: number;
  /** Drawn at the first line only (a bullet, a number). */
  marker?: (ctx: Ctx, x: number, y: number) => void;
}

/** A paragraph that may continue on the next page (two lines at least on each side). */
export function paragraph(b: RichBlock, o: TextItem = {}, from = 0): Item {
  const lines = b.lines - from;
  const h = b.pitch * lines - (b.pitch - b.size);
  const dx = o.dx ?? 0;
  const part = (a: number, z: number): Item => ({
    h: b.pitch * (z - a) - (b.pitch - b.size),
    before: a === from ? (o.before ?? 0) : 0,
    paint: (ctx, x, y) => {
      if (a === 0) o.marker?.(ctx, x, y);
      b.paint(ctx, x + dx, y, a, z);
    },
  });
  return {
    ...part(from, b.lines),
    h,
    ...(o.keep ? { keep: true } : {}),
    min: lines >= 4 ? b.pitch * 2 - (b.pitch - b.size) : h,
    split(room) {
      let n = Math.floor((room + b.pitch - b.size + 1e-6) / b.pitch);
      n = Math.min(n, lines - 2);
      if (n < 2) return null;
      return [part(from, from + n), paragraph(b, { ...o, before: 0 }, from + n)];
    },
  };
}

/** A fixed block of type. */
export const label = (b: TypeBlock, fill: Fill, o: TextItem & { anchor?: "left" | "center" | "right" } = {}): Item => ({
  h: b.h,
  before: o.before ?? 0,
  ...(o.keep ? { keep: true } : {}),
  paint: (ctx, x, y) => {
    o.marker?.(ctx, x, y);
    put(ctx, b, x + (o.dx ?? 0), y, fill, o.anchor ? { anchor: o.anchor } : {});
  },
});

/** Anything of a fixed height. */
export const box = (h: number, before: number, paint: Item["paint"], o: { keep?: boolean } = {}): Item => ({ h, before, paint, ...(o.keep ? { keep: true } : {}) });

/** Several items that must stay in one piece. */
export function together(items: readonly Item[], before: number, o: { keep?: boolean } = {}): Item {
  let h = 0;
  const at = items.map((i, n) => {
    const y = h + (n ? i.before : 0);
    h = y + i.h;
    return y;
  });
  return { h, before, ...(o.keep ? { keep: true } : {}), paint: (ctx, x, y) => items.forEach((i, n) => i.paint(ctx, x, y + (at[n] as number), n ? i.before : 0)) };
}
