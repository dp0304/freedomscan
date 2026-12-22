import {
  CaptureMode,
  DefaultFolderKey,
  DocumentType,
  DOCUMENT_FIELDS,
  LOCALES,
  PermissionLevel,
  PlanId,
  ReminderKind,
  Shortcut,
  StorageKind,
  SyncState,
  UseCase,
} from "@freedomscan/schema";
import { describe, expect, it } from "vitest";
import {
  brandName,
  CATALOGS,
  createTranslator,
  en,
  getCatalog,
  messageArguments,
  parseMessage,
} from "../src/index.ts";

const enKeys = Object.keys(en).sort();
const asRecord = (locale: (typeof LOCALES)[number]) => CATALOGS[locale] as Readonly<Record<string, string>>;

describe("catalog completeness", () => {
  it.each(LOCALES)("%s has exactly the English key set, all non-empty", (locale) => {
    const catalog = asRecord(locale);
    expect(Object.keys(catalog).sort()).toEqual(enKeys);
    const empty = Object.entries(catalog).filter(([, v]) => typeof v !== "string" || v.trim() === "");
    expect(empty).toEqual([]);
  });

  it.each(LOCALES)("%s messages parse and use the same placeholders as English", (locale) => {
    const catalog = asRecord(locale);
    const problems: string[] = [];
    for (const key of enKeys) {
      const message = catalog[key] ?? "";
      try {
        parseMessage(message);
      } catch (e) {
        problems.push(`${key}: ${(e as Error).message}`);
        continue;
      }
      const want = messageArguments((en as Record<string, string>)[key] ?? "").join(",");
      const got = messageArguments(message).join(",");
      if (want !== got) problems.push(`${key}: en {${want}} vs {${got}}`);
    }
    expect(problems).toEqual([]);
  });

  it("has a key for every schema value the UI labels", () => {
    const required = [
      ...DocumentType.options.map((v) => `docType.${v}`),
      ...Object.values(DOCUMENT_FIELDS).flatMap((fields) => fields.map((f) => `field.${f.key}`)),
      ...DefaultFolderKey.options.map((v) => `folder.${v}`),
      ...CaptureMode.options.map((v) => `mode.${v}`),
      ...UseCase.options.flatMap((v) => [`use.${v}`, `use.${v}.desc`]),
      ...Shortcut.options.map((v) => `shortcut.${v}`),
      ...SyncState.options.map((v) => `sync.${v}`),
      ...PermissionLevel.options.flatMap((v) => [`permission.${v}`, `permission.${v}.desc`]),
      ...ReminderKind.options.map((v) => `reminder.${v}`),
      ...StorageKind.options.map((v) => `storage.${v}`),
      ...PlanId.options.map((v) => `plan.${v}`),
    ];
    expect(required.filter((key) => !(key in en))).toEqual([]);
  });

  it("type-specific field overrides point at real fields of that type", () => {
    const overrides = enKeys.filter((k) => /^field\.[a-z_]+\.[A-Za-z0-9]+$/.test(k));
    expect(overrides.length).toBeGreaterThan(0);
    for (const key of overrides) {
      const [, type, field] = key.split(".") as [string, keyof typeof DOCUMENT_FIELDS, string];
      expect(DOCUMENT_FIELDS[type]?.some((f) => f.key === field), key).toBe(true);
    }
  });

  it("uses the brand name for each locale", () => {
    expect(brandName("zh-Hant")).toBe("自由掃描");
    expect(brandName("zh-Hans")).toBe("自由扫描");
    for (const locale of LOCALES.filter((l) => !l.startsWith("zh"))) expect(brandName(locale)).toBe("Freedomscan");
    expect(CATALOGS["zh-Hant"]["folder.libraryRoot"]).toBe("自由掃描");
    expect(CATALOGS["zh-Hans"]["folder.libraryRoot"]).toBe("自由扫描");
  });

  it("keeps zh-Hant and zh-Hans in their own scripts and regional wording", () => {
    const simplifiedOnly = /[扫设档们这个说时网盘机页载删线码证储务动关开发单选应该从记产门题书号类级报账]/;
    const traditionalOnly = /[掃設檔們這個說時網盤機頁載刪線碼證儲務動關開發單選應該從記產門題書號類級報帳]/;
    const leaks = (locale: "zh-Hant" | "zh-Hans", re: RegExp) =>
      Object.entries(CATALOGS[locale]).filter(([, v]) => re.test(v)).map(([k]) => k);
    expect(leaks("zh-Hant", simplifiedOnly)).toEqual([]);
    expect(leaks("zh-Hans", traditionalOnly)).toEqual([]);
    // Taiwan vs mainland vocabulary.
    expect(CATALOGS["zh-Hant"]["storage.device"]).toBe("這台裝置");
    expect(CATALOGS["zh-Hans"]["storage.device"]).toBe("本机");
    expect(CATALOGS["zh-Hant"]["docType.exam_paper"]).toBe("考卷");
    expect(CATALOGS["zh-Hans"]["docType.exam_paper"]).toBe("试卷");
    expect(CATALOGS["zh-Hans"]["consent.privacyPolicy"]).toBe("《隐私政策》");
  });

  it("getCatalog returns a mutable copy", () => {
    const copy = getCatalog("en");
    copy["common.save"] = "changed";
    expect(en["common.save"]).toBe("Save");
  });
});

