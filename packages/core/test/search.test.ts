import { describe, expect, it } from "vitest";
import type { Field } from "@freedomscan/schema";
import { SearchIndex, matchesFilters, parseSearchQuery, tokenize, type IndexedDocument } from "../src/index.ts";
import { COSTCO, LEASE } from "./fixtures.ts";

const f = (key: string, value: Field["value"], currency?: string): Field => ({ key, value, confidence: 0.95, ...(currency ? { currency } : {}) });

const DOCS: IndexedDocument[] = [
  { id: "costco", title: "Receipt Costco 83.20", type: "receipt", folder: "Finance/Receipts/2026", tags: ["groceries"], documentDate: "2026-03-14",
    fields: [f("vendor", "Costco"), f("total", 83.2, "USD"), f("date", "2026-03-14")], pages: [{ page: 1, text: COSTCO }] },
  { id: "bestbuy", title: "Receipt Best Buy 1299.00", type: "receipt", folder: "Finance/Receipts/2026", tags: ["electronics", "warranty"], documentDate: "2026-02-01",
    fields: [f("vendor", "Best Buy"), f("total", 1299, "USD")], pages: [{ page: 1, text: "BEST BUY\nMacBook Air 13\nTOTAL 1,299.00" }] },
  { id: "lease", title: "Lease Oak Properties LLC", type: "lease", folder: "Home", tags: [], documentDate: "2026-01-01",
    fields: [f("landlord", "Oak Properties LLC"), f("monthlyRent", 2400, "USD"), f("endDate", "2026-12-31")], pages: [{ page: 1, text: LEASE }] },
  { id: "passport", title: "Passport Wang Ming exp2027", type: "passport", folder: "IDs", tags: [], documentDate: null,
    fields: [f("name", "Wang Ming"), f("expiryDate", "2027-05-01")], pages: [{ page: 1, text: "PASSPORT\nWANG MING" }] },
  { id: "power-tw", title: "2026-11 台電 帳單", type: "bill", folder: "財務/帳單", tags: [], documentDate: "2026-11-20",
    fields: [f("institution", "台電"), f("amountDue", 1234, "TWD")], pages: [{ page: 1, text: "台灣電力公司\n電費帳單\n應繳總金額 1,234 元" }] },
  { id: "power-cn", title: "国家电网 电费账单", type: "bill", folder: "财务/账单", tags: [], documentDate: "2026-10-05",
    fields: [f("institution", "国家电网"), f("amountDue", 300, "CNY")], pages: [{ page: 1, text: "国家电网\n电费账单\n本期应缴 300.00 元\n缴费截止日期 2026-10-25" }] },
  { id: "tax", title: "2026 W-2 Acme Inc", type: "tax_form", folder: "Tax/2026", tags: [], documentDate: null,
    fields: [f("formType", "W-2"), f("taxYear", 2026), f("payer", "Acme Inc")], pages: [{ page: 1, text: "Form W-2 Wage and Tax Statement" }] },
];

function index(): SearchIndex {
  const idx = new SearchIndex();
  for (const d of DOCS) idx.add(d);
  return idx;
}
const ids = (hits: { id: string }[]) => hits.map((h) => h.id);

describe("parseSearchQuery", () => {
  it("parses filters, types, folders, tags, phrases and exclusions", () => {
    const q = parseSearchQuery('type:receipt vendor:Costco amount>100 amount>=100 expires:2027 date:2026-03 tag:x folder:"Tax/2026" "quoted phrase" hello -draft');
    expect(q.types).toEqual(["receipt"]);
    expect(q.filters).toEqual([
      { key: "vendor", op: "~", value: "Costco" },
      { key: "amount", op: ">", value: 100 },
      { key: "amount", op: ">=", value: 100 },
      { key: "expires", op: "=", value: "2027" },
      { key: "date", op: "=", value: "2026-03" },
    ]);
    expect(q.tags).toEqual(["x"]);
    expect(q.folders).toEqual(["Tax/2026"]);
    expect(q.phrases).toEqual(["quoted phrase"]);
    expect(q.terms).toEqual(["hello"]);
    expect(q.exclude).toEqual(["draft"]);
  });

  it("understands localized keys and type words", () => {
    const q = parseSearchQuery("類型：收據 金額>50 到期:2027");
    expect(q.types).toEqual(["receipt"]);
    expect(q.filters).toEqual([{ key: "amount", op: ">", value: 50 }, { key: "expires", op: "=", value: "2027" }]);
    expect(parseSearchQuery("type:receipts").types).toEqual(["receipt"]);
  });
});

