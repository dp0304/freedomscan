import { describe, expect, it } from "vitest";
// (all languages: the app itself loads only its own)
import "@freedomscan/i18n";
import { DOCUMENT_FIELDS, type DocumentType, type Field, type Locale } from "@freedomscan/schema";
import { processCapture } from "@freedomscan/core";
import { amountsOnPages, asKind, askKind, corrected, daysAhead, daysOnPages, editText, listEntries, periodDays, periodOf, titleAfter, typedValue, type FieldValue } from "../src/features/document/value.ts";

const f = (key: string, value: FieldValue, more: Partial<Field> = {}): Field => ({ key, value, confidence: 0.6, needsReview: true, ...more });
const typed = (type: DocumentType, key: string, text: string, locale: Locale = "en", before?: FieldValue) => typedValue(type, key, text, locale, before);

describe("what somebody types for a value", () => {
  it("asks for each value in its own way", () => {
    expect(askKind("receipt", "total")).toBe("money");
    expect(askKind("receipt", "date")).toBe("date");
    expect(askKind("bill", "period")).toBe("period");
    expect(askKind("passport", "sex")).toBe("choice");
    expect(askKind("passport", "nationality")).toBe("country");
    expect(askKind("contract", "parties")).toBe("list");
    expect(askKind("receipt", "vendor")).toBe("text");
    // What such a paper doesn't have by itself, as it looks.
    expect(askKind("other", "guests", ["Ann", "Ben"])).toBe("list");
    expect(askKind("other", "day", "2026-01-02")).toBe("date");
  });

  it("knows an amount however it is written, and says when it is none", () => {
    for (const text of ["12,50", "12.50", "US$12.50", "１２．５０"]) expect(typed("receipt", "total", text)).toMatchObject({ value: 12.5 });
    expect(typed("receipt", "total", "1,234.56")).toEqual({ value: 1234.56 });
    expect(typed("receipt", "total", "1.234,56")).toEqual({ value: 1234.56 });
    expect(typed("receipt", "total", "1.234,56 €")).toEqual({ value: 1234.56, currency: "EUR" });
    expect(typed("receipt", "total", "NT$1,200", "zh-Hant")).toEqual({ value: 1200, currency: "TWD" });
    // A "$" is the money the paper is in anyway.
    expect(typed("receipt", "total", "$5")).toEqual({ value: 5 });
    expect(typed("receipt", "total", "about ten")).toEqual({ wrong: "number" });
    expect(typed("receipt", "total", "  ")).toEqual({ value: null });
  });

  it("takes a word for the code it stands for, in every language of the app", () => {
    expect(typed("passport", "sex", "male")).toEqual({ value: "M" });
    expect(typed("passport", "sex", "男", "zh-Hant")).toEqual({ value: "M" });
    expect(typed("passport", "sex", "X-ray")).toEqual({ value: "X-ray" });
    expect(typed("passport", "nationality", "Taiwan")).toEqual({ value: "TWN" });
    expect(typed("passport", "nationality", "台灣", "zh-Hant")).toEqual({ value: "TWN" });
    expect(typed("passport", "nationality", "Atlantis")).toEqual({ value: "Atlantis" });
    expect(typed("receipt", "currency", "NT$")).toEqual({ value: "TWD" });
  });

  it("parts a list by lines or commas, but not the name of a company", () => {
    expect(typed("contract", "parties", "Ann Lee, Ben Wu")).toEqual({ value: ["Ann Lee", "Ben Wu"] });
    expect(typed("contract", "parties", "Ann Lee\n\nBen Wu, Jr.\n")).toEqual({ value: ["Ann Lee", "Ben Wu, Jr."] });
    expect(typed("contract", "parties", "王小明、林美", "zh-Hant")).toEqual({ value: ["王小明", "林美"] });
    expect(listEntries("Acme, Inc., Ben Wu")).toEqual(["Acme, Inc.", "Ben Wu"]);
    // One entry that had a comma stays one.
    expect(listEntries("Ann, tenant of flat 3", ["Ann, tenant of flat 2"])).toEqual(["Ann, tenant of flat 3"]);
    expect(typed("contract", "parties", " , ")).toEqual({ value: null });
  });

  it("writes numbers of papers with the digits of the paper", () => {
    expect(typed("passport", "passportNumber", " Ｘ１２３４５６７ ")).toEqual({ value: "X1234567" });
    expect(typed("receipt", "vendor", "Corner\n  Shop")).toEqual({ value: "Corner Shop" });
  });

  it("changes nothing when nothing was changed", () => {
    const values: [DocumentType, string, FieldValue][] = [
      ["receipt", "total", 1234.56],
      ["receipt", "currency", "TWD"],
      ["passport", "nationality", "TWN"],
      ["passport", "sex", "F"],
      ["contract", "parties", ["Ann Lee", "Acme, Inc."]],
      ["contract", "parties", ["Wu, Ben"]],
      ["tax_form", "taxYear", 2025],
    ];
    for (const locale of ["en", "zh-Hant", "zh-Hans", "de", "es"] as const) {
      for (const [type, key, value] of values) expect(typed(type, key, editText(type, key, value, locale), locale, value), `${locale} ${type}.${key}`).toEqual({ value });
    }
  });

  it("keeps a whole month as the month it is", () => {
    for (const value of ["2026-11", "2026-02", "2026-01-15/2026-02-14", "2026-01-15"]) expect(periodOf(...periodDays(value))).toBe(value);
    expect(periodOf("2026-03-31", "2026-01-01")).toBe("2026-01-01/2026-03-31");
    expect(periodOf("", "")).toBeNull();
  });
});

