/**
 * @freedomscan/regions — the "region profile" (§4.2): every difference between the
 * international and CN editions lives here, plus the open spec database (§8.13, §11):
 * ID photo specs (App. E), packet templates (App. D), destination presets.
 * Spec data is licensed CC BY-SA 4.0; every entry carries a SourceRef with checkedAt.
 *
 * Returned objects are shared and frozen — copy before modifying.
 *
 * The names exported here are what the other packages and the apps rely on: change one together with its users.
 */
import type { DestinationPreset, Edition, IdPhotoSpec, Locale, PacketTemplate, RegionCode, SourceRef } from "@freedomscan/schema";
import { countryDefaults, DEFAULT_DIGITAL_CONSENT_AGE, DIGITAL_CONSENT_AGES, normalizeCountry } from "./countries.ts";
import { REGION_PROFILES } from "./profiles.ts";
import { DESTINATION_PRESETS } from "./specs/destinations.ts";
import { ID_PHOTO_SPECS, idPhotoSpecInEdition } from "./specs/id-photos.ts";
import { PACKET_TEMPLATES } from "./specs/packets.ts";
import { TAX_FORM_TYPES } from "./specs/tax-forms.ts";
import type { CountryDefaults, RegionProfile, TaxFormType } from "./types.ts";

export type { Availability, StorageProviderInfo, AiProviderEntry, RegionProfile, CountryDefaults, TaxFormType } from "./types.ts";
export { groupPacketRequirements, isPacketComplete, parseAnyOfGroup, type AnyOfGroup } from "./specs/packets.ts";
export { normalizeCountry, DIGITAL_CONSENT_AGES, DEFAULT_DIGITAL_CONSENT_AGE } from "./countries.ts";

function deepFreeze<T>(value: T): T {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const v of Object.values(value)) deepFreeze(v);
  }
  return value;
}
deepFreeze(REGION_PROFILES);
deepFreeze(ID_PHOTO_SPECS);
deepFreeze(PACKET_TEMPLATES);
deepFreeze(DESTINATION_PRESETS);
deepFreeze(TAX_FORM_TYPES);

const byId = <T extends { id: string }>(items: readonly T[]) => new Map(items.map((item) => [item.id, item]));
const ID_PHOTO_BY_ID = byId(ID_PHOTO_SPECS);
const TEMPLATE_BY_ID = byId(PACKET_TEMPLATES);
const PRESET_BY_ID = byId(DESTINATION_PRESETS);

/** Country filter: exact ISO code (case-insensitive; "EU" = Schengen) plus "generic" entries. */
const countryMatches = (entryCountry: string, wanted: string | undefined, includeGeneric: boolean): boolean => {
  if (wanted === undefined) return true;
  const w = wanted.trim().toUpperCase();
  if (w === "GENERIC") return entryCountry === "generic";
  return entryCountry.toUpperCase() === (normalizeCountry(w) || w) || (includeGeneric && entryCountry === "generic");
};

// ── Region profiles ─────────────────────────────────────────────────────────────────────────

export function getRegionProfile(code: RegionCode): RegionProfile {
  const profile = REGION_PROFILES[code];
  if (!profile) throw new Error(`@freedomscan/regions: unknown region "${String(code)}"`);
  return profile;
}

export function listRegionProfiles(): RegionProfile[] {
  return Object.values(REGION_PROFILES);
}

/** Brand for a region and UI language: 自由掃描 (zh-Hant), 自由扫描 (zh-Hans), Freedomscan otherwise. */
export function brandName(region: RegionCode, locale: Locale): string {
  const { brand } = getRegionProfile(region);
  return locale === "zh-Hant" ? brand.zhHant : locale === "zh-Hans" ? brand.zhHans : brand.latin;
}

/** US → Letter + M/D/Y; most others → A4 + local format (§4.2). Unknown → A4/YMD. Accepts "us", "en-US", "UK". */
export function getCountryDefaults(country: string): CountryDefaults {
  return countryDefaults(country);
}

/** Age under which a guardian must consent (GDPR Art. 8 per member state, COPPA, PIPL…). Default 16. */
export function getDigitalConsentAge(country: string): number {
  return DIGITAL_CONSENT_AGES[normalizeCountry(country)] ?? DEFAULT_DIGITAL_CONSENT_AGE;
}

// ── Spec database (CC BY-SA 4.0) ────────────────────────────────────────────────────────────

/** True when the entry was checked against its official source (checkedAt set). */
export function isVerified(entry: { source: SourceRef }): boolean {
  return entry.source.checkedAt !== null;
}

export function listIdPhotoSpecs(filter?: { country?: string; edition?: Edition }): IdPhotoSpec[] {
  return ID_PHOTO_SPECS.filter(
    (spec) =>
      countryMatches(spec.country, filter?.country, false) &&
      (filter?.edition === undefined || idPhotoSpecInEdition(spec.id, filter.edition)),
  );
}

export function getIdPhotoSpec(id: string): IdPhotoSpec | undefined {
  return ID_PHOTO_BY_ID.get(id);
}

/** With `country`, "generic" templates are included unless `includeGeneric: false`. */
export function listPacketTemplates(filter?: { edition?: Edition; country?: string; includeGeneric?: boolean }): PacketTemplate[] {
  return PACKET_TEMPLATES.filter(
    (t) =>
      (filter?.edition === undefined || t.edition === filter.edition) &&
      countryMatches(t.country, filter?.country, filter?.includeGeneric ?? true),
  );
}

export function getPacketTemplate(id: string): PacketTemplate | undefined {
  return TEMPLATE_BY_ID.get(id);
}

/** With `country`, "generic" presets are included unless `includeGeneric: false`. */
export function listDestinationPresets(filter?: { edition?: Edition; country?: string; includeGeneric?: boolean }): DestinationPreset[] {
  return DESTINATION_PRESETS.filter(
    (p) =>
      (filter?.edition === undefined || p.edition === filter.edition) &&
      countryMatches(p.country, filter?.country, filter?.includeGeneric ?? true),
  );
}

export function getDestinationPreset(id: string): DestinationPreset | undefined {
  return PRESET_BY_ID.get(id);
}

export function listTaxFormTypes(country?: string): TaxFormType[] {
  if (country === undefined) return [...TAX_FORM_TYPES];
  const code = normalizeCountry(country);
  return TAX_FORM_TYPES.filter((t) => t.country === code);
}
