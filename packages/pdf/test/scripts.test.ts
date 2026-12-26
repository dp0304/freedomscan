/** Arabic, Thai, Hindi and Russian pages in the files we write: order, direction, fonts and languages. */
import { describe, expect, it } from "vitest";
import { columnsAcross, type DocPage, type TableBlock, type TextBlock } from "@freedomscan/ocr";
import { textWidth } from "@freedomscan/ocr/metrics";
import { documentToDocx, documentToHtml, documentToPptx, documentToXlsx, pageBackground } from "../src/convert/index.ts";
import { extractText, imagesToPdf } from "../src/index.ts";
import { onPaper } from "../src/util/text.ts";
import { arabicPage, docPage } from "../../ocr/test/helpers.ts";
import { jpegImage } from "./helpers/fixtures.ts";
import { openPackage, paragraphsOf, sheetCells } from "./helpers/office.ts";

const arabic = (): DocPage => ({ ...arabicPage().page, languages: ["ar"] });
/** The paragraph or table around a text. */
const around = (xml: string, tag: string, text: string): string => [...xml.matchAll(new RegExp(`<${tag}(?: [^>]*)?>(?:(?!<${tag}[ >]).)*?</${tag}>`, "gs"))].map((m) => m[0]).find((x) => x.includes(text))!;

describe("an Arabic page", () => {
  it("is written from the right in Word, columns too", async () => {
    const parts = openPackage(await documentToDocx([arabic()]));
    const xml = parts["word/document.xml"]!;
    const sentence = around(xml, "w:p", "شكرا لزيارتكم");
    expect(sentence).toContain("<w:bidi/>");
    expect(sentence).toMatch(/<w:rPr>(?:(?!<\/w:rPr>).)*<w:rtl\/>/s);
    // In such a paragraph "left" is where the lines start: nothing says so, for that is the default.
    expect(sentence).not.toMatch(/<w:jc w:val="(?:right|end)"\/>/);
    expect(xml).toContain("<w:bidiVisual/>");
    expect(paragraphsOf(around(xml, "w:tbl", "الصنف")).slice(0, 6)).toEqual(["الصنف", "العدد", "السعر", "خبز عربي", "3", "15"]);
    // Word takes the font and the language of such text from places of their own.
    expect(parts["word/styles.xml"]).toMatch(/w:cs="(?:Arial|Times New Roman)"/);
    expect(parts["word/styles.xml"]).toContain('w:bidi="ar-SA"');
    // Numbers have no direction: they stay in the font of the Latin letters.
    expect(around(xml, "w:p", ">15<")).not.toContain("<w:rtl/>");
  });

  it("keeps its exact layout in Word", async () => {
    const xml = openPackage(await documentToDocx([arabic()], { mode: "exact" }))["word/document.xml"]!;
    for (const t of ["فاتورة", "زيتون أخضر", "شكرا لزيارتكم ونرجو أن نراكم قريبا في متجرنا الجديد بوسط المدينة"]) expect(xml).toContain(t);
    expect(xml).toContain("<w:bidi/>");
  });

  it("has its columns on a slide as they lie on the paper", async () => {
    const page = arabic();
    const table = page.blocks.find((b): b is TableBlock => b.type === "table")!;
    // A cell over the first two columns, the ones on the right.
    table.cells = table.cells.filter((c) => !(c.row === 4 && c.column === 1));
    table.cells.find((c) => c.row === 4 && c.column === 0)!.columnSpan = 2;
    const slide = openPackage(await documentToPptx([page]))["ppt/slides/slide1.xml"]!;
    const rows = [...slide.matchAll(/<a:tr .*?<\/a:tr>/gs)].map((m) => m[0]);
    expect(paragraphsOf(rows[0]!)).toEqual(["السعر", "العدد", "الصنف"]);
    const cells = [...rows[4]!.matchAll(/<a:tc[ >].*?<\/a:tc>/gs)].map((m) => m[0]);
    expect(cells.map((c) => [/gridSpan="(\d)"/.exec(c)?.[1], c.includes("hMerge"), c.includes("عصير")])).toEqual([[undefined, false, false], ["2", false, true], [undefined, true, false]]);
    expect(around(slide, "a:p", "شكرا")).toContain('rtl="1"');
  });

  it("leaves nothing of a printed table behind the one on the slide", async () => {
    // The table stands at the left of a wide sheet: its columns count from the right.
    const page: DocPage = { ...arabic(), width: 1200, lines: [], blocks: arabic().blocks.flatMap((b) => (b.type === "table" ? [{ ...b, columnEdges: b.columnEdges.map((x) => x / 2 + 550) }] : [])) };
    const data = new Uint8ClampedArray(1200 * 900 * 4).fill(255);
    const [table] = page.blocks as [TableBlock];
    for (const x of columnsAcross(page, table)) for (let y = 310; y < 560; y++) data.fill(0, (y * 1200 + Math.round(x)) * 4, (y * 1200 + Math.round(x)) * 4 + 12);
    expect(Math.max(...columnsAcross(page, table))).toBeLessThan(620);
    expect(await pageBackground({ width: 1200, height: 900, data }, page)).toEqual({ color: [255, 255, 255] });
  });

  it("opens from the right in Excel and in a browser", async () => {
    const sheet = openPackage(await documentToXlsx([arabic()]))["xl/worksheets/sheet1.xml"]!;
    expect(sheet).toContain('rightToLeft="1"');
    // The first column, on the right then.
    expect(sheetCells(sheet).A1).toBeDefined();
    expect(await documentToHtml([arabic()])).toMatch(/dir="rtl"/);
  });

  it("has amounts that stand below each other in one column, whatever the length of the words before them", async () => {
    const [bread, cheese] = docPage(["خبز عربي طازج\t15", "جبن\t48"]).blocks as [TextBlock, TextBlock];
    const page: DocPage = { ...docPage(["خبز عربي طازج\t15", "جبن\t48"]), rtl: true, blocks: [{ ...bread, align: "right", box: [500, 60, 1100, 90], tabs: [400] }, { ...cheese, align: "right", box: [650, 100, 1100, 130], tabs: [400] }] };
    const cells = sheetCells(openPackage(await documentToXlsx([page], { sheets: "pages" }))["xl/worksheets/sheet1.xml"]!);
    expect(Object.entries(cells).map(([at, c]) => [at, c.value])).toEqual([["A1", "خبز عربي طازج"], ["B1", 15], ["A2", "جبن"], ["B2", 48]]);
  });

  it("can be searched and copied in a PDF", async () => {
    // Words of two lines, numbers and a Latin word among them, in the order they are read in; printed in an ordinary font.
    const words = [["التاريخ", "5", "يناير", "2026"], ["البريد", "hello@example.com"]].flatMap((line, i) => {
      let right = 0.9;
      return line.map((text) => {
        const x1 = right;
        const x0 = x1 - 0.03 * textWidth(text, { family: "sans", bold: false });
        right = x0 - 0.01;
        return { text, box: [x0, 0.1 + 0.1 * i, x1, 0.13 + 0.1 * i] as [number, number, number, number] };
      });
    });
    const [page] = await extractText(await imagesToPdf([{ image: await jpegImage(800, 1000, { dpi: 100 }), words }]));
    expect(page!.words.map((w) => w.text).sort()).toEqual(words.map((w) => w.text).sort());
    for (const w of words) expect(Math.abs(page!.words.find((x) => x.text === w.text)!.box[0] - w.box[0]), w.text).toBeLessThan(0.02);
    // (Letters are written in the order of the paper, as every program writes them; the reader turns them round.)
    expect(onPaper("سلام")).toBe("مالس");
    expect(onPaper(onPaper("غرفة 12"))).toBe("غرفة 12");
  });
});

