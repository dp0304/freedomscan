import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, configure, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { DocPage } from "@freedomscan/ocr";
import { getPdfInfo } from "@freedomscan/pdf";
import { type Content, docPage } from "../../../packages/ocr/test/helpers.ts";
import { paths } from "../src/app/paths.ts";
import type { PdfSource } from "../src/features/tools/common.tsx";
import { accountsOf, Finance, rowId, shelf, slipsOf, type Work } from "../src/features/tools/finance.ts";
import { placeOf } from "../src/features/tools/pageView.tsx";
import { pdfFile, renderApp, samplePdf } from "./helpers.tsx";

configure({ asyncUtilTimeout: 30_000 });

/** What the pages of a file say, by the word in the file. */
const known = vi.hoisted(() => ({ files: {} as Record<string, unknown[]>, opened: [] as string[], unread: [] as string[], codes: [] as string[], reader: { kind: "stored", bytes: 0 } as { kind: "missing" | "stored"; bytes: number } }));
vi.mock("../src/lib/read/document.ts", () => ({
  openDocument: async (bytes: Uint8Array) => {
    const word = /@(\w+)/.exec(new TextDecoder("latin1").decode(bytes))![1]!;
    known.opened.push(word);
    const pages = known.files[word]!;
    return { document: { pages }, unread: known.unread.includes(word) ? pages.map((_, i) => i + 1) : [], readPage: async (n: number) => pages[n - 1], close: async () => undefined };
  },
}));
vi.mock("../src/lib/read/reader.ts", () => ({
  readerState: async () => known.reader,
  useReaderState: () => known.reader,
  prepareReader: async () => void (known.reader = { kind: "stored", bytes: 1 }),
  forgetReader: async () => undefined,
}));
vi.mock("../src/lib/read/codes.ts", () => ({ readCodes: async () => known.codes }));
vi.mock("../src/lib/pdfjs.ts", async (original) => ({
  ...(await original<typeof import("../src/lib/pdfjs.ts")>()),
  openPdf: async () => ({ getPage: async () => ({ getViewport: () => ({ width: 595, height: 842 }) }), loadingTask: { destroy: async () => undefined } }),
  renderPageToCanvas: async () => ({ canvas: { width: 1654, height: 2339, toBlob: (done: (b: Blob) => void) => done(new Blob(["x"], { type: "image/jpeg" })) } }),
}));
const saved = vi.hoisted(() => [] as { bytes: Uint8Array; name: string }[]);
vi.mock("../src/lib/download.ts", async (original) => ({ ...(await original<typeof import("../src/lib/download.ts")>()), downloadBytes: (bytes: Uint8Array, name: string) => void saved.push({ bytes, name }) }));

const invoice = (number: string, total: string, seller = "Sample Paper Ltd"): Content[] => ["# Invoice", `Invoice no.: ${number}\tDate: 2026-12-01`, `Seller: ${seller}\tBill to: Northwind Inc`, [["Description", "Quantity", "Unit price", "Amount"], ["Printing paper", "2", "50.00", "100.00"]], "Subtotal: USD 100.00", "Tax: USD 5.00", `Total: USD ${total}`];
const TITLES = ["Date", "Description", "Withdrawal", "Deposit", "Balance"];
const statement = (rows: string[][]): Content[] => ["# First Example Bank", "Account Number: 0000-0000-4321\tStatement Period: 03/01/2026 - 03/31/2026", [TITLES, ...rows]];
/** The second balance was misread: 2,654.80 is printed. */
const MARCH = [["03/02", "SALARY", "", "1,200.00", "2,700.00"], ["03/05", "CHECK 101", "45.20", "", "2,664.80"], ["03/09", "DEBIT CARD", "54.80", "", "2,600.00"], ["03/12", "RENT", "900.00", "", "1,700.00"]];

const file = (word: string, pages: Content[][]): File => {
  known.files[word] = pages.map((c, i) => docPage(c, { page: i + 1 }));
  return pdfFile(`${word}.pdf`, samplePdf([`@${word}`], pages.length));
};
async function open(tool: "invoice-to-excel" | "statement-to-excel", files: File[]) {
  const user = userEvent.setup();
  const view = await renderApp(paths.tool(tool));
  await user.upload(await screen.findByTestId("tool-file-input"), files);
  return { user, ...view };
}
/** Every text in the sheets of a workbook. */
async function cells(bytes: Uint8Array): Promise<string> {
  const { unzipSync, strFromU8 } = await import("fflate");
  return Object.entries(unzipSync(bytes)).filter(([name]) => /sheet|shared|styles/i.test(name)).map(([, b]) => strFromU8(b)).join("\n");
}

