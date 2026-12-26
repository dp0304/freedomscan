/** 照片轉文字: what was read stands there as it stands on the paper, and can be listened to. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, configure, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { DocBlock, DocPage, OcrDocument } from "@freedomscan/ocr";
import * as reading from "../src/lib/read/document.ts";
import { pdfFile, renderApp } from "./helpers.tsx";

// The first page brings half of the PDF library with it.
configure({ asyncUtilTimeout: 30_000 });
vi.mock("../src/lib/read/document.ts", async (original) => ({ ...(await original<typeof reading>()), openDocument: vi.fn() }));

const text = (id: string, role: string, words: string, more: object = {}) => ({ id, type: "text", role, text: words, lines: [], align: "left", box: [0, 0, 1, 1], ...more }) as unknown as DocBlock;
const cell = (row: number, column: number, words: string, more: object = {}) => ({ row, column, rowSpan: 1, columnSpan: 1, text: words, lines: [], align: "left", box: [0, 0, 1, 1], ...more });
const page = (n: number, blocks: DocBlock[]) => ({ page: n, width: 1000, height: 1400, rotation: 0, languages: ["en"], lines: blocks.filter((b) => b.type === "text").map((b) => ({ text: b.text, bounds: [0, 0, 1, 1], spans: [] })), blocks }) as unknown as DocPage;
const QUOTE = [
  page(1, [
    text("p1b0", "title", "Quotation", { align: "center" }),
    text("p1b1", "paragraph", "Prices hold for thirty days. Tax is not included."),
    { id: "p1b2", type: "table", rows: 3, columns: 2, headerRows: 1, box: [0, 0, 1, 1], cells: [cell(0, 0, "Item"), cell(0, 1, "Price", { align: "right" }), cell(1, 0, "Desk"), cell(1, 1, "420.00", { align: "right" }), cell(2, 0, "Total 420.00", { columnSpan: 2 })] } as unknown as DocBlock,
    { id: "p1b3", type: "stamp", text: "PAID", lines: [], box: [0, 0, 1, 1] } as unknown as DocBlock,
  ]),
  page(2, []),
  page(3, [text("p3b0", "heading", "Terms"), text("p3b1", "list", "1. Half is paid at once.", { marker: "1." }), text("p3b2", "list", "（二）The rest when it is done.", { marker: "（二）" })]),
];
const opens = (pages: DocPage[]) =>
  vi.mocked(reading.openDocument).mockImplementation(async () => ({ document: { pages, languages: ["en"] } as unknown as OcrDocument, unread: [], read: new Map(), readRest: async () => undefined, close: async () => undefined }) as unknown as reading.OpenDocument);

/** Says nothing; the test decides when a sentence is over. */
const said: { text: string; onend?: (() => void) | null }[] = [];
class Utterance {
  text: string;
  onend: (() => void) | null = null;
  onerror: (() => void) | null = null;
  constructor(words: string) {
    this.text = words;
  }
}
beforeEach(() => {
  said.length = 0;
  vi.stubGlobal("SpeechSynthesisUtterance", Utterance);
  vi.stubGlobal("speechSynthesis", { getVoices: () => [{ name: "Samantha", lang: "en-US", localService: true, voiceURI: "Samantha", default: true }], speak: (u: Utterance) => void said.push(u), cancel: () => undefined, addEventListener: () => undefined, removeEventListener: () => undefined });
});
afterEach(() => vi.unstubAllGlobals());

async function open(pages: DocPage[]) {
  opens(pages);
  const user = userEvent.setup();
  renderApp("/tools/extract-text");
  await user.upload(await screen.findByTestId("tool-file-input"), [pdfFile("quote.pdf")]);
  return { user, sheet: await screen.findByRole("article", { name: "Result" }) };
}
const lit = (sheet: HTMLElement) => Array.from(sheet.querySelectorAll(".text-sheet__now"), (n) => n.textContent);
const over = async (words: string) => {
  const last = said.at(-1)!;
  act(() => last.onend?.());
  await waitFor(() => expect(said.at(-1)!.text).toBe(words));
};

