/**
 * @freedomscan/regions — the "region profile" (§4.2): every difference between the
 * international and CN editions lives here, plus the open spec database (§8.13, §11):
 * ID photo specs (App. E), packet templates (App. D), destination presets.
 * Spec data is licensed CC BY-SA 4.0; every entry carries a SourceRef with checkedAt.
 *
 * CONTRACT: the exported names and signatures below are relied on by other workstreams.
 * Implement them (you may add optional params and new exports; do not break signatures).
 */
import type {
  DateFormat,
  DestinationPreset,
  Edition,
  IdPhotoSpec,
  Locale,
  LoginMethod,
  PacketTemplate,
  PaperSize,
  PlanPrice,
  RegionCode,
  StorageKind,
} from "@freedomscan/schema";

const todo = (name: string): never => {
  throw new Error(`@freedomscan/regions: ${name} is not implemented yet`);
};

export type Availability = "yes" | "no" | "needs_remote_access" | "self_host_only";

/** One row of the "where should documents live?" screen (§8.1, §13.2). */
export interface StorageProviderInfo {
  kind: StorageKind;
  /** Display name (brand names are not translated). */
  name: string;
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
  plans: PlanPrice[];
  aiTopUp: { pages: number; price: number; currency: string };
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
  };
  domains: { app: string; tools: string; share: string; api: string };
  /** Data residency of Freedomscan Cloud for this region. */
  dataResidency: "us" | "eu" | "cn";
}

export function getRegionProfile(code: RegionCode): RegionProfile {
  return todo("getRegionProfile");
}

export function listRegionProfiles(): RegionProfile[] {
  return todo("listRegionProfiles");
}

export interface CountryDefaults {
  country: string;
  paper: PaperSize;
  dateFormat: DateFormat;
  currency: string;
  defaultLocale: Locale;
}

/** US → Letter + M/D/Y; most others → A4 + local format (§4.2). Unknown → A4/YMD. */
export function getCountryDefaults(country: string): CountryDefaults {
  return todo("getCountryDefaults");
}

// ---------------------------------------------------------------------------
// Spec database (CC BY-SA 4.0)
// ---------------------------------------------------------------------------
export function listIdPhotoSpecs(filter?: { country?: string; edition?: Edition }): IdPhotoSpec[] {
  return todo("listIdPhotoSpecs");
}
export function getIdPhotoSpec(id: string): IdPhotoSpec | undefined {
  return todo("getIdPhotoSpec");
}

export function listPacketTemplates(filter?: { edition?: Edition; country?: string }): PacketTemplate[] {
  return todo("listPacketTemplates");
}
export function getPacketTemplate(id: string): PacketTemplate | undefined {
  return todo("getPacketTemplate");
}

export function listDestinationPresets(filter?: { edition?: Edition; country?: string }): DestinationPreset[] {
  return todo("listDestinationPresets");
}
export function getDestinationPreset(id: string): DestinationPreset | undefined {
  return todo("getDestinationPreset");
}

export interface TaxFormType {
  country: string;
  /** e.g. "W-2", "1099-NEC", "P60", "源泉徴収票". */
  code: string;
  name: string;
  /** Typical month it arrives (報稅季 checklists). */
  typicalMonth?: number;
}

export function listTaxFormTypes(country?: string): TaxFormType[] {
  return todo("listTaxFormTypes");
}
