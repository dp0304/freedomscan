import { describe, expect, it } from "vitest";
import { type DocPage, readInvoice, readStatement, type TableBlock } from "@freedomscan/ocr";
import { documentToCsv, documentToDocx, documentToHtml, documentToMarkdown, documentToPptx, documentToText, documentToXlsx, invoicesToXlsx, pageBackground, statementsToXlsx } from "../src/convert/index.ts";
import { createRaster } from "../src/image/raster.ts";
import type { RasterImage } from "../src/types.ts";
// Pages made of strings; the same helper serves the tests of the reader.
import { type Content, docPage } from "../../ocr/test/helpers.ts";
import { codec } from "./helpers/fixtures.ts";
import { numberFormats, openPackage, paragraphsOf, sheetCells } from "./helpers/office.ts";

const table = (p: DocPage): TableBlock => p.blocks.find((b): b is TableBlock => b.type === "table")!;
const make = (content: Content[], languages: string[], page = 1) => docPage(content, { page, languages, width: 1240, height: 1754 });

/** A price list with a merged title cell, a paragraph and a second page. */
function document(): DocPage[] {
  const first = make([
    "# 報價單 & <樣本>", "感謝貴公司來信詢價，謹提供以下報價供參考。",
    [["品名", "日期", "數量", "單價", "折扣"], ["橡木椅", "2026/10/08", "12", "NT$4,800", "5%"], ["編號 007", "2026/10/09", "3", "1,250.50", "0.5%"], ["合計", "", "", "61,351.50", ""]],
  ], ["zh-Hant"]);
  const t = table(first);
  // 合計 over three columns
  t.cells = t.cells.filter((c) => !(c.row === 3 && (c.column === 1 || c.column === 2)));
  Object.assign(t.cells.find((c) => c.row === 3 && c.column === 0)!, { columnSpan: 3 });
  return [first, make(["1. 本報價單有效期限為三十日。", "2. 付款方式：月結三十天。"], ["zh-Hant"], 2)];
}

/** A picture of the page: paper with a grey band, so that the slides need a background. */
function picture(p: DocPage): RasterImage {
  const img = createRaster(p.width, p.height);
  for (let y = 1500; y < 1600; y++) img.data.fill(120, y * p.width * 4, (y + 1) * p.width * 4);
  for (const l of p.lines) for (let y = Math.round(l.bounds[1]); y < l.bounds[3]; y++) for (let x = Math.round(l.bounds[0]); x < l.bounds[2]; x += 2) img.data.set([20, 20, 20, 255], (y * p.width + x) * 4);
  return img;
}

