import * as i18n from "@freedomscan/i18n";
import type { DefaultFolderKey, DocumentType, Locale, PermissionLevel, PlanId, ReminderKind } from "@freedomscan/schema";

/** Words of the shared catalogue (@freedomscan/i18n) the server writes itself. */
export interface I18nLib {
  folderLabel(key: DefaultFolderKey, locale: Locale): string;
  docTypeLabel(type: DocumentType, locale: Locale): string;
  permissionLabel(level: PermissionLevel, locale: Locale): string;
  planLabel(plan: PlanId, locale: Locale): string;
  /** What a reminder is about: "Passport expiry". */
  reminderLabel(kind: ReminderKind, locale: Locale): string;
  /** Any other text of the apps the server needs, too: `common.allow`. */
  word(key: i18n.MessageKey, locale: Locale): string;
  /** "2027年9月6日", "September 6, 2027". */
  formatDay(day: string, locale: Locale): string;
  negotiateLocale(requested: readonly string[] | string | undefined, available?: readonly Locale[]): Locale;
}

export function createI18nLib(): I18nLib {
  const word: I18nLib["word"] = (key, locale) => i18n.createTranslator(locale).t(key);
  return {
    folderLabel: i18n.folderLabel,
    docTypeLabel: i18n.docTypeLabel,
    reminderLabel: i18n.reminderLabel,
    permissionLabel: (level, locale) => word(`permission.${level}`, locale),
    planLabel: i18n.planLabel,
    word,
    formatDay: (day, locale) => i18n.formatDate(day, locale, { style: "long" }),
    negotiateLocale: i18n.negotiateLocale,
  };
}
