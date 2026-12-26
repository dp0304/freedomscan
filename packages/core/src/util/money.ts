/**
 * Money parsing: amounts with symbols or ISO codes, every common grouping style
 * (1,234.56 · 1.234,56 · 1 234,56 · 1'234.56), negatives ("-5.00", "(5.00)", "5.00-", "▲100"),
 * Japanese "¥3,300-" (trailing dash closes the amount, it is not a minus), and currency
 * inference from document text, region and locale.
 */
import type { Locale, RegionCode } from "@freedomscan/schema";
import { scriptCounts, toHalfWidth } from "./text.ts";
import { isMainlandOnly, isTraditionalOnly } from "./hanfold.ts";
import { guessLocale, moneyOfLanguage, placeOf, type Place } from "./place.ts";
import { hasOtherLetters, hasOwnSigns, westernDigits, writingOf } from "../scripts/letters.ts";
import { isSharedMarker, moneyOfTongue, moneyWord, namedMoney, OTHER_MONEY, otherCurrency, otherMoney, THOUSANDTHS } from "../scripts/countries.ts";

export interface MoneyMatch {
  amount: number;
  /** ISO 4217 code when the text carried a currency marker. */
  currency?: string;
  start: number;
  end: number;
  raw: string;
  /** A currency symbol/code was attached to the number. */
  explicit: boolean;
  /** Number of decimals written (2 for "83.20"). */
  decimals: number;
  /** The cents stand behind a gap ("$74 99", "483.6 6"): very likely one number, but not as printed. */
  gap?: boolean;
}

/** Symbols and codes → ISO 4217. `$`, `¥`, `元` are resolved by context. */
const MARKERS: Record<string, string> = {
  "US$": "USD",
  USD: "USD",
  "U$S": "USD",
  "NT$": "TWD",
  NTD: "TWD",
  TWD: "TWD",
  "HK$": "HKD",
  // The recognizer takes a "$" without its stroke for an "S".
  HKS: "HKD",
  HKD: "HKD",
  "NZ$": "NZD",
  NZD: "NZD",
  "A$": "AUD",
  AUD: "AUD",
  "C$": "CAD",
  CAD: "CAD",
  "CA$": "CAD",
  "S$": "SGD",
  SGD: "SGD",
  "R$": "BRL",
  BRL: "BRL",
  "MX$": "MXN",
  MXN: "MXN",
  RMB: "CNY",
  CNY: "CNY",
  JPY: "JPY",
  KRW: "KRW",
  EUR: "EUR",
  "€": "EUR",
  GBP: "GBP",
  "£": "GBP",
  CHF: "CHF",
  "₩": "KRW",
  "원": "KRW",
  "円": "JPY",
  "₹": "INR",
  INR: "INR",
  "MOP$": "MOP",
  MOP: "MOP",
  "₱": "PHP",
  PHP: "PHP",
  "฿": "THB",
  THB: "THB",
  RP: "IDR",
  "RP.": "IDR",
  IDR: "IDR",
  RM: "MYR",
  MYR: "MYR",
  "₫": "VND",
  VND: "VND",
};

const PREFIX_RE_SRC = "US\\$|U\\$S|NT\\$|NZ\\$|HK\\$|HKS|MOP\\$|MX\\$|CA\\$|A\\$|C\\$|S\\$|R\\$|USD|NTD|TWD|HKD|AUD|CAD|SGD|BRL|MXN|RMB|CNY|JPY|KRW|EUR|GBP|CHF|INR|MOP|IDR|VND|MYR|THB|PHP|(?<![A-Za-z])(?:R[pP]\\.?|RM)|\\$|€|£|¥|￥|₩|₹|₱|฿|₫";
const SUFFIX_RE_SRC = "USD|NTD|TWD|HKD|AUD|CAD|SGD|BRL|MXN|RMB|CNY|JPY|KRW|EUR|GBP|CHF|INR|IDR|VND|MYR|THB|PHP|₫|€|£|円|元|圓|圆|원|₩|塊|块|ドル|€";
const NUMBER_SRC = "\\d{1,3}(?:[,.'\\u00a0\\u202f]\\d{3})+(?:[.,]\\d{1,2})?|\\d{1,3}(?: \\d{3})+,\\d{2}|\\d+(?:[.,]\\d{1,2})?";

