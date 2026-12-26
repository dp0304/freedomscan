/**
 * What must not change in a sentence: sums, dates, measures, numbers. They are found before it is
 * translated, looked for afterwards, and written in from outside when the network got them wrong.
 */
import { datesIn, dayIn, monthIn, writeDay, type Day } from "./dates.ts";
import { enWords, isEast, readAmount, wordFor, writeAmount, type Lang } from "./numbers.ts";
import { measureAfter, measureOf, moneyAfter, moneyBefore, withMeasure, withMoney, type Money } from "./units.ts";

export interface Fact {
  /** Place in the sentence. */
  at: number;
  end: number;
  /** Strings with digits: every one of a list has to stand in the translation, for one of the lists. */
  forms: string[][];
  money?: Money;
  measure?: string;
  date?: Day;
  /** Words that say the same. */
  words?: RegExp;
  /** Before or after noon. */
  half?: "am" | "pm";
  /** A clock that doesn't say it: nor does the translation, unless its neighbour does ("下午1:15至2:45"). */
  bare?: "alone" | "beside";
  /** How it is written in the other language. */
  say: string;
  /** Need not be there: the "1" of "1日2回" is "a day". */
  loose?: boolean;
}

/** Counted things may be written as words ("two tablets"), measures and money not. */
const COUNTS = new Set(["time", "night", "tablet", "minute", "hour", "day", "week", "month", "year", "person", "piece", "page"]);

/** Behind the hour and the minutes of a clock; "1小時15" and "3分30秒" are durations. */
const HOUR: Partial<Record<Lang, RegExp>> = { zh: /^ ?(?:[點点]|[時时](?!間|间))/, ja: /^ ?時(?!間)/, ko: /^ ?시(?!간)/ };
const MINUTE: Partial<Record<Lang, RegExp>> = { zh: /^ ?分?(?!鐘|钟|\d)/, ja: /^ ?分(?!間)/, ko: /^ ?분(?!간)/ };
const HALF_HOUR = /half an hour|half-hour|半個?小時|半个?小时|半時間/i;
const NUMBER = /\d+(?:[.,:/-]\d+)*/g;

const MIDNIGHT = /midnight|午夜|深夜|半夜|零[點点時时]|자정|medianoche|minuit|Mitternacht|mezzanotte|meia-noite/iu;
const EARLY = "上午|早上|凌晨|清晨|早晨|午前|오전|새벽|아침";
const LATE = "下午|晚上|晚間|晚间|傍晚|中午|午後|午后|夜晚|(?<![深半])夜|正午|오후|저녁|밤";
/** "p.m." behind a time, "下午" in front of it. */
function halfOf(text: string, at: number, end: number, lang: Lang): { half: "am" | "pm"; at: number; end: number } | null {
  const [before, after] = [text.slice(0, at), text.slice(end)];
  if (isEast(lang)) {
    const m = new RegExp(`(?:(${EARLY})|(${LATE})) ?$`).exec(before);
    return m && { half: m[1] ? "am" : "pm", at: at - m[0].length, end };
  }
  const m = /^ ?(a|p)\.? ?m(?:\.|(?![\p{L}]))/iu.exec(after);
  return m && { half: m[1]!.toLowerCase() === "a" ? "am" : "pm", at, end: end + m[0].length };
}
/** "晚上10:00", "10:00 p.m.", "22:00". */
function clock(time: string, half: "am" | "pm", to: Lang): string {
  const [h, m] = time.split(":") as [string, string?];
  const hour = Number(h);
  const minutes = m ?? "00";
  if (to === "en") return `${hour}:${minutes} ${half === "am" ? "a.m." : "p.m."}`;
  if (to === "zh") return `${half === "am" ? (hour === 12 || hour < 5 ? "凌晨" : "上午") : hour === 12 ? "中午" : hour < 6 ? "下午" : "晚上"}${hour}:${minutes}`;
  if (to === "ja") return `${half === "am" ? "午前" : "午後"}${hour % 12}:${minutes}`;
  if (to === "ko") return `${half === "am" ? "오전" : "오후"} ${hour}:${minutes}`;
  return `${(hour % 12) + (half === "pm" ? 12 : 0)}:${minutes}`;
}