describe("documentToDocx", () => {
  it("writes headings, paragraphs and a table with a merged cell", async () => {
    const parts = openPackage(await documentToDocx(document(), { title: "報價單" }));
    const xml = parts["word/document.xml"]!;
    expect(xml).toMatch(/<w:pStyle w:val="Title"\/>.*?報價單 &amp; &lt;樣本&gt;/s);
    expect(paragraphsOf(xml)).toEqual(expect.arrayContaining(["感謝貴公司來信詢價，謹提供以下報價供參考。", "橡木椅", "NT$4,800"]));
    expect(xml.match(/<w:tr[ >]/g)).toHaveLength(4);
    expect(xml).toContain('<w:gridSpan w:val="3"/>');
    // Each row covers all five columns.
    for (const [row] of xml.matchAll(/<w:tr[ >].*?<\/w:tr>/gs)) expect([...row.matchAll(/<w:tc>.*?<\/w:tc>/gs)].reduce((n, [c]) => n + Number(/<w:gridSpan w:val="(\d+)"/.exec(c)?.[1] ?? 1), 0)).toBe(5);
    // The second page starts on a new one: a break, or a section when its margins differ.
    expect(xml.match(/<w:pageBreakBefore\/>|<w:sectPr>/g)).toHaveLength(2);
    expect(xml).toMatch(/<w:pgSz w:w="11906" w:h="16838"\/>/); // A4
    expect(parts["docProps/core.xml"]).toContain("<dc:title>報價單</dc:title>");
    expect(parts["word/styles.xml"]).toMatch(/w:eastAsia="(?:Microsoft JhengHei|PMingLiU|新細明體|微軟正黑體)"/);
  });

  it("keeps every line in its place when the exact layout is wanted", async () => {
    const [page] = document();
    const xml = openPackage(await documentToDocx([page!], { mode: "exact" }))["word/document.xml"]!;
    for (const l of page!.lines) expect(xml).toContain(l.text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;"));
  });

  it("puts figures in as pictures", async () => {
    const [page] = document();
    page!.blocks.push({ id: "p1b9", type: "figure", kind: "picture", box: [100, 1450, 600, 1650], confidence: 1, place: { band: 9, column: 0, columns: 1 }, text: "", lines: [] });
    const bytes = await documentToDocx([page!], { images: () => picture(page!), codec });
    const parts = openPackage(bytes);
    expect(parts["word/document.xml"]).toMatch(/<a:blip r:embed="rId\d+"/);
    expect(parts["word/_rels/document.xml.rels"]).toContain('Target="media/image1.jpeg"');
  });
});

describe("documentToXlsx", () => {
  it("types numbers, money, percentages and dates and keeps codes and merges", async () => {
    const parts = openPackage(await documentToXlsx(document()));
    const cells = sheetCells(parts["xl/worksheets/sheet1.xml"]!);
    const formats = numberFormats(parts["xl/styles.xml"]!);
    const shown = (ref: string) => [cells[ref]!.value, formats[cells[ref]!.style]];
    expect(shown("D2")).toEqual([4800, '"NT$"#,##0']);
    expect(shown("D3")).toEqual([1250.5, "#,##0.00"]);
    expect(shown("E2")).toEqual([0.05, "0%"]);
    expect(shown("E3")).toEqual([0.005, "0.0%"]);
    expect(shown("B2")).toEqual([46303, "yyyy/mm/dd"]); // 8 October 2026
    expect([cells.C2!.value, cells.A3!.value]).toEqual([12, "編號 007"]);
    expect(parts["xl/worksheets/sheet1.xml"]).toContain('<mergeCell ref="A4:C4"/>');
    expect(parts["xl/workbook.xml"]).toMatch(/<sheet name="[^"]+" sheetId="1"/);
  });

  it("puts the whole document on one sheet, or a page on each", async () => {
    const one = openPackage(await documentToXlsx(document(), { sheets: "single" }));
    const values = Object.values(sheetCells(one["xl/worksheets/sheet1.xml"]!)).map((c) => c.value);
    expect(values).toEqual(expect.arrayContaining(["報價單 & <樣本>", "橡木椅", 61351.5, "2. 付款方式：月結三十天。"]));
    const pages = openPackage(await documentToXlsx(document(), { sheets: "pages" }));
    expect(Object.keys(pages).filter((k) => k.startsWith("xl/worksheets/sheet"))).toHaveLength(2);
  });
  it("keeps the boxes of one form on one sheet, each in its place", async () => {
    const form = (apart: number) => {
      const page = make([[["申報單號碼 AB/15/K12/00417", "進口日期 2026/11/28"], ["納稅義務人 遠山設計", "船名 DEMO STAR"]], [["項次", "貨名", "稅則號別", "完稅價格"], ["1", "木製椅子", "9401.61", "48,200"]], "以上"], ["zh-Hant"]);
      const [boxes, goods] = page.blocks.filter((b): b is TableBlock => b.type === "table");
      const up = goods!.rowEdges[0]! - boxes!.rowEdges[boxes!.rows]! - apart;
      Object.assign(boxes!, { ruling: "full" });
      Object.assign(goods!, { ruling: "full", rowEdges: goods!.rowEdges.map((y) => y - up) });
      return page;
    };
    const sheets = (parts: Record<string, string>) => Object.keys(parts).filter((k) => k.startsWith("xl/worksheets/sheet"));
    const one = openPackage(await documentToXlsx([form(0)]));
    expect(sheets(one)).toHaveLength(1);
    const xml = one["xl/worksheets/sheet1.xml"]!;
    const cells = sheetCells(xml);
    // Two boxes over four columns: each spans two of them, and the goods follow in the next row.
    expect([cells.A1!.value, cells.C1!.value, cells.A3!.value, cells.D4!.value]).toEqual(["申報單號碼 AB/15/K12/00417", "進口日期 2026/11/28", "項次", 48200]);
    expect([...xml.matchAll(/<mergeCell ref="([^"]+)"/g)].map((m) => m[1])).toEqual(["A1:B1", "C1:D1", "A2:B2", "C2:D2"]);
    expect(sheets(openPackage(await documentToXlsx([form(60)])))).toHaveLength(2);
    expect(sheetCells(openPackage(await documentToXlsx([form(0)], { sheets: "pages" }))["xl/worksheets/sheet1.xml"]!).D4!.value).toBe(48200);
  });
});

describe("documentToPptx", () => {
  it("makes a slide per page with text boxes and a real table", async () => {
    const parts = openPackage(await documentToPptx(document()));
    expect(Object.keys(parts).filter((k) => /^ppt\/slides\/slide\d+\.xml$/.test(k))).toHaveLength(2);
    const slide = parts["ppt/slides/slide1.xml"]!;
    expect(paragraphsOf(slide)).toEqual(expect.arrayContaining(["報價單 &amp; &lt;樣本&gt;", "橡木椅"]));
    expect(slide.match(/<a:tr /g)).toHaveLength(4);
    expect(slide).toContain('gridSpan="3"');
    expect(slide.match(/ hMerge="1"/g)).toHaveLength(2);
    const ids = [...slide.matchAll(/<p:cNvPr id="(\d+)"/g)].map((m) => m[1]);
    expect(new Set(ids).size).toBe(ids.length); // PowerPoint repairs files with double ids
  });

  it("wipes the text out of the page picture behind the text boxes", async () => {
    const [page] = document();
    const cleared: number[] = [];
    const slide = await documentToPptx([page!], { images: () => picture(page!), codec, clearText: (img, boxes) => (cleared.push(boxes.length), img) });
    expect(openPackage(slide)["ppt/_rels/presentation.xml.rels"] ?? openPackage(slide)["ppt/slides/_rels/slide1.xml.rels"]).toBeDefined();
    expect(openPackage(slide)["ppt/slides/_rels/slide1.xml.rels"]).toMatch(/media\/image1\.(?:jpeg|png)/);
    expect(cleared[0]).toBeGreaterThan(2);
  });

  it("keeps a stamp whole when the text under it is wiped out", async () => {
    const [page] = document();
    const [x0, y0, x1, y1] = page!.lines[0]!.bounds; // the title runs through the middle of the stamp
    const [cx, cy] = [(x0 + x1) / 2, (y0 + y1) / 2];
    page!.blocks.push({ id: "p1b9", type: "stamp", shape: "round", color: [214, 36, 44], box: [cx - 80, Math.max(0, cy - 80), cx + 80, cy + 80], confidence: 1, place: { band: 0, column: 0, columns: 1 }, text: "", lines: [] });
    const img = picture(page!);
    const ring = (x: number, y: number) => Math.abs(Math.hypot(x - cx, y - cy) - 72) < 6;
    const all = (f: (x: number, y: number, o: number) => void) => {
      for (let y = Math.max(0, Math.round(cy - 80)); y < cy + 80; y++) for (let x = Math.round(cx - 80); x < cx + 80; x++) f(x, y, (y * img.width + x) * 4);
    };
    all((x, y, o) => {
      const letter = y > y0 && y < y1 && (x % 14 < 3 || Math.abs(y - cy) < 2);
      img.data.set(letter ? [20, 20, 20, 255] : ring(x, y) ? [214, 36, 44, 255] : [255, 255, 255, 255], o);
    });
    const { image } = await pageBackground(img, page!);
    expect(image).toBeDefined();
    const k = image!.width / page!.width;
    let [inked, wanted, print] = [0, 0, 0];
    all((x, y) => {
      const o = (Math.round(y * k) * image!.width + Math.round(x * k)) * 4;
      const [r, g] = [image!.data[o]!, image!.data[o + 1]!];
      const d = Math.abs(Math.hypot(x - cx, y - cy) - 72);
      if (d < 4) wanted++;
      if (d < 4 && r > 150 && g < 110) inked++;
      if (d > 10 && r < 120) print++;
    });
    expect(inked / wanted).toBeGreaterThan(0.97);
    expect(print).toBe(0);
  });
});

describe("text formats", () => {
  it("writes Markdown", () => {
    const md = documentToMarkdown(document());
    expect(md.split("\n")[0]).toBe("# 報價單 & \\<樣本\\>");
    expect(md).toContain("| 品名 | 日期 | 數量 | 單價 | 折扣 |\n| --- | --- | --- | --- | --- |\n| 橡木椅 | 2026/10/08 | 12 | NT$4,800 | 5% |");
    // A number in a heading starts no list there; in a paragraph it would.
    const page = make(["# 1. Summary", "2. Not a list"], ["en"]);
    expect(documentToMarkdown([page])).toBe("# 1. Summary\n\n2\\. Not a list\n");
  });

  it("writes CSV that spreadsheets read right and formulas cannot hide in", () => {
    const page = make([[["Name", "Note"], ["Oak, dark", 'say "hi"'], ["=1+1", "-5.00"]]], ["en"]);
    expect(documentToCsv([page])).toBe('\ufeffName,Note\r\n"Oak, dark","say ""hi"""\r\n\'=1+1,-5.00\r\n');
    expect(documentToCsv([page], { separator: ";", bom: false }).startsWith("Name;Note\r\n")).toBe(true);
  });

  it("writes HTML and plain text", async () => {
    const html = await documentToHtml(document(), { title: "報價單" });
    expect(html).toMatch(/^<!doctype html>/i);
    expect(html).toContain("報價單 &amp; &lt;樣本&gt;");
    expect(html).toMatch(/<td[^>]*colspan="3"[^>]*>(?:<[^>]+>)*合計/);
    expect(documentToText(document())).toContain("橡木椅\t2026/10/08\t12\tNT$4,800\t5%");
  });
});

describe("invoices and statements as workbooks", () => {
  const now = new Date("2026-12-22");
  it("lists many invoices with their items, a total per currency and what to check", async () => {
    const invoice = (no: string, total: string, languages: string[], sign: string) =>
      readInvoice([make(["# Example LLC", "INVOICE", `Invoice # ${no}`, "Date: 04/02/2026", [["Description", "Qty", "Rate", "Amount"], ["Work", "3", "100.00", "300.00"]], [["Subtotal", `${sign}300.00`], ["Tax (10%)", `${sign}30.00`], ["Total", `${sign}${total}`]]], languages)], { now });
    const parts = openPackage(await invoicesToXlsx([invoice("77", "330.00", ["en"], "$"), invoice("78", "320.00", ["en"], "$"), invoice("79", "330.00", ["en"], "€")], { language: "zh-Hant" }));
    expect(parts["xl/workbook.xml"]).toMatch(/name="發票彙總".*name="明細"/);
    const summary = sheetCells(parts["xl/worksheets/sheet1.xml"]!);
    const values = Object.values(summary).map((c) => c.value);
    expect(values).toEqual(expect.arrayContaining(["77", "78", "79", "USD", "EUR", "Example LLC"]));
    expect(values.some((v) => String(v).includes("金額加稅額不等於總額"))).toBe(true);
    // Sums are formulas, so that corrected cells count.
    expect(parts["xl/worksheets/sheet1.xml"]!.match(/<f>SUM(?:IF)?S?\(/g)!.length).toBeGreaterThanOrEqual(2);
    expect(Object.values(sheetCells(parts["xl/worksheets/sheet2.xml"]!)).filter((c) => c.value === "Work")).toHaveLength(3);
  });

  it("writes a statement whose difference column follows the balance", async () => {
    const statement = readStatement([make(["# 示例银行交易明细清单", "户名: 测试用户 账号: 6200000012345678901 币种: 人民币", [["交易时间", "收入金额", "支出金额", "账户余额", "交易类型"], ["20260301", "100.00", "0.00", "1,100.00", "转账"], ["20260302", "0.00", "50.00", "1,850.00", "消费"], ["20260303", "0.00", "50.00", "1,000.00", "消费"]]], ["zh-Hans"])], { now });
    const parts = openPackage(await statementsToXlsx([statement], { language: "zh-Hans" }));
    const xml = parts["xl/worksheets/sheet1.xml"]!;
    const values = Object.values(sheetCells(xml)).map((c) => c.value);
    expect(values).toEqual(expect.arrayContaining(["示例银行", "测试用户", "6200000012345678901", 1850, "余额不符"]));
    expect(xml).toContain("<f>");
    // The account number is text: Excel would round it.
    expect(values).not.toContain(6200000012345678901);
  });
});
