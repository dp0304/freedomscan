/**
 * Addresses of the web, codes, phone numbers, names: what no translation may touch. The network sees
 * "X1" instead, which it carries over reliably, and gets the text back afterwards.
 */
import { isEast, readAmount, writeAmount, type Lang } from "./numbers.ts";

export interface Span {
  at: number;
  end: number;
  say: string;
}
export const MARK = "X";

const ENDS = "com|org|net|gov|edu|info|app|dev|io|co|tw|cn|jp|kr|hk|sg|de|fr|es|it|pt|br|uk|us|eu|ch|at|nl|be|ca|au";
const WEB = new RegExp(`(?:https?://|www\\.)[\\w\\-./?%&=#~:+@!$,;]*[\\w/]|(?<![\\w@.-])(?:[a-zA-Z0-9-]+\\.)+(?:${ENDS})(?:/[\\w\\-./?%&=#~:+]*[\\w/])?(?![\\w-])`, "g");
const MAIL = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g;
const FILE = /(?<![\w.])[\w-]+\.(?:pdf|docx?|xlsx?|pptx?|jpe?g|png|zip|txt|csv)(?!\w)/gi;
const HANDLE = /(?<![\w.])[@#][\p{L}_][\p{L}\w]+/gu;
const BANK = /(?<![A-Za-z0-9])[A-Z]{2}\d{2}(?: ?[A-Z0-9]{4}){2,7}(?: ?[A-Z0-9]{1,4})?(?![A-Za-z0-9])/g;
const PHONE = /(?<![\d.,A-Za-z-])(?:\+\d{1,3}[ -]?)?(?:\(\d{1,5}\)[ -]?)?\d{2,5}(?:[ -]\d{2,5}){1,6}(?![\d.,]*\d|[ -]?[A-Za-z]{0,2}\d)/g;
/** Accounts: "185-618291-312". */
const ACCOUNT = /(?<![\w.,-])\d{2,}(?:-\d{2,})+(?![\w-])/g;
const CODE = /(?<![A-Za-z0-9])[A-Za-z0-9]+(?:[-/_.][A-Za-z0-9]+)*(?![A-Za-z0-9])/g;
/** "5ml", "3rd", "10am", "30-day", "10x15cm": numbers with something behind them. */
export const COUNTED = /^\d+(?:[.,/]\d+)?(?:-?(?:st|nd|rd|th|am|pm|a\.m|p\.m|m?g|kg|[mk]?l|cm|mm|km|m|h|hr|hrs|min|mins|sec|s|k|x|C|F|e|er|ème|kWh|kW|W|V|A|Hz|GB|MB|TB|EUR|USD|NTD|TWD|[xX×]\d+[a-z]*)|-[a-z]+(?:-[a-z]+)*)$/i;
/** "$1,8S0.00": a number the scanner couldn't read. Nobody guesses it. */
const UNREAD = /(?<![\p{L}\d.,])[$€£¥]?\d+(?:[.,][\dA-Za-z]+)+(?![\p{L}\d])/gu;
/** Cards and accounts with only their last figures: "**** 0000". */
const MASKED = /(?<![\p{L}\d*•●])(?:(?:[*•●]{2,}|[xX]{3,})[ -]?)+\d{2,6}(?!\d)/gu;
/** "200 x 100 cm", "M6 x 40": how large a thing is. A network makes "200 times 100" of it. */
const SIZE_UNIT = "mm|cm|dm|km|m|in|ft|[\"″]|inch(?:es)?|公[釐厘分尺]|毫米|[厘釐]米|米|センチ|ミリ|メートル";
const SIZED = new RegExp(`(?<![\\p{L}\\d.,])(?:M|Ø ?)?\\d+(?:[.,]\\d+)?(?: ?(?:${SIZE_UNIT}))?(?: ?[x×✕*] ?\\d+(?:[.,]\\d+)?(?: ?(?:${SIZE_UNIT})(?![\\p{L}\\d]))?){1,3}(?![\\p{L}\\d]|[.,]\\d)`, "gu");
/** The code of a bank may have no figure in it. */
export const SWIFT = /(?<=\b(?:BIC|SWIFT)(?:[ /-]?(?:BIC|SWIFT|[Cc]ode))?[ :.]{0,3})[A-Z]{6}[A-Z\d]{2}(?:[A-Z\d]{3})?(?![A-Za-z\d])/g;
/** What stands in front of a number, joined by a dot. */
const NUMBERED = /^(?:no|nr|art|abs|sec|ch|fig|tab|vol|pp?|s|núm|n)\.\d+$/i;

const TITLE = "Mr|Mrs|Ms|Miss|Dr|Prof|Sir|Herrn?|Frau|Monsieur|Madame|Mme|M|Sr|Sra|Señor|Señora|Signora?|Sig|Dott|Senhora?";
const NAME = "\\p{Lu}[\\p{L}'’-]+";
const TITLED = new RegExp(`(?<!\\p{L})(?:${TITLE})\\.? ((?:\\p{Lu}\\. ?)*${NAME}(?: (?:\\p{Lu}\\.|van|von|de|da|di|la|${NAME})){0,3})(?!\\p{L})`, "gu");
const DEAR = /^(?:Dear|Hi|Hello|Liebe[r]?|Cher|Chère|Querid[oa]|Estimad[oa]|Car[oa]|Gentile|Prezad[oa]) (\p{Lu}[\p{L}'’-]+(?: \p{Lu}[\p{L}'’-]+)?)(?=[,:!]?$|, )/gu;
/** "Harbour View Properties Ltd." */
const COMPANY = /(?<![\p{L}\d])(?:(?:\p{Lu}[\p{L}\d&'’.-]*|&|and|of|de|e|y|und|et),? ){1,6}(?:Ltd|Limited|Inc|LLC|LLP|PLC|Corp|Corporation|GmbH|AG|KG|S\.?A\.?S?|S\.?L\.?U?|S\.?r\.?l|S\.?p\.?A|Lda|Ltda|Pty Ltd)(?![\p{L}\d])\.?/gu;
/** With a capital only because a sentence starts there. */
const START = /^(?:The|This|Between|By|From|To|At|With|For|If|When|As|In|On|Please|Dear|Pay|Contact|And|and|of|Our|Your|Der|Die|Das|Le|La|El|Il|O|A) /;
const NOBODY = /^(?:Sir|Madam|Sirs|Customers?|Clients?|Guests?|Parents?|Tenants?|Colleagues?|All|Team|Applicants?|Students?|Residents?|Members?|Valued|Friends?|Neighbou?rs?|Hiring|Damen|Herr|Frau|Kund\p{L}+|Kolleg\p{L}+|Eltern|Monsieur|Madame|Client\p{L}*|Señor\p{L}*|Signor\p{L}*|Senhor\p{L}*|Mr|Mrs|Ms|Miss|Dr|Prof)(?!\p{L})/u;

/** "48 Maple Street, Flat 6B": a letter has to arrive. */
export const STREET = /(?<![\d.,])\d+[\w-]*,? (?:\p{Lu}[\p{L}.'’-]* ){1,4}(?:Street|St|Road|Rd|Avenue|Ave|Lane|Ln|Drive|Dr|Boulevard|Blvd|Way|Court|Ct|Place|Pl|Square|Sq)(?!\p{L})\.?(?:,? (?:Flat|Apt\.?|Apartment|Suite|Unit|Room|Rm\.?|Floor) [\w-]+)?/gu;

const TOWN = "\\p{Lu}[\\p{L}'’-]+(?: (?:\\p{Lu}[\\p{L}'’-]+|am|an der|sur|de|del|di|do|da))*";
/** Streets as they are written in other languages, and towns behind their postal code. */
const STREETS: Partial<Record<Lang, RegExp>> = {
  de: /(?<!\p{L})\p{Lu}[\p{L}-]*(?:straße|strasse|str\.|weg|platz|allee|gasse|ring|damm|ufer) \d+ ?[a-z]?(?![\p{L}\d])/gu,
  fr: /(?<![\p{L}\d])\d+(?: ?(?:bis|ter))?,? (?:rue|avenue|av\.|boulevard|bd|place|chemin|allée|impasse|quai|route) (?:(?:de|du|des|la|le|les|l'|d'|et|\p{Lu}[\p{L}'’-]*) ?)+(?<=\p{L})/giu,
  es: /(?<!\p{L})(?:Calle|C\/|Avenida|Avda\.?|Av\.|Plaza|Paseo|Carrera) ?(?:(?:de|del|la|las|los|el|y|\p{Lu}[\p{L}.'’-]*) ?)+,? ?(?:n\.?[ºo] ?)?\d+(?!\d)/gu,
  it: /(?<!\p{L})(?:Via|Viale|Piazza|Piazzale|Corso|Largo|Vicolo) (?:(?:di|del|della|dei|delle|d'|\p{Lu}[\p{L}.'’-]*) ?)+,? ?(?:n\.? ?)?\d+(?!\d)/gu,
  pt: /(?<!\p{L})(?:Rua|Avenida|Av\.|Praça|Travessa|Largo|Alameda|Estrada) (?:(?:de|do|da|dos|das|e|\p{Lu}[\p{L}.'’-]*) ?)+,? ?(?:n\.?[ºo] ?)?\d+(?!\d)/gu,
};
const TOWNS = new RegExp(`(?<![\\p{L}\\d.,-])(?:[A-Z]{1,2}-)?(?:\\d{5}|\\d{4}-\\d{3}) ${TOWN}(?!\\p{L})`, "gu");
/** Firms and addresses of a text in another Western language: they arrive as they are, however many networks there are on the way. */
export function placesIn(text: string, from: Lang): Span[] {
  const spans: Span[] = [];
  if (isEast(from) || from === "en") return spans;
  for (const re of [COMPANY, STREETS[from], TOWNS]) {
    if (!re) continue;
    for (const m of text.matchAll(re)) {
      const front = re === COMPANY ? (START.exec(m[0])?.[0].length ?? 0) : 0;
      const [at, end] = [m.index + front, m.index + m[0].trimEnd().length];
      const own = text.slice(at, end);
      if ((re !== COMPANY || /^\p{Lu}.* /u.test(own)) && spans.every((s) => end <= s.at || at >= s.end)) spans.push({ at, end, say: own });
    }
  }
  return spans;
}

/** `text` is one clean sentence; `names` have been found in it. */
export function protectedIn(text: string, from: Lang, to: Lang, names: readonly string[] = []): Span[] {
  const spans: Span[] = [];
  const add = (at: number, own: string): void => {
    if (spans.every((s) => at + own.length <= s.at || at >= s.end)) spans.push({ at, end: at + own.length, say: own });
  };
  const all = (re: RegExp, good: (s: string) => boolean = () => true): void => {
    for (const m of text.matchAll(re)) if (good(m[0])) add(m.index, m[0]);
  };
  all(MAIL);
  all(WEB);
  all(FILE);
  all(HANDLE);
  all(BANK);
  all(SWIFT);
  all(MASKED);
  if (from === "en" && isEast(to)) all(STREET);
  for (const m of text.matchAll(SIZED))
    if (spans.every((s) => m.index + m[0].length <= s.at || m.index >= s.end))
      spans.push({ at: m.index, end: m.index + m[0].length, say: m[0].replace(/ ?[x×✕*] ?/g, " × ").replace(/\d+[.,]\d+/g, (n) => ((a) => (a ? writeAmount(a, to) : n))(readAmount(n, from))) });
  all(PHONE, (s) => {
    const n = s.replace(/\D/g, "").length;
    if (n < 7 || /^\d{4}-\d{1,2}-\d{1,2}$/.test(s) || /^(?:19|20)\d\d-(?:19|20)\d\d$/.test(s)) return false;
    // "1 234 567" is a number where thousands are set apart.
    return !(from === "fr" && /^[1-9]\d{0,2}(?: \d{3})+$/.test(s));
  });
  all(ACCOUNT, (s) => s.replace(/\D/g, "").length > 7 && !/^(?:\d{4}-\d{1,2}-\d{1,2}|(?:19|20)\d\d-(?:19|20)\d\d)$/.test(s));
  // An extension is no address.
  const extension = from === "ja" || from === "zh" ? /(?:内線|內線|分機|分机) ?(\d{1,5})番?/g : from === "en" ? /\b(?:extension|ext\.?) ?(\d{1,5})(?!\d)/gi : null;
  if (extension) for (const m of text.matchAll(extension)) spans.push({ at: m.index, end: m.index + m[0].length, say: (to === "zh" ? "分機" : to === "ja" ? "内線" : to === "en" ? "extension " : "ext. ") + m[1]! });
  all(UNREAD, (s) => /\d[A-Za-z]|[A-Za-z]\d/.test(s) && !COUNTED.test(s));
  all(CODE, (s) => /\d/.test(s) && /[A-Za-z]/.test(s) && !COUNTED.test(s) && !NUMBERED.test(s));
  if (!isEast(from) && isEast(to)) for (const re of [TITLED, DEAR]) for (const m of text.matchAll(re)) if (!NOBODY.test(m[1]!)) add(m.index + m[0].length - m[1]!.length, m[1]!);
  if (!isEast(from) && isEast(to))
    for (const m of text.matchAll(COMPANY)) {
      const front = START.exec(m[0])?.[0].length ?? 0;
      // The dot belongs to "Ltd." and to the sentence.
      const own = m[0].slice(front).replace(/\.$/, (dot) => (m.index + m[0].length === text.length ? "" : dot));
      if (/^\p{Lu}.* /u.test(own)) add(m.index + front, own);
    }
  for (const n of names) for (let at = text.indexOf(n); at >= 0; at = text.indexOf(n, at + n.length)) if (!/\p{L}/u.test(text[at + n.length] ?? "")) add(at, n);
  return spans.sort((a, b) => a.at - b.at);
}

/** The sentence with stand-ins, and what they stand for. */
export function standIn(text: string, spans: readonly Span[]): { text: string; stands: string[] } {
  let out = "";
  let from = 0;
  const stands: string[] = [];
  for (const s of [...spans].sort((a, b) => a.at - b.at)) {
    out += `${text.slice(from, s.at)}${MARK}${stands.push(s.say)}`;
    // Not "X1" and "2" → "X12".
    if (/^[A-Za-z0-9]/.test(text.slice(s.end))) out += " ";
    from = s.end;
  }
  return { text: out + text.slice(from), stands };
}
/** Null when one of them is lost or comes twice. */
export function putBack(said: string, stands: readonly string[]): string | null {
  const seen = new Set<number>();
  let twice = false;
  /** Where the last one ended, and with what. */
  let last = { end: -1, own: "" };
  const text = said.replace(new RegExp(`${MARK}(\\d+)`, "g"), (mark, d: string, at: number) => {
    const n = Number(d);
    if (seen.has(n) || n < 1 || n > stands.length) twice = true;
    seen.add(n);
    const own = stands[n - 1] ?? "";
    // "2026年3月9日上午9:00" is "March 9, 2026 9:00 a.m." and not 20269:00.
    const apart = at === last.end && /[A-Za-z\d]$/.test(last.own) && /^[A-Za-z\d]/.test(own) ? " " : "";
    last = { end: at + mark.length, own };
    return apart + own;
  });
  return !twice && seen.size === stands.length ? text : null;
}
