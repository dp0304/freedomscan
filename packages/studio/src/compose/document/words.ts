/** Amounts as they are written on paper: figures with the currency, and in words so that nobody adds a digit. */
import type { Lang } from "../types.ts";

interface Money {
  /** Before the figures; the second one where "$" alone would be unclear. */
  sign: Record<Lang, string>;
  /** In front of the number in words. */
  han: { hant: string; hans: string };
  one: string;
  many: string;
  cents: readonly [string, string];
  /** Decimals that are written. */
  digits: number;
}
const same = (s: string): Record<Lang, string> => ({ "zh-Hant": s, "zh-Hans": s, en: s });

const MONEY: Readonly<Record<string, Money>> = {
  TWD: { sign: same("NT$"), han: { hant: "新臺幣", hans: "新台币" }, one: "New Taiwan dollar", many: "New Taiwan dollars", cents: ["cent", "cents"], digits: 0 },
  CNY: { sign: same("¥"), han: { hant: "人民幣", hans: "人民币" }, one: "Chinese yuan", many: "Chinese yuan", cents: ["fen", "fen"], digits: 2 },
  HKD: { sign: same("HK$"), han: { hant: "港幣", hans: "港币" }, one: "Hong Kong dollar", many: "Hong Kong dollars", cents: ["cent", "cents"], digits: 2 },
  USD: { sign: { "zh-Hant": "US$", "zh-Hans": "US$", en: "$" }, han: { hant: "美金", hans: "美元" }, one: "US dollar", many: "US dollars", cents: ["cent", "cents"], digits: 2 },
  EUR: { sign: same("€"), han: { hant: "歐元", hans: "欧元" }, one: "euro", many: "euros", cents: ["cent", "cents"], digits: 2 },
  GBP: { sign: same("£"), han: { hant: "英鎊", hans: "英镑" }, one: "pound sterling", many: "pounds sterling", cents: ["penny", "pence"], digits: 2 },
  JPY: { sign: { "zh-Hant": "JP¥", "zh-Hans": "JP¥", en: "¥" }, han: { hant: "日幣", hans: "日元" }, one: "Japanese yen", many: "Japanese yen", cents: ["sen", "sen"], digits: 0 },
  SGD: { sign: { "zh-Hant": "S$", "zh-Hans": "S$", en: "S$" }, han: { hant: "新加坡幣", hans: "新加坡元" }, one: "Singapore dollar", many: "Singapore dollars", cents: ["cent", "cents"], digits: 2 },
};

/** Whole cents, so that 0.1 + 0.2 stays 0.3. Beyond 10¹³ a double has no exact cents any more. */
function split(amount: number): { minus: boolean; whole: number; cents: number } | null {
  if (!Number.isFinite(amount) || Math.abs(amount) >= 1e13) return null;
  const all = Math.round(Math.abs(amount) * 100);
  return { minus: amount < 0 && all > 0, whole: Math.floor(all / 100), cents: all % 100 };
}

/** 50000, "TWD" → "NT$50,000" */
export function amountInFigures(amount: number, currency: string, lang: Lang): string {
  const code = currency.trim().toUpperCase();
  const m = MONEY[code];
  const p = split(amount);
  const sign = m ? m.sign[lang] : code ? `${code} ` : "";
  if (!p) return `${sign}${amount}`;
  const whole = String(p.whole).replace(/\B(?=(\d{3})+$)/g, ",");
  const cents = p.cents || (m && m.digits === 2 && lang !== "en") ? `.${String(p.cents).padStart(2, "0")}` : "";
  return `${p.minus ? "−" : ""}${sign}${whole}${cents}`;
}

/** 50000, "TWD" → 新臺幣伍萬元整 / Fifty thousand New Taiwan dollars */
export function amountInWords(amount: number, currency: string, lang: Lang): string {
  const code = currency.trim().toUpperCase();
  const m = MONEY[code];
  const p = split(amount);
  if (!p) return `${code} ${amount}`.trim();
  if (lang === "en") {
    const major = p.whole === 1 ? (m?.one ?? code) : (m?.many ?? code);
    const cents = p.cents ? `${english(p.cents)} ${m ? m.cents[p.cents === 1 ? 0 : 1] : "hundredths"}` : "";
    const words = p.whole === 0 && cents ? cents : `${english(p.whole)} ${major}${cents ? ` and ${cents}` : ""}`;
    return capital(`${p.minus ? "minus " : ""}${words}`.trim());
  }
  const hans = lang === "zh-Hans";
  const head = m ? (hans ? m.han.hans : m.han.hant) : code;
  const digits = hans ? "零壹贰叁肆伍陆柒捌玖" : "零壹貳參肆伍陸柒捌玖";
  const jiao = Math.floor(p.cents / 10);
  const fen = p.cents % 10;
  let s = p.whole > 0 || p.cents === 0 ? `${han(p.whole, hans)}元` : "";
  if (p.cents === 0) s += "整";
  else {
    if (jiao) s += `${digits[jiao]}角`;
    else if (p.whole > 0) s += "零";
    s += fen ? `${digits[fen]}分` : "整";
  }
  return `${head}${p.minus ? (hans ? "负" : "負") : ""}${s}`;
}

/** Banker's numerals, which cannot be altered with a stroke: 10050 → 壹萬零伍拾. */
function han(n: number, hans: boolean): string {
  const digits = hans ? "零壹贰叁肆伍陆柒捌玖" : "零壹貳參肆伍陸柒捌玖";
  const large = hans ? ["", "万", "亿", "兆"] : ["", "萬", "億", "兆"];
  if (n === 0) return "零";
  const groups: number[] = [];
  for (let r = n; r > 0; r = Math.floor(r / 10_000)) groups.push(r % 10_000);
  let out = "";
  let zero = false;
  for (let g = groups.length - 1; g >= 0; g--) {
    const v = groups[g] as number;
    if (v === 0) {
      zero = out !== "";
      continue;
    }
    if (out && (zero || v < 1000)) out += "零";
    zero = false;
    let inner = "";
    let gap = false;
    for (let k = 3; k >= 0; k--) {
      const d = Math.floor(v / 10 ** k) % 10;
      if (d === 0) {
        gap = inner !== "";
        continue;
      }
      if (gap) inner += "零";
      gap = false;
      inner += `${digits[d]}${["", "拾", "佰", "仟"][k]}`;
    }
    out += inner + large[g];
  }
  return out;
}

const SMALL = "zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen".split(" ");
const TENS = "  twenty thirty forty fifty sixty seventy eighty ninety".split(" ");
function english(n: number): string {
  if (n < 20) return SMALL[n] as string;
  if (n < 100) return `${TENS[Math.floor(n / 10)]}${n % 10 ? `-${SMALL[n % 10]}` : ""}`;
  if (n < 1000) return `${SMALL[Math.floor(n / 100)]} hundred${n % 100 ? ` ${english(n % 100)}` : ""}`;
  for (const [size, name] of [[1e12, "trillion"], [1e9, "billion"], [1e6, "million"], [1e3, "thousand"]] as const) {
    if (n >= size) return `${english(Math.floor(n / size))} ${name}${n % size ? ` ${english(n % size)}` : ""}`;
  }
  return String(n);
}
const capital = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);
