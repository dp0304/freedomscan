import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { DocumentMeta, SearchHit } from "@freedomscan/schema";
import { normWithMap, normalizeForSearch, refreshSearchIndex } from "../src/services/search.ts";
import { makeEnv, metaFor, samplePdf, uploadForm, type TestEnv } from "./helpers.ts";

/** Search on the server: the same words have to find the same papers as in the browser and on the phone. */

let env: TestEnv;
let token: string;
let n = 0;

async function put(title: string, o: Partial<DocumentMeta> & { text?: string[]; folder?: string } = {}): Promise<string> {
  const { text = [], folder, ...meta } = o;
  const id = `018f0000-0000-7000-8000-${String(++n).padStart(12, "0")}`;
  let folderId: string | undefined;
  if (folder) {
    for (const name of folder.split("/")) {
      const all = await env.ok<{ id: string; path: string; name: string; parentId: string | null }[]>("GET", "/v1/folders", { token });
      const there = all.find((f) => f.name === name && f.parentId === (folderId ?? null));
      folderId = (there ?? (await env.ok<{ id: string }>("POST", "/v1/folders", { token, json: { name, parentId: folderId ?? null } }))).id;
    }
  }
  const doc = await env.ok("POST", "/v1/documents", {
    token,
    form: uploadForm(samplePdf(["x"], title), metaFor({ id, title, ...meta }), {
      text: JSON.stringify(text.map((t, i) => ({ page: i + 1, text: t }))),
      ...(folderId ? { folderId } : {}),
    }),
  });
  return doc.id;
}

async function find(q: string, more: Record<string, string> = {}): Promise<SearchHit[]> {
  return (await env.ok("GET", `/v1/search?${new URLSearchParams({ q, ...more })}`, { token })).hits;
}
const titles = async (q: string, more?: Record<string, string>) => (await find(q, more)).map((h) => h.document.title);

beforeEach(async () => {
  env = makeEnv();
  token = (await env.login("search@example.com")).token;
});
afterEach(() => env.close());

describe("words", () => {
  it("finds Traditional and Simplified Chinese with either", async () => {
    await put("晨光麵包店", { type: "receipt", text: ["晨光麵包店\n鮮乳 78\n合 計 175\n營業稅 8"] });
    await put("房屋租赁合同", { type: "lease", text: ["房屋租赁合同\n押金 两个月"] });
    for (const q of ["鮮乳", "鲜乳", "合計", "合计", "營業稅", "麵包店"]) expect(await titles(q), q).toEqual(["晨光麵包店"]);
    for (const q of ["租賃合同", "兩個月"]) expect(await titles(q), q).toEqual(["房屋租赁合同"]);
  });

  it("finds a word that the end of a line cuts in two, and marks it", async () => {
    await put("合約", { type: "contract", text: ["乙方提前終止者，應給付甲方違\n約金新臺幣壹萬元整。"] });
    const [hit] = await find("違約金");
    const s = hit!.snippets[0]!;
    expect(s.highlights.map(([a, b]) => s.text.slice(a, b))).toEqual(["違\n約金"]);
  });

  it("finds a kind of paper by its name in any language", async () => {
    await put("Costco", { type: "receipt" });
    await put("Oak Street", { type: "lease" });
    for (const q of ["收據", "收据", "receipt", "Beleg"]) expect(await titles(q), q).toEqual(["Costco"]);
    expect(await titles("租約")).toEqual(["Oak Street"]);
  });

  it("doesn't take the middle of a word for the word, unless there is nothing better", async () => {
    await put("Bank", { type: "bank_statement", text: ["Current account, parent company"] });
    expect(await titles("rent")).toEqual(["Bank"]);
    await put("Flat", { type: "lease", text: ["The monthly rent is 2,400"] });
    expect(await titles("rent")).toEqual(["Flat"]);
    await put("Web shop", { type: "invoice", text: ["No. INV2026-001"] });
    expect(await titles("2026-001")).toEqual(["Web shop"]);
  });

  it("shows papers with some of the words if none has all of them", async () => {
    await put("台電 11月", { type: "bill", text: ["台灣電力公司 電費通知單"] });
    await put("晨光麵包店", { type: "receipt", text: ["吐司"] });
    expect(await titles("電費 停車費")).toEqual(["台電 11月"]);
    expect(await titles("停車費")).toEqual([]);
  });

  it("marks every word of the query in the snippet", async () => {
    await put("Lease", { type: "lease", text: [`${"Preamble ".repeat(30)}The tenant pays rent and rental tax to the landlord.`] });
    const [hit] = await find("rent landlord");
    const s = hit!.snippets[0]!;
    expect(s.highlights.map(([a, b]) => s.text.slice(a, b))).toEqual(["rent", "rental", "landlord"]);
    expect(s.text.startsWith("…")).toBe(true);
  });
});

