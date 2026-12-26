/**
 * Amounts in words (大寫金額): writing them, reading them back, and deciding whether words read by
 * OCR mean a given amount although a character or two was misread.
 */

const DIGITS = { "zh-Hans": "零壹贰叁肆伍陆柒捌玖", "zh-Hant": "零壹貳參肆伍陸柒捌玖", ja: "零壱弐参四五六七八九" } as const;
const PLACES = { "zh-Hans": ["", "拾", "佰", "仟"], "zh-Hant": ["", "拾", "佰", "仟"], ja: ["", "拾", "百", "千"] } as const;
const GROUPS = { "zh-Hans": ["", "万", "亿", "万亿"], "zh-Hant": ["", "萬", "億", "兆"], ja: ["", "萬", "億", "兆"] } as const;

export type WordsLanguage = keyof typeof DIGITS | "en";

/** Whole number in Chinese or Japanese financial numerals: 100500 → 壹拾万零伍佰. */
function integerInHan(n: number, lang: keyof typeof DIGITS): string {
  if (n === 0) return DIGITS[lang][0]!;
  const d = DIGITS[lang];
  let out = "";
  let zero = false; // a skipped position waits for the next digit
  const groups: number[] = [];
  for (let r = n; r > 0; r = Math.floor(r / 10000)) groups.push(r % 10000);
  for (let g = groups.length - 1; g >= 0; g--) {
    const v = groups[g]!;
    if (v === 0) {
      zero = out !== "";
      continue;
    }
    for (let p = 3; p >= 0; p--) {
      const digit = Math.floor(v / 10 ** p) % 10;
      if (digit === 0) {
        if (out) zero = true;
        continue;
      }
      if (zero && lang !== "ja") out += d[0]!;
      zero = false;
      out += d[digit]! + PLACES[lang][p]!;
    }
    out += GROUPS[lang][g] ?? "";
    zero = v % 10 === 0 && lang !== "ja" ? zero : false;
  }
  return out;
}

const ONES = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen"];
const TENS = ["", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];
const SCALES: [number, string][] = [[1e12, "trillion"], [1e9, "billion"], [1e6, "million"], [1e3, "thousand"]];

function integerInEnglish(n: number): string {
  if (n < 20) return ONES[n]!;
  if (n < 100) return TENS[Math.floor(n / 10)]! + (n % 10 ? `-${ONES[n % 10]}` : "");
  if (n < 1000) return `${ONES[Math.floor(n / 100)]} hundred${n % 100 ? ` ${integerInEnglish(n % 100)}` : ""}`;
  for (const [v, name] of SCALES) if (n >= v) return `${integerInEnglish(Math.floor(n / v))} ${name}${n % v ? ` ${integerInEnglish(n % v)}` : ""}`;
  return "";
}

/** 99940.8 → "玖万玖仟玖佰肆拾元捌角整" (zh-Hans), "ninety-nine thousand nine hundred forty and 80/100" (en). */
export function amountInWords(amount: number, language: WordsLanguage): string {
  const cents = Math.round(Math.abs(amount) * 100);
  const whole = Math.floor(cents / 100);
  const jiao = Math.floor(cents / 10) % 10;
  const fen = cents % 10;
  if (language === "en") {
    const s = `${integerInEnglish(whole)} and ${String(cents % 100).padStart(2, "0")}/100`;
    return (amount < 0 ? "minus " : "") + s;
  }
  if (language === "ja") return `${amount < 0 ? "マイナス" : ""}金${integerInHan(whole, "ja")}円也`;
  const d = DIGITS[language];
  const negative = amount < 0 ? (language === "zh-Hans" ? "负" : "負") : "";
  let out = whole || !cents ? `${integerInHan(whole, language)}元` : "";
  if (jiao) out += `${d[jiao]}角`;
  else if (fen && whole) out += d[0];
  if (fen) out += `${d[fen]}分`;
  else out += "整";
  return negative + out;
}

const NUMERAL: Record<string, number> = {};
for (const [chars, v] of [
  ["零〇○Ｏ", 0],
  ["壹壱弌一幺", 1],
  // 式 and 弍 are what OCR (and hurried clerks) make of 贰 / 貳 / 弐
  ["贰貳弐弍式二贝两兩", 2],
  ["叁叄參参弎三", 3],
  ["肆四", 4],
  ["伍五", 5],
  ["陆陸六", 6],
  ["柒漆七", 7],
  ["捌八扒", 8],
  ["玖九久", 9],
] as const) for (const c of chars) NUMERAL[c] = v;
const PLACE: Record<string, number> = { 拾: 10, 十: 10, 佰: 100, 百: 100, 仟: 1000, 千: 1000, 阡: 1000, 陌: 100 };
const GROUP: Record<string, number> = { 万: 1e4, 萬: 1e4, 亿: 1e8, 億: 1e8, 兆: 1e12 };
const YUAN = /[元圆圓円园員]/;

const ENGLISH = new Map<string, number>();
ONES.forEach((w, i) => ENGLISH.set(w, i));
TENS.forEach((w, i) => w && ENGLISH.set(w, i * 10));

