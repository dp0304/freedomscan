/**
 * Dates as they are written: every notation taken apart, so that a wrong one can be reported and a
 * new date can be written the same way. Complements `util/dates.ts`, which only returns valid dates.
 */
import type { Locale, RegionCode } from "@freedomscan/schema";
import { dateOrderFor, daysInMonth, expandTwoDigitYear, isValidYmd, toIso, type DateOrder } from "../util/dates.ts";
import { fold1to1, toHalfWidth } from "../util/text.ts";
import { parseHanNumber } from "./amount-words.ts";
import { each } from "./pages.ts";

export type Lang = "en" | "es" | "pt" | "fr" | "de" | "it";

/** Full and short month names; the first short form is the one written. */
const MONTHS: Record<Lang, [full: string, ...short: string[]][]> = {
  en: [["January", "Jan"], ["February", "Feb"], ["March", "Mar"], ["April", "Apr"], ["May"], ["June", "Jun"], ["July", "Jul"], ["August", "Aug"], ["September", "Sep", "Sept"], ["October", "Oct"], ["November", "Nov"], ["December", "Dec"]],
  es: [["enero", "ene"], ["febrero", "feb"], ["marzo", "mar"], ["abril", "abr"], ["mayo", "may"], ["junio", "jun"], ["julio", "jul"], ["agosto", "ago"], ["septiembre", "sep", "sept", "setiembre"], ["octubre", "oct"], ["noviembre", "nov"], ["diciembre", "dic"]],
  pt: [["janeiro", "jan"], ["fevereiro", "fev"], ["março", "mar"], ["abril", "abr"], ["maio", "mai"], ["junho", "jun"], ["julho", "jul"], ["agosto", "ago"], ["setembro", "set"], ["outubro", "out"], ["novembro", "nov"], ["dezembro", "dez"]],
  fr: [["janvier", "janv", "jan"], ["février", "févr", "fév"], ["mars"], ["avril", "avr"], ["mai"], ["juin"], ["juillet", "juil"], ["août"], ["septembre", "sept"], ["octobre", "oct"], ["novembre", "nov"], ["décembre", "déc"]],
  de: [["Januar", "Jan", "Jänner"], ["Februar", "Feb"], ["März", "Mär", "Mrz"], ["April", "Apr"], ["Mai"], ["Juni", "Jun"], ["Juli", "Jul"], ["August", "Aug"], ["September", "Sep", "Sept"], ["Oktober", "Okt"], ["November", "Nov"], ["Dezember", "Dez"]],
  it: [["gennaio", "gen"], ["febbraio", "feb"], ["marzo", "mar"], ["aprile", "apr"], ["maggio", "mag"], ["giugno", "giu"], ["luglio", "lug"], ["agosto", "ago"], ["settembre", "set", "sett"], ["ottobre", "ott"], ["novembre", "nov"], ["dicembre", "dic"]],
};
const WEEKDAYS: Record<Lang, [full: string, ...short: string[]][]> = {
  en: [["Sunday", "Sun"], ["Monday", "Mon"], ["Tuesday", "Tue", "Tues"], ["Wednesday", "Wed"], ["Thursday", "Thu", "Thur", "Thurs"], ["Friday", "Fri"], ["Saturday", "Sat"]],
  es: [["domingo", "dom"], ["lunes", "lun"], ["martes", "mar"], ["miércoles", "mié"], ["jueves", "jue"], ["viernes", "vie"], ["sábado", "sáb"]],
  pt: [["domingo", "dom"], ["segunda-feira", "seg", "segunda"], ["terça-feira", "ter", "terça"], ["quarta-feira", "qua", "quarta"], ["quinta-feira", "qui", "quinta"], ["sexta-feira", "sex", "sexta"], ["sábado", "sáb"]],
  fr: [["dimanche", "dim"], ["lundi", "lun"], ["mardi", "mar"], ["mercredi", "mer"], ["jeudi", "jeu"], ["vendredi", "ven"], ["samedi", "sam"]],
  de: [["Sonntag", "So"], ["Montag", "Mo"], ["Dienstag", "Di"], ["Mittwoch", "Mi"], ["Donnerstag", "Do"], ["Freitag", "Fr"], ["Samstag", "Sa", "Sonnabend"]],
  it: [["domenica", "dom"], ["lunedì", "lun"], ["martedì", "mar"], ["mercoledì", "mer"], ["giovedì", "gio"], ["venerdì", "ven"], ["sabato", "sab"]],
};

