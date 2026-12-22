import { describe, expect, it } from "vitest";
import { extractText, getPdfInfo, isPdfError, readDocumentMeta, setFontLoader, textToPdf } from "../src/index.ts";
import { sampleMeta, testFont } from "./helpers/fixtures.ts";

const CJK = "自由掃描會議紀錄重點下一步負責人日本語のテキスト。，、：";

describe("textToPdf", () => {
  it("renders Markdown with real, searchable Latin text using the built-in fonts", async () => {
    const md = [
      "## Agenda",
      "",
      "This is **bold**, *italic*, `code` and a [link](https://example.org).",
      "",
      "- first item",
      "- second item",
      "  1. nested numbered",
      "",
      "> A quoted line",
      "",
      "| Item | Price |",
      "|------|------:|",
      "| Milk | 3.20 |",
      "",
      "```",
      "const x = 1;",
      "```",
    ].join("\n");
    const pdf = await textToPdf({ title: "Meeting notes", markdown: md });
    const [page] = await extractText(pdf);
    for (const s of ["Meeting notes", "Agenda", "bold", "italic", "code", "first item", "nested numbered", "A quoted line", "Milk", "3.20", "const x = 1;"]) {
      expect(page!.text).toContain(s);
    }
    const info = await getPdfInfo(pdf);
    expect(info.title).toBe("Meeting notes");
    expect(info.pages[0]!.widthPt).toBeCloseTo(595.28, 1);
  });

  it("paginates long text with page numbers and supports Letter paper", async () => {
    const para = "Lorem ipsum dolor sit amet, consectetur adipiscing elit. ".repeat(12);
    const md = Array.from({ length: 30 }, (_, i) => `### Section ${i + 1}\n\n${para}`).join("\n\n");
    const pdf = await textToPdf({ title: "Long", markdown: md, paper: "Letter" });
    const info = await getPdfInfo(pdf);
    expect(info.pageCount).toBeGreaterThan(3);
    expect(info.pages[0]!.heightPt).toBe(792);
    const pages = await extractText(pdf);
    expect(pages[0]!.text).toContain(`1 / ${info.pageCount}`);
    expect(pages.map((p) => p.text).join("\n")).toContain("Section 30");
    expect(pages.at(-1)!.text).toContain(`${info.pageCount} / ${info.pageCount}`);
  });

  it("renders CJK with an injected font and embeds document.json", async () => {
    const font = testFont(CJK);
    const meta = sampleMeta();
    const pdf = await textToPdf({ title: "自由掃描 會議紀錄", markdown: "## 重點\n\n下一步：負責人 Alice。日本語のテキスト", font, meta });
    const [page] = await extractText(pdf);
    const flat = page!.text.replace(/\s+/g, "");
    expect(flat).toContain("自由掃描會議紀錄");
    expect(flat).toContain("下一步：負責人Alice。日本語のテキスト");
    expect((await readDocumentMeta(pdf))?.id).toBe(meta.id);
  });

  it("uses the module-level font loader and fails clearly without a font", async () => {
    await expect(textToPdf({ title: "標題", markdown: "內容" })).rejects.toSatisfy((e: unknown) => isPdfError(e, "font_required"));
    const requests: string[] = [];
    setFontLoader(async (req) => {
      requests.push(req.purpose);
      return testFont("標題內容");
    });
    try {
      const pdf = await textToPdf({ title: "標題", markdown: "內容" });
      expect((await extractText(pdf))[0]!.text.replace(/\s+/g, "")).toContain("標題內容");
      expect(requests).toEqual(["text"]);
    } finally {
      setFontLoader(null);
    }
  });
});
