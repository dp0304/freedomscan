/** Tables whose columns are known by their titles. */
import type { TableBlock, TableCell } from "../types.ts";
import { readAmounts } from "./values.ts";
import { findLabels, foldText, HAN, type Labels, labelOnly, lettersIn } from "./view.ts";

const NO_TITLE = /^(?:购买?方|购货单位|买方|买受人|销售?方|销货单位|卖方|营业人)(?:信息)?$|^(?:공급자|공급받는자|공급하는자)$|^[^:]{1,12}:[^:]{4,}/;

/** Key of a column title. One misread character, a unit or a remark behind the title are forgiven. */
export function titleKey<K extends string>(text: string, set: Labels<K>): K | undefined {
  const exact = labelOnly(text, set);
  if (exact) return exact;
  const s = foldText(text).replace(/\s+/g, "").replace(/\([^()]*\)|[:.*]+$/g, "");
  // The box of the seller ("销售方 | 名称：…有限公司") has no columns, though 销售方 is one character away from 销售额.
  if (!s || NO_TITLE.test(s)) return undefined;
  // One wrong letter of three in Chinese or Korean; of a word in letters it takes more to be sure.
  if (HAN.test(s) ? s.length >= 3 : s.length >= 6 && !/[a-z]/.test(s) && lettersIn(s) >= 6) {
    const like = new Set<K>();
    for (const [label, key] of set.keys) {
      if (label.length !== s.length) continue;
      let wrong = 0;
      for (let i = 0; i < s.length && wrong < 2; i++) if (label[i] !== s[i]) wrong++;
      if (wrong === 1) like.add(key);
    }
    if (like.size === 1) return [...like][0];
  }
  // "Amount in USD", "商品名称/规格"
  const [hit] = findLabels(foldText(text).replace(/\s+/g, " ").trim(), set);
  return hit?.start === 0 && text.length <= 40 ? hit.key : undefined;
}

export interface ColumnMap<K extends string> {
  keys: (K | undefined)[];
  /** Titles as printed. */
  titles: string[];
  /** The row of titles. What stands above it belongs to something else ("购买方" with its address). */
  from: number;
  /** First row below the titles. */
  first: number;
  /** Columns the grid did not part: "金额 税率" over "60000.00 6%". */
  joint?: ReadonlyMap<number, readonly K[]>;
}

/** The keys of several titles in one cell, when it holds nothing else. */
function jointKeys<K extends string>(text: string, set: Labels<K>): K[] | undefined {
  const f = foldText(text);
  const hits = findLabels(f, set);
  if (hits.length < 2 || new Set(hits.map((h) => h.key)).size !== hits.length) return undefined;
  let rest = f;
  for (const h of hits) rest = rest.slice(0, h.start) + " ".repeat(h.end - h.start) + rest.slice(h.end);
  return rest.trim() ? undefined : hits.map((h) => h.key);
}

/** Cells by position; a merged cell stands at each position it covers. */
export function cellGrid(t: TableBlock): (TableCell | undefined)[][] {
  const grid = Array.from({ length: t.rows }, () => new Array<TableCell | undefined>(t.columns).fill(undefined));
  for (const c of t.cells) for (let r = c.row; r < Math.min(t.rows, c.row + c.rowSpan); r++) for (let x = c.column; x < Math.min(t.columns, c.column + c.columnSpan); x++) grid[r]![x] = c;
  return grid;
}

