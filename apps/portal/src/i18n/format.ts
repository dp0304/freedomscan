export type Params = Record<string, string | number>;

/** Index of the `}` matching the `{` at `open`, or -1. */
function matchBrace(src: string, open: number): number {
  let depth = 0;
  for (let i = open; i < src.length; i++) {
    if (src[i] === "{") depth++;
    else if (src[i] === "}" && --depth === 0) return i;
  }
  return -1;
}

/** `one {…} other {…} =0 {…}` → selector → text. */
function parseBranches(src: string): Map<string, string> {
  const out = new Map<string, string>();
  let i = 0;
  while (i < src.length) {
    while (i < src.length && /\s/.test(src[i]!)) i++;
    let sel = "";
    while (i < src.length && !/[\s{]/.test(src[i]!)) sel += src[i++];
    while (i < src.length && /\s/.test(src[i]!)) i++;
    if (src[i] !== "{") break;
    const end = matchBrace(src, i);
    if (end < 0) break;
    out.set(sel, src.slice(i + 1, end));
    i = end + 1;
  }
  return out;
}

/** `#` → the number, but only at this nesting level (not inside `{…}`). */
function replaceHash(text: string, n: number): string {
  let depth = 0;
  let out = "";
  for (const ch of text) {
    if (ch === "{") depth++;
    if (ch === "}") depth--;
    out += ch === "#" && depth === 0 ? String(n) : ch;
  }
  return out;
}

const pluralRules = new Map<string, Intl.PluralRules>();
function pluralCategory(locale: string, n: number): string {
  let pr = pluralRules.get(locale);
  if (!pr) {
    try {
      pr = new Intl.PluralRules(locale);
    } catch {
      pr = new Intl.PluralRules("en");
    }
    pluralRules.set(locale, pr);
  }
  return pr.select(n);
}

/**
 * ICU-lite formatter — the same subset @freedomscan/i18n documents: `{name}` and
 * `{count, plural, =0 {…} one {…} other {…}}` (branches may nest `{name}` and use `#`).
 * Used when the shared library is unavailable or does not render our catalog correctly.
 */
export function formatMessage(template: string, params: Params = {}, locale = "en"): string {
  let out = "";
  let i = 0;
  while (i < template.length) {
    const ch = template[i]!;
    if (ch !== "{") {
      out += ch;
      i++;
      continue;
    }
    const end = matchBrace(template, i);
    if (end < 0) {
      out += template.slice(i);
      break;
    }
    const inner = template.slice(i + 1, end);
    const plural = /^\s*([A-Za-z_]\w*)\s*,\s*plural\s*,([\s\S]*)$/.exec(inner);
    if (plural) {
      const n = Number(params[plural[1]!] ?? 0);
      const branches = parseBranches(plural[2]!);
      const text = branches.get(`=${n}`) ?? branches.get(pluralCategory(locale, n)) ?? branches.get("other") ?? "";
      out += formatMessage(replaceHash(text, n), params, locale);
    } else {
      const name = inner.trim();
      out += name in params ? String(params[name]) : `{${name}}`;
    }
    i = end + 1;
  }
  return out;
}