/** Read an amount in words. Null when it cannot be read as a number. */
export function parseAmountInWords(text: string): number | null {
  const s = text.replace(/[\s,，、.。:：]/g, "");
  if (/[a-z]{3}/i.test(text)) return parseEnglish(text);
  const negative = /^[^零-龥]*(?:人民币|新[臺台]幣|人民幣)?[（(]?[负負]/.test(s);
  let total = 0; // closed groups (億, 萬)
  let section = 0; // inside the current group of four
  let digit: number | null = null;
  let seen = false;
  let yuan: number | null = null;
  let cents = 0;
  for (const c of s) {
    if (NUMERAL[c] !== undefined) {
      digit = NUMERAL[c]!;
      seen = true;
    } else if (/[0-9]/.test(c)) {
      digit = (digit ?? 0) * 10 + Number(c);
      seen = true;
    } else if (PLACE[c]) {
      section += (digit ?? (section === 0 ? 1 : 0)) * PLACE[c]!;
      digit = null;
      seen = true;
    } else if (GROUP[c]) {
      const part = section + (digit ?? 0);
      // 万亿: the group multiplies everything before it
      if (total && GROUP[c]! > 1e4 && part === 0) total *= GROUP[c]!;
      else total += (part || (seen ? 0 : 1)) * GROUP[c]!;
      section = 0;
      digit = null;
    } else if (YUAN.test(c) && seen) {
      yuan = total + section + (digit ?? 0);
      total = section = 0;
      digit = null;
    } else if (c === "角") {
      cents += (digit ?? 0) * 10;
      digit = null;
    } else if (c === "分") {
      cents += digit ?? 0;
      digit = null;
    }
  }
  if (!seen) return null;
  const whole = yuan ?? (cents ? 0 : total + section + (digit ?? 0));
  const value = Math.round(whole * 100 + cents) / 100;
  return negative ? -value : value;
}

function parseEnglish(text: string): number | null {
  const words = text.toLowerCase().replace(/(\d+)\s*\/\s*100/g, " cents$1 ").match(/[a-z]+\d*|\d+/g) ?? [];
  let total = 0;
  let part = 0;
  let cents = 0;
  let seen = false;
  let minor = false; // after "and" + "dollars" the rest is cents
  for (const w of words) {
    const v = ENGLISH.get(w);
    const c = /^cents(\d+)$/.exec(w);
    if (c) cents = Number(c[1]);
    else if (v !== undefined) {
      part += v;
      seen = true;
    } else if (w === "hundred") part *= 100;
    else if (/^(dollars?|euros?|pounds?|yuan|rmb|usd)$/.test(w) && seen) {
      total += part;
      part = 0;
      minor = true;
    } else if (/^(cents?|pence)$/.test(w)) {
      cents = part;
      part = 0;
      minor = false;
    } else {
      const scale = SCALES.find(([, n]) => n === w);
      if (scale) {
        total += part * scale[0];
        part = 0;
      }
    }
  }
  if (!seen) return null;
  if (minor && part && !cents) cents = part;
  else total += part;
  return Math.round(total * 100 + cents) / 100;
}

/** Characters that carry the amount, in one spelling. */
function canonical(s: string): string {
  let out = "";
  for (const c of s) {
    if (NUMERAL[c] !== undefined) out += NUMERAL[c];
    else if (PLACE[c]) out += PLACE[c] === 10 ? "s" : PLACE[c] === 100 ? "b" : "q";
    else if (GROUP[c]) out += GROUP[c] === 1e4 ? "w" : "y";
    else if (YUAN.test(c)) out += "u";
    else if (c === "角") out += "j";
    else if (c === "分") out += "f";
    else if (!/[\s整正人民币幣新臺台⊗ⓧ×（）():：]/.test(c)) out += "?";
  }
  return out.replace(/0/g, "");
}

function editDistance(a: string, b: string): number {
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) row[j] = Math.min(prev[j]! + 1, row[j - 1]! + 1, prev[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = row;
  }
  return prev[b.length]!;
}

/**
 * Do these words mean `amount`? "yes" when they parse to it, "probably" when a few characters were
 * misread but no readable digit contradicts it, "no" otherwise.
 */
export function wordsMatch(text: string, amount: number): "yes" | "probably" | "no" {
  const v = parseAmountInWords(text);
  if (v !== null && Math.abs(v - amount) < 0.005) return "yes";
  const want = canonical(amountInWords(amount, "zh-Hans"));
  const got = canonical(text);
  if (got.length < 2) return "no";
  // Different digits in the same skeleton are a real contradiction, lost characters are not.
  const digits = (s: string) => s.replace(/\D/g, "");
  const skeleton = (s: string) => s.replace(/[\d?]/g, "");
  if (skeleton(want) === skeleton(got) && digits(want).length === digits(got).length && digits(want) !== digits(got)) return "no";
  return editDistance(want, got) <= Math.max(1, Math.floor(want.length * 0.25)) ? "probably" : "no";
}
