/** Numbers as people type them into a field, not as they are printed on a paper (`util/money.ts`). */
import type { Locale } from "@freedomscan/schema";
import { parseAmount } from "./util/money.ts";
import { toHalfWidth } from "./util/text.ts";

/** Here "1.234" can only be one and a bit; elsewhere the dot parts the thousands. */
const DOT_LOCALES: ReadonlySet<Locale> = new Set<Locale>(["en", "zh-Hant", "zh-Hans", "ja", "ko"]);
/** Here "1,234" is one and a bit. Not in Spanish: Spain writes it so, Mexico does not, and nobody types three decimals of an amount. */
const COMMA_LOCALES: ReadonlySet<Locale> = new Set<Locale>(["de", "fr", "it", "pt"]);

const MONEY_BEFORE = /^(?:(?:NT|US|HK|MOP|CA|AU|NZ|MX|[ACRS])?[$＄]|[A-Z]{3}(?=[\s\d-])|[€£¥￥₩₹₱฿₫₽₴])\s*/;
const MONEY_BEHIND = /\s*(?:[A-Z]{3}|[€£₩₫₽₴]|[元円圓圆塊块원])$/;

/** "12,50", "1.234,56", "1,234.5", "NT$1,200", "－３" → number. Null: that is no number, better ask than guess. */
export function typedNumber(text: string, locale: Locale): number | null {
  let s = toHalfWidth(text).replace(/[−–—]/g, "-").replace(/[，、]/g, ",").replace(/．|。/g, ".").trim();
  const less = /^-|^\(.*\)$/.test(s);
  s = s.replace(/^-\s*|^\(|\)$/g, "").replace(MONEY_BEFORE, "").replace(MONEY_BEHIND, "");
  const behind = !less && s.startsWith("-");
  if (behind) s = s.slice(1).trim();
  const one = /^(\d+)([.,])(\d+)$/.exec(s);
  // One mark with three digits behind it: thousands, or decimals where this mark is the one for them.
  const decimals = one !== null && (one[3]!.length !== 3 || /^0+$/.test(one[1]!) || (one[2] === "." ? DOT_LOCALES : COMMA_LOCALES).has(locale));
  const value = decimals ? Number(`${one[1]}.${one[3]}`) : /^\.\d+$/.test(s) ? Number(`0${s}`) : (parseAmount(s)?.value ?? null);
  return value === null || !Number.isFinite(value) ? null : less || behind ? -value : value;
}
