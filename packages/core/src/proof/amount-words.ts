/**
 * Amounts in words: 大寫金額 (新臺幣壹萬貳仟元整, 人民币壹万贰仟元整, 金壱万弐千円也, 금 일만이천원정) and
 * the words on English cheques ("Twelve thousand and 00/100 dollars").
 */
import type { Locale } from "@freedomscan/schema";
import { isTraditionalOnly } from "../util/hanfold.ts";
import { each } from "./pages.ts";

export interface AmountWords {
  value: number;
  /** ISO 4217, when the words say it. */
  currency?: string;
  /** Offsets of the words, with currency and 整. */
  start: number;
  end: number;
  text: string;
  /** "capital": 壹貳參; "small": 一二三; "en": English words. */
  style: "capital" | "small" | "en";
}

const DIGITS: Record<string, number> = {};
for (const [chars, v] of [["零〇○Ｏ", 0], ["壹壱一弌일", 1], ["貳贰弐二兩两이", 2], ["參叁叄参三삼", 3], ["肆四사", 4], ["伍五오", 5], ["陸陆六육륙", 6], ["柒七칠", 7], ["捌八팔", 8], ["玖九구", 9]] as const) for (const c of chars) DIGITS[c] = v;
const TENS: Record<string, number> = { 拾: 10, 十: 10, 佰: 100, 百: 100, 仟: 1000, 千: 1000, 阡: 1000, 陌: 100, 십: 10, 백: 100, 천: 1000 };
const GROUPS: Record<string, number> = { 萬: 1e4, 万: 1e4, 億: 1e8, 亿: 1e8, 兆: 1e12, 만: 1e4, 억: 1e8, 조: 1e12 };
const NUMERAL = "零〇○壹壱一貳贰弐二兩两參叁叄参三肆四伍五陸陆六柒七捌八玖九拾十佰百仟千阡陌萬万億亿兆일이삼사오육륙칠팔구십백천만억조";
const CAPITAL = /[壹壱貳贰弐參叁叄肆伍陸陆柒捌玖拾佰仟阡]/;
const CURRENCIES: [RegExp, string][] = [
  [/新[臺台][幣币]|[臺台][幣币]|NT\$|NTD|TWD/, "TWD"],
  [/人民[幣币]|RMB|CNY/, "CNY"],
  [/港[幣币]|港元|HK\$|HKD/, "HKD"],
  [/美[金元]|US\$|USD/, "USD"],
  [/日[幣币圓圆元]|JPY|[円]/, "JPY"],
  [/[歐欧][元]|EUR/, "EUR"],
  [/원|KRW|[韓韩][元幣币]/, "KRW"],
];
const PREFIX = "新[臺台][幣币]|人民[幣币]|港[幣币]|美金|日[幣币]|[歐欧]元|[臺台][幣币]|NT\\$|NTD|TWD|RMB|CNY|HK\\$|HKD|US\\$|USD|金|금";

/** 壹萬貳仟參佰 → 12300; null when it is no number. Blanks and spaces between the characters are allowed. */
export function parseHanNumber(s: string): number | null {
  let total = 0;
  let group = 0;
  let digit: number | null = null;
  let any = false;
  for (const c of s) {
    if (/[\s　]/.test(c)) continue;
    if (c in DIGITS) {
      // 二〇二六 is a row of digits, not a number with units.
      if (digit !== null && digit !== 0) return null;
      digit = DIGITS[c]!;
      any = true;
    } else if (c in TENS) {
      group += (digit ?? (group === 0 || c === "拾" || c === "十" || c === "십" ? 1 : 1)) * TENS[c]!;
      digit = null;
      any = true;
    } else if (c in GROUPS) {
      const g = group + (digit ?? 0);
      const unit = GROUPS[c]!;
      // 一億二千萬: what is before 億 stays; 萬億 multiplies.
      if (unit > 1e4 && total > 0 && g === 0) total *= unit;
      else total += (g === 0 && total === 0 ? (digit === 0 ? 0 : 1) : g) * unit;
      group = 0;
      digit = null;
      any = true;
    } else return null;
  }
  return any ? total + group + (digit ?? 0) : null;
}

const HAN_AMOUNT = new RegExp(
  `(?:(${PREFIX})\\s*[：:]?\\s*)?([${NUMERAL}](?:[ \\t　]*[${NUMERAL}])*)[ \\t　]*(?:([元圓圆円塊块]|원)[ \\t　]*(?:([${NUMERAL}])[ \\t　]*角)?[ \\t　]*(?:[零〇]?[ \\t　]*([${NUMERAL}])[ \\t　]*分)?)?[ \\t　]*(整|正|也|정)?`,
  "g",
);

