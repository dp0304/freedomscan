import { describe, expect, it } from "vitest";
import { screen } from "@testing-library/react";
import type { IndexedDocument } from "@freedomscan/core";
import { DocumentType, LOCALES } from "@freedomscan/schema";
import { searchDocuments, typeQuery } from "../src/data/search.ts";
import { createI18nValue } from "../src/i18n/index.tsx";
import { loadAppMessages } from "../src/i18n/messages.ts";
import { renderApp } from "./helpers.tsx";

describe("search screen", () => {
  it("shows what it understood and finds sample documents", async () => {
    renderApp(`/search?q=${encodeURIComponent("lease #tax")}`);
    expect(await screen.findByText("Text: lease")).toBeTruthy();
    expect(screen.getByText("Tag: tax")).toBeTruthy();
  });

  it("writes the days and codes of a condition as they are written here", async () => {
    renderApp(`/search?q=${encodeURIComponent("type:passport sex:M expires>2027-01-31")}`);
    expect(await screen.findByText("Expiry date > Jan 31, 2027")).toBeTruthy();
    expect(screen.getByText(/^Sex . Male$/)).toBeTruthy();
    expect(screen.queryByText("No results")).toBeNull();
  });

  it("doesn't repeat plain words below the box they stand in", async () => {
    renderApp("/search?q=lease");
    expect(await screen.findByRole("link", { name: /^Lease / })).toBeTruthy();
    expect(screen.queryByRole("group", { name: "Searching for" })).toBeNull();
  });

  it("answers a question when no document has all of its words", async () => {
    renderApp(`/search?q=${encodeURIComponent("where is the lease of the apartment on zebra street")}`);
    expect(await screen.findByText(/closest to what you asked/)).toBeTruthy();
    expect(screen.queryByText("Save as smart folder")).toBeNull();
    expect(screen.getAllByRole("listitem").some((x) => /lease/i.test(x.textContent ?? ""))).toBe(true);
  });

  it.each(["租", "租 房"])("finds a single character (%s), and keeps the search as a smart folder", async (q) => {
    renderApp(`/search?q=${encodeURIComponent(q)}`, { locale: "zh-Hant", messages: await loadAppMessages("zh-Hant") });
    expect((await screen.findAllByRole("link", { name: /租/ })).length).toBeGreaterThan(0);
    expect(screen.getByText(/^\d+ 筆結果$/)).toBeTruthy();
    expect(screen.queryByText(/沒有文件有全部這些字/)).toBeNull();
    expect(screen.getByRole("button", { name: /智慧資料夾/ })).toBeTruthy();
  });

  it("shows the words as they were typed, not as they are compared", async () => {
    renderApp(`/search?q=${encodeURIComponent("租約 Café -草稿")}`);
    expect(await screen.findByText("Text: 租約")).toBeTruthy();
    expect(screen.getByText("Text: Café")).toBeTruthy();
    expect(screen.getByText("Without: 草稿")).toBeTruthy();
  });
});

describe("a kind of document, as one would type it", () => {
  it("is found by its name in the reader's language", async () => {
    for (const locale of LOCALES) {
      const { t, labels } = createI18nValue(locale, await loadAppMessages(locale));
      for (const type of DocumentType.options) {
        const label = labels.docType(type);
        expect(await typeQuery(type, t("search.typeWord"), label), `${locale} ${type}`).toBe(`${t("search.typeWord")}:${label.includes(" ") ? `"${label}"` : label}`);
      }
    }
    expect(await typeQuery("receipt", "類型", "收據")).toBe("類型:收據");
    expect(await typeQuery("id_card", "type", "ID card")).toBe('type:"ID card"');
    // A name that means nothing to the search.
    expect(await typeQuery("receipt", "類型", "小紙條")).toBe("type:receipt");
  });
});

describe("an amount in the browser", () => {
  it("is read in the language of who types it", async () => {
    const receipt = (id: string, value: number): IndexedDocument => ({ id, title: id, type: "receipt", folder: "", tags: [], pages: [], fields: [{ key: "total", value, currency: "EUR", confidence: 1 }] });
    const found = async (q: string, locale?: "de") => (await searchDocuments([receipt("a", 899), receipt("b", 1499)], q, { locale })).map((h) => h.id);
    expect(await found("betrag>1.234", "de")).toEqual(["b"]);
    expect(await found("betrag>1.234")).toEqual(["a", "b"]);
  });
});

describe("a question in a sentence, in the browser", () => {
  const doc = (id: string, d: Partial<IndexedDocument>): IndexedDocument => ({ id, title: id, type: "other", folder: "", tags: [], fields: [], pages: [], ...d });
  const docs = [
    doc("receipt", { type: "receipt", title: "晨光麵包店", folder: "財務/收據", documentDate: "2026-05-02", pages: [{ page: 1, text: "晨光麵包店\n合計 175" }] }),
    doc("lease", { type: "lease", title: "租約 中山路", folder: "住家", pages: [{ page: 1, text: "房屋租賃契約書，麵包店樓上" }] }),
  ];
  const ask = async (q: string, o = {}) => (await searchDocuments(docs, q, { semantic: true, ...o })).map((h) => h.id);

  it("finds papers in Traditional Chinese", async () => {
    expect(await ask("麵包店的收據在哪裡")).toEqual(["receipt", "lease"]);
    expect(await ask("我的租約")).toEqual(["lease"]);
    expect(await ask("麵包店", { folderPrefix: "財務" })).toEqual(["receipt"]);
    const [hit] = await searchDocuments(docs, "麵包店的收據", { semantic: true });
    const s = hit!.snippets[0]!;
    expect(s.highlights.map(([a, b]) => s.text.slice(a, b))).toEqual(["麵包店"]);
  });
});
