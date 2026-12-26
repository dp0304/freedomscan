/**
 * Pieces of a page in another language, on the device.
 *
 *   const t = createTranslator((pack) => load(pack));
 *   const said = await t.translate(blocks, { to: "zh-Hant", signal, onPart });
 *
 * Every sentence is cleaned, looked up among set phrases, given to the network with codes and names taken
 * out, and compared with the original afterwards: a sentence whose numbers can't be carried over stays as
 * it is printed.
 */
import { mainland, scriptOf, taiwanese } from "./chinese/index.ts";
import type { Model } from "./nmt/model.ts";
import { LONGEST } from "./nmt/model.ts";
import { route, spoken, type Pack } from "./models.ts";
import { bullet, calm, clean, figures, finish, kana } from "./text/clean.ts";
import { datesIn, invents, monthsOf, writeDay } from "./text/dates.ts";
import { keepsDenial } from "./text/denial.ts";
import { check, factsOf, numbersOf, ordinal, type Fact } from "./text/facts.ts";
import { numberGuard } from "./text/guard.ts";
import { languageOf } from "./text/language.ts";
import { capitals, isBilingual, isHalf, isMachine, isName, isNamed, people, sounded, withAccents } from "./text/names.ts";
import { digits, isEast, type Lang } from "./text/numbers.ts";
import { isShort, phrase, type Column } from "./text/phrases.ts";
import { MARK, placesIn, protectedIn, putBack, standIn, STREET, type Span } from "./text/protect.ts";
import { pieces, sentences } from "./text/sentences.ts";
import type { Money } from "./text/units.ts";

export interface Block {
  id: string;
  text: string;
}
export interface Translated {
  id: string;
  text: string;
  /** Nothing was translated: `text` is the original. */
  skipped?: boolean;
}
export interface TranslateOptions {
  to: string;
  /** Chosen by hand. Text in another script is still taken for what it is. */
  from?: string;
  /** What the paper seems to be in, where the caller knows: he has seen to it that these packs are there. */
  likely?: string;
  /** The text of the whole paper, when these are the blocks of one page: what its 元 is and what kind of paper it is stands on another page, perhaps. */
  around?: string;
  signal?: AbortSignal;
  /** Share of the letters that are done. */
  onProgress?: (share: number) => void;
  onPart?: (said: Translated) => void;
}

/** What a sentence became; null when it can't be said without changing a number. */
type Said = string | null;

