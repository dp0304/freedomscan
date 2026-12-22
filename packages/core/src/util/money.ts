/**
 * Money parsing: amounts with symbols or ISO codes, every common grouping style
 * (1,234.56 · 1.234,56 · 1 234,56 · 1'234.56), negatives ("-5.00", "(5.00)", "5.00-", "▲100"),
 * Japanese "¥3,300-" (trailing dash closes the amount, it is not a minus), and currency
 * inference from document text, region and locale.
 */
import type { Locale, RegionCode } from "@freedomscan/schema";
import { scriptCounts, toHalfWidth } from "./text.ts";
import { isTraditionalOnly } from "./hanfold.ts";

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
  HKD: "HKD",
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
  "฿": "THB",
};

const PREFIX_RE_SRC = "US\\$|U\\$S|NT\\$|HK\\$|MOP\\$|MX\\$|CA\\$|A\\$|C\\$|S\\$|R\\$|USD|NTD|TWD|HKD|AUD|CAD|SGD|BRL|MXN|RMB|CNY|JPY|KRW|EUR|GBP|CHF|INR|MOP|\\$|€|£|¥|￥|₩|₹|₱|฿";
const SUFFIX_RE_SRC = "USD|NTD|TWD|HKD|AUD|CAD|SGD|BRL|MXN|RMB|CNY|JPY|KRW|EUR|GBP|CHF|INR|€|£|円|元|圓|圆|원|₩|塊|块|ドル|€";
const NUMBER_SRC = "\\d{1,3}(?:[,.'\\u00a0\\u202f]\\d{3})+(?:[.,]\\d{1,2})?|\\d{1,3}(?: \\d{3})+,\\d{2}|\\d+(?:[.,]\\d{1,2})?";

const MONEY_RE = new RegExp(
  `(▲|△|-|−|\\()?\\s?(?:(${PREFIX_RE_SRC})\\s?)?(-|−)?\\s?(${NUMBER_SRC})(?:\\s?(${SUFFIX_RE_SRC}))?(\\)|-|−)?`,
  "g",
);

const ZERO_DECIMAL = new Set(["JPY", "KRW", "TWD", "VND", "CLP", "ISK", "HUF", "IDR"]);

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
      // grouping separator only ("1,234", "1.234.567")
      if (!parts.slice(1).every((p) => p.length === 3)) return null;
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

function contextFlags(ctx: CurrencyContext): { kana: boolean; traditional: boolean; simplified: boolean } {
  const t = ctx.text ?? "";
  const sc = scriptCounts(t);
  let trad = 0;
  for (const ch of t) if (isTraditionalOnly(ch.codePointAt(0)!)) trad++;
  return {
    kana: sc.kana > 2 || ctx.locale === "ja",
    traditional: trad > 2 || (ctx.locale === "zh-Hant" && sc.han > 0),
    simplified: sc.han > 0 && trad <= 2 && ctx.locale !== "zh-Hant",
  };
}

/** Resolve an ambiguous marker (`$`, `¥`, `元`, …) or return the fixed mapping. */
export function currencyForMarker(marker: string, ctx: CurrencyContext = {}): string | undefined {
  const mk = marker.trim().toUpperCase();
  if (MARKERS[mk]) return MARKERS[mk];
  if (MARKERS[marker.trim()]) return MARKERS[marker.trim()];
  const flags = contextFlags(ctx);
  if (marker === "$") {
    if (ctx.locale === "zh-Hant" || (flags.traditional && ctx.region !== "cn")) return "TWD";
    if (ctx.locale === "pt" && ctx.region !== "intl-us") return "BRL";
    return "USD";
  }
  if (marker === "¥" || marker === "￥") {
    if (flags.kana) return "JPY";
    if (ctx.region === "cn" || ctx.locale === "zh-Hans" || flags.simplified) return "CNY";
    return "JPY";
  }
  if (marker === "元" || marker === "圓" || marker === "圆" || marker === "塊" || marker === "块") {
    if (ctx.region === "cn" || ctx.locale === "zh-Hans") return "CNY";
    if (ctx.locale === "zh-Hant" || flags.traditional) return "TWD";
    return "CNY";
  }
  if (marker === "ドル") return "USD";
  return undefined;
}

