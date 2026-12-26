import { LOCALES, PlanId, RegionCode, StorageKind, editionOf } from "@freedomscan/schema";
import { describe, expect, it } from "vitest";
import { en } from "../../i18n/src/catalogs/en.ts";
import {
  brandName,
  getCountryDefaults,
  getDigitalConsentAge,
  getRegionProfile,
  listRegionProfiles,
  normalizeCountry,
} from "../src/index.ts";

const keys = new Set(Object.keys(en));

describe("region profiles", () => {
  it("exist for every region code and match its edition", () => {
    expect(listRegionProfiles().map((p) => p.code).sort()).toEqual([...RegionCode.options].sort());
    for (const code of RegionCode.options) expect(getRegionProfile(code).edition).toBe(editionOf(code));
    expect(() => getRegionProfile("xx" as never)).toThrow();
  });

  it("sets locales and login methods per edition", () => {
    const us = getRegionProfile("intl-us");
    expect(us.locales).toEqual([...LOCALES]);
    expect(us.defaultLocale).toBe("en");
    expect(us.loginMethods).toEqual(["apple", "google", "email_link", "passkey"]);
    const cn = getRegionProfile("cn");
    expect(cn.locales).toEqual(["zh-Hans", "en"]);
    expect(cn.defaultLocale).toBe("zh-Hans");
    expect(cn.loginMethods).toEqual(["phone_sms", "wechat", "apple"]);
  });

  it("prices plans in minor units", () => {
    const price = (code: "intl-us" | "intl-eu" | "cn", plan: string) => getRegionProfile(code).plans.find((p) => p.plan === plan);
    expect(price("intl-us", "plus")).toEqual({ plan: "plus", currency: "USD", monthly: 299, yearly: 2499 });
    expect(price("intl-us", "family")).toEqual({ plan: "family", currency: "USD", monthly: null, yearly: 4999 });
    expect(price("cn", "plus")).toEqual({ plan: "plus", currency: "CNY", monthly: 1000, yearly: 8800 });
    expect(price("cn", "family")?.yearly).toBe(16800);
    expect(getRegionProfile("intl-us").aiTopUp).toEqual({ pages: 500, price: 399, currency: "USD" });
    expect(getRegionProfile("cn").aiTopUp).toEqual({ pages: 500, price: 2500, currency: "CNY" });
    const eu = getRegionProfile("intl-eu");
    expect(eu.plans.every((p) => p.currency === "EUR")).toBe(true);
    expect(eu.pricesArePlaceholders).toBe(true);
    for (const p of listRegionProfiles()) {
      expect(p.plans.map((x) => x.plan).sort()).toEqual([...PlanId.options].sort());
      for (const x of p.plans) for (const v of [x.monthly, x.yearly]) if (v !== null) expect(Number.isInteger(v)).toBe(true);
    }
  });

  it("lists storage per edition with valid i18n keys", () => {
    for (const p of listRegionProfiles()) {
      const kinds = p.storage.map((s) => s.kind);
      expect(new Set(kinds).size).toBe(kinds.length);
      expect(kinds[0]).toBe("device");
      for (const s of p.storage) {
        expect(StorageKind.options).toContain(s.kind);
        expect(keys.has(s.visibilityKey), s.visibilityKey).toBe(true);
        expect(keys.has(s.nameKey ?? ""), s.kind).toBe(true);
      }
      for (const k of p.accountOptionalStorage) expect(kinds).toContain(k);
    }
    const intl = getRegionProfile("intl-us").storage;
    expect(intl.find((s) => s.kind === "icloud_drive")).toMatchObject({ appleOnly: true, web: "no", remoteAi: "no" });
    expect(intl.find((s) => s.kind === "google_drive")).toMatchObject({ web: "needs_remote_access", auth: "oauth" });
    expect(intl.find((s) => s.kind === "google_drive")?.notes).toMatch(/drive\.file/);
    const cn = getRegionProfile("cn").storage.map((s) => s.kind);
    expect(cn).toEqual(expect.arrayContaining(["baidu_netdisk", "aliyun_drive", "jianguoyun"]));
    expect(cn).not.toContain("google_drive");
    expect(getRegionProfile("cn").accountOptionalStorage).toEqual(["device"]);
  });

  it("configures AI providers per edition", () => {
    for (const p of listRegionProfiles()) {
      const ids = p.ai.providers.map((x) => x.id);
      expect([...p.ai.defaultOrder].sort()).toEqual([...ids].sort());
      for (const x of p.ai.providers) if (x.baseUrl) expect(x.baseUrl).toMatch(/^https:\/\//);
    }
    expect(getRegionProfile("intl-us").ai.providers[0]).toMatchObject({ kind: "anthropic", models: { small: "claude-haiku-5-5", large: "claude-sonnet-5-5" } });
    const eu = getRegionProfile("intl-eu").ai;
    expect(eu.providers.find((x) => x.id === eu.defaultOrder[0])?.dataRegions).toContain("eu");
    const cn = getRegionProfile("cn").ai;
    expect(cn.providers.map((x) => x.id)).toEqual(["deepseek", "qwen", "doubao", "kimi"]);
    expect(cn.providers.every((x) => x.dataRegions.join() === "cn" && x.verifyBeforeLaunch && x.kind === "openai_compatible")).toBe(true);
    expect(cn.onDevice).toBe("check_at_launch");
  });

  it("applies CN compliance rules", () => {
    const cn = getRegionProfile("cn");
    expect(cn.share).toMatchObject({ extractionCodeByDefault: true, contentModeration: true, reportAbuse: true, defaultExpiryDays: 7 });
    expect(cn.inbox).toEqual({ verification: "phone", contentModeration: true });
    expect(cn.legal).toMatchObject({ consentBeforeAnything: true, separateSensitiveConsent: true, autoRenewNoticeDays: 5, minAgeWithoutGuardian: 14 });
    expect(cn.dataResidency).toBe("cn");
    const us = getRegionProfile("intl-us");
    expect(us.legal).toMatchObject({ consentBeforeAnything: false, autoRenewNoticeDays: null, minAgeWithoutGuardian: "local_digital_consent_age" });
    expect(us.inbox.verification).toBe("email");
  });

  it("sends nobody to an address that isn't ours", () => {
    for (const p of listRegionProfiles()) {
      expect(p.domainsArePlaceholders, p.code).toBe(true);
      const pages = [p.legal.privacyPolicyUrl, p.legal.termsUrl].map((url) => url.replace(/^https:\/\/|\/.*$/gu, ""));
      expect([...Object.values(p.domains), ...pages].filter((host) => !host.endsWith(".invalid")), p.code).toEqual([]);
    }
    expect(getRegionProfile("intl-eu").domains.api).not.toBe(getRegionProfile("intl-us").domains.api);
  });

  it("names the brand per UI language", () => {
    expect(brandName("intl-us", "en")).toBe("Freedomscan");
    expect(brandName("intl-us", "zh-Hant")).toBe("自由掃描");
    expect(brandName("cn", "zh-Hans")).toBe("自由扫描");
    expect(brandName("cn", "en")).toBe("Freedomscan");
  });
});

describe("country defaults", () => {
  it.each([
    ["US", "Letter", "MDY", "USD", "en"],
    ["us", "Letter", "MDY", "USD", "en"],
    ["en-US", "Letter", "MDY", "USD", "en"],
    ["CA", "Letter", "YMD", "CAD", "en"],
    ["MX", "Letter", "DMY", "MXN", "es"],
    ["PH", "Letter", "MDY", "PHP", "en"],
    ["CL", "Letter", "DMY", "CLP", "es"],
    ["TW", "A4", "YMD", "TWD", "zh-Hant"],
    ["zh_Hant_TW", "A4", "YMD", "TWD", "zh-Hant"],
    ["HK", "A4", "DMY", "HKD", "zh-Hant"],
    ["CN", "A4", "YMD", "CNY", "zh-Hans"],
    ["JP", "A4", "YMD", "JPY", "ja"],
    ["KR", "A4", "YMD", "KRW", "ko"],
    ["GB", "A4", "DMY", "GBP", "en"],
    ["UK", "A4", "DMY", "GBP", "en"],
    ["DE", "A4", "DMY", "EUR", "de"],
    ["FR", "A4", "DMY", "EUR", "fr"],
    ["ES", "A4", "DMY", "EUR", "es"],
    ["IT", "A4", "DMY", "EUR", "it"],
    ["PT", "A4", "DMY", "EUR", "pt"],
    ["BR", "A4", "DMY", "BRL", "pt"],
    ["IN", "A4", "DMY", "INR", "en"],
    ["SE", "A4", "YMD", "SEK", "en"],
    ["ZZ", "A4", "YMD", "USD", "en"],
  ] as const)("%s → %s %s %s %s", (country, paper, dateFormat, currency, defaultLocale) => {
    expect(getCountryDefaults(country)).toMatchObject({ paper, dateFormat, currency, defaultLocale });
  });

  it("normalizes country input", () => {
    expect(getCountryDefaults("de").country).toBe("DE");
    expect(normalizeCountry("en-GB")).toBe("GB");
    expect(normalizeCountry("EL")).toBe("GR");
    expect(normalizeCountry("zh-Hant")).toBe("");
    expect(getCountryDefaults("").country).toBe("");
  });

  it("gives the digital-consent age", () => {
    expect(getDigitalConsentAge("DE")).toBe(16);
    expect(getDigitalConsentAge("fr")).toBe(15);
    expect(getDigitalConsentAge("ES")).toBe(14);
    expect(getDigitalConsentAge("US")).toBe(13);
    expect(getDigitalConsentAge("ZZ")).toBe(16);
  });
});
