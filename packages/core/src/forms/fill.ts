/** From a data card to the blanks of a form, each value in the notation its blank asks for. */
import type { Locale } from "@freedomscan/schema";
import { isValidCnResidentId, isValidHkId, isValidTwNationalId, isValidUsSsn } from "../pii.ts";
import { parseIso } from "../util/dates.ts";
import { foldAccents, squash, toHalfWidth } from "../util/text.ts";
import { splitAddress, type AddressParts } from "./address.ts";
import { ageOn, dateLook, datePart, dateText } from "./dates.ts";
import { firstAndMiddle, hasTwoFamilyNames, isNativeName, splitName, spoken } from "./names.ts";
import { countryOf, plain, stateCode, type Country } from "./places.ts";
import { addressKind, rowsOf, understandForm, type Understood } from "./read.ts";
import type { Asked, CardKey, Doubt, FilledBlank, FormBlank, FormCard, FormOptions } from "./types.ts";

/** From here on a value is put in, and from there on it stands without a second look. */
const FILL = 0.5;
const SURE = 0.8;

/** A value of the card made ready, before it is written the way the blank wants it. */
interface Made {
  value: string | boolean;
  key: CardKey | "today";
  /** Multiplies the confidence of the label. */
  trust: number;
  doubt?: Doubt;
  parts?: string[];
}
type Lacking = { missing: CardKey };
type Result = Made | Lacking | null;
const isMade = (r: Result): r is Made => r !== null && "value" in r;

/** What the card holds, with the names taken apart once. */
class Holder {
  private readonly map = new Map<CardKey, string>();
  constructor(card: FormCard) {
    for (const v of card.values) {
      const text = typeof v.value === "string" ? v.value : (v.value[0] ?? "");
      if (text.trim() && !this.map.has(v.key)) this.map.set(v.key, squash(text));
    }
  }
  get(key: CardKey): string | undefined {
    return this.map.get(key);
  }

  /** Family, given and whole name in one script; `derived` where the card only has the whole one. */
  name(latin: boolean): { full?: string; family?: string; given?: string; derived: boolean; sure: boolean } | null {
    const full = [this.get("fullName"), this.get("latinName")].find((n) => n !== undefined && isNativeName(n) !== latin);
    const [family, given] = (["familyName", "givenName"] as const).map((k) => this.get(k)).map((n) => (n !== undefined && isNativeName(n) !== latin ? n : undefined));
    if (!full && !family && !given) return null;
    const cut = full ? splitName(full, hasTwoFamilyNames(countryOf(this.get("nationality") ?? "")?.iso3)) : { sure: true };
    const whole = full ?? (latin ? squash(`${given ?? ""} ${family ?? ""}`) : `${family ?? ""}${given ?? ""}`);
    return { full: whole, family: family ?? cut.family, given: given ?? cut.given, derived: !(family && given), sure: Boolean(family && given) || cut.sure };
  }
}

const isLatinLocale = (l: Locale): boolean => !/^(?:zh|ja|ko)/.test(l);

/** 「張小明」 on a form in Chinese, "Hsiao-Ming Chang" on one in English. */
function wantsLatin(u: Understood, all: readonly Understood[]): boolean {
  if (u.asks === "latinName" || u.asks === "latinFamilyName" || u.asks === "latinGivenName") return true;
  if (isLatinLocale(u.locale) && !u.read.cjk) return true;
  // "姓 Family name", "名 Given name" beside a passport number: an arrival card wants it as in the passport.
  return u.bilingual && u.asks !== "name" && all.some((x) => x.asks === "passportNumber");
}

/** "Chang, Hsiao-Ming" where the label puts the last name first, "Müller, Anna" for "Name, Vorname". */
function nameInOrder(u: Understood, n: { full?: string; family?: string; given?: string }): string | undefined {
  const { family, given } = n;
  const label = plain(`${u.field.label ?? ""} ${u.field.hint ?? ""}`);
  if (!family || !given || isNativeName(family)) return n.full;
  const familyFirst = /\blast (?:name )?(?:and )?(?:,)?(?:first|given)|surname (?:and )?(?:first|given)|last first|family name (?:and )?(?:first|given)|nachname vorname|name (?:und )?vorname|familienname (?:und )?vorname|zuname (?:und )?vorname|nom (?:s )?(?:et )?prenom|apellidos? (?:s )?(?:y )?nombre|cognome (?:e )?nome/.test(label);
  if (familyFirst) return /^(?:fr|it|es)$/.test(u.locale) ? `${family} ${given}` : `${family}, ${given}`;
  // The whole name as its owner confirmed it on the card, "Wang Ming" as well as "Anna M. Miller Jr."; a passport's capitals are only put in order.
  return n.full && !/,/.test(n.full) && !/^[^a-z]*$/.test(n.full) ? n.full : `${given} ${family}`;
}

