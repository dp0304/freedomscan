/** Dates: found in one language, checked and written in another. */
import { isEast, type Lang } from "./numbers.ts";

export interface Day {
  year?: number;
  month: number;
  day?: number;
}
/** Per month the ways to write it, the first is the full name. */
const MONTHS: Record<string, string> = {
  en: "January|Jan February|Feb March|Mar April|Apr May June|Jun July|Jul August|Aug September|Sept|Sep October|Oct November|Nov December|Dec",
  es: "enero|ene febrero|feb marzo|mar abril|abr mayo|may junio|jun julio|jul agosto|ago septiembre|setiembre|sept|sep octubre|oct noviembre|nov diciembre|dic",
  fr: "janvier|janv février|févr|fév mars avril|avr mai juin juillet|juil août septembre|sept octobre|oct novembre|nov décembre|déc",
  de: "Januar|Jan|Jänner Februar|Feb März|Mär April|Apr Mai Juni|Jun Juli|Jul August|Aug September|Sept|Sep Oktober|Okt November|Nov Dezember|Dez",
  it: "gennaio|gen febbraio|feb marzo|mar aprile|apr maggio|mag giugno|giu luglio|lug agosto|ago settembre|sett|set ottobre|ott novembre|nov dicembre|dic",
  pt: "janeiro|jan fevereiro|fev março|mar abril|abr maio|mai junho|jun julho|jul agosto|ago setembro|set outubro|out novembro|nov dezembro|dez",
};
const months = Object.fromEntries(Object.entries(MONTHS).map(([lang, all]) => [lang, all.split(" ")])) as Record<string, string[]>;
const anyMonth = Object.fromEntries(Object.entries(months).map(([lang, all]) => [lang, all.join("|")])) as Record<string, string>;
const monthOf = (name: string, lang: Lang): number => months[lang]!.findIndex((m) => m.split("|").some((x) => x.toLowerCase() === name.toLowerCase())) + 1;

/** Finds a month's name in a text, as a word. "May" and "may" are two words. */
export const monthIn = (month: number, lang: Lang): RegExp => new RegExp(`(?<!\\p{L})(?:${months[lang]![month - 1]!})(?!\\p{L})`, lang === "en" ? "u" : "iu");

export interface Found extends Day {
  at: number;
  end: number;
}
export function datesIn(text: string, lang: Lang): Found[] {
  const out: Found[] = [];
  const add = (re: RegExp, read: (m: RegExpExecArray) => Day | null): void => {
    for (const m of text.matchAll(re)) {
      const at = m.index;
      const end = at + m[0].length;
      const d = read(m);
      if (!d || d.month < 1 || d.month > 12 || (d.day ?? 1) < 1 || (d.day ?? 1) > 31 || out.some((o) => at < o.end && end > o.at)) continue;
      out.push({ ...d, at, end });
    }
  };
  const n = (s: string | undefined): number | undefined => (s ? Number(s) : undefined);
  const day = (year: string | undefined, month: number, d: string | undefined): Day => ({ month, ...(year ? { year: Number(year) } : {}), ...(d ? { day: Number(d) } : {}) });
  if (isEast(lang)) {
    // 11月, 11月分, 11月份, 11월분 are November; eleven months would be 11個月.
    add(/(?:(?<!\d)(\d{4}) ?[年년] ?)?(?<!\d)(\d{1,2}) ?[月월](?: ?(\d{1,2}) ?[日號号일]| ?[分份度분](?![\d鐘钟之]))?/gu, (m) => {
      // Who writes 3月內 may mean three months, and 1月2次 is how often.
      const open = !m[1] && !m[3] && /^ ?(?:[內内間间以]|\d+ ?[次回])/.test(text.slice(m.index + m[0].length));
      return open ? null : day(m[1], n(m[2])!, m[3]);
    });
  } else {
    const name = anyMonth[lang]!;
    const flags = lang === "en" ? "gu" : "giu";
    if (lang === "en") add(new RegExp(`(?<!\\p{L})(${name})\\.? (\\d{1,2})(?:st|nd|rd|th)?(?!\\d)(?:,? (\\d{4})(?!\\d))?`, flags), (m) => day(m[3], monthOf(m[1]!, lang), m[2]));
    add(new RegExp(`(?<!\\d)(\\d{1,2})(?:\\.|º|er|°|st|nd|rd|th)?,? (?:de |of |di )?(${name})(?!\\p{L})\\.?(?:,? (?:de |del )?(\\d{4})(?!\\d))?`, flags), (m) => day(m[3], monthOf(m[2]!, lang), m[1]));
    add(new RegExp(`(?<!\\p{L})(${name})\\.?,? (?:de |del )?(\\d{4})(?!\\d)`, flags), (m) => day(m[2], monthOf(m[1]!, lang), undefined));
  }
  add(/(?<![\d/.-])(\d{4})([-/.])(\d{1,2})\2(\d{1,2})(?![\d/-]|\.\d)/g, (m) => day(m[1], n(m[3])!, m[4]));
  // 14.05.2024 is the 14th wherever dates have dots.
  if (!isEast(lang) && lang !== "en") add(/(?<![\d/.-])(\d{1,2})\.(\d{1,2})\.(\d{4})(?!\d)/g, (m) => day(m[3], n(m[2])!, m[1]));
  // There is no 14th month in 14/03/2026. Where both could be one, only English leaves it open which of them is.
  add(/(?<![\d/.-])(\d{1,2})\/(\d{1,2})\/(\d{4})(?![\d/])/g, (m) => {
    const [a, b] = [Number(m[1]), Number(m[2])];
    if (a > 12 || a === b || (b <= 12 && !isEast(lang) && lang !== "en")) return day(m[3], b, String(a));
    return b > 12 ? day(m[3], a, String(b)) : null;
  });
  return out.sort((a, b) => a.at - b.at);
}

