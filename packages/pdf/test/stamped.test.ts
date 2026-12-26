import { isPicture, toOcrPages } from "@freedomscan/ocr/documents";
import { describe, expect, it } from "vitest";
import { notYetThere } from "../src/extract.ts";
import { extractText, pdfToDocument, pdfToDocx } from "../src/index.ts";
import { openWithPdfjs } from "../src/pdfjs.ts";
import { isStampedPage } from "../src/stamped.ts";
import type { TextLayerWord } from "../src/types.ts";
import { FAX_LINE, underPictures } from "./helpers/fixtures.ts";
import { openPackage } from "./helpers/office.ts";

const pdf = await underPictures();

describe("a scan with a line of text at its edge", () => {
  it("is a picture that somebody still has to read, unless there is a text behind it", async () => {
    const texts = await extractText(pdf);
    expect(texts.map((p) => p.text.replace(/\s+/g, " "))).toEqual([FAX_LINE.replace(/\s+/g, " "), `${FAX_LINE.replace(/\s+/g, " ")} 7`, "Thank you"]);
    const doc = await openWithPdfjs(pdf);
    const stamped = [];
    for (const { page, words } of texts) stamped.push(await isStampedPage(doc, await doc.getPage(page), words));
    await doc.loadingTask.destroy();
    expect(stamped).toEqual([true, false, false]);

    const { pages } = await pdfToDocument(pdf);
    expect(pages.map(isPicture)).toEqual([true, false, false]);
    // What the machine printed is still told.
    expect(toOcrPages([pages[0]!])[0]!.text).toContain("24-DEC-2026");
  });

  it("goes into a Word file as the picture it is, not as that line alone", async () => {
    const pictures = async (page: number) => openPackage(await pdfToDocx(pdf, { pages: [page] }))["word/_rels/document.xml.rels"]!.match(/media\/image\d+\.jpeg/g) ?? [];
    expect(await pictures(1)).toHaveLength(1);
    expect(await pictures(3)).toHaveLength(0);
  });
});

describe("what was read on the picture of a page", () => {
  const word = (text: string, x0: number, y0: number, x1: number, y1: number): TextLayerWord => ({ text, box: [x0, y0, x1, y1] });
  it("is written behind it without the words that are there as text", () => {
    const own = [word("24-DEC-2026", 0.1, 0.01, 0.2, 0.02), word("10:15", 0.21, 0.01, 0.26, 0.02)];
    const read = [word("24-DEC-2026 10:15", 0.1, 0.009, 0.262, 0.021), word("INVOICE", 0.1, 0.018, 0.4, 0.06), word("Total", 0.1, 0.5, 0.2, 0.52)];
    expect(notYetThere(read, own).map((w) => w.text)).toEqual(["INVOICE", "Total"]);
    expect(notYetThere(read, [])).toEqual(read);
  });
});
