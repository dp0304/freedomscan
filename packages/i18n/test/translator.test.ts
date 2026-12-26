import { DOCUMENT_FIELDS, DocumentType, LOCALES } from "@freedomscan/schema";
import { describe, expect, it } from "vitest";
import {
  countryName,
  createTranslator,
  destinationName,
  docTypeLabel,
  fieldLabel,
  fieldValueCodes,
  fieldValueLabel,
  folderLabel,
  formatMessage,
  idPhotoSpecName,
  localeName,
  modeLabel,
  packetItemLabel,
  packetTemplateDescription,
  packetTemplateTitle,
  parseMessage,
  permissionDescription,
  permissionLabel,
  planLabel,
  reminderLabel,
  shortcutLabel,
  storageLabel,
  syncStateLabel,
  useCaseDescription,
  useCaseLabel,
} from "../src/index.ts";

const NNBSP = "\u202F";

describe("createTranslator", () => {
  it("interpolates and pluralizes", () => {
    const t = createTranslator("en");
    expect(t.t("status.savedTo", { path: "Google Drive › Freedomscan › Receipts" })).toBe(
      "Saved to Google Drive › Freedomscan › Receipts",
    );
    expect(t.t("common.pages", { count: 1 })).toBe("1 page");
    expect(t.t("common.pages", { count: 0 })).toBe("0 pages");
    expect(t.t("common.pages", { count: 1234 })).toBe("1,234 pages");
    expect(t.t("permission.expiresIn", { days: 1 })).toBe("Expires in 1 day");
  });

  it("translates into Chinese with regional wording", () => {
    expect(createTranslator("zh-Hant").t("status.savedTo", { path: "Google 雲端硬碟 › 自由掃描 › 收據" })).toBe(
      "已存到 Google 雲端硬碟 › 自由掃描 › 收據",
    );
    expect(createTranslator("zh-Hans").t("common.pages", { count: 3 })).toBe("3 页");
  });

  it("falls back locale → extra.en → en → key", () => {
    const t = createTranslator("ja", { en: { "app.onlyEnglish": "Only in English" } });
    expect(t.t("app.onlyEnglish")).toBe("Only in English");
    expect(t.t("no.such.key")).toBe("no.such.key");
    expect(t.has("common.save")).toBe(true);
    expect(t.has("app.onlyEnglish")).toBe(true);
    expect(t.has("no.such.key")).toBe(false);
    expect(t.has("toString")).toBe(false);
  });

  it("lets extra catalogs add and override strings", () => {
    const t = createTranslator("de", { de: { "common.save": "Sichern", "screen.title": "Hallo {name}" } });
    expect(t.t("common.save")).toBe("Sichern");
    expect(t.t("screen.title", { name: "Ana" })).toBe("Hallo Ana");
    expect(t.locale).toBe("de");
  });

  it("formats a fallback message with the rules of its own language", () => {
    // fr: 0 and 1 are "one"; ja has only "other" — an English fallback must still say "1 page".
    expect(formatMessage("{n, plural, one {# jour} other {# jours}}", "fr", { n: 0 })).toBe("0 jour");
    expect(formatMessage("{n, plural, one {# jour} other {# jours}}", "fr", { n: 1000000 })).toBe(
      `1${NNBSP}000${NNBSP}000 jours`,
    );
    const t = createTranslator("ja", { en: { "x.pages": "{count, plural, one {# page} other {# pages}}" } });
    expect(t.t("x.pages", { count: 1 })).toBe("1 page");
  });

  it("never throws: missing params stay visible, broken messages render raw", () => {
    const t = createTranslator("en", { en: { broken: "Hello {name" } });
    expect(t.t("status.savedTo")).toBe("Saved to {path}");
    expect(t.t("broken")).toBe("Hello {name");
  });
});

describe("message syntax", () => {
  it("supports apostrophe quoting, select, exact matches and offset", () => {
    expect(formatMessage("It''s {n}, don't '{n}'", "en", { n: 5 })).toBe("It's 5, don't {n}");
    expect(formatMessage("{s, select, female {She} male {He} other {They}} came", "en", { s: "x" })).toBe("They came");
    expect(formatMessage("{n, plural, =0 {none} one {# item} other {# items}}", "en", { n: 0 })).toBe("none");
    expect(formatMessage("{n, plural, offset:1 =0 {nobody} =1 {you} one {you and # other} other {you and # others}}", "en", { n: 3 })).toBe(
      "you and 2 others",
    );
    expect(formatMessage("{when, date, long}", "en", { when: "2026-12-21" })).toBe("December 21, 2026");
  });

  it("rejects malformed messages", () => {
    expect(() => parseMessage("{n, plural, one {x}}")).toThrow();
    expect(() => parseMessage("{unclosed")).toThrow();
  });
});