describe("fonts and languages", () => {
  const page = (text: string, language: string): DocPage => docPage([text], { languages: [language] });
  it.each([
    ["ประกาศเรื่องการปิดปรับปรุงห้องสมุด", "th", "Tahoma", 'w:bidi="th-TH"'],
    ["पुस्तकालय बंद रहने की सूचना", "hi", "Nirmala UI", 'w:bidi="hi-IN"'],
  ])("%s", async (text, language, font, tag) => {
    const parts = openPackage(await documentToDocx([page(text, language)]));
    expect(parts["word/styles.xml"]).toContain(`w:cs="${font}"`);
    expect(parts["word/styles.xml"]).toContain(tag);
    // Without the mark Word sets such text in the font for Latin letters, which has none of these.
    expect(around(parts["word/document.xml"]!, "w:p", text)).toContain("<w:cs/>");
    expect(parts["word/document.xml"]).not.toContain("<w:bidi/>");
    expect(openPackage(await documentToPptx([page(text, language)]))["ppt/slides/slide1.xml"]).toContain(`<a:cs typeface="${font}"/>`);
  });

  it("tell the spelling check what it reads", async () => {
    const styles = async (text: string, language: string) => openPackage(await documentToDocx([page(text, language)]))["word/styles.xml"]!;
    expect(await styles("Уважаемая Анна Сергеевна!", "ru")).toContain('<w:lang w:val="ru-RU"');
    expect(await styles("Αγαπητή κυρία Παπαδοπούλου", "el")).toContain('<w:lang w:val="el-GR"');
    expect(await styles("Dear Ms Miller", "en")).toContain('<w:lang w:val="en-US"');
    // A page in Chinese is written as it always was.
    expect(await styles("範例有限公司", "zh-Hant")).not.toContain("w:bidi=");
  });
});