function nameFor(u: Understood, asks: Asked, card: Holder, all: readonly Understood[]): Result {
  const latin = wantsLatin(u, all);
  const n = card.name(latin);
  const lacks: CardKey = latin && card.name(false) ? "latinName" : asks === "familyName" ? "familyName" : asks === "givenName" ? "givenName" : "fullName";
  if (!n) {
    // Who only has a name in Latin letters writes that one on a form in Chinese, too; who has another sees that it is marked.
    const other = !latin && asks === "name" ? card.name(true) : null;
    return other?.full ? { value: spoken(other.full), key: card.get("fullName") ? "fullName" : "latinName", trust: 0.6, doubt: "kind" } : { missing: lacks };
  }
  const key: CardKey = latin && card.get("latinName") ? "latinName" : "fullName";
  const one = (value: string | undefined, own: CardKey): Result => (value ? { value: spoken(value), key: n.derived ? key : own, trust: n.sure ? 1 : 0.7, ...(n.sure ? {} : { doubt: "derived" as const }) } : { missing: own });
  const middleAsked = all.some((x) => (x.asks === "middleName" || x.asks === "middleInitial") && x.field.section === u.field.section);
  switch (asks) {
    case "familyName":
    case "latinFamilyName":
      return one(n.family, "familyName");
    case "givenName":
    case "latinGivenName":
      return one(n.given && middleAsked ? firstAndMiddle(n.given).first : n.given, "givenName");
    case "middleName":
    case "middleInitial": {
      const middle = n.given ? firstAndMiddle(n.given).middle : undefined;
      if (!middle) return null;
      return one(asks === "middleInitial" ? middle.slice(0, 1).toUpperCase() : middle, "givenName");
    }
    case "latinName":
      return n.full ? { value: n.full, key, trust: 1 } : { missing: "latinName" };
    default: {
      const value = nameInOrder(u, n);
      return value ? { value: latin ? spoken(value) : value, key: card.get("fullName") || latin ? key : "familyName", trust: 1 } : { missing: "fullName" };
    }
  }
}

const SEX_WORDS: Record<Locale, readonly [string, string]> = {
  en: ["Male", "Female"], "zh-Hant": ["男", "女"], "zh-Hans": ["男", "女"], ja: ["男", "女"], ko: ["남", "여"], de: ["männlich", "weiblich"],
  fr: ["masculin", "féminin"], es: ["masculino", "femenino"], it: ["maschile", "femminile"], pt: ["masculino", "feminino"],
};
const MALE = /^(?:m|male|man|boy|男|男性|남|남자|남성|mannlich|homme|masculin|masculino|hombre|varon|maschile|maschio|uomo|homem|h|mr|herr|m r|monsieur|sr|senor|signor|sig|先生)$/;
const FEMALE = /^(?:f|female|woman|girl|女|女性|여|여자|여성|w|weiblich|femme|feminin|femenino|mujer|femminile|femmina|donna|mulher|feminino|mrs|ms|miss|frau|mme|madame|sra|senora|signora|sig ra|女士|小姐)$/;

/** Which sex an option means; undefined: another answer. */
function sexOf(option: string): "M" | "F" | undefined {
  const t = plain(option).replace(/^\d+ /, "");
  if (MALE.test(t)) return "M";
  if (FEMALE.test(t)) return "F";
  // "Male (M)", 「男 Male」, "M - Male"
  const words = t.split(/[ ]+/).flatMap((w) => w.match(/[a-z]+|[^a-z\d]+/g) ?? []);
  const m = words.some((w) => MALE.test(w));
  const f = words.some((w) => FEMALE.test(w));
  return m && !f ? "M" : f && !m ? "F" : undefined;
}
const sexValue = (s: string | undefined): "M" | "F" | undefined => (s ? sexOf(s) : undefined);

/** The option that says what is wanted. */
function choose(f: FormBlank, test: (text: string) => boolean): string | undefined {
  const at = (f.options ?? []).findIndex((o, i) => test(f.optionLabels?.[i] ?? o) || test(o));
  return at < 0 ? undefined : f.options![at];
}

