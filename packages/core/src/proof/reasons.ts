/** Why something was marked, in the language of the app. Short, calm, and never sure of more than was checked. */
import type { Locale } from "@freedomscan/schema";
import type { IdKind } from "./ids.ts";

export type ReasonLang = "en" | "zh-Hant" | "zh-Hans";
export const reasonLang = (l: Locale | undefined): ReasonLang => (l === "zh-Hant" || l === "zh-Hans" ? l : "en");

/** What a date is, by its label. */
export type DateRole = "birth" | "issue" | "expiry" | "bill" | "due";
const ROLE: Record<ReasonLang, Record<DateRole, string>> = {
  en: { birth: "date of birth", issue: "date of issue", expiry: "expiry date", bill: "invoice date", due: "due date" },
  "zh-Hant": { birth: "出生日期", issue: "核發日期", expiry: "到期日", bill: "帳單日期", due: "繳費期限" },
  "zh-Hans": { birth: "出生日期", issue: "签发日期", expiry: "到期日", bill: "账单日期", due: "缴费期限" },
};

export interface Reasons {
  wordsVsDigits(words: string, digits: string): string;
  total(parts: string, sum: string, total: string): string;
  row(q: string, p: string, right: string, given: string): string;
  noSuchDay(date: string): string;
  weekday(date: string, right: string): string;
  endBeforeStart(start: string, end: string): string;
  duration(start: string, end: string, real: string): string;
  order(first: DateRole, a: string, second: DateRole, b: string): string;
  id(kind: IdKind): string;
  mrz: string;
  unclosed(c: string): string;
  unopened(c: string): string;
  mixedPair(a: string, b: string): string;
  oddQuotes: string;
  doubled(w: string): string;
  doubledMark(c: string): string;
  spaceBefore(c: string): string;
  halfWidth(c: string): string;
  fullWidth: string;
  simplified(c: string, t: string): string;
  traditional(c: string, s: string): string;
  letterInNumber(c: string): string;
  wrongWord(wrong: string, right: string): string;
  misspelt(right: string): string;
  article(a: string): string;
  otherSpelling(more: string, n: number): string;
  otherValue(label: string, other: string): string;
  variant(more: string, n: number): string;
  /** 訂金 and 定金 are not the same thing in law. */
  deposits: string;
}

const en: Reasons = {
  wordsVsDigits: (w, d) => `The amount in words is ${w}, but in digits it is ${d}.`,
  total: (p, s, t) => `${p} = ${s}, but the total says ${t}.`,
  row: (q, p, r, g) => `${q} × ${p} = ${r}, not ${g}.`,
  noSuchDay: (d) => `${d} does not exist in the calendar.`,
  weekday: (d, r) => `${d} is a ${r}. Either the date or the weekday is wrong.`,
  endBeforeStart: (a, b) => `The end (${b}) is before the start (${a}).`,
  duration: (a, b, r) => `From ${a} to ${b} is ${r}.`,
  order: (x, a, y, b) => `The ${ROLE.en[y]} (${b}) is before the ${ROLE.en[x]} (${a}).`,
  id: (k) => `The check digit does not match, so this ${{ tw_id: "ID number", cn_id: "ID number", tw_business: "business number", cn_credit: "credit code", iban: "IBAN", card: "card number", isbn: "ISBN" }[k]} contains a mistake.`,
  mrz: "The check digits of the machine-readable lines do not match. A character was probably misread.",
  unclosed: (c) => `“${c}” is opened but never closed.`,
  unopened: (c) => `“${c}” is closed but was never opened.`,
  mixedPair: (a, b) => `“${a}” and “${b}” do not belong together.`,
  oddQuotes: "One quotation mark is missing in this paragraph.",
  doubled: (w) => `“${w}” is written twice.`,
  doubledMark: (c) => `“${c}” is written twice.`,
  spaceBefore: (c) => `No space before “${c}”.`,
  halfWidth: (c) => `Elsewhere this text uses the full-width “${c}”.`,
  fullWidth: "Elsewhere this text uses half-width letters and digits.",
  simplified: (c, t) => `“${c}” is Simplified; the rest of the text is Traditional${t ? ` (${t})` : ""}.`,
  traditional: (c, s) => `“${c}” is Traditional; the rest of the text is Simplified (${s}).`,
  letterInNumber: (c) => `There is a letter “${c}” inside a number.`,
  wrongWord: (w, r) => `“${w}” should be “${r}”.`,
  misspelt: (r) => `Usually spelt “${r}”.`,
  article: (a) => `Use “${a}” here.`,
  otherSpelling: (m, n) => `Written “${m}” ${n === 1 ? "elsewhere" : `in ${n} other places`}.`,
  otherValue: (l, o) => `Another place gives “${o}” for ${l}.`,
  variant: (m, n) => `This text mostly writes “${m}” (${n}×).`,
  deposits: "定金 (binding deposit) and 訂金 (advance payment) have different legal effects; this text uses both.",
};

