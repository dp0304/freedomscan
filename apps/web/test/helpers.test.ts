import { describe, expect, it } from "vitest";
import { parseRanges, pageOps } from "../src/features/tools/pdfTools.tsx";
import { homeShortcuts } from "../src/features/home/HomeScreen.tsx";
import { webPage } from "../src/lib/web-page.ts";
import { crc32, createZip } from "../src/lib/zip.ts";
import { fontLanguageFor, isFontFile } from "../src/lib/fonts.ts";
import { normalizeServerUrl } from "../src/app/config.ts";
import { estimatePageCount } from "../src/lib/miniPdf.ts";
import { samplePdf } from "./helpers.tsx";

describe("parseRanges", () => {
  it("reads single pages and ranges", () => {
    expect(parseRanges("1-3, 5", 6)).toEqual([
      [1, 3],
      [5, 5],
    ]);
  });
  it("rejects pages outside the document", () => {
    expect(parseRanges("4-9", 6)).toBeNull();
    expect(parseRanges("abc", 6)).toBeNull();
  });
});

describe("pageOps", () => {
  it("rotates, deletes, then reorders the remaining pages", () => {
    const ops = pageOps([
      { original: 3, rotation: 0, deleted: false },
      { original: 1, rotation: 90, deleted: false },
      { original: 2, rotation: 0, deleted: true },
    ]);
    expect(ops).toEqual([
      { op: "rotate", pages: [1], degrees: 90 },
      { op: "delete", pages: [2] },
      { op: "reorder", order: [2, 1] },
    ]);
  });
  it("returns nothing when nothing changed", () => {
    expect(pageOps([{ original: 1, rotation: 0, deleted: false }])).toEqual([]);
  });
});

describe("zip", () => {
  it("computes the standard CRC-32", () => {
    expect(crc32(new TextEncoder().encode("123456789")) >>> 0).toBe(0xcbf43926);
  });
  it("writes a stored zip with local headers and a central directory", () => {
    const zip = createZip([{ name: "a.txt", bytes: new TextEncoder().encode("hi") }]);
    expect([...zip.slice(0, 4)]).toEqual([0x50, 0x4b, 0x03, 0x04]);
    const tail = zip.slice(zip.length - 22);
    expect([...tail.slice(0, 4)]).toEqual([0x50, 0x4b, 0x05, 0x06]);
  });
});

describe("homeShortcuts", () => {
  it("shows four shortcuts for the chosen uses and keeps the rest under More", () => {
    const { main } = homeShortcuts(["study", "household"], null);
    expect(main).toHaveLength(4);
    expect(new Set(main).size).toBe(4);
  });
  it("prefers the user's own shortcut list", () => {
    const { main, more } = homeShortcuts([], ["receipt", "id_card", "passport", "contract", "book"] as never);
    expect(main).toEqual(["receipt", "id_card", "passport", "contract"]);
    expect(more).toEqual(["book"]);
  });
});

describe("webPage", () => {
  it("takes the address of a web page and nothing a browser would run", () => {
    expect(webPage("https://pay.example.org/c/1")).toBe("https://pay.example.org/c/1");
    expect(webPage("http://192.168.1.20:8787/terms")).toBe("http://192.168.1.20:8787/terms");
    for (const address of ["javascript:alert(1)", " javascript:alert(1)", "data:text/html,x", "//evil.example", "", null, undefined]) expect(webPage(address)).toBeNull();
  });
});

describe("fonts", () => {
  it("recognises font files and not HTML", () => {
    expect(isFontFile(new Uint8Array([0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]))).toBe(true);
    expect(isFontFile(new TextEncoder().encode("<!doctype html><html>"))).toBe(false);
  });
  it("guesses the language of the text", () => {
    expect(fontLanguageFor("こんにちは")).toBe("ja");
    expect(fontLanguageFor("안녕하세요")).toBe("ko");
    expect(fontLanguageFor("機密", "zh-Hans")).toBe("zh-Hans");
    expect(fontLanguageFor("機密", "en")).toBe("zh-Hant");
  });
});

describe("misc", () => {
  it("normalizes server URLs", () => {
    expect(normalizeServerUrl("example.org/")).toBe("https://example.org");
  });
  it("counts pages of a generated PDF", () => {
    expect(estimatePageCount(samplePdf(["x"], 3))).toBe(3);
  });
});