/** Finds the row of titles among the first rows. `enough` decides whether the columns make a table of the wanted kind. */
export function mapColumns<K extends string>(t: TableBlock, set: Labels<K>, enough: (keys: ReadonlySet<K>) => boolean): ColumnMap<K> | undefined {
  const grid = cellGrid(t);
  let best: ColumnMap<K> | undefined;
  let score = 0;
  for (let r = 0; r < Math.min(t.rows, 6); r++) {
    const titles: string[] = [];
    const joint = new Map<number, readonly K[]>();
    let depth = 1;
    const keys = grid[r]!.map((c, x) => {
      const own = c?.text ?? "";
      const under = grid[r + 1]?.[x];
      // Two rows of titles: 发生额 over 借方 and 贷方.
      if (c && c.columnSpan > 1 && c.columnSpan < t.columns && under && under !== c && under.columnSpan < c.columnSpan) {
        const key = titleKey(under.text, set) ?? titleKey(own + under.text, set);
        if (key) {
          depth = 2;
          titles.push(under.text);
          return key;
        }
      }
      titles.push(own);
      const several = c?.columnSpan === 1 ? jointKeys(own, set) : undefined;
      if (several) joint.set(x, several);
      return c && (c.columnSpan === 1 || c.column === x) ? (several?.[0] ?? titleKey(own, set)) : undefined;
    });
    const some = new Set([...keys.filter((k): k is NonNullable<typeof k> => k !== undefined), ...[...joint.values()].flat()]) as ReadonlySet<K>;
    // The address of the buyer over the titles of the goods is no first row of titles.
    if ((some.size > score || (best && some.size === score && depth < best.first - best.from)) && enough(some)) {
      score = some.size;
      best = { keys: keys as (K | undefined)[], titles: titles.map((s) => s.replace(/\s*\n\s*/g, " ")), from: r, first: r + depth, ...(joint.size ? { joint } : {}) };
    }
  }
  return best;
}

export interface Slot<K extends string> {
  key: K | undefined;
  column: number;
  cell: TableCell;
  text: string;
}

/**
 * The cells of a row with their column keys. A cell that covers several columns ("4,837.24 消费",
 * two values the grid did not part) is divided between them: amounts to the number columns, the rest
 * to the first text column.
 */
export function rowSlots<K extends string>(grid: (TableCell | undefined)[][], row: number, keys: readonly (K | undefined)[], numeric: ReadonlySet<K>, joint?: ColumnMap<K>["joint"]): Slot<K>[] {
  const out: Slot<K>[] = [];
  const line = grid[row]!;
  for (let x = 0; x < line.length; x++) {
    const cell = line[x];
    if (!cell || cell.column !== x || cell.row !== row) continue;
    const text = cell.text;
    if (cell.columnSpan === 1) {
      const several = joint?.get(x);
      const parts = text.trim().split(/\s+/);
      // "Description 項目" is one title in two languages; two columns run together have numbers in them.
      const fits = several && parts.length === several.length && several.filter((k) => !numeric.has(k)).length < 2 && parts.every((t, i) => !numeric.has(several[i]!) || /\d/.test(t));
      // "мес 18 500,00" under "Ед. Цена": the blank of the thousands is no border.
      const amounts = several && !fits ? readAmounts(text) : [];
      const ofNumbers = several?.filter((k) => numeric.has(k)) ?? [];
      const ofWords = several?.filter((k) => !numeric.has(k)) ?? [];
      if (fits) parts.forEach((t, i) => out.push({ key: several[i], column: x, cell, text: t }));
      else if (amounts.length && amounts.length === ofNumbers.length && ofWords.length === 1) {
        let rest = text;
        for (const [i, a] of amounts.entries()) {
          rest = rest.replace(text.slice(a.start, a.end), " ");
          out.push({ key: ofNumbers[i]!, column: x, cell, text: text.slice(a.start, a.end) });
        }
        if (rest.trim()) out.push({ key: ofWords[0]!, column: x, cell, text: rest.trim() });
      } else out.push({ key: keys[x], column: x, cell, text });
      continue;
    }
    const span = keys.slice(x, x + cell.columnSpan);
    const numbers = span.flatMap((k, i) => (k !== undefined && numeric.has(k) ? [{ k, x: x + i }] : []));
    const words = span.flatMap((k, i) => (k !== undefined && !numeric.has(k) ? [{ k, x: x + i }] : []));
    const amounts = readAmounts(text);
    if (numbers.length && words.length && amounts.length === numbers.length) {
      let rest = text;
      amounts.forEach((a, i) => {
        const part = text.slice(a.start, a.end);
        rest = rest.replace(part, " ");
        out.push({ key: numbers[i]!.k, column: numbers[i]!.x, cell, text: part });
      });
      if (rest.trim()) out.push({ key: words[0]!.k, column: words[0]!.x, cell, text: rest.trim() });
    } else out.push({ key: span.find((k) => k !== undefined), column: x, cell, text });
  }
  return out;
}
