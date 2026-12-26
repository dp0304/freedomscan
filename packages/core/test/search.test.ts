import { describe, expect, it } from "vitest";
import type { Field, Locale } from "@freedomscan/schema";
import { SearchIndex, findWord, matchesFilters, parseSearchQuery, searchFold, searchText, searchVariants, tokenize, type IndexedDocument } from "../src/index.ts";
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
    // As the apps write it: with a curly apostrophe, in capitals, in words nobody would use in a file name.
    for (const [q, type] of [['type:"Driver’s license"', "drivers_license"], ["類型:銀行對帳單", "bank_statement"], ["类型:租房合同", "lease"], ["タイプ:給料明細", "pay_stub"], ['tipo:"Carta d’identità"', "id_card"], ["類型:其他", "other"]]) expect(parseSearchQuery(q!)).toMatchObject({ types: [type], terms: [], filters: [] });
  });

  it("reads amounts as people type them", () => {
    const value = (q: string, locale?: Locale) => parseSearchQuery(q, locale).filters[0]!.value;
    for (const [q, amount] of [["金額>12,50", 12.5], ["amount:1,234.50", 1234.5], ["betrag>1.234,50", 1234.5], ["金額>１，２００元", 1200], ["amount<=$80", 80], ["amount>٥٠٠", 500]] as const) expect(value(q), q).toBe(amount);
    // One mark and three digits: only the language can tell.
    expect([value("betrag>1.234", "de"), value("amount>1.234")]).toEqual([1234, 1.234]);
    expect([value("vendor:85"), value("accountlast4:0441"), value("expires:٢٠٢٧")]).toEqual(["85", "0441", "2027"]);
  });
});

