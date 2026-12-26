/**
 * "My data cards" (§8.14): one for each person, and what is on it. Every value was seen and confirmed by the
 * user, and knows the paper it came from. `@freedomscan/core/cards`; where they are kept is the app's affair.
 */
import { ProfileCard, type DocumentMeta, type DocumentType, type ProfileValue } from "@freedomscan/schema";
import { maskValue } from "../pii.ts";
import type { OcrPage } from "../types.ts";
import { CARD_SOURCES, type CardOffer, cardOffers, isSensitiveKey } from "./card.ts";
import { countryOf } from "./places.ts";
import type { CardKey } from "./types.ts";

export type Relation = ProfileCard["relation"];
export const RELATIONS: readonly Relation[] = ["self", "spouse", "child", "parent", "other"];

/** The order values are shown in, by what they are about. */
export const CARD_GROUPS: readonly { id: "person" | "contact" | "papers" | "work"; keys: readonly CardKey[] }[] = [
  { id: "person", keys: ["fullName", "familyName", "givenName", "latinName", "birthDate", "sex", "nationality", "birthPlace"] },
  { id: "contact", keys: ["address", "phone", "homePhone", "email"] },
  { id: "papers", keys: ["idNumber", "passportNumber", "passportIssueDate", "passportExpiry", "driversLicenseNumber", "driversLicenseExpiry"] },
  { id: "work", keys: ["employer", "occupation"] },
];
export const CARD_KEYS: readonly CardKey[] = CARD_GROUPS.flatMap((g) => g.keys);
export const DATE_KEYS: ReadonlySet<CardKey> = new Set<CardKey>(["birthDate", "passportIssueDate", "passportExpiry", "driversLicenseExpiry"]);
/** Asked for on nearly every form: what a card that is typed starts with. */
export const FIRST_KEYS: readonly CardKey[] = ["fullName", "birthDate", "phone", "address", "email", "idNumber"];

/** A value the user is asked to confirm. */
export interface Draft {
  key: CardKey;
  value: string;
  /** Read well enough that nothing has to be checked: 0..1. */
  confidence: number;
  documentId?: string;
  /** Day the paper was scanned. */
  date?: string;
}

