/** What a paragraph is for: title, heading, list item, caption, header, footer, page number, footnote. */
import type { Bounds } from "../types.ts";
import type { TextDraft } from "./blocks.ts";
import type { Item } from "./items.ts";
import { weightedMedian } from "./frame.ts";
import type { Line } from "./rules.ts";

export const PAGE_NUMBER = /^(?:[-–—·•\s]*\d{1,4}[-–—·•\s]*|(?:第\s*\d+\s*[页頁](?:\s*[/／,，]?\s*[共全]\s*\d+\s*[页頁])?|[共全]\s*\d+\s*[页頁])|(?:page|seite|p\.?|pág(?:ina)?\.?)\s*\d+(?:\s*(?:of|von|de|\/|l)?\s*\d+)?|\d+\s*[/／]\s*\d+(?:\s*[页頁ページ]*)?|\d+\s*ページ)$/i;
const CAPTION = /^(?:图表|圖表|图|圖|附图|附圖|表格|附表|表|写真|図|figure|fig\.?|table|tab\.?|abb\.?|abbildung|tabelle|chart)\s*[\d一二三四五六七八九十A-Z]+(?:[.\-–．]\d+)*(?:[.:：．、\s]|$)/i;
const LIST_KINDS = new Set(["bullet", "box", "1.", "1)", "1、", "(1)", "①", "一、", "(一)", "i.", "a.", "(a)", "A."]);

