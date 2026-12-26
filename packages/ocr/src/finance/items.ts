/** Goods and services lines of invoices and receipts, and the sums printed below them. */
import type { DocPage, TableBlock, TableCell } from "../types.ts";
import { type ColumnMap, cellGrid, mapColumns, rowSlots, type Slot, titleKey } from "./columns.ts";
import { INVOICE_LABELS, type InvoiceLabel, ITEM_COLUMNS, type ItemColumn } from "./labels.ts";
import type { Found, InvoiceItem } from "./types.ts";
import { cents, near, readAmounts, readCellAmount, readRate } from "./values.ts";
import { findLabels, foldText, found, lettersIn, type Piece, toTheLeft, type View } from "./view.ts";

export type SumKey = Extract<InvoiceLabel, "payable" | "total" | "subtotal" | "tax" | "discount" | "extra" | "paid" | "change">;
export type Sums = Record<SumKey, Found<number>[]>;

export interface ItemsResult {
  items: InvoiceItem[];
  /** Sums found in rows of item tables, by what they are. */
  sums: Partial<Sums>;
  /** Cells that were used, so that the label search does not read them again as something else. */
  used: Set<TableCell>;
  tables: Set<TableBlock>;
}

type ItemSlot = Slot<ItemColumn>;

const NUMERIC: ReadonlySet<ItemColumn> = new Set<ItemColumn>(["quantity", "unitPrice", "amount", "tax", "gross", "taxRate"]);
/** How many letters a text has. */
const letters = (text: string): number => lettersIn(foldText(text));
/** What may stand beside the name of a sum or an amount: "ИТОГО, руб.", 「합계 (원)」, "ยอดสุทธิ 7 ชิ้น". */
export const MONEY_WORDS = /[원圆]|руб(?:леи|\.)?|грн|коп|лв|ден(?![\u0400-\u052f])|дин(?![\u0400-\u052f])|тг|тенге|сом(?![\u0400-\u052f])|шт|ευρω|ريال|درهم|دينار|جنيه|تومان|ر\.?\s?س|ج\.?\s?م|د\.?\s?إ|रुपय[ेा]|रु|บาท|ชิ้น|รายการ/g;
const SUMS: ReadonlySet<InvoiceLabel> = new Set<InvoiceLabel>(["payable", "total", "subtotal", "tax", "discount", "extra", "paid", "change", "words", "wordsOrTotal"]);

/** What a row sums up, when its first text is the name of a sum ("Sales Tax (8.25%)", 合　计, zzgl. 19 % USt.). */
export function sumLabel(text: string): InvoiceLabel | undefined {
  const f = foldText(text);
  // 合计 under a stamp or in a worn print: "介 计", "台计"
  if (/^\s*[\u3400-\u9fff]\s*计\s*$/.test(f) && !/^\s*[小累]/.test(f)) return "total";
  const hits = findLabels(f, INVOICE_LABELS).filter((h) => SUMS.has(h.key));
  const [first] = hits;
  if (!first || lettersIn(f.slice(0, first.start).replace(/[\u3040-\u30ff]/g, "")) > 0) return undefined;
  let rest = f;
  for (const h of hits) rest = rest.slice(0, h.start) + " ".repeat(h.end - h.start) + rest.slice(h.end);
  rest = rest.replace(/\([^()]*\)/g, " ").replace(/应税|零税率|免税|incl\w*|excl\w*|items?|件|[元圆円]|\b(?:usd|eur|gbp|cny|rmb|twd|ntd|hkd|jpy)\b/g, " ").replace(MONEY_WORDS, " ");
  return lettersIn(rest) <= 2 ? first.key : undefined;
}

/** "2 x 3.50", "1.24 kg @ 2.99/kg", "3個 × 120", "1 шт х 64,00", "0,412 Χ 11,90" */
const TIMES = /(\d+(?:[.,]\d+)?)\s*([a-z\u0400-\u052f]{1,4}?|[个個件瓶盒包份袋支杯本点斤개])?\s*[x×*@＠✕хχ]\s*(?:us\$|nt\$|[¥$€£])?\s*(\d[\d.,]*\d|\d)/i;

