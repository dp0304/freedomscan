/**
 * @freedomscan/i18n — 10 UI locales (§4.3): en, zh-Hans, zh-Hant, ja, ko, es, pt, fr, de, it.
 * Ships the SHARED catalog (domain terms every client needs: document types, fields, folders,
 * capture modes, use cases, shortcuts, plans, sync states, AI permission levels, reminders,
 * storage providers, common actions, the §12.10 copy and §13.17 empty/error states).
 * Apps add their own screen strings via `createTranslator(locale, extra)`.
 *
 * Key namespaces: docType.* field.* folder.* mode.* use.* shortcut.* plan.* sync.*
 * permission.* reminder.* storage.* common.* status.* error.* empty.* onboarding.* consent.*
 * ai.* share.* inbox.* packet.* idPhoto.* country.* value.* — plus data keys that mirror
 * @freedomscan/regions ids: idPhotoSpec.<id>, packetTemplate.<id>(.desc), packetItem.<id>,
 * destination.<id>.
 *
 * Pure TypeScript for React Native/Hermes: no Node/DOM APIs, own CLDR plural rules, own
 * number/date/money formatting (Intl is only an optional, guarded path for exotic options).
 *
 * This is `@freedomscan/i18n/core`: everything except the catalogs, which it loads on demand
 * with `loadCatalog(locale)` (dynamic import, one chunk per locale). `@freedomscan/i18n`
 * re-exports all of this and registers every catalog up front.
 *
 * The names exported here are what the other packages and the apps rely on: change one together with its users.
 */
import type {
  CaptureMode,
  DefaultFolderKey,
  DocumentType,
  Locale,
  PermissionLevel,
  PlanId,
  ReminderKind,
  Shortcut,
  StorageKind,
  SyncState,
  UseCase,
} from "@freedomscan/schema";
import type { MessageKey } from "./catalogs/en.ts";
import { formatMessage, type Params } from "./message.ts";
import { LOCALE_NAMES, negotiateLocale as negotiate } from "./negotiate.ts";
import { isCatalogLoaded, loadedCatalog, registerCatalog, type CatalogMessages } from "./registry.ts";

export type { Locale };
export type Messages = Record<string, string>;
export type { Params, MessageKey, CatalogMessages };
export { isCatalogLoaded, registerCatalog };

export {
  formatDate,
  formatMoney,
  formatMinorUnits,
  minorToMajor,
  currencyMinorDigits,
  currencySymbol,
  formatBytes,
  formatRelativeDays,
  daysBetween,
  formatNumber,
  dateOrderForCountry,
  INTL_LOCALE_TAGS,
} from "./format.ts";
export type { DateOptions, DateStyle, MoneyOptions, ByteOptions, ByteUnit, RelativeDaysOptions } from "./format.ts";
export { formatMessage, parseMessage, messageArguments, MessageSyntaxError } from "./message.ts";
export { pluralCategory, PLURAL_CATEGORIES, type PluralCategory } from "./plural.ts";
export { parseAcceptLanguage, matchLocale, LOCALE_NAMES } from "./negotiate.ts";

const hasOwn = (obj: object, key: string): boolean => Object.prototype.hasOwnProperty.call(obj, key);

export interface Translator {
  locale: Locale;
  /** ICU-lite: `{name}` interpolation and `{count, plural, one {…} other {…}}`. Missing → en → key. */
  t(key: MessageKey | (string & {}), params?: Params): string;
  /** True when `t(key)` finds a message (in this locale, an `extra` catalog, or English). */
  has(key: string): boolean;
}

interface Layer {
  /** Locale the messages are written in (drives plural rules and number formatting). */
  locale: Locale;
  messages: Readonly<Record<string, string>> | undefined;
}

/** A catalog that is still the English source (translation pending) is English for plural rules. */
function sharedLayer(locale: Locale): Layer {
  const messages = loadedCatalog(locale);
  return { locale: messages !== undefined && messages === loadedCatalog("en") ? "en" : locale, messages };
}

/**
 * Lookup order: extra[locale] → shared[locale] → extra.en → shared.en → the key itself.
 * Shared catalogs are read at lookup time, so a translator created before `loadCatalog`
 * resolves picks the strings up once they arrive. A fallback message is formatted with the
 * rules of the language it is written in.
 */
export function createTranslator(locale: Locale, extra?: Partial<Record<Locale, Messages>>): Translator {
  const layers = (): Layer[] => [
    { locale, messages: extra?.[locale] },
    sharedLayer(locale),
    ...(locale === "en" ? [] : [{ locale: "en" as Locale, messages: extra?.en }, sharedLayer("en")]),
  ];
  const find = (key: string): Layer | undefined =>
    layers().find((layer) => layer.messages !== undefined && hasOwn(layer.messages, key) && typeof layer.messages[key] === "string");
  return {
    locale,
    t(key, params) {
      const layer = find(key);
      return layer?.messages ? formatMessage(layer.messages[key] as string, layer.locale, params) : key;
    },
    has: (key) => find(key) !== undefined,
  };
}

