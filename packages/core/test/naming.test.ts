import { describe, expect, it } from "vitest";
import type { Field } from "@freedomscan/schema";
import { TYPE_WORDS, buildDocumentName, buildDocumentTitle, sanitizeFileName, uniqueFileName } from "../src/index.ts";
import { utf8Length } from "../src/util/text.ts";

const f = (key: string, value: Field["value"], currency?: string): Field => ({ key, value, confidence: 0.95, ...(currency ? { currency } : {}) });
const receipt = { type: "receipt" as const, fields: [f("vendor", "Costco"), f("total", 83.2, "USD")], documentDate: "2026-03-14" };

describe("buildDocumentName (App. B)", () => {
  it("receipt in en / zh-Hant / ja", () => {
    expect(buildDocumentName(receipt, { locale: "en" })).toBe("2026-03-14 Receipt Costco 83.20");
    expect(buildDocumentName(receipt, { locale: "zh-Hant" })).toBe("2026-03-14 收據 Costco 83.20");
    expect(buildDocumentName(receipt, { locale: "ja" })).toBe("2026-03-14 領収書 Costco 83.20");
    expect(buildDocumentTitle(receipt, { locale: "zh-Hant" })).toBe("收據 Costco 83.20");
  });

  it("calls a bill in Spanish what the app calls it: a \"cuenta\" is an account", () => {
    expect(TYPE_WORDS.es.bill).toBe("Factura de servicios");
    expect(TYPE_WORDS.es.bill).not.toBe(TYPE_WORDS.es.invoice);
  });

  it("names a bill for a whole year after the year, not after its December", () => {
    const tax = (period: string) => buildDocumentName({ type: "bill", fields: [f("institution", "Regione Campione"), f("period", period), f("amountDue", 187.5, "EUR")] }, { locale: "it" });
    expect(tax("2027-01-01/2027-12-31")).toBe("2027 Regione Campione Bolletta");
    expect(tax("2026-10-01/2026-12-31")).toBe("2026-12 Regione Campione Bolletta");
  });

  it("all App. B examples", () => {
    expect(buildDocumentName({ type: "id_card", fields: [f("name", "Wang Ming")], documentDate: "2026-12-01" }, { locale: "en" })).toBe("2026-12-01 ID Wang Ming");
    expect(buildDocumentName({ type: "passport", fields: [f("name", "Wang Ming"), f("expiryDate", "2031-05-01")] }, { locale: "en" })).toBe("Passport Wang Ming exp2031");
    expect(buildDocumentName({ type: "passport", fields: [f("name", "王小明"), f("expiryDate", "2031-05-01")] }, { locale: "zh-Hant" })).toBe("護照 王小明 2031");
    const bill = (inst: string) => ({ type: "bill" as const, fields: [f("institution", inst), f("period", "2026-10-15/2026-11-13"), f("amountDue", 117.42, "USD")] });
    expect(buildDocumentName(bill("PG&E"), { locale: "en" })).toBe("2026-11 PG&E Bill");
    expect(buildDocumentName(bill("台電"), { locale: "zh-Hant" })).toBe("2026-11 台電 帳單");
    expect(buildDocumentName({ type: "contract", fields: [f("parties", ["Oak Props", "Jane Doe"]), f("effectiveDate", "2026-01-01")] }, { locale: "en" })).toBe("2026-01-01 Contract Oak Props");
    expect(buildDocumentName({ type: "tax_form", fields: [f("formType", "W-2"), f("taxYear", 2026), f("payer", "Acme Inc.")] }, { locale: "en" })).toBe("2026 W-2 Acme Inc");
    const exam = { type: "exam_paper" as const, fields: [f("subject", "Math"), f("date", "2026-12-18")] };
    expect(buildDocumentName(exam, { locale: "en" })).toBe("2026-12-18 Math Exam");
    expect(buildDocumentName(exam, { locale: "zh-Hant" })).toBe("2026-12-18 數學 考卷");
    expect(buildDocumentName({ type: "id_photo", fields: [f("spec", "US Passport")], capturedAt: "2026-12-20T10:00:00+08:00" }, { locale: "en" })).toBe("ID Photo US Passport 2026-12-20");
  });

  it("capture modes, zero-decimal currencies and templates", () => {
    expect(buildDocumentName({ type: "other", mode: "whiteboard", fields: [], capturedAt: "2026-12-18T09:00:00Z" }, { locale: "zh-Hant" })).toBe("2026-12-18 白板");
    expect(buildDocumentName({ type: "receipt", fields: [f("vendor", "さくら書店"), f("total", 3300, "JPY")], documentDate: "2026-03-14" }, { locale: "ja" })).toBe("2026-03-14 領収書 さくら書店 3300");
    expect(buildDocumentName(receipt, { locale: "en", template: "{日期} {商家} {金額}" })).toBe("2026-03-14 Costco 83.20");
    expect(buildDocumentName(receipt, { locale: "en", template: "{vendor}: {date}" })).toBe("Costco- 2026-03-14");
    // Missing values collapse instead of leaving double spaces.
    expect(buildDocumentName({ type: "receipt", fields: [f("total", 5, "USD")], documentDate: "2026-01-02" }, { locale: "en" })).toBe("2026-01-02 Receipt 5.00");
  });
});