interface Builder {
  item: InvoiceItem;
  scores: number[];
}

interface Goods {
  done: Builder[];
  exact: boolean;
  /** A name on a line of its own: its amounts follow ("BANANAS" / "2 x 1.50  3.00"), or it goes on from the line above. */
  pending?: string;
}

/** `exact`: every amount has thousandths (dinars of Kuwait), so "7.550" is no seven thousand. */
export function readItems(view: View, decimal: "." | ",", receipt: boolean, exact = false): ItemsResult {
  const out: ItemsResult = { items: [], sums: {}, used: new Set(), tables: new Set() };
  let last: ColumnMap<ItemColumn> | undefined;
  for (const page of view.doc.pages) {
    for (const block of page.blocks) {
      if (block.type !== "table") continue;
      const enough = (k: ReadonlySet<ItemColumn>) => (k.has("name") || k.has("code") || k.has("spec")) && (k.has("amount") || k.has("gross") || k.has("unitPrice") || (k.has("quantity") && k.size > 2));
      let map = mapColumns(block, ITEM_COLUMNS, enough);
      // A table that carries on over the page break has no titles of its own.
      if (!map && last && block.columns === last.keys.length && (block.continues || page.page > 1)) map = { ...last, from: 0, first: 0 };
      if (!map && receipt) map = guessColumns(block);
      if (!map) continue;
      last = map;
      out.tables.add(block);
      readTable(view, page, block, map, decimal, out, exact);
    }
  }
  return out;
}

/** A receipt without titles: names on the left, amounts on the right, quantity and price between them. */
function guessColumns(t: TableBlock): ColumnMap<ItemColumn> | undefined {
  const grid = cellGrid(t);
  const share = (x: number, test: (s: string) => boolean): number => {
    const texts = grid.map((r) => (r[x]?.column === x ? r[x]!.text.trim() : "")).filter(Boolean);
    return texts.length ? texts.filter(test).length / texts.length : 0;
  };
  const isMoney = (s: string) => !!readCellAmount(s);
  const named = (s: string) => letters(s) >= 2;
  const few = (x: number) => share(x, (s) => /^\s*[x×]?\s*\d{1,3}\s*[x×]?\s*$/i.test(s)) > 0.7;
  // Arabic and Persian begin on the right; "2 | นมสด | 98.00" begins with how many.
  const back = share(t.columns - 1, (s) => named(s) && toTheLeft(foldText(s))) >= 0.6;
  const [first0, end] = back ? [t.columns - 1, 0] : [t.columns > 2 && few(0) && share(1, named) >= 0.6 ? 1 : 0, t.columns - 1];
  if (t.columns < 2 || share(first0, named) < 0.6 || share(end, isMoney) < 0.6) return undefined;
  const keys: (ItemColumn | undefined)[] = new Array<ItemColumn | undefined>(t.columns).fill(undefined);
  keys[first0] = "name";
  keys[end] = "amount";
  if (first0 === 1 && !back) keys[0] = "quantity";
  for (let x = 1; x < t.columns - 1; x++) {
    if (keys[x] || share(x, isMoney) < 0.5) continue;
    keys[x] = few(x) && !keys.includes("quantity") ? "quantity" : "unitPrice";
  }
  // "收银员：… | 机号：01", "商品名称 | 数量×单价 金额": what stands above the goods.
  const head = (r: number): boolean => grid[r]!.some((c) => !!c && (/[:：]\s*\S/.test(c.text) || !!titleKey(c.text.split("\n")[0]!, ITEM_COLUMNS))) && !isMoney(grid[r]![end]?.text.trim() ?? "");
  let first = 0;
  while (first < Math.min(4, t.rows - 1) && head(first)) first++;
  return { keys, titles: keys.map(() => ""), from: first, first };
}

const push = (sums: Partial<Sums>, key: SumKey, v: Found<number>) => (sums[key] ??= []).push(v);

const COUNT = /件数|总数量|数量合计|\bitems? (?:sold|count|total)\b|\b(?:no|number|total)\.? (?:of )?items?\b|\banzahl artikel\b|点数|품목\s?수|총\s?수량|수량\s?합계|всего (?:наименовании|наименувань|позиции)|кол(?:ичеств|-в)о товаров|(?:πληθος|αρ\.) ειδων|عدد (?:الاصناف|القطع)|จำนวน(?:ชิ้น|รายการ)/;