function sexFor(u: Understood, card: Holder): Result {
  const sex = sexValue(card.get("sex"));
  if (!sex) return { missing: "sex" };
  const f = u.field;
  const title = u.asks === "title";
  if (f.kind === "checkbox") {
    // One box of two: the other one stays as it is.
    const mine = sexOf(f.label ?? "");
    return mine === sex && !(title && sex === "F" && /mrs|miss|小姐/.test(plain(f.label ?? ""))) ? { value: true, key: "sex", trust: title ? 0.8 : 1 } : null;
  }
  if (f.options?.length) {
    const own = choose(f, (o) => sexOf(o) === sex && !(title && /^(?:mrs|miss)$/.test(plain(o))));
    return own === undefined ? null : { value: own, key: "sex", trust: title ? 0.8 : 1 };
  }
  if (title) return null;
  const words = SEX_WORDS[u.locale];
  return { value: f.maxLength === 1 && isLatinLocale(u.locale) ? (u.locale === "de" && sex === "F" ? "W" : sex) : words[sex === "M" ? 0 : 1], key: "sex", trust: 1 };
}

/** The language a word is written in: on a card in two languages beside a passport number, the one everybody at the border reads. */
const writes = (u: Understood, all: readonly Understood[]): Locale => (u.bilingual && all.some((x) => x.asks === "passportNumber") ? u.latin : u.locale);

const inLocale = (c: Country, l: Locale): string => c.names[l][0]!;

function countryFor(u: Understood, key: CardKey, text: string, people: boolean, locale: Locale): Result {
  const c = countryOf(text);
  const f = u.field;
  if (!c) return f.options?.length ? null : { value: text, key, trust: 0.9 };
  if (f.options?.length) {
    const own = choose(f, (o) => countryOf(o)?.iso3 === c.iso3 || plain(o).split(" ").some((w) => w === c.iso3.toLowerCase()));
    return own === undefined ? null : { value: own, key, trust: 1 };
  }
  if (f.maxLength === 3) return { value: c.iso3, key, trust: 1 };
  if (f.maxLength === 2) return { value: c.iso2, key, trust: 1 };
  const words = people ? c.people[locale] : undefined;
  if (words) {
    // French, Spanish and their neighbours agree with "nationality", not with the person.
    const [man, woman] = words[0]!;
    return { value: locale === "en" || locale === "de" ? man : woman, key, trust: 1 };
  }
  return { value: inLocale(c, locale), key, trust: 1 };
}

const digits = (s: string): string => s.replace(/\D/g, "");
export const isMobile = (p: string): boolean | undefined => {
  const d = toHalfWidth(p).replace(/[^\d+]/g, "");
  if (/^(?:\+?886|0)9\d{8}$/.test(d) || /^(?:\+?86)?1[3-9]\d{9}$/.test(d) || /^(?:\+?81|0)[789]0\d{8}$/.test(d) || /^(?:\+?82|0)1[016789]\d{7,8}$/.test(d) || /^(?:\+49|0049|0)1[567]\d{7,9}$/.test(d) || /^(?:\+33|0033|0)[67]\d{8}$/.test(d) || /^(?:\+34)?[67]\d{8}$/.test(d) || /^(?:\+44|0)7\d{9}$/.test(d) || /^(?:\+852)?[5-79]\d{7}$/.test(d)) return true;
  if (/^(?:\+?886|0)[2-8]\d{7,8}$/.test(d) || /^(?:\+49|0049|0)[2-9]\d{5,}$/.test(d) || /^(?:\+33|0033|0)[1-59]\d{8}$/.test(d) || /^(?:\+81|0)[1-9]\d{8}$/.test(d)) return false;
  // American numbers don't tell.
  return undefined;
};

function phoneFor(u: Understood, card: Holder, all: readonly Understood[]): Result {
  const phone = card.get("phone");
  const home = card.get("homePhone");
  const fit = (value: string): string => {
    const max = u.field.maxLength;
    if (max === undefined || value.length <= max) return value;
    const d = digits(value);
    if (d.length <= max) return d;
    // "+886 912 345 678" in ten cells is 0912345678.
    const local = value.startsWith("+") ? d.replace(/^(?:886|81|82|49|33|44|39)/, "0").replace(/^(?:86|1|34|351|852)(?=\d{8,})/, "") : d;
    return local;
  };
  if (u.asks === "homePhone") {
    if (home) return { value: fit(home), key: "homePhone", trust: 1 };
    return phone && isMobile(phone) !== true ? { value: fit(phone), key: "phone", trust: 0.7, doubt: "kind" } : { missing: "homePhone" };
  }
  if (u.asks === "mobile") {
    if (!phone) return { missing: "phone" };
    return isMobile(phone) === false ? null : { value: fit(phone), key: "phone", trust: 1 };
  }
  // 「電話」 beside 「手機」 is the one at home.
  const both = all.some((x) => x !== u && x.asks === "mobile" && x.whose === "own");
  if (both && home) return { value: fit(home), key: "homePhone", trust: 0.95 };
  if (both && phone && isMobile(phone) === true) return { missing: "homePhone" };
  if (phone) return { value: fit(phone), key: "phone", trust: 1 };
  return home ? { value: fit(home), key: "homePhone", trust: 1 } : { missing: "phone" };
}

