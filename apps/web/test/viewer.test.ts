import { describe, expect, it } from "vitest";
import * as core from "@freedomscan/core";
import { markTerms } from "../src/features/document/PdfViewer.tsx";

/** The text layer of a page as pdf.js makes it: a span per piece, a <br> at the end of a line. */
function layer(...lines: string[][]): HTMLElement {
  const el = document.createElement("div");
  for (const line of lines) {
    for (const piece of line) el.append(Object.assign(document.createElement("span"), { textContent: piece }));
    el.append(document.createElement("br"));
  }
  return el;
}
const marked = (el: HTMLElement) => Array.from(el.querySelectorAll("mark"), (m) => m.textContent);

describe("what the search found, marked on the page", () => {
  it("is found when the PDF cuts the word in two, and writes a character by its radical", () => {
    const page = layer(["第四條", " ", "押", "⾦", "新臺幣 46,000 元"], ["返還押", "金"]);
    expect(markTerms(page, ["押金"], core)).toBe(2);
    expect(marked(page)).toEqual(["押", "⾦", "押", "金"]);
    expect(page.textContent).toBe("第四條 押⾦新臺幣 46,000 元返還押金");
  });

  it("follows the rules of the search: simplified for traditional, no accents, words from their beginning", () => {
    const page = layer(["租賃契約書 Café Müller"], ["Rental agreement, current rent"]);
    expect(markTerms(page, ["契约", "cafe"], core)).toBe(2);
    expect(marked(page)).toEqual(["契約", "Café"]);
    const rent = layer(["Rental agreement, current rent"]);
    expect(markTerms(rent, ["rent"], core)).toBe(2);
    expect(marked(rent)).toEqual(["Rental", "rent"]);
  });

  it("marks one Chinese character, but not every a", () => {
    expect(markTerms(layer(["王大明 has a house"]), ["王", "a"], core)).toBe(1);
    expect(markTerms(layer(["nothing here"]), ["押金"], core)).toBe(0);
  });
});