const MONEY_RE = new RegExp(
  `(▲|△|-|−|\\()?\\s?(?:(${PREFIX_RE_SRC})\\s?)?(-|−)?\\s?(${NUMBER_SRC})(?:\\s?(${SUFFIX_RE_SRC}))?(\\)|-|−)?`,
  "g",
);

/**
 * Money of countries whose papers come in English, French or Spanish as well: "Total AED 1,250.00", "Rs. 500", "S/ 24.50". They
 * are looked for only on a paper that has one of them, so every other is read with the short list and as fast as before.
 */
const FAR_CODES = "AED|(?<!(?:Kong|KONG|Maca[uo]|MACA[UO]),?\\s)SAR|QAR|KWD|BHD|OMR|JOD|EGP|LBP|IQD|MAD|DZD|LYD|ILS|IRR|PKR|LKR|BDT|NPR|UAH|KZT|BYN|BGN|RSD|MKD|PLN|CZK|HUF|SEK|NOK|DKK|ISK|ZAR|NGN|KES|GHS|ARS|COP|UYU";
/** On an English till these are words or short for one ("BBQ RUB 4.99", "TRY 2", "HAIR CLP 2.99"): they count behind a number, in front of a thousand and in a title. */
const FAR_BEHIND = "RUB|TRY|PEN|CLP|RON|TND";
const FAR_SIGNS = "₽|₴|₸|₺|₪|₦";
const FAR_THOUSANDS = `(?:${FAR_BEHIND})(?=\\s?\\d{1,3}(?:[,.\\s]\\d{3})+)`;
/** Money and number stand in one line: "Hong Kong SAR" is followed by a telephone number in the next. */
const FAR_BEFORE_SRC = `(?:${FAR_SIGNS}|${FAR_CODES}|${FAR_THOUSANDS}|Rs\\.?|Dhs\\.?|S\\/\\.?)(?!\\n)`;
const FAR_SUFFIX_SRC = `(?<!\\n)(?:${FAR_SIGNS}|${FAR_CODES}|${FAR_BEHIND}|Dhs|DHS?|zł|Kč)`;
/** "Amount (AED)", "Currency: SAR": the title says it for all numbers below it. */
const FAR_TITLE = new RegExp(`(?:[(（]|\\b(?:[Cc]urrency|CURRENCY|[Dd]evise|[Mm]oneda|in|en)\\s?:?\\s)(${FAR_CODES}|${FAR_BEHIND}|Rs|Dhs|DHS?)(?![A-Za-z])`, "g");
const FAR_HINT = new RegExp(`[₽₴₸₺₪₦]|(?<![A-Za-z])${FAR_BEFORE_SRC}\\s?\\d|\\d\\s?${FAR_SUFFIX_SRC}(?![A-Za-z])|${FAR_TITLE.source}`);
const FAR_RE = new RegExp(
  `(▲|△|-|−|\\()?\\s?(?:(${PREFIX_RE_SRC}|(?<![A-Za-z])(?:${FAR_BEFORE_SRC}))\\s?)?(-|−)?\\s?(\\d{1,2}(?:,\\d{2})+,\\d{3}(?:\\.\\d{1,2})?(?!\\d)|${NUMBER_SRC})(?:\\s?(${SUFFIX_RE_SRC}|(?:${FAR_SUFFIX_SRC})(?![A-Za-z])))?(\\)|-|−)?`,
  "g",
);
const far: { text: string; is: boolean }[] = [];
function isFar(text: string): boolean {
  let known = far.find((f) => f.text === text);
  if (!known) {
    known = { text, is: FAR_HINT.test(text) };
    far.unshift(known);
    far.length = Math.min(far.length, 4);
  }
  return known.is;
}
/** Whose rupees and dirhams they are is said by the country; most are India's and the Emirates'. */
function farCurrency(marker: string, place: Place | undefined, text: string): string | undefined {
  const sign = ({ "₽": "RUB", "₴": "UAH", "₸": "KZT", "₺": "TRY", "₪": "ILS", "₦": "NGN", "zł": "PLN", "Kč": "CZK" } as Record<string, string>)[marker];
  if (sign) return sign;
  if (/^Rs\.?$/.test(marker)) return /\bPakistan|\bKarachi\b|\bLahore\b|\bIslamabad\b|\bPKR\b/i.test(text) ? "PKR" : /\bSri Lanka\b|\bColombo\b|\bLKR\b/i.test(text) ? "LKR" : /\bNepal\b|\bKathmandu\b/i.test(text) ? "NPR" : "INR";
  if (/^Dhs\.?$/.test(marker)) return "AED";
  if (/^DHS?$/.test(marker)) return place === "AE" ? "AED" : place === "MA" || guessLocale(text) === "fr" ? "MAD" : "AED";
  if (/^S\/\.?$/.test(marker)) return "PEN";
  return new RegExp(`^(?:${FAR_CODES}|${FAR_BEHIND})$`).test(marker) ? marker : undefined;
}

