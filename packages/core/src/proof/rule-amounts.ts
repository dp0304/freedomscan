/** Amounts in words against digits, totals that do not add up, lines where quantity × price is off. */
import { findMoney, isZeroDecimalCurrency, type MoneyMatch } from "../util/money.ts";
import { amountWordsLike, findAmountWords } from "./amount-words.ts";
import { each } from "./pages.ts";
import type { Cell } from "./pages.ts";
import type { Finding, Rule } from "./rule.ts";

/** Looks like money and not like "3 months": a currency, thousands separators, decimals or some size. */
const isMoney = (m: MoneyMatch): boolean => m.explicit || m.decimals === 2 || /\d[,.]\d{3}/.test(m.raw) || Math.abs(m.amount) >= 1000;
const cents = (n: number): number => Math.round(n * 100);
/** "(NT$12,500)" after an amount in words is a remark, not the negative number of an accountant. */
export function withoutBrackets(m: MoneyMatch): MoneyMatch {
  if (!(m.amount < 0) || !/^[(（].*[)）]$/.test(m.raw)) return m;
  return { ...m, amount: -m.amount, start: m.start + 1, end: m.end - 1, raw: m.raw.slice(1, -1) };
}

/** 12500 written with the separators and decimals of `like` ("NT$12,000" → "NT$12,500"). */
export function writeAmountLike(value: number, like: { text: string; decimals: number }, grouped?: boolean): string {
  const num = /\d(?:[\d.,'\u00a0\u202f ]*\d)?/.exec(like.text);
  if (!num) return String(value);
  const raw = num[0];
  const comma = like.decimals > 0 ? raw[raw.length - like.decimals - 1] === "," : /\d\.\d{3}/.test(raw);
  const sep = /\d([.,'\u00a0\u202f ])\d{3}(?!\d)/.exec(like.decimals > 0 ? raw.slice(0, -like.decimals - 1) : raw)?.[1] ?? ((grouped ?? false) ? (comma ? "." : ",") : "");
  const decimals = like.decimals > 0 ? like.decimals : Number.isInteger(value) ? 0 : 2;
  const [int, frac] = Math.abs(value).toFixed(decimals).split(".") as [string, string | undefined];
  const s = int.replace(/\B(?=(\d{3})+(?!\d))/g, sep) + (frac ? (comma ? "," : ".") + frac : "");
  return like.text.slice(0, num.index) + s + like.text.slice(num.index + raw.length);
}

const SUB = /小計|小计|未稅|未税|不含税|銷售額|销售额|sub-?\s?total|zwischensumme|sous-total|imponibile|netto(?:betrag)?|net\s+amount/i;
const TAX = /營業稅|稅額|税额|增值税|消費税|\b(?:vat|gst|pst|hst|tax|mwst|ust|tva|iva)\b/i;
const TOTAL = /總計|总计|總額|总额|總金額|总金额|合計|合计|應付|应付|\b(?:grand\s+)?total\b|amount\s+due|gesamt(?:betrag)?|\bttc\b|\btotale\b/i;
/** Anything else that changes the sum: then nothing is said. */
const OTHER = /折扣|折讓|优惠|優惠|運費|运费|服務費|服务费|小費|小费|找零|收現|discount|shipping|delivery|tip|gratuity|service\s+charge|fee|deposit|rabatt|remise|versand|livraison|sconto|descuento|desconto|coupon|change|cash|rounding|已付|訂金|定金|預付/i;
const HEAD = { q: /數量|数量|qty|quantity|menge|quantité|cantidad|quantità|quantidade/i, p: /單價|单价|単価|unit\s*price|price|einzelpreis|prix\s+unitaire|precio|prezzo|preço/i, a: /金額|金额|小計|小计|複價|amount|total|betrag|montant|importe|importo|valor/i };

export const amountRule: Rule = ({ doc, locale, region, r }) => {
  const out: Finding[] = [];
  // No text: it only helps to name the currency, and would be read again for every amount.
  const ctx = { text: "", ...(locale ? { locale } : {}), ...(region ? { region } : {}) };
  const everywhere = new Set<number>();
  const perPage = doc.pages.map(({ page, text }) => {
    const money = findMoney(text, ctx).filter(isMoney).map(withoutBrackets);
    for (const m of money) everywhere.add(cents(m.amount));
    return { page, text, money, words: findAmountWords(text).filter((w) => w.value > 0) };
  });
  for (const { page, text, money, words } of perPage) {
    for (const w of words) {
      if (everywhere.has(cents(w.value))) continue;
      const near = money
        .map((m) => ({ m, d: m.start >= w.end ? m.start - w.end : w.start >= m.end ? w.start - m.end : 0, between: m.start >= w.end ? text.slice(w.end, m.start) : text.slice(m.end, w.start) }))
        .filter((x) => x.m.amount >= 0 && x.d <= 40 && (x.between.match(/\n/g)?.length ?? 0) <= 1 && !/[。；;]/.test(x.between))
        .sort((a, b) => a.d - b.d)[0];
      if (!near) continue;
      out.push({ page, start: w.start, end: w.end, after: null, kind: "amount", severity: "error", reason: r.wordsVsDigits(group(w.value), near.m.raw), confidence: 0.93, options: [amountWordsLike(near.m.amount, w)], related: [doc.span(page, near.m.start, near.m.end)] });
    }
  }

  const rows = doc.rows();
  const amounts = (row: Cell[]): { cell: Cell; m: MoneyMatch }[] => row.flatMap((cell) => findMoney(cell.text, ctx).map((m) => ({ cell, m })));
  // Subtotal + tax = total.
  const found: Record<"sub" | "tax" | "total", { cell: Cell; m: MoneyMatch }[]> = { sub: [], tax: [], total: [] };
  let other = false;
  for (const row of rows) {
    const text = row.map((x) => x.text).join(" ");
    const a = amounts(row).filter((x) => !/^\s*%/.test(x.cell.text.slice(x.m.end)));
    const last = a[a.length - 1];
    if (!last) continue;
    if (SUB.test(text)) found.sub.push(last);
    else if (TAX.test(text) && !/id|編號|编号|號碼|號|incl|included|內含|含稅|含税/i.test(text)) found.tax.push(last);
    else if (TOTAL.test(text)) found.total.push(last);
    else if (OTHER.test(text)) other = true;
  }
  const [sub] = found.sub;
  const [total] = found.total;
  if (sub && total && found.sub.length === 1 && found.total.length === 1 && found.tax.length > 0 && !other) {
    const tax = found.tax.reduce((s, x) => s + x.m.amount, 0);
    const sum = Math.round((sub.m.amount + tax) * 100) / 100;
    const slack = isZeroDecimalCurrency(total.m.currency) || total.m.decimals === 0 ? 1 : 0.011;
    const given = total.m.amount;
    // Tax may already be inside (total = subtotal).
    if (Math.abs(sum - given) > slack && Math.abs(sub.m.amount - given) > slack) {
      const at = place(total);
      out.push({ ...at, after: null, kind: "amount", severity: "warning", reason: r.total([sub, ...found.tax].map((x) => number(x.m)).join(" + "), writeAmountLike(sum, { text: total.m.raw, decimals: total.m.decimals }), number(total.m)), confidence: 0.75, options: [writeAmountLike(sum, { text: total.m.raw, decimals: total.m.decimals })], related: [sub, ...found.tax].map((x) => { const p = place(x); return doc.span(p.page, p.start, p.end); }) });
    }
  }
  // Quantity × price = amount, below a header that names all three.
  let table = false;
  for (const row of rows) {
    const text = row.map((x) => x.text).join(" ");
    if (HEAD.q.test(text) && HEAD.p.test(text) && HEAD.a.test(text) && !/\d{3}/.test(text)) {
      table = true;
      continue;
    }
    if (!table) continue;
    if (SUB.test(text) || TOTAL.test(text)) {
      table = false;
      continue;
    }
    const n = row.flatMap((cell) => {
      const v: { cell: Cell; m: MoneyMatch }[] = [];
      each(/[^\s]+/g, cell.text, (w) => {
        const [m] = findMoney(w[0], ctx);
        if (m && m.start === 0 && m.end === w[0].length) v.push({ cell, m: { ...m, start: w.index, end: w.index + w[0].length } });
      });
      return v;
    });
    if (n.length !== 3) continue;
    const [q, p, a] = n as [(typeof n)[0], (typeof n)[0], (typeof n)[0]];
    if (!Number.isInteger(q.m.amount) || q.m.amount > 9999 || q.m.amount < 1) continue;
    const right = Math.round(q.m.amount * p.m.amount * 100) / 100;
    if (Math.abs(right - a.m.amount) <= (a.m.decimals ? 0.011 : 1)) continue;
    // Price and quantity in the other order give the same product; a discount column would be a fourth number.
    const at = place(a);
    out.push({ ...at, after: null, kind: "amount", severity: "warning", reason: r.row(number(q.m), number(p.m), writeAmountLike(right, { text: a.m.raw, decimals: a.m.decimals }), number(a.m)), confidence: 0.8, options: [writeAmountLike(right, { text: a.m.raw, decimals: a.m.decimals })], related: [q, p].map((x) => { const s = place(x); return doc.span(s.page, s.start, s.end); }) });
  }
  return out;
};

const place = (x: { cell: Cell; m: MoneyMatch }): { page: number; start: number; end: number } => ({ page: x.cell.page, start: x.cell.start + x.m.start, end: x.cell.start + x.m.end });
const number = (m: MoneyMatch): string => m.raw.trim();
function group(n: number): string {
  const [i, f] = (Number.isInteger(n) ? String(n) : n.toFixed(2)).split(".") as [string, string | undefined];
  return i.replace(/\B(?=(\d{3})+(?!\d))/g, ",") + (f ? `.${f}` : "");
}
