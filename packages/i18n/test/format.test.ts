import { describe, expect, it } from "vitest";
import {
  currencyMinorDigits,
  daysBetween,
  formatBytes,
  formatDate,
  formatMinorUnits,
  formatMoney,
  formatNumber,
  formatRelativeDays,
  minorToMajor,
} from "../src/index.ts";

const NBSP = "\u00A0";
const NNBSP = "\u202F";

describe("formatNumber", () => {
  it("groups and separates per locale", () => {
    expect(formatNumber(1234567.891, "en")).toBe("1,234,567.891");
    expect(formatNumber(1234567.891, "de")).toBe("1.234.567,891");
    expect(formatNumber(1234567.5, "fr")).toBe(`1${NNBSP}234${NNBSP}567,5`);
    expect(formatNumber(1234.5, "pt")).toBe("1.234,5");
    expect(formatNumber(1234, "ja")).toBe("1,234");
    expect(formatNumber(-1234.5, "en")).toBe("-1,234.5");
  });

  it("applies Spanish minimum grouping (4-digit numbers are not grouped)", () => {
    expect(formatNumber(1234, "es")).toBe("1234");
    expect(formatNumber(12345, "es")).toBe("12.345");
  });

  it("rounds half away from zero on the decimal value, not the binary float", () => {
    expect(formatNumber(1.005, "en", { maximumFractionDigits: 2 })).toBe("1.01");
    expect(formatNumber(2.5, "en", { maximumFractionDigits: 0 })).toBe("3");
    expect(formatNumber(1, "en", { minimumFractionDigits: 2 })).toBe("1.00");
  });

  it("formats percentages", () => {
    expect(formatNumber(0.256, "en", { style: "percent" })).toBe("26%");
    expect(formatNumber(0.5, "fr", { style: "percent" })).toBe(`50${NNBSP}%`);
    expect(formatNumber(0.5, "de", { style: "percent" })).toBe(`50${NBSP}%`);
  });
});

describe("formatMoney", () => {
  it("places symbols per locale", () => {
    expect(formatMoney(24.99, "USD", "en")).toBe("$24.99");
    expect(formatMoney(24.99, "USD", "de")).toBe(`24,99${NBSP}$`);
    expect(formatMoney(24.99, "EUR", "fr")).toBe(`24,99${NBSP}€`);
    expect(formatMoney(1234.5, "EUR", "de")).toBe(`1.234,50${NBSP}€`);
    expect(formatMoney(24.99, "BRL", "pt")).toBe(`R$${NBSP}24,99`);
    expect(formatMoney(24.99, "EUR", "pt", { country: "PT" })).toBe(`24,99${NBSP}€`);
    expect(formatMoney(3.99, "GBP", "en")).toBe("£3.99");
    expect(formatMoney(-5, "USD", "en")).toBe("-$5.00");
  });

  it("disambiguates dollars and yuan/yen by locale and country", () => {
    expect(formatMoney(10, "CNY", "zh-Hans")).toBe("¥10.00");
    expect(formatMoney(10, "CNY", "en")).toBe("CN¥10.00");
    expect(formatMoney(1000, "JPY", "ja")).toBe("￥1,000");
    expect(formatMoney(1000, "JPY", "en")).toBe("¥1,000");
    expect(formatMoney(300, "TWD", "zh-Hant")).toBe("NT$300");
    expect(formatMoney(12000, "KRW", "ko")).toBe("₩12,000");
    expect(formatMoney(5, "CAD", "en", { country: "CA" })).toBe("$5.00");
    expect(formatMoney(24.99, "MXN", "es", { country: "MX" })).toBe("$24.99");
  });

  it("keeps the decimals an amount has, also where the currency has no cents", () => {
    expect(formatMoney(60.5, "TWD", "zh-Hant")).toBe("NT$60.5");
    expect(formatMoney(2.65, "TWD", "en")).toBe("NT$2.65");
    expect(formatMoney(12.5, "JPY", "ja")).toBe("￥12.5");
    expect(formatMoney(60, "TWD", "zh-Hant")).toBe("NT$60");
    expect(formatMoney(0.1 + 0.2, "TWD", "zh-Hant")).toBe("NT$0.3");
    expect(formatMoney(60.5, "TWD", "zh-Hant", { maximumFractionDigits: 0 })).toBe("NT$61");
  });

  it("can drop a zero fraction (plan cards: ¥88)", () => {
    expect(formatMoney(88, "CNY", "zh-Hans", { trimZeroFraction: true })).toBe("¥88");
    expect(formatMoney(88.5, "CNY", "zh-Hans", { trimZeroFraction: true })).toBe("¥88.50");
  });

  it("converts minor units (PlanPrice) with ISO 4217 exponents", () => {
    expect(currencyMinorDigits("USD")).toBe(2);
    expect(currencyMinorDigits("JPY")).toBe(0);
    expect(currencyMinorDigits("KWD")).toBe(3);
    expect(minorToMajor(2499, "USD")).toBe(24.99);
    expect(formatMinorUnits(2499, "USD", "en")).toBe("$24.99");
    expect(formatMinorUnits(8800, "CNY", "zh-Hans")).toBe("¥88.00");
    expect(formatMinorUnits(1000, "JPY", "ja")).toBe("￥1,000");
  });
});