const OTHER_RE = new Map<string, RegExp>();
/** The same pattern with the signs, words and groupings of a paper in Cyrillic, Greek, Arabic, Hindi or Thai. */
function moneyRe(text: string): RegExp {
  const own = otherMoney(text);
  if (!own) return isFar(text) ? FAR_RE : MONEY_RE;
  let re = OTHER_RE.get(own.behind);
  if (!re) {
    // "45 000 (сорок пять тысяч) рублей": the words stand between the number and its money.
    const behind = `(?:\\s?\\([^()\\d]{4,90}\\)(?=\\s?(?:${own.behind})))?`;
    re = new RegExp(`(▲|△|-|−|\\()?\\s?(?:(${own.before}|${PREFIX_RE_SRC})\\s?)?(-|−)?\\s?(${own.number})${behind}(?:\\s?#?\\s?(${own.behind}|${SUFFIX_RE_SRC}))?(\\)|-|−)?`, "g");
    OTHER_RE.set(own.behind, re);
  }
  return re;
}

const ZERO_DECIMAL = new Set(["JPY", "KRW", "TWD", "VND", "CLP", "ISK", "HUF", "IDR", "IRR", "IRT"]);

export function isZeroDecimalCurrency(c: string | undefined): boolean {
  return c !== undefined && ZERO_DECIMAL.has(c);
}