beforeEach(() => {
  Object.assign(known, { files: {}, opened: [], unread: [], codes: [], reader: { kind: "stored", bytes: 0 } });
  saved.length = 0;
  shelf.finance = null;
});
afterEach(cleanup);

describe("invoices to Excel", () => {
  it("lists a pile, asks what doesn't add up, and writes the answers into the workbook", async () => {
    const { user } = await open("invoice-to-excel", [file("good", [invoice("A-1001", "105.00")]), file("bad", [invoice("A-1002", "165.00", "Example Tools LLC")])]);
    expect(await screen.findByRole("button", { name: /Sample Paper Ltd.*A-1001.*\$105\.00/ })).toBeTruthy();
    expect(await screen.findByRole("button", { name: /Example Tools LLC.*1 to check.*\$165\.00/ })).toBeTruthy();
    expect(screen.getByText("$270.00")).toBeTruthy();
    expect(screen.getByText("What is left to check is coloured in the Excel file.")).toBeTruthy();

    await user.click(await screen.findByRole("button", { name: "Check them one by one" }));
    const total = await screen.findByRole<HTMLInputElement>("textbox", { name: "Total" });
    await waitFor(() => expect(document.activeElement).toBe(total));
    expect(screen.getByText("Amount and tax together are $105.00.")).toBeTruthy();
    await user.clear(total);
    await user.type(total, "1o5{Enter}");
    expect(screen.getByText("Digits only, like 1234.50")).toBeTruthy();
    await user.clear(total);
    await user.type(total, "105{Enter}");
    expect(screen.queryByText("Amount and tax together are $105.00.")).toBeNull();
    // The answer leads back, and Enter is enough for it.
    const back = document.querySelector<HTMLElement>(".fi-foot > button")!;
    await waitFor(() => expect(document.activeElement).toBe(back));
    await user.keyboard("{Enter}");
    expect(await screen.findByText("Everything is checked")).toBeTruthy();
    expect(screen.getByText("$210.00")).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "Download Excel" }));
    await waitFor(() => expect(saved).toHaveLength(1));
    expect(saved[0]!.name).toMatch(/^Invoice \d{4}-\d{2}-\d{2}\.xlsx$/);
    const text = await cells(saved[0]!.bytes);
    expect(text).toContain("Example Tools LLC");
    // Neither yellow nor red: nothing is in doubt any more.
    expect(text).not.toMatch(/FFF2CC|F8CBAD/);
  });

  it("opens the only one directly, takes a value as it is, and keeps the name of the file", async () => {
    const { user } = await open("invoice-to-excel", [file("bad", [invoice("A-1002", "165.00")])]);
    expect(await screen.findByRole("textbox", { name: "Number" })).toHaveProperty("value", "A-1002");
    expect(screen.queryByRole("button", { name: "All invoices" })).toBeNull();
    // Whoever says that the total is right is asked about the tax: one of them has to be wrong.
    await user.click(await screen.findByRole("button", { name: "It’s right" }));
    expect(screen.getByText("Printed unclearly, a character may be wrong.")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "It’s right" }));
    expect(screen.queryByRole("button", { name: "It’s right" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Download CSV" }));
    await waitFor(() => expect(saved.map((s) => s.name)).toEqual(["bad.csv"]));
    expect(new TextDecoder().decode(saved[0]!.bytes)).toContain("A-1002,2026-12-01,Sample Paper Ltd,Northwind Inc,100,5,165,USD");
  });

  it("takes a receipt for one, too, when only filing knows the words on it", async () => {
    await open("invoice-to-excel", [file("chek", [["# ООО «Продукты у дома»", "КАССОВЫЙ ЧЕК", "24.12.2026 18:05", "Молоко 3,2 % 89,90", "Хлеб 90,00", "ИТОГО 179,90", "Наличными 200,00", "Сдача 20,10"]])]);
    expect((await screen.findByLabelText<HTMLInputElement>("Total")).value).toBe("179.90");
    expect(screen.getByDisplayValue("ООО «Продукты у дома»")).toBeTruthy();
  });

  it("lets somebody fill in a page on which none was found, and say what money it is in", async () => {
    const { user } = await open("invoice-to-excel", [file("good", [invoice("A-1001", "105.00").map((x) => (typeof x === "string" ? x.replaceAll("USD", "HKD") : x))]), file("dark", [["Thank you for coming"]])]);
    await user.click(await screen.findByRole("button", { name: "Fill in" }));
    expect(screen.getByText("No invoice was found on this page. Fill in the total, and it counts.")).toBeTruthy();
    const total = await screen.findByRole<HTMLInputElement>("textbox", { name: "Total" });
    await waitFor(() => expect(document.activeElement).toBe(total));
    // It isn't one of them yet: there is no number and nothing to turn to.
    expect(screen.queryByRole("button", { name: "Next invoice" })).toBeNull();
    await user.type(total, "20{Enter}");
    // In the money of the other one, and nobody is asked about what they typed.
    const money = screen.getByRole<HTMLSelectElement>("combobox", { name: "Currency" });
    expect(money.value).toBe("HKD");
    expect(screen.queryByText("Not found on the page.")).toBeNull();
    const back = document.querySelector<HTMLElement>(".fi-foot > button")!;
    await waitFor(() => expect(document.activeElement).toBe(back));
    await user.click(back);
    expect(await screen.findByText("HK$125.00")).toBeTruthy();

    await user.click(screen.getByRole("button", { name: /dark.*HK\$20\.00/ }));
    await user.selectOptions(await screen.findByRole("combobox", { name: "Currency" }), "JPY");
    await user.click(document.querySelector<HTMLElement>(".fi-foot > button")!);
    const sums = within((await screen.findByText("Total · 2 invoices")).parentElement!);
    expect([sums.getByText("HK$105.00"), sums.getByText("¥20")]).toHaveLength(2);
  });

  it("finds the same invoice twice and leaves one of them out", async () => {
    const { user } = await open("invoice-to-excel", [file("one", [invoice("A-1001", "105.00")]), file("two", [invoice("A-1001", "105.00")])]);
    expect(await screen.findByText("Same as no. 1")).toBeTruthy();
    expect(screen.getByText("$210.00")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Leave it out" }));
    expect(screen.queryByText("$210.00")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Put it back" }));
    expect(screen.getByText("$210.00")).toBeTruthy();
  });

  it("asks before corrections are lost, and keeps them while somebody looks elsewhere", async () => {
    const { user } = await open("invoice-to-excel", [file("bad", [invoice("A-1002", "165.00")])]);
    await user.click(await screen.findByRole("button", { name: "It’s right" }));
    await user.click(screen.getByRole("button", { name: "It’s right" }));
    await user.click(screen.getAllByRole("link", { name: "Tools" })[0]!);
    await user.click(await screen.findByRole("link", { name: /Invoices to Excel/ }));
    // As it was left, nothing in question.
    expect(await screen.findByRole("textbox", { name: "Number" })).toHaveProperty("value", "A-1002");
    expect(screen.queryByRole("button", { name: "It’s right" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Change" }));
    await user.click(await screen.findByRole("button", { name: "Go on checking" }));
    expect(screen.getByRole("textbox", { name: "Number" })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Change" }));
    await user.click(await screen.findByRole("button", { name: "Leave them" }));
    expect(await screen.findByTestId("tool-file-input")).toBeTruthy();
  });

  it("downloads nothing before somebody agrees", async () => {
    known.reader = { kind: "missing", bytes: 29_438_547 };
    known.unread = ["scan"];
    const { user } = await open("invoice-to-excel", [file("scan", [invoice("A-1001", "105.00")])]);
    expect(await screen.findByText(/One download first: 28 MB/)).toBeTruthy();
    expect(known.reader.kind).toBe("missing");
    await user.click(screen.getByRole("button", { name: "Download and read" }));
    expect(await screen.findByRole("textbox", { name: "Number" })).toHaveProperty("value", "A-1001");
  });
});

describe("bank statements to Excel", () => {
  it("shows what doesn't fit, takes the number that would, and goes on to the next", async () => {
    const { user } = await open("statement-to-excel", [file("march", [statement(MARCH)])]);
    expect(await screen.findByText("First Example Bank ···4321")).toBeTruthy();
    expect(screen.getByText("Balance doesn’t fit")).toBeTruthy();
    await user.click(await screen.findByRole("button", { name: "Check them one by one" }));
    expect(await screen.findByText("After the booking before, the balance would be 2,654.80.")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Use 2,654.80" }));
    expect(await screen.findByText("The amounts and balances add up")).toBeTruthy();
    expect(screen.queryByText("Balance doesn’t fit")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Download Excel" }));
    await waitFor(() => expect(saved.map((s) => s.name)).toEqual(["march.xlsx"]));
    expect(await cells(saved[0]!.bytes)).toContain("2654.8");
  });

  it("filters, corrects a booking by hand and takes a row back", async () => {
    const { user } = await open("statement-to-excel", [file("march", [statement(MARCH)])]);
    const bookings = () => [...document.querySelectorAll(".fi-booking__what")].map((x) => x.textContent);
    await waitFor(() => expect(bookings()).toEqual(["SALARY", "CHECK 101", "DEBIT CARD", "RENT"]));
    await user.click(screen.getByRole("radio", { name: "In" }));
    expect(bookings()).toEqual(["SALARY"]);
    await user.click(screen.getByRole("radio", { name: "All" }));
    await user.click(screen.getByRole("button", { name: /RENT/ }));
    const form = within(document.querySelector<HTMLElement>(".fi-booking__form")!);
    const amount = form.getByRole("textbox", { name: "Amount" });
    fireEvent.change(amount, { target: { value: "800" } });
    await user.click(form.getByRole("button", { name: "Done" }));
    // The balance no longer follows from it, and the screen says so.
    await waitFor(() => expect(screen.getAllByText("Balance doesn’t fit")).toHaveLength(2));
    await user.click(screen.getByRole("button", { name: /RENT/ }));
    await user.click(screen.getByRole("button", { name: "Remove" }));
    expect(bookings()).not.toContain("RENT");
    await user.click(await screen.findByRole("button", { name: "Undo" }));
    expect(bookings()).toContain("RENT");
  });

  it("reads the same pages as invoices without opening them again", async () => {
    const { user } = await open("statement-to-excel", [file("letter", [["Dear customer", "Thank you for your visit."]])]);
    expect(await screen.findByText("No bookings found on these pages")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Read as invoices" }));
    expect(await screen.findByText("No invoice found on these pages")).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Invoices to Excel" })).toBeTruthy();
    expect(known.opened).toEqual(["letter"]);
  });
});

describe("pages that come in one after the other", () => {
  const source = async (word: string, pages: Content[][]): Promise<PdfSource> => {
    const bytes = new Uint8Array(await file(word, pages).arrayBuffer());
    return { name: word, bytes, pages: (await getPdfInfo(bytes)).pageCount };
  };
  const work = async (word: string, pages: Content[][], kind: "invoice" | "statement"): Promise<Work> => new Finance({ sources: [await source(word, pages)], photos: [] }, word, kind, { locale: "en", region: "intl-us" }).get();
  const readUpTo = (w: Work, pages: readonly (DocPage | null)[]): Work => ({ ...w, sheets: w.sheets.map((s, i) => (pages[i] ? { ...s, read: { layout: pages[i], codes: [] } } : s)) });

  it("keeps a correction on its booking when a page before it is read later", async () => {
    const pages = [statement(MARCH.slice(0, 2)), [[TITLES, ...MARCH.slice(2)]] as Content[]];
    const [first, second] = pages.map((c, i) => docPage(c, { page: i + 1 })) as [DocPage, DocPage];
    const before = await work("march", pages, "statement");
    // Balances follow from page to page: the second waits for the first.
    expect(accountsOf(readUpTo(before, [null, second]))).toEqual([]);
    const all = readUpTo(before, [first, second]);
    const [account] = accountsOf(all);
    const rent = account!.statement.rows.find((r) => r.summary === "RENT")!;
    const rows = { [rowId(account!.pages, rent)]: { counterparty: "Landlord" } };
    expect(accountsOf({ ...all, rows })[0]!.statement.rows.map((r) => r.counterparty)).toEqual([undefined, undefined, undefined, "Landlord"]);
    // The first page can't be read: the second is the first one now, and the row the same.
    const alone = { ...readUpTo(before, [null, second]), rows };
    const failed = { ...alone, sheets: alone.sheets.map((s, i) => (i ? s : { ...s, failed: true })) };
    expect(accountsOf(failed)[0]!.statement.rows.at(-1)!.counterparty).toBe("Landlord");
  });

  it("puts the pages of one invoice together", async () => {
    const pages = [invoice("A-1001", "105.00"), ["Terms and conditions"], invoice("A-1002", "105.00")];
    const w = await work("pile", pages, "invoice");
    const { slips, blank } = slipsOf(readUpTo(w, pages.map((c, i) => docPage(c, { page: i + 1 }))));
    expect(slips.map((s) => [s.invoice.number?.value, s.pages.length])).toEqual([["A-1001", 2], ["A-1002", 1]]);
    expect(blank).toEqual([]);
  });
});

describe("the page beside the form", () => {
  it("shows a place large enough to be read, and never leaves the desk", () => {
    const [room, page] = [{ width: 800, height: 600 }, { width: 1200, height: 1700 }];
    const whole = placeOf(room, page, 20, null);
    expect(whole.k).toBeCloseTo(600 / 1700);
    expect(whole.x).toBeCloseTo((800 - 1200 * whole.k) / 2);
    const near = placeOf(room, page, 20, [900, 1500, 1100, 1520]);
    expect(near.k).toBeCloseTo(25 / 20);
    expect([near.x, near.y]).toEqual([800 - 1200 * near.k, 600 - 1700 * near.k]);
    // A name across the whole page still fits.
    expect(placeOf(room, page, 20, [50, 100, 1150, 120]).k).toBeCloseTo((0.86 * 800) / 1100);
  });
});