describe("formatBytes", () => {
  it("uses binary units with one decimal below 10", () => {
    expect(formatBytes(0, "en")).toBe(`0${NBSP}B`);
    expect(formatBytes(999, "en")).toBe(`999${NBSP}B`);
    expect(formatBytes(1536, "en")).toBe(`1.5${NBSP}KB`);
    expect(formatBytes(10 * 1024 ** 2, "en")).toBe(`10${NBSP}MB`);
    expect(formatBytes(1024 ** 2 - 1, "en")).toBe(`1${NBSP}MB`);
    expect(formatBytes(2.5 * 1024 ** 2, "de")).toBe(`2,5${NBSP}MB`);
  });

  it("localizes units and spacing", () => {
    expect(formatBytes(1536, "fr")).toBe(`1,5${NBSP}Ko`);
    expect(formatBytes(5 * 1024 ** 3, "zh-Hant")).toBe("5GB");
  });
});

describe("formatDate", () => {
  const d = "2026-03-14";
  it("reads a day as written, and a moment in world time as the day it was here", () => {
    expect(formatDate("2026-03-14T23:30:00-07:00", "en")).toBe("3/14/2026");
    const late = new Date(2026, 2, 14, 0, 30);
    const night = new Date(2026, 2, 14, 23, 30);
    expect([late, night].map((d) => formatDate(d.toISOString(), "en"))).toEqual(["3/14/2026", "3/14/2026"]);
    expect(formatRelativeDays(late.toISOString(), "en", night)).toBe("today");
  });
  it("uses the locale's order and month names", () => {
    expect(formatDate(d, "en")).toBe("3/14/2026");
    expect(formatDate(d, "en", { style: "medium" })).toBe("Mar 14, 2026");
    expect(formatDate(d, "en", { style: "long" })).toBe("March 14, 2026");
    expect(formatDate(d, "de")).toBe("14.03.2026");
    expect(formatDate(d, "de", { style: "long" })).toBe("14. März 2026");
    expect(formatDate(d, "fr", { style: "long" })).toBe("14 mars 2026");
    expect(formatDate("2026-03-01", "fr", { style: "long" })).toBe("1er mars 2026");
    expect(formatDate(d, "es", { style: "long" })).toBe("14 de marzo de 2026");
    expect(formatDate(d, "pt", { style: "medium" })).toBe("14 de mar. de 2026");
    expect(formatDate(d, "it", { style: "long" })).toBe("14 marzo 2026");
  });

  it("puts the year first for Chinese, Japanese and Korean", () => {
    expect(formatDate(d, "zh-Hant", { style: "medium" })).toBe("2026年3月14日");
    expect(formatDate(d, "zh-Hans", { style: "long" })).toBe("2026年3月14日");
    expect(formatDate(d, "ja")).toBe("2026/03/14");
    expect(formatDate(d, "ja", { style: "long" })).toBe("2026年3月14日");
    expect(formatDate(d, "ko")).toBe("2026. 3. 14.");
    expect(formatDate(d, "ko", { style: "long" })).toBe("2026년 3월 14일");
  });

  it("follows the country's numeric order when given", () => {
    expect(formatDate(d, "en", { country: "GB" })).toBe("14/03/2026");
    expect(formatDate(d, "en", { country: "GB", style: "medium" })).toBe("14 Mar 2026");
    expect(formatDate(d, "en", { country: "CN" })).toBe("2026-03-14");
    expect(formatDate(d, "es", { country: "MX" })).toBe("14/03/2026");
    expect(formatDate(d, "de", { country: "US" })).toBe("3/14/2026");
  });

  it("reads date-only strings as calendar dates and tolerates bad input", () => {
    expect(formatDate(new Date(2026, 0, 5), "en")).toBe("1/5/2026");
    expect(formatDate("2026-01-05T23:30:00-08:00", "en")).toBe("1/5/2026");
    expect(formatDate("nope", "en")).toBe("nope");
  });
});