/** Whose number the label wants: that of a passport is no identity card, a tax number no social security number. */
function idFits(label: string, id: string, region: string | undefined): boolean {
  const t = plain(label);
  const s = id.replace(/[\s.-]/g, "").toUpperCase();
  if (/social security|\bssn\b|\bss\b/.test(t)) return isValidUsSsn(id);
  if (/香港/.test(label)) return isValidHkId(s);
  if (/身分證|國民身|身份證|統一編號|統一證號|居留證/.test(label)) return isValidTwNationalId(s) || (/身份證/.test(label) && (isValidHkId(s) || isValidCnResidentId(s))) || (region === "HK" && isValidHkId(s));
  if (/身份证|公民身份/.test(label)) return isValidCnResidentId(s);
  if (/個人番号|マイナンバー/.test(label)) return /^\d{12}$/.test(s);
  if (/주민등록|주민번호/.test(label)) return /^\d{13}$/.test(s);
  if (/\bcodice fiscale\b|\bcod fiscale\b/.test(t)) return /^[A-Z]{6}\d{2}[A-Z]\d{2}[A-Z]\d{3}[A-Z]$/.test(s);
  if (/\bcpf\b/.test(t)) return /^\d{11}$/.test(s);
  if (/\b(?:dni|nie|nif)\b/.test(t)) return /^[XYZKLM]?\d{7,8}[A-Z]$/.test(s);
  if (/\bcurp\b/.test(t)) return /^[A-Z]{4}\d{6}[A-Z0-9]{8}$/.test(s);
  if (/ausweis/.test(t)) return /^[A-Z0-9]{9,10}$/.test(s);
  return true;
}

function idFor(u: Understood, card: Holder, region: string | undefined): Result {
  const id = card.get("idNumber");
  const label = `${u.field.label ?? u.name} ${u.field.hint ?? ""}`;
  if (!id) return { missing: "idNumber" };
  if (!idFits(label, id, region)) return null;
  const max = u.field.maxLength;
  const short = id.replace(/[\s().-]/g, "");
  return { value: max !== undefined && id.length > max && short.length <= max ? short : id, key: "idNumber", trust: 1 };
}

function addressFor(u: Understood, asks: Asked, address: AddressParts, all: readonly Understood[]): Result {
  const key: CardKey = "address";
  const made = (value: string | undefined, trust = 1): Result => (value ? { value, key, trust, ...(trust < 1 ? { doubt: "derived" as const } : {}) } : { missing: key });
  const own = (a: Asked) => all.some((x) => x.asks === a && x.whose === "own" && x.field.section === u.field.section);
  const f = u.field;
  const guess = address.loose ? 0.8 : 1;
  switch (asks) {
    case "street": {
      if (own("houseNumber") && address.streetName) return made(address.streetName);
      if (own("unit") && address.unit) return made(address.street);
      return made(address.street ? (address.unit ? `${address.street}, ${address.unit}` : address.street) : undefined, address.loose && address.city ? guess : 1);
    }
    case "houseNumber":
      return address.number ? made(address.number) : null;
    case "unit":
      return address.unit ? made(address.unit) : null;
    case "district":
      return made(address.district);
    case "city":
      return made(f.options?.length ? choose(f, (o) => plain(o) === plain(address.city ?? "")) : address.city, guess);
    case "state": {
      if (!address.state) return { missing: key };
      const code = stateCode(address.state);
      if (f.options?.length) {
        const pick = choose(f, (o) => (code ? stateCode(o) === code || plain(o).split(" ")[0] === code.toLowerCase() : plain(o) === plain(address.state!)));
        return pick === undefined ? null : made(pick);
      }
      return made(code && (f.maxLength === undefined || f.maxLength >= address.state.length) ? address.state : (code ?? address.state));
    }
    case "postalCode": {
      if (!address.postalCode) return { missing: key };
      const max = f.maxLength;
      const bare = address.postalCode.replace(/[\s-]/g, "");
      return made(max !== undefined && address.postalCode.length > max ? (bare.length <= max ? bare : /^\d{5}-/.test(address.postalCode) && max === 5 ? address.postalCode.slice(0, 5) : undefined) : address.postalCode);
    }
    case "cityLine": {
      const { city, state, postalCode } = address;
      if (!city) return { missing: key };
      if (state && stateCode(state)) return made(squash(`${city}, ${state}${/zip|postal|post/.test(plain(f.label ?? "")) ? ` ${postalCode ?? ""}` : ""}`), guess);
      return made(squash(`${postalCode ?? ""} ${city}${state ? ` (${state})` : ""}`));
    }
    case "country": {
      if (!address.country) return null;
      return countryFor(u, key, address.country, false, writes(u, all));
    }
    default:
      // Whole, as on the card, unless the postal code has a place of its own.
      return address.postalCode && !own("postalCode") ? { value: "", key, trust: 1 } : made(address.line);
  }
}

