/** Blanks and characters of a PDF's own text on their way to Word and Excel. Some programs draw no blanks at all and only leave room for them. */
import { describe, expect, it } from "vitest";
import { documentText } from "@freedomscan/ocr";
import { charWidth } from "@freedomscan/ocr/metrics";
import type { Glyph, PdfFont } from "../src/convert/pdf/content.ts";
import { glyphLines } from "../src/convert/pdf/lines.ts";
import { pdfToDocument, textToPdf } from "../src/index.ts";
import { testFont } from "./helpers/fixtures.ts";

const SIZE = 10;
const font: PdfFont = { name: "Body", bold: false, italic: false, family: "sans", vertical: false, type3: false, matrix: [0.001, 0, 0, 0.001, 0, 0] };

/** One line as a program draws it: `drawn` false leaves the blanks out, `letters` spaces every letter, `beside` parts Chinese from numbers. */
function draw(text: string, opts: { drawn?: boolean; letters?: number; beside?: number; hidden?: boolean } = {}): string[] {
  const glyphs: Glyph[] = [];
  let x = 50;
  let last = "";
  for (const char of text) {
    const space = char === " " || char === "\u3000";
    const han = (c: string) => /\p{Script=Han}/u.test(c);
    if (opts.beside && ((han(last) && /\d/.test(char)) || (/\d/.test(last) && han(char)))) x += opts.beside * SIZE;
    const advance = charWidth(char.codePointAt(0)!, { family: "sans", bold: false }) * SIZE;
    if (!space || opts.drawn !== false) glyphs.push({ text: char, x, y: 100, ux: 1, uy: 0, advance, size: SIZE, font, strong: false, hidden: !!opts.hidden, faint: false, space, z: glyphs.length });
    x += advance + (opts.letters ?? 0) * SIZE;
    last = char;
  }
  return glyphLines(glyphs).map((l) => l.text);
}

describe("the blanks of a line", () => {
  const LINES = [
    "7. 12 + 30 = 42",
    "5 + 3 = 8",
    "a + b = c",
    "Total due 12/31/2026: $1,284.50 (incl. 5% tax)",
    "that value on line 1. Then, skip to line 3 . . . . . . . . . . . . . $ 25",
    "1 . . . . . . . . . . . . . . . . . . . . . . . . . . . $",
    "덕분에 작은 마을 세 곳에 도서관이 문을 열었습니다.",
    "계약 기간은 2026년 1월 5일부터 1년으로 한다.",
    "합계 12,500원 (부가세 포함)",
    "№ 14 от 5 марта 2026 г. на сумму 12 500 руб.",
  ];

  it("are kept in sums, before the dots that lead to a price, in Korean and Russian", () => {
    for (const line of LINES) expect(draw(line)).toEqual([line]);
  });

  it("are found again where only room was left for them", () => {
    for (const line of LINES) expect(draw(line, { drawn: false })).toEqual([line]);
  });

  it("are told from the room between letters that are spaced", () => {
    for (const line of LINES.slice(3, 4).concat(LINES[7]!)) for (const drawn of [true, false]) expect(draw(line, { letters: 0.18, drawn })).toEqual([line]);
  });

  it("are not made up between the boxes of a form or in a title that is spread", () => {
    expect(draw("62704", { letters: 0.9 })).toEqual(["62704"]);
    expect(draw("SUMMARY", { letters: 0.5 })).toEqual(["SUMMARY"]);
    expect(draw("請款單", { letters: 0.5 })).toEqual(["請款單"]);
  });

  it("are not made up where a program leaves a quarter of a character between Chinese and numbers", () => {
    expect(draw("租金每月28500元整，於每月5日前支付。", { beside: 0.25 })).toEqual(["租金每月28500元整，於每月5日前支付。"]);
    expect(draw("2026年2月5日", { beside: 0.25, hidden: true })).toEqual(["2026年2月5日"]);
    expect(draw("乙方應於每月 5 日前匯入 William 的帳戶。")).toEqual(["乙方應於每月 5 日前匯入 William 的帳戶。"]);
    expect(draw("姓\u3000名：王小明")).toEqual(["姓 名：王小明"]);
  });
});

describe("the characters of a document", () => {
  it("stay as they are written, whatever script the rest of the page is in", async () => {
    // A reader mixes scripts up, and its strays are put right; a file means what it says.
    const written = ["請求書番号", "お支払い期限までにお願いいたします", "合計金額（税込）", "以下為簽約雙方之名稱與統一編號", "华为技术有限公司"];
    const pdf = await textToPdf({ title: written[0]!, markdown: written.slice(1).join("\n\n"), font: testFont(written.join("")) });
    expect(documentText(await pdfToDocument(pdf)).replace(/\s/g, "")).toBe(written.join(""));
  });
});