/** The amount to pay is printed large, "Total HK$5,050.00", 「實發金額：48,903元」, but heads no text. */
const AMOUNT_LAST = /(?:[$€£¥￥]\s?\d[\d,.]*\d|\d[\d,.]*\d\s?(?:[元円圓圆€]|EUR|USD))[\s\-)）整]*(?:[（(]?(?:税込|税抜|含税|含稅)[)）]?)?$/;
/** "Rechnungsnummer: RE-2026-1188", "Date: 12/11/2026": a label and its value. */
const LABELLED = /[:：]\s*(?=(?:\D*\d){3})[\p{Lu}\d][\p{Lu}\d\s.,/\-]*$/u;
/** Whom a letter or an invoice is for. */
const PARTY = /^(?:(?:bill(?:ed)?|ship(?:ped)?|sold|deliver(?:ed)?|remit|invoiced?)\s+to|from|to|attn\.?|rechnung an|lieferung an|factur[ée]e? à|livr[ée]e? à|買受人|買方|賣方|购买方|销售方|買い?主|收件人|寄件人|客[戶户](?:名[稱称])?)\s*[:：]?$/i;
const PERSON = /^(?:frau|herrn?|mrs?|ms|mme|mlle|m)\.?\s+\p{Lu}[\p{L}.'’\- ]{2,30}$|^.{2,20}(?:様|御中|殿)$/iu;
const FIRM = /\b(?:inc|llc|ltd|limited|corp|corporation|company|gmbh|ag|kg|eg|ohg|sarl|sas|bank|plc|llp|lp)\b\.?|公司|銀行|银行|株式会社|合同会社|[診诊醫医][所院]$/i;

/** Large or bold, but no heading: an amount, a date, a number, a label with its value, somebody's name. */
function headsNothing(text: string): boolean {
  const digits = (text.match(/\d/g) ?? []).length;
  const letters = (text.match(/\p{L}/gu) ?? []).length;
  return AMOUNT_LAST.test(text) || LABELLED.test(text) || PARTY.test(text) || PERSON.test(text) || (digits >= 5 && digits > 1.5 * letters);
}

export interface RoleContext {
  width: number;
  height: number;
  /** Tables and pictures, for captions. */
  things: readonly Bounds[];
  rules: readonly Line[];
  /** All text of the page, also in tables. */
  text: readonly Item[];
}

/** Every line has its middle in the middle of the page, and begins further in than the text does (`start`). */
function inTheMiddle(d: TextDraft, start: number, width: number): boolean {
  const em = d.style.size;
  const rows: Bounds[] = [];
  for (const i of d.items) {
    const last = rows[rows.length - 1];
    if (last && (i.y0 + i.y1) / 2 < last[3] && (i.y0 + i.y1) / 2 > last[1]) rows[rows.length - 1] = [Math.min(last[0], i.x0), last[1], Math.max(last[2], i.x1), last[3]];
    else rows.push([i.x0, i.y0, i.x1, i.y1]);
  }
  const off = Math.max(...rows.map((r) => Math.abs(r[0] + r[2] - width) / 2));
  const inside = Math.min(...rows.map((r) => r[0])) - start;
  return (off < Math.max(0.5 * em, 0.012 * width) && inside > 1.5 * em) || (off < 0.005 * width && inside > 0.4 * em);
}

/** Text at the edge of the page, apart from the rest. Found before columns are looked for, because it belongs to none. */
export function marginRows(rows: readonly { y0: number; y1: number; size: number; text: string }[], height: number, things: readonly Bounds[]): Set<number> {
  const out = new Set<number>();
  const size = weightedMedian(rows.map((r) => ({ v: r.size, w: Math.min(60, r.text.length) + 1 })));
  const n = rows.length;
  if (n < 4) return out;
  const apart = (a: number, b: number) => b - a > 1.5 * size;
  const scan = (from: number, step: 1 | -1) => {
    for (let k = 0, i = from; k < 2 && i >= 0 && i < n; k++, i += step) {
      const r = rows[i]!;
      const next = rows[i + step];
      const outer = step > 0 ? r.y1 < 0.085 * height : r.y0 > 0.915 * height;
      if (!outer || r.size > 1.12 * size) break;
      const nearest = step > 0 ? Math.min(next ? next.y0 : height, ...things.map((t) => t[1])) : Math.max(next ? next.y1 : 0, ...things.map((t) => t[3]));
      if (step > 0 ? apart(r.y1, nearest) : apart(nearest, r.y0)) {
        for (let j = from; j !== i + step; j += step) out.add(j);
      }
    }
  };
  scan(0, 1);
  scan(n - 1, -1);
  return out;
}

/** Sets roles and heading levels. `margin`: drafts that stand apart at the top or bottom. */
export function assignRoles(all: readonly TextDraft[], margin: ReadonlySet<TextDraft>, ctx: RoleContext): void {
  for (const d of margin) d.role = PAGE_NUMBER.test(d.text.trim()) ? "pageNumber" : d.box[1] < ctx.height / 2 ? "header" : "footer";
  const list = all.filter((d) => !margin.has(d) && !d.vertical);
  const long = list.filter((d) => d.rows > 1 || d.text.length >= 24);
  // On a page of tables and forms their text is the measure.
  const base = long.reduce((s, d) => s + d.text.length, 0) > 150 ? long : ctx.text.map((i) => ({ style: i.style, text: i.text }));
  const body = weightedMedian(base.map((d) => ({ v: d.style.size, w: d.text.length })));
  const weight = (b: boolean) => base.filter((d) => d.style.bold === b).reduce((s, d) => s + d.text.length, 0);
  const allBold = weight(true) > weight(false);

  const heads: TextDraft[] = [];
  /** As large or bold as a heading. */
  const loud = new Set<TextDraft>();
  list.forEach((d, i) => {
    const { size, bold } = d.style;
    const text = d.text.trim();
    if (!text || d.role !== "paragraph") return;
    if (PAGE_NUMBER.test(text) && !/^\d+$/.test(text) && (d.box[1] > 0.88 * ctx.height || d.box[3] < 0.12 * ctx.height)) {
      d.role = "pageNumber";
      return;
    }
    const near = ctx.things.some((t) => Math.min(Math.abs(t[1] - d.box[3]), Math.abs(d.box[1] - t[3])) < 1.8 * size && t[0] < d.box[2] && t[2] > d.box[0]);
    if (near && CAPTION.test(text) && d.rows <= 3) {
      d.role = "caption";
      return;
    }
    const letters = text.replace(/[\s\d.,:;/\-()¥$€£%*]/g, "").length;
    const sentence = /[。；;，,、]$/.test(text) || (/[.]$/.test(text) && text.length > 40);
    const ratio = size / body;
    const next = list[i + 1];
    const prev = list[i - 1];
    const above = prev && prev.box[3] < d.box[1] + size ? d.box[1] - prev.box[3] : Infinity;
    const below = next && next.box[1] > d.box[3] - size ? next.box[1] - d.box[3] : Infinity;
    // The machine-readable lines of a passport are large, but no heading.
    if (letters < 2 || d.rows > 3 || text.length > 130 || sentence || d.tabs || text.includes("<<")) return;
    const larger = ratio >= 1.13;
    // Bold at the size of the text: a heading when it stands closer to what follows than to what comes before.
    const strong = bold && !allBold && d.rows <= 2 && ratio > 0.97 && !/[：:]$/.test(text) && above > 1.15 * below && above > 0.55 * size && !!next && !(next.style.bold && next.rows === 1);
    if (!larger && !strong) return;
    loud.add(d);
    if (!headsNothing(text)) heads.push(d);
  });
  // The title: the largest line in the upper half, if it stands out.
  const first = heads.filter((d) => d.box[1] < 0.45 * ctx.height).sort((a, b) => b.style.size - a.style.size)[0];
  if (first && first.style.size >= 1.2 * body && (first.align === "center" || first.style.size >= 1.3 * body)) {
    const others = heads.filter((d) => d !== first);
    if (others.every((d) => d.style.size < 0.97 * first.style.size || Math.abs(d.box[1] - first.box[3]) < 1.5 * first.style.size)) first.role = "title";
  }
  const title = heads.find((d) => d.role === "title");
  // An address, a list of dates: line after line of one size, and nothing below any of them.
  const run: TextDraft[] = [];
  const settle = () => {
    if (run.length > 2) run.forEach((d) => heads.includes(d) && heads.splice(heads.indexOf(d), 1));
    run.length = 0;
  };
  for (const d of list) {
    const last = run[run.length - 1];
    if (last && !(d.box[1] - last.box[3] < 1.1 * d.style.size && d.box[1] > last.box[1] && Math.abs(d.style.size - last.style.size) < 0.12 * d.style.size)) settle();
    if (loud.has(d) && d !== title) run.push(d);
    else settle();
  }
  settle();
  // The firm above or beside the title of its paper is a letterhead.
  const [top] = heads;
  if (title && top && top !== title && top.box[1] < title.box[1] + title.style.size && top.box[1] < 0.15 * ctx.height && FIRM.test(top.text)) heads.shift();
  const sizes = [...new Set(heads.filter((d) => d.role !== "title").map((d) => Math.round(d.style.size * 10) / 10))].sort((a, b) => b - a);
  for (const d of heads) {
    if (d.role === "title") continue;
    d.role = "heading";
    d.level = Math.min(3, sizes.indexOf(Math.round(d.style.size * 10) / 10) + 1) as 1 | 2 | 3;
  }

  // Titles in the middle of the page, whatever text around them the edges were taken from.
  const start = Math.min(...all.map((d) => d.box[0]), ...ctx.things.map((t) => t[0]));
  for (const d of heads) {
    if (d.align === "center" || !inTheMiddle(d, start, ctx.width)) continue;
    d.align = "center";
    d.indent = { left: 0, right: 0, first: 0 };
  }

  // List items: bullets always, numbers when their neighbours carry on the count.
  const marked = list.filter((d) => d.role === "paragraph" && d.mark && LIST_KINDS.has(d.mark.kind));
  marked.forEach((d) => {
    const m = d.mark!;
    const at = list.indexOf(d);
    const around = list.slice(Math.max(0, at - 6), at + 7).filter((o) => o !== d && o.mark?.kind === m.kind && (o.role === "paragraph" || o.role === "list"));
    if (m.kind === "bullet" || around.some((o) => Math.abs(o.mark!.number - m.number) === 1)) d.role = "list";
  });
  // Small print under a short line at the bottom.
  const foot = ctx.rules.find((l) => l.at > 0.6 * ctx.height && l.to - l.from < 0.45 * ctx.width && l.to - l.from > 0.08 * ctx.width);
  if (foot) for (const d of list) if (d.role === "paragraph" && d.box[1] > foot.at && d.style.size < 0.93 * body && Math.abs(d.box[0] - foot.from) < 3 * body) d.role = "footnote";
}
