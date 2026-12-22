import * as regions from "@freedomscan/regions";
import type { AiProviderEntry, RegionProfile } from "@freedomscan/regions";
import {
  editionOf,
  LOCALES,
  type DestinationPreset,
  type Edition,
  type Locale,
  type LoginMethod,
  type PacketTemplate,
  type PlanPrice,
  type RegionCode,
  type StorageKind,
} from "@freedomscan/schema";
import { isNotImplemented, LibraryUnavailable, noteFallback } from "./adapt.ts";

/**
 * What the server needs from the region profile (§4.2). Sourced from @freedomscan/regions; while that
 * package is a stub a minimal built-in profile (design doc §4.1/§10) is used and `source` says so.
 */
export interface RegionPolicy {
  code: RegionCode;
  edition: Edition;
  source: "regions" | "fallback";
  locales: Locale[];
  defaultLocale: Locale;
  loginMethods: LoginMethod[];
  storageKinds: StorageKind[];
  plans: PlanPrice[];
  aiTopUp: { pages: number; price: number; currency: string };
  share: { extractionCodeByDefault: boolean; contentModeration: boolean; defaultExpiryDays: number; reportAbuse: boolean };
  inbox: { verification: "email" | "phone"; contentModeration: boolean };
  legal: { consentBeforeAnything: boolean; separateSensitiveConsent: boolean; autoRenewNoticeDays: number | null };
  ai: { providers: AiProviderEntry[]; defaultOrder: string[] };
  dataResidency: "us" | "eu" | "cn";
}

const INTL_STORAGE: StorageKind[] = [
  "device",
  "freedomscan_cloud",
  "google_drive",
  "icloud_drive",
  "dropbox",
  "onedrive",
  "webdav",
  "s3",
  "self_hosted",
];
const CN_STORAGE: StorageKind[] = [
  "device",
  "freedomscan_cloud",
  "baidu_netdisk",
  "aliyun_drive",
  "jianguoyun",
  "icloud_drive",
  "webdav",
  "self_hosted",
];

/** Minimal fallback from the design doc (§4.1, §8.11, §8.12, §9.4, §10.1, §10.2). */
export function fallbackPolicy(code: RegionCode): RegionPolicy {
  const edition = editionOf(code);
  if (edition === "cn") {
    return {
      code,
      edition,
      source: "fallback",
      locales: ["zh-Hans", "en"],
      defaultLocale: "zh-Hans",
      loginMethods: ["phone_sms", "wechat", "apple"],
      storageKinds: CN_STORAGE,
      plans: [
        { plan: "free", currency: "CNY", monthly: 0, yearly: 0 },
        { plan: "plus", currency: "CNY", monthly: 1000, yearly: 8800 },
        { plan: "family", currency: "CNY", monthly: null, yearly: 16800 },
      ],
      aiTopUp: { pages: 500, price: 2500, currency: "CNY" },
      share: { extractionCodeByDefault: true, contentModeration: true, defaultExpiryDays: 7, reportAbuse: true },
      inbox: { verification: "phone", contentModeration: true },
      legal: { consentBeforeAnything: true, separateSensitiveConsent: true, autoRenewNoticeDays: 5 },
      ai: { providers: [], defaultOrder: [] },
      dataResidency: "cn",
    };
  }
  return {
    code,
    edition,
    source: "fallback",
    locales: [...LOCALES],
    defaultLocale: "en",
    loginMethods: ["apple", "google", "email_link", "passkey"],
    storageKinds: INTL_STORAGE,
    plans: [
      { plan: "free", currency: "USD", monthly: 0, yearly: 0 },
      { plan: "plus", currency: "USD", monthly: 299, yearly: 2499 },
      { plan: "family", currency: "USD", monthly: null, yearly: 4999 },
    ],
    aiTopUp: { pages: 500, price: 399, currency: "USD" },
    share: { extractionCodeByDefault: false, contentModeration: false, defaultExpiryDays: 7, reportAbuse: true },
    inbox: { verification: "email", contentModeration: false },
    legal: { consentBeforeAnything: false, separateSensitiveConsent: false, autoRenewNoticeDays: null },
    ai: { providers: [], defaultOrder: [] },
    dataResidency: code === "intl-eu" ? "eu" : "us",
  };
}

function fromProfile(p: RegionProfile): RegionPolicy {
  return {
    code: p.code,
    edition: p.edition,
    source: "regions",
    locales: p.locales,
    defaultLocale: p.defaultLocale,
    loginMethods: p.loginMethods,
    storageKinds: p.storage.map((s) => s.kind),
    plans: p.pricesArePlaceholders ? p.plans.map((pl) => ({ ...pl, placeholder: true })) : p.plans,
    aiTopUp: p.aiTopUp,
    share: p.share,
    inbox: p.inbox,
    legal: {
      consentBeforeAnything: p.legal.consentBeforeAnything,
      separateSensitiveConsent: p.legal.separateSensitiveConsent,
      autoRenewNoticeDays: p.legal.autoRenewNoticeDays,
    },
    ai: { providers: p.ai.providers, defaultOrder: p.ai.defaultOrder },
    dataResidency: p.dataResidency,
  };
}

export interface RegionsLib {
  policy(code: RegionCode): RegionPolicy;
  packetTemplates(edition: Edition): PacketTemplate[];
  packetTemplate(id: string): PacketTemplate | undefined;
  destinationPreset(id: string): DestinationPreset | undefined;
}

function need<T>(feature: string, fn: () => T): T {
  try {
    return fn();
  } catch (err) {
    if (isNotImplemented(err)) throw new LibraryUnavailable(feature, "Packet templates and destination presets are not available on this server yet.");
    throw err;
  }
}

export function createRegionsLib(): RegionsLib {
  const cache = new Map<RegionCode, RegionPolicy>();
  return {
    policy(code) {
      let p = cache.get(code);
      if (!p) {
        try {
          p = fromProfile(regions.getRegionProfile(code));
        } catch (err) {
          if (!isNotImplemented(err)) throw err;
          noteFallback("regions.getRegionProfile");
          p = fallbackPolicy(code);
        }
        cache.set(code, p);
      }
      return p;
    },
    packetTemplates: (edition) => need("regions.listPacketTemplates", () => regions.listPacketTemplates({ edition })),
    packetTemplate: (id) => need("regions.getPacketTemplate", () => regions.getPacketTemplate(id)),
    destinationPreset: (id) => need("regions.getDestinationPreset", () => regions.getDestinationPreset(id)),
  };
}