const EN: Record<string, number> = {
  zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15,
  sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20, thirty: 30, forty: 40, fourty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90,
};
const EN_SCALE: Record<string, number> = { thousand: 1e3, million: 1e6, billion: 1e9 };
const EN_WORD = `(?:${[...Object.keys(EN), ...Object.keys(EN_SCALE), "hundred"].join("|")})`;
const EN_AMOUNT = new RegExp(
  `(?:\\b(US|NT|HK|Canadian|Australian|Singapore)\\s+(?:dollars\\s+)?)?\\b(${EN_WORD}(?:(?:[\\s,-]+(?:and\\s+)?)${EN_WORD})*)\\b(?:\\s*(dollars?|euros?|pounds?(?:\\s+sterling)?|yen|yuan|pesos?|reais|francs?))?(?:[\\s,]*(?:and|&|\\+)?[\\s,]*(?:(\\d{1,2}|no|xx)\\s*/\\s*100|(${EN_WORD}(?:[\\s-]+${EN_WORD})?)\\s+cents?))?(?:\\s*(dollars?|euros?|pounds?))?(?:\\s+only)?`,
  "gi",
);
const EN_CURRENCY: Record<string, string> = { euro: "EUR", pound: "GBP", yen: "JPY", yuan: "CNY", peso: "MXN", reai: "BRL", franc: "CHF" };
const EN_DOLLARS: Record<string, string> = { us: "USD", nt: "TWD", hk: "HKD", canadian: "CAD", australian: "AUD", singapore: "SGD" };

function parseEnglish(words: string): number | null {
  let total = 0;
  let group = 0;
  for (const w of words.toLowerCase().split(/[\s,-]+/)) {
    if (!w || w === "and") continue;
    if (w in EN) group += EN[w]!;
    else if (w === "hundred") group = (group || 1) * 100;
    else if (w in EN_SCALE) {
      total += (group || 1) * EN_SCALE[w]!;
      group = 0;
    } else return null;
  }
  return total + group;
}

/** Every amount written in words. Plain small numbers ("三天", "two pages") are not amounts. */
export function findAmountWords(text: string): AmountWords[] {
  const out: AmountWords[] = [];
  each(HAN_AMOUNT, text, (m) => {
    const [raw, prefix, num, unit, jiao, fen, end] = m;
    const chars = num!.replace(/[\s　]/g, "");
    const capital = CAPITAL.test(chars);
    // 三元, 第一, 二十: only with something that says it is money.
    const marked = !!(prefix && prefix !== "金" && prefix !== "금") || !!end;
    if (!capital && !(unit && (marked || /[十百千萬万億亿십백천만억]/.test(chars)))) return;
    if (capital && !unit && !end && !marked) return;
    // 人民币伍角整 is half a yuan; the pattern below reads it.
    if (!unit && /^[ \t　]*角/.test(text.slice(m.index + raw.length))) return;
    if (/^(?:金|금)$/.test(prefix ?? "") && !unit) return;
    // "佰 拾 萬 仟 元整": a form with nothing filled in; 1.2萬元: digits before it. 拾元 and 十萬元 do start with a unit.
    if ((!/[壹壱一貳贰弐二兩两參叁叄参三肆四伍五陸陆六柒七捌八玖九零〇일이삼사오육륙칠팔구]/.test(chars) && !/^[拾十십][萬万億亿만억]?$/.test(chars)) || /[\d.,]\s?$/.test(text.slice(Math.max(0, m.index - 2), m.index))) return;
    const whole = parseHanNumber(chars);
    if (whole === null) return;
    const value = Math.round((whole + (jiao ? (DIGITS[jiao] ?? 0) / 10 : 0) + (fen ? (DIGITS[fen] ?? 0) / 100 : 0)) * 100) / 100;
    const currency = CURRENCIES.find(([re]) => re.test(prefix ?? "") || (unit !== undefined && (unit === "円" || unit === "원") && re.test(unit)))?.[1];
    const text0 = raw.replace(/[\s　]+$/, "");
    out.push({ value, ...(currency ? { currency } : {}), start: m.index, end: m.index + text0.length, text: text0, style: capital ? "capital" : "small" });
  });
  // Less than one: 伍角整, 人民币叁角贰分
  each(new RegExp(`(${PREFIX})?[ \\t]*([${NUMERAL}])[ \\t]*角[ \\t]*(?:([${NUMERAL}])[ \\t]*分)?[ \\t]*(整|正)?`, "g"), text, (m) => {
    if (out.some((o) => m.index < o.end && o.start < m.index + m[0].length) || !(CAPITAL.test(m[2]!) || m[1])) return;
    const value = ((DIGITS[m[2]!] ?? 0) * 10 + (m[3] ? (DIGITS[m[3]] ?? 0) : 0)) / 100;
    const currency = CURRENCIES.find(([re]) => re.test(m[1] ?? ""))?.[1];
    const text0 = m[0].trimEnd();
    if (value > 0) out.push({ value, ...(currency ? { currency } : {}), start: m.index, end: m.index + text0.length, text: text0, style: CAPITAL.test(m[2]!) ? "capital" : "small" });
  });
  each(EN_AMOUNT, text, (m) => {
    const [raw, dollars, words, unit, hundredths, cents, unit2] = m;
    const whole = parseEnglish(words!);
    if (whole === null) return;
    const count = words!.trim().split(/[\s,-]+/).length;
    const money = unit ?? unit2;
    if (!money && hundredths === undefined && !cents && !dollars) return;
    if (count < 2 && hundredths === undefined && !money) return;
    const part = hundredths !== undefined ? (/^\d/.test(hundredths) ? Number(hundredths) / 100 : 0) : cents ? (parseEnglish(cents) ?? 0) / 100 : 0;
    const name = money?.toLowerCase().replace(/\s.*$/, "").replace(/s$/, "");
    const currency = name && EN_CURRENCY[name] ? EN_CURRENCY[name] : dollars ? EN_DOLLARS[dollars.toLowerCase()] : undefined;
    const text0 = raw.replace(/[\s,]+$/, "");
    const lead = text0.length - text0.trimStart().length;
    out.push({ value: Math.round((whole + part) * 100) / 100, ...(currency ? { currency } : {}), start: m.index + lead, end: m.index + text0.length, text: text0.trimStart(), style: "en" });
  });
  return out.sort((a, b) => a.start - b.start);
}

