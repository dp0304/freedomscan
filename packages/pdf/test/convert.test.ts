import { describe, expect, it } from "vitest";
import { documentText } from "@freedomscan/ocr";
import { comparePdfText, pdfToDocument, pdfToDocx, pdfToImages, pdfToPptx, pdfToXlsx, tablesToXlsx, textToPdf } from "../src/index.ts";
import { codec, testFont, whiteRasterizer } from "./helpers/fixtures.ts";
import { numberFormats, openPackage, paragraphsOf, sheetCells } from "./helpers/office.ts";

const deps = { codec, rasterizer: whiteRasterizer };

describe("conversions", () => {
  it("pdfToDocx writes a valid package with headings, paragraphs and page breaks", async () => {
    const md = "# Lease summary\n\nThe tenant pays 1,200 per month.\n\n## Deposit\n\nTwo months.\n\n---\n\n" + "More text. ".repeat(400);
    const pdf = await textToPdf({ title: "Lease", markdown: md });
    const parts = openPackage(await pdfToDocx(pdf));
    const doc = parts["word/document.xml"]!;
    expect(doc).toContain('<w:pStyle w:val="Heading1"/>');
    expect(doc).toContain('<w:pStyle w:val="Heading2"/>');
    expect(paragraphsOf(doc)).toEqual(expect.arrayContaining(["Lease summary", "The tenant pays 1,200 per month.", "Deposit", "Two months."]));
    // The long paragraph runs over the page: the second page starts on a new one.
    expect(doc.match(/<w:pageBreakBefore\/>|<w:sectPr>/g)!.length).toBeGreaterThan(1);
  });

  it("pdfToDocument reads text, tables and headings of a PDF with text", async () => {
    const pdf = await textToPdf({ title: "Prices", markdown: "| Item | Qty | Price |\n|---|---|---|\n| Apples | 3 | 4.50 |\n| Pears | 12 | 9.00 |\n\nPrices include tax." });
    const doc = await pdfToDocument(pdf);
    const [page] = doc.pages;
    expect(page).toMatchObject({ page: 1, rotation: 0 });
    expect(page!.width / page!.dpi!).toBeCloseTo(595.28 / 72, 1); // A4
    expect(documentText(doc)).toContain("Item\tQty\tPrice\nApples\t3\t4.50\nPears\t12\t9.00");
    expect(page!.blocks.map((b) => (b.type === "text" ? b.role : b.type))).toEqual(expect.arrayContaining(["title", "table", "paragraph"]));
  });

  it("tablesToXlsx types cells and keeps codes as text; pdfToXlsx keeps columns", async () => {
    const xlsx = openPackage(await tablesToXlsx([[["Item", "Price"], ["牛奶", "3.20"], ["ID", "00123"]], [["x"]]], { sheetNames: ["Receipt", "Receipt"] }));
    expect(xlsx["xl/workbook.xml"]).toContain('name="Receipt"');
    expect(xlsx["xl/workbook.xml"]).toContain('name="Receipt (2)"');
    const cells = sheetCells(xlsx["xl/worksheets/sheet1.xml"]!);
    expect([cells.A2!.value, cells.B2!.value, cells.B3!.value]).toEqual(["牛奶", 3.2, "00123"]);
    expect(numberFormats(xlsx["xl/styles.xml"]!)[cells.B2!.style]).toBe("0.00"); // shown as 3.20

    const pdf = await textToPdf({ title: "Prices", markdown: "| Item | Qty | Price |\n|---|---|---|\n| Apples | 3 | 4.50 |\n| Pears | 12 | 9.00 |" });
    const sheet = sheetCells(openPackage(await pdfToXlsx(pdf))["xl/worksheets/sheet1.xml"]!);
    expect([sheet.A2, sheet.B2, sheet.C2, sheet.C3].map((c) => c!.value)).toEqual(["Apples", 3, 4.5, 9]);
  });

  it("pdfToPptx makes one slide per page with the text in text boxes", async () => {
    const pdf = await textToPdf({ title: "會議", markdown: "第一頁內容\n\n" + "Line. ".repeat(900), font: testFont("會議第一頁內容") });
    const parts = openPackage(await pdfToPptx(pdf, deps));
    const slides = Object.keys(parts).filter((k) => /^ppt\/slides\/slide\d+\.xml$/.test(k));
    expect(slides.length).toBeGreaterThan(1);
    expect(paragraphsOf(parts["ppt/slides/slide1.xml"]!)).toContain("第一頁內容");
    expect(parts["ppt/presentation.xml"]!.match(/<p:sldId /g)).toHaveLength(slides.length);
  });

  it("pdfToImages renders the requested pages", async () => {
    const pdf = await textToPdf({ title: "Two", markdown: "a\n\n" + "Text. ".repeat(900) });
    const images = await pdfToImages(pdf, { dpi: 36, format: "png", pages: [2] }, deps);
    expect(images.map((i) => [i.page, i.mimeType, i.width, i.height])).toEqual([[2, "image/png", 298, 421]]);
  });

  it("comparePdfText reports word-level changes", async () => {
    const a = await textToPdf({ title: "v1", markdown: "Rent is 1200 per month.\n\nDeposit two months." });
    const b = await textToPdf({ title: "v1", markdown: "Rent is 1300 per month.\n\nDeposit two months." });
    const diff = await comparePdfText(a, b);
    expect(diff.filter((c) => c.op !== "equal")).toEqual([
      { op: "delete", text: "1200" },
      { op: "insert", text: "1300" },
    ]);
    expect(diff.map((c) => (c.op === "insert" ? "" : c.text)).join("")).toContain("Rent is 1200 per month.");
  });
});
