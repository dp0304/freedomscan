import type { Locale } from "@freedomscan/schema";

export type Messages = Record<string, string>;
export type Params = Record<string, string | number>;

/**
 * ICU-lite formatter (same feature set as @freedomscan/i18n's contract):
 *  - `{name}` interpolation
 *  - `{count, plural, =0 {…} one {…} other {…}}` with `#` → the number
 *  - `{kind, select, a {…} other {…}}`
 * Used directly when the shared library is not implemented yet, and always for app strings
 * the shared catalog does not have.
 */
export function formatMessage(message: string, params: Params | undefined, locale: Locale): string {
  if (!params && !message.includes("{")) return message;
  let out = "";
  let i = 0;
  while (i < message.length) {
    const ch = message[i]!;
    if (ch !== "{") {
      out += ch;
      i += 1;
      continue;
    }
    const end = matchBrace(message, i);
    if (end < 0) {
      out += message.slice(i);
      break;
    }
    out += formatArgument(message.slice(i + 1, end), params ?? {}, locale);
    i = end + 1;
  }
  return out;
}

function matchBrace(s: string, start: number): number {
  let depth = 0;
  for (let i = start; i < s.length; i++) {
    if (s[i] === "{") depth++;
    else if (s[i] === "}") {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

const pluralRulesCache = new Map<string, Intl.PluralRules>();
function pluralCategory(n: number, locale: Locale): Intl.LDMLPluralRule {
  let rules = pluralRulesCache.get(locale);
  if (!rules) {
    rules = new Intl.PluralRules(locale);
    pluralRulesCache.set(locale, rules);
  }
  return rules.select(n);
}

function parseOptions(body: string): Map<string, string> {
  const options = new Map<string, string>();
  let i = 0;
  while (i < body.length) {
    while (i < body.length && /\s/.test(body[i]!)) i++;
    let key = "";
    while (i < body.length && body[i] !== "{" && !/\s/.test(body[i]!)) key += body[i++];
    while (i < body.length && /\s/.test(body[i]!)) i++;
    if (body[i] !== "{") break;
    const end = matchBrace(body, i);
    if (end < 0) break;
    options.set(key, body.slice(i + 1, end));
    i = end + 1;
  }
  return options;
}

function formatArgument(arg: string, params: Params, locale: Locale): string {
  const firstComma = arg.indexOf(",");
  if (firstComma < 0) {
    const name = arg.trim();
    const v = params[name];
    return v === undefined ? `{${name}}` : typeof v === "number" ? v.toLocaleString(locale) : v;
  }
  const name = arg.slice(0, firstComma).trim();
  const rest = arg.slice(firstComma + 1);
  const secondComma = rest.indexOf(",");
  const kind = (secondComma < 0 ? rest : rest.slice(0, secondComma)).trim();
  const body = secondComma < 0 ? "" : rest.slice(secondComma + 1);
  const value = params[name];
  const options = parseOptions(body);
  if (kind === "plural") {
    const n = typeof value === "number" ? value : Number(value ?? 0);
    const exact = options.get(`=${n}`);
    const chosen = exact ?? options.get(pluralCategory(n, locale)) ?? options.get("other") ?? "";
    return formatMessage(chosen.replace(/#/g, n.toLocaleString(locale)), params, locale);
  }
  if (kind === "select") {
    const chosen = options.get(String(value)) ?? options.get("other") ?? "";
    return formatMessage(chosen, params, locale);
  }
  return value === undefined ? "" : String(value);
}

export interface SimpleTranslator {
  readonly locale: Locale;
  t(key: string, params?: Params): string;
  has(key: string): boolean;
}

/** Fallback chain: locale catalog → en catalog → key. */
export function createLocalTranslator(locale: Locale, catalogs: Partial<Record<Locale, Messages>>): SimpleTranslator {
  const primary = catalogs[locale] ?? {};
  const en = catalogs.en ?? {};
  return {
    locale,
    has: (key) => key in primary || key in en,
    t: (key, params) => {
      const msg = primary[key] ?? en[key];
      return msg === undefined ? key : formatMessage(msg, params, locale);
    },
  };
}