/** The first amount in words in `text`: "新臺幣壹萬貳仟元整" → 12000 TWD. */
export function parseAmountWords(text: string): AmountWords | null {
  return findAmountWords(text)[0] ?? null;
}

const CAP = { trad: { d: "零壹貳參肆伍陸柒捌玖", u: ["", "拾", "佰", "仟"], g: ["", "萬", "億", "兆"], yuan: "元" }, simp: { d: "零壹贰叁肆伍陆柒捌玖", u: ["", "拾", "佰", "仟"], g: ["", "万", "亿", "兆"], yuan: "元" } };

function hanWords(int: number, k: (typeof CAP)["trad"]): string {
  if (int === 0) return k.d[0]!;
  const groups: number[] = [];
  for (let n = int; n > 0; n = Math.floor(n / 1e4)) groups.push(n % 1e4);
  let out = "";
  let gap = false;
  for (let g = groups.length - 1; g >= 0; g--) {
    const v = groups[g]!;
    if (v === 0) {
      gap = out !== "";
      continue;
    }
    if (out && (gap || v < 1000)) out += k.d[0]!;
    gap = false;
    let zero = false;
    let part = "";
    for (let i = 3; i >= 0; i--) {
      const d = Math.floor(v / 10 ** i) % 10;
      if (d === 0) {
        if (part) zero = true;
        continue;
      }
      if (zero) part += k.d[0]!;
      zero = false;
      part += k.d[d]! + k.u[i]!;
    }
    out += part + k.g[g]!;
  }
  return out;
}

const ONES = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen"];
const TENS_EN = ["", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];
function englishWords(n: number): string {
  if (n < 20) return ONES[n]!;
  if (n < 100) return TENS_EN[Math.floor(n / 10)]! + (n % 10 ? `-${ONES[n % 10]}` : "");
  if (n < 1000) return `${ONES[Math.floor(n / 100)]} hundred${n % 100 ? ` ${englishWords(n % 100)}` : ""}`;
  for (const [size, name] of [[1e9, "billion"], [1e6, "million"], [1e3, "thousand"]] as const) {
    if (n >= size) return `${englishWords(Math.floor(n / size))} ${name}${n % size ? ` ${englishWords(n % size)}` : ""}`;
  }
  return String(n);
}

const CURRENCY_NAME: Record<string, [trad: string, simp: string, en: string]> = {
  TWD: ["新臺幣", "新台币", "New Taiwan dollars"], CNY: ["人民幣", "人民币", "yuan"], HKD: ["港幣", "港币", "Hong Kong dollars"], USD: ["美金", "美元", "dollars"],
  JPY: ["日幣", "日元", "yen"], EUR: ["歐元", "欧元", "euros"], GBP: ["英鎊", "英镑", "pounds"], KRW: ["韓元", "韩元", "won"],
};

