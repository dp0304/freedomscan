import type { Locale } from "@freedomscan/schema";
import type { LocalText } from "./client-types.ts";

/** English, Traditional or Simplified Chinese; other languages get English. */
export function say(locale: Locale | undefined, text: LocalText): string {
  return locale === "zh-Hant" || locale === "zh-Hans" ? text[locale] : text.en;
}

/** Fill `{name}` places. */
export function fill(text: string, values: Record<string, string | number>): string {
  return text.replace(/\{(\w+)\}/g, (all, key: string) => (key in values ? String(values[key]) : all));
}

/** Goes next to every result a model had a part in (§8.12). */
export const NOTICE: Record<Locale, string> = {
  en: "Made by AI, may be wrong",
  "zh-Hant": "由 AI 產生，可能有錯",
  "zh-Hans": "由 AI 生成，可能有错",
  ja: "AIが作成しました。誤りを含む場合があります",
  ko: "AI가 만든 내용으로 틀릴 수 있습니다",
  es: "Creado por IA; puede contener errores",
  pt: "Criado por IA; pode conter erros",
  fr: "Produit par l’IA, peut contenir des erreurs",
  de: "Von KI erstellt, kann Fehler enthalten",
  it: "Creato dall’IA, può contenere errori",
};