function valueFor(u: Understood, asks: Asked, card: Holder, all: readonly Understood[], opts: FormOptions, country: string | undefined): Result {
  const f = u.field;
  const date = (key: CardKey | "today", iso: string | undefined): Result => {
    if (!iso || !parseIso(iso)) return key === "today" ? null : { missing: key };
    const own = dateLook(f);
    const look = own.roc || own.era || own.pattern || u.locale !== "zh-Hant" || /西元|公元/.test(`${f.label ?? ""} ${f.hint ?? ""}`) || !rocForm(all) ? own : { ...own, roc: true, named: true };
    const doubt = key === "today" ? ({ doubt: "today" } as const) : {};
    if (f.units?.length) {
      const parts = f.units.map((unit) => datePart(iso, unit, look));
      if (parts.some((p) => p === null)) return null;
      return { value: parts.join(" "), parts: parts as string[], key, trust: look.era && !f.units.includes("era") ? 0.7 : 1, ...doubt };
    }
    if (u.part) {
      const one = datePart(iso, u.part, look, f);
      return one === null ? null : { value: one, key, trust: 1, ...doubt };
    }
    const text = dateText(iso, look, f, u.locale, country);
    return text === null ? null : { value: text, key, trust: 1, ...doubt };
  };
  switch (asks) {
    case "name":
    case "familyName":
    case "givenName":
    case "middleName":
    case "middleInitial":
    case "latinName":
    case "latinFamilyName":
    case "latinGivenName":
      return nameFor(u, asks, card, all);
    case "sex":
    case "title":
      return sexFor(u, card);
    case "birthDate":
      return date("birthDate", card.get("birthDate"));
    case "age": {
      const born = card.get("birthDate");
      if (!born) return { missing: "birthDate" };
      const n = opts.today ? ageOn(born, opts.today) : null;
      return n === null ? null : { value: String(n), key: "birthDate", trust: 1 };
    }
    case "birthPlace": {
      const place = card.get("birthPlace");
      if (!place) return { missing: "birthPlace" };
      const wantsCountry = /country|國家|国家|\bpays|\bpais|land\b|\bstato\b/.test(plain(f.label ?? ""));
      const c = countryOf(place);
      if (f.options?.length || (wantsCountry && c)) return countryFor(u, "birthPlace", place, false, writes(u, all));
      return { value: place, key: "birthPlace", trust: wantsCountry && !c ? 0.7 : 1 };
    }
    case "nationality": {
      const n = card.get("nationality");
      return n ? countryFor(u, "nationality", n, !/country|國別|国别|國家|国家|\bpays|\bpais|land\b/.test(plain(f.label ?? "")), writes(u, all)) : { missing: "nationality" };
    }
    case "address":
    case "street":
    case "houseNumber":
    case "unit":
    case "district":
    case "city":
    case "state":
    case "postalCode":
    case "cityLine":
    case "country": {
      const text = card.get("address");
      if (!text) return { missing: "address" };
      const r = addressFor(u, asks, splitAddress(text), all);
      // Nothing had to be taken out of it: as it stands on the card.
      return isMade(r) && r.value === "" ? { ...r, value: text.replace(/\s*\n\s*/g, ", ") } : r;
    }
    case "phone":
    case "mobile":
    case "homePhone":
      return phoneFor(u, card, all);
    case "email": {
      const e = card.get("email");
      return e ? { value: e, key: "email", trust: 1 } : { missing: "email" };
    }
    case "idNumber":
      return idFor(u, card, opts.region);
    case "passportNumber": {
      const n = card.get("passportNumber");
      return n ? { value: n.replace(/\s/g, ""), key: "passportNumber", trust: 1 } : { missing: "passportNumber" };
    }
    case "passportExpiry":
      return date("passportExpiry", card.get("passportExpiry"));
    case "passportIssueDate":
      return date("passportIssueDate", card.get("passportIssueDate"));
    case "licenseNumber": {
      const n = card.get("driversLicenseNumber");
      return n ? { value: n, key: "driversLicenseNumber", trust: 1 } : { missing: "driversLicenseNumber" };
    }
    case "licenseExpiry":
      return date("driversLicenseExpiry", card.get("driversLicenseExpiry"));
    case "employer":
    case "occupation": {
      const n = card.get(asks);
      return n ? { value: n, key: asks, trust: 1 } : { missing: asks };
    }
    case "today":
      return date("today", opts.today);
    default:
      return null;
  }
}

