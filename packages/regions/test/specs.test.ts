import { DestinationPreset, IdPhotoSpec, PacketTemplate, type PacketRequirement } from "@freedomscan/schema";
import { describe, expect, it } from "vitest";
// Test-only consistency check against the shared i18n catalog (both packages belong to the
// content workstream; runtime code never imports across libraries).
import { en } from "../../i18n/src/catalogs/en.ts";
import {
  getDestinationPreset,
  getIdPhotoSpec,
  getPacketTemplate,
  groupPacketRequirements,
  isPacketComplete,
  isVerified,
  listDestinationPresets,
  listIdPhotoSpecs,
  listPacketTemplates,
  listTaxFormTypes,
  parseAnyOfGroup,
} from "../src/index.ts";

const specs = listIdPhotoSpecs();
const templates = listPacketTemplates();
const presets = listDestinationPresets();
const keys = new Set(Object.keys(en));
const VERIFIED_ON = "2026-12-21";

const unique = (ids: string[]) => new Set(ids).size === ids.length;

describe("spec database is valid against the schema", () => {
  it("ID photo specs parse unchanged", () => {
    for (const spec of specs) expect(IdPhotoSpec.parse(spec), spec.id).toEqual(spec);
  });
  it("packet templates parse unchanged (defaults already applied)", () => {
    for (const t of templates) expect(PacketTemplate.parse(t), t.id).toEqual(t);
  });
  it("destination presets parse unchanged", () => {
    for (const p of presets) expect(DestinationPreset.parse(p), p.id).toEqual(p);
  });

  it("ids are unique and lookups work", () => {
    expect(unique(specs.map((s) => s.id))).toBe(true);
    expect(unique(templates.map((t) => t.id))).toBe(true);
    expect(unique(presets.map((p) => p.id))).toBe(true);
    for (const t of templates) expect(unique(t.requirements.map((r) => r.id)), t.id).toBe(true);
    expect(getIdPhotoSpec("cn-id-card")?.pixels).toEqual({ width: 358, height: 441 });
    expect(getPacketTemplate("us-i9-employment")?.country).toBe("US");
    expect(getDestinationPreset("uscis-online-evidence")?.maxFileBytes).toBe(12_000_000);
    expect(getIdPhotoSpec("nope")).toBeUndefined();
  });

  it("only claims verification that happened, and verified entries cite a URL", () => {
    for (const entry of [...specs, ...templates, ...presets]) {
      expect([null, VERIFIED_ON], entry.id).toContain(entry.source.checkedAt);
      if (isVerified(entry)) expect(entry.source.url, entry.id).toMatch(/^https:\/\//);
    }
    const verified = specs.filter(isVerified).map((s) => s.id);
    expect(verified).toEqual(expect.arrayContaining(["gb-passport", "ca-passport", "hk-passport", "cn-visa", "tw-passport", "fr-passport-id"]));
    expect(verified).not.toContain("us-passport");
  });

  it("ID photo geometry is sane", () => {
    for (const s of specs) {
      if (s.headHeightMm) {
        expect(s.headHeightMm.min, s.id).toBeLessThanOrEqual(s.headHeightMm.max);
        expect(s.headHeightMm.max, s.id).toBeLessThan(s.heightMm);
      }
      if (s.minFileBytes && s.maxFileBytes) expect(s.minFileBytes).toBeLessThan(s.maxFileBytes);
      if (s.pixels && s.dpi) {
        // Pixel size matches the print size at the stated dpi (±2 px).
        expect(Math.abs((s.widthMm / 25.4) * s.dpi - s.pixels.width), s.id).toBeLessThanOrEqual(2);
        expect(Math.abs((s.heightMm / 25.4) * s.dpi - s.pixels.height), s.id).toBeLessThanOrEqual(2);
      }
    }
  });

  it("covers every App. E row", () => {
    const want = ["us-passport", "us-visa", "gb-passport", "schengen-visa", "ca-passport", "au-passport", "jp-passport", "kr-passport", "tw-passport", "hk-passport", "cn-id-card", "cn-passport", "cn-1inch", "cn-2inch"];
    for (const id of want) expect(getIdPhotoSpec(id), id).toBeDefined();
    expect(getIdPhotoSpec("ca-passport")).toMatchObject({ widthMm: 50, heightMm: 70 });
    expect(getIdPhotoSpec("hk-passport")).toMatchObject({ widthMm: 40, heightMm: 50 });
    expect(getIdPhotoSpec("tw-passport")?.headHeightMm).toEqual({ min: 32, max: 36 });
    expect(getIdPhotoSpec("cn-passport")).toMatchObject({ widthMm: 33, heightMm: 48 });
  });

  it("filters by country and edition", () => {
    expect(listIdPhotoSpecs({ country: "us" }).map((s) => s.id).sort()).toEqual(["us-passport", "us-visa"]);
    const cn = listIdPhotoSpecs({ edition: "cn" }).map((s) => s.id);
    expect(cn).not.toContain("tw-passport");
    expect(cn).toContain("us-visa");
    expect(listIdPhotoSpecs({ edition: "intl" }).map((s) => s.id)).toContain("tw-passport");
    expect(listPacketTemplates({ edition: "cn" }).every((t) => t.edition === "cn")).toBe(true);
    expect(listPacketTemplates({ country: "US" }).map((t) => t.id)).toContain("generic-travel");
    expect(listPacketTemplates({ country: "US", includeGeneric: false }).every((t) => t.country === "US")).toBe(true);
    expect(listDestinationPresets({ edition: "cn" }).map((p) => p.id).sort()).toEqual(["cn-email-10mb", "cn-web-upload-2mb"]);
  });

  it("template references resolve within the same edition", () => {
    for (const t of templates) {
      if (!t.destinationPresetId) continue;
      expect(getDestinationPreset(t.destinationPresetId)?.edition, t.id).toBe(t.edition);
    }
  });
});

describe("packet templates", () => {
  const i9 = getPacketTemplate("us-i9-employment")!;
  const met = (...ids: string[]) => (r: PacketRequirement) => ids.includes(r.id);

  it("I-9 accepts List A alone, or List B plus List C", () => {
    expect(isPacketComplete(i9.requirements, met("i9_list_a"))).toBe(true);
    expect(isPacketComplete(i9.requirements, met("i9_list_b", "i9_list_c"))).toBe(true);
    expect(isPacketComplete(i9.requirements, met("i9_list_b"))).toBe(false);
    expect(isPacketComplete(i9.requirements, met())).toBe(false);
    const { standalone, groups } = groupPacketRequirements(i9.requirements);
    expect(standalone).toEqual([]);
    expect(groups).toHaveLength(1);
    expect(groups[0]!.options.map((o) => [o.id, o.requirements.map((r) => r.id)])).toEqual([
      ["a", ["i9_list_a"]],
      ["bc", ["i9_list_b", "i9_list_c"]],
    ]);
  });

  it("rental income can be pay stubs or an employment letter", () => {
    const rental = getPacketTemplate("us-rental-application")!;
    const base = ["photo_id_front_back", "bank_statements_2_months"];
    expect(isPacketComplete(rental.requirements, met(...base, "recent_pay_stubs"))).toBe(true);
    expect(isPacketComplete(rental.requirements, met(...base, "employment_letter"))).toBe(true);
    expect(isPacketComplete(rental.requirements, met(...base))).toBe(false);
    const stubs = rental.requirements.find((r) => r.id === "recent_pay_stubs")!;
    expect(stubs).toMatchObject({ minCount: 2, maxAgeDays: 90, docTypes: ["pay_stub"] });
  });

  it("every alternative group offers at least two options", () => {
    for (const t of templates) {
      for (const g of groupPacketRequirements(t.requirements).groups) expect(g.options.length, `${t.id}:${g.id}`).toBeGreaterThan(1);
    }
    expect(parseAnyOfGroup("i9/bc")).toEqual({ group: "i9", option: "bc" });
    expect(parseAnyOfGroup("income")).toEqual({ group: "income", option: undefined });
  });

  it("UK visitor template follows GOV.UK (no bookings or insurance as evidence)", () => {
    const uk = getPacketTemplate("uk-standard-visitor-visa")!;
    const ids = uk.requirements.map((r) => r.id);
    expect(ids).toContain("valid_passport");
    expect(ids).not.toContain("bookings");
    expect(ids).not.toContain("travel_insurance");
  });

  it("covers every App. D row", () => {
    for (const id of ["us-rental-application", "us-i9-employment", "us-tax-season", "uk-standard-visitor-visa", "generic-travel", "cn-rental", "cn-onboarding", "cn-visa-materials"]) {
      expect(getPacketTemplate(id), id).toBeDefined();
    }
  });
});

describe("i18n keys exist for all data ids", () => {
  it("has names for specs, templates, items, presets, countries, purposes and backgrounds", () => {
    const want = [
      ...specs.flatMap((s) => [`idPhotoSpec.${s.id}`, `country.${s.country}`, `idPhoto.purpose.${s.purpose}`, ...s.backgrounds.map((b) => `idPhoto.background.${b}`)]),
      ...templates.flatMap((t) => [`packetTemplate.${t.id}`, `packetTemplate.${t.id}.desc`, `country.${t.country}`, ...t.requirements.map((r) => `packetItem.${r.id}`)]),
      ...presets.map((p) => `destination.${p.id}`),
    ];
    expect([...new Set(want)].filter((k) => !keys.has(k))).toEqual([]);
  });
});

describe("tax form types", () => {
  it("lists forms for every supported country", () => {
    for (const c of ["US", "GB", "CA", "AU", "JP", "KR", "TW", "CN", "DE", "FR", "ES", "IT", "PT", "BR"]) {
      expect(listTaxFormTypes(c).length, c).toBeGreaterThan(0);
    }
    expect(listTaxFormTypes("us").map((t) => t.code)).toEqual(expect.arrayContaining(["W-2", "1099-NEC", "1098"]));
    expect(listTaxFormTypes("UK").map((t) => t.code)).toContain("P60");
    expect(listTaxFormTypes("JP").find((t) => t.code === "源泉徴収票")?.typicalMonth).toBe(1);
    expect(listTaxFormTypes("ZZ")).toEqual([]);
  });

  it("has valid months and no duplicates", () => {
    const all = listTaxFormTypes();
    expect(unique(all.map((t) => `${t.country}:${t.code}`))).toBe(true);
    for (const t of all) if (t.typicalMonth !== undefined) expect(t.typicalMonth).toBeGreaterThanOrEqual(1), expect(t.typicalMonth).toBeLessThanOrEqual(12);
  });
});