const fold = (s: string): string => fold1to1(s);
const monthTable = new Map<string, { m: number; lang: Lang; short: boolean }[]>();
for (const lang of Object.keys(MONTHS) as Lang[]) {
  MONTHS[lang].forEach((names, i) =>
    names.forEach((n, k) => {
      const key = fold(n);
      monthTable.set(key, [...(monthTable.get(key) ?? []), { m: i + 1, lang, short: k > 0 && n !== "Jänner" && n !== "setiembre" }]);
    }),
  );
}
const MONTH_ALT = [...monthTable.keys()].sort((a, b) => b.length - a.length).join("|");

export type DateFormat =
  | "iso"
  | "ymd_slash"
  | "ymd_dot"
  | "ymd_cjk"
  | "ymd_korean"
  | "ymd_han"
  | "roc_cjk"
  | "roc_slash"
  | "roc_dot"
  | "roc_dash"
  | "roc_han"
  | "era"
  | "dmy_slash"
  | "dmy_dot"
  | "dmy_dash"
  | "mdy_slash"
  | "mdy_dot"
  | "mdy_dash"
  | "dmy_name"
  | "mdy_name";

/** One written part: where it is and what it says. */
interface Part {
  s: number;
  e: number;
}

export interface WrittenDate {
  start: number;
  end: number;
  text: string;
  format: DateFormat;
  y: number;
  m: number;
  d: number;
  /** YYYY-MM-DD, or null when there is no such day. */
  iso: string | null;
  /** Day and month could be the other way round. */
  ambiguous?: boolean;
  /** Offsets of year, month and day inside `text`. */
  parts: { y: Part; m: Part; d: Part };
  /** Written year = y − base (1911 for 民國, 2018 for 令和). */
  base: number;
  yearDigits: number;
  lang?: Lang;
}

export interface CalendarOptions {
  locale?: Locale;
  region?: RegionCode;
  now?: Date;
  /** Read 115/03/14 as a 民國 date. Default: when the text is Traditional Chinese or says 民國. */
  roc?: boolean;
}

const DOT_DATES = new Set<string>(["de", "fr", "it", "es", "pt"]);
const HAN = "零〇○一二兩三四五六七八九十廿卅百";
const ERAS: Record<string, number> = { 令和: 2018, 平成: 1988, 昭和: 1925, R: 2018, H: 1988, S: 1925 };

function hanValue(s: string): number | null {
  if (/^[〇零○一二三四五六七八九]{2,4}$/.test(s)) return Number([...s].map((c) => ("〇零○".includes(c) ? "0" : String("一二三四五六七八九".indexOf(c) + 1))).join(""));
  return parseHanNumber(s.replace(/廿/g, "二十").replace(/卅/g, "三十"));
}

