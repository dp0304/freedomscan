/**
 * Simple change requests understood without a model: 「把所有日期改成 2027-01-15」, "change Smith to
 * Smyth everywhere", 「把租金改成 15,000」. Anything else gives null and is left to the AI.
 */
import type { Locale, RegionCode } from "@freedomscan/schema";
import { isHan, scriptCounts } from "../util/text.ts";
import { findAll, planReplace, readAmount, readDate, type FindOptions } from "./find.ts";
import { each, lineEnd, toDoc } from "./pages.ts";
import { reasonLang, type ReasonLang } from "./reasons.ts";
import { scriptKey } from "./script.ts";
import type { CoeditCommand, CoeditResult, FoundText, TextEdit, TextPage } from "./types.ts";

/** "Change the rent": the date or amount that follows this label. */
export interface LabelCommand {
  label: string;
  kind: "date" | "amount";
  replace: string;
}

const Q = "[\"'“”‘’「」『』《》«»„]";
const ALL_ZH = "(?:文件|文档|文檔|全文|文中|合約|契約|合同|內容|内容|這份|这份|裡|里|中|內|内|的|所有|全部|全|每個|每个|每一個|每一个|\\s)*";
const EVERY_ZH = "(?:都|全部|全|一律|統一|统一|一併|一并|\\s)*";