export function writeDay({ year, month, day }: Day, lang: Lang): string {
  if (lang === "zh" || lang === "ja") return `${year ? `${year}年` : ""}${month}月${day ? `${day}日` : ""}`;
  if (lang === "ko") return [year && `${year}년`, `${month}월`, day && `${day}일`].filter(Boolean).join(" ");
  const name = months[lang]![month - 1]!.split("|")[0]!;
  if (lang === "en") return `${name}${day ? ` ${day}` : ""}${year ? `${day ? "," : ""} ${year}` : ""}`;
  const of = lang === "es" || lang === "pt" ? " de " : " ";
  return [day && `${day}${lang === "de" ? "." : ""}`, name, year].filter(Boolean).join(lang === "de" ? " " : of);
}

const NUMERALS = "一二三四五六七八九十";
/** Months a text speaks of, with or without a day. */
export function monthsOf(text: string, lang: Lang): Set<number> {
  const all = new Set(datesIn(text, lang).map((d) => d.month));
  if (isEast(lang)) {
    for (const m of text.matchAll(/(?<!\d)(\d{1,2}) ?[月월]|(十[一二]?|[一二三四五六七八九])月/g)) all.add(m[1] ? Number(m[1]) : m[2]!.length === 2 ? 10 + NUMERALS.indexOf(m[2]![1]!) + 1 : NUMERALS.indexOf(m[2]!) + 1);
  } else for (let m = 1; m <= 12; m++) if (monthIn(m, lang).test(text)) all.add(m);
  // "03/05": nobody knows which of them is the month.
  for (const m of text.matchAll(/(?<!\d)(\d{1,2})[/.-](\d{1,2})(?!\d)/g)) [m[1], m[2]].forEach((x) => all.add(Number(x)));
  return all;
}
/** A month that comes from nowhere: "每月5日" is no 5th of January. */
export function invents(said: string, lang: Lang, known: ReadonlySet<number>): boolean {
  if (isEast(lang)) return [...said.matchAll(/(?<!\d)(\d{1,2}) ?[月월](?! ?[份內内間间])/g)].some((m) => Number(m[1]) <= 12 && !known.has(Number(m[1])));
  return months[lang]!.some((name, i) => !known.has(i + 1) && (lang === "en" && /^Ma(?:rch|y)/.test(name) ? new RegExp(`(?:\\b(?:in|of|by|from|until|since) |\\d(?:st|nd|rd|th)? )(?:${name})(?!\\p{L})|(?<!\\p{L})(?:${name}) \\d`, "u") : new RegExp(`(?<!\\p{L})${name.split("|")[0]!}(?!\\p{L})`, "u")).test(said));
}

/** In a language that writes months as numbers: "3月5日" stands in the text. */
export const dayIn = ({ month, day }: Day, lang: Lang): RegExp => {
  const [m, d] = lang === "ko" ? ["월", "일"] : ["月", "[日號号]"];
  return new RegExp(`(?<!\\d)0?${month} ?${m}${day ? ` ?0?${day} ?${d}` : ""}`);
};