/** Every date in `text`, also impossible ones (2026-02-30). Longer readings win over shorter ones. */
export function findWrittenDates(text: string, opts: CalendarOptions = {}): WrittenDate[] {
  const h = toHalfWidth(text);
  const f = fold(h);
  const now = opts.now ?? new Date();
  const roc = opts.roc ?? (opts.locale === "zh-Hant" || /民[國国]/.test(text));
  const order: DateOrder = dateOrderFor(opts.region, opts.locale);
  const out: (WrittenDate & { rank: number })[] = [];
  const digit = (i: number): boolean => h[i] !== undefined && h[i]! >= "0" && h[i]! <= "9";
  /** Offsets of the groups of `m`, relative to the match. */
  const locate = (m: RegExpExecArray, groups: number[]): Part[] => {
    let from = 0;
    return groups.map((g) => {
      const s = m[0].indexOf(m[g]!, from);
      from = s + m[g]!.length;
      return { s, e: from };
    });
  };
  const add = (m: RegExpExecArray, format: DateFormat, y: number, mo: number, d: number, parts: WrittenDate["parts"], rank: number, extra: Partial<WrittenDate> = {}): void => {
    if (y < 1800 || y > 2299 || mo > 99 || d > 99) return;
    const text0 = text.slice(m.index, m.index + m[0].length).trimEnd();
    out.push({ start: m.index, end: m.index + text0.length, text: text0, format, y, m: mo, d, iso: isValidYmd(y, mo, d) ? toIso(y, mo, d) : null, parts, base: 0, yearDigits: 4, rank, ...extra });
  };

  each(/(\d{4})\s*([-/.])\s*(\d{1,2})\s*\2\s*(\d{1,2})(?!\d)/g, h, (m) => {
    if (digit(m.index - 1) || (/[-/.]/.test(h[m.index - 1] ?? "") && digit(m.index - 2))) return;
    const [y, mo, d] = locate(m, [1, 3, 4]);
    add(m, m[2] === "-" ? "iso" : m[2] === "/" ? "ymd_slash" : "ymd_dot", +m[1]!, +m[3]!, +m[4]!, { y: y!, m: mo!, d: d! }, 1);
  });
  each(/(\d{4})\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*[日号號]/g, h, (m) => {
    if (digit(m.index - 1)) return;
    const [y, mo, d] = locate(m, [1, 2, 3]);
    add(m, "ymd_cjk", +m[1]!, +m[2]!, +m[3]!, { y: y!, m: mo!, d: d! }, 0);
  });
  each(/(\d{4})\s*년\s*(\d{1,2})\s*월\s*(\d{1,2})\s*일/g, h, (m) => {
    if (digit(m.index - 1)) return;
    const [y, mo, d] = locate(m, [1, 2, 3]);
    add(m, "ymd_korean", +m[1]!, +m[2]!, +m[3]!, { y: y!, m: mo!, d: d! }, 0);
  });
  each(/((?:中華)?民[國国]\s*)?(\d{2,3})\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日/g, h, (m) => {
    if (digit(m.index - 1) || (!m[1] && m[2]!.length < 3)) return;
    const from = m[1]?.length ?? 0;
    const [y, mo, d] = locate(m, [2, 3, 4]);
    add(m, "roc_cjk", 1911 + +m[2]!, +m[3]!, +m[4]!, { y: { s: Math.max(from, y!.s), e: y!.e }, m: mo!, d: d! }, 0, { base: 1911, yearDigits: m[2]!.length });
  });
  if (roc) {
    each(/(\d{2,3})\s*([-/.])\s*(\d{1,2})\s*\2\s*(\d{1,2})(?!\d)/g, h, (m) => {
      const r = +m[1]!;
      if (digit(m.index - 1) || r < 60 || r > 199 || (/[-/.]/.test(h[m.index - 1] ?? "") && digit(m.index - 2))) return;
      const [y, mo, d] = locate(m, [1, 3, 4]);
      add(m, m[2] === "-" ? "roc_dash" : m[2] === "/" ? "roc_slash" : "roc_dot", 1911 + r, +m[3]!, +m[4]!, { y: y!, m: mo!, d: d! }, 2, { base: 1911, yearDigits: m[1]!.length });
    });
  }
  each(new RegExp(`((?:中華)?民[國国]\\s*)?([${HAN}]{2,6})年([${HAN}]{1,3})月([${HAN}]{1,3})日`, "g"), text, (m) => {
    const [y, mo, d] = [m[2]!, m[3]!, m[4]!].map(hanValue);
    if (y == null || mo == null || d == null) return;
    const [ys, ms, ds] = locate(m, [2, 3, 4]);
    const base = m[1] || y < 1000 ? 1911 : 0;
    add(m, base ? "roc_han" : "ymd_han", base + y, mo, d, { y: ys!, m: ms!, d: ds! }, 0, { base });
  });
  each(/(令和|平成|昭和|[RHS])\s*(\d{1,2}|元)\s*([年./-])\s*(\d{1,2})\s*[月./-]\s*(\d{1,2})\s*日?/g, h, (m) => {
    if (/[A-Za-z]/.test(h[m.index - 1] ?? "") || digit(m.index + m[0].length)) return;
    const base = ERAS[m[1]!]!;
    const [y, , mo, d] = locate(m, [2, 3, 4, 5]);
    add(m, "era", base + (m[2] === "元" ? 1 : +m[2]!), +m[4]!, +m[5]!, { y: y!, m: mo!, d: d! }, 0, { base, yearDigits: 0 });
  });
  each(/(\d{1,2})\s*([-/.])\s*(\d{1,2})\s*\2\s*(\d{4}|\d{2})(?!\d)/g, h, (m) => {
    if (digit(m.index - 1) || (/[-/.]/.test(h[m.index - 1] ?? "") && digit(m.index - 2)) || (/[-/.]/.test(h[m.index + m[0].length] ?? "") && digit(m.index + m[0].length + 1))) return;
    const [a, b] = [+m[1]!, +m[3]!];
    const short = m[4]!.length === 2;
    // "12.5.30" is a version number unless people write their dates like that.
    if (short && m[2] === "." && !DOT_DATES.has(opts.locale ?? "")) return;
    if (short && order === "YMD" && isValidYmd(expandTwoDigitYear(a, now), b, +m[4]!) && expandTwoDigitYear(a, now) <= now.getUTCFullYear() + 15) {
      // 26/03/14 in Chinese, Japanese and Korean documents.
      const [py, pm, pd] = locate(m, [1, 3, 4]);
      add(m, m[2] === "/" ? "ymd_slash" : "ymd_dot", expandTwoDigitYear(a, now), b, +m[4]!, { y: py!, m: pm!, d: pd! }, 4, { yearDigits: 2, ambiguous: true });
      return;
    }
    const y = short ? expandTwoDigitYear(+m[4]!, now) : +m[4]!;
    const mdy = a > 12 ? false : b > 12 ? true : order === "MDY";
    const [p1, p2, py] = locate(m, [1, 3, 4]);
    const sep = m[2] === "-" ? "dash" : m[2] === "/" ? "slash" : "dot";
    add(m, `${mdy ? "mdy" : "dmy"}_${sep}`, y, mdy ? a : b, mdy ? b : a, { y: py!, m: mdy ? p1! : p2!, d: mdy ? p2! : p1! }, short ? 4 : 3, { yearDigits: m[4]!.length, ...(a !== b && a <= 12 && b <= 12 ? { ambiguous: true } : {}) });
  });
  const pickLang = (name: string, around: string): { m: number; lang: Lang } => {
    const c = monthTable.get(name)!;
    if (c.length === 1) return c[0]!;
    // "mar", "abr", "de": the words around decide, then the language of the app.
    const byWords = /\bde\b|\bdel\b/.test(around) ? c.find((x) => x.lang === "es" || x.lang === "pt") : undefined;
    return c.find((x) => x.lang === opts.locale) ?? byWords ?? c.find((x) => x.lang === "en") ?? c[0]!;
  };
  each(new RegExp(`(\\d{1,2})(?:st|nd|rd|th|er|º|°)?\\.?\\s*(?:de\\s+|-|/)?\\s*(${MONTH_ALT})\\.?(?![a-z])\\s*,?\\s*(?:de\\s+|del\\s+|-|/)?\\s*(\\d{4}|\\d{2})(?!\\d)`, "g"), f, (m) => {
    if (digit(m.index - 1)) return;
    const { m: mo, lang } = pickLang(m[2]!, m[0]);
    const [d, ms, y] = locate(m, [1, 2, 3]);
    add(m, "dmy_name", m[3]!.length === 2 ? expandTwoDigitYear(+m[3]!, now) : +m[3]!, mo, +m[1]!, { y: y!, m: ms!, d: d! }, 0, { lang, yearDigits: m[3]!.length });
  });
  each(new RegExp(`(${MONTH_ALT})\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?\\s*,?\\s+(\\d{4})(?!\\d)`, "g"), f, (m) => {
    if (/[a-z]/.test(f[m.index - 1] ?? "")) return;
    const { m: mo, lang } = pickLang(m[1]!, m[0]);
    const [ms, d, y] = locate(m, [1, 2, 3]);
    add(m, "mdy_name", +m[3]!, mo, +m[2]!, { y: y!, m: ms!, d: d! }, 0, { lang });
  });

  out.sort((a, b) => b.end - b.start - (a.end - a.start) || a.rank - b.rank || a.start - b.start);
  const taken: (WrittenDate & { rank: number })[] = [];
  for (const x of out) if (!taken.some((t) => x.start < t.end && t.start < x.end)) taken.push(x);
  return taken.sort((a, b) => a.start - b.start).map(({ rank: _, ...x }) => x);
}