describe("formatRelativeDays", () => {
  const now = new Date(2026, 11, 21, 15, 30); // 2026-12-21, afternoon local time

  it("counts calendar days", () => {
    expect(daysBetween("2027-09-02", now)).toBe(255);
    expect(daysBetween("2027-01-15", now)).toBe(25);
    expect(daysBetween("2026-12-18", now)).toBe(-3);
  });

  it("phrases the distance per locale", () => {
    expect(formatRelativeDays("2027-09-02", "zh-Hant", now)).toBe("還有 255 天");
    expect(formatRelativeDays("2027-09-02", "zh-Hans", now)).toBe("还有 255 天");
    expect(formatRelativeDays("2027-09-02", "en", now)).toBe("in 255 days");
    expect(formatRelativeDays("2027-01-15", "en", now)).toBe("in 25 days");
    expect(formatRelativeDays("2026-12-18", "en", now)).toBe("3 days ago");
    expect(formatRelativeDays("2027-09-02", "ja", now)).toBe("あと255日");
    expect(formatRelativeDays("2027-09-02", "ko", now)).toBe("255일 남음");
    expect(formatRelativeDays("2027-09-02", "es", now)).toBe("dentro de 255 días");
    expect(formatRelativeDays("2026-12-18", "pt", now)).toBe("há 3 dias");
    expect(formatRelativeDays("2026-12-18", "fr", now)).toBe("il y a 3 jours");
    expect(formatRelativeDays("2027-09-02", "de", now)).toBe("in 255 Tagen");
    expect(formatRelativeDays("2026-12-18", "it", now)).toBe("3 giorni fa");
    expect(formatRelativeDays("2028-12-20", "en", now)).toBe("in 730 days");
    expect(formatRelativeDays("2028-12-22", "en", now)).toBe("in 2 years");
    expect(formatRelativeDays("2036-01-01", "zh-Hant", now)).toBe("還有 9 年");
    expect(formatRelativeDays("2001-05-06", "de", now)).toBe("vor 26 Jahren");
  });

  it("uses words for today/tomorrow/yesterday unless numeric is forced", () => {
    expect(formatRelativeDays("2026-12-21", "en", now)).toBe("today");
    expect(formatRelativeDays("2026-12-22", "zh-Hant", now)).toBe("明天");
    expect(formatRelativeDays("2026-12-20", "de", now)).toBe("gestern");
    expect(formatRelativeDays("2026-12-22", "en", now, { numeric: "always" })).toBe("in 1 day");
    expect(formatRelativeDays("2026-12-22", "es", now, { numeric: "always" })).toBe("dentro de 1 día");
  });
});
