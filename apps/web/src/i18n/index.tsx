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
  folderLabel,
  formatBytes as libFormatBytes,
  formatDate as libFormatDate,
  formatMoney as libFormatMoney,
  formatNumber as libFormatNumber,
  formatRelativeDays as libFormatRelativeDays,
  modeLabel,
  useCaseLabel,
  type Translator,
} from "@freedomscan/i18n/core";
import { isNotImplemented, tryLibSync } from "../lib/errors.ts";
import { domainFallback } from "./domain.ts";
import { enMessages, type MessageKey } from "./messages.ts";
import { createLocalTranslator, type Messages, type Params, type SimpleTranslator } from "./translator.ts";

export type { MessageKey } from "./messages.ts";
export type { Params } from "./translator.ts";

/**
 * Builds the app translator: the shared @freedomscan/i18n catalog merged with the app catalogs
 * (`createTranslator(locale, extra)`), falling back to local catalogs + domain fallbacks while the
 * shared package is not implemented or lacks a key.
 */
export function buildTranslator(locale: Locale, appMessages: Messages): SimpleTranslator {
  const fallbackDomain = domainFallback[locale as keyof typeof domainFallback] ?? {};
  const local = createLocalTranslator(locale, {
    en: { ...domainFallback.en, ...enMessages },
    [locale]: { ...fallbackDomain, ...appMessages },
  });
  let shared: Translator | null = null;
  try {
    shared = createTranslator(locale, { en: enMessages, [locale]: appMessages });
  } catch (e) {
    if (!isNotImplemented(e)) throw e;
  }
  if (!shared) return local;
  const s = shared;
  return {
    locale,
    has: (key) => s.has(key) || local.has(key),
    t: (key, params) => {
      if (s.has(key)) {
        const out = s.t(key, params);
        if (out !== key) return out;
      }
      return local.t(key, params);
    },
  };
}

export interface Labels {
  docType(type: DocumentType): string;
  field(key: string): string;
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
  fieldValue(field: Field, type?: DocumentType): string;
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

function makeLabels(locale: Locale, tr: SimpleTranslator): Labels {
  const viaT = (ns: string, key: string, params?: Params) => tr.t(`${ns}.${key}`, params);
  return {
    docType: (type) => tryLibSync(() => docTypeLabel(type, locale), () => viaT("docType", type)),
    field: (key) => tryLibSync(() => fieldLabel(key, locale), () => (tr.has(`field.${key}`) ? viaT("field", key) : key)),
    folderKey: (key, year) =>
      key === "tax_year" ? String(year ?? new Date().getFullYear()) : tryLibSync(() => folderLabel(key, locale), () => viaT("folder", key)),
    useCase: (use) => tryLibSync(() => useCaseLabel(use, locale), () => viaT("use", use)),
    shortcut: (s) => viaT("shortcut", s),
    sync: (s) => viaT("sync", s),
    permission: (p) => viaT("permission", p),
    plan: (p) => viaT("plan", p),
    storage: (k) => viaT("storage", k),
    mode: (m) => tryLibSync(() => modeLabel(m, locale), () => viaT("mode", m)),
    reminder: (k) => viaT("reminder", k),
  };
}

function makeFormatters(locale: Locale, labels: Labels, tr: SimpleTranslator): Formatters {
  const dateFmt = new Map<string, Intl.DateTimeFormat>();
  const getDateFmt = (style: "short" | "medium" | "long") => {
    let f = dateFmt.get(style);
    if (!f) {
      f = new Intl.DateTimeFormat(locale, { dateStyle: style });
      dateFmt.set(style, f);
    }
    return f;
  };
  const fmt: Formatters = {
    date: (d, style = "medium") =>
      tryLibSync(
        () => libFormatDate(d, locale, { style }),
        () => getDateFmt(style).format(parseDate(d)),
      ),
    dateTime: (d) => new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" }).format(parseDate(d)),
    time: (d) => new Intl.DateTimeFormat(locale, { timeStyle: "short" }).format(parseDate(d)),
    money: (amount, currency) =>
      tryLibSync(
        () => libFormatMoney(amount, currency, locale),
        () => {
          try {
            return new Intl.NumberFormat(locale, { style: "currency", currency }).format(amount);
          } catch {
            return `${amount.toFixed(2)} ${currency}`;
          }
        },
      ),
    bytes: (n) =>
      tryLibSync(
        () => libFormatBytes(n, locale),
        () => {
          const units = ["B", "KB", "MB", "GB", "TB"];
          let v = n;
          let i = 0;
          while (v >= 1024 && i < units.length - 1) {
            v /= 1024;
            i++;
          }
          const digits = i === 0 || v >= 100 ? 0 : 1;
          return `${new Intl.NumberFormat(locale, { maximumFractionDigits: digits }).format(v)} ${units[i]}`;
        },
      ),
    relativeDays: (target, now = new Date()) =>
      tryLibSync(
        () => libFormatRelativeDays(target, locale, now),
        () => new Intl.RelativeTimeFormat(locale, { numeric: "auto" }).format(daysBetween(now, parseDate(target)), "day"),
      ),
    number: (n, opts) => tryLibSync(() => libFormatNumber(n, locale, opts), () => new Intl.NumberFormat(locale, opts).format(n)),
    fieldValue: (field, type) => {
      const v = field.value;
      if (v === null || v === undefined || v === "") return "—";
      const def = (type ? DOCUMENT_FIELDS[type] : Object.values(DOCUMENT_FIELDS).flat()).find((f) => f.key === field.key);
      const kind = def?.kind;
      if (Array.isArray(v)) return v.join(", ");
      if (typeof v === "boolean") return v ? tr.t("misc.yes") : tr.t("misc.no");
      if (kind === "money" && typeof v === "number") return fmt.money(v, field.currency ?? "USD");
      if (kind === "date" && typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v)) return fmt.date(v);
      if (typeof v === "number") return fmt.number(v);
      if (field.key === "background" || field.key === "sex") return String(v);
      return String(v);
    },
  };
  void labels;
  return fmt;
}

const I18nContext = createContext<I18nValue | null>(null);

export function createI18nValue(locale: Locale, appMessages: Messages): I18nValue {
  const tr = buildTranslator(locale, appMessages);
  const labels = makeLabels(locale, tr);
  return {
    locale,
    t: (key, params) => tr.t(key, params),
    labels,
    fmt: makeFormatters(locale, labels, tr),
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