const HAS_WORDS = /\p{L}{2,}|\p{Script=Han}|\p{Script=Hiragana}|\p{Script=Katakana}/u;
/** A number too few letters around it say nothing: "15 kg", "NT$ 380". */
const bareNumber = (s: string): boolean => !/[ぁ-ん]|\p{L}{3,}|\p{Script=Han}{2,}|[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]{2,}/u.test(s.replace(/\b(?:USD|EUR|GBP|TWD|NTD|HKD|JPY|CNY|RMB|KRW)\b/g, ""));
/** A set phrase with the mark that stood behind the original. */
function ending(said: string, source: string, from: Lang, wide: boolean): string {
  if (isShort(source, from)) return said;
  const mark = /[.。!！?？:：]$/.exec(source)?.[0].normalize("NFKC").replace("。", ".");
  return mark && !/[.。!！?？:：]$/.test(said) ? said + (wide ? { ".": "。", "!": "！", "?": "？", ":": "：" }[mark] : mark) : said;
}
/** Nothing but a number and what it counts: "10個" → "10 pieces". */
function quantity(s: string, from: Lang, to: Lang, yuan: Money): string | null {
  // "Stichtag: 31.12.2026."
  if (/\d{4}[.。]$/.test(s)) return ((said) => said && said + (to === "zh" || to === "ja" ? "。" : "."))(quantity(s.slice(0, -1), from, to, yuan));
  // "共 2 日 4 時"
  const sum = from === "zh" ? /^(?:共|共計|共计|合計|合计|總計|总计) ?(?=\d)/.exec(s)?.[0] : undefined;
  if (sum) return ((said) => said && (to === "en" ? `Total ${said}` : to === "ja" ? `合計${said}` : null))(quantity(s.slice(sum.length), from, to, yuan));
  const own = digits(s, from);
  const facts = factsOf(own, from, to, yuan);
  // "3天4小時": how long, in two breaths.
  const long = facts.length > 1 && facts.every((f, i) => f.measure && !own.slice(facts[i - 1]?.end ?? 0, f.at).trim()) && facts[facts.length - 1]!.end === own.length;
  if (long) return facts.map((f) => f.say).join(isEast(to) ? "" : " ");
  return facts.length === 1 && facts[0]!.at === 0 && facts[0]!.end === own.length && (facts[0]!.measure || facts[0]!.date || (facts[0]!.money && /[\p{Script=Han}\p{Script=Hangul}]/u.test(s))) ? facts[0]!.say : null;
}
/** "全天禁止停車，違者拖吊": signs put set phrases next to each other. */
function clauses(parts: readonly string[], from: Lang, to: Column): string | null {
  if (parts.length === 0) return "";
  for (let n = parts.length; n > 0; n--) {
    const said = phrase(parts.slice(0, n).join(","), from, to);
    const rest = said === null ? null : clauses(parts.slice(n), from, to);
    if (rest !== null) return to.startsWith("zh") || to === "ja" ? `${said!.replace(/。$/, "")}。${rest}` : `${said!.replace(/\.$/, "")}. ${rest}`.trim();
  }
  return null;
}
/** "地址、電話": labels in one breath. */
function listed(s: string, from: Lang, to: Column): string | null {
  const parts = s.split("、");
  if (parts.length < 2 || /[,， 。.]/.test(s)) return null;
  const said = parts.map((p) => phrase(p, from, to));
  if (!said.every((x) => x !== null)) return null;
  return said.map((x, i) => (i > 0 && /^\p{Lu}\p{Ll}/u.test(x) && to !== "de" ? x[0]!.toLowerCase() + x.slice(1) : x)).join(to.startsWith("zh") || to === "ja" ? "、" : ", ");
}
/** "Tenant (lessee)", but "Tenant (Party B)". */
const inBrackets = (said: string): string => (/^\p{Lu}[^\p{Lu}]+$/u.test(said) ? said[0]!.toLowerCase() + said.slice(1) : said);

/** "11月分電費", "2026年11月份薪資": a set phrase and its month. (A network made firewood of 薪資.) */
function monthly(s: string, from: Lang, written: Column, to: Lang): string | null {
  const [m] = isEast(from) ? datesIn(s, from) : [];
  if (!m || m.at !== 0 || m.day !== undefined) return null;
  const what = phrase(s.slice(m.end).replace(/^[\sの之的]+/u, ""), from, written);
  if (!what) return null;
  const when = writeDay(m, to);
  return to === "zh" || to === "ja" ? when + what : to === "ko" ? `${when} ${what}` : `${what}, ${when}`;
}

