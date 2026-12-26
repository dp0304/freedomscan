/** Where the values of a data card come from: papers in the library, and what is typed into a form. Nothing is kept before the user agrees. */
import type { DocumentType, Field } from "@freedomscan/schema";
import { findMrz } from "../mrz.ts";
import { isValidCnResidentId, isValidTwNationalId } from "../pii.ts";
import type { OcrPage } from "../types.ts";
import { findDates, isIsoDate } from "../util/dates.ts";
import { squash } from "../util/text.ts";
import { dateLook } from "./dates.ts";
import { fillFromCard, isMobile } from "./fill.ts";
import { isNativeName, splitName } from "./names.ts";
import { countryOf } from "./places.ts";
import { understandForm, type Understood } from "./read.ts";
import type { CardKey, FormBlank, FormCard, FormOptions } from "./types.ts";

/** Numbers that open doors: shown masked, and in the edition for China kept only after a consent of its own (§8.14). */
const SENSITIVE: ReadonlySet<CardKey> = new Set<CardKey>(["idNumber", "passportNumber", "driversLicenseNumber"]);
export const isSensitiveKey = (key: CardKey): boolean => SENSITIVE.has(key);

/** Papers a card can be made from. */
export const CARD_SOURCES: readonly DocumentType[] = ["passport", "id_card", "drivers_license"];

export interface CardOffer {
  key: CardKey;
  value: string;
  /** How well it was read, 0..1. */
  confidence: number;
  sensitive: boolean;
}

/** The values a passport, an identity card or a driving licence has for a card. `pages`: its text, for the name in Latin letters. */
export function cardOffers(doc: { type: DocumentType; fields: readonly Field[]; pages?: OcrPage[] }): CardOffer[] {
  if (!CARD_SOURCES.includes(doc.type)) return [];
  const out: CardOffer[] = [];
  const add = (key: CardKey, value: string | undefined, confidence: number) => {
    const text = value && squash(value);
    if (text && !out.some((o) => o.key === key)) out.push({ key, value: text, confidence, sensitive: isSensitiveKey(key) });
  };
  const field = (key: string): { text: string; confidence: number } | undefined => {
    const f = doc.fields.find((x) => x.key === key);
    return f && f.value !== null && String(f.value).trim() ? { text: String(f.value), confidence: f.confirmed ? 1 : f.confidence } : undefined;
  };
  const take = (key: CardKey, from: string) => {
    const f = field(from);
    if (f) add(key, f.text, f.confidence);
  };

  const name = field("name");
  const mrz = doc.pages ? findMrz(doc.pages) : null;
  if (name && isNativeName(name.text)) {
    add("fullName", name.text, name.confidence);
    const own = splitName(name.text);
    if (own.sure) {
      add("familyName", own.family, name.confidence);
      add("givenName", own.given, name.confidence);
    }
    if (mrz?.surname) add("latinName", printedName(doc.pages!, mrz.surname, mrz.givenNames) ?? `${mrz.surname}${mrz.givenNames ? `, ${mrz.givenNames}` : ""}`, mrz.valid ? 0.97 : 0.8);
  } else if (name) {
    add("fullName", name.text, name.confidence);
    if (mrz?.surname && mrz.givenNames && !name.text.includes(",")) {
      const cased = (s: string) => new RegExp(s.replace(/[^A-Za-z]+/g, "[^A-Za-z]+"), "i").exec(name.text)?.[0] ?? s;
      add("familyName", cased(mrz.surname), mrz.valid ? 0.97 : 0.8);
      add("givenName", cased(mrz.givenNames), mrz.valid ? 0.97 : 0.8);
    }
  }
  take("birthDate", "birthDate");
  take("sex", "sex");
  if (doc.type === "passport") {
    take("nationality", "nationality");
    take("passportNumber", "passportNumber");
    take("passportIssueDate", "issueDate");
    take("passportExpiry", "expiryDate");
  } else if (doc.type === "id_card") {
    take("idNumber", "idNumber");
    take("address", "address");
    const id = field("idNumber")?.text.replace(/\s/g, "") ?? "";
    // Residents who are citizens of another country have a card with a number of its own kind.
    if (isValidCnResidentId(id)) add("nationality", "CHN", 0.95);
    else if (/^[A-Z][12]/.test(id) && isValidTwNationalId(id)) add("nationality", "TWN", 0.95);
  } else {
    take("driversLicenseNumber", "licenseNumber");
    take("driversLicenseExpiry", "expiryDate");
    take("address", "address");
  }
  return out;
}

/** "CHANG, HSIAO-MING" as the passport prints it: the machine-readable lines have no hyphens. */
function printedName(pages: readonly OcrPage[], surname: string, given: string): string | undefined {
  if (!given) return undefined;
  const parts = (s: string) => s.replace(/[^A-Z]+/g, "[\\s-]*");
  const re = new RegExp(`\\b${parts(surname)}\\s*,\\s*${parts(given)}\\b`, "i");
  for (const p of pages) for (const l of p.lines ?? []) {
    const m = re.exec(l.text);
    if (m) return squash(m[0]).replace(/\s*,\s*/, ", ");
  }
  return undefined;
}