describe("the text of a file", () => {
  it("stands there as on the paper: a title, a table, a sheet for every page with words", async () => {
    const { sheet } = await open(QUOTE);
    const of = within(sheet);
    of.getByRole("heading", { level: 2, name: "Quotation" });
    of.getByRole("heading", { level: 3, name: "Terms" });
    expect(of.getAllByRole("columnheader").map((c) => c.textContent)).toEqual(["Item", "Price"]);
    expect(of.getAllByRole("row").map((r) => r.textContent)).toEqual(["ItemPrice", "Desk420.00", "Total 420.00"]);
    expect(of.getByRole("cell", { name: "Total 420.00" }).getAttribute("colspan")).toBe("2");
    of.getByText("PAID");
    // The second page is blank: it has no sheet, and the third one is still the third.
    expect(of.getAllByText(/^Page \d$/).map((n) => n.textContent)).toEqual(["Page 1", "Page 3"]);
  });

  it("never breaks a number in the middle, and begins the second line of an item below its words", async () => {
    const { sheet } = await open(QUOTE);
    const of = within(sheet);
    expect(of.getByRole("cell", { name: "420.00" }).style.whiteSpace).toBe("nowrap");
    // Words may wrap, but not letter by letter.
    const desk = of.getByRole("cell", { name: "Desk" }).style;
    expect([desk.whiteSpace, desk.minWidth]).toEqual(["", "3em"]);
    const indent = (words: RegExp) => parseFloat(of.getByText(words).style.paddingInlineStart);
    expect(indent(/^1\. Half/)).toBeCloseTo(1.24);
    expect(indent(/^（二）/)).toBe(3);
  });

  it("is chosen as a whole by the keyboard, and nothing around it", async () => {
    const { sheet } = await open(QUOTE);
    const all = vi.spyOn(getSelection()!, "selectAllChildren").mockImplementation(() => undefined);
    expect(fireEvent.keyDown(sheet, { key: "a", ctrlKey: true })).toBe(false);
    expect(all).toHaveBeenCalledWith(sheet);
    // Any other key goes its way.
    expect(fireEvent.keyDown(sheet, { key: "c", ctrlKey: true })).toBe(true);
  });

  it("is read aloud, with the sentence and the row of the table lit", async () => {
    const { user, sheet } = await open(QUOTE);
    expect(lit(sheet)).toEqual([]);
    await user.click(screen.getByRole("button", { name: "Read aloud" }));
    await waitFor(() => expect(said.map((u) => u.text)).toEqual(["Quotation"]));
    expect(lit(sheet)).toEqual(["Quotation"]);
    await over("Prices hold for thirty days.");
    expect(lit(sheet)).toEqual(["Prices hold for thirty days."]);
    // The paragraph is still one text.
    within(sheet).getByText((_, el) => el?.tagName === "P" && el.textContent === "Prices hold for thirty days. Tax is not included.");
    await over("Tax is not included.");
    await over("Item, Price");
    await over("Desk, 420.00");
    expect(lit(sheet)).toEqual(["Desk420.00"]);
    // Nothing is lit when it is over.
    await user.click(within(screen.getByRole("region", { name: "Read aloud" })).getByRole("button", { name: "Stop reading aloud" }));
    expect(lit(sheet)).toEqual([]);
    expect(screen.queryByRole("region", { name: "Read aloud" })).toBeNull();
  });

  it("shows a table the same way before it becomes a spreadsheet: with its merged cells, numbers at the right", async () => {
    opens(QUOTE);
    renderApp("/tools/table-to-excel");
    await userEvent.setup().upload(await screen.findByTestId("tool-file-input"), [pdfFile("quote.pdf")]);
    expect((await screen.findByRole("cell", { name: "Total 420.00" })).getAttribute("colspan")).toBe("2");
    expect(screen.getByRole("columnheader", { name: "Price" }).style.textAlign).toBe("end");
    expect(screen.getByRole("cell", { name: "420.00" }).style.whiteSpace).toBe("nowrap");
  });

  it("falls silent when another file is chosen", async () => {
    const { user } = await open(QUOTE);
    await user.click(screen.getByRole("button", { name: "Read aloud" }));
    await waitFor(() => expect(said).toHaveLength(1));
    await user.click(screen.getByRole("button", { name: "Change" }));
    opens([page(1, [text("p1b0", "paragraph", "Another paper.")])]);
    await user.upload(await screen.findByTestId("tool-file-input"), [pdfFile("other.pdf")]);
    expect((await screen.findByRole("article", { name: "Result" })).textContent).toBe("Another paper.");
    expect(screen.queryByRole("region", { name: "Read aloud" })).toBeNull();
    expect(said).toHaveLength(1);
  });
});