/** What the papers of one person have for a card. The first paper that knows a value has it: a passport before a driving licence. */
export function draftsOf(papers: readonly { id: string; type: DocumentType; meta: Pick<DocumentMeta, "fields">; capturedAt: string; pages?: OcrPage[] }[]): Draft[] {
  const out = new Map<CardKey, Draft>();
  for (const p of [...papers].sort((a, b) => CARD_SOURCES.indexOf(a.type) - CARD_SOURCES.indexOf(b.type) || b.capturedAt.localeCompare(a.capturedAt))) {
    const offers: CardOffer[] = cardOffers({ type: p.type, fields: p.meta.fields, ...(p.pages ? { pages: p.pages } : {}) });
    for (const o of offers) {
      const had = out.get(o.key);
      const next: Draft = { key: o.key, value: o.value, confidence: o.confidence, documentId: p.id, date: p.capturedAt.slice(0, 10) };
      if (!had) {
        out.set(o.key, next);
        continue;
      }
      // The name a card is made with is the one in the person's own script; the passport's goes beside it.
      if (o.key === "fullName" && isLatin(had.value) && !isLatin(o.value)) {
        if (!out.has("latinName")) out.set("latinName", { ...had, key: "latinName" });
        out.set("fullName", next);
        for (const k of ["familyName", "givenName"] as const) {
          const own = offers.find((x) => x.key === k);
          if (own) out.set(k, { ...next, key: k, value: own.value });
          else out.delete(k);
        }
      }
    }
  }
  return [...out.values()].sort((a, b) => CARD_KEYS.indexOf(a.key) - CARD_KEYS.indexOf(b.key));
}
const isLatin = (s: string) => /[A-Za-z]/.test(s) && !/[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/.test(s);

/** Whose paper it is, as far as it says so: papers are offered person by person. */
export const holderOf = (meta: Pick<DocumentMeta, "fields">): string => {
  const f = meta.fields.find((x) => (x.key === "name" || x.key === "holder") && x.value !== null);
  return f ? String(f.value).replace(/\s+/g, " ").trim() : "";
};

/** Papers of the same person: the same name, or the same birthday where one paper has the name in Latin letters and the other in the person's own script. */
export function personsOf<P extends { meta: Pick<DocumentMeta, "fields"> }>(papers: readonly P[]): { name: string; papers: P[] }[] {
  const out: { name: string; born: string; papers: P[] }[] = [];
  const same = (s: string) => s.toLowerCase().replace(/[^\p{L}]+/gu, "");
  for (const p of papers) {
    const name = holderOf(p.meta);
    const born = String(p.meta.fields.find((f) => f.key === "birthDate")?.value ?? "");
    const it = out.find((x) => (name !== "" && same(x.name) === same(name)) || (born !== "" && x.born === born && (name === "" || x.name === "" || isLatin(name) !== isLatin(x.name))));
    if (!it) {
      out.push({ name, born, papers: [p] });
      continue;
    }
    it.papers.push(p);
    it.born ||= born;
    if (it.name === "" || (isLatin(it.name) && name !== "" && !isLatin(name))) it.name = name;
  }
  return out.map(({ name, papers: list }) => ({ name, papers: list }));
}

export function newCard(relation: Relation, id: string, now: string): ProfileCard {
  return { id, relation, displayName: "", values: [], updatedAt: now };
}

export const valueOf = (card: Pick<ProfileCard, "values">, key: CardKey): ProfileValue | undefined => card.values.find((v) => v.key === key);
export const textOf = (v: ProfileValue | undefined): string => (v ? (typeof v.value === "string" ? v.value : v.value.join("\n")) : "");

/** The card with values the user has just confirmed. */
export function withValues(card: ProfileCard, drafts: readonly Pick<Draft, "key" | "value" | "documentId" | "date">[], now: string): ProfileCard {
  let { values } = card;
  for (const d of drafts) {
    const value = d.value.trim();
    values = values.filter((v) => v.key !== d.key);
    if (!value) continue;
    values = [...values, { key: d.key, value, sensitive: isSensitiveKey(d.key), ...(d.documentId ? { sourceDocumentId: d.documentId } : {}), ...(d.date ? { sourceDate: d.date } : {}), confirmedAt: now }];
  }
  const name = textOf(values.find((v) => v.key === "fullName"));
  return { ...card, displayName: name || card.displayName, values: [...values].sort((a, b) => CARD_KEYS.indexOf(a.key) - CARD_KEYS.indexOf(b.key)), updatedAt: now };
}

/** §8.14: the edition for China asks once, separately, before the first number that opens doors is kept. */
export const needsConsent = (region: string, card: Pick<ProfileCard, "sensitiveConsentAt">, keys: readonly CardKey[]): boolean => region === "cn" && !card.sensitiveConsentAt && keys.some(isSensitiveKey);

export const maskedValue = (key: CardKey, text: string): string => (isSensitiveKey(key) ? maskValue(text) : text);

/** The words around a value: a day and a sex are kept in a form of their own. */
export interface CardWords {
  date(iso: string): string;
  sex(v: "M" | "F"): string;
  /** null: no name for it in the user's language. */
  country(iso2: string): string | null;
}
export function displayValue(key: CardKey, text: string, words: CardWords): string {
  if (DATE_KEYS.has(key) && /^\d{4}-\d{2}-\d{2}$/.test(text)) return words.date(text);
  if (key === "sex" && (text === "M" || text === "F")) return words.sex(text);
  if (key === "nationality") {
    const c = countryOf(text);
    return (c && words.country(c.iso2)) ?? text;
  }
  return text;
}

/** What is wrong with a value typed by hand; null: nothing. */
export function wrongValue(key: CardKey, text: string): "date" | "email" | null {
  const t = text.trim();
  if (!t) return null;
  if (DATE_KEYS.has(key)) return /^\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])$/.test(t) ? null : "date";
  if (key === "email") return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(t) ? null : "email";
  return null;
}

/** The cards out of their file; what does not have the shape of one is left out rather than losing them all. */
export function parseCards(text: string | null): ProfileCard[] {
  if (!text) return [];
  const data = JSON.parse(text) as { cards?: unknown[] };
  return (Array.isArray(data.cards) ? data.cards : []).flatMap((c) => {
    const r = ProfileCard.safeParse(c);
    return r.success ? [r.data] : [];
  });
}

/** The user first, then the family, the others by name. */
export const inOrder = (cards: readonly ProfileCard[]): ProfileCard[] => [...cards].sort((a, b) => RELATIONS.indexOf(a.relation) - RELATIONS.indexOf(b.relation) || a.displayName.localeCompare(b.displayName));
