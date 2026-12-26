import { describe, expect, it } from "vitest";
import type { DocumentType } from "@freedomscan/schema";
import { answerSentence, readSentence, searchFold, type SearchedText } from "../src/index.ts";

const TODAY = "2026-12-24"; // a Thursday
const read = (q: string) => readSentence(q, TODAY);

describe("readSentence", () => {
  it("leaves out what says nothing and understands the kind of paper", () => {
    expect(read("where is the receipt from the bakery?")).toEqual({ types: ["receipt"], words: ["bakery"] });
    expect(read("Show me all documents about Oak Properties")).toEqual({ types: [], words: ["oak", "properties"] });
    expect(read("my driver's license")).toEqual({ types: ["drivers_license"], words: [] });
    expect(read("tax form of Acme")).toEqual({ types: ["tax_form"], words: ["acme"] });
    expect(read("contrato de alquiler calle Mayor")).toEqual({ types: ["lease"], words: ["calle", "mayor"] });
  });

  it("reads Chinese, which has no spaces, in both scripts", () => {
    expect(read("請幫我找麵包店的收據")).toEqual({ types: ["receipt"], words: ["面包", "包店"] });
    expect(read("请帮我找面包店的收据")).toEqual(read("請幫我找麵包店的收據"));
    expect(read("我的租約在哪裡？")).toEqual({ types: ["lease"], words: [] });
    // "對帳單" is one word, not a bill with something in front of it.
    expect(read("玉山銀行對帳單").types).toEqual(["bank_statement"]);
    expect(read("上學期的數學考卷")).toEqual({ types: ["exam_paper"], words: ["上学", "学期", "数学"] });
    expect(read("其他文件")).toEqual({ types: [], words: ["其他"] });
    expect(read("上个月的合同文档")).toEqual({ types: ["contract"], words: [], dates: { start: "2026-11-01", end: "2026-11-30" } });
    expect(read("iPhone的保固")).toEqual({ types: ["warranty"], words: ["iphone"] });
  });

  it("knows the times people name", () => {
    expect(read("上個月的收據").dates).toEqual({ start: "2026-11-01", end: "2026-11-30" });
    expect(read("receipts from last week").dates).toEqual({ start: "2026-12-13", end: "2026-12-20" });
    expect(read("this week").dates).toEqual({ start: "2026-12-20", end: "2026-12-27" });
    expect(read("去年的稅表")).toEqual({ types: ["tax_form"], words: [], dates: { start: "2025-01-01", end: "2025-12-31" } });
    expect(read("2026年3月的電費")).toEqual({ types: [], words: ["电费"], dates: { start: "2026-03-01", end: "2026-03-31" } });
    expect(read("民國114年報稅").dates).toEqual({ start: "2025-01-01", end: "2025-12-31" });
    expect(read("三月的電費").dates).toEqual({ start: "2026-03-01", end: "2026-03-31" });
    expect(readSentence("十二月的電費", "2026-02-10").dates).toEqual({ start: "2025-12-01", end: "2025-12-31" });
    expect(read("去年三月的電費")).toEqual({ types: [], words: ["电费"], dates: { start: "2025-03-01", end: "2025-03-31" } });
    expect(read("每月月租多少").dates).toBeUndefined();
  });

  it("keeps a phrase whole and a single character if it is all there is", () => {
    expect(read('"oak street" lease')).toEqual({ types: ["lease"], words: ["oak street"] });
    expect(read("茶")).toEqual({ types: [], words: ["茶"] });
  });
});

describe("answerSentence", () => {
  interface D { id: string; type: DocumentType; date: string; title: string; text: string }
  const DOCS: D[] = [
    { id: "bakery-nov", type: "receipt", date: "2026-11-14", title: "晨光麵包店", text: "晨光麵包店\n吐司 55\n合計 175" },
    { id: "bakery-may", type: "receipt", date: "2026-05-02", title: "晨光麵包店 5月", text: "晨光麵包店\n合計 90" },
    { id: "lease", type: "lease", date: "2026-01-01", title: "租約 中山路", text: "房屋租賃契約書\n中山路麵包店樓上" },
    { id: "power", type: "bill", date: "2026-11-20", title: "台電 電費", text: "台灣電力公司\n電費通知單" },
    { id: "water", type: "bill", date: "2026-10-20", title: "自來水公司", text: "台北自來水事業處 水費 公司" },
  ];
  const text = (d: D): SearchedText => ({ type: d.type, dates: [d.date], title: searchFold(d.title), about: "", pages: [searchFold(d.text)] });
  const ask = (q: string) => answerSentence(read(q), DOCS, text).map((x) => x.doc.id);

  it("puts the kind of paper first and keeps the time if something is from then", () => {
    expect(ask("麵包店的收據")).toEqual(["bakery-nov", "bakery-may", "lease"]);
    expect(ask("上個月麵包店的收據")).toEqual(["bakery-nov"]);
    expect(ask("今年八月麵包店的收據")).toEqual(["bakery-nov", "bakery-may", "lease"]);
    expect(ask("上個月的帳單")).toEqual(["power"]);
  });

  it("shows the papers of that kind when no word is on any of them", () => {
    expect(ask("馬可先生的收據").sort()).toEqual(["bakery-may", "bakery-nov"]);
    expect(ask("zebra")).toEqual([]);
  });

  it("leaves out what shares only one common word with a long question", () => {
    expect(ask("台灣電力公司電費通知單")).toEqual(["power"]);
  });
});