const hant: Reasons = {
  wordsVsDigits: (w, d) => `大寫金額是 ${w}，數字卻是 ${d}，兩邊不一致。`,
  total: (p, s, t) => `${p} = ${s}，但合計寫的是 ${t}。`,
  row: (q, p, r, g) => `${q} × ${p} = ${r}，不是 ${g}。`,
  noSuchDay: (d) => `日曆上沒有 ${d} 這一天。`,
  weekday: (d, r) => `${d} 是${r}，日期和星期有一個寫錯了。`,
  endBeforeStart: (a, b) => `結束日（${b}）比開始日（${a}）還早。`,
  duration: (a, b, r) => `從 ${a} 到 ${b} 是 ${r}。`,
  order: (x, a, y, b) => `${ROLE["zh-Hant"][y]}（${b}）比${ROLE["zh-Hant"][x]}（${a}）還早。`,
  id: (k) => `檢查碼不符，這個${{ tw_id: "身分證字號", cn_id: "身分證號碼", tw_business: "統一編號", cn_credit: "統一社會信用代碼", iban: "IBAN", card: "卡號", isbn: "ISBN" }[k]}有字寫錯了。`,
  mrz: "機讀區的檢查碼不符，可能有字認錯了。",
  unclosed: (c) => `「${c}」有開頭，沒有結尾。`,
  unopened: (c) => `「${c}」有結尾，沒有開頭。`,
  mixedPair: (a, b) => `「${a}」和「${b}」不是一對。`,
  oddQuotes: "這一段少了一個引號。",
  doubled: (w) => `「${w}」重複了。`,
  doubledMark: (c) => `「${c}」重複了。`,
  spaceBefore: (c) => `「${c}」前面不用空格。`,
  halfWidth: (c) => `其他地方用的是全形「${c}」。`,
  fullWidth: "其他地方的英文和數字用的是半形。",
  simplified: (c, t) => `「${c}」是簡體字，其他地方是繁體${t ? `（${t}）` : ""}。`,
  traditional: (c, s) => `「${c}」是繁體字，其他地方是簡體（${s}）。`,
  letterInNumber: (c) => `數字裡夾了字母「${c}」。`,
  wrongWord: (w, r) => `「${w}」應該是「${r}」。`,
  misspelt: (r) => `一般拼作 ${r}。`,
  article: (a) => `這裡要用 ${a}。`,
  otherSpelling: (m, n) => `其他${n === 1 ? "地方" : ` ${n} 個地方`}寫的是「${m}」。`,
  otherValue: (l, o) => `${l}在另一處寫的是「${o}」。`,
  variant: (m, n) => `這份文件大多寫「${m}」（${n} 次）。`,
  deposits: "「定金」和「訂金」的法律效力不同，這份文件兩種都有。",
};

const hans: Reasons = {
  wordsVsDigits: (w, d) => `大写金额是 ${w}，数字却是 ${d}，两边不一致。`,
  total: (p, s, t) => `${p} = ${s}，但合计写的是 ${t}。`,
  row: (q, p, r, g) => `${q} × ${p} = ${r}，不是 ${g}。`,
  noSuchDay: (d) => `日历上没有 ${d} 这一天。`,
  weekday: (d, r) => `${d} 是${r}，日期和星期有一个写错了。`,
  endBeforeStart: (a, b) => `结束日（${b}）比开始日（${a}）还早。`,
  duration: (a, b, r) => `从 ${a} 到 ${b} 是 ${r}。`,
  order: (x, a, y, b) => `${ROLE["zh-Hans"][y]}（${b}）比${ROLE["zh-Hans"][x]}（${a}）还早。`,
  id: (k) => `校验码不符，这个${{ tw_id: "身份证号", cn_id: "身份证号码", tw_business: "统一编号", cn_credit: "统一社会信用代码", iban: "IBAN", card: "卡号", isbn: "ISBN" }[k]}有字写错了。`,
  mrz: "机读区的校验码不符，可能有字认错了。",
  unclosed: (c) => `“${c}”有开头，没有结尾。`,
  unopened: (c) => `“${c}”有结尾，没有开头。`,
  mixedPair: (a, b) => `“${a}”和“${b}”不是一对。`,
  oddQuotes: "这一段少了一个引号。",
  doubled: (w) => `“${w}”重复了。`,
  doubledMark: (c) => `“${c}”重复了。`,
  spaceBefore: (c) => `“${c}”前面不用空格。`,
  halfWidth: (c) => `其他地方用的是全角“${c}”。`,
  fullWidth: "其他地方的英文和数字用的是半角。",
  simplified: (c, t) => `“${c}”是简体字，其他地方是繁体${t ? `（${t}）` : ""}。`,
  traditional: (c, s) => `“${c}”是繁体字，其他地方是简体（${s}）。`,
  letterInNumber: (c) => `数字里夹了字母“${c}”。`,
  wrongWord: (w, r) => `“${w}”应该是“${r}”。`,
  misspelt: (r) => `一般拼作 ${r}。`,
  article: (a) => `这里要用 ${a}。`,
  otherSpelling: (m, n) => `其他${n === 1 ? "地方" : ` ${n} 个地方`}写的是“${m}”。`,
  otherValue: (l, o) => `${l}在另一处写的是“${o}”。`,
  variant: (m, n) => `这份文档大多写“${m}”（${n} 次）。`,
  deposits: "“定金”和“订金”的法律效力不同，这份文档两种都有。",
};

export const REASONS: Record<ReasonLang, Reasons> = { en, "zh-Hant": hant, "zh-Hans": hans };

const WEEKDAY: Record<ReasonLang, string[]> = {
  en: ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"],
  "zh-Hant": ["星期日", "星期一", "星期二", "星期三", "星期四", "星期五", "星期六"],
  "zh-Hans": ["星期日", "星期一", "星期二", "星期三", "星期四", "星期五", "星期六"],
};
export const weekdayName = (lang: ReasonLang, d: number): string => WEEKDAY[lang][d]!;

/** "6 months", "6 個月", "6 个月" */
export function span(lang: ReasonLang, n: number, unit: "day" | "night" | "month" | "year"): string {
  if (lang === "en") return `${n} ${unit}${n === 1 ? "" : "s"}`;
  return `${n} ${{ day: "天", night: "晚", month: lang === "zh-Hant" ? "個月" : "个月", year: "年" }[unit]}`;
}