/** Sentence patterns; group 1 is what to change, group 2 what it becomes. */
const PATTERNS: RegExp[] = [
  new RegExp(`^(?:把|將|将)?\\s*${ALL_ZH}(.+?)\\s*${EVERY_ZH}(?:更改成|更改為|更改为|修改成|修改為|修改为|改寫成|改写成|更正為|更正为|改成|改為|改为|改到|換成|换成|換為|换为|替換成|替换成|替換為|替换为|取代成|取代為|取代为|變成|变成|變更為|变更为)\\s*(.+)$`),
  /^(?:change|replace|update|set|correct|rename|switch|make|turn)\s+(?:(?:all|every|each|any|the|of|occurrences?|instances?|mentions?|both)\s+)*(.+?)(?:\s+everywhere)?\s+(?:to|with|by|into)\s+(.+?)(?:\s+(?:everywhere|throughout|in\s+the\s+(?:whole\s+)?document))?$/i,
  /^(?:all|every)\s+(.+?)\s+(?:to|should\s+be|=)\s+(.+)$/i,
  /^(?:すべて(?:の)?|全て(?:の)?|全部(?:の)?)?\s*(.+?)\s*を\s*(?:すべて|全て|全部)?\s*(.+?)\s*(?:に|へ)\s*(?:変更|置き換え|置換|修正|変え|直し|書き換え|統一)(?:する|して|し)?(?:て)?(?:ください|下さい)?$/,
  /^(?:모든|전체|전부|모두)?\s*(.+?)\s*(?:을|를)\s*(?:모두|전부|다)?\s*(.+?)\s*(?:으로|로)\s*(?:모두|전부|다)?\s*(?:바꿔|바꾸|변경|수정|교체|고쳐|고치)(?:해|하)?(?:기|세요|줘|주세요|\s주세요|\s줘)?$/,
  /^(?:cambia|cambiar|cambie|reemplaza|reemplazar|reemplace|sustituye|sustituir|sustituya|modifica|modificar)\s+(?:(?:todas|todos|toda|todo|las|los|la|el|cada)\s+)*(.+?)\s+(?:por|a|con|en)\s+(.+)$/i,
  /^(?:mude|mudar|altere|alterar|substitua|substituir|troque|trocar)\s+(?:(?:todas|todos|toda|todo|as|os|a|o|cada)\s+)*(.+?)\s+(?:por|para|com)\s+(.+)$/i,
  /^(?:change|changer|changez|remplace|remplacer|remplacez|modifie|modifier|modifiez)\s+(?:(?:toutes|tous|toute|tout|les|le|la|chaque)\s+|l['’])*(.+?)\s+(?:par|en|à|au)\s+(.+)$/i,
  /^(?:ändere|ändern|ersetze|ersetzen|tausche|tauschen)\s+(?:sie\s+)?(?:(?:alle|jede|jeden|jedes|die|den|das|der)\s+)*(.+?)\s+(?:in|durch|zu|auf|gegen|mit)\s+(.+?)(?:\s+um)?$/i,
  /^(?:cambia|cambiare|sostituisci|sostituire|modifica|modificare)\s+(?:(?:tutte|tutti|tutta|tutto|le|i|gli|il|la|lo|ogni)\s+|l['’])*(.+?)\s+(?:con|in|a)\s+(.+)$/i,
  /^(.+?)\s*(?:→|->|=>|⇒|➜)\s*(.+)$/,
];

const POLITE = /^(?:請|请|麻煩|麻烦|幫我|帮我|幫忙|帮忙|我想|我要|想要|可以|能不能|please|pls|can\s+you|could\s+you|i\s+want\s+to|i\s+would\s+like\s+to|bitte|por\s+favor|s['’]il\s+(?:te|vous)\s+pla[iî]t|per\s+favore)[\s,，:：]*/i;

const DATES = /^(?:的)?(?:日期|日子|時間|时间|日付|日時|날짜|일자|dates?|fechas?|datas?|daten?|datum|dates?|date)$/i;
const AMOUNTS = /^(?:的)?(?:金額|金额|價格|价格|價錢|价钱|價款|数字金额|金額數字|금액|가격|amounts?|prices?|sums?|figures?|importes?|montos?|precios?|valor(?:es)?|preços?|quantias?|montants?|prix|beträge?|betrag|preise?|importi|importo|prezzi|prezzo)$/i;
/** Labels whose value is meant when it is a date or an amount. */
const NAMES = /^(?:姓名|名字|人名|名稱|名称|公司名稱|公司名称|公司|客戶|客户|name|the\s+name|company|nombre|nome|nom|namen?|名前|이름)\s*[:：]?\s*(?=\S)/i;

const strip = (s: string): string => s.trim().replace(new RegExp(`^${Q}+|${Q}+$`, "g"), "").trim();

/** A short text that is probably a person or a company, so that other spellings should be found too. */
function looksLikeName(s: string): boolean {
  if (/^[\u4e00-\u9fff]{2,4}$/.test(s) || /(?:公司|事務所|事务所|銀行|银行|大學|大学|醫院|医院)$/.test(s)) return true;
  return /^[A-ZÀ-Þ][A-Za-zÀ-ɏ'’.-]*(?:[ ]+(?:(?:de|da|di|van|von|der|la|le|&)[ ]+)*[A-ZÀ-Þ][A-Za-zÀ-ɏ'’.-]*)*$/.test(s) && s.length <= 60;
}

function read(instruction: string, opts: FindOptions): CoeditCommand | LabelCommand | null {
  let s = instruction.trim().replace(/[。．.!！]+$/, "");
  // One wish at a time: "…, and also …" needs a model.
  if (!s || s.length > 200 || /\n/.test(s)) return null;
  for (let was = ""; was !== s; ) {
    was = s;
    s = s.replace(POLITE, "");
  }
  for (const re of PATTERNS) {
    const m = re.exec(s);
    if (!m) continue;
    const quoted = new RegExp(`^${Q}.*${Q}$`).test(m[1]!.trim());
    const [what, to] = [strip(m[1]!), strip(m[2]!)];
    if (!what || !to || what === to) return null;
    if (DATES.test(what)) {
      const d = readDate(to, opts);
      return d ? { find: { kind: "date" }, replace: d } : null;
    }
    if (AMOUNTS.test(what)) {
      const n = readAmount(to);
      return n === null ? null : { find: { kind: "amount" }, replace: String(n) };
    }
    const [fromDate, toDate] = [readDate(what, opts), readDate(to, opts)];
    if (fromDate) return toDate ? { find: { kind: "date", value: fromDate }, replace: toDate } : null;
    const [fromAmount, toAmount] = [readAmount(what), readAmount(to)];
    if (fromAmount !== null) return toAmount === null ? null : { find: { kind: "amount", value: fromAmount }, replace: String(toAmount) };
    // Not a date or a number, but it shall become one: the value behind this label.
    if (!quoted && (toDate || toAmount !== null)) return { label: what.replace(/(?:的)?(?:日期|金額|金额)$/, (x) => (what.length - x.length >= 2 && /^的/.test(x) ? "" : x)), kind: toDate ? "date" : "amount", replace: toDate ?? String(toAmount) };
    // "change the tone to formal", "make it shorter": nothing to look for in the text.
    if (/^(?:it|this|that|text|tone|style|language|everything|文字|語氣|语气|內容|内容|格式|風格|风格|語言|语言|標題|标题)$/i.test(what)) return null;
    const name = NAMES.exec(what);
    if (name && !quoted && what.length > name[0].length) return { find: { kind: "name", value: what.slice(name[0].length).trim() }, replace: to };
    return { find: looksLikeName(what) ? { kind: "name", value: what } : { kind: "text", value: what }, replace: to };
  }
  return null;
}

/** 「把王小明都改成王大明」 → what to find and what to write; null when it takes a model to understand. */
export function parseCoeditCommand(instruction: string, opts: FindOptions = {}): CoeditCommand | null {
  const c = read(instruction, opts);
  return c && "find" in c ? c : null;
}

const NOTES: Record<ReasonLang, { none(x: string): string; nothingAfter(x: string): string; several(n: number): string; left(n: number, x: string): string; date: string; amount: string }> = {
  en: {
    none: (x) => `“${x}” is not in this document.`,
    nothingAfter: (x) => `Found “${x}”, but no value next to it.`,
    several: (n) => `${n} different values were changed. Have a look at each of them.`,
    left: (n, x) => `“${x}” also appears in ${n} other ${n === 1 ? "place" : "places"} that ${n === 1 ? "was" : "were"} not changed.`,
    date: "a date", amount: "an amount",
  },
  "zh-Hant": {
    none: (x) => `文件裡沒有「${x}」。`,
    nothingAfter: (x) => `找到「${x}」，但旁邊沒有可以改的內容。`,
    several: (n) => `改了 ${n} 個不同的值，請逐一看過。`,
    left: (n, x) => `另外 ${n} 處也寫著「${x}」，沒有更改。`,
    date: "日期", amount: "金額",
  },
  "zh-Hans": {
    none: (x) => `文档里没有“${x}”。`,
    nothingAfter: (x) => `找到“${x}”，但旁边没有可以改的内容。`,
    several: (n) => `改了 ${n} 个不同的值，请逐一看过。`,
    left: (n, x) => `另外 ${n} 处也写着“${x}”，没有更改。`,
    date: "日期", amount: "金额",
  },
};

export interface CoeditOptions extends FindOptions {
  locale?: Locale;
  region?: RegionCode;
}

/** Dates and amounts that belong to a label: on its line after it, else the next line or cell. */
function behindLabel(pages: string | readonly TextPage[], c: LabelCommand, opts: CoeditOptions): { values: FoundText[]; labelled: boolean; all: FoundText[] } {
  const doc = toDoc(pages);
  const all = findAll(pages, { kind: c.kind }, opts);
  // A plain number counts too when it stands right behind the label: 租金 12000 元.
  const spots: { page: number; from: number; to: number }[] = [];
  const key = scriptKey(c.label).toLowerCase();
  for (const { page, text } of doc.pages) {
    const hay = scriptKey(text).toLowerCase();
    if (hay.length !== text.length) continue;
    let i = -1;
    while ((i = hay.indexOf(key, i + 1)) >= 0) {
      const from = i + key.length;
      if (!isHan(key.charCodeAt(0)) && (/[a-z]/.test(hay[i - 1] ?? "") || /[a-z]/.test(hay[from] ?? ""))) continue;
      const stop = text.slice(from).search(/[。；;]|\n[^\n]*\n/);
      spots.push({ page, from, to: Math.min(from + 60, stop < 0 ? text.length : from + stop) });
    }
  }
  const values: FoundText[] = [];
  for (const s of spots) {
    const text = doc.pages.find((p) => p.page === s.page)!.text;
    const line = lineEnd(text, s.from);
    const inside = all.filter((f) => f.page === s.page && f.start >= s.from && f.start <= s.to);
    let hit = inside.find((f) => f.start <= line) ?? inside[0];
    if (!hit && c.kind === "amount") {
      each(/\d[\d,]*(?:\.\d{1,2})?/g, text.slice(s.from, Math.min(s.to, line)), (m) => {
        const [n] = findAll(m[0], { kind: "amount", value: readAmount(m[0]) ?? undefined });
        // The first number that is no percentage and no date.
        if (!hit && n && !/^\s*[%年月日/.-]/.test(text.slice(s.from + m.index + m[0].length))) hit = { ...doc.span(s.page, s.from + m.index, s.from + m.index + m[0].length), kind: "amount", value: String(readAmount(m[0])), format: "digits" };
      });
    }
    if (hit && !values.some((v) => v.page === hit!.page && v.start === hit!.start)) values.push(hit);
  }
  return { values, labelled: spots.length > 0, all };
}

/**
 * Does a simple instruction by rules: exact places, each in its own notation. Null when the
 * instruction needs a model. `edits` is empty, with a note, when there is nothing to change.
 */
export function coeditByRules(pages: string | readonly TextPage[], instruction: string, opts: CoeditOptions = {}): CoeditResult | null {
  const c = read(instruction, opts);
  if (!c) return null;
  const lang = opts.locale ? reasonLang(opts.locale) : scriptCounts(instruction).han > 0 ? "zh-Hant" : "en";
  const n = NOTES[lang];
  if ("find" in c) {
    const found = findAll(pages, c.find, opts);
    if (!found.length) {
      const what = c.find.kind === "date" ? (c.find.value ?? n.date) : c.find.kind === "amount" ? (c.find.value === undefined ? n.amount : String(c.find.value)) : c.find.value;
      return { edits: [], note: n.none(what) };
    }
    const edits = planReplace(found, c.replace, pages);
    const values = new Set(found.map((f) => f.value));
    const open = c.find.kind === "date" || c.find.kind === "amount" ? c.find.value === undefined : false;
    return { edits, ...(open && values.size > 1 ? { note: n.several(values.size) } : {}) };
  }
  const { values, labelled, all } = behindLabel(pages, c, opts);
  // The document does not use this word: a model may know which one is meant.
  if (!labelled) return null;
  if (!values.length) return { edits: [], note: n.nothingAfter(c.label) };
  // The same amount in words right behind the digits belongs to it: NT$12,000（壹萬貳仟元整）.
  const chosen = [...values];
  for (const v of values) {
    for (const f of all) {
      if (f.page === v.page && f.value === v.value && f.start >= v.end && f.start - v.end <= 12 && !chosen.includes(f)) chosen.push(f);
      if (f.page === v.page && f.value === v.value && f.end <= v.start && v.start - f.end <= 12 && !chosen.includes(f)) chosen.push(f);
    }
  }
  const edits: TextEdit[] = planReplace(chosen.sort((a, b) => a.page - b.page || a.start - b.start), c.replace, pages);
  const olds = new Set(values.map((v) => v.value));
  const left = all.filter((f) => olds.has(f.value) && !chosen.some((x) => x.page === f.page && x.start === f.start));
  const note = olds.size > 1 ? n.several(olds.size) : left.length ? n.left(left.length, left[0]!.text) : undefined;
  return { edits, ...(note ? { note } : {}) };
}