/** "找零 20", "滷肉飯 小$35 大$50", "合計 NT$ 380元": a row of set phrases and numbers. */
function row(s: string, from: Lang, to: Column, target: Lang, yuan: Money): string | null {
  if (!isEast(from)) {
    // "Subtotal 45.00", "Tel (02) 5555-0100": blanks part words here.
    const m = /^(\D{2,30}?) ([$€£¥]?\d[\d.,]*%?(?: ?[$€£¥])?|(?:\+\d+[ -]?)?(?:\(\d+\)[ -]?)?\d+(?:[ -]\d+)+)$/u.exec(s);
    const name = m && phrase(m[1]!, from, to);
    if (!name) return null;
    return `${name} ${(/^\d{1,2}\.\d{1,2}\.\d{4}$/.test(m![2]!) && quantity(m![2]!, from, target, yuan)) || m![2]!}`;
  }
  const parts = s.replace(/(?<=NT\$|US\$|[$¥€£]) (?=\d)|(?<=\d) (?=[元円圓])/g, "").split(/ +/);
  if (parts.length < 2) return null;
  const out: string[] = [];
  for (const p of parts) {
    const size = /^(\p{Script=Han}{1,2})([$¥]?\d[\d,.]*元?)$/u.exec(p);
    const said = phrase(p, from, to) ?? quantity(p, from, target, yuan) ?? (/\p{L}{2}|[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(p) ? null : p);
    const sized = said === null && size ? phrase(size[1]!, from, to) : null;
    if (said === null && sized === null) return null;
    out.push(said ?? `${sized!} ${quantity(size![2]!, from, target, yuan) ?? size![2]!}`);
  }
  // Numbers alone are no row.
  return out.some((x, i) => x !== parts[i]) ? out.join(" ") : null;
}
/** "姓名：王小明 性別：男", "Name: John Smith Date of birth: 5 March 1986": cut in front of every label but the first. */
function labels(s: string, from: Lang): string[] {
  const marks = [...s.matchAll(/ ?[:：]/g)].map((m) => m.index);
  const cuts: number[] = [];
  for (const end of marks.slice(1)) {
    const blanks = [...s.slice(0, end).matchAll(/ +/g)].map((m) => m.index + m[0].length).filter((at) => at > (cuts[cuts.length - 1] ?? 0) && end - at < 40);
    // The longest one that is a label: "Date of birth", not "birth".
    const at = blanks.find((x) => phrase(s.slice(x, end), from, "en") !== null) ?? (isEast(from) ? blanks.filter((x) => /^\S{1,12}$/.test(s.slice(x, end)))[0] : undefined);
    if (at !== undefined && /[:：]\s*\S/.test(s.slice(cuts[cuts.length - 1] ?? 0, at))) cuts.push(at);
  }
  return [0, ...cuts].map((at, i) => s.slice(at, cuts[i] ?? s.length).trim());
}
const isStreet = (s: string): boolean => new RegExp(`^${STREET.source}`, "u").test(s);
/** The same words for the same thing: networks of the mainland don't know these. */
const TAIWAN: [RegExp, string][] = [[/(?<=\p{Script=Han}{2})(?<!輔)佐(?=\p{Script=Han}{2})(?![藤賀佐木證])/gu, "配"], [/時蔬/g, "當季蔬菜"], [/牛頰肉?/g, "牛臉頰肉"], [/錠/g, "片"], [/拖吊/g, "拖走"], [/公休/g, "休息"], [/(?<=[每當当次翌本下上該该]個?个?月)(\d{1,2})日/g, "$1號"], [/匯入(?=.{0,16}[帳戶账户])/g, "轉入"], [/轉租(?=他人|第三人)/g, "轉租給"], [/(?<=[\d ])公克/g, "克"], [/統一編號/g, "稅號"], [/餐點/g, "餐食"], [/應?於 ?(\d+) ?[日天]前(?=提出|辦理|申請|告知|通知|預約|提交|完成)/g, "應提前$1天"], [/新[臺台]幣/g, "新台币"], [/(?<=[\p{Script=Han}\d\p{Lu}])之(?=\p{Script=Han}{2})(?![前後後后間间內内外上下中一二三四五六七八九十]|所以)/gu, "的"]];

/** Where a network hears something else: "a dose" is a vaccine to it. */
const ENGLISH: [RegExp, string][] = [[/\bmiss(?:ed)? (?:a|one|your) dose\b/gi, "forget to take the medicine"], [/\btwo doses\b/gi, "a double dose"], [/\bmoving in\b/gi, "move-in"], [/\bmoving out\b/gi, "move-out"]];

/** Who is who in a contract: one word for each from the first line to the last. */
const PARTIES: [RegExp, RegExp, string][] = [
  [/\b(?:tenant|lessee)s?\b/i, /承租人|承租方|租賃人|房客|租客|租戶|住戶/g, "承租人"],
  [/\b(?:landlord|lessor)s?\b/i, /出租人|出租方|房東|業主|屋主|地主/g, "出租人"],
  [/\bdeposits?\b/i, /押金|保證金|定金|訂金|存款/g, "押金"],
];

/** What the whole page says about its parts. */
interface Paper {
  /** What 元 is here. */
  yuan: Money;
  /** Its years may be those of Taiwan. */
  taiwan: boolean;
  /** A contract between landlord and tenant. */
  lease: boolean;
  /** "Dr." is a physician here. */
  clinic: boolean;
}

export interface Translator {
  /** Packs that are needed; empty between the two Chinese scripts, null when there is no way. */
  needs(from: string, to: string): Pack[] | null;
  translate(blocks: readonly Block[], o: TranslateOptions): Promise<Translated[]>;
}

export function createTranslator(load: (pack: Pack) => Promise<Model | null>): Translator {
  return {
    needs: route,
    async translate(blocks, o) {
      const most = o.from ?? o.likely ?? mostly(blocks) ?? undefined;
      const all = clean(o.around ?? textOf(blocks));
      const chosen = o.from !== undefined && isEast(o.from);
      const yuan: Money = /新[臺台][幣币]|NT\$|[臺台][灣湾]|統一編號/.test(all) ? "TWD" : /港[幣币元]|HK\$|香港/.test(all) ? "HKD" : scriptOf(all) === "Hant" ? "$" : "元";
      const paper: Paper = { yuan, taiwan: yuan === "TWD" || (yuan === "$" && !/西元|公元/.test(all)), lease: /\b(?:agreement|contract|lease)\b/i.test(all) && PARTIES.slice(0, 2).some(([re]) => re.test(all)), clinic: /\b(?:hospital|clinic|patients?|surgery|medical|prescription|tablets?|dental|dentist|physician|appointment)\b/i.test(all) };
      const known = new Map<string, Translated["text"] | null>();
      const letters = blocks.reduce((n, b) => n + b.text.length, 0) || 1;
      let done = 0;
      const out: Translated[] = [];
      for (const b of blocks) {
        const own = languageOf(b.text, most) ?? most;
        const from = o.from !== undefined && own !== undefined && isEast(own) === chosen ? o.from : own;
        let text: string | null = known.get(b.text) ?? null;
        if (!known.has(b.text)) {
          text = from ? await block(b.text, from, o.to, paper, load, o.signal) : HAS_WORDS.test(b.text) ? null : b.text;
          known.set(b.text, text);
        }
        const said: Translated = text === null ? { id: b.id, text: b.text, skipped: true } : { id: b.id, text };
        out.push(said);
        done += b.text.length;
        o.onPart?.(said);
        o.onProgress?.(done / letters);
      }
      return out;
    },
  };
}

const textOf = (blocks: readonly { text: string }[]): string => blocks.map((b) => b.text).join("\n");
const mostly = (blocks: readonly { text: string }[]): string | null => languageOf(clean(textOf(blocks)).slice(0, 6000), undefined, labelsIn(blocks));

/** What most of a paper is in, as `translate` would take it, for `needs` and `likely`: "en", "zh-Hant". Null when nothing on it tells. */
export function tongueOf(blocks: readonly { text: string }[]): string | null {
  const most = mostly(blocks);
  return most === "zh" ? `zh-${scriptOf(textOf(blocks)) ?? "Hant"}` : most;
}

/** How many of the texts are set words of each language that is written with Latin letters. */
function labelsIn(blocks: readonly { text: string }[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const { text } of blocks.slice(0, 200)) {
    if (!/\p{Script=Latin}{2}/u.test(text) || text.length > 40) continue;
    for (const lang of ["en", "de", "fr", "es", "it", "pt"]) if (phrase(clean(text), lang, lang === "en" ? "zh-Hant" : "en") !== null) out[lang] = (out[lang] ?? 0) + 1;
  }
  return out;
}

/** Lets others go first, and stops when nobody waits any more. */
async function pause(signal?: AbortSignal): Promise<void> {
  await new Promise<void>((r) => setTimeout(r, 0));
  signal?.throwIfAborted();
}

/** Null: stays as it is, though it should have been translated. */
async function block(own: string, from: string, to: string, paper: Paper, load: (pack: Pack) => Promise<Model | null>, signal?: AbortSignal): Promise<string | null> {
  const [source, target] = [spoken(from), spoken(to)];
  if (!source || !target) return null;
  if (source === target) {
    if (source !== "zh") return own;
    return to === "zh-Hans" ? mainland(own) : taiwanese(own);
  }
  let text = figures(clean(own), source);
  // Letters of names that the networks have never seen.
  if (source === "ja") text = kana(text).replace(/[𠮷髙﨑栁]/gu, (c) => ({ "𠮷": "吉", "髙": "高", "﨑": "崎", "栁": "柳" })[c]!);
  if (source === "zh") {
    text = text.replace(/(?<=[\d〇零一二兩两三四五六七八九十百千萬万億亿壹貳贰參叁肆伍陸陆柒捌玖拾佰仟] ?[元圓圆])[整正](?!\p{Script=Han})/gu, "");
    // "75年3月5日", "115年3月", "115/03/09" on a paper from Taiwan: years since 1911.
    if (paper.taiwan)
      text = text
        .replace(/(?<![\d年國国])(?=\d{2,3} ?年 ?\d{1,2} ?月 ?\d{1,2} ?日|1[0-3]\d ?年 ?(?:度|\d{1,2} ?月(?!\d)))/g, "民國")
        .replace(/(?<![\d/.-])(1[0-3]\d)([/.])(0?[1-9]|1[0-2])\2(0?[1-9]|[12]\d|3[01])(?![\d/.-])/g, (_, y: string, _dot: string, m: string, d: string) => `民國${y}年${Number(m)}月${Number(d)}日`);
  }
  if (isMachine(text)) return own;
  if (isBilingual(text, source, target)) return target !== "zh" ? own : to === "zh-Hans" ? mainland(own) : taiwanese(own);
  // "01 JAN 2000"
  text = text.replace(/(?<=\d[ .-]?)(?:JAN|FEB|MAR|APR|MAY|JUNE?|JULY?|AUG|SEPT?|OCT|NOV|DEC)(?=[ .-]{0,2}\d)/g, (m) => m[0]! + m.slice(1).toLowerCase());
  if (!HAS_WORDS.test(text) || (bareNumber(text) && !phrase(text, source, "en") && !quantity(text, source, target, paper.yuan))) return own;
  const packs = route(from, to);
  if (!packs) return null;
  const models: Model[] = [];
  for (const p of packs) {
    const m = await load(p);
    if (!m) return null;
    models.push(m);
  }

  const written = (target === "zh" ? to : target) as Column;

  /** One sentence through one network. */
  const hop = async (s: string, a: Lang, b: Lang, model: Model): Promise<Said> => {
    await pause(signal);
    const quiet = isEast(a) ? { text: s, loud: false } : calm(s);
    let t = digits(quiet.text, a);
    if (a === "zh") {
      for (const [re, put] of TAIWAN) t = t.replace(re, put);
      t = mainland(t);
    }
    if (a === "en") for (const [re, put] of ENGLISH) t = t.replace(re, put);
    // A nut, nobody's mother.
    if (a === "de") t = t.replace(/(?<!\p{L})Mutter(n?)(?= \(?(?:M\d|DIN|ISO|X\d))/gu, "Schraubenmutter$1");
    // "antes del día 5"
    if (a === "en" && source !== "en") t = t.replace(/\b(before|by|on|until|from) day (\d{1,2})\b/gi, (_, w: string, d: string) => `${w} the ${d}${ordinal(Number(d))}`);
    if (a === "en" && paper.lease) t = t.replace(/(?<!(?:security|holding) )\bdeposit\b/g, "security deposit");
    /** With the numbers as they are, then with all of them taken out. */
    const once = (x: string, names: readonly string[] = []): Said => {
      const spans = protectedIn(x, a, b, names);
      // Numbers inside of codes are no facts.
      const facts = factsOf(x, a, b, paper.yuan).filter((f) => spans.every((y) => f.end <= y.at || f.at >= y.end));
      const known = monthsOf(x, a);
      return [facts, []].slice(0, facts.length > 0 ? 2 : 1).reduce<Said>((said, f, n) => {
        if (said !== null) return said;
        const next = attempt(x, n === 0 ? spans : [...spans, ...facts], f, b, model);
        return next !== null && (invents(next, b, known) || !keepsDenial(x, a, next, b)) ? null : next;
      }, null);
    };
    /** Less at a time, when something got lost in a long sentence. */
    const all = (names: readonly string[]): Said => {
      const said = once(t, names);
      if (said !== null) return said;
      const parts = t.split(/(?<=[,，;；](?!\d))/u).map((x) => x.trim()).filter(Boolean);
      if (parts.length < 2) return null;
      const each = parts.map((x) => once(x, names));
      const comma = b === "zh" ? "，" : b === "ja" ? "、" : ", ";
      return each.every((x) => x !== null) ? each.map((x, i) => (i < each.length - 1 ? x!.replace(/[\s.。,，、;；]+$/u, "") : x)).join(comma) : null;
    };
    const names = isEast(a) || !isEast(b) ? [] : people(t, (w) => model.length(w));
    let said = all(names) ?? (names.length > 0 ? all([]) : null);
    if (said !== null && !isEast(a) && sounded(said, b, false)) {
      // The network itself tells which of the words it doesn't know the meaning of.
      const more = capitals(t).filter((x) => names.every((n) => !x.includes(n)) && sounded(model.say(x).text, b, true));
      if (more.length > 0) said = all([...names, ...more]) ?? said;
    }
    if (said === null) return null;
    if (a === "en" && b === "zh" && paper.clinic && /\bDr\b/.test(t)) said = said.replace(/(?<=[A-Za-z]) ?博士/g, "醫師");
    if (a === "en" && b === "zh" && paper.lease) return PARTIES.reduce((x, [re, ways, one]) => (re.test(t) ? x.replace(ways, one) : x), said);
    if (isEast(b)) return said;
    // "매월 5일" is one day.
    if (a === "ko" && b === "en" && /(?:매월|매달) ?\d{1,2} ?일/.test(t)) said = said.replace(/\b(?:the )?(\d{1,2})(?: days?)?(?= of (?:the|each|every) month)/, (_, d: string) => `the ${d}${ordinal(Number(d))}`);
    // "NT$18 500 NT$"
    said = said.replace(/((?:NT|US|HK|AU?|CA?|MX|R|S)?\$|[€£¥]) ?(\d[\d.,\u00a0\u202f ]*) ?\1(?!\d)/g, "$1$2").replace(/ {2,}/g, " ").trimEnd();
    // "24months"
    const west = said.replace(/(?<![\p{L}\d-]\d*)(\d+)(\p{Ll}{3,})/gu, "$1 $2");
    return quiet.loud ? west.toUpperCase() : west;
  };

  /** One sentence: a set phrase, a name, or by the networks. */
  const sentence = async (s: string): Promise<Said> => {
    const set = phrase(s, source, written) ?? phrase(digits(s, source), source, written);
    if (set) return ending(set, s, source, isEast(target) && target !== "ko");
    const month = monthly(digits(s, source), source, written, target);
    if (month) return ending(month, s, source, isEast(target) && target !== "ko");
    const amount = quantity(s, source, target, paper.yuan) ?? (isEast(source) ? (listed(s, source, written) ?? clauses(s.replace(/[。.]$/, "").split(/[,，、 ]/), source, written)) : null);
    if (amount) return to === "zh-Hans" ? mainland(amount) : amount;
    const cells = row(s, source, written, target, paper.yuan);
    if (cells) return cells;
    if (!HAS_WORDS.test(s) || bareNumber(s) || isStreet(s) || (isEast(target) && isName(s))) return s;
    // "UTO", "NTD": letters that are no word are a code.
    if (/^[A-Z]{2,4}$/.test(s) && [s, s.toLowerCase(), s[0]! + s.slice(1).toLowerCase()].every((x) => models[0]!.length(x) > 1)) return s;
    // "NGUYEN THI HOA". Only English tells names by their capitals: German writes every noun with one.
    if (isEast(target) && source === "en" && s.length < 50) {
      const title = s.replace(/[\p{L}'’]+/gu, (w) => (w === w.toUpperCase() ? w[0]! + w.slice(1).toLowerCase() : w));
      if (people(title, (w) => models[0]!.length(w)).includes(title)) return s;
    }
    const fixed = placesIn(s, source);
    if (fixed.length > 0) {
      const { text: open, stands } = standIn(s, fixed);
      // "Musterweg 7, 00000 Musterstadt": nothing is left to be said.
      if (!HAS_WORDS.test(open)) return s;
      const said = await through(open);
      const back = said === null ? null : putBack(said, stands);
      if (back !== null) return back;
    }
    return through(s);
  };
  /** By the networks. */
  const through = async (s: string): Promise<Said> => {
    let parts: string[] = [];
    for (const part of pieces(s, (x) => models[0]!.length(x), LONGEST)) {
      let said: Said = part;
      const stops: Lang[] = models.length === 2 ? [source, "en", target] : [source, target];
      for (let i = 0; i < models.length && said !== null; i++) {
        const between: string = said;
        // On the way through English the set phrases help, too.
        const next = stops[i + 1]!;
        const middle: string | null = phrase(between, stops[i]!, next === "zh" ? written : (next as Column));
        said = middle ?? (await hop(between, stops[i]!, stops[i + 1]!, models[i]!));
      }
      if (said === null) return null;
      parts.push(target === "zh" && to === "zh-Hans" ? mainland(said) : said);
      // "WHITMORE" → 惠特莫爾. Every noun of a German title has a capital: half a name is none there.
      if (!isEast(source) && s.length < 40 && capitals(s).includes(s) && (sounded(said, target, true) || said.toLowerCase() === s.toLowerCase() || (source !== "de" && isHalf(s, said)))) return s;
    }
    // The dot of "Ltd." stays one.
    const joined = parts.join(isEast(target) && target !== "ko" ? "" : " ");
    return finish(isEast(source) || source === "en" ? joined : withAccents(joined, s), s, to).replace(/(?<=\b(?:Ltd|Inc|Corp|Co|Jr|Sr))。$/, ".");
  };

  /** "Total: 45.00", "Name: John Smith", "Caution: wet floor", "小籠包（10個）". */
  const labelled = async (s: string): Promise<Said> => {
    // "(小寫) ¥15500.00"
    const front = /^\(([^()]{1,24})\) ?([^()]+)$/u.exec(s);
    const what = front && phrase(front[1]!, source, written);
    if (what) {
      const rest = await labelled(front[2]!);
      if (rest !== null) return isEast(target) && target !== "ko" ? `（${what}）${rest}` : `(${inBrackets(what)}) ${rest}`;
    }
    const extra = /^([^()]{2,40}?) ?\(([^()]+)\)$/u.exec(s);
    if (extra && phrase(extra[1]!, source, written)) {
      const [name, more] = [await sentence(extra[1]!), await sentence(extra[2]!)];
      if (name !== null && more !== null) return isEast(target) && target !== "ko" ? `${name}（${more}）` : `${name} (${inBrackets(more)})`;
    }
    // "Best regards, Laura Jensen", "Laura Jensen, Branch Manager"
    const pair = isEast(target) && !isEast(source) && /^([^,]{3,40}), ([^,]{3,40})$/u.exec(s);
    if (pair) {
      const [one, two] = [phrase(pair[1]!, source, written), phrase(pair[2]!, source, written)];
      const comma = target === "zh" ? "，" : "、";
      const person = (x: string): boolean => isName(x) || (capitals(x).includes(x) && models.length === 1 && sounded(models[0]!.say(calm(x).text).text, target, true));
      if (one && !two && person(pair[2]!)) return `${one}${comma}${pair[2]!}`;
      if (two && !one && person(pair[1]!)) return `${pair[1]!}${comma}${two}`;
      // "WHITMORE, DANIEL"
      if (!one && !two && person(pair[1]!) && person(pair[2]!)) return s;
    }
    // "Contract No. LA-2026-0417"
    const tag = /^(.{2,30}(?:no\.?|number|nr\.?|id|code|番号|編號|编号|號碼|号码)) ?(#?[A-Z\d][A-Z\d./-]*\d[A-Z\d/-]*)$/iu.exec(s);
    const name = tag ? phrase(tag[1]!, source, written) : null;
    if (name) return `${name}${isEast(target) ? "：" : ": "}${tag![2]!}`;
    const m = /^([^:：]{1,40}?)\s?[:：]\s*(\S.*)$/u.exec(s);
    if (!m || /\d$/.test(m[1]!) || /^\/\//.test(m[2]!) || (m[1]!.match(/ /g)?.length ?? 0) > 5 || phrase(s, source, "en")) return sentence(s);
    const named = isNamed(m[1]!, m[2]!, isEast(source));
    let value = named && isEast(target) ? m[2]! : await labelled(m[2]!);
    // How it is read, and how it is written.
    if (named && !isEast(target) && value !== null && value !== m[2]) value = `${value.replace(/\.$/, "")} (${m[2]!})`;
    // "Pet deposit: $300.00.": the sum stays as it is, the end of the sentence doesn't.
    if (value !== null && (target === "zh" || target === "ja")) value = value.replace(/(?<=[\d%)）])\.$/, "。");
    // "承租人（乙方）：王小明"
    const label = m[1]!.endsWith(")") ? await labelled(m[1]!) : await sentence(m[1]!);
    // Only what is on both sides of the mark in both languages.
    return label !== null && value !== null ? `${label.replace(/[。.]$/, "")}${isEast(target) && target !== "ko" ? "：" : ": "}${value}` : null;
  };

  // "Beispiel GmbH · Musterweg 7 · 00000 Musterstadt": each by itself.
  const cells = text.split(/( [·•|∙‧] )/);
  if (cells.length > 2) {
    const each: (string | null)[] = [];
    for (const [i, c] of cells.entries()) each.push(i % 2 || !c.trim() ? c : await block(c, from, to, paper, load, signal));
    return each.some((c, i) => c !== null && c !== cells[i]) ? each.map((c, i) => c ?? cells[i]!).join("") : null;
  }
  // "□事假 ☑特休 □病假": what can be ticked, each by itself.
  const ticks = text.split(/(?=[□■☐☑☒▢✓✔])/u).map((t) => t.trim()).filter(Boolean);
  if (ticks.filter((t) => /^[□■☐☑☒▢✓✔] ?[\p{L}\d]/u.test(t)).length > 1) {
    const each: string[] = [];
    let some = false;
    for (const t of ticks) {
      const [, mark, own] = /^([□■☐☑☒▢✓✔]?) *(.*)$/su.exec(t)!;
      const said = own ? await block(own, from, to, paper, load, signal) : "";
      if (said !== null && said !== own) some = true;
      each.push(`${mark}${mark && !(isEast(target) && target !== "ko") ? " " : ""}${said ?? own}`);
    }
    return some ? each.join("  ") : null;
  }
  // The head of a column, not the opposite of yes.
  if (text === "No.") return phrase("Number", "en", written) ?? own;
  const [mark, rest] = bullet(text);
  let some = false;
  const out: string[] = [];
  const whole = phrase(rest, source, written);
  if (whole) return mark + ending(whole, rest, source, isEast(target) && target !== "ko");
  const parted = sentences(rest).map((s) => labels(s, source));
  const lines = parted.flat();
  for (const s of lines) {
    const said = await labelled(s);
    // Better in the wrong language than with the wrong number.
    out.push(said ?? s);
    if (said !== null) some = true;
  }
  return some ? mark + out.join(parted.some((p) => p.length > 1) ? "  " : isEast(target) && target !== "ko" ? "" : " ") : null;
}

const STRANGE = /[\uFFFD\p{So}\p{Co}\p{Cn}]|[^\p{Script=Latin}\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Common}\p{Script=Inherited}]/u;
/** Translates with `spans` taken out; null when something is missing afterwards. */
function attempt(text: string, spans: readonly Span[], facts: readonly Fact[], to: Lang, model: Model): Said {
  const { text: open, stands } = standIn(text, spans);
  const r = model.say(open, (piece) => numberGuard(piece, [...numbersOf(facts), ...stands.map((_, i) => `${MARK}${i + 1}`)], MARK));
  if (!r.ended || r.text === "") return null;
  // Broken letters, and signs that come from nowhere.
  for (const c of r.text) if (STRANGE.test(c) && !text.includes(c)) return null;
  const { text: said, missing } = check(r.text, facts, to);
  return missing.length === 0 ? putBack(said, stands) : null;
}