describe("what looks like a condition and is none", () => {
  it("is looked for as it stands", () => {
    for (const q of ["10:30", "https://example.com/a?b=1", "a<b"]) expect(parseSearchQuery(q), q).toMatchObject({ terms: [q], filters: [], text: q });
    expect(parseSearchQuery("發票號碼:AB12345678 -Re:Angebot")).toMatchObject({ terms: ["发票号码", "ab12345678"], filters: [], exclude: ["Re:Angebot"] });
  });
  it("knows the details of every kind of paper, however they are written", () => {
    expect(parseSearchQuery("invoicenumber:AB12 標題:租約 year:2026").filters).toEqual([
      { key: "invoiceNumber", op: "~", value: "AB12" },
      { key: "title", op: "~", value: "租約" },
      { key: "year", op: "=", value: "2026" },
    ]);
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

describe("searchFold", () => {
  it("brings both Chinese scripts, cases, accents and widths together and keeps the length", () => {
    for (const [hant, hans] of [["確認會議紀錄", "确认会议纪录"], ["維修並採購", "维修并采购"], ["對帳單、對賬單", "对账单、对帐单"], ["徵收營業稅", "征收营业税"], ["聽證", "听证"]] as const) {
      expect(searchFold(hant), hant).toBe(searchFold(hans));
      expect(searchFold(hant)).toHaveLength(hant.length);
    }
    expect(searchFold("Café ＡＢ—1")).toBe("cafe ab-1");
  });

  it("names every character that means the same to the search", () => {
    for (const x of "確认帳帐账並並议Éễİß１ＡaЯω—臺台") {
      const c = searchFold(x);
      expect(searchVariants(c), x).toContain(x);
      for (const v of searchVariants(c)) expect(searchFold(v), `${c} from ${v}`).toBe(c);
    }
    expect(searchVariants("e")).toContain("É");
    expect(searchVariants("认")).toBe("认認");
  });
});

describe("searchText, for an index of one's own", () => {
  const same = (...words: string[]) => expect(new Set(words.map(searchText)).size, words.join(" ")).toBe(1);
  const others = (...words: string[]) => expect(new Set(words.map(searchText)).size, words.join(" ")).toBe(words.length);

  it("keeps what makes another word", () => {
    others("ガラス", "カラス"); // glass, crow
    others("बिल", "बल", "बोल"); // bill, strength, say
    others("ปี", "ปู", "ปา"); // year, crab, throw
    expect(searchText("ガラス")).toBe("ガラス");
  });

  it("drops the signs a word is the same word without, however they are written", () => {
    same("が", "か\u3099");
    same("ガラス", "ｶﾞﾗｽ");
    same("الفَاتُورَةُ", "الفاتورة");
    same("گزارش", "كزارش");
    same("क़ानून", "कानून");
    same("שָׁלוֹם", "שלום");
    same("葛\u{e0100}城市", "葛城市");
    same("Café x\u0302", "cafe\u0301 X");
    same("문서", "문서".normalize("NFD"));
    same("㈱晴光 ﬁn", "(株)晴光 FIN");
    same("Straße", "strasse");
  });

  it("holds every word that `findWord` finds in the text itself", () => {
    for (const [text, word] of [["वाहन बिक्री अनुबंध", "बिक्री"], ["هذه الفَاتُورَة رقم ٥", "الفاتورة"], ["ใบเสร็จรับเงิน ค่าน้ำ", "นํ้า"], ["Счёт за электроэнергию", "счет"], ["ＣＯＳＴＣＯ 好市多", "costco"]] as const) {
      expect(findWord(searchFold(text), searchFold(word)).length, word).toBe(1);
      expect(searchText(text), word).toContain(searchText(word));
    }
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
    // The same in the words that the reader's language has for it.
    for (const q of ["資料夾:財務", "文件夹:财务"]) expect(ids(idx.search(q)).sort()).toEqual(["power-cn", "power-tw"]);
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

  it("finds a single character, which on paper stands beside others", () => {
    const idx = index();
    for (const q of ["帳", "账"]) expect(ids(idx.search(q, { all: true })).sort()).toEqual(["power-cn", "power-tw"]);
    expect(ids(idx.search("灣", { all: true }))).toEqual(["power-tw"]);
    expect(ids(idx.search("帳 灣", { all: true }))).toEqual(["power-tw"]);
    expect(ids(idx.search("帳單 -灣"))).toEqual(["power-cn"]);
    expect(idx.search("灣")[0]!.snippets[0]!.text).toContain("台灣電力");
    expect(idx.search("貓", { all: true })).toEqual([]);
    const thai = new SearchIndex();
    thai.add({ id: "th", title: "ใบเสร็จ", type: "receipt", folder: "", tags: [], documentDate: null, fields: [], pages: [{ page: 1, text: "ใบเสร็จรับเงิน" }] });
    expect(ids(thai.search("ง", { all: true }))).toEqual(["th"]);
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

  it("compares amounts by what they are worth, and what is no number as text", () => {
    const idx = index();
    expect(ids(idx.search("amount:83,20"))).toEqual(["costco"]);
    expect(ids(idx.search("type:receipt amount>100,50"))).toEqual(["bestbuy"]);
    const typed = (key: string, value: string): IndexedDocument => ({ ...DOCS[0]!, fields: [f(key, value)] });
    expect(matchesFilters(typed("total", "1.299,00"), parseSearchQuery("amount=1299"))).toBe(true);
    expect(matchesFilters(typed("total", ""), parseSearchQuery("amount<5"))).toBe(false);
    expect(matchesFilters(typed("vendor", "85度C"), parseSearchQuery("vendor:85"))).toBe(true);
  });

  it("到期 is the end of a lease and the last day to pay a bill, too", () => {
    const ends = (key: string, value: string): IndexedDocument => ({ ...DOCS[2]!, fields: [f(key, value)] });
    for (const d of [ends("expiryDate", "2027-05-01"), ends("endDate", "2027-06-30"), ends("dueDate", "2027-01-15")]) {
      expect(matchesFilters(d, parseSearchQuery("到期:2027")), d.fields[0]!.key).toBe(true);
      expect(matchesFilters(d, parseSearchQuery("到期:2026")), d.fields[0]!.key).toBe(false);
    }
  });

  it("finds an exam by either word", () => {
    const idx = index();
    idx.add({ id: "exam", title: "2026-12-18 數學 考卷", type: "exam_paper", folder: "學習", tags: [], documentDate: "2026-12-18", fields: [], pages: [{ page: 1, text: "第二次段考" }] });
    for (const q of ["考卷", "試卷", "试卷", "類型:考卷", "類型:試卷"]) expect(ids(idx.search(q)), q).toEqual(["exam"]);
  });
});
