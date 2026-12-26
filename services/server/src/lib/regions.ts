import * as regions from "@freedomscan/regions";
import type { AiProviderEntry, RegionProfile } from "@freedomscan/regions";
import type {
  DestinationPreset,
  Edition,
  Locale,
  LoginMethod,
  PacketTemplate,
  PlanPrice,
  RegionCode,
  StorageKind,
} from "@freedomscan/schema";

/** What the server needs from the region profile (§4.2). */
export interface RegionPolicy {
  code: RegionCode;
  edition: Edition;
  locales: Locale[];
  defaultLocale: Locale;
  loginMethods: LoginMethod[];
  storageKinds: StorageKind[];
  plans: PlanPrice[];
  aiTopUp: { pages: number; price: number; currency: string };
  share: { extractionCodeByDefault: boolean; contentModeration: boolean; defaultExpiryDays: number; reportAbuse: boolean };
  inbox: { verification: "email" | "phone"; contentModeration: boolean };
  /** The addresses are those of Freedomscan's own service; null as long as there is none yet. */
  legal: { consentBeforeAnything: boolean; separateSensitiveConsent: boolean; autoRenewNoticeDays: number | null; privacyUrl: string | null; termsUrl: string | null };
  ai: { providers: AiProviderEntry[]; defaultOrder: string[] };
  dataResidency: "us" | "eu" | "cn";
}

function fromProfile(p: RegionProfile): RegionPolicy {
  return {
    code: p.code,
    edition: p.edition,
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
      privacyUrl: p.domainsArePlaceholders ? null : p.legal.privacyPolicyUrl,
      termsUrl: p.domainsArePlaceholders ? null : p.legal.termsUrl,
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

export function createRegionsLib(): RegionsLib {
  const cache = new Map<RegionCode, RegionPolicy>();
  return {
    policy(code) {
      let p = cache.get(code);
      if (!p) cache.set(code, (p = fromProfile(regions.getRegionProfile(code))));
      return p;
    },
    packetTemplates: (edition) => regions.listPacketTemplates({ edition }),
    packetTemplate: regions.getPacketTemplate,
    destinationPreset: regions.getDestinationPreset,
  };
}