/** Parse "1,234.56" / "1.234,56" / "1 234,56" / "83.2" → number. */
export function parseAmount(raw: string): { value: number; decimals: number } | null {
  const s = raw.replace(/[\s\u00a0\u202f']/g, "");
  if (!/^\d[\d.,]*$/.test(s)) return null;
  const lastDot = s.lastIndexOf(".");
  const lastComma = s.lastIndexOf(",");
  let intPart = s;
  let frac = "";
  if (lastDot >= 0 && lastComma >= 0) {
    const decIdx = Math.max(lastDot, lastComma);
    intPart = s.slice(0, decIdx).replace(/[.,]/g, "");
    frac = s.slice(decIdx + 1);
  } else if (lastDot >= 0 || lastComma >= 0) {
    const sep = lastDot >= 0 ? "." : ",";
    const parts = s.split(sep);
    const tail = parts[parts.length - 1]!;
    if (parts.length > 2 || tail.length === 3) {
      // grouping separator only ("1,234", "1.234.567"), in India by hundreds ("1,20,000")
      if (!parts.slice(1).every((p) => p.length === 3) && !(sep === "," && tail.length === 3 && parts.slice(1, -1).every((p) => p.length === 2))) return null;
      intPart = parts.join("");
    } else {
      intPart = parts[0]!;
      frac = tail;
    }
  }
  if (!/^\d+$/.test(intPart) || (frac !== "" && !/^\d+$/.test(frac))) return null;
  const value = Number(frac ? `${intPart}.${frac}` : intPart);
  return Number.isFinite(value) ? { value, decimals: frac.length } : null;
}

export interface CurrencyContext {
  region?: RegionCode;
  locale?: Locale;
  /** Whole-document text, used to disambiguate `$`, `¥`, `元`. */
  text?: string;
}

/** What the text shows, kept for the last few: every amount of a paper asks for the same one. */
interface Writing {
  text: string;
  sc: ReturnType<typeof scriptCounts>;
  /** Characters that only Taiwan, Hong Kong and in part Japan write, and those that only the mainland does. */
  trad: number;
  only: number;
}
const scripts: Writing[] = [];
function scriptOf(text: string): (typeof scripts)[number] {
  let s = scripts.find((x) => x.text === text);
  if (!s) {
    let trad = 0;
    let only = 0;
    for (const ch of text) if (ch > "\u33ff") isTraditionalOnly(ch.codePointAt(0)!) ? trad++ : isMainlandOnly(ch) && only++;
    s = { text, sc: scriptCounts(text), trad, only };
    scripts.unshift(s);
    scripts.length = Math.min(scripts.length, 4);
  }
  return s;
}

/** A paper from the mainland. On a poor photo of any other the recognizer mixes the two ways of writing, about half and half. */
const isMainland = ({ sc, trad, only }: Writing): boolean => sc.kana <= 2 && only >= 2 && only > 2 * trad;

/** Places on a paper in English. */
const IN_JAPAN = /\b(?:japan|tokyo|osaka|kyoto|nagoya|yokohama|sapporo|fukuoka|hiroshima|okinawa|narita|haneda)\b/i;
const IN_CHINA = /\b(?:china|beijing|shanghai|shenzhen|guangzhou|dongguan|foshan|zhuhai|hangzhou|ningbo|yiwu|suzhou|nanjing|xiamen|qingdao|tianjin|wuhan|chengdu|chongqing|xi'an|guangdong|zhejiang|jiangsu|fujian)\b/i;

/** "¥" is the yen in Osaka and the yuan in Shenzhen: which of them, as far as the paper says. */
export function yenOrYuan(text: string): "JPY" | "CNY" | undefined {
  const writing = scriptOf(text);
  if (isMainland(writing)) return "CNY";
  if (writing.sc.kana > 2) return "JPY";
  const place = placeOf(text);
  if (place === "JP") return "JPY";
  if (place === "CN" || (writing.only > writing.trad && writing.sc.kana === 0)) return "CNY";
  const [japan, china] = [IN_JAPAN.test(text), IN_CHINA.test(text)];
  return japan === china ? undefined : japan ? "JPY" : "CNY";
}

/** "¥" alone on a paper that does not say whose it is. The reader's language decides then, and the user is asked. */
export const isYenOrYuanOpen = (text: string): boolean => /[¥￥]\s?\d/.test(text) && !/\b(?:JPY|CNY|RMB)\b|[円元圆]/.test(text) && yenOrYuan(text) === undefined;

/** Whose "$" and whose 「元」 it is when the paper names its country. */
const DOLLARS: Partial<Record<Place, string>> = { US: "USD", CA: "CAD", AU: "AUD", NZ: "NZD", SG: "SGD", HK: "HKD", MO: "MOP", TW: "TWD", MX: "MXN", AR: "ARS", CL: "CLP", CO: "COP", UY: "UYU" };
const YUAN: Partial<Record<Place, string>> = { CN: "CNY", TW: "TWD", HK: "HKD", MO: "MOP" };
const MONEY_OF: Partial<Record<Place, string>> = {
  ...OTHER_MONEY, ...DOLLARS, CN: "CNY", JP: "JPY", KR: "KRW", GB: "GBP", IN: "INR", MY: "MYR", CH: "CHF", BR: "BRL", PE: "PEN",
  IE: "EUR", DE: "EUR", AT: "EUR", FR: "EUR", BE: "EUR", NL: "EUR", ES: "EUR", IT: "EUR", PT: "EUR",
};

/** What the paper is written in, and only where it does not say, what its reader speaks: a slip from Shanghai is in yuan in Taipei and Tokyo, too. */
function contextFlags(ctx: CurrencyContext): { kana: boolean; traditional: boolean; simplified: boolean; mainland: boolean } {
  const writing = scriptOf(ctx.text ?? "");
  const { sc, trad } = writing;
  const mainland = isMainland(writing);
  return {
    kana: sc.kana > 2 || (ctx.locale === "ja" && !mainland),
    traditional: !mainland && (trad > 2 || (ctx.locale === "zh-Hant" && sc.han > 0)),
    simplified: mainland || (sc.han > 0 && trad <= 2 && ctx.locale !== "zh-Hant"),
    mainland,
  };
}

/** A paper in English is not from Taiwan because its reader is. */
function inLatin(ctx: CurrencyContext): boolean {
  if ((ctx.text?.length ?? 0) <= 60) return false;
  const { sc } = scriptOf(ctx.text!);
  return sc.han === 0 && sc.kana === 0 && sc.hangul === 0;
}

/** Resolve an ambiguous marker (`$`, `¥`, `元`, …) or return the fixed mapping. */
export function currencyForMarker(marker: string, ctx: CurrencyContext = {}): string | undefined {
  const mk = marker.trim().toUpperCase();
  // No reader knows the ₮, and all take it for the €.
  if (mk === "€" && ctx.text && placeOf(ctx.text) === "MN") return "MNT";
  if (MARKERS[mk]) return MARKERS[mk];
  if (MARKERS[marker.trim()]) return MARKERS[marker.trim()];
  const flags = contextFlags(ctx);
  const place = ctx.text ? placeOf(ctx.text) : undefined;
  if (marker === "$") {
    if (place && DOLLARS[place]) return DOLLARS[place];
    if (flags.mainland || (ctx.locale === "zh-Hant" && inLatin(ctx))) return "USD";
    if (ctx.locale === "zh-Hant" || (flags.traditional && ctx.region !== "cn")) return "TWD";
    if (ctx.locale === "pt" && ctx.region !== "intl-us") return "BRL";
    return "USD";
  }
  if (marker === "¥" || marker === "￥") {
    const said = yenOrYuan(ctx.text ?? "");
    if (said) return said;
    return ctx.region === "cn" || ctx.locale === "zh-Hans" || (ctx.locale !== "ja" && flags.simplified) ? "CNY" : "JPY";
  }
  if (marker === "元" || marker === "圓" || marker === "圆" || marker === "塊" || marker === "块") {
    if (place && YUAN[place]) return YUAN[place];
    if (ctx.region === "cn" || flags.mainland) return "CNY";
    return flags.traditional || ctx.locale === "zh-Hant" ? "TWD" : "CNY";
  }
  if (marker === "ドル") return "USD";
  return farCurrency(marker.trim(), place, ctx.text ?? "") ?? otherCurrency(marker, place);
}

/** Default currency when a document never names one. */
export function defaultCurrency(ctx: CurrencyContext = {}): string {
  const flags = ctx.text ? contextFlags(ctx) : { kana: false, traditional: false, simplified: false, mainland: false };
  const place = ctx.text ? placeOf(ctx.text) : undefined;
  if (place && MONEY_OF[place]) return MONEY_OF[place];
  // Russian without a word of the country: most likely roubles, and shown with a question.
  const home = ctx.text ? (moneyOfTongue(writingOf(ctx.text).tongue) ?? moneyWord(ctx.text, place)) : undefined;
  if (home) return home;
  // The app's region is the same for everybody outside China and says nothing; the language of the paper does.
  const spoken = ctx.text && ctx.text.length > 60 ? moneyOfLanguage(guessLocale(ctx.text)) : undefined;
  if (spoken && !flags.traditional && !flags.simplified) return spoken;
  if (ctx.region === "cn" || flags.mainland) return "CNY";
  const latin = inLatin(ctx);
  if (!latin) {
    if (flags.kana || ctx.locale === "ja") return "JPY";
    if (ctx.locale === "ko" || (ctx.text && scriptOf(ctx.text).sc.hangul > 5)) return "KRW";
    if (ctx.locale === "zh-Hant" || flags.traditional) return "TWD";
    if (ctx.locale === "zh-Hans" || flags.simplified) return "CNY";
  }
  if (ctx.region === "intl-eu") return "EUR";
  if (ctx.region === "intl-us") return "USD";
  if (ctx.locale === "pt") return "BRL";
  return ctx.locale === "en" || ctx.locale === undefined || (latin && /^(?:zh|ja|ko)/.test(ctx.locale)) ? "USD" : "EUR";
}

/** Most frequent explicit currency in the text, else the default for region/locale. */
export function inferCurrency(text: string, ctx: CurrencyContext = {}): string {
  return namedCurrencyOf(text, ctx) ?? defaultCurrency({ ...ctx, text });
}

/** Nothing on the paper says whose money it is: neither a sign nor its country nor its language. */
export function isCurrencyGuessed(text: string, ctx: CurrencyContext = {}): boolean {
  const place = placeOf(text);
  if (place) return false;
  // "درهم" is money in Dubai and in Casablanca.
  const { main } = writingOf(text);
  if (main) return !findMoney(text, { ...ctx, text }).some((m) => m.currency && !isSharedMarker(m.raw.replace(/[\d\s.,'()−-]+/g, ""), place));
  if (namedCurrencyOf(text, ctx)) return isYenOrYuanOpen(text);
  const language = guessLocale(text);
  return language === "en" || language === "pt" || (language === "zh-Hant" && ctx.locale !== "zh-Hant");
}

function namedCurrencyOf(text: string, ctx: CurrencyContext): string | undefined {
  const counts = new Map<string, number>();
  for (const m of findMoney(text, { ...ctx, text })) {
    if (m.currency) counts.set(m.currency, (counts.get(m.currency) ?? 0) + 1);
  }
  // "Валюта: RUB", "العملة: ريال سعودي"
  const named = namedMoney(text);
  if (named) counts.set(named, (counts.get(named) ?? 0) + 1.5);
  // Codes written as words anywhere ("Currency: EUR").
  for (const m of text.matchAll(/\b(USD|EUR|GBP|JPY|CNY|RMB|TWD|NTD|KRW|HKD|CAD|AUD|CHF|BRL|MXN|SGD|IDR|VND|MYR|THB|PHP)\b/g)) {
    const c = MARKERS[m[1]!]!;
    counts.set(c, (counts.get(c) ?? 0) + 0.5);
  }
  if (isFar(text)) for (const m of text.matchAll(FAR_TITLE)) {
    const c = currencyForMarker(m[1]!, { ...ctx, text });
    if (c) counts.set(c, (counts.get(c) ?? 0) + 1);
  }
  // Bulgaria pays in euros since 2026, and shops print the sum in leva as well; before that it was the other way round.
  if (counts.has("BGN") && (counts.has("EUR") || /€|\bEUR\b|евро/i.test(text))) return /(?<!\d)20(?:2[6-9]|[3-9]\d)(?!\d)/.test(text) ? "EUR" : "BGN";
  let best: string | undefined;
  let bestN = 0;
  for (const [c, n] of counts) {
    if (n > bestN) {
      best = c;
      bestN = n;
    }
  }
  return best;
}

function isWordCharAt(s: string, i: number): boolean {
  if (i < 0 || i >= s.length) return false;
  const c = s.charCodeAt(i);
  return (c >= 48 && c <= 57) || (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || c === 95 || (c >= 0xc0 && c <= 0x24f);
}

function isDigitAt(s: string, i: number): boolean {
  if (i < 0 || i >= s.length) return false;
  const c = s.charCodeAt(i);
  return c >= 48 && c <= 57;
}

/**
 * All money-like numbers in `text`. Numbers glued to letters, `#`, `:`, `/`, `%`, or that belong to
 * dates, times, phone numbers, ranges and ids are skipped. Offsets refer to `text`.
 */
export function findMoney(text: string, ctx: CurrencyContext = {}): MoneyMatch[] {
  const own = hasOwnSigns(text);
  const h = own ? westernDigits(toHalfWidth(text)) : toHalfWidth(text);
  const out: MoneyMatch[] = [];
  const ctxWithText: CurrencyContext = { ...ctx, text: ctx.text ?? text };
  const re = new RegExp(moneyRe(ctxWithText.text!).source, "g");
  /** A letter of another script stands there: "10шт", "№417-У". */
  const glued = (i: number): boolean => own && i >= 0 && i < h.length && hasOtherLetters(h[i]!);
  let m: RegExpExecArray | null;
  while ((m = re.exec(h))) {
    const whole = m[0];
    if (whole.length === 0) {
      re.lastIndex++;
      continue;
    }
    const [, lead, prefix, innerMinus, num, suffix, trail] = m;
    // Offsets of each group: groups appear in order, separated by optional whitespace only.
    let cur = 0;
    const at = (g: string | undefined): number => {
      if (!g) return -1;
      const i = whole.indexOf(g, cur);
      cur = i + g.length;
      return m!.index + i;
    };
    const leadAt = at(lead);
    const prefixAt = at(prefix);
    at(innerMinus);
    const numAt = at(num);
    const suffixAt = at(suffix);
    const trailAt = at(trail);
    const numEnd = numAt + num!.length;

    // Left boundary.
    const leftAt = prefixAt >= 0 ? prefixAt : numAt;
    if (prefixAt >= 0 && ((/^[A-Z]/.test(prefix!) && isWordCharAt(h, prefixAt - 1)) || (glued(prefixAt) && glued(prefixAt - 1)))) continue;
    if (prefixAt < 0) {
      // "ИТОГО 12", but not "У12": Thai has no spaces to part them.
      // ("#1,200.00#" keeps anybody from writing more in front.)
      if (isWordCharAt(h, numAt - 1) || (/[#:/№.,]/.test(h[numAt - 1] ?? "") && !(own && h[numAt - 1] === "#" && h[numEnd] === "#")) || (glued(numAt - 1) && !/[\u0e00-\u0e7f]/.test(h[numAt - 1]!))) continue;
    }
    if (h[leftAt - 1] === "-" && isDigitAt(h, leftAt - 2)) continue; // second half of 10-20 / 03-1234
    // Right boundary.
    if (suffixAt < 0) {
      if (isWordCharAt(h, numEnd) || (glued(numEnd) && !/[\u0e00-\u0e7f]/.test(h[numEnd]!))) continue;
      const next = h[numEnd] ?? "";
      if (next === "%" || next === ":" || next === "/" || next === "°") continue;
      if (/[.,]/.test(next) && isDigitAt(h, numEnd + 1)) continue;
      if ((next === "-" || next === "−") && isDigitAt(h, numEnd + 1)) continue; // date / phone / range
    } else if (/^[A-Z]/.test(suffix!) && isWordCharAt(h, suffixAt + suffix!.length)) continue;

    // "¥3 3,000.00": a gap between two digits was read as a blank. Behind a currency sign that is one number.
    const behind = suffixAt < 0 ? h.slice(numEnd) : "";
    const gap = prefixAt >= 0 && /^\d{1,2}$/.test(num!) ? /^ \d{1,2}(?:,\d{3})+(?:\.\d{2})?(?![\d,])/.exec(behind) : null;
    // "$74 99", "220,483.6 6": the point was not read, or the last digit stands apart. Only where nothing else follows.
    const cents = gap ? null : prefixAt >= 0 && /^\d{1,3}(?:,\d{3})*$/.test(num!) ? /^ \d{2}(?=\s*$)/.exec(behind) : /\d[.,]\d$/.test(num!) ? /^ \d(?=\s*$)/.exec(behind) : null;
    const marker = prefix ?? suffix;
    const currency = marker ? currencyForMarker(marker, ctxWithText) : undefined;
    // 12.500 in Kuwait: thousandths, not twelve thousand.
    const thousandths = currency !== undefined && THOUSANDTHS.has(currency) && /^\d+\.\d{3}$/.test(num!) ? { value: +num!, decimals: 3 } : null;
    const parsed = thousandths ?? parseAmount(
      gap && (num! + gap[0]).replace(/\D/g, "").length <= 11 && /^\d{1,3},/.test((num! + gap[0]).replace(" ", "")) ? (num! + gap[0]).replace(" ", "")
      : cents ? num! + (cents[0].length === 3 ? "." : "") + cents[0].trim()
      : num!,
    );
    if (!parsed) continue;
    const jpyStyle = currency === "JPY" || marker === "円" || marker === "¥" || marker === "￥";

    let negative = false;
    let start = leftAt;
    let end = suffixAt >= 0 ? suffixAt + suffix!.length : numEnd + ((gap ?? cents)?.[0].length ?? 0);
    if (gap || cents) re.lastIndex = Math.max(re.lastIndex, end);
    // "(5.00)" is what bookkeepers write for minus; 「陸佰元整（¥600.00）」 and "sixty dollars ($60.00)" say it once more.
    const again = /[¥￥元圓圆円₩원]/.test(marker ?? "") || /^(?:NT|HK|RMB|CNY)/.test(marker ?? "") || /(?:dollars?|euros?|pounds?|only|pesos|reais|reales|[元圓圆整正원정])\s*$/i.test(h.slice(Math.max(0, leadAt - 10), Math.max(0, leadAt)));
    if (lead === "(" && trail === ")" && !again) {
      negative = true;
      start = leadAt;
      end = trailAt + 1;
    }
    if ((lead === "▲" || lead === "△") && leadAt >= 0) {
      negative = true;
      start = leadAt;
    }
    if ((lead === "-" || lead === "−") && leadAt >= 0 && !isWordCharAt(h, leadAt - 1)) {
      negative = true;
      start = leadAt;
    }
    if (innerMinus) negative = true;
    if ((trail === "-" || trail === "−") && trailAt >= 0) {
      if (jpyStyle) end = trailAt + 1; // "¥3,300-" closes the amount
      else if (!isWordCharAt(h, trailAt + 1)) {
        negative = true;
        end = trailAt + 1;
      }
    }
    out.push({
      amount: negative ? -parsed.value : parsed.value,
      ...(currency ? { currency } : {}),
      start,
      end,
      raw: text.slice(start, end),
      explicit: !!marker,
      decimals: parsed.decimals,
      ...(cents ? { gap: true } : {}),
    });
  }
  return KOREAN_UNIT.test(h) ? withKoreanSums(text, out) : out;
}

const KOREAN_UNIT = /[억만천]\s?(?:[\d,]+\s?[만천]?\s?)?원|원\s?정/;
const KOREAN_SUM = /(?<![\d.,])(\d{1,3}(?:,\d{3})+|\d+(?:\.\d+)?)\s?(억|천만|백만|십만|만|천)\s?(?:(\d{1,3}(?:,\d{3})+|\d+)\s?(천만|백만|십만|만|천)?\s?)?원/g;
/** 「금 이억오천만원정」: on contracts the sum stands in words, and in digits behind them. */
const KOREAN_WORDS = /(?:금\s?([일이삼사오육칠팔구십백천만억영]{2,18})\s?원|(?<![가-힣])([일이삼사오육칠팔구십백천만억영]{2,18})\s?원\s?정)/g;
const UNIT: Record<string, number> = { 천: 1e3, 만: 1e4, 십만: 1e5, 백만: 1e6, 천만: 1e7, 억: 1e8 };

/** 이억오천만 → 250,000,000 */
export function koreanNumber(words: string): number {
  let [sum, part, digit] = [0, 0, 0];
  for (const c of words) {
    const d = "영일이삼사오육칠팔구".indexOf(c);
    if (d >= 0) digit = d;
    else if (c === "만" || c === "억") [sum, part, digit] = [sum + (part + digit || 1) * UNIT[c]!, 0, 0];
    else [part, digit] = [part + (digit || 1) * (c === "십" ? 10 : c === "백" ? 100 : 1000), 0];
  }
  return sum + part + digit;
}

function withKoreanSums(text: string, out: MoneyMatch[]): MoneyMatch[] {
  const own: MoneyMatch[] = [];
  const add = (amount: number, start: number, end: number): void => void (amount > 0 && own.push({ amount, currency: "KRW", start, end, raw: text.slice(start, end), explicit: true, decimals: 0 }));
  const num = (s: string): number => +s.replace(/,/g, "");
  for (const m of text.matchAll(KOREAN_SUM)) add(Math.round(num(m[1]!) * UNIT[m[2]!]! + (m[3] ? num(m[3]) * (m[4] ? UNIT[m[4]]! : 1) : 0)), m.index, m.index + m[0].length);
  for (const m of text.matchAll(KOREAN_WORDS)) add(koreanNumber((m[1] ?? m[2])!), m.index, m.index + m[0].length);
  if (!own.length) return out;
  return [...out.filter((m) => !own.some((o) => m.start < o.end && o.start < m.end)), ...own].sort((a, b) => a.start - b.start);
}

/** "83.20", "3300" (JPY), "120" (TWD integer) — plain digits for file names. */
export function formatAmountForName(amount: number, currency?: string): string {
  const neg = amount < 0;
  const abs = Math.abs(amount);
  const zero = isZeroDecimalCurrency(currency) && Number.isInteger(abs);
  const s = zero ? String(Math.round(abs)) : abs.toFixed(2);
  return neg ? `-${s}` : s;
}

/** Round to the currency's minor unit (2 decimals unless zero-decimal). */
export function roundMoney(amount: number, currency?: string): number {
  if (isZeroDecimalCurrency(currency) && Number.isInteger(Math.round(amount * 100) / 100)) return Math.round(amount);
  return Math.round(amount * 100) / 100;
}