const HAN_DIGITS = "〇一二三四五六七八九";
function hanNumber(n: number, digits: boolean, zero = "〇"): string {
  if (digits) return [...String(n)].map((c) => (c === "0" ? zero : HAN_DIGITS[+c]!)).join("");
  const [h, t, o] = [Math.floor(n / 100), Math.floor(n / 10) % 10, n % 10];
  return (h ? `${HAN_DIGITS[h]}百${t === 0 && o ? "零" : ""}` : "") + (t ? `${t > 1 || h ? HAN_DIGITS[t]! : ""}十` : "") + (o ? HAN_DIGITS[o]! : "");
}

/** Letters in the case of `like`. */
export function caseLike(s: string, like: string): string {
  const letters = like.replace(/[^A-Za-zÀ-ɏ]/g, "");
  if (letters.length > 1 && letters === letters.toUpperCase()) return s.toUpperCase();
  if (letters && letters[0] === letters[0]!.toLowerCase()) return s.toLowerCase();
  return s[0]!.toUpperCase() + s.slice(1);
}

/**
 * Another date in the same notation: calendar, order, separators, spaces, leading zeros, month name
 * in the same language and length. `padded`: write 03 where the original does not show it.
 */
export function writeDateLike(iso: string, like: WrittenDate, padded = false): string {
  const [y, m, d] = iso.split("-").map(Number) as [number, number, number];
  const raw = like.text;
  const cut = (p: Part): string => raw.slice(p.s, p.e);
  const pad = padded || like.format === "iso" || /^0\d/.test(toHalfWidth(cut(like.parts.d))) || (!like.lang && /^0\d/.test(toHalfWidth(cut(like.parts.m))));
  const num = (n: number, was: string): string => {
    const s = pad ? String(n).padStart(2, "0") : String(n);
    // Full-width digits stay full-width.
    return /[０-９]/.test(was) ? [...s].map((c) => String.fromCharCode(c.charCodeAt(0) + 0xfee0)).join("") : s;
  };
  const written = y - like.base;
  let year: string;
  if (like.format === "era") {
    // 平成 and 昭和 are over: a new date gets its own era.
    year = written === 1 && cut(like.parts.y) === "元" ? "元" : String(written);
  } else if (like.format === "ymd_han") year = hanNumber(y, true, /零/.test(cut(like.parts.y)) ? "零" : "〇");
  else if (like.format === "roc_han") year = hanNumber(written, /^[〇零一二三四五六七八九]+$/.test(cut(like.parts.y)));
  else if (like.yearDigits === 2 && like.base === 0) year = String(y % 100).padStart(2, "0");
  else year = String(written);
  if (/[０-９]/.test(cut(like.parts.y))) year = [...year].map((c) => String.fromCharCode(c.charCodeAt(0) + 0xfee0)).join("");

  let month: string;
  let day: string;
  if (like.lang) {
    const names = MONTHS[like.lang];
    const was = cut(like.parts.m);
    const now = names[like.m - 1]!;
    // "May" is both: a new date takes the full name.
    const short = fold(was) !== fold(now[0]) || (now.length > 1 && fold(was) !== fold(now[0]));
    const next = names[m - 1]!;
    month = caseLike(short ? (next[1] ?? next[0]) : next[0], was);
    day = num(d, cut(like.parts.d));
  } else if (like.format === "ymd_han" || like.format === "roc_han") {
    month = hanNumber(m, false);
    day = hanNumber(d, false);
  } else {
    month = num(m, cut(like.parts.m));
    day = num(d, cut(like.parts.d));
  }

  const parts = [
    { p: like.parts.y, s: year },
    { p: like.parts.m, s: month },
    { p: like.parts.d, s: day },
  ].sort((a, b) => a.p.s - b.p.s);
  let out = "";
  let at = 0;
  for (const { p, s } of parts) {
    out += raw.slice(at, p.s) + s;
    at = p.e;
  }
  out += raw.slice(at);
  // 14th → 15th, 1st; "1er" exists only for the first.
  if (like.format === "dmy_name" || like.format === "mdy_name") {
    out = out.replace(/(\d{1,2})(st|nd|rd|th)\b/i, (_, n: string, sfx: string) => caseLike(n + ordinal(+n), sfx).replace(/^\d+/, n));
    if (like.lang === "fr") out = out.replace(/^(\d{1,2})er\b/, (_, n: string) => (+n === 1 ? "1er" : n)).replace(/^1(?=\s)/, "1er");
  }
  if (like.format === "era" && (written < 1 || y > 2019)) {
    const era = y > 2019 || (y === 2019 && m >= 5) ? ["令和", "R", 2018] : y >= 1989 ? ["平成", "H", 1988] : ["昭和", "S", 1925];
    const name = /^[RHS]/.test(raw) ? era[1] : era[0];
    out = out.replace(/^(令和|平成|昭和|[RHS])(\s*)(元|-?\d+)/, (_, __, sp: string) => `${name}${sp}${y - (era[2] as number)}`);
  }
  return out;
}

