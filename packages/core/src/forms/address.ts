/** An address in its parts: forms ask for street, city and postal code on their own, a card has one text. */
import { hasCjk, isHangul, isKana, squash, toHalfWidth } from "../util/text.ts";
import { countries, plain, stateCode } from "./places.ts";

export interface AddressParts {
  /** As it is written, without postal code and country. */
  line: string;
  street?: string;
  /** Street without its number, and the number. */
  streetName?: string;
  number?: string;
  unit?: string;
  district?: string;
  city?: string;
  /** State, province, prefecture. */
  state?: string;
  postalCode?: string;
  country?: string;
  /** City and postal code are only a guess: nothing parts the street from the city. */
  loose?: boolean;
}

const UNIT = /(?:,\s*|\s+)((?:apt|apartment|unit|suite|ste|flat|rm|room|fl|floor|#)\.?\s*#?\s*[\w-]+)$/i;
const SUFFIX = /\b(?:st|street|ave|avenue|rd|road|blvd|boulevard|dr|drive|ln|lane|ct|court|way|pl|place|ter|terrace|cir|circle|hwy|highway|pkwy|parkway|sq|square|loop|trl|trail)\b\.?/gi;

function american(text: string): AddressParts | undefined {
  const m = /^(.+?)[,\s]+([A-Z]{2}|[A-Z][a-z]+(?: [A-Z][a-z]+)?)\.?\s+(\d{5}(?:-\d{4})?)$/.exec(text);
  const state = m && stateCode(m[2]!);
  if (!m || !state) return undefined;
  const rest = m[1]!.replace(/,\s*$/, "");
  const cut = rest.lastIndexOf(",");
  let street = cut > 0 ? rest.slice(0, cut) : rest;
  let city = cut > 0 ? rest.slice(cut + 1).trim() : "";
  let loose = false;
  if (cut < 0) {
    // "2570 24TH STREET ANYTOWN": the city begins behind the last word for a street and its flat.
    const ends = [...rest.matchAll(SUFFIX)].at(-1);
    const from = ends ? ends.index + ends[0].length : -1;
    const flat = from > 0 ? /^\s*(?:(?:apt|unit|suite|ste|#)\.?\s*#?\s*[\w-]+)?/i.exec(rest.slice(from))![0].length : 0;
    if (from > 0 && from + flat < rest.length) {
      city = rest.slice(from + flat).trim();
      street = rest.slice(0, from + flat).trim();
    }
    loose = true;
  }
  const unit = UNIT.exec(street);
  if (unit) street = street.slice(0, unit.index).trim();
  const number = /^(\d+[A-Za-z]?(?:-\d+)?)\s+(.+)$/.exec(street);
  return { line: `${street}${unit ? `, ${unit[1]}` : ""}`, street, ...(number ? { number: number[1]!, streetName: number[2]! } : {}), ...(unit ? { unit: unit[1]! } : {}), ...(city ? { city } : {}), state, postalCode: m[3]!, ...(loose ? { loose } : {}) };
}

const UK_CODE = /\b([A-Z]{1,2}\d[A-Z\d]?)\s*(\d[A-Z]{2})$/;

function british(text: string): AddressParts | undefined {
  const m = UK_CODE.exec(text);
  if (!m) return undefined;
  const parts = text.slice(0, m.index).replace(/[,\s]+$/, "").split(/\s*,\s*/);
  if (parts.length < 2) return undefined;
  const city = parts.at(-1)!;
  const street = parts.slice(0, -1).join(", ");
  const number = /^(\d+[A-Za-z]?)\s+(.+)$/.exec(street);
  return { line: street, street, ...(number ? { number: number[1]!, streetName: number[2]! } : {}), city, postalCode: `${m[1]} ${m[2]}` };
}

/** "Musterstraße 12, 10115 Berlin", "12 rue de la Paix, 75002 Paris", "Rua Augusta 24, 1100-053 Lisboa". */
function european(text: string): AddressParts | undefined {
  const m = /^(.+?)[,\s]+(?:[A-Z]{1,2}-)?(\d{4}-\d{3}|\d{4,5}(?: ?[A-Z]{2})?)\s+([^\d,]+?)(?:\s*\(([A-Z]{2})\)|,\s*([^\d,]+))?$/.exec(text);
  if (!m) return undefined;
  const street = m[1]!.trim();
  const front = /^(\d+\s?(?:bis|ter|[a-z])?)[,\s]+(.+)$/i.exec(street);
  const back = /^(.+?),?\s+(?:n[.°º]?\s*)?(\d+\s?[a-z]?(?:\s?[-/]\s?\d+\s?[a-z]?)?)$/i.exec(street);
  const number = back ? { streetName: back[1]!, number: back[2]! } : front ? { streetName: front[2]!, number: front[1]! } : {};
  const state = m[4] ?? m[5];
  return { line: street, street, ...number, city: m[3]!.trim(), postalCode: m[2]!, ...(state ? { state } : {}) };
}

function chinese(text: string): AddressParts | undefined {
  const t = text.replace(/\s+/g, "");
  const code = /^[〒(（]?(\d{3}(?:-?\d{2,4})?)[)）]?/.exec(t) ?? /(\d{6})$/.exec(t);
  const at = code && /\d$|[)）]$/.test(code[0]) && !/^\d+[號号巷弄樓楼室]/.test(t.slice(code.index)) ? code : null;
  const line = at ? (at.index ? t.slice(0, at.index) : t.slice(at[0].length)) : t;
  const m =
    /^((?:北京|上海|天津|重庆|重慶)市?)(?:市辖区)?([^市县縣]{1,6}?[区區县縣])?(.*)$/.exec(line) ??
    /^(?:(.{2,3}省|(?:内蒙古|广西|西藏|宁夏|新疆)\S{0,4}?自治区))?(.{2,7}?(?:市|自治州|地区))?([^市]{1,6}?[区區县縣市鄉镇鎮])?(.*)$/.exec(line);
  const tw = /^(.{2}[縣市])(.{1,3}?[鄉鎮市區])?(.+)$/.exec(line);
  const parts: { state?: string; city?: string; district?: string; street: string } | undefined = tw && !/省/.test(line.slice(0, 6)) && /[號巷弄樓路街段村里鄰]|臺|縣|區/.test(line)
    ? { city: tw[1]!, ...(tw[2] ? { district: tw[2] } : {}), street: tw[3]! }
    : m && m.length === 4
      ? { state: m[1]!, city: m[1]!, ...(m[2] ? { district: m[2] } : {}), street: m[3]! }
      : m && (m[1] || m[2])
        ? { ...(m[1] ? { state: m[1] } : {}), ...(m[2] ? { city: m[2] } : {}), ...(m[3] ? { district: m[3] } : {}), street: m[4]! }
        : undefined;
  if (!parts) return at ? { line, postalCode: at[1]! } : undefined;
  return { line, ...parts, ...(at ? { postalCode: at[1]! } : {}) };
}

function japanese(text: string): AddressParts | undefined {
  const code = /〒?\s*(\d{3})-?(\d{4})(?!\d)/.exec(text);
  const line = (code ? text.replace(code[0], "") : text).trim();
  const m = /^(東京都|北海道|京都府|大阪府|.{2,3}県)\s*((?:.{1,5}?市.{1,4}?区)|.{1,6}?[市区]|.{1,5}?郡.{1,5}?[町村])?\s*(.*)$/.exec(line);
  if (!m) return code ? { line, postalCode: `${code[1]}-${code[2]}` } : undefined;
  return { line, state: m[1]!, ...(m[2] ? { city: m[2] } : {}), street: m[3]!, ...(code ? { postalCode: `${code[1]}-${code[2]}` } : {}) };
}

function korean(text: string): AddressParts | undefined {
  const code = /[([]?\b(\d{5}|\d{3}-\d{3})\b[)\]]?/.exec(text);
  const line = squash(code ? text.replace(code[0], "") : text);
  const m = /^(\S+(?:특별자치시|특별자치도|특별시|광역시|도|시))\s+((?:\S+[시군구]\s+){1,2})?(.*)$/.exec(line);
  if (!m) return code ? { line, postalCode: code[1]! } : undefined;
  return { line, state: m[1]!, ...(m[2] ? { city: m[2].trim() } : {}), street: m[3]!, ...(code ? { postalCode: code[1]! } : {}) };
}

/** The country at the end of an address, when it names one. */
function withoutCountry(text: string): { text: string; country?: string } {
  const at = Math.max(text.lastIndexOf(","), text.lastIndexOf("\n"));
  const last = text.slice(at + 1).trim();
  if (at < 0 || !last || /\d/.test(last)) return { text };
  const t = plain(last);
  const found = countries().find((c) => c.iso3.toLowerCase() === t || Object.values(c.names).some((n) => n.some((x) => plain(x) === t)));
  return found && !stateCode(last) ? { text: text.slice(0, at).trim(), country: found.iso3 } : { text };
}

export function splitAddress(address: string): AddressParts {
  const all = withoutCountry(toHalfWidth(address).replace(/\s*\n\s*/g, ", ").replace(/,\s*,/g, ",").trim());
  const text = squash(all.text);
  let kana = false;
  let hangul = false;
  for (const c of text) {
    kana ||= isKana(c.codePointAt(0)!);
    hangul ||= isHangul(c.codePointAt(0)!);
  }
  const parts = hangul
    ? korean(text)
    : /〒|東京都|北海道|[^区]{2,3}県|(?:大阪|京都)府/.test(text) || kana
      ? japanese(text)
      : hasCjk(text)
        ? chinese(text)
        : (american(text) ?? british(text) ?? european(text));
  return { line: text, ...parts, ...(all.country ? { country: all.country } : {}) };
}