/** A form that counts one of its dates from 1912 counts all of them that way. */
const rocForm = (all: readonly Understood[]): boolean =>
  all.some((x) => {
    if (x.locale !== "zh-Hant" || !(x.part === "year" || x.field.units?.includes("year"))) return false;
    const text = `${x.field.label ?? ""} ${x.field.hint ?? ""}`;
    return (/民\s*國/.test(text) && !/西元/.test(text)) || (x.part === "year" && x.field.maxLength === 3);
  });

/** Two things asked for in one blank: "Name and address", 「出生年月日／年齡」. */
function several(u: Understood, card: Holder, all: readonly Understood[], opts: FormOptions, country: string | undefined): Result {
  const asks = u.also!;
  // Either of two papers will do: the first one the card has.
  if (asks.every((a) => a === "idNumber" || a === "passportNumber" || a === "licenseNumber")) {
    const got = asks.map((a) => valueFor(u, a, card, all, opts, country)).find(isMade);
    return got ? { ...got, trust: 0.95 } : { missing: "idNumber" };
  }
  if (asks.every((a) => a === "phone" || a === "mobile" || a === "homePhone")) return valueFor({ ...u, asks: "phone" }, "phone", card, all, opts, country);
  // "First name and middle initial": who has no second name leaves it out.
  if (asks.includes("givenName") && asks.every((a) => a === "givenName" || a === "middleName" || a === "middleInitial")) {
    const given = card.name(wantsLatin(u, all))?.given;
    const first = nameFor({ ...u, asks: "givenName" }, "givenName", card, all);
    if (!isMade(first) || !given) return first;
    const { first: one, middle } = firstAndMiddle(given);
    return { ...first, value: spoken([one, middle && asks.includes("middleInitial") ? middle.slice(0, 1).toUpperCase() : middle].filter(Boolean).join(" ")) };
  }
  if (asks.every((a) => a === "sex" || a === "title")) return sexFor({ ...u, asks: "sex" }, card);
  if (u.field.kind !== "text" || u.field.maxLength !== undefined) return null;
  const made = asks.map((a) => valueFor(u, a, card, all, opts, country));
  if (!made.every(isMade) || made.length > 3) return null;
  return { value: made.map((m) => String(m.value)).join(u.field.multiline ? "\n" : isLatinLocale(u.locale) ? ", " : "　"), key: made[0]!.key, trust: 0.75, doubt: "label" };
}

/** The country the form itself speaks of: American forms write the month first wherever they are read. */
function formCountry(all: readonly Understood[], region: string | undefined): string | undefined {
  const text = all.map((u) => plain(u.field.label ?? "")).join(" | ");
  if (/\bzip\b|\bssn\b|social security/.test(text)) return "US";
  if (/\bpostcode\b/.test(text)) return "GB";
  return region && region.length === 2 && region !== "cn" ? region.toUpperCase() : region === "cn" ? "CN" : undefined;
}

/** Does the value fit into the blank? */
function tooLong(f: FormBlank, r: Made): boolean {
  if (f.maxLength === undefined || typeof r.value !== "string" || f.options?.length || f.units?.length) return false;
  return Array.from(r.value).length > f.maxLength;
}

/**
 * What of the card goes into which blank, one result for every blank and in the same order. Blanks that hold
 * something already are left alone.
 */