describe("labels", () => {
  it("labels schema values", () => {
    expect(docTypeLabel("passport", "zh-Hant")).toBe("護照");
    expect(docTypeLabel("pay_stub", "zh-Hans")).toBe("工资条");
    expect(modeLabel("exam_paper", "en")).toBe("Exam paper");
    expect(useCaseLabel("applications", "zh-Hant")).toBe("證件與送件");
    expect(useCaseDescription("study", "en").length).toBeGreaterThan(0);
    expect(shortcutLabel("compress_to_size", "zh-Hans")).toBe("压缩到指定大小");
    expect(storageLabel("google_drive", "zh-Hant")).toBe("Google 雲端硬碟");
    expect(syncStateLabel("synced", "en")).toBe("Synced");
    expect(permissionLabel("hidden", "zh-Hans")).toBe("不可见");
    expect(permissionDescription("write", "en")).toMatch(/confirm/i);
    expect(reminderLabel("passport_expiry", "zh-Hant")).toBe("護照到期");
    expect(planLabel("plus", "zh-Hans")).toBe("Plus");
  });

  it("prefers type-specific field labels and humanizes unknown keys", () => {
    expect(fieldLabel("issueDate", "en")).toBe("Issue date");
    expect(fieldLabel("issueDate", "en", "invoice")).toBe("Invoice date");
    expect(fieldLabel("issueDate", "zh-Hans", "invoice")).toBe("开票日期");
    expect(fieldLabel("someNewField", "en")).toBe("Some new field");
  });

  it("labels folders, including the tax-year folder", () => {
    expect(folderLabel("work_contracts", "zh-Hans")).toBe("合同");
    expect(folderLabel("tax_year", "en", { year: "2026" })).toBe("2026");
    expect(folderLabel("tax_year", "en")).toBe(String(new Date().getFullYear()));
  });

  it("labels regions data by id and falls back to the English literal", () => {
    expect(idPhotoSpecName({ id: "tw-passport", name: "Taiwan passport" }, "zh-Hant")).toBe("中華民國護照");
    expect(idPhotoSpecName({ id: "xx-new", name: "New spec" }, "zh-Hant")).toBe("New spec");
    expect(packetTemplateTitle({ id: "us-i9-employment", title: "x" }, "zh-Hans")).toBe("美国入职（I-9 表）");
    expect(packetTemplateDescription({ id: "nope", description: "Literal" }, "en")).toBe("Literal");
    expect(packetItemLabel({ id: "visa", label: "Visa" }, "zh-Hant")).toBe("簽證");
    expect(packetItemLabel({ id: "other", label: "packetItem.passport" }, "zh-Hans")).toBe("护照");
    expect(packetItemLabel({ id: "other", label: "Custom item" }, "de")).toBe("Custom item");
    expect(destinationName({ id: "generic-email-10mb", name: "x" }, "zh-Hans")).toBe("邮件附件（10 MB）");
    expect(countryName("tw", "zh-Hans")).toBe("中国台湾");
    expect(countryName("generic", "en")).toBe("Any country");
    expect(countryName("ZZ", "en")).toBe("ZZ");
  });

  it("says in words what documents keep as codes", () => {
    const label = (...a: Parameters<typeof fieldValueLabel>) => fieldValueLabel(...a);
    expect(label("passport", "sex", "F", "zh-Hant")).toBe("女");
    expect(label("id_card", "sex", "男", "en")).toBe("Male");
    // The same code on two papers.
    expect(label("insurance_policy", "kind", "auto", "zh-Hant")).toBe("汽車險");
    expect(label("contract", "renewal", "auto", "zh-Hant")).toBe("自動續約");
    expect(label("medical_record", "kind", "visit_summary", "de")).toBe("Arztbericht");
    expect(label("mistake", "reviewStatus", "new", "zh-Hans")).toBe("新");
    expect(label("passport", "nationality", "TWN", "zh-Hans", () => ({ iso2: "TW", names: {} }))).toBe("中国台湾");
    expect(label("passport", "nationality", "NZL", "de", () => ({ iso2: "NZ", names: { de: ["Neuseeland"] } }))).toBe("Neuseeland");
    expect(label("passport", "nationality", "D", "en", (code) => (code === "DEU" ? { iso2: "DE", names: {} } : null))).toBe("Germany");
    // What was written on the paper stays as it was written.
    expect(label("passport", "nationality", "中華民國", "en", () => ({ iso2: "TW", names: {} }))).toBeNull();
    expect(label("passport", "nationality", "XYZ", "en", () => null)).toBeNull();
    expect(label("receipt", "paymentMethod", "LINE Pay", "ja")).toBeNull();
    expect(label("receipt", "category", "差旅", "ja")).toBeNull();
    expect(label("invoice", "issuer", "paid", "en")).toBeNull();
  });

  it("has a word in every language for every code that can be chosen", () => {
    const missing = LOCALES.flatMap((locale) =>
      DocumentType.options.flatMap((type) => DOCUMENT_FIELDS[type].flatMap((f) => fieldValueCodes(type, f.key).filter((code) => !fieldValueLabel(type, f.key, code, locale)).map((code) => `${locale} ${type}.${f.key}.${code}`))));
    expect(missing).toEqual([]);
    expect(fieldValueCodes("medical_record", "kind")).toHaveLength(7);
    expect(fieldValueCodes("lease", "renewal")).toEqual(["auto", "none"]);
    expect(fieldValueCodes("contract", "title")).toEqual([]);
  });

  it("names locales by their endonyms", () => {
    expect(localeName("zh-Hant")).toBe("繁體中文");
    expect(localeName("zh-Hans")).toBe("简体中文");
    expect(localeName("pt")).toBe("Português");
  });
});