/** What a typed text is worth on a card; undefined: not in the shape it has to have. */
function asCardValue(u: Understood, key: CardKey, typed: string, opts: FormOptions): string | undefined {
  const text = squash(typed);
  if (!text) return undefined;
  switch (key) {
    case "birthDate":
    case "passportExpiry":
    case "passportIssueDate":
    case "driversLicenseExpiry": {
      if (u.part || u.field.units?.length || u.field.cells) return undefined;
      const units = dateLook(u.field).pattern?.units;
      const order = units ? (units[0] === "month" ? "MDY" : units[0] === "day" ? "DMY" : "YMD") : opts.region === "US" ? "MDY" : undefined;
      const [d] = findDates(text, { ...(order ? { order } : {}), roc: u.locale === "zh-Hant" });
      return d && d.precision === "day" && isIsoDate(d.iso) ? d.iso : undefined;
    }
    case "email":
      return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(text) ? text : undefined;
    case "phone":
    case "homePhone":
      return text.replace(/\D/g, "").length >= 7 ? text : undefined;
    case "sex":
      return /^(?:m|male|男|남|männlich|masculin|masculino|maschile)$/i.test(text) ? "M" : /^(?:f|w|female|女|여|weiblich|féminin|femenino|femminile|feminino)$/i.test(text) ? "F" : undefined;
    case "nationality":
      return countryOf(text)?.iso3 ?? text;
    case "fullName":
    case "latinName":
      return /\d/.test(text) || !/\p{L}/u.test(text) ? undefined : text;
    case "idNumber":
    case "passportNumber":
    case "driversLicenseNumber":
      return text.replace(/\D/g, "").length >= 4 ? text : undefined;
    default:
      return /\p{L}/u.test(text) ? text : undefined;
  }
}

const KEEPS: Partial<Record<NonNullable<Understood["asks"]>, CardKey>> = {
  name: "fullName", latinName: "latinName", birthDate: "birthDate", sex: "sex", nationality: "nationality", birthPlace: "birthPlace", address: "address", phone: "phone", mobile: "phone", homePhone: "homePhone", email: "email", idNumber: "idNumber",
  passportNumber: "passportNumber", passportExpiry: "passportExpiry", passportIssueDate: "passportIssueDate", licenseNumber: "driversLicenseNumber", licenseExpiry: "driversLicenseExpiry", employer: "employer", occupation: "occupation",
};

/**
 * What was typed into a form and the card doesn't know yet, for "keep it for the next form?". Only from blanks
 * that are surely about the person, and only what has the shape of such a value.
 */
export function learnFromForm(fields: readonly FormBlank[], typed: Readonly<Record<string, string | boolean | undefined>>, card: FormCard, opts: FormOptions = {}): CardOffer[] {
  const blank = fields.map(({ value: _, ...f }) => f);
  const all = understandForm(blank, opts);
  const known = new Set(card.values.filter((v) => (typeof v.value === "string" ? v.value.trim() : v.value.length)).map((v) => v.key));
  const out: CardOffer[] = [];
  const add = (key: CardKey, value: string | undefined) => {
    if (value && !known.has(key) && !out.some((o) => o.key === key)) out.push({ key, value, confidence: 1, sensitive: isSensitiveKey(key) });
  };
  const text = (u: Understood | undefined): string => (u && typeof typed[u.name] === "string" ? squash(typed[u.name] as string) : "");
  for (const u of all) {
    if (u.whose !== "own" || !u.asks || u.also || u.confidence < 0.8 || u.read.own === "maybe" || !text(u)) continue;
    let key = KEEPS[u.asks];
    if (!key) continue;
    if (key === "phone" && isMobile(text(u)) === false) key = "homePhone";
    // A name in Latin letters on a form in English belongs beside the one in Chinese.
    if (u.asks === "name" && known.has("fullName") && !isNativeName(text(u)) && card.values.some((v) => v.key === "fullName" && isNativeName(String(v.value)))) key = "latinName";
    add(key, asCardValue(u, key, text(u), opts));
  }
  if (!known.has("address")) {
    const one = (asks: Understood["asks"]) => text(all.find((u) => u.whose === "own" && u.asks === asks && u.confidence >= 0.8));
    const [street, number, city, state, code, line] = [one("street"), one("houseNumber"), one("city"), one("state"), one("postalCode"), one("cityLine")];
    const first = [street, number].filter(Boolean).join(" ");
    if (first && !isNativeName(first) && (line || (city && code))) add("address", `${first}, ${line || (/^[A-Z]{2}$/.test(state) || opts.region === "US" ? `${city}, ${state} ${code}` : `${code} ${city}`)}`);
  }
  // It must come out of the card again the way it went in.
  return out.filter((o) => {
    const back = fillFromCard(blank, { values: [...card.values, { key: o.key, value: o.value }] }, opts);
    return back.some((b) => b.value !== null);
  });
}