export function fillFromCard(fields: readonly FormBlank[], card: FormCard, opts: FormOptions = {}): FilledBlank[] {
  const all = understandForm(fields, opts);
  const holder = new Holder(card);
  const country = formCountry(all, opts.region);
  const age = holder.get("birthDate") && opts.today ? ageOn(holder.get("birthDate")!, opts.today) : null;
  const kinds: string[] = [];
  /** Not a word of Chinese, Japanese or Korean on it. */
  const foreign = !all.some((u) => u.read.cjk || !isLatinLocale(u.locale));
  const out = all.map((u): FilledBlank => {
    const { name, asks, whose, confidence, locale, field: f } = u;
    const none: FilledBlank = { name, asks, whose, confidence, locale, value: null, key: null, sure: false };
    if (!asks || whose !== "own" || confidence < FILL || f.readOnly || f.kind === "signature" || f.kind === "button" || asks === "signature") return none;
    if (f.value !== undefined && f.value !== "" && f.value !== false) return none;
    // The pupil of a school form is not the parent who fills it in.
    if (u.ofPupil && card.relation !== "child" && age !== null && age >= 25) return { ...none, whose: "other" };
    const r = u.also ? several(u, holder, all, opts, country) : valueFor(u, asks, holder, all, opts, country);
    if (!r) return none;
    if (!isMade(r)) return f.kind === "checkbox" && r.missing !== "sex" ? none : { ...none, missing: r.missing };
    // A box says yes or no. "Signature date" above it is no reason to tick it.
    if (f.kind === "checkbox" && r.value !== true) return none;
    if (tooLong(f, r)) return none;
    let trust = r.trust;
    let doubt = r.doubt;
    if (asks === "address") {
      const kind = addressKind(f);
      // One address for two questions: the first gets it, the others are for the user to look at.
      if (kinds.length && !kinds.includes(kind)) [trust, doubt] = [trust * 0.7, "kind"];
      kinds.push(kind);
    }
    if (u.read.own === "maybe") [trust, doubt] = [trust * 0.8, doubt ?? "person"];
    // Who reads a form in English may not read the address on it.
    if (foreign && typeof r.value === "string" && isNativeName(r.value)) [trust, doubt] = [trust * 0.7, "kind"];
    const c = confidence * trust;
    if (c < FILL) return none;
    const sure = c >= SURE && doubt !== "today";
    return { ...none, value: r.value, key: r.key, confidence: Math.round(c * 100) / 100, sure, ...(sure ? {} : { doubt: doubt ?? "label" }), ...(r.parts ? { parts: r.parts } : {}) };
  });
  inThree(all, holder, opts).forEach((value, i) => (out[i] = { ...out[i]!, asks: "idNumber", whose: "own", value, key: "idNumber", confidence: 0.95, sure: true }));
  return out;
}

/** An American social security number in three fields beside each other, for 3, 2 and 4 digits. */
function inThree(all: readonly Understood[], card: Holder, opts: FormOptions): ReadonlyMap<number, string> {
  const out = new Map<number, string>();
  for (const row of rowsOf(all.map((u) => u.field))) row.forEach((i, k) => {
    const own = [i, row[k + 1], row[k + 2]].map((n) => (n === undefined ? undefined : all[n]));
    const first = own[0]!;
    if (first.asks !== "idNumber" || first.whose !== "own" || !own.every((u, n) => u && u.field.kind === "text" && u.field.maxLength === [3, 2, 4][n] && !u.field.value && !u.field.readOnly)) return;
    const whole = idFor({ ...first, field: { ...first.field, maxLength: 11 } }, card, opts.region);
    const n = isMade(whole) ? digits(String(whole.value)) : "";
    if (n.length === 9) [n.slice(0, 3), n.slice(3, 5), n.slice(5)].forEach((part, j) => out.set(row[k + j]!, part));
  });
  return out;
}

/** One value of the card, written the way a blank wants it: what is offered when the blank is tapped. */
export interface CardChoice {
  key: CardKey | "today";
  value: string;
  parts?: string[];
  /** It is what the blank asks for, or of the same sort. */
  fits: boolean;
}