/** "01 牛奶", "02 面包": the numbers count the lines. */
function unnumber(done: readonly Builder[]): void {
  const numbers = done.map((b) => /^\s*(\d{1,3})\s*[.、)]?\s*(?=\p{L})/u.exec(b.item.name));
  if (done.length < 2 || numbers.some((m, i) => !m || Number(m[1]) !== Number(numbers[0]?.[1]) + i)) return;
  done.forEach((b, i) => (b.item.name = b.item.name.slice(numbers[i]![0].length)));
}

function readTable(view: View, page: DocPage, table: TableBlock, map: ColumnMap<ItemColumn>, decimal: "." | ",", out: ItemsResult, exact: boolean): void {
  const grid = cellGrid(table);
  // "Item | Description": the first of the two only counts.
  const counts = (x: number): boolean => {
    const texts = grid.slice(map.first).flatMap((r) => (r[x]?.text.trim() ? [r[x]!.text.trim()] : []));
    return texts.length > 0 && texts.every((t) => /^\d{1,3}\.?$/.test(t));
  };
  const twice = (k: ItemColumn) => map.keys.indexOf(k) !== map.keys.lastIndexOf(k);
  // The second of two amount columns is the one with tax.
  const keys = map.keys.map((k, i) => (k === "amount" && map.keys.indexOf("amount") !== i ? "gross" : k === "name" && twice(k) && counts(i) ? "index" : k));
  const pieces = new Map<TableCell, Piece[]>();
  for (const p of view.pieces) if (p.table === table && p.cell) pieces.set(p.cell, [...(pieces.get(p.cell) ?? []), p]);
  for (const row of grid.slice(map.from, map.first)) for (const c of row) if (c) out.used.add(c);
  const goods: Goods = { done: [], exact };
  // The name of the first thing may stand over the table that begins with "2 x 2,15 | 4,30".
  const top = view.pieces.find((p) => p.table === table);
  const over = top ? view.pieces[top.order - 1] : undefined;
  if (over && top && top.cell?.row === map.first && over.page === page && over.block.type === "text" && !/[:：]/.test(over.text) && over.box[3] <= top.box[1] + 4 && top.box[1] - over.box[3] < 1.5 * Math.max(over.size, 8)) {
    const times = TIMES.exec(foldText(top.text));
    if (times && letters(top.text.replace(times[0], "")) < 2 && letters(over.text) > 2 && !findLabels(over.fold, INVOICE_LABELS).length) goods.pending = over.text.trim();
  }
  const { done } = goods;
  let closed = false; // below the first sum there are no more goods
  for (let r = map.first; r < table.rows; r++) {
    const slots = rowSlots(grid, r, keys, NUMERIC, map.joint).filter((s) => s.text.trim());
    for (const s of slots) out.used.add(s.cell);
    if (!slots.length) continue;
    // Arabic begins on the right, and there "344.50 ج.م" is no name.
    const back = slots.some((s) => letters(s.text) > 2 && toTheLeft(foldText(s.text)));
    const line = back ? [...slots].reverse() : slots;
    const head = line.find((s) => letters(s.text) > 0);
    // "ITEM: 3 | SUBTOTAL | 24,500": the name of the sum stands right before its amount.
    const beside = line.findLast((s) => letters(s.text) > 2);
    const named = beside && beside !== head ? sumLabel(beside.text) : undefined;
    const sum = (head ? sumLabel(head.text) : undefined) ?? (named && /^(?:payable|total|subtotal|paid|change)$/.test(named) ? named : undefined);
    const has = (k: ItemColumn) => slots.some((s) => s.key === k && readCellAmount(s.text));
    // "Delivery  1  300.00  300.00" is sold like the rest.
    const sold = !closed && has("unitPrice") && (has("quantity") || has("amount"));
    if (sum && !sold) {
      // "COPERTO 5,00" is the first line in a trattoria, and Russian slips print the tax of each thing below it.
      closed = closed || (sum !== "discount" && sum !== "extra" && !(sum === "tax" && /[\u0400-\u052f]/.test(head?.text ?? "")));
      if (sum === "words" || sum === "wordsOrTotal") {
        for (const s of slots) out.used.delete(s.cell);
        continue;
      }
      readSums(slots, pieces, sum as SumKey, out, exact);
      continue;
    }
    if (closed) {
      for (const s of slots) out.used.delete(s.cell);
      continue;
    }
    // "商品件数： 22", "Items sold 5" stand below the goods, too.
    if (head && !sold && COUNT.test(foldText(head.text))) {
      closed = true;
      continue;
    }
    readRow(page, slots, decimal, goods);
  }
  settlePending(goods);
  unnumber(done);
  out.items.push(...done.map((b) => finish(b)));
}

