/**
 * @freedomscan/i18n — 10 UI locales (§4.3): en, zh-Hans, zh-Hant, ja, ko, es, pt, fr, de, it.
 * Ships the SHARED catalog (domain terms every client needs: document types, fields, folders,
 * capture modes, use cases, shortcuts, plans, sync states, AI permission levels, reminders,
 * storage providers, common actions, the §12.10 copy and §13.17 empty/error states).
 * Apps add their own screen strings via `createTranslator(locale, extra)`.
 *
 * Key namespaces: docType.* field.* folder.* mode.* use.* shortcut.* plan.* sync.*
 * permission.* reminder.* storage.* common.* status.* error.* empty.*
 *
 * CONTRACT: the exported names and signatures below are relied on by other workstreams.
 * Implement them (you may add optional params and new exports; do not break signatures).
 */
import type { CaptureMode, DefaultFolderKey, DocumentType, Locale, UseCase } from "@freedomscan/schema";

export type { Locale };

const todo = (name: string): never => {
  throw new Error(`@freedomscan/i18n: ${name} is not implemented yet`);
};

export type Messages = Record<string, string>;
export type Params = Record<string, string | number>;

export interface Translator {
  readonly locale: Locale;
  /** ICU-lite: `{name}` interpolation and `{count, plural, one {…} other {…}}`. Missing → en → key. */
  t(key: string, params?: Params): string;
  has(key: string): boolean;
}

export function createTranslator(locale: Locale, extra?: Partial<Record<Locale, Messages>>): Translator {
  return todo("createTranslator");
}

/** Accept-Language / navigator.languages / device locales → best supported locale (zh-TW → zh-Hant…). */
export function negotiateLocale(requested: readonly string[] | string | undefined, available?: readonly Locale[]): Locale {
  return todo("negotiateLocale");
}

/** Endonyms for the language picker, e.g. { "zh-Hant": "繁體中文" }. */
export function localeName(locale: Locale): string {
  return todo("localeName");
}

/** Full catalog for a locale (shared terms only). */
export function getCatalog(locale: Locale): Messages {
  return todo("getCatalog");
}

// Convenience label helpers -------------------------------------------------------
export function docTypeLabel(type: DocumentType, locale: Locale): string {
  return todo("docTypeLabel");
}
export function fieldLabel(key: string, locale: Locale): string {
  return todo("fieldLabel");
}
export function folderLabel(key: DefaultFolderKey, locale: Locale): string {
  return todo("folderLabel");
}
export function modeLabel(mode: CaptureMode, locale: Locale): string {
  return todo("modeLabel");
}
export function useCaseLabel(use: UseCase, locale: Locale): string {
  return todo("useCaseLabel");
}

// Formatting (screens use the regional format; file names always use YYYY-MM-DD) ---------
export function formatDate(
  date: string | Date,
  locale: Locale,
  opts?: { style?: "short" | "medium" | "long"; country?: string },
): string {
  return todo("formatDate");
}
export function formatMoney(amount: number, currency: string, locale: Locale): string {
  return todo("formatMoney");
}
export function formatBytes(bytes: number, locale: Locale): string {
  return todo("formatBytes");
}
/** "還有 255 天" / "in 255 days" / "3 days ago". */
export function formatRelativeDays(target: string | Date, locale: Locale, now?: Date): string {
  return todo("formatRelativeDays");
}
/** Tabular figures hint for amounts & dates (§12.3): returns the number formatted for display. */
export function formatNumber(n: number, locale: Locale, opts?: Intl.NumberFormatOptions): string {
  return todo("formatNumber");
}