describe("translations", () => {
  const translated = LOCALES.filter((locale) => locale !== "en");

  it.each(translated)("%s is a real translation, not an English placeholder", (locale) => {
    const catalog = asRecord(locale);
    expect(catalog).not.toBe(en);
    // Product names, codes and format-only strings ("{year}", "•••• {last4}") legitimately match
    // English; more than a few percent means a block was left untranslated.
    const same = enKeys.filter((key) => catalog[key] === (en as Record<string, string>)[key]);
    expect(same.length / enKeys.length).toBeLessThan(0.08);
  });

  it.each(["es", "pt", "fr", "de", "it"] as const)(
    "%s uses typographic apostrophes (a straight ' is quoting syntax in messages)",
    (locale) => {
      expect(Object.entries(asRecord(locale)).filter(([, v]) => v.includes("'"))).toEqual([]);
    },
  );

  it("follows French spacing: U+202F before ? ! ;, U+00A0 before : and inside « »", () => {
    const bad = Object.entries(asRecord("fr")).filter(
      ([, v]) => /[^\u202F][?!;]|[^\u00A0]:|«[^\u00A0]|[^\u00A0]»/.test(v),
    );
    expect(bad).toEqual([]);
  });

  it("applies each language's plural rules to catalog messages", () => {
    expect(createTranslator("fr").t("common.pages", { count: 0 })).toBe("0 page");
    expect(createTranslator("fr").t("common.pages", { count: 1.5 })).toBe("1,5 page");
    expect(createTranslator("de").t("common.pages", { count: 1 })).toBe("1 Seite");
    expect(createTranslator("de").t("common.pages", { count: 1.5 })).toBe("1,5 Seiten");
    expect(createTranslator("it").t("permission.expiresIn", { days: 3 })).toBe("Scade tra 3 giorni");
    expect(createTranslator("es").t("common.documents", { count: 1 })).toBe("1 documento");
    expect(createTranslator("pt").t("sync.pending", { count: 2 })).toBe(
      "2 documentos ainda não foram sincronizados",
    );
  });

  it("formats placeholders with locale wording", () => {
    expect(createTranslator("de").t("ai.wantsToEdit", { client: "Claude", title: "Mietvertrag" })).toBe(
      "Claude möchte „Mietvertrag“ ändern",
    );
    expect(createTranslator("fr").t("plan.howToCancel")).toBe("Comment résilier\u202F?");
    expect(createTranslator("it").t("common.pageOf", { page: 2, total: 5 })).toBe("Pagina 2 di 5");
  });
});