/** Default currency when a document never names one. */
export function defaultCurrency(ctx: CurrencyContext = {}): string {
  const flags = ctx.text ? contextFlags(ctx) : { kana: false, traditional: false, simplified: false };
  if (ctx.region === "cn") return "CNY";
  if (flags.kana || ctx.locale === "ja") return "JPY";
  if (ctx.locale === "ko" || (ctx.text && scriptCounts(ctx.text).hangul > 5)) return "KRW";
  if (ctx.locale === "zh-Hant" || flags.traditional) return "TWD";
  if (ctx.locale === "zh-Hans" || flags.simplified) return "CNY";
  if (ctx.region === "intl-eu") return "EUR";
  if (ctx.region === "intl-us") return "USD";
  if (ctx.locale === "pt") return "BRL";
  if (ctx.locale === "en" || ctx.locale === undefined) return "USD";
  return "EUR";
}

/** Most frequent explicit currency in the text, else the default for region/locale. */
export function inferCurrency(text: string, ctx: CurrencyContext = {}): string {
  const counts = new Map<string, number>();
  for (const m of findMoney(text, { ...ctx, text })) {
    if (m.currency) counts.set(m.currency, (counts.get(m.currency) ?? 0) + 1);
  }
  // Codes written as words anywhere ("Currency: EUR").
  for (const m of text.matchAll(/\b(USD|EUR|GBP|JPY|CNY|RMB|TWD|NTD|KRW|HKD|CAD|AUD|CHF|BRL|MXN|SGD)\b/g)) {
    const c = MARKERS[m[1]!]!;
    counts.set(c, (counts.get(c) ?? 0) + 0.5);
  }
  let best: string | undefined;
  let bestN = 0;
  for (const [c, n] of counts) {
    if (n > bestN) {
      best = c;
      bestN = n;
    }
  }
  return best ?? defaultCurrency({ ...ctx, text });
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
  const h = toHalfWidth(text);
  const out: MoneyMatch[] = [];
  const ctxWithText: CurrencyContext = { ...ctx, text: ctx.text ?? text };
  const re = new RegExp(MONEY_RE.source, "g");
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
    if (prefixAt >= 0 && /^[A-Z]/.test(prefix!) && isWordCharAt(h, prefixAt - 1)) continue;
    if (prefixAt < 0) {
      if (isWordCharAt(h, numAt - 1) || /[#:/№.,]/.test(h[numAt - 1] ?? "")) continue;
    }
    if (h[leftAt - 1] === "-" && isDigitAt(h, leftAt - 2)) continue; // second half of 10-20 / 03-1234
    // Right boundary.
    if (suffixAt < 0) {
      if (isWordCharAt(h, numEnd)) continue;
      const next = h[numEnd] ?? "";
      if (next === "%" || next === ":" || next === "/" || next === "°") continue;
      if (/[.,]/.test(next) && isDigitAt(h, numEnd + 1)) continue;
      if ((next === "-" || next === "−") && isDigitAt(h, numEnd + 1)) continue; // date / phone / range
    } else if (/^[A-Z]/.test(suffix!) && isWordCharAt(h, suffixAt + suffix!.length)) continue;

    const parsed = parseAmount(num!);
    if (!parsed) continue;
    const marker = prefix ?? suffix;
    const currency = marker ? currencyForMarker(marker, ctxWithText) : undefined;
    const jpyStyle = currency === "JPY" || marker === "円" || marker === "¥" || marker === "￥";

    let negative = false;
    let start = leftAt;
    let end = suffixAt >= 0 ? suffixAt + suffix!.length : numEnd;
    if (lead === "(" && trail === ")") {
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
    });
  }
  return out;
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