describe("a document with a corrected value", () => {
  /** As an upload makes one, with the name the app gives. */
  const receipt = (locale: Locale = "en") => {
    const text = locale === "en" ? "COSTCO WHOLESALE\n12/14/2026 15:02\nSUBTOTAL 76.80\nTAX 6.40\nTOTAL $83.20\nVISA ************4821" : "晴光超市\n統一編號 00012343\n2026/12/13 18:22\n銷售額 1,208\n營業稅 60\n合計 NT$1,268\n信用卡 VISA 末四碼 4821";
    const r = processCapture({ pages: [{ page: 1, text, confidence: 0.95, words: [], lines: [] } as never], mode: "receipt", locale, region: "intl-us", now: new Date("2026-12-16T10:00:00+08:00"), utcOffsetMinutes: 480 });
    return { ...r.meta, documentDate: r.meta.documentDate ?? null, title: r.fileName };
  };

  it("is sure of it, and keeps the place on the page", () => {
    const doc = { ...receipt(), title: "Mine", fields: [f("total", 88.2, { page: 1, box: [0.1, 0.2, 0.3, 0.25], currency: "USD" }), f("date", "2026-12-14")] };
    const { fields, title } = corrected(doc, { key: "total", value: 83.2 });
    expect(fields[0]).toEqual({ key: "total", value: 83.2, confidence: 1, confirmed: true, page: 1, box: [0.1, 0.2, 0.3, 0.25], currency: "USD" });
    expect(fields[1]).toEqual(doc.fields[1]);
    expect(title).toBeUndefined();
    // Picked from somewhere else on the pages: the old place is not where it stands.
    const [picked] = corrected(doc, { key: "total", value: 76.8, page: 2 }).fields;
    expect(picked).toMatchObject({ value: 76.8, page: 2 });
    expect(picked).not.toHaveProperty("box");
    expect(corrected(doc, { key: "total", value: null }).fields[0]).toMatchObject({ value: null, confirmed: true });
  });

  it("moves the day of the document along, unless somebody chose another", () => {
    const doc = receipt();
    expect(doc.documentDate).toBe("2026-12-14");
    expect(corrected(doc, { key: "date", value: "2026-12-04" }).documentDate).toBe("2026-12-04");
    expect(corrected(doc, { key: "date", value: null }).documentDate).toBeNull();
    expect(corrected({ ...doc, documentDate: "2026-12-20" }, { key: "date", value: "2026-12-04" })).not.toHaveProperty("documentDate");
    expect(corrected(doc, { key: "vendor", value: "Costco" })).not.toHaveProperty("documentDate");
  });

  it("lets the name follow that the app gave, and leaves one that somebody chose", () => {
    for (const locale of ["en", "zh-Hant", "zh-Hans"] as const) {
      const doc = receipt(locale);
      const { title } = corrected(doc, { key: "total", value: 99 });
      expect(title, doc.title).toMatch(/99/);
      expect(title).not.toBe(doc.title);
      expect(corrected(doc, { key: "date", value: "2026-12-04" }).title).toMatch(/2026-12-04/);
      expect(corrected({ ...doc, title: "Food" }, { key: "total", value: 99 })).not.toHaveProperty("title");
      expect(titleAfter(doc, { ...doc, documentDate: "2026-11-30" })).toMatch(/2026-11-30/);
    }
  });

  it("corrects the day in front of a name that somebody has touched up", () => {
    const doc = { ...receipt(), title: "2026-12-14 Party food" };
    expect(corrected(doc, { key: "date", value: "2026-12-04" })).toMatchObject({ documentDate: "2026-12-04", title: "2026-12-04 Party food" });
    expect(corrected(doc, { key: "total", value: 99 })).not.toHaveProperty("title");
    // Without a day there is nothing better to put there, and another day is not the paper's.
    expect(corrected(doc, { key: "date", value: null })).not.toHaveProperty("title");
    expect(corrected({ ...doc, title: "2026-12-01 Party food" }, { key: "date", value: "2026-12-04" })).not.toHaveProperty("title");
  });

  it("changes the money of every amount with the money of the paper", () => {
    const doc = { ...receipt(), fields: [f("total", 100, { currency: "USD" }), f("tax", 5, { currency: "USD" }), f("currency", "USD"), f("vendor", "Shop")] };
    const { fields } = corrected(doc, { key: "currency", value: "TWD" });
    expect(fields.map((x) => x.currency)).toEqual(["TWD", "TWD", undefined, undefined]);
    expect(fields[2]).toMatchObject({ value: "TWD", confirmed: true });
  });
});

