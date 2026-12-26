import type { DateFormat, Edition, Locale, LoginMethod, PaperSize, PlanPrice, RegionCode, StorageKind } from "@freedomscan/schema";

export type Availability = "yes" | "no" | "needs_remote_access" | "self_host_only";

/** One row of the "where should documents live?" screen (§8.1, §13.2). */
export interface StorageProviderInfo {
  kind: StorageKind;
  /** Display name (brand names are not translated). */
  name: string;
  /** i18n key for the localized name, e.g. "storage.google_drive". */
  nameKey?: string;
  /** Who can see the files: i18n key, e.g. "storage.visibility.you_and_google". */
  visibilityKey: string;
  web: Availability;
  remoteAi: Availability;
  appleOnly?: boolean;
  advanced?: boolean;
  auth: "none" | "oauth" | "credentials" | "account";
  /** Constraints the implementation must respect (§8.9.4). */
  notes?: string;
}

export interface AiProviderEntry {
  id: string;
  name: string;
  kind: "anthropic" | "openai" | "gemini" | "openai_compatible";
  baseUrl?: string;
  models: { small: string; large: string };
  /** Where data is processed, for EU-first routing (§8.17 rule 5). */
  dataRegions: ("us" | "eu" | "cn")[];
  /** True when model ids / endpoints / filing status must be re-checked before launch. */
  verifyBeforeLaunch?: boolean;
  notes?: string;
}

export interface RegionProfile {
  code: RegionCode;
  edition: Edition;
  /** "Freedomscan" (intl; "自由掃描" when UI is Chinese) / "自由掃描" (cn, rendered 自由扫描 in zh-Hans). */
  brand: { latin: string; zhHant: string; zhHans: string };
  locales: Locale[];
  defaultLocale: Locale;
  loginMethods: LoginMethod[];
  /** Accounts optional when using only device (+ own drive for intl) storage (§8.20). */
  accountOptionalStorage: StorageKind[];
  paymentMethods: ("app_store" | "google_play" | "card" | "wechat_pay" | "alipay" | "huawei")[];
  storage: StorageProviderInfo[];
  ai: { providers: AiProviderEntry[]; defaultOrder: string[]; onDevice: boolean | "check_at_launch" };
  /** Minor units (cents / fen), like PlanPrice everywhere. */
  plans: PlanPrice[];
  /** `price` is in minor units of `currency`. */
  aiTopUp: { pages: number; price: number; currency: string };
  /** True when prices are not final store price tiers yet (intl-eu). */
  pricesArePlaceholders?: boolean;
  pricingNote?: string;
  share: { extractionCodeByDefault: boolean; contentModeration: boolean; defaultExpiryDays: number; reportAbuse: boolean };
  inbox: { verification: "email" | "phone"; contentModeration: boolean };
  legal: {
    /** CN: consent before ANY data collection or permission request (§8.1 step 0). */
    consentBeforeAnything: boolean;
    separateSensitiveConsent: boolean;
    /** Days before auto-renewal to notify (CN: 5), null when not required. */
    autoRenewNoticeDays: number | null;
    minAgeWithoutGuardian: number | "local_digital_consent_age";
    privacyPolicyUrl: string;
    termsUrl: string;
    /** Health documents need explicit opt-in consent (GDPR Art. 9, US state health-data laws). */
    healthDataExplicitConsent?: boolean;
    /** Open legal questions to settle before launch. */
    notes?: string;
  };
  /** Host names (no scheme). */
  domains: { app: string; tools: string; share: string; api: string };
  /** True while nobody has registered them (cn: ICP filing pending too): no link may lead there, nor to the two addresses in `legal`. */
  domainsArePlaceholders?: boolean;
  /** Data residency of Freedomscan Cloud for this region. */
  dataResidency: "us" | "eu" | "cn";
}

export interface CountryDefaults {
  country: string;
  paper: PaperSize;
  dateFormat: DateFormat;
  currency: string;
  defaultLocale: Locale;
}

export interface TaxFormType {
  country: string;
  /** e.g. "W-2", "1099-NEC", "P60", "源泉徴収票". */
  code: string;
  name: string;
  /** Typical month it arrives (報稅季 checklists). */
  typicalMonth?: number;
  /** Name in the local language when `name` is a translation. */
  localName?: string;
}
