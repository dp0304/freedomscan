import { describe, expect, it } from "vitest";
import { buildHandoff, FeatureDisabledError, styledToHtml, type AiImage } from "../src/index.ts";
import { compareFacts } from "../src/features/facts.ts";
import { cut, estimateTokens } from "../src/features/parts.ts";
import { narrow } from "../src/features/proof.ts";
import { readJson, speaksOf } from "../src/json.ts";

describe("reading the JSON that models write", () => {
  it.each<[string, string, unknown, boolean]>([
    ["a fence and chatter", 'Here you are:\n```json\n{"a":[1,2]}\n```\nDone.', { a: [1, 2] }, true],
    ["LaTeX with one backslash", '{"t":"$\\frac{1}{2}$"}', { t: "$\\frac{1}{2}$" }, true],
    ["quotes inside a text", '{"t":"he said "no" to it","u":1}', { t: 'he said "no" to it', u: 1 }, true],
    ["thoughts before it", '<think>{"a":0}</think>{"a":1}', { a: 1 }, true],
    ["an answer that breaks off", '{"items":[{"i":1,"t":"one"},{"i":2,"t":"tw', { items: [{ i: 1, t: "one" }, { i: 2, t: "tw" }] }, false],
  ])("%s", (_, text, value, complete) => {
    expect(readJson(text)).toEqual({ value, complete });
  });
  it("is honest when there is none", () => expect(readJson("I am sorry, but no.")).toBeUndefined());
  it("tells an answer in another form from an empty one", () => {
    const shape = { type: "object", properties: { edits: { type: "array", items: { type: "object", properties: { before: { type: "string" } } } }, note: { type: "string" } } };
    for (const yes of [{ edits: [] }, { note: "" }, [], [{ before: "a" }], { result: { edits: [] } }, { items: [{ before: "a" }] }, "a note"]) expect(speaksOf(shape, yes)).toBe(true);
    for (const no of [{}, { ok: true }, [{ latex: "x" }], { items: [{ latex: "x" }] }, 3, { a: { b: 1 } }]) expect(speaksOf(shape, no)).toBe(false);
  });
});

describe("helpers of the tasks", () => {
  it("cuts texts without losing a character", () => {
    const text = `${"First paragraph with some words. ".repeat(40)}\n\n${"第二段文字，說明維修的時間和範圍。".repeat(60)}\nEnd\n`;
    const parts = cut(text, 200);
    expect(parts.length).toBeGreaterThan(3);
    expect(parts.map((p) => p.text + p.gap).join("")).toBe(text);
    for (const p of parts) expect(estimateTokens(p.text)).toBeLessThanOrEqual(260);
  });

  it("compares numbers by value, not by notation, and ignores page numbers", () => {
    expect(compareFacts("Pay NT$12,000 by 2026-03-14.\nPage 1 of 2", "請於 2026 年 3 月 14 日前付 12000 元。")).toEqual({ missing: [], added: [] });
    expect(compareFacts("五月三號以前要付錢，寬限兩天", "請於 5 月 3 日前付款，可寬限 2 天。")).toEqual({ missing: [], added: [] });
    expect(compareFacts("十五日前", "5 日前")).toEqual({ missing: [], added: ["5"] });
    expect(compareFacts("Room 204, 3 keys", "Room 240, 3 keys")).toEqual({ missing: ["204"], added: ["240"] });
  });

  it("shows only the words that a rewritten sentence changes", () => {
    const before = "The parcel will be send tomorrow morning.";
    expect(narrow({ start: 100, text: before }, before.replace("send", "sent"))).toEqual({ start: 119, before: "send", after: "sent" });
    expect(narrow({ start: 0, text: "我們今天下午三點開會討論預算" }, "我們今天下午三點在開會討論預算")).toMatchObject({ after: expect.stringContaining("在") });
  });
});

describe("hand-off for people without a key", () => {
  const image: AiImage = { mime: "image/jpeg", base64: "", width: 10, height: 10 };

  it("gives a prompt in the user's language and says what to attach", () => {
    const h = buildHandoff("solve", { images: [image, { ...image, page: 4 }], level: "國二" }, { locale: "zh-Hant" });
    expect(h.prompt).toContain("解這道題");
    expect(h.prompt).toContain("國二");
    expect(h.attachments).toEqual([{ kind: "image", page: 1 }, { kind: "image", page: 4 }]);
    expect(h.hint).toContain("2 張圖片");
    expect(h.needsConsent).toBe(false);
  });

  it("puts long texts into a file and other languages into the request", () => {
    const text = "La caldera se revisa una vez al año. ".repeat(300);
    const h = buildHandoff("summarize", { pages: [{ page: 1, text }] }, { locale: "es" });
    expect(h.prompt.length).toBeLessThan(1500);
    expect(h.prompt).toContain("Answer in Spanish");
    expect(h.attachments).toEqual([{ kind: "text", name: "document.txt", text: text.trim() }]);
  });

  it("asks before private data goes along and respects the edition", () => {
    expect(buildHandoff("translate", { blocks: [{ id: "a", text: "ID A123456789" }], to: "en" }).needsConsent).toBe(true);
    expect(() => buildHandoff("grade", { images: [image] }, { edition: "cn" })).toThrow(FeatureDisabledError);
    expect(buildHandoff("solve", { text: "2x + 3 = 9", detail: "hints" }, { edition: "cn" }).prompt).toContain("Do not give the solution");
  });
});

it("never lets a document's text become HTML", () => {
  const html = styledToHtml({ template: "letter", title: "<script>alert(1)</script>", blocks: [{ type: "table", rows: [["<img onerror=x>"]] }] });
  expect(html).not.toMatch(/<script|<img/);
});