/** `yuan`: whose dollars "元" are on this paper. */
export function factsOf(text: string, from: Lang, to: Lang, yuan: Money = "元"): Fact[] {
  const facts: Fact[] = [];
  const free = (at: number, end: number): boolean => facts.every((f) => end <= f.at || at >= f.end);

  for (const { at, end, ...date } of datesIn(text, from)) {
    const own = text.slice(at, end);
    const numbers = [date.year, ...(isEast(to) ? [date.month] : []), date.day].filter((n) => n !== undefined).map(String);
    // "2024-03-05" may stay as it is.
    facts.push({ at, end, date, forms: [numbers, ...(/^[\d./-]+$/.test(own) ? [[own]] : [])], say: writeDay(date, to) });
  }

  if (from === "ja" || from === "zh") for (const m of text.matchAll(/1[日天](?=\d+[回次])|1[回次](?=\d)/g)) facts.push({ at: m.index, end: m.index + m[0].length, forms: [["1"]], say: "", loose: true });
  if (from === "en") for (const { at, end, n } of enWords(text)) if (free(at, end)) facts.push({ at, end, forms: [[String(n)]], say: String(n) });

  // "1 234,56" is one number in French.
  const blanks = from === "fr" ? [...text.matchAll(/(?<![\d,.])\d{1,3}(?: \d{3})+(?:,\d+)?(?!\d)/g)] : [];
  const tokens = [...blanks, ...text.matchAll(NUMBER)];
  for (const m of tokens) {
    let at = m.index;
    let end = at + m[0].length;
    if (!free(at, end)) continue;
    const s = m[0];
    const amount = readAmount(s, from);
    const written = amount ? writeAmount(amount, to) : s;
    const forms = [[written]];
    if (amount?.grouped) forms.push([writeAmount({ ...amount, grouped: false }, to)]);
    else if (amount && amount.whole.length > 4) forms.push([writeAmount({ ...amount, grouped: true }, to)]);
    const time = /^(\d{1,2}):(\d{2})$/.exec(s);
    // "10時30分", and "11點" for 11:00.
    if (time) forms.push(time[2] === "00" ? [String(Number(time[1]))] : [time[1]!, time[2]!]);
    // Ranges and pairs may be pulled apart: "10-15" → "10至15". Not "05/04/2026": who knows which of them is the month.
    else if (!amount && /^\d+(?:[-/:]\d+)+$/.test(s) && !/^\d{1,2}\/\d{1,2}\/(?:\d\d){1,2}$/.test(s)) forms.push(s.split(/[-/:]/));

    if (time && Number(time[1]) === 0 && time[2] === "00") {
      const early = /(?:深夜|半夜|午夜|凌晨|夜中の?|午前|자정) ?$/.exec(text.slice(0, at))?.[0].length ?? 0;
      facts.push({ at: at - early, end, forms: [["0:00"], ["00:00"], ["12:00"], ["0"], ["12"]], words: MIDNIGHT, say: to === "en" ? "midnight" : to === "zh" ? "午夜12:00" : "0:00" });
      continue;
    }
    const half = time || /^\d{1,2}$/.test(s) ? halfOf(text, at, end, from) : null;
    if (half && Number(s.split(":")[0]) <= 12 && Number(s.split(":")[0]) > 0) {
      const say = clock(s, half.half, to);
      const day = !isEast(to) && to !== "en";
      facts.push({ at: half.at, end: half.end, half: half.half, say, forms: day ? [[say]] : time ? forms : [...forms, [`${s}:00`]] });
      continue;
    }
    const [left, right] = [moneyBefore(text.slice(0, at)), moneyAfter(text.slice(end))];
    const said = pick(left?.money, right?.money);
    const money = said === "元" ? yuan : said;
    if (money && amount) {
      at -= left?.length ?? 0;
      end += right?.length ?? 0;
      if (free(at, end)) {
        facts.push({ at, end, forms, money, say: withMoney(written, money, to) });
        continue;
      }
      [at, end] = [m.index, m.index + s.length];
    }
    // "每月5日" is the 5th, not five days; with "每" also in "每月5日前".
    const [front, behind] = [text.slice(0, at), text.slice(end)];
    const isDay = (/月(?:的|之)?$/.test(front) && /^ ?[日號号](?![內内後后間间以前])/.test(behind)) || (/[每毎當当次翌本下上該该]個?个?月(?:的|之)?$/.test(front) && /^ ?[日號号](?![內内間间])/.test(behind));
    if (isDay && (from === "zh" || from === "ja")) {
      facts.push({ at, end: end + 1, forms, say: to === "en" ? `${written}${ordinal(Number(written))}` : written });
      continue;
    }
    // "第3月台" is a platform, no three months.
    const measure = from === "zh" && /^ ?月[台臺]/.test(behind) ? null : measureOf(behind, from);
    if (measure) facts.push({ at, end: end + measure.length, forms, measure: measure.measure, say: withMeasure(written, measure.measure, to) });
    else facts.push({ at, end, forms, say: written });
  }
  const told = facts.some((f) => f.half);
  for (const f of facts) if (!f.half && /^\d{1,2}:\d{2}$/.test(f.forms[0]![0]!)) f.bare = told && /^(?:0?[1-9]|1[0-2]):/.test(f.forms[0]![0]!) ? "beside" : "alone";
  return facts.sort((a, b) => a.at - b.at);
}

