/** Bank statements → transactions, each checked against the running balance. */
import { calendarOf, inferCurrency, writingOf } from "@freedomscan/core";
import { asDocument, type DocInput } from "../document.ts";
import type { DocPage, TableBlock, TableCell } from "../types.ts";
import { cellGrid, type ColumnMap, mapColumns, rowSlots, type Slot } from "./columns.ts";
import { STATEMENT_COLUMNS, STATEMENT_LABELS, type StatementLabel } from "./labels.ts";
import type { BankStatement, Found, StatementCheck, StatementColumn, StatementRow } from "./types.ts";
import { type Amount, cents, dateOrder, datesIn, type DateStyle, namedCurrency, near, readAmounts, readCellAmount, readDate, readTime, withoutDates, withYear } from "./values.ts";
import { findLabels, foldText, found, type Labelled, neighbours, type Piece, printedText, scan, type Value, valueText, type View, viewOf } from "./view.ts";

export interface ReadStatementOptions {
  /** ISO 4217, when the statement does not name it. */
  currency?: string;
  now?: Date;
}

const NUMERIC: ReadonlySet<StatementColumn> = new Set<StatementColumn>(["debit", "credit", "amount", "balance"]);
const squeeze = (s: string): string => s.replace(/\s+/g, "");
const oneLine = (s: string): string => s.replace(/\s*\n\s*/g, " ").trim();

// ---------------------------------------------------------------------------
// Tables → raw rows
// ---------------------------------------------------------------------------

/** A row as printed, before it is known which way the money went. */
export interface Raw {
  row: StatementRow;
  /** Unsigned movement when only one amount column tells it. */
  amount?: number;
  /** +1 in, −1 out, undefined when nothing on the row says so. */
  sign?: 1 | -1;
  /** The amount is printed with a minus, not with a mark for the direction. */
  minus?: boolean;
  /** The balance cell, for the closing balance. */
  balanceCell?: Slot<StatementColumn>;
}

interface Reading {
  raws: Raw[];
  columns: BankStatement["columns"];
  tables: Set<TableBlock>;
  opening?: Found<number>;
  closing?: Found<number>;
  debitTotal?: Found<number>;
  creditTotal?: Found<number>;
}

const enough = (k: ReadonlySet<StatementColumn>): boolean => {
  const money = k.has("debit") || k.has("credit") || k.has("amount");
  return (k.has("date") || k.has("time") || k.has("valueDate")) ? money || k.has("balance") : (k.has("debit") && k.has("credit")) || (money && k.has("balance"));
};

/** Repeated and mistaken keys: 记账日期 beside 交易日期, 交易时间 holding the date as well. */
function tidyKeys(map: ColumnMap<StatementColumn>, t: TableBlock, style: DateStyle): ColumnMap<StatementColumn> {
  const keys = map.keys.slice();
  const texts = (x: number) => t.cells.filter((c) => c.column === x && c.columnSpan === 1 && c.row >= map.first && c.text.trim()).map((c) => c.text);
  const share = (x: number, test: (s: string) => boolean): number => {
    const list = texts(x);
    return list.length ? list.filter(test).length / list.length : 0;
  };
  if (!keys.includes("date")) {
    const x = keys.findIndex((k) => k === "time" || k === "valueDate");
    if (x >= 0 && share(x, (s) => !!readDate(s, style, true)) > 0.5) keys[x] = "date";
  }
  const seen = new Set<StatementColumn>();
  keys.forEach((k, x) => {
    if (!k) return;
    if (k === "summary" && share(x, (s) => directionOf(s) !== undefined) > 0.9 && !keys.includes("direction")) keys[x] = "direction";
    else if (seen.has(k) && k === "date") keys[x] = "valueDate";
    else if (seen.has(k) && k !== "summary" && k !== "memo") keys[x] = k === "counterparty" ? "memo" : "other";
    if (keys[x]) seen.add(keys[x]);
  });
  return { ...map, keys };
}