describe("a document as another kind of paper", () => {
  const text = "PG&E Energy Statement\nAccount No: 4410 2290 58-3\nStatement Date: 12/05/2026\nAmount Due: $142.37\nDue Date: 01/01/2027";
  const pages = [{ page: 1, text }];
  const opts = { locale: "en", region: "intl-us" } as const;
  /** A bill that was taken for a receipt. */
  const wrong = () => {
    const fields = [f("vendor", "PG&E Energy"), f("date", "2027-01-01", { confidence: 0.92 }), f("total", 142.37, { currency: "USD" })];
    return { type: "receipt" as const, fields, documentDate: "2027-01-01", capturedAt: "2026-12-06T10:00:00+08:00", title: "2027-01-01 Receipt PG&E Energy 142.37" };
  };

  it("reads its values again for that kind, and names it by them", () => {
    const next = asKind(wrong(), "bill", pages, opts);
    expect(next.fields?.map((x) => [x.key, x.value])).toEqual([["institution", "PG&E"], ["accountNumber", "4410 2290 58-3"], ["amountDue", 142.37], ["dueDate", "2027-01-01"]]);
    expect(next.title).toBe("2027-01 PG&E Bill");
    expect(asKind(wrong(), "invoice", pages, opts).documentDate).toBe("2026-12-05");
    expect(asKind({ ...wrong(), title: "Electricity" }, "bill", pages, opts)).not.toHaveProperty("title");
    expect(asKind({ ...wrong(), documentDate: "2026-12-07" }, "invoice", pages, opts)).not.toHaveProperty("documentDate");
  });

  it("keeps what somebody has confirmed, what an AI wrote, and the place of a value that is the same", () => {
    const doc = { ...wrong(), type: "invoice" as const, fields: [f("issuer", "PG&E Co", { confirmed: true }), f("dueDate", "2027-01-01", { box: [0.1, 0.2, 0.3, 0.25], page: 1 }), f("amount", 14.2), f("meter", "A-77")] };
    const { fields } = asKind(doc, "bill", pages, opts);
    expect(fields?.map((x) => x.key)).toEqual(["institution", "accountNumber", "amountDue", "dueDate", "issuer", "meter"]);
    expect(fields?.[3]).toEqual(doc.fields[1]);
    expect(asKind({ ...doc, fields: [f("dueDate", null, { confirmed: true })] }, "bill", pages, opts).fields?.filter((x) => x.key === "dueDate")).toEqual([f("dueDate", null, { confirmed: true })]);
  });

  it("changes nothing else where there is nothing to read", () => {
    expect(asKind(wrong(), "bill", [], opts)).toEqual({ type: "bill" });
    expect(asKind(wrong(), "bill", [{ page: 1, text: " " }], opts)).toEqual({ type: "bill" });
    expect(asKind(wrong(), "receipt", pages, opts)).toEqual({ type: "receipt" });
  });
});

describe("what else stands on the pages", () => {
  const pages = [
    { page: 1, text: "Lease agreement\nSigned on January 5, 2026\nThe term ends on February 3, 2027. Notice by December 5, 2026." },
    { page: 2, text: "Rent $2,400.00 per month, deposit $4,800.00\nRenewal by January 3, 2027" },
  ];

  it("offers other days, the last ones first for an end", () => {
    expect(daysOnPages(pages, "endDate", { locale: "en", except: "2027-02-03" })[0]).toMatchObject({ value: "2027-01-03", page: 2 });
    expect(daysOnPages(pages, "date", { locale: "en" })[0]).toMatchObject({ value: "2026-01-05", page: 1 });
    expect(daysAhead(pages, "2026-12-25", { locale: "en" })).toEqual(["2027-01-03", "2027-02-03"]);
  });

  it("offers other amounts, the largest first, and for a tax only smaller ones than the total", () => {
    expect(amountsOnPages(pages, { locale: "en", except: 2400 }).map((a) => a.value)).toEqual([4800]);
    expect(amountsOnPages(pages, { locale: "en", below: 4800 }).map((a) => a.value)).toEqual([2400]);
  });

  it("has a way to ask for every value a paper can have", () => {
    for (const [type, defs] of Object.entries(DOCUMENT_FIELDS)) for (const d of defs) expect(askKind(type as DocumentType, d.key), `${type}.${d.key}`).toBeTruthy();
  });
});