const SHOWN: readonly [Asked, CardKey | "today"][] = [
  ["name", "fullName"], ["latinName", "latinName"], ["familyName", "familyName"], ["givenName", "givenName"], ["birthDate", "birthDate"], ["phone", "phone"], ["homePhone", "homePhone"], ["email", "email"], ["address", "address"], ["idNumber", "idNumber"], ["passportNumber", "passportNumber"], ["passportExpiry", "passportExpiry"], ["passportIssueDate", "passportIssueDate"], ["licenseNumber", "driversLicenseNumber"], ["licenseExpiry", "driversLicenseExpiry"], ["nationality", "nationality"], ["birthPlace", "birthPlace"], ["employer", "employer"], ["occupation", "occupation"], ["sex", "sex"], ["today", "today"],
];
/** What is of the same sort is offered first: another name for a name, not a passport number. */
const KIN: readonly (readonly Asked[])[] = [
  ["name", "latinName", "familyName", "givenName", "latinFamilyName", "latinGivenName", "middleName"],
  ["birthDate", "passportExpiry", "passportIssueDate", "licenseExpiry", "today"],
  ["phone", "homePhone", "mobile", "workPhone", "fax", "email"],
  ["address", "street", "city", "district", "cityLine", "postalCode", "state", "country"],
  ["nationality", "country", "birthPlace"],
  ["idNumber", "passportNumber", "licenseNumber"],
  ["employer", "occupation"],
];
const kin = (a: Asked, b: Asked | null): boolean => b !== null && KIN.some((g) => g.includes(a) && g.includes(b));
const DATES = new Set<Asked>(["birthDate", "passportExpiry", "passportIssueDate", "licenseExpiry", "today"]);

/** Everything the card has for a text blank, what the blank asks for first. */
export function cardChoices(fields: readonly FormBlank[], name: string, card: FormCard, opts: FormOptions = {}): CardChoice[] {
  const all = understandForm(fields, opts);
  const u = all.find((x) => x.name === name);
  if (!u || u.field.kind !== "text") return [];
  const holder = new Holder(card);
  const country = formCountry(all, opts.region);
  const isDate = Boolean(u.field.units?.length || u.part || (u.asks && DATES.has(u.asks)));
  // "Emergency contact" asks for somebody: a name first, then how to reach them, and nothing else about them.
  const person = !isDate && u.asks === null && u.whose === "other";
  const wanted = SHOWN.filter(([a]) => (isDate ? DATES.has(a) : person ? kin(a, "name") || kin(a, "phone") : u.asks !== null || a !== "today"));
  const first = u.asks && !wanted.some(([a]) => a === u.asks) ? ([[u.asks, "address"]] as [Asked, CardKey][]) : [];
  const asked = person ? "name" : u.asks;
  const rank = ([a]: readonly [Asked, CardKey | "today"]) => (a === asked ? 0 : kin(a, asked) ? 1 : 2);
  const list = [...first, ...[...wanted].sort((a, b) => rank(a) - rank(b))];
  const out: CardChoice[] = [];
  for (const [asks, key] of list) {
    if (key !== "today" && asks !== u.asks && !holder.get(key)) continue;
    // Its own label decides about the notation, not about the value.
    const r = valueFor({ ...u, asks }, asks, holder, all, opts, country);
    if (!isMade(r) || typeof r.value !== "string" || tooLong(u.field, r) || out.some((c) => c.value === r.value)) continue;
    out.push({ key: r.key, value: r.value, ...(r.parts ? { parts: r.parts } : {}), fits: rank([asks, key]) < 2 });
  }
  return out;
}

/** Words of a blank that takes a day, whichever one it is: "Appointment date", 「預約日期」. */
const DAY_WORDS = /日期|日付|年月日|날짜|일자|\b(?:date|datum|fecha|data)\b/i;

/** Whether a calendar helps with a blank. */
export function takesDate(f: FormBlank, asks: Asked | null = null): boolean {
  if (f.kind !== "text") return false;
  if (f.units?.length || (asks && DATES.has(asks))) return true;
  return !f.multiline && (DAY_WORDS.test(foldAccents(f.label ?? "")) || dateLook(f).pattern !== null);
}

/** A day the user chose (YYYY-MM-DD), written the way the blank wants it. null: it has no room for one. */
export function dateFor(fields: readonly FormBlank[], name: string, iso: string, opts: FormOptions = {}): { value: string; parts?: string[] } | null {
  const all = understandForm(fields, opts);
  const u = all.find((x) => x.name === name);
  if (!u || u.field.kind !== "text") return null;
  const r = valueFor({ ...u, asks: "today" }, "today", new Holder({ values: [] }), all, { ...opts, today: iso }, formCountry(all, opts.region));
  return isMade(r) && typeof r.value === "string" && !tooLong(u.field, r) ? { value: r.value, ...(r.parts ? { parts: r.parts } : {}) } : null;
}