function readSums(slots: ItemSlot[], pieces: Map<TableCell, Piece[]>, sum: SumKey, out: ItemsResult, exact: boolean): void {
  const at = (cell: TableCell, text: string): Found<number> | undefined => {
    for (const piece of pieces.get(cell) ?? []) {
      const i = piece.text.indexOf(text.split("\n")[0]!);
      const list = readAmounts(piece.text.slice(Math.max(0, i)), exact ? "." : undefined);
      const a = list[list.length - 1];
      if (a) return found({ piece, start: Math.max(0, i) + a.start, end: Math.max(0, i) + a.end, trust: 1 }, a.value);
    }
    return undefined;
  };
  const amount = slots.find((s) => s.key === "amount" && readCellAmount(s.text));
  const tax = slots.find((s) => s.key === "tax" && readCellAmount(s.text));
  const gross = slots.find((s) => s.key === "gross" && readCellAmount(s.text));
  // 合计 over an amount and a tax column: the first is without tax.
  if (amount && tax && (sum === "total" || sum === "subtotal")) {
    const [a, t, g] = [at(amount.cell, amount.text), at(tax.cell, tax.text), gross ? at(gross.cell, gross.text) : undefined];
    if (a) push(out.sums, "subtotal", a);
    if (t) push(out.sums, "tax", t);
    if (g) push(out.sums, "total", g);
    return;
  }
  const own = slots.filter((s) => readAmounts(s.text).length);
  const lastOne = gross ?? amount ?? own[own.length - 1];
  const v = lastOne ? at(lastOne.cell, lastOne.text) : undefined;
  if (v) push(out.sums, sum, v);
}

/** A name without amounts that turned out to belong to the line above it. */
function settlePending(goods: Goods): void {
  const before = goods.done[goods.done.length - 1];
  if (goods.pending && before) before.item.name += (/[a-z,]$/i.test(before.item.name) ? " " : "") + goods.pending;
  delete goods.pending;
}

/**
 * Till slips print the name of the goods on one line and "2 × 12.80   25.60" on the next. Where the
 * layout took a line of amounts and the name below it for one row, that name belongs to the next goods.
 */
function readRow(page: DocPage, slots: ItemSlot[], decimal: "." | ",", goods: Goods): void {
  const names = slots.filter((s) => s.key === "name");
  const [top, ...next] = names.length === 1 ? names[0]!.text.split("\n").map((t) => t.trim()).filter(Boolean) : [];
  const times = top ? TIMES.exec(foldText(top)) : null;
  if (!top || !times || !next.length || letters(top.replace(times[0], "")) > 1) return readGoods(page, slots, decimal, goods);
  readGoods(page, slots.map((s) => (s === names[0] ? { ...s, text: top } : s)), decimal, goods);
  settlePending(goods);
  goods.pending = next.join(" ");
}

