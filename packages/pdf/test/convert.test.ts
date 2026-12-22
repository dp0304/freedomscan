import { describe, expect, it } from "vitest";
import { strFromU8, unzipSync } from "fflate";
import { comparePdfText, pdfToDocx, pdfToImages, pdfToPptx, pdfToXlsx, tablesToXlsx, textToPdf } from "../src/index.ts";
import { codec, testFont, whiteRasterizer } from "./helpers/fixtures.ts";

const deps = { codec, rasterizer: whiteRasterizer };
const parts = (zip: Uint8Array) => unzipSync(zip);

describe("conversions", () => {
  it("pdfToDocx writes a valid package with headings, paragraphs and page breaks", async () => {
    const md = "# Lease summary\n\nThe tenant pays 1,200 per month.\n\n## Deposit\n\nTwo months.\n\n---\n\n" + "More text. ".repeat(400);
    const pdf = await textToPdf({ title: "Lease", markdown: md });
    const files = parts(await pdfToDocx(pdf));
    expect(Object.keys(files)).toEqual(expect.arrayContaining(["[Content_Types].xml", "_rels/.rels", "word/document.xml", "word/styles.xml", "docProps/core.xml"]));
    const doc = strFromU8(files["word/document.xml"]!);
    expect(doc).toContain('<w:pStyle w:val="Heading1"/>');
    expect(doc).toContain("The tenant pays 1,200 per month.");
    expect(doc).toContain('<w:br w:type="page"/>');
  });

  it("tablesToXlsx writes sheets with numbers and inline strings; pdfToXlsx keeps columns", async () => {
    const xlsx = parts(await tablesToXlsx([[["Item", "Price"], ["牛奶", "3.20"], ["ID", "00123"]], [["x"]]], { sheetNames: ["Receipt", "Receipt"] }));
    const wb = strFromU8(xlsx["xl/workbook.xml"]!);
    expect(wb).toContain('name="Receipt"');
    expect(wb).toContain('name="Receipt (2)"');
    const sheet = strFromU8(xlsx["xl/worksheets/sheet1.xml"]!);
    expect(sheet).toContain('<c r="B2"><v>3.20</v></c>');
    expect(sheet).toContain("<t xml:space=\"preserve\">00123</t>");
    expect(sheet).toContain("牛奶");

    const pdf = await textToPdf({ title: "Prices", markdown: "| Item | Qty | Price |\n|---|---|---|\n| Apples | 3 | 4.50 |\n| Pears | 12 | 9.00 |" });
    const sheet1 = strFromU8(parts(await pdfToXlsx(pdf))["xl/worksheets/sheet1.xml"]!);
    expect(sheet1).toMatch(/<c r="A\d+" t="inlineStr"><is><t xml:space="preserve">Apples<\/t><\/is><\/c><c r="B\d+"><v>3<\/v><\/c><c r="C\d+"><v>4.50<\/v><\/c>/);
  });

  it("pdfToPptx makes one slide per page with the page text as notes", async () => {
    const pdf = await textToPdf({ title: "會議", markdown: "第一頁內容\n\n" + "Line. ".repeat(900), font: testFont("會議第一頁內容") });
    const files = parts(await pdfToPptx(pdf, deps));
    const slides = Object.keys(files).filter((k) => /^ppt\/slides\/slide\d+\.xml$/.test(k));
    expect(slides.length).toBeGreaterThan(1);
    expect(files["ppt/media/image1.jpeg"]!.subarray(0, 2)).toEqual(new Uint8Array([0xff, 0xd8]));
    expect(strFromU8(files["ppt/notesSlides/notesSlide1.xml"]!)).toContain("第一頁內容");
    expect(strFromU8(files["ppt/presentation.xml"]!)).toContain(`<p:sldId id="${255 + slides.length}"`);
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
