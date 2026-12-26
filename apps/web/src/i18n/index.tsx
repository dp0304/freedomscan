import { createContext, useContext, useMemo, type ReactNode } from "react";
import {
  DOCUMENT_FIELDS,
  type CaptureMode,
  type DefaultFolderKey,
  type DocumentType,
  type Field,
  type Locale,
  type PermissionLevel,
  type PlanId,
  type ReminderKind,
  type Shortcut,
  type StorageKind,
  type SyncState,
  type UseCase,
} from "@freedomscan/schema";
import {
  createTranslator,
  docTypeLabel,
  fieldLabel,
  fieldValueLabel,
  folderLabel,
  formatBytes as libFormatBytes,
  formatDate as libFormatDate,
  formatMoney as libFormatMoney,
  formatNumber as libFormatNumber,
  formatRelativeDays as libFormatRelativeDays,
  modeLabel,
  useCaseLabel,
  type NamedCountry,
  type Params,
  type Translator,
} from "@freedomscan/i18n/core";
import { appLanguage, type MessageKey, type Messages } from "./messages.ts";

export type { MessageKey } from "./messages.ts";
export type { Params } from "@freedomscan/i18n/core";

export interface Labels {
  docType(type: DocumentType): string;
  /** `type`: some words are others on another paper (the day of an invoice, the day of a contract). */
  field(key: string, type?: DocumentType): string;
  folderKey(key: DefaultFolderKey, year?: number): string;
  useCase(use: UseCase): string;
  shortcut(s: Shortcut): string;
  sync(s: SyncState): string;
  permission(p: PermissionLevel): string;
  plan(p: PlanId): string;
  storage(k: StorageKind): string;
  mode(m: CaptureMode): string;
  reminder(k: ReminderKind): string;
}

export interface Formatters {
  date(d: string | Date, style?: "short" | "medium" | "long"): string;
  dateTime(d: string | Date): string;
  time(d: string | Date): string;
  money(amount: number, currency: string): string;
  bytes(n: number): string;
  /** "in 255 days" / "還有 255 天" / "3 days ago". */
  relativeDays(target: string | Date, now?: Date): string;
  number(n: number, opts?: Intl.NumberFormatOptions): string;
  /** "1、3、5" / "1, 3, 5". */
  list(items: string[]): string;
  /** A month, a stretch of time from one day to another ("2026-11", "2026-01-01/2026-12-31"), or one day. */
  period(value: string): string;
  /** `country` knows the countries by their three letters: `countryOf` of @freedomscan/core, too large for the first chunk. */
  fieldValue(field: Field, type?: DocumentType, country?: (code: string) => NamedCountry | null | undefined): string;
}

export interface I18nValue {
  locale: Locale;
  t(key: MessageKey, params?: Params): string;
  labels: Labels;
  fmt: Formatters;
}

/** Parses "YYYY-MM-DD" as a local calendar date (no UTC shift). */
export function parseDate(d: string | Date): Date {
  if (d instanceof Date) return d;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(d);
  if (m) return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return new Date(d);
}

export function daysBetween(from: Date, to: Date): number {
  const a = Date.UTC(from.getFullYear(), from.getMonth(), from.getDate());
  const b = Date.UTC(to.getFullYear(), to.getMonth(), to.getDate());
  return Math.round((b - a) / 86_400_000);
}

function makeLabels(locale: Locale, tr: Translator): Labels {
  const viaT = (ns: string, key: string) => tr.t(`${ns}.${key}`);
  return {
    docType: (type) => docTypeLabel(type, locale),
    field: (key, type) => fieldLabel(key, locale, type),
    folderKey: (key, year) => (key === "tax_year" ? String(year ?? new Date().getFullYear()) : folderLabel(key, locale)),
    useCase: (use) => useCaseLabel(use, locale),
    shortcut: (s) => viaT("shortcut", s),
    sync: (s) => viaT("sync", s),
    permission: (p) => viaT("permission", p),
    plan: (p) => viaT("plan", p),
    storage: (k) => viaT("storage", k),
    mode: (m) => modeLabel(m, locale),
    reminder: (k) => viaT("reminder", k),
  };
}

function makeFormatters(locale: Locale, tr: Translator): Formatters {
  const fmt: Formatters = {
    date: (d, style = "medium") => libFormatDate(d, locale, { style }),
    dateTime: (d) => new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" }).format(parseDate(d)),
    time: (d) => new Intl.DateTimeFormat(locale, { timeStyle: "short" }).format(parseDate(d)),
    money: (amount, currency) => libFormatMoney(amount, currency, locale),
    bytes: (n) => libFormatBytes(n, locale),
    relativeDays: (target, now = new Date()) => libFormatRelativeDays(target, locale, now),
    number: (n, opts) => libFormatNumber(n, locale, opts),
    list: (items) => items.join(/^(zh|ja)/.test(locale) ? "、" : ", "),
    period: (value) => {
      const month = /^(\d{4})-(\d{2})$/.exec(value);
      if (month) return new Intl.DateTimeFormat(locale, { year: "numeric", month: locale.startsWith("en") ? "short" : "long" }).format(new Date(Number(month[1]), Number(month[2]) - 1, 1));
      const [from, to] = value.split("/");
      if (![from, to ?? from].every((d) => /^\d{4}-\d{2}-\d{2}$/.test(d ?? ""))) return value;
      return to && to !== from ? `${fmt.date(from!)} – ${fmt.date(to)}` : fmt.date(from!);
    },
    fieldValue: (field, type, country) => {
      const v = field.value;
      if (v === null || v === undefined || v === "") return "—";
      const def = (type ? DOCUMENT_FIELDS[type] : Object.values(DOCUMENT_FIELDS).flat()).find((f) => f.key === field.key);
      // (what this kind of paper doesn't have by itself: as it looks)
      const kind = def?.kind ?? (field.currency ? "money" : "date");
      if (Array.isArray(v)) return fmt.list(v.map(String));
      if (typeof v === "boolean") return v ? tr.t("misc.yes") : tr.t("misc.no");
      if (kind === "money" && typeof v === "number") return fmt.money(v, field.currency ?? "USD");
      if (kind === "date" && typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v)) return fmt.date(v);
      if (kind === "period" && typeof v === "string") return fmt.period(v);
      // a year is no amount: 2026, not 2,026
      if (typeof v === "number" && field.key !== "taxYear") return fmt.number(v);
      // What is kept as a code, in words: "M", "auto", "TWN".
      return (type && fieldValueLabel(type, field.key, String(v), locale, country)) || String(v);
    },
  };
  return fmt;
}

const I18nContext = createContext<I18nValue | null>(null);

export function createI18nValue(locale: Locale, appMessages: Messages): I18nValue {
  const tr = createTranslator(locale, { [appLanguage(locale)]: appMessages });
  const labels = makeLabels(locale, tr);
  return {
    locale,
    t: (key, params) => tr.t(key, params),
    labels,
    fmt: makeFormatters(locale, tr),
  };
}

export function I18nProvider({ locale, messages, children }: { locale: Locale; messages: Messages; children: ReactNode }) {
  const value = useMemo(() => createI18nValue(locale, messages), [locale, messages]);
  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nValue {
  const ctx = useContext(I18nContext);
  if (!ctx) throw new Error("useI18n must be used inside <I18nProvider>");
  return ctx;
}

export function useT() {
  return useI18n().t;
}