/** Columns without titles (a page that carries on, a photo of the middle): by what stands in them. */
function guessColumns(t: TableBlock, style: DateStyle): ColumnMap<StatementColumn> | undefined {
  const grid = cellGrid(t);
  const column = (x: number) => grid.map((r) => (r[x]?.column === x && r[x]?.columnSpan === 1 ? r[x]!.text.trim() : ""));
  const kinds = Array.from({ length: t.columns }, (_, x) => {
    const list = column(x).filter(Boolean);
    const share = (test: (s: string) => boolean) => (list.length ? list.filter(test).length / list.length : 0);
    if (list.length > 1 && share((s) => !!readDate(s, style, true)) > 0.7) return "date";
    if (share((s) => !!readCellAmount(s) && /\d[.,]\d|^\W*\d{1,3}(?:[.,]\d{3})+\W*$|^\W?\d+$/.test(s)) > 0.8) return "money";
    return list.length > Math.max(1, t.rows * 0.15) ? "text" : "";
  });
  const money = kinds.flatMap((k, x) => (k === "money" ? [x] : []));
  const date = kinds.indexOf("date");
  if (date < 0 || !money.length || t.rows < 3) return undefined;
  const keys: (StatementColumn | undefined)[] = new Array<StatementColumn | undefined>(t.columns).fill(undefined);
  keys[date] = "date";
  // The way of three money columns that lets most balances follow from the row before.
  const value = (r: number, x: number) => readCellAmount(grid[r]![x]?.text ?? "")?.value;
  const fits = (move: (r: number) => number | undefined, bal: number): number => {
    let n = 0;
    for (let r = 1; r < t.rows; r++) {
      const [a, b, m] = [value(r - 1, bal), value(r, bal), move(r)];
      const m0 = move(r - 1);
      if (a !== undefined && b !== undefined && ((m !== undefined && near(Math.abs(b - a), Math.abs(m))) || (m0 !== undefined && near(Math.abs(b - a), Math.abs(m0))))) n++;
    }
    return n;
  };
  let best = { n: 0, set: () => {} };
  for (const bal of money) for (const a of money) {
    if (a === bal) continue;
    const one = fits((r) => value(r, a), bal);
    if (one > best.n) best = { n: one, set: () => ((keys[bal] = "balance"), (keys[a] = "amount")) };
    for (const c of money) {
      if (c <= a || c === bal) continue;
      const two = fits((r) => value(r, a) || value(r, c), bal);
      if (two > best.n) best = { n: two, set: () => ((keys[bal] = "balance"), (keys[a] = "debit"), (keys[c] = "credit")) };
    }
  }
  if (best.n >= Math.max(2, t.rows * 0.3)) best.set();
  else if (money.length === 1) keys[money[0]!] = "amount";
  else return undefined;
  const text = kinds.flatMap((k, x) => (k === "text" ? [x] : []));
  (["summary", "counterparty", "memo"] as const).forEach((k, i) => text[i] !== undefined && (keys[text[i]!] = k));
  return { keys, titles: keys.map(() => ""), from: 0, first: 0 };
}

/** 借 / 支 / DR → −1 (money out), 贷 / 收 / CR → +1 */
function directionOf(text: string): 1 | -1 | undefined {
  const s = squeeze(foldText(text));
  if (/^(?:借方?|支出?|支取|出账?|付款?|转出|取款?|dr\.?|debit|d|soll|s|out|-|出金|引出|支付)$/.test(s)) return -1;
  if (/^(?:贷方?|收入?|存入?|入账?|收款?|转入|cr\.?|credit|c|haben|h|in|\+|入金|预入)$/.test(s)) return 1;
  return undefined;
}

/** What may stand beside "balance brought forward" without making it something else. */
const FILLER = /\b(?:credit(?:eur|or)?|debit(?:eur|or)?|cr|dr|on|as|of|at|from|to|the|your|per|am|vom|zum|au|du|de|le|al|del|el|eur|euros?|usd|hkd|twd|ntd)\b/g;

/** What a row is when it is no transaction: opening balance, totals, "carried forward". */
function specialRow(slots: readonly Slot<StatementColumn>[]): StatementLabel | undefined {
  for (const s of slots) {
    if (s.key && NUMERIC.has(s.key)) continue;
    const f = foldText(oneLine(s.text));
    const hits = findLabels(f, STATEMENT_LABELS);
    const [hit] = hits;
    if (!hit || hit.start > 0 || !["opening", "closing", "debitTotal", "creditTotal", "carried"].includes(hit.key)) continue;
    // "B/F BALANCE 承前結餘": the same thing in a second language is no remainder.
    let rest = f;
    for (const h of hits) if (h.key === hit.key) rest = rest.slice(0, h.start) + " ".repeat(h.end - h.start) + rest.slice(h.end);
    if ((rest.replace(/\([^()]*\)/g, "").replace(FILLER, "").match(/[a-z\u3040-\u30ff\u3400-\u9fff]/g) ?? []).length <= 3) return hit.key;
  }
  return undefined;
}

function readTables(view: View, style: DateStyle): Reading {
  const out: Reading = { raws: [], columns: [], tables: new Set() };
  let last: ColumnMap<StatementColumn> | undefined;
  for (const page of view.doc.pages) {
    for (const t of page.blocks) {
      if (t.type !== "table") continue;
      let map = mapColumns(t, STATEMENT_COLUMNS, enough);
      if (map) map = tidyKeys(map, t, style);
      else if (last && last.keys.length === t.columns) map = { ...last, from: 0, first: 0 };
      else map = guessColumns(t, style);
      if (!map) continue;
      if (!out.columns.length) out.columns = map.keys.map((k, i) => ({ key: k ?? "other", title: map.titles[i] ?? "" }));
      last = map;
      out.tables.add(t);
      readTable(view, page, t, map, style, out);
    }
  }
  return out;
}