/** Accept-Language / navigator.languages / device locales → best supported locale (zh-TW → zh-Hant…). */
export function negotiateLocale(requested: readonly string[] | string | undefined, available?: readonly Locale[]): Locale {
  return negotiate(requested, available);
}

/** Endonyms for the language picker, e.g. { "zh-Hant": "繁體中文" }. */
export function localeName(locale: Locale): string {
  return LOCALE_NAMES[locale] ?? locale;
}

/**
 * Full catalog for a locale (shared terms only) as a fresh copy the caller may mutate.
 * Falls back to English; with `@freedomscan/i18n/core` it is empty until `loadCatalog` resolves.
 */
export function getCatalog(locale: Locale): Messages {
  return { ...(loadedCatalog(locale) ?? loadedCatalog("en") ?? {}) };
}

const LOADERS: Readonly<Record<Locale, () => Promise<CatalogMessages>>> = {
  en: () => import("./catalogs/en.ts").then((m) => m.en),
  "zh-Hans": () => import("./catalogs/zh-Hans.ts").then((m) => m.zhHans),
  "zh-Hant": () => import("./catalogs/zh-Hant.ts").then((m) => m.zhHant),
  ja: () => import("./catalogs/ja.ts").then((m) => m.ja),
  ko: () => import("./catalogs/ko.ts").then((m) => m.ko),
  es: () => import("./catalogs/es.ts").then((m) => m.es),
  pt: () => import("./catalogs/pt.ts").then((m) => m.pt),
  fr: () => import("./catalogs/fr.ts").then((m) => m.fr),
  de: () => import("./catalogs/de.ts").then((m) => m.de),
  it: () => import("./catalogs/it.ts").then((m) => m.it),
};

/**
 * Loads one shared catalog (its own chunk) and registers it for `createTranslator`, `getCatalog`
 * and the label helpers. Resolves at once when already loaded. Load "en" too if you want the
 * English fallback for keys an app adds only in English.
 */
export async function loadCatalog(locale: Locale): Promise<CatalogMessages> {
  const existing = loadedCatalog(locale);
  if (existing) return existing;
  const messages = await (LOADERS[locale] ?? LOADERS.en)();
  registerCatalog(locale, messages);
  return messages;
}

// Labels -------------------------------------------------------------------------------------

/** Shared-catalog lookup with English fallback; undefined when no catalog has the key. */
function lookup(locale: Locale, key: string, params?: Params): string | undefined {
  for (const layer of [sharedLayer(locale), sharedLayer("en")]) {
    if (layer.messages && hasOwn(layer.messages, key)) return formatMessage(layer.messages[key] as string, layer.locale, params);
  }
  return undefined;
}

/** "invoiceNumber" / "work_contracts" → "Invoice number" / "Work contracts" (last-resort fallback). */
export function humanizeKey(key: string): string {
  const words = key
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[_\-.]+/g, " ")
    .trim()
    .toLowerCase();
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : key;
}

export function docTypeLabel(type: DocumentType, locale: Locale): string {
  return lookup(locale, `docType.${type}`) ?? humanizeKey(type);
}

/**
 * Field label. With `docType`, a type-specific label wins when one exists
 * (`field.invoice.issueDate` "Invoice date" over `field.issueDate` "Issue date").
 */
export function fieldLabel(key: string, locale: Locale, docType?: DocumentType): string {
  return (
    (docType ? lookup(locale, `field.${docType}.${key}`) : undefined) ??
    lookup(locale, `field.${key}`) ??
    humanizeKey(key)
  );
}

/** Values that are kept as codes, in the order to offer them; `type.field` where the same code means something else on another paper. */
const VALUE_CODES: Record<string, readonly string[]> = {
  sex: ["F", "M"],
  renewal: ["auto", "none"],
  paymentMethod: ["Cash", "Credit card", "Debit card"],
  "invoice.status": ["paid", "overdue"],
  "receipt.category": ["groceries", "dining", "shopping", "transport", "fuel", "lodging", "health", "home", "electronics"],
  "insurance_policy.kind": ["auto", "home", "renters", "health", "life", "travel", "liability", "pet"],
  "medical_record.kind": ["visit_summary", "diagnosis", "prescription", "lab_result", "imaging", "vaccination", "discharge_summary"],
  "mistake.cause": ["careless", "not_understood", "misremembered", "misread"],
  "mistake.reviewStatus": ["new", "reviewing", "mastered"],
};
/** Words that are in the catalog under another name. */
const VALUE_KEYS: Record<string, string> = { "sex.M": "sex.male", "sex.男": "sex.male", "sex.F": "sex.female", "sex.女": "sex.female", "sex.X": "sex.unspecified" };
const COUNTRY_FIELDS: ReadonlySet<string> = new Set(["nationality", "issuingCountry", "country"]);

export interface NamedCountry {
  iso2: string;
  names: Partial<Record<Locale, readonly string[]>>;
}

const valueGroup = (docType: DocumentType, key: string): string | undefined => [`${docType}.${key}`, key].find((g) => hasOwn(VALUE_CODES, g));

