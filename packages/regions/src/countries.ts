/**
 * Per-country defaults (§4.2): paper size, numeric date order, currency, default UI locale.
 * Letter: the US, Canada, Mexico, the Philippines and parts of Latin America; A4 elsewhere.
 * Date order follows common local usage for numeric dates (CLDR short date patterns).
 * Default locale is the best of our 10 UI locales (English where the local language isn't one).
 */
import type { DateFormat, Locale, PaperSize } from "@freedomscan/schema";
import type { CountryDefaults } from "./types.ts";

type Row = readonly [paper: PaperSize, date: DateFormat, currency: string, locale: Locale];

const L = "Letter";
const A = "A4";

export const COUNTRY_TABLE: Readonly<Record<string, Row>> = {
  // Americas
  US: [L, "MDY", "USD", "en"],
  CA: [L, "YMD", "CAD", "en"],
  MX: [L, "DMY", "MXN", "es"],
  PR: [L, "MDY", "USD", "es"],
  PH: [L, "MDY", "PHP", "en"],
  CL: [L, "DMY", "CLP", "es"],
  CO: [L, "DMY", "COP", "es"],
  VE: [L, "DMY", "VES", "es"],
  CR: [L, "DMY", "CRC", "es"],
  GT: [L, "DMY", "GTQ", "es"],
  DO: [L, "DMY", "DOP", "es"],
  BR: [A, "DMY", "BRL", "pt"],
  AR: [A, "DMY", "ARS", "es"],
  PE: [A, "DMY", "PEN", "es"],
  UY: [A, "DMY", "UYU", "es"],
  // Europe
  GB: [A, "DMY", "GBP", "en"],
  IE: [A, "DMY", "EUR", "en"],
  DE: [A, "DMY", "EUR", "de"],
  AT: [A, "DMY", "EUR", "de"],
  CH: [A, "DMY", "CHF", "de"],
  LI: [A, "DMY", "CHF", "de"],
  FR: [A, "DMY", "EUR", "fr"],
  BE: [A, "DMY", "EUR", "fr"],
  LU: [A, "DMY", "EUR", "fr"],
  MC: [A, "DMY", "EUR", "fr"],
  ES: [A, "DMY", "EUR", "es"],
  PT: [A, "DMY", "EUR", "pt"],
  IT: [A, "DMY", "EUR", "it"],
  SM: [A, "DMY", "EUR", "it"],
  NL: [A, "DMY", "EUR", "en"],
  GR: [A, "DMY", "EUR", "en"],
  PL: [A, "DMY", "PLN", "en"],
  CZ: [A, "DMY", "CZK", "en"],
  SK: [A, "DMY", "EUR", "en"],
  HU: [A, "YMD", "HUF", "en"],
  RO: [A, "DMY", "RON", "en"],
  BG: [A, "DMY", "EUR", "en"],
  HR: [A, "DMY", "EUR", "en"],
  SI: [A, "DMY", "EUR", "en"],
  SE: [A, "YMD", "SEK", "en"],
  NO: [A, "DMY", "NOK", "en"],
  DK: [A, "DMY", "DKK", "en"],
  FI: [A, "DMY", "EUR", "en"],
  IS: [A, "DMY", "ISK", "en"],
  EE: [A, "DMY", "EUR", "en"],
  LV: [A, "DMY", "EUR", "en"],
  LT: [A, "YMD", "EUR", "en"],
  MT: [A, "DMY", "EUR", "en"],
  CY: [A, "DMY", "EUR", "en"],
  UA: [A, "DMY", "UAH", "en"],
  TR: [A, "DMY", "TRY", "en"],
  // Asia-Pacific
  CN: [A, "YMD", "CNY", "zh-Hans"],
  TW: [A, "YMD", "TWD", "zh-Hant"],
  HK: [A, "DMY", "HKD", "zh-Hant"],
  MO: [A, "DMY", "MOP", "zh-Hant"],
  SG: [A, "DMY", "SGD", "en"],
  MY: [A, "DMY", "MYR", "en"],
  JP: [A, "YMD", "JPY", "ja"],
  KR: [A, "YMD", "KRW", "ko"],
  IN: [A, "DMY", "INR", "en"],
  ID: [A, "DMY", "IDR", "en"],
  TH: [A, "DMY", "THB", "en"],
  VN: [A, "DMY", "VND", "en"],
  AU: [A, "DMY", "AUD", "en"],
  NZ: [A, "DMY", "NZD", "en"],
  // Middle East & Africa
  AE: [A, "DMY", "AED", "en"],
  SA: [A, "DMY", "SAR", "en"],
  IL: [A, "DMY", "ILS", "en"],
  EG: [A, "DMY", "EGP", "en"],
  ZA: [A, "YMD", "ZAR", "en"],
  NG: [A, "DMY", "NGN", "en"],
  KE: [A, "DMY", "KES", "en"],
};

/** Non-ISO codes people (and some APIs) use. */
const ALIASES: Readonly<Record<string, string>> = { UK: "GB", EL: "GR" };

/**
 * "us", "US", "en-US", "zh_Hant_TW", "UK" → "US"/"US"/"US"/"TW"/"GB".
 * Returns "" when no two-letter region can be found.
 */
export function normalizeCountry(input: string): string {
  const parts = input.trim().split(/[-_]/);
  const region = parts.length === 1 ? parts[0] : parts.slice(1).find((p) => /^[A-Za-z]{2}$/.test(p));
  if (!region || !/^[A-Za-z]{2}$/.test(region)) return "";
  const code = region.toUpperCase();
  return ALIASES[code] ?? code;
}

const UNKNOWN: Row = [A, "YMD", "USD", "en"];

export function countryDefaults(country: string): CountryDefaults {
  const code = normalizeCountry(country);
  const [paper, dateFormat, currency, defaultLocale] = COUNTRY_TABLE[code] ?? UNKNOWN;
  return { country: code || country.trim().toUpperCase(), paper, dateFormat, currency, defaultLocale };
}

/**
 * Age below which a guardian must consent to an online service (GDPR Art. 8 as set by each
 * member state; UK GDPR 13; US COPPA 13; PIPL 14; Korea PIPA 14). Default 16 (GDPR default).
 * Legal review required before launch — national rules change.
 */
export const DIGITAL_CONSENT_AGES: Readonly<Record<string, number>> = {
  US: 13,
  GB: 13,
  BE: 13,
  DK: 13,
  EE: 13,
  FI: 13,
  LV: 13,
  MT: 13,
  PT: 13,
  SE: 13,
  NO: 13,
  IS: 13,
  AT: 14,
  BG: 14,
  CY: 14,
  ES: 14,
  IT: 14,
  LT: 14,
  CN: 14,
  KR: 14,
  CZ: 15,
  FR: 15,
  GR: 15,
  SI: 15,
  DE: 16,
  HR: 16,
  HU: 16,
  IE: 16,
  LU: 16,
  NL: 16,
  PL: 16,
  RO: 16,
  SK: 16,
  LI: 16,
};

export const DEFAULT_DIGITAL_CONSENT_AGE = 16;