export const ordinal = (n: number): string => (n > 10 && n < 14 ? "th" : (["th", "st", "nd", "rd"][n % 10] ?? "th"));

/** "NT$" in front says more than "元" behind. */
const pick = (a: Money | undefined, b: Money | undefined): Money | undefined => (a && a !== "$" && a !== "¥" ? a : b && b !== "元" ? b : (a ?? b));

/** Everything the network may write as digits. */
export const numbersOf = (facts: readonly Fact[]): string[] =>
  facts.flatMap((f) => {
    const most = new Map<string, number>();
    for (const list of f.forms) for (const s of new Set(list)) most.set(s, Math.max(most.get(s) ?? 0, list.filter((x) => x === s).length));
    return [...most].flatMap(([s, n]) => Array.from({ length: n }, () => s));
  });

const escape = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const FILLED = "\u0000";

/**
 * Compares a translation with the facts. Names of currencies and measures next to a number are put right
 * on the spot; `missing`: facts that can't be found.
 */
export function check(said: string, facts: readonly Fact[], to: Lang): { text: string; missing: Fact[] } {
  let text = said;
  /** The same text with everything taken out that was found: nothing counts twice. */
  let open = said;
  const missing: Fact[] = [];
  /** Hours and minutes that were pulled apart are still a time of the day. */
  const isClock = (list: readonly string[], at: number, length: number): boolean => {
    const [hour, minute] = [HOUR[to], MINUTE[to]];
    const behind = text.slice(at + length);
    if (list.length === 2) {
      const first = text.slice(0, at).lastIndexOf(list[0]!);
      return hour !== undefined && minute !== undefined && first >= 0 && hour.test(text.slice(first + list[0]!.length)) && minute.test(behind);
    }
    return list[0]!.includes(":") || (hour?.test(behind) ?? /^(?: ?[ap]\.?m| o'clock| ?h(?![\p{L}])| ?Uhr)/iu.test(behind)) || /(?:à|at|um|a las|alle|às) $/i.test(text.slice(0, at));
  };
  const take = (at: number, length: number): void => void (open = open.slice(0, at) + FILLED.repeat(length) + open.slice(at + length));
  const find = (s: string, from = 0): number => {
    const m = new RegExp(`(?<!\\d)(?<!\\d[.,])${escape(s)}(?!\\d)(?![.,]\\d)`).exec(open.slice(from));
    return m ? m.index + from : -1;
  };
  // Long ones first: the 5 of "15.5" is no 5.
  const order = [...facts].sort((a, b) => Number(a.loose ?? false) - Number(b.loose ?? false) || Math.max(...b.forms.flat().map((s) => s.length)) - Math.max(...a.forms.flat().map((s) => s.length)));
  for (const f of order) {
    let at = -1;
    let length = 0;
    const clocked = /^\d{1,2}:\d{2}$/.test(f.forms[0]![0]!) && !f.words;
    const form = f.forms.find((list) => {
      const saved = open;
      for (const s of list) {
        at = find(s);
        if (at < 0) return (open = saved), false;
        length = s.length;
        take(at, length);
      }
      return !clocked || isClock(list, at, length) || ((open = saved), false);
    });
    // "1200000" where the paper has "1,200,000": the same, but nobody can read it.
    if (form && form !== f.forms[0] && form.length === 1 && f.forms[0]!.length === 1 && !f.date) {
      const put = f.forms[0]![0]!;
      if (put.replace(/\D/g, "") === form[0]!.replace(/\D/g, "")) {
        text = text.slice(0, at) + put + text.slice(at + length);
        open = open.slice(0, at) + FILLED.repeat(put.length) + open.slice(at + length);
        length = put.length;
      }
    }
    // "at 6" for 6:00 would be any 6 for the next network, and a little thing to miss for a reader.
    if (form && clocked && !isEast(to) && form.length === 1 && !form[0]!.includes(":")) {
      const put = f.forms[0]![0]!;
      text = text.slice(0, at) + put + text.slice(at + length);
      open = open.slice(0, at) + FILLED.repeat(put.length) + open.slice(at + length);
      length = put.length;
    }
    if (!form) {
      const small = f.forms[0]!.length === 1 ? wordFor(Number(f.forms[0]![0]), to) : null;
      if (f.words?.test(text)) continue;
      const word = (f.measure === "minute" && f.forms[0]![0] === "30" ? HALF_HOUR.exec(open) : null) ?? (!f.money && !(f.measure && !COUNTS.has(f.measure)) && small ? small.exec(open) : null);
      if (word && Number(f.forms[0]![0]) > 12 && !HALF_HOUR.test(word[0])) {
        // "fifty-three sessions": the paper has figures, and they are easier to compare.
        const put = f.forms[0]![0]!;
        text = text.slice(0, word.index) + put + text.slice(word.index + word[0].length);
        open = open.slice(0, word.index) + FILLED.repeat(put.length) + open.slice(word.index + word[0].length);
      } else if (word) take(word.index, word[0].length);
      else if (!f.loose) missing.push(f);
      continue;
    }
    if (f.date) {
      if (form.length === 1 && f.forms.length > 1 && form === f.forms[1]) {
        // "2024-03-05" says the same everywhere. What "05.04.2026" means only its own language knows.
        if (/^\d{4}\D/.test(form[0]!)) continue;
        text = text.slice(0, at) + f.say + text.slice(at + length);
        open = open.slice(0, at) + FILLED.repeat(f.say.length) + open.slice(at + length);
        continue;
      }
      if (!(isEast(to) ? dayIn(f.date, to) : monthIn(f.date.month, to)).test(text)) missing.push(f);
      continue;
    }
    if (f.half) {
      if (!isEast(to) && to !== "en") continue;
      const first = text.indexOf(form[0]!);
      const found = form.length === 1 ? halfOf(text, at, at + length, to) : halfOf(text, first, first + form[0]!.length, to);
      if (found?.half === f.half) continue;
      if (form.length > 1) {
        missing.push(f);
        continue;
      }
      // "凌晨10:00" for 10 p.m.
      const [a, b] = [found?.at ?? at, found?.end ?? at + length];
      const put = f.say;
      text = text.slice(0, a) + put + text.slice(b).replace(/^[點点時时]整?/, "");
      open = open.slice(0, a) + FILLED.repeat(put.length) + open.slice(b).replace(/^[點点時时]整?/, "");
      continue;
    }
    if (f.bare === "alone" && form.length === 1) {
      // "22:05 a.m." where the paper has "22:05".
      const more = halfOf(text, at, at + length, to);
      if (!more) continue;
      const own = text.slice(at, at + length);
      const put = isEast(to) || !/^\.? *$/.test(text.slice(more.end)) || !/\.$/.test(text.slice(at, more.end)) ? own : `${own}.`;
      text = text.slice(0, more.at) + put + text.slice(more.end);
      open = open.slice(0, more.at) + FILLED.repeat(put.length) + open.slice(more.end);
      continue;
    }
    if (f.money) {
      const [left, right] = [moneyBefore(text.slice(0, at)), moneyAfter(text.slice(at + length))];
      const found = pick(left?.money, right?.money);
      const same = found === f.money || (f.money === "元" && found === "CNY" && to === "en");
      // "$" alone says less than "美元": the paper doesn't tell whose dollars.
      if (same && !(f.money === "$" && right && right.money !== "元")) continue;
      const [a, b] = [at - (left?.length ?? 0), at + length + (right?.length ?? 0)];
      const put = (left && /^ /.test(text.slice(a)) ? " " : "") + f.say + (!isEast(to) && /^[\p{L}\d]/u.test(text.slice(b)) ? " " : "");
      text = text.slice(0, a) + put + text.slice(b);
      open = open.slice(0, a) + FILLED.repeat(put.length) + open.slice(b);
      continue;
    }
    if (f.measure) {
      const rest = text.slice(at + length);
      if (measureAfter(f.measure, to).test(rest) || (f.measure === "percent" && /百分之$/.test(text.slice(0, at)))) continue;
      const other = measureOf(rest, to);
      if (other) {
        const put = f.say.slice(f.say.search(/\D*$/));
        text = text.slice(0, at + length) + put + rest.slice(other.length);
        open = open.slice(0, at + length) + FILLED.repeat(put.length) + open.slice(at + length + other.length);
      } else if (!new RegExp(measureAfter(f.measure, to).source.slice(1), "u").test(text)) missing.push(f);
    }
  }
  if (to === "en") text = text.replace(/\b(\d+) floor\b/g, (_, n: string) => `${n}${ordinal(Number(n))} floor`);
  // A number too many is as wrong as one that is missing.
  if (missing.length === 0 && /\d/.test(open)) missing.push(...facts.filter((f) => f.forms.flat().some((s) => open.includes(s))));
  return { text, missing };
}
