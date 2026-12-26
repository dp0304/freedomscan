/**
 * A filing rule as a sentence: "收據，商家是「Uber」". The same words in a list, an editor, for screen readers and as the
 * name of the rule, on the phone and in the browser. The pieces stand in the catalog of the app under these names.
 */
import type { DocumentType, FilingRule } from "@freedomscan/schema";
import { ruleAsks, type RuleAsks } from "./filing.ts";

export type RuleWordKey =
  | `ru.s.${"or" | "quote" | "word" | "shop" | "sender" | "both" | "words" | "amount" | "from" | "to" | "between" | "people" | "others" | "and" | "either"}`
  | `ru.offer${"" | ".both" | ".sender" | ".kind"}`;

export interface RuleWords {
  locale: string;
  t(key: RuleWordKey, params?: Record<string, string | number>): string;
  docType(type: DocumentType): string;
  number(n: number, options?: Intl.NumberFormatOptions): string;
}

/** Who writes these is a shop; anybody else is a sender. */
const FROM_SHOPS: readonly DocumentType[] = ["receipt", "invoice", "warranty"];

const orList = (w: RuleWords, items: readonly string[]): string => items.reduce((a, b) => w.t("ru.s.or", { a, b }));
/** "Invoice" within a sentence. (ID card stays as it is, and so do the nouns of German.) */
function kindWithin(w: RuleWords, kind: DocumentType): string {
  const word = w.docType(kind);
  return w.locale !== "de" && /^[A-Z][a-z]/.test(word) ? word.charAt(0).toLowerCase() + word.slice(1) : word;
}
const money = (w: RuleWords, n: number): string => w.number(n, { maximumFractionDigits: 2 });

export function amountText(w: RuleWords, from: number | null, to: number | null): string {
  if (from !== null && to !== null) return w.t("ru.s.between", { from: money(w, from), to: money(w, to) });
  return from !== null ? w.t("ru.s.from", { from: money(w, from) }) : to !== null ? w.t("ru.s.to", { to: money(w, to) }) : "";
}

export const isShopRule = (asks: Pick<RuleAsks, "kinds">): boolean => asks.kinds.length > 0 && asks.kinds.every((k) => FROM_SHOPS.includes(k));

/** What a paper has to be. `any`: one of these is enough. */
export function asksText(w: RuleWords, asks: RuleAsks, any: boolean): string {
  const quote = (key: "ru.s.quote" | "ru.s.word", items: readonly string[]) => orList(w, items.map((text) => w.t(key, { text })));
  const kind = asks.kinds.length > 0 ? orList(w, asks.kinds.map((k, i) => (i === 0 ? w.docType(k) : kindWithin(w, k)))) : "";
  const from = asks.senders.length > 0 ? w.t(isShopRule(asks) ? "ru.s.shop" : "ru.s.sender", { names: quote("ru.s.quote", asks.senders) }) : "";
  const parts = [
    ...(kind && from && !any ? [w.t("ru.s.both", { kind, from })] : [kind, from]),
    asks.from !== null || asks.to !== null ? w.t("ru.s.amount", { amount: amountText(w, asks.from, asks.to) }) : "",
    asks.words.length > 0 ? w.t("ru.s.words", { words: quote("ru.s.word", asks.words) }) : "",
    asks.people.length > 0 ? w.t("ru.s.people", { names: quote("ru.s.quote", asks.people) }) : "",
    asks.others.length > 0 ? w.t("ru.s.others", { count: asks.others.length }) : "",
  ].filter(Boolean);
  const text = parts.join(w.t(any ? "ru.s.either" : "ru.s.and"));
  return text.charAt(0).toUpperCase() + text.slice(1);
}

export const ruleText = (w: RuleWords, rule: Pick<FilingRule, "conditions" | "match">): string => asksText(w, ruleAsks(rule), rule.match === "any");

/** Chinese stands apart from the Latin letters and digits beside it: "以後 Costco 的收據", "以後全聯的收據". */
const apart = (word: string): string => `${/^[A-Za-z0-9]/.test(word) ? " " : ""}${word}${/[A-Za-z0-9.!)]$/.test(word) ? " " : ""}`;

/** What is offered after a move into the folder `name`: "以後 Costco 的收據都自動放這裡？" */
export function offerText(w: RuleWords, rule: Pick<FilingRule, "conditions" | "match">, name: string): string {
  const { kinds, senders } = ruleAsks(rule);
  const kind = kinds[0] ? kindWithin(w, kinds[0]) : "";
  const sender = senders[0] ? (w.locale.startsWith("zh") ? apart(senders[0]) : senders[0]) : "";
  const what = sender ? w.t(kind ? "ru.offer.both" : "ru.offer.sender", { kind, sender }) : w.t("ru.offer.kind", { kind });
  return w.t("ru.offer", { name, what });
}