function readTable(view: View, page: DocPage, t: TableBlock, map: ColumnMap<StatementColumn>, style: DateStyle, out: Reading): void {
  const grid = cellGrid(t);
  const pieceOf = new Map<TableCell, Piece>();
  for (const p of view.pieces) if (p.table === t && p.cell && !pieceOf.has(p.cell)) pieceOf.set(p.cell, p);
  /** A number of a cell with its place. */
  const money = (slot: Slot<StatementColumn> | undefined): Found<number> | undefined => {
    const piece = slot && pieceOf.get(slot.cell);
    const a = piece ? readAmounts(piece.text) : [];
    const v = a[a.length - 1];
    return piece && v ? found({ piece, start: v.start, end: v.end, trust: 1 }, v.value) : undefined;
  };
  for (let r = map.first; r < t.rows; r++) {
    const slots = rowSlots(grid, r, map.keys, NUMERIC, map.joint).filter((s) => s.text.trim());
    if (!slots.length) continue;
    const at = (k: StatementColumn) => slots.find((s) => s.key === k);
    // The titles again, in the middle of a long table.
    if (slots.filter((s) => map.titles[s.column] && squeeze(s.text) === squeeze(map.titles[s.column]!)).length >= Math.max(2, slots.length * 0.6)) continue;
    const amounts = new Map<StatementColumn, Amount>();
    let muddled = false;
    for (const s of slots) {
      if (!s.key || !NUMERIC.has(s.key)) continue;
      const a = readCellAmount(s.text);
      if (a) amounts.set(s.key, a);
      else if (/\d/.test(s.text)) muddled = true;
    }
    const special = specialRow(slots);
    if (special) {
      const sum = amounts.has("balance") ? money(at("balance")) : undefined;
      const numbers = slots.filter((s) => s.key && NUMERIC.has(s.key));
      const single = money(numbers[numbers.length - 1]);
      if (special === "opening") {
        // "Brought forward" on later pages repeats the last balance of the page before.
        if (!out.raws.length) out.opening ??= sum ?? single;
      } else if (special === "closing") out.closing = sum ?? single ?? out.closing;
      else if (special === "debitTotal") out.debitTotal = money(at("debit")) ?? single ?? out.debitTotal;
      else if (special === "creditTotal") out.creditTotal = money(at("credit")) ?? single ?? out.creditTotal;
      else if (!/页|頁|page/.test(foldText(slots.map((s) => s.text).join(" ")))) {
        out.debitTotal = money(at("debit")) ?? out.debitTotal;
        out.creditTotal = money(at("credit")) ?? out.creditTotal;
      }
      continue;
    }
    const text = (k: StatementColumn): string => oneLine(slots.filter((s) => s.key === k).map((s) => s.text).join(" "));
    const dateText = text("date") || text("valueDate");
    const date = dateText ? readDate(dateText, style, true) : null;
    const before = out.raws[out.raws.length - 1];
    if (!amounts.size && !muddled && !date) {
      // The second line of a long description.
      if (before) for (const k of ["summary", "counterparty", "counterpartyAccount", "memo", "reference"] as const) {
        const more = text(k) || (k === "summary" && !slots.some((s) => s.key && s.key !== "other") ? oneLine(slots.map((s) => s.text).join(" ")) : "");
        if (more) before.row[k] = before.row[k] ? `${before.row[k]}${/[a-z0-9,]$/i.test(before.row[k]!) ? " " : ""}${more}` : more;
      }
      continue;
    }
    const cells = slots.map((s) => s.cell);
    const row: StatementRow = {
      page: page.page,
      box: [Math.min(...cells.map((c) => c.box[0])), Math.min(...cells.map((c) => c.box[1])), Math.max(...cells.map((c) => c.box[2])), Math.max(...cells.map((c) => c.box[3]))],
      confidence: Math.min(...slots.filter((s) => s.key && (NUMERIC.has(s.key) || s.key === "date")).map((s) => s.cell.confidence), 0.99),
      issues: [],
      cells: map.keys.map((_, x) => oneLine(slots.filter((s) => s.column === x).map((s) => s.text).join(" "))),
    };
    if (date) row.date = date.iso;
    const time = readTime(text("time"), true) ?? readTime(dateText);
    if (time) row.time = time;
    for (const k of ["summary", "memo", "reference", "counterpartyAccount"] as const) if (text(k)) row[k] = text(k);
    if (text("currency")) {
      const c = namedCurrency(text("currency"));
      if (c) row.currency = c;
    }
    const party = slots.find((s) => s.key === "counterparty")?.text.trim();
    if (party) {
      // "示例超市有限公司⏎6200 **** 5403"
      const m = /^([\s\S]*?[^\d\s*•])(?:\s*\n\s*|\s+|\s*[/|]\s*)([\d*•xX][\d*•xX\s-]{5,})$/.exec(party);
      row.counterparty = oneLine(m ? m[1]! : party);
      if (m && !row.counterpartyAccount) row.counterpartyAccount = oneLine(m[2]!);
    }
    const raw: Raw = { row };
    const [debit, credit, amount, balance] = [amounts.get("debit"), amounts.get("credit"), amounts.get("amount"), amounts.get("balance")];
    if (balance) {
      row.balance = balance.mark === "out" ? -Math.abs(balance.value) : balance.value;
      raw.balanceCell = at("balance")!;
    }
    if (debit?.value && credit?.value) row.issues.push("direction_unclear");
    if (debit?.value) Object.assign(raw, { amount: Math.abs(debit.value), sign: -1 });
    else if (credit?.value) Object.assign(raw, { amount: Math.abs(credit.value), sign: credit.value < 0 ? -1 : 1 });
    else if (amount) {
      const side = directionOf(text("direction"));
      const mark = amount.mark ? (amount.mark === "in" ? 1 : -1) : undefined;
      const sign = side ?? mark ?? (amount.signed ? (amount.value < 0 ? -1 : 1) : undefined);
      raw.amount = Math.abs(amount.value);
      if (sign) raw.sign = sign;
      if (amount.value < 0 && !side) raw.minus = true;
    } else if (debit ?? credit) raw.amount = 0;
    if (muddled) row.confidence = Math.min(row.confidence, 0.5);
    out.raws.push(raw);
  }
}

