/**
 * CLDR plural rules for the 10 UI locales, implemented by hand because Hermes (React Native)
 * has no `Intl.PluralRules`. Source: CLDR 44 `plurals.xml` (cardinal rules).
 *
 * | locale            | categories            | rule                                               |
 * |-------------------|-----------------------|----------------------------------------------------|
 * | en, de            | one, other            | one: i = 1 and v = 0                               |
 * | it                | one, many, other      | one: i = 1 and v = 0; many: exact millions          |
 * | es                | one, many, other      | one: n = 1; many: exact millions                    |
 * | pt (Brazil), fr   | one, many, other      | one: i = 0,1; many: exact millions                  |
 * | ja, ko, zh-*      | other                 | —                                                  |
 *
 * "exact millions" = `e = 0 and i != 0 and i % 1000000 = 0 and v = 0` (we never use compact
 * exponent notation, so `e` is always 0).
 */
import type { Locale } from "@freedomscan/schema";

export type PluralCategory = "zero" | "one" | "two" | "few" | "many" | "other";

/** CLDR plural operands: n = absolute value, i = integer digits, v = visible fraction digit count, f = fraction digits. */
export interface PluralOperands {
  n: number;
  i: number;
  v: number;
  f: number;
}

/**
 * Plain (non-exponential) decimal string for a finite number, using the shortest round-trip
 * representation (`String(x)`), e.g. 1e21 → "1000000000000000000000", 1.5e-7 → "0.00000015".
 */
export function toPlainDecimal(x: number): string {
  const s = String(x);
  if (!/e/i.test(s)) return s;
  const [mantissa = "", expPart = "0"] = s.toLowerCase().split("e");
  const negative = mantissa.startsWith("-");
  const m = negative ? mantissa.slice(1) : mantissa;
  const [intPart = "", fracPart = ""] = m.split(".");
  const digits = intPart + fracPart;
  const point = intPart.length + Number(expPart);
  let out: string;
  if (point <= 0) out = `0.${"0".repeat(-point)}${digits}`;
  else if (point >= digits.length) out = digits + "0".repeat(point - digits.length);
  else out = `${digits.slice(0, point)}.${digits.slice(point)}`;
  return (negative ? "-" : "") + out;
}

export function pluralOperands(value: number): PluralOperands {
  const n = Math.abs(value);
  if (!Number.isFinite(n)) return { n, i: n, v: 0, f: 0 };
  const s = toPlainDecimal(n);
  const dot = s.indexOf(".");
  const intPart = dot === -1 ? s : s.slice(0, dot);
  const frac = dot === -1 ? "" : s.slice(dot + 1);
  return { n, i: Number(intPart), v: frac.length, f: frac ? Number(frac) : 0 };
}

const isExactMillions = (o: PluralOperands): boolean => o.v === 0 && o.i !== 0 && o.i % 1_000_000 === 0;

type Rule = (o: PluralOperands) => PluralCategory;

const oneIfIntegerOne: Rule = (o) => (o.i === 1 && o.v === 0 ? "one" : "other");
const onlyOther: Rule = () => "other";

const RULES: Record<Locale, Rule> = {
  en: oneIfIntegerOne,
  de: oneIfIntegerOne,
  it: (o) => (o.i === 1 && o.v === 0 ? "one" : isExactMillions(o) ? "many" : "other"),
  es: (o) => (o.n === 1 ? "one" : isExactMillions(o) ? "many" : "other"),
  // `pt` = Brazilian Portuguese rules (CLDR "pt"); pt-PT would be `i = 1 and v = 0`.
  pt: (o) => (o.i === 0 || o.i === 1 ? "one" : isExactMillions(o) ? "many" : "other"),
  fr: (o) => (o.i === 0 || o.i === 1 ? "one" : isExactMillions(o) ? "many" : "other"),
  ja: onlyOther,
  ko: onlyOther,
  "zh-Hans": onlyOther,
  "zh-Hant": onlyOther,
};

/** Plural category of `value` in `locale` (cardinal). NaN/Infinity → "other". */
export function pluralCategory(locale: Locale, value: number): PluralCategory {
  if (!Number.isFinite(value)) return "other";
  const rule = RULES[locale] ?? oneIfIntegerOne;
  return rule(pluralOperands(value));
}

/** Categories a translator may use for `locale` ("other" is always required). */
export const PLURAL_CATEGORIES: Record<Locale, readonly PluralCategory[]> = {
  en: ["one", "other"],
  de: ["one", "other"],
  it: ["one", "many", "other"],
  es: ["one", "many", "other"],
  pt: ["one", "many", "other"],
  fr: ["one", "many", "other"],
  ja: ["other"],
  ko: ["other"],
  "zh-Hans": ["other"],
  "zh-Hant": ["other"],
};