const ordinal = (n: number): string => (n % 100 >= 11 && n % 100 <= 13 ? "th" : n % 10 === 1 ? "st" : n % 10 === 2 ? "nd" : n % 10 === 3 ? "rd" : "th");

// ---------------------------------------------------------------------------------------------
// Weekdays
// ---------------------------------------------------------------------------------------------

export interface WrittenWeekday {
  start: number;
  end: number;
  text: string;
  /** 0 = Sunday */
  day: number;
  /** The same notation for another day. */
  write: (day: number) => string;
}

const CJK_DAY = "日一二三四五六";
const JA_DAY = "日月火水木金土";
const KO_DAY = "일월화수목금토";

/** The weekday right after (or, with letters, right before) a date. */
export function weekdayNear(text: string, start: number, end: number): WrittenWeekday | null {
  const after = text.slice(end, end + 24);
  let m = /^(\s*[,，、]?\s*[(（\[【]?\s*)(星期|禮拜|礼拜|週|周)([日天一二三四五六])/.exec(after);
  if (m) {
    const at = end + m[1]!.length;
    const day = m[3] === "天" ? 0 : CJK_DAY.indexOf(m[3]!);
    return { start: at, end: at + m[2]!.length + 1, text: m[2]! + m[3]!, day, write: (d) => m![2]! + (d === 0 && m![3] === "天" ? "天" : CJK_DAY[d]!) };
  }
  m = /^(\s*[(（]\s*)([日一二三四五六月火水木金土일월화수목금토])(\s*(?:曜日?|요일)?\s*[)）])/.exec(after) ?? /^(\s*)([月火水木金土日])(曜日)/.exec(after) ?? /^(\s*)([일월화수목금토])(요일)/.exec(after);
  if (m) {
    const at = end + m[1]!.length;
    const c = m[2]!;
    const set = KO_DAY.includes(c) ? KO_DAY : CJK_DAY.includes(c) && !(c === "日" && /[ぁ-ん]/.test(text)) ? CJK_DAY : JA_DAY;
    return { start: at, end: at + 1, text: c, day: set.indexOf(c), write: (d) => set[d]! };
  }
  // Letters: before the date ("Tuesday, 22 December 2026", "mardi 22 décembre") or after it in brackets.
  const before = text.slice(Math.max(0, start - 24), start);
  const word = /([A-Za-zÀ-ɏ]+(?:-feira)?)\.?\s*,?\s*(?:(?:den|the|el|le|il)\s+)?$/.exec(before);
  // After a comma only a full name, and not when it opens the next date: "14/3/2026, Tuesday, 22 …".
  const behind = /^\s*,?\s*[(\[]\s*([A-Za-zÀ-ɏ]+(?:-feira)?)\.?\s*[)\]]/.exec(after) ?? /^\s*,\s*([A-Za-zÀ-ɏ]{4,}(?:-feira)?)(?![A-Za-zÀ-ɏ-]|\.?\s*,?\s*(?:\d|[A-Za-zÀ-ɏ]+\s+\d))/.exec(after);
  for (const [x, base] of [[word, start - before.length], [behind, end]] as const) {
    if (!x) continue;
    const key = fold(x[1]!);
    for (const lang of Object.keys(WEEKDAYS) as Lang[]) {
      const day = WEEKDAYS[lang].findIndex((names) => names.some((n) => fold(n) === key));
      // "mar", "Do", "So" are also other words: short names only count with a capital or a dot.
      if (day < 0 || (x[1]!.length < 3 && x !== behind && !/^[A-Z][a-z]$/.test(x[1]!))) continue;
      const at = base + x.index + x[0].indexOf(x[1]!);
      const k = WEEKDAYS[lang][day]!.findIndex((n) => fold(n) === key);
      return { start: at, end: at + x[1]!.length, text: x[1]!, day, write: (d) => caseLike(WEEKDAYS[lang][d]![k > 0 ? 1 : 0]!, x[1]!) };
    }
  }
  return null;
}

/** 0 = Sunday. */
export function weekdayOf(iso: string): number {
  return new Date(`${iso}T00:00:00Z`).getUTCDay();
}

/** Days that may have been meant by an impossible date. */
export function nearestDates(y: number, m: number, d: number): string[] {
  if (m >= 1 && m <= 12) {
    const last = daysInMonth(y, m);
    if (d === 0) return [toIso(y, m, 1)];
    if (d <= last) return [toIso(y, m, d)];
    const out = [toIso(y, m, last)];
    if (d <= 31) out.push(m === 12 ? toIso(y + 1, 1, 1) : toIso(y, m + 1, 1));
    // 41 → 14 is not guessed; 32 → 23 neither.
    return out;
  }
  // Day and month swapped: 2026/14/3.
  return m <= 31 && d >= 1 && d <= 12 && isValidYmd(y, d, m) ? [toIso(y, d, m)] : [];
}