export interface AmountWordsOptions {
  locale?: Locale;
  /** Say the currency: 新臺幣壹萬元整, "Ten thousand and 00/100 dollars". */
  currency?: string;
}

/** 12000 → 壹萬貳仟元整 / 壹万贰仟元整 / "Twelve thousand and 00/100". Up to 999 trillion, two decimals. */
export function amountToWords(value: number, opts: AmountWordsOptions = {}): string {
  if (!Number.isFinite(value) || value < 0 || value >= 1e15) throw new RangeError(`amount out of range: ${value}`);
  const cents = Math.round((value - Math.floor(value)) * 100);
  const int = Math.floor(value) + (cents === 100 ? 1 : 0);
  const rest = cents === 100 ? 0 : cents;
  const locale = opts.locale ?? "en";
  if (locale === "zh-Hant" || locale === "zh-Hans" || locale === "ja") {
    const k = locale === "zh-Hans" ? CAP.simp : CAP.trad;
    const name = opts.currency ? (CURRENCY_NAME[opts.currency]?.[locale === "zh-Hans" ? 1 : 0] ?? opts.currency) : "";
    let out = `${name}${int === 0 && rest > 0 ? "" : hanWords(int, k) + k.yuan}`;
    if (rest === 0) return `${out}整`;
    const jiao = Math.floor(rest / 10);
    const fen = rest % 10;
    if (jiao) out += `${k.d[jiao]}角`;
    else if (int > 0) out += k.d[0]!;
    if (fen) out += `${k.d[fen]}分`;
    // 角 may be followed by 整, 分 may not.
    return fen ? out : `${out}整`;
  }
  const words = `${englishWords(int)} and ${String(rest).padStart(2, "0")}/100`;
  const name = opts.currency ? ` ${CURRENCY_NAME[opts.currency]?.[2] ?? opts.currency}` : "";
  return words[0]!.toUpperCase() + words.slice(1) + name;
}

/** The same amount written like `like`: script, 圓 or 元, 整 or 正, currency name, small or capital numerals. */
export function amountWordsLike(value: number, like: AmountWords): string {
  if (like.style === "en") {
    const t = like.text;
    let out = amountToWords(value, { locale: "en" });
    const cents = Math.round((value - Math.floor(value)) * 100);
    if (!/\/\s*100/.test(t)) out = out.replace(/ and \d\d\/100$/, cents ? ` and ${englishWords(cents)} cents` : "");
    const unit = /\b(?:(?:US|NT|HK)\s+)?(?:dollars?|euros?|pounds?(?:\s+sterling)?|yen|yuan|pesos?|reais|francs?)\b/i.exec(t)?.[0];
    if (unit) {
      const at = / and (?:\d\d\/100|[a-z-]+ cents)$/.exec(out);
      const after = /\/\s*100\s*(?:dollars|euros|pounds)/i.test(t);
      out = at && !after ? `${out.slice(0, at.index)} ${unit}${at[0]}` : `${out} ${unit}`;
    }
    if (/\bonly$/i.test(t)) out += " only";
    if (t === t.toUpperCase()) return out.toUpperCase();
    return /^[a-z]/.test(t) ? out[0]!.toLowerCase() + out.slice(1) : out;
  }
  const simplified = /[万亿贰叁陆币圆]/.test(like.text) && !/[壱弐]/.test(like.text) && ![...like.text].some((c) => c !== "整" && isTraditionalOnly(c.codePointAt(0)!));
  let out = amountToWords(value, { locale: simplified ? "zh-Hans" : "zh-Hant" });
  const prefix = new RegExp(`^(?:${PREFIX})\\s*[：:]?\\s*`).exec(like.text)?.[0] ?? "";
  if (like.style === "small") {
    out = out.replace(/[零壹貳贰參叁肆伍陸陆柒捌玖拾佰仟]/g, (c) => "〇一二二三三四五六六七八九十百千"["零壹貳贰參叁肆伍陸陆柒捌玖拾佰仟".indexOf(c)]!).replace(/〇/g, "零").replace(/^一十/, "十");
  }
  const unit = /[圓圆円塊块]/.exec(like.text)?.[0];
  if (unit) out = out.replace("元", unit);
  else if (!/元/.test(like.text)) out = out.replace("元", "");
  const tail = /[整正也]$/.exec(like.text)?.[0];
  out = out.replace(/整$/, tail ?? "");
  if (/壱|弐/.test(like.text)) out = out.replace(/壹/g, "壱").replace(/貳/g, "弐").replace(/參/g, "参").replace(/萬/g, "万").replace(/仟/g, "千").replace(/佰/g, "百");
  return prefix + out;
}