describe("conditions", () => {
  beforeEach(async () => {
    await put("Costco", { type: "receipt", folder: "Finance/Receipts", tags: ["food"], documentDate: "2026-03-14", fields: [{ key: "vendor", value: "Costco", confidence: 1 }, { key: "total", value: 83.2, currency: "USD", confidence: 1 }] });
    await put("Best Buy", { type: "receipt", folder: "Finance", documentDate: "2026-02-01", fields: [{ key: "vendor", value: "Best Buy", confidence: 1 }, { key: "total", value: 1299, currency: "USD", confidence: 1 }], text: ["MacBook, draft"] });
    await put("Power", { type: "bill", folder: "Home", documentDate: "2025-11-20", fields: [{ key: "institution", value: "台電", confidence: 1 }, { key: "dueDate", value: "2025-12-08", confidence: 1 }] });
  });

  it("means the same as in the browser: names of fields, folders, words to leave out", async () => {
    expect(await titles("vendor:台電")).toEqual(["Power"]);
    expect(await titles("商家:costco")).toEqual(["Costco"]);
    expect(await titles("due:2025-12")).toEqual(["Power"]);
    expect(await titles("year:2025")).toEqual(["Power"]);
    expect(await titles("amount>100")).toEqual(["Best Buy"]);
    expect(await titles("folder:Finance")).toEqual(["Costco", "Best Buy"]);
    expect(await titles("folder:Finance/Receipts")).toEqual(["Costco"]);
    expect(await titles("type:receipt -draft")).toEqual(["Costco"]);
    expect(await titles("#food")).toEqual(["Costco"]);
    expect(await titles("類型:收據 金額>100")).toEqual(["Best Buy"]);
  });

  it("wants both the kind typed and the kind chosen", async () => {
    expect(await titles("type:receipt", { types: "bill" })).toEqual([]);
    expect(await titles("type:receipt", { types: "receipt,bill" })).toEqual(["Costco", "Best Buy"]);
  });
});

describe("a question in a sentence", () => {
  it("is answered", async () => {
    await put("晨光麵包店 11月", { type: "receipt", documentDate: "2026-11-14", text: ["晨光麵包店\n吐司 55"] });
    await put("晨光麵包店 5月", { type: "receipt", documentDate: "2026-05-02", text: ["晨光麵包店"] });
    await put("租約", { type: "lease", documentDate: "2026-01-01", text: ["中山路麵包店樓上"] });
    const ask = (q: string) => titles(q, { semantic: "true" });
    expect(await titles("上個月麵包店的收據在哪裡")).toEqual([]);
    expect(await ask("上個月麵包店的收據在哪裡")).toEqual(["晨光麵包店 11月"]);
    expect((await ask("麵包店的收據")).at(-1)).toBe("租約");
    expect(await ask("我的租約")).toEqual(["租約"]);
    expect((await ask("馬可先生的收據")).sort()).toEqual(["晨光麵包店 11月", "晨光麵包店 5月"]);
  });
});

describe("words that differ by a sign", () => {
  it("are different words where the sign is a vowel or a sound", async () => {
    await put("窓", { type: "invoice", text: ["窓ガラス 取替工事"] });
    await put("鳥", { type: "other", text: ["カラス 対策 ネット"] });
    await put("Bijli", { type: "bill", text: ["बिजली बिल"] });
    await put("Bal", { type: "other", text: ["बल और गति"] });
    expect(await titles("ガラス")).toEqual(["窓"]);
    expect(await titles("カラス")).toEqual(["鳥"]);
    expect(await titles("बिल")).toEqual(["Bijli"]);
    expect(await titles("बल")).toEqual(["Bal"]);
  });

  it("are marked with their signs, also where a sign is a character of its own", async () => {
    await put("Bijli", { type: "bill", text: ["बिजली बिल"] });
    await put("窓", { type: "invoice", text: ["窓カ\u3099ラス 取替工事"] });
    const marked = async (q: string) => (await find(q))[0]!.snippets.flatMap((s) => s.highlights.map(([a, b]) => s.text.slice(a, b)));
    expect(await marked("बिल")).toEqual(["बिल"]);
    expect(await marked("ガラス")).toEqual(["カ\u3099ラス"]);
  });
});

describe("an amount", () => {
  it("is read in the language of who types it", async () => {
    await put("Fahrrad", { type: "receipt", fields: [{ key: "total", value: 899, currency: "EUR", confidence: 1 }] });
    await put("Waschmaschine", { type: "receipt", fields: [{ key: "total", value: 1499, currency: "EUR", confidence: 1 }] });
    expect(await titles("betrag>1.234,00")).toEqual(["Waschmaschine"]);
    expect((await titles("betrag>1.234")).sort()).toEqual(["Fahrrad", "Waschmaschine"]);
    await env.ok("PATCH", "/v1/me", { token, json: { locale: "de" } });
    expect(await titles("betrag>1.234")).toEqual(["Waschmaschine"]);
  });
});

describe("the index", () => {
  it("knows where a folded character came from", () => {
    for (const s of ["  合 計  1,234 元\n\n總　額：㈱ＡＢＣ ﬁnal", "Ça va, ÉCOLE  straße", "한국어 문서 １２３", "문서 원본".normalize("NFD"), "租\r\n約 A 租 約", "𠮷野 家 が か\u3099 ガ ｶﾞ", "बिजली का बिल क़ानून", "น้ำ ค่านํ้า", "الفَاتُورَةُ", "¨´ a", ""]) {
      const { norm, start, end } = normWithMap(s);
      expect(norm).toBe(normalizeForSearch(s));
      expect([start.length, end.length]).toEqual([norm.length, norm.length]);
      expect(start.every((x, i) => i === 0 || x >= start[i - 1]!)).toBe(true);
    }
  });

  it("is folded again after an update that folds in another way", async () => {
    await put("晨光麵包店", { type: "receipt", text: ["鮮乳 78 合計 175"] });
    const { db } = env.deps;
    // As it was: lower case only, and no names for the kind of paper.
    db.exec("UPDATE document_pages SET norm = lower(text)");
    if (db.fts) {
      db.exec("INSERT INTO search_fts(search_fts) VALUES('delete-all')");
      db.exec("INSERT INTO search_fts(rowid, norm) SELECT id, norm FROM document_pages");
    }
    expect(await titles("麵包店")).toEqual([]);
    db.exec("PRAGMA user_version = 0");
    expect(refreshSearchIndex(db)).toBe(2);
    for (const q of ["麵包店", "合計", "收據"]) expect(await titles(q), q).toEqual(["晨光麵包店"]);
    expect(refreshSearchIndex(db)).toBe(0);
  });
});
