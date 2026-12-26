import { describe, expect, it } from "vitest";
import { buildHandoff, readAnswer } from "../src/index.ts";

const pages = [
  { page: 1, text: "租賃契約書\n出租人：陳大文\n承租人：王小明\n租金每月新台幣25,000元（貳萬伍仟元整）\n王小明應於每月五日前繳納。" },
  { page: 2, text: "Tenant: Wang Xiaoming\nThe rent is payed monthly.\n承租人簽名：王小明" },
];

describe("answers brought back from another AI app", () => {
  it("puts translations back to their pieces", () => {
    const blocks = [{ id: "a", text: "租賃契約書" }, { id: "n", text: "2026/12/01" }, { id: "b", text: "出租人：陳大文\n承租人：王小明" }, { id: "c", text: "租金每月新台幣25,000元" }];
    const input = { blocks, to: "en" };
    const { prompt } = buildHandoff("translate", input, { locale: "zh-Hant" });
    expect(prompt).toContain("[1] 租賃契約書\n\n[2] 出租人：陳大文\n承租人：王小明\n\n[3] 租金");
    expect(prompt).not.toContain("2026/12/01");
    expect(readAnswer("translate", input, prompt)).toBeNull();
    const r = readAnswer("translate", input, "Here is the translation:\n\n**[1]** Lease\n[2] Landlord: Chen Dawen\nTenant: Wang Xiaoming\n【3】 The rent is NT$25,000 a month.\n\nLet me know if you need anything else!")!;
    expect(r.blocks.map((b) => [b.id, b.text, b.status])).toEqual([
      ["a", "Lease", "done"],
      ["n", "2026/12/01", "kept"],
      ["b", "Landlord: Chen Dawen\nTenant: Wang Xiaoming", "done"],
      ["c", "The rent is NT$25,000 a month.", "done"],
    ]);
    // Without numbers the order says which is which; what is missing keeps its words.
    expect(readAnswer("translate", input, "Lease\n\nLandlord: Chen Dawen\n\nThe rent is NT$25,000 a month.")!.blocks[3]!.text).toBe("The rent is NT$25,000 a month.");
    expect(readAnswer("translate", input, "[1] Lease\n[3] Rent: NT$25,000")!.blocks[2]).toMatchObject({ status: "failed", text: "出租人：陳大文\n承租人：王小明" });
    expect(readAnswer("translate", input, "https://example.com/some-link")).toBeNull();
    expect(readAnswer("translate", { blocks: [blocks[0]!], to: "en" }, "Lease")!.blocks[0]!.text).toBe("Lease");
  });
  it("reads changes line by line and finds every place", () => {
    const answer = "以下是修改：\n\n1. **王小明** → **王大明**\n2. 「貳萬伍仟元整」→「貳萬陸仟元整」\n- 第4行：25,000 -> 26,000（租金）\n\n完整內容：\n租賃契約書…";
    const r = readAnswer("coedit", { pages, instruction: "把王小明改成王大明，租金改成 26,000" }, answer)!;
    expect(r.edits.map((e) => [e.page, e.before, e.after])).toEqual([
      [1, "王小明", "王大明"],
      [1, "25,000", "26,000"],
      [1, "貳萬伍仟元整", "貳萬陸仟元整"],
      [1, "王小明", "王大明"],
      [2, "王小明", "王大明"],
    ]);
    for (const e of r.edits) expect(pages[e.page - 1]!.text.slice(e.start, e.end)).toBe(e.before);
    expect(new Set(r.edits.map((e) => e.id)).size).toBe(r.edits.length);
  });
  it("reads tables, reasons and deletions", () => {
    const r = readAnswer("proofread", { pages }, "| # | wrong | right | reason |\n|---|---|---|---|\n| 1 | payed | paid | past form |\n| 2 | 整 | （刪除） | |\n\nEnd")!;
    expect(r.edits.map((e) => [e.before, e.after, e.kind, e.reason])).toEqual([
      ["整", "", "grammar", ""],
      ["payed", "paid", "typo", "past form"],
    ]);
    const s = readAnswer("proofread", { pages }, "payed → paid (irregular verb)")!;
    expect(s.edits[0]).toMatchObject({ page: 2, before: "payed", after: "paid", reason: "irregular verb" });
  });
  it("does not guess which of many short words is meant, nor cut words", () => {
    expect(readAnswer("proofread", { pages }, "人 → 者")).toBeNull();
    expect(readAnswer("coedit", { pages, instruction: "x" }, "Xiao → Hsiao")).toBeNull();
  });
  it("takes a rewritten text with numbers that got lost", () => {
    const text = "請於 2026 年 10 月 5 日前繳納租金 25,000 元，逾期將加收滯納金。";
    const r = readAnswer("polish", { text, tone: "friendly" }, "以下是改寫後的內容：\n\n租金 25,000 元麻煩您準時繳納，逾期會加收滯納金喔。")!;
    expect(r.text).toBe("租金 25,000 元麻煩您準時繳納，逾期會加收滯納金喔。");
    expect(r.facts.missing).toHaveLength(1);
    expect(r.diff.some((d) => d.op === "ins")).toBe(true);
  });
  it("takes a laid out text", () => {
    const text = "會議紀錄\n時間：2026年10月8日\n決議一：網站改版預算十八萬元。\n決議二：客服系統增加五個席位。";
    const r = readAnswer("beautify", { text, template: "auto" }, "```markdown\n# 會議紀錄\n\n**時間：** 2026年10月8日\n\n## 決議\n\n1. 網站改版預算十八萬元。\n2. 客服系統增加五個席位。\n```")!;
    expect(r.document.title).toBe("會議紀錄");
    expect(r.document.blocks.map((b) => b.type)).toEqual(["fields", "heading", "list"]);
  });
  it("knows its own request and other things on the clipboard", () => {
    const polish = { text: "請於十月五日前繳納租金，逾期將加收滯納金。", tone: "formal" as const };
    for (const locale of ["en", "zh-Hant", "zh-Hans"] as const) expect(readAnswer("polish", polish, buildHandoff("polish", polish, { locale }).prompt)).toBeNull();
    expect(readAnswer("polish", polish, "https://example.com/a?b=1")).toBeNull();
    expect(readAnswer("polish", polish, polish.text)).toBeNull();
    expect(readAnswer("coedit", { pages, instruction: "x" }, "hunter2")).toBeNull();
    expect(readAnswer("polish", polish, "")).toBeNull();
  });
});