// ---------------------------------------------------------------------------
// Which way, which order, does it add up
// ---------------------------------------------------------------------------

/** Rows in order of time whose balance follows from the one before. */
function followers(rows: readonly Raw[], opening: number | undefined, flip: 1 | -1): number {
  let n = 0;
  let carry = opening;
  let pending = 0;
  for (const { row, amount, sign } of rows) {
    pending += (sign ?? 0) * flip * (amount ?? 0);
    if (row.balance === undefined) continue;
    if (carry !== undefined && near(carry + pending, row.balance)) n++;
    carry = row.balance;
    pending = 0;
  }
  return n;
}

const WORDS_IN = /工资|薪|存入|转入|收款|入账|利息|结息|退款|返还|代发|汇入|salary|deposit|refund|interest|credit|received|transfer from|gehalt|gutschrift|nomina|virement recu|給与|振込入金/;
const WORDS_OUT = /消费|支付|付款|转出|取款|提款|扣|费|缴|支取|购|汇出|还款|withdraw|payment|purchase|fee|charge|debit|direct debit|standing order|transfer to|card|atm|lastschrift|引落|出金/;

function settleDirections(time: Raw[], opening: number | undefined): void {
  // Where money out carries a minus, a number without a sign is money in.
  if (time.some((r) => r.minus)) for (const r of time) if (r.amount && !r.sign) r.sign = 1;
  // Company ledgers book the other way round: 借方 is money coming in.
  if (followers(time, opening, -1) > Math.max(followers(time, opening, 1) * 2, time.length * 0.4)) for (const r of time) if (r.sign) r.sign = -r.sign as 1 | -1;
  let carry = opening;
  for (const r of time) {
    const { row } = r;
    if (r.amount && !r.sign) {
      const diff = carry !== undefined && row.balance !== undefined ? row.balance - carry : undefined;
      if (diff !== undefined && near(Math.abs(diff), r.amount)) r.sign = diff > 0 ? 1 : -1;
      else {
        const words = foldText(`${row.summary ?? ""} ${row.memo ?? ""}`);
        const [into, out] = [WORDS_IN.test(words), WORDS_OUT.test(words)];
        r.sign = into && !out ? 1 : -1;
        if (into === out) row.issues.push("direction_unclear");
      }
    } else if (r.amount && r.sign && row.balance !== undefined && carry !== undefined) {
      // A booking taken back stands in its own column with a minus, or in the wrong one.
      const diff = row.balance - carry;
      if (near(diff, -r.sign * r.amount) && !near(diff, r.sign * r.amount)) r.sign = -r.sign as 1 | -1;
    }
    if (row.balance !== undefined) carry = row.balance;
    else if (carry !== undefined) carry = cents(carry + (r.sign ?? 0) * (r.amount ?? 0));
  }
}

/** Finds the rows whose numbers were misread. Returns how many balances could be compared. */
export function checkBalances(time: readonly Raw[], opening: number | undefined): number {
  let carry = opening;
  let compared = 0;
  for (let i = 0; i < time.length; i++) {
    const { row, amount, sign } = time[i]!;
    const want = carry === undefined ? undefined : cents(carry + (sign ?? 0) * (amount ?? 0));
    if (row.balance === undefined) {
      carry = want;
      continue;
    }
    if (want === undefined) {
      carry = row.balance;
      continue;
    }
    compared++;
    if (near(want, row.balance)) {
      row.confidence = Math.max(row.confidence, 0.97);
      carry = row.balance;
      continue;
    }
    row.issues.push("balance_mismatch");
    row.expectedBalance = want;
    row.confidence = Math.min(row.confidence, 0.6);
    // When the next row follows from the expected balance, this balance was misread; otherwise the amount was.
    const next = time[i + 1];
    const step = next ? (next.sign ?? 0) * (next.amount ?? 0) : 0;
    carry = next?.row.balance !== undefined && near(want + step, next.row.balance) ? want : row.balance;
  }
  return compared;
}

/** Dates that break the order of their neighbours. */
export function checkDates(rows: readonly StatementRow[], step: 1 | -1): void {
  for (let i = 0; i < rows.length; i++) {
    const d = rows[i]!.date;
    if (!d) continue;
    const [a, b] = [rows[i - 1]?.date, rows[i + 1]?.date];
    const before = (x: string, y: string) => (step > 0 ? x <= y : x >= y);
    if ((a && !before(a, d) && (!b || before(a, b))) || (b && !before(d, b) && (!a || before(a, b)))) rows[i]!.issues.push("date_order");
  }
}

// ---------------------------------------------------------------------------
// Head of the statement
// ---------------------------------------------------------------------------