describe("tokenize", () => {
  it("folds case/accents/width and emits CJK bigrams", () => {
    expect(tokenize("Café ＣＯＳＴＣＯ")).toEqual(["cafe", "costco"]);
    expect(tokenize("電費帳單")).toEqual(["电费", "费帐", "帐单"].map((s) => tokenize(s)[0]!));
    expect(tokenize("帳單")).toEqual(tokenize("账单"));
    expect(tokenize("台")).toEqual(["台"]);
  });
});

describe("SearchIndex", () => {
  it("BM25 full text with prefix matching and snippets", () => {
    const idx = index();
    expect(idx.size).toBe(DOCS.length);
    const hits = idx.search("costco");
    expect(ids(hits)[0]).toBe("costco");
    const snip = hits[0]!.snippets[0]!;
    const [a, b] = snip.highlights[0]!;
    expect(snip.text.slice(a, b).toLowerCase()).toBe("costco");
    expect(ids(idx.search("cost"))).toContain("costco");
    expect(ids(idx.search("macbook"))).toEqual(["bestbuy"]);
  });

  it("filters: type, amount, expires (alias), date prefix, folder, tags", () => {
    const idx = index();
    expect(ids(idx.search("type:receipt amount>100"))).toEqual(["bestbuy"]);
    expect(ids(idx.search("vendor:costco"))).toEqual(["costco"]);
    expect(ids(idx.search("expires:2027"))).toEqual(["passport"]);
    expect(ids(idx.search("date:2026-03"))).toEqual(["costco"]);
    expect(ids(idx.search('folder:"Finance/Receipts"')).sort()).toEqual(["bestbuy", "costco"]);
    expect(ids(idx.search("tag:warranty"))).toEqual(["bestbuy"]);
    expect(ids(idx.search("receipt", { folderPrefix: "Finance" })).sort()).toEqual(["bestbuy", "costco"]);
    expect(ids(idx.search("year:2026 type:tax_form"))).toEqual(["tax"]);
    expect(ids(idx.search("receipt -costco"))).toEqual(["bestbuy"]);
  });

  it("phrases and Chinese (Traditional ⇄ Simplified)", () => {
    const idx = index();
    expect(ids(idx.search('"monthly rent"'))).toEqual(["lease"]);
    expect(ids(idx.search("帳單")).sort()).toEqual(["power-cn", "power-tw"]);
    expect(ids(idx.search("电费")).sort()).toEqual(["power-cn", "power-tw"]);
    expect(ids(idx.search("国家电网"))).toEqual(["power-cn"]);
    const tw = idx.search("台電")[0]!;
    expect(tw.id).toBe("power-tw");
  });

  it("serializes and restores", () => {
    const idx = index();
    const copy = SearchIndex.fromJSON(JSON.parse(JSON.stringify(idx.toJSON())));
    expect(copy.size).toBe(idx.size);
    expect(ids(copy.search("costco"))).toEqual(ids(idx.search("costco")));
    idx.remove("costco");
    expect(ids(idx.search("costco"))).toEqual([]);
    expect(idx.size).toBe(DOCS.length - 1);
  });

  it("matchesFilters on its own", () => {
    expect(matchesFilters(DOCS[0]!, parseSearchQuery("amount<100 vendor:cost"))).toBe(true);
    expect(matchesFilters(DOCS[0]!, parseSearchQuery("amount>=100"))).toBe(false);
    expect(matchesFilters(DOCS[2]!, parseSearchQuery("type:lease amount=2400"))).toBe(true);
  });
});