/** The codes a field can have (to choose from); empty: it is written freely. */
export function fieldValueCodes(docType: DocumentType, key: string): readonly string[] {
  const group = valueGroup(docType, key);
  return group ? VALUE_CODES[group]! : [];
}

/**
 * A value that is kept as a code, in the reader's words: "M", a paid invoice, a contract that goes on by itself ("auto"),
 * "TWN". Null: it says by itself what it is. `country` knows more countries than the catalog (`countryOf` of @freedomscan/core).
 */
export function fieldValueLabel(docType: DocumentType, key: string, value: string, locale: Locale, country?: (code: string) => NamedCountry | null | undefined): string | null {
  if (COUNTRY_FIELDS.has(key)) {
    // A German passport says "D" where all others have three letters.
    const code = value === "D" ? "DEU" : value;
    if (!/^[A-Z]{2,3}$/.test(code)) return null;
    const known = country?.(code);
    return lookup(locale, `country.${known?.iso2 ?? code}`) ?? known?.names[locale]?.[0] ?? null;
  }
  const group = valueGroup(docType, key);
  if (!group) return null;
  const word = VALUE_KEYS[`${group}.${value}`] ?? (group === "mistake.reviewStatus" ? `mistake.status.${value}` : group === "mistake.cause" ? `mistake.cause.${value}` : `value.${group}.${value}`);
  return lookup(locale, word) ?? null;
}

/** Folder name. `tax_year` takes `{ year }` (defaults to the current year). */
export function folderLabel(key: DefaultFolderKey, locale: Locale, params?: Params): string {
  const p = key === "tax_year" ? { year: String(new Date().getFullYear()), ...params } : params;
  return lookup(locale, `folder.${key}`, p) ?? humanizeKey(key);
}

export function modeLabel(mode: CaptureMode, locale: Locale): string {
  return lookup(locale, `mode.${mode}`) ?? humanizeKey(mode);
}

export function useCaseLabel(use: UseCase, locale: Locale): string {
  return lookup(locale, `use.${use}`) ?? humanizeKey(use);
}

export function useCaseDescription(use: UseCase, locale: Locale): string {
  return lookup(locale, `use.${use}.desc`) ?? "";
}

export function shortcutLabel(shortcut: Shortcut, locale: Locale): string {
  return lookup(locale, `shortcut.${shortcut}`) ?? humanizeKey(shortcut);
}

export function storageLabel(kind: StorageKind, locale: Locale): string {
  return lookup(locale, `storage.${kind}`) ?? humanizeKey(kind);
}

export function syncStateLabel(state: SyncState, locale: Locale): string {
  return lookup(locale, `sync.${state}`) ?? humanizeKey(state);
}

export function permissionLabel(level: PermissionLevel, locale: Locale): string {
  return lookup(locale, `permission.${level}`) ?? humanizeKey(level);
}

export function permissionDescription(level: PermissionLevel, locale: Locale): string {
  return lookup(locale, `permission.${level}.desc`) ?? "";
}

export function reminderLabel(kind: ReminderKind, locale: Locale): string {
  return lookup(locale, `reminder.${kind}`) ?? humanizeKey(kind);
}

export function planLabel(plan: PlanId, locale: Locale): string {
  return lookup(locale, `plan.${plan}`) ?? humanizeKey(plan);
}

/** "Freedomscan" / "自由掃描" (zh-Hant) / "自由扫描" (zh-Hans). Needs no catalog. */
export function brandName(locale: Locale): string {
  return locale === "zh-Hant" ? "自由掃描" : locale === "zh-Hans" ? "自由扫描" : "Freedomscan";
}

/** ISO 3166-1 alpha-2 code (or "EU" = Schengen, "generic") → name; unknown codes are returned as given. */
export function countryName(code: string, locale: Locale): string {
  const key = code === "generic" ? "country.generic" : `country.${code.toUpperCase()}`;
  return lookup(locale, key) ?? code;
}

// Labels for @freedomscan/regions data (which stores English literals) ----------------------

export function idPhotoSpecName(spec: { id: string; name: string }, locale: Locale): string {
  return lookup(locale, `idPhotoSpec.${spec.id}`) ?? spec.name;
}

export function packetTemplateTitle(template: { id: string; title: string }, locale: Locale): string {
  return lookup(locale, `packetTemplate.${template.id}`) ?? template.title;
}

export function packetTemplateDescription(template: { id: string; description?: string }, locale: Locale): string {
  return lookup(locale, `packetTemplate.${template.id}.desc`) ?? template.description ?? "";
}

/** `label` may itself be a catalog key ("packetItem.visa"); otherwise `packetItem.<id>`, then the literal. */
export function packetItemLabel(requirement: { id: string; label: string }, locale: Locale): string {
  return lookup(locale, requirement.label) ?? lookup(locale, `packetItem.${requirement.id}`) ?? requirement.label;
}

export function destinationName(preset: { id: string; name: string }, locale: Locale): string {
  return lookup(locale, `destination.${preset.id}`) ?? preset.name;
}