function readGoods(page: DocPage, slots: ItemSlot[], decimal: "." | ",", goods: Goods): void {
  const { done } = goods;
  const text = (k: ItemColumn): string | undefined => {
    const t = slots
      .filter((s) => s.key === k)
      .map((s) => s.text.replace(/\s*\n\s*/g, " ").trim())
      .join(" ");
    return t || undefined;
  };
  const number = (k: ItemColumn, exact: boolean): number | undefined => {
    const t = text(k);
    return t === undefined ? undefined : readCellAmount(t, exact || goods.exact ? decimal : undefined)?.value;
  };
  let name = text("name") ?? "";
  const [quantity, unitPrice, amount, tax, gross] = [number("quantity", true), number("unitPrice", true), number("amount", false), number("tax", false), number("gross", false)];
  const before = done[done.length - 1];
  const times = TIMES.exec(foldText(name));
  const words = letters(name.replace(times?.[0] ?? "", ""));
  // "2 x 3.50" on a line of its own belongs to the goods above it.
  const alone = !!times && words < 2;
  if (alone && !goods.pending && before && before.item.quantity === undefined) {
    before.item.quantity = Number(times[1]!.replace(",", "."));
    before.item.unitPrice = readAmounts(times[3]!, decimal)[0]?.value;
    if (before.item.amount === undefined && amount !== undefined) before.item.amount = amount;
    return;
  }
  if (quantity === undefined && unitPrice === undefined && amount === undefined && gross === undefined) {
    if (name && !text("index")) {
      settlePending(goods);
      goods.pending = name;
    }
    return;
  }
  if ((alone || !name) && goods.pending) {
    name = goods.pending;
    delete goods.pending;
  }
  settlePending(goods);
  if (!name) name = text("code") ?? text("spec") ?? "";
  if (!name && amount === undefined) return;
  const rate = text("taxRate") ? readRate(/%|\p{L}/u.test(text("taxRate")!) ? text("taxRate")! : `${text("taxRate")}%`) : null;
  const cells = slots.map((s) => s.cell);
  const item: InvoiceItem = {
    name,
    ...(text("spec") && name !== text("spec") ? { spec: text("spec") } : {}),
    ...(text("unit") ? { unit: text("unit") } : {}),
    ...(quantity !== undefined ? { quantity } : {}),
    ...(unitPrice !== undefined ? { unitPrice } : {}),
    ...(amount !== undefined || gross !== undefined ? { amount: amount ?? gross } : {}),
    ...(rate ? { taxRate: rate.rate, ...(rate.note ? { taxNote: rate.note } : {}) } : {}),
    ...(tax !== undefined ? { tax } : {}),
    page: page.page,
    box: [Math.min(...cells.map((c) => c.box[0])), Math.min(...cells.map((c) => c.box[1])), Math.max(...cells.map((c) => c.box[2])), Math.max(...cells.map((c) => c.box[3]))],
    confidence: 1,
  };
  if (times && quantity === undefined && item.amount !== undefined) {
    const [q, p] = [Number(times[1]!.replace(",", ".")), readAmounts(times[3]!, decimal)[0]?.value];
    if (p !== undefined && near(cents(q * p), item.amount, 0.011)) Object.assign(item, { quantity: q, unitPrice: p, ...(times[2] ? { unit: times[2] } : {}) });
  }
  done.push({ item, scores: cells.map((c) => c.confidence) });
}

/** Quantity × price against the amount says more about the reading than the characters do. */
function finish(b: Builder): InvoiceItem {
  const { item } = b;
  let c = b.scores.length ? Math.min(...b.scores) : 0.9;
  const { quantity: q, unitPrice: p, amount: a } = item;
  if (q !== undefined && p !== undefined && a !== undefined) {
    // Unit prices are rounded: the more is bought, the more that adds up to.
    const ok = near(q * p, a, Math.max(0.011, Math.abs(a) * 0.002)) || near(q * p * (1 + (item.taxRate ?? 0)), a, Math.max(0.011, Math.abs(a) * 0.002)) || near((q * p) / (1 + (item.taxRate ?? 0)), a, Math.max(0.011, Math.abs(a) * 0.002));
    c = ok ? Math.max(c, 0.97) : Math.min(c, 0.6);
  }
  if (item.taxRate !== undefined && item.tax !== undefined && a !== undefined && !near(a * item.taxRate, item.tax, 0.06) && !near((a * item.taxRate) / (1 + item.taxRate), item.tax, 0.06)) c = Math.min(c, 0.6);
  return { ...item, confidence: Math.round(Math.min(0.99, c) * 100) / 100 };
}