type Hit = Labelled<StatementLabel>;
type Parsed<T> = { value: T; start: number; end: number } | null;

function pick<T>(hits: readonly Hit[], key: StatementLabel, parse: (text: string) => Parsed<T>): Found<T> | undefined {
  for (const h of hits) {
    if (h.key !== key) continue;
    for (const v of h.values) {
      const r = parse(valueText(v));
      if (r) return found(v, r.value, v.start + r.start, v.start + r.end);
    }
  }
  return undefined;
}

const BANKS =
  /(?:[\u3400-\u9fff]{2,12}?(?:银行|銀行|信用社|信用合作社|信用金庫|信用組合|农商行|農會|农会|漁會|储蓄)(?:[（(][\u3400-\u9fff]{2,6}[）)])?\s?(?:股份有限公司|有限责任公司|有限公司)?)|\b(?:[A-Z][\w&'’.-]*\s+){1,4}(?:Bank|BANK|Credit Union|Building Society|Savings)\b(?:\s*\([A-Z][A-Za-z ]{2,24}\))?(?:\s+(?:plc|PLC|N\.?A\.?|Ltd\.?|Limited|AG|S\.?A\.?|of\s+[A-Z]\w+(?:\s[A-Z]\w+)*))?|\bBank of [A-Z]\w+(?:\s[A-Z]\w+)*|\b(?:Stadt|Kreis)?[Ss]parkasse\s+[A-Z][\w-]+(?:-[A-Z]\w+)*|\b(?:Volks|Raiffeisen|Commerz|Post)bank\b(?:\s+[A-Z][\w-]+)*|\b(?:Banco|Banca|Banque|Caixa|Caja|Cassa di Risparmio|Crédit|Caisse)\s+(?:de\s+|di\s+|du\s+)?[A-ZÀ-Þ][\w'’À-ÿ-]+(?:\s[A-ZÀ-Þ][\w'’À-ÿ-]+)*|\bHSBC\b/;
// "HKD Savings", "Premier Savings": kinds of accounts.
const NO_BANK = /^(?:开户|開戶|付款|收款|对方|對方|本行|该行|中央|往来|往來|指定|各|我|受托|代理)|^(?:[A-Z]{3}|Online|Premier|Personal|Regular|Statement|Total|Your|My|Everyday|Basic|High[- ]Yield|Joint|Primary|Student|Holiday|Emergency)\s+Savings$/;

/** The word for a bank on a line of its own, in Korean and in other scripts: 「가상은행」, "ΤΡΑΠΕΖΑ ΥΠΟΔΕΙΓΜΑ Α.Ε.", "ПРИМЕРБАНК". */
const OTHER_BANK = /(?:은행|저축은행|새마을금고|신협|농협|수협)(?![가-힣])|(?:банк|банка)(?![\u0400-\u052f])|τραπεζα|bank|(?<![\u0620-\u06d3])(?:ال)?(?:بنك|مصرف|بانك)(?![\u0620-\u06d3])|बैंक|ธนาคาร/;

function bankOf(view: View, hits: readonly Hit[], tables: ReadonlySet<TableBlock>): Found<string> | undefined {
  const sizes = view.pieces.map((p) => p.size).filter((x) => x > 0).sort((a, b) => a - b);
  // The bank's own name in the letterhead: no heading of the text, but larger than it.
  const letterhead = (p: Piece): boolean => p.page.page === 1 && p.box[1] < 0.2 * p.page.height && p.size > 1.15 * (sizes[sizes.length >> 1] ?? 0);
  const rank = (p: Piece): number => {
    const role = p.block.type === "text" ? p.block.role : "";
    return (role === "title" ? 4 : role === "heading" || letterhead(p) ? 3 : role === "header" ? 2.5 : role === "footer" ? 1 : p.block.type === "stamp" || p.block.type === "figure" ? 0.5 : 2) - p.page.page * 0.5 - (p.box[1] / p.page.height) * 0.8;
  };
  const list = view.pieces
    .filter((p) => !(p.table && tables.has(p.table)))
    .flatMap((p) => {
      const m = BANKS.exec(p.text);
      // 示例有限公司银行存款日记账 names a company, not a bank.
      if (!m || NO_BANK.test(m[0]) || /(?:公司|集团|集團|中心|厂|廠)(?:银行|銀行)$/.test(m[0]) || /^存款/.test(p.text.slice(m.index + m[0].length))) return [];
      return [{ p, m, score: rank(p) - (/[:：]/.test(p.text.slice(0, m.index)) ? 2.5 : 0) }];
    })
    .sort((a, b) => b.score - a.score);
  const [top] = list;
  if (top) return found({ piece: top.p, start: top.m.index, end: top.m.index + top.m[0].length, trust: 0.96 }, top.m[0].trim());
  const named = /[가-힣]/.test(view.text) || writingOf(printedText(view)).main ? view.pieces.find((p) => !p.table && p.page.page === 1 && p.box[1] < 0.25 * p.page.height && p.text.length < 60 && !/[\d:：]/.test(p.text) && OTHER_BANK.test(p.fold)) : undefined;
  if (named) return found({ piece: named, start: 0, end: named.text.length, trust: 0.93 }, named.text.trim());
  return pick(hits, "bank", (t) => (t.trim().length >= 3 && t.length < 60 && !/^\W*\d+\W*$/.test(t) ? { value: t.trim(), start: 0, end: t.length } : null));
}

const LAST_DAY = (y: number, m: number): string => `${y}-${String(m).padStart(2, "0")}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, "0")}`;

/** "2026-03-01 至 2026-03-31", "1 February 2026 to 28 February 2026", "2026年3月" */
function readRange(text: string, style: DateStyle): { from: Parsed<string>; to: Parsed<string> } | null {
  const a = readDate(text, style);
  if (a) {
    const rest = text.slice(a.end);
    const b = readDate(rest, style) ?? readDate(rest.replace(/^\s*(?:to|until|through|bis|au|al|至|到|~|～|-|–|—)\s*/i, (s) => " ".repeat(s.length)), style, true);
    if (!b || !/^[^\d]{0,24}$/.test(rest.slice(0, b.start))) {
      // "October 1 through October 31, 2026"
      const first = datesIn(text.slice(0, a.start), style).pop();
      if (!first || !/^\s*(?:to|until|through|bis(?: zum)?|au|al|至|到|~|～|-|–|—)\s*$/i.test(text.slice(first.end, a.start))) return null;
      const year = Number(a.iso.slice(0, 4));
      // "Estratto conto n. 11/2026 al 30/11/2026": the month begins with its first day.
      const same = `${year}${first.iso.slice(4)}${first.precision === "month" ? "-01" : ""}`;
      return { from: { value: same > a.iso ? `${year - 1}${same.slice(4)}` : same, start: first.start, end: first.end }, to: { value: a.iso, start: a.start, end: a.end } };
    }
    const to = withYear(b.iso, a.iso, undefined, style.now);
    const [from, end] = [{ value: a.iso, start: a.start, end: a.end }, { value: to < a.iso && b.iso.startsWith("-") ? `${Number(a.iso.slice(0, 4)) + 1}${to.slice(4)}` : to, start: a.end + b.start, end: a.end + b.end }];
    return from.value <= end.value ? { from, to: end } : { from: end, to: from };
  }
  // "1 Feb – 28 Feb 2026": the first date borrows its year from the second.
  const loose = readDate(text, style, true);
  if (loose) {
    const b = readDate(text.slice(loose.end), style);
    if (b && b.start < 12) {
      const y = Number(b.iso.slice(0, 4));
      const from = `${y}-${loose.iso.slice(2)}`;
      return { from: { value: from > b.iso ? `${y - 1}-${loose.iso.slice(2)}` : from, start: loose.start, end: loose.end }, to: { value: b.iso, start: loose.end + b.start, end: loose.end + b.end } };
    }
  }
  const month = /(?<!\d)(20\d{2}|1\d{2})\s*(?:年|[-/.])\s*(\d{1,2})\s*(?:月|(?![\d\-/.]))/.exec(text);
  if (month) {
    const y = month[1]!.length === 3 ? Number(month[1]) + 1911 : Number(month[1]);
    const m = Number(month[2]);
    if (m >= 1 && m <= 12 && (month[1]!.length === 4 || style.roc)) {
      const place = { start: month.index, end: month.index + month[0].length };
      return { from: { value: `${y}-${String(m).padStart(2, "0")}-01`, ...place }, to: { value: LAST_DAY(y, m), ...place } };
    }
  }
  return null;
}

function periodOf(view: View, hits: readonly Hit[], tables: ReadonlySet<TableBlock>, style: DateStyle): { from?: Found<string>; to?: Found<string> } {
  const ranges: Value[] = hits.filter((h) => h.key === "period").flatMap((h) => h.values);
  for (const p of view.pieces) if (!(p.table && tables.has(p.table))) ranges.push({ piece: p, start: 0, end: p.text.length, trust: 0.93 });
  const labelled = hits.filter((h) => h.key === "period").length;
  for (const [i, v] of ranges.entries()) {
    const r = readRange(valueText(v), style);
    // A month in running text is no period; behind its label or in the title it is.
    if (!r?.from || !r.to || (i >= labelled && r.from.start === r.to.start && !/对账单|账单|流水|明细|statement|auszug/.test(v.piece.fold))) continue;
    return { from: found(v, r.from.value, v.start + r.from.start, v.start + r.from.end), to: found(v, r.to.value, v.start + r.to.start, v.start + r.to.end) };
  }
  const day = (text: string): Parsed<string> => {
    const d = readDate(text, style);
    return d ? { value: d.iso, start: d.start, end: d.end } : null;
  };
  const [from, to] = [pick(hits, "periodStart", day), pick(hits, "periodEnd", day)];
  return { ...(from ? { from } : {}), ...(to ? { to } : {}) };
}

const ACCOUNT = /[A-Z]{0,2}[\d*•xX×][\d*•xX×\s\-–.]{3,40}[\d*•xX×]|\d{4,}/;
/** French and Italian ones have letters inside. */
const IBAN = /(?<![A-Z0-9])[A-Z]{2}\d{2}(?: ?[A-Z0-9]{4}){2,7}(?: ?[A-Z0-9]{1,4})?(?![A-Za-z0-9])/;
/** "...8820", "ending in 8820": all that is printed of it. */
const TAIL = /(?:\.{2,}|…)\s?(\d{4})(?!\d)|\bend(?:s|ing)\s+(?:in|with)\s+(\d{4})(?!\d)/i;

const BALANCE_ON = /(?:balance|kontostand|saldo|solde|余额|结余|残高)[^\d.,;:]{0,20}$/;

/** "Balance on October 1 … Balance on October 31", "Kontostand am 30.11.2026": the day says which of them it is. */
function datedBalances(view: View, tables: ReadonlySet<TableBlock>, style: DateStyle, from: string | undefined, amount: (text: string) => Parsed<number>): { day: string; value: Found<number> }[] {
  const out: { day: string; value: Found<number> }[] = [];
  for (const p of view.pieces) {
    if (p.table && tables.has(p.table)) continue;
    const [d] = datesIn(p.text, style, from);
    if (!d || d.precision !== "day" || !BALANCE_ON.test(p.fold.slice(0, d.start))) continue;
    const { right } = neighbours(view, p);
    for (const v of [{ piece: p, start: d.end, end: p.text.length, trust: 0.98 }, ...(right ? [{ piece: right, start: 0, end: right.text.length, trust: 0.97 }] : [])]) {
      const r = amount(valueText(v));
      if (!r) continue;
      out.push({ day: d.iso, value: found(v, r.value, v.start + r.start, v.start + r.end) });
      break;
    }
  }
  return out.sort((a, b) => a.day.localeCompare(b.day));
}

// ---------------------------------------------------------------------------

/** Reads one account's statement; give it all pages of the statement in one document. */
export function readStatement(input: DocInput, opts: ReadStatementOptions = {}): BankStatement {
  const view = viewOf(asDocument(input));
  const now = opts.now ?? new Date();
  const language = view.doc.languages[0] ?? "";
  const roc = /民国|新台币|\btwd\b/.test(view.text) || (language === "zh-Hant" && !/人民币|港币|\bhkd\b/.test(view.text));
  const all = scan(view, STATEMENT_LABELS);
  const text = printedText(view);
  const currency =
    (writingOf(text).main ? inferCurrency(text) : undefined) ??
    pick(all, "currency", (t) => {
      const c = namedCurrency(t);
      return c ? { value: c, start: 0, end: t.length } : null;
    })?.value ??
    namedCurrency(view.text) ??
    opts.currency ??
    (language === "zh-Hant" ? "TWD" : language === "zh-Hans" ? "CNY" : language === "ja" ? "JPY" : inferCurrency(text));
  const style: DateStyle = { order: dateOrder(view, currency, now), roc, calendar: calendarOf(text), now };
  const read = readTables(view, style);
  const hits = all.filter((h) => !(h.piece.table && read.tables.has(h.piece.table)));

  const period = periodOf(view, hits, read.tables, style);
  /** Dates beside it are no amounts, and a bare small number only is one when nothing else stands there. */
  const amount = (t: string): Parsed<number> => {
    const free = withoutDates(t, style);
    const list = readAmounts(free);
    const a = list.find((x) => x.currency || x.decimals > 0 || /\d[,.'\s]\d{3}/.test(free.slice(x.start, x.end))) ?? (/^\W*\d+\W*$/.test(free) ? list[0] : undefined);
    return a ? { value: a.mark === "out" ? -Math.abs(a.value) : a.value, start: a.start, end: a.end } : null;
  };
  // "账户余额" over a column of figures names the column, not the balance at the end.
  const single = hits.map((h) => (h.key === "opening" || h.key === "closing" ? { ...h, values: h.values.filter((v) => v.piece === h.piece || v.piece.box[1] < h.piece.box[3] || !amount(neighbours(view, v.piece).below?.text ?? "")) } : h));
  const dated = datedBalances(view, read.tables, style, period.from?.value, amount);
  const onDay = (last: boolean): Found<number> | undefined => {
    const d = dated[last ? dated.length - 1 : 0];
    if (!d) return undefined;
    if (dated.length > 1 && dated[0]!.day !== dated[dated.length - 1]!.day) return d.value;
    // A single one: at the end of the period, or before it.
    const ends = !period.to || d.day >= period.to.value;
    return ends === last ? d.value : undefined;
  };
  const rows = read.raws.map((r) => r.row);
  // Dates: the year from the period, a day that is printed once for all its bookings.
  let day: string | undefined;
  for (const row of rows) {
    if (row.date) day = row.date = withYear(row.date, period.from?.value, period.to?.value, now);
    else if (day) row.date = day;
    else row.issues.push("date_missing");
  }

  const booked = rows.filter((r) => r.date);
  const [first, final] = [booked[0]?.date, booked[booked.length - 1]?.date];
  const opening = read.opening ?? onDay(false) ?? pick(single, "opening", amount);
  let newest = !!first && !!final && first > final;
  if (first === final) newest = followers([...read.raws].reverse(), undefined, 1) > followers(read.raws, opening?.value, 1);
  const time = newest ? [...read.raws].reverse() : read.raws;
  settleDirections(time, opening?.value);
  const compared = checkBalances(time, opening?.value);
  checkDates(rows, newest ? -1 : 1);

  const totals = { debit: 0, credit: 0, debitCount: 0, creditCount: 0 };
  for (const { row, amount: value, sign } of read.raws) {
    if (value === undefined) row.issues.push("amount_missing");
    else if (sign === -1) {
      row.debit = value;
      totals.debit = cents(totals.debit + value);
      totals.debitCount++;
    } else {
      row.credit = value;
      if (value) {
        totals.credit = cents(totals.credit + value);
        totals.creditCount++;
      }
    }
    if (row.confidence < 0.7 && !row.issues.length) row.issues.push("low_confidence");
    row.confidence = Math.round(row.confidence * 100) / 100;
    row.issues = [...new Set(row.issues)];
  }

  const [oldest, latest] = [time.find((r) => r.row.balance !== undefined), [...time].reverse().find((r) => r.row.balance !== undefined)];
  const at = (r: Raw, value: number, source: "text" | "computed"): Found<number> => ({ value, text: source === "text" ? (r.balanceCell?.text ?? "").trim() : "", confidence: r.row.confidence, page: r.row.page, ...(source === "text" && r.balanceCell ? { box: r.balanceCell.cell.box } : {}), source });
  const start = opening ?? (oldest && oldest === time[0] && oldest.amount !== undefined ? at(oldest, cents(oldest.row.balance! - (oldest.sign ?? 0) * oldest.amount), "computed") : undefined);
  const end = read.closing ?? onDay(true) ?? pick(single, "closing", amount) ?? (latest ? at(latest, latest.row.balance!, "text") : undefined);

  const checks: StatementCheck[] = [];
  const sure = (f: Found<number> | undefined, ok: boolean) => f && (f.confidence = ok ? Math.max(f.confidence, 0.98) : Math.min(f.confidence, 0.6));
  if (compared) checks.push({ id: "running_balance", ok: !rows.some((r) => r.issues.includes("balance_mismatch")) });
  if (start && end && rows.length && read.raws.every((r) => r.amount !== undefined) && (start.source === "text" || end !== undefined)) {
    const want = cents(start.value + totals.credit - totals.debit);
    const ok = near(want, end.value);
    checks.push({ id: "opening_to_closing", ok, expected: want, actual: end.value });
    sure(start, ok);
    sure(end, ok);
  }
  const debitTotal = read.debitTotal ?? pick(hits, "debitTotal", amount);
  const creditTotal = read.creditTotal ?? pick(hits, "creditTotal", amount);
  if (debitTotal && rows.length) checks.push({ id: "debit_total", ok: near(Math.abs(debitTotal.value), totals.debit), expected: Math.abs(debitTotal.value), actual: totals.debit });
  if (creditTotal && rows.length) checks.push({ id: "credit_total", ok: near(Math.abs(creditTotal.value), totals.credit), expected: Math.abs(creditTotal.value), actual: totals.credit });

  const bank = bankOf(view, hits, read.tables);
  const holder = pick(hits, "holder", (t) => {
    const s = /^[^\t]*?(?=\s{3,}|$)/.exec(t)![0].trim();
    return s.length >= 2 && s.length <= 60 && !/^\W*\d+\W*$/.test(s) ? { value: s, start: 0, end: t.indexOf(s) + s.length } : null;
  });
  const account = pick(hits, "account", (t) => {
    const known = IBAN.exec(t) ?? TAIL.exec(t);
    if (known) return { value: known[1] ?? known[2] ?? known[0], start: known.index, end: known.index + known[0].length };
    const m = ACCOUNT.exec(t);
    // "current account statement" has a year near it, not a number; "30.11 2026" is a day too.
    if (m && readDate(m[0].trim().replace(/[\s.]+/g, "."), style)) return null;
    return m && (m[0].match(/\d/g) ?? []).length >= 4 && (m[0].match(/[\d*•xX×]/g) ?? []).length >= 6 ? { value: m[0].trim(), start: m.index, end: m.index + m[0].length } : null;
  });
  const span = (iso: string | undefined, printed: Found<string> | undefined): Found<string> | undefined => printed ?? (iso ? { value: iso, text: "", confidence: 0.8, page: 1, source: "computed" } : undefined);
  const days = booked.map((r) => r.date!).sort();
  const [from, to] = [span(days[0], period.from), span(days[days.length - 1], period.to)];
  const flagged = rows.filter((r) => r.issues.length).length;
  const confidence = rows.length ? (rows.reduce((s, r) => s + r.confidence, 0) / rows.length) * (1 - 0.5 * (flagged / rows.length)) * (checks.some((c) => !c.ok) ? 0.9 : 1) * (compared ? 1 : 0.85) : 0;
  return {
    ...(bank ? { bank } : {}),
    ...(holder ? { holder } : {}),
    ...(account ? { account } : {}),
    currency,
    ...(from ? { periodStart: from } : {}),
    ...(to ? { periodEnd: to } : {}),
    ...(start ? { openingBalance: start } : {}),
    ...(end ? { closingBalance: end } : {}),
    order: newest ? "newest_first" : "oldest_first",
    columns: read.columns,
    rows,
    totals,
    checks,
    flagged,
    confidence: Math.round(confidence * 100) / 100,
  };
}