describe("sanitizeFileName", () => {
  it("strips/maps characters illegal on Windows, macOS and Android", () => {
    expect(sanitizeFileName('a/b:c*?"<>|d')).toBe("a-b-c'-d");
    expect(sanitizeFileName("a\u0000b\tc\nd")).toBe("ab c d");
    expect(sanitizeFileName("  report. . .  ")).toBe("report");
    expect(sanitizeFileName("..hidden")).toBe("hidden");
    expect(sanitizeFileName("x\u202Egnp.exe")).toBe("xgnp.exe");
  });

  it("avoids Windows reserved names", () => {
    expect(sanitizeFileName("CON")).toBe("CON_");
    expect(sanitizeFileName("nul.txt")).toBe("nul_.txt");
    expect(sanitizeFileName("com1")).toBe("com1_");
    expect(sanitizeFileName("Console")).toBe("Console");
  });

  it("caps length without splitting graphemes, keeps the extension", () => {
    expect(sanitizeFileName("a".repeat(200))).toHaveLength(120);
    const withExt = sanitizeFileName("x".repeat(200) + ".pdf");
    expect(withExt).toHaveLength(120);
    expect(withExt.endsWith(".pdf")).toBe(true);
    const family = "👨‍👩‍👧";
    const emoji = sanitizeFileName(family.repeat(30));
    expect(emoji.length).toBeLessThanOrEqual(120);
    expect(emoji.length % family.length).toBe(0);
    const cjk = sanitizeFileName("收據".repeat(100));
    expect(utf8Length(cjk)).toBeLessThanOrEqual(240);
    expect(sanitizeFileName("abcdef", 3)).toBe("abc");
  });

  it("never returns an empty name", () => {
    expect(sanitizeFileName("")).toBe("Untitled");
    expect(sanitizeFileName("???")).toBe("Untitled");
    expect(sanitizeFileName("   ")).toBe("Untitled");
  });
});

describe("uniqueFileName", () => {
  it('adds " (2)", " (3)" … before the extension, case-insensitively', () => {
    expect(uniqueFileName("x.pdf", [])).toBe("x.pdf");
    expect(uniqueFileName("x.pdf", ["x.pdf"])).toBe("x (2).pdf");
    expect(uniqueFileName("x.pdf", new Set(["x.pdf", "x (2).pdf"]))).toBe("x (3).pdf");
    expect(uniqueFileName("x.pdf", ["X.PDF"])).toBe("x (2).pdf");
    expect(uniqueFileName("x (2).pdf", ["x (2).pdf"])).toBe("x (3).pdf");
    expect(uniqueFileName("2026-03-14 Receipt Costco 83.20", ["2026-03-14 Receipt Costco 83.20"])).toBe("2026-03-14 Receipt Costco 83.20 (2)");
  });
});
