import { beforeEach, describe, expect, it, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { extractText, getPdfInfo } from "@freedomscan/pdf";
import type { DocPage } from "@freedomscan/ocr";
import { paths } from "../src/app/paths.ts";
import type { LocalDocRecord } from "../src/data/local-source.ts";
import { MemoryStore } from "../src/data/store.ts";
import { isSigned, type PdfImagePage, photoPdf, searchablePdf, turnOf, understand } from "../src/features/upload/recognize.ts";
import { jpegPagesToPdf } from "../src/lib/jpegPdf.ts";
import * as documents from "../src/lib/read/document.ts";
import { pdfFile, renderApp, samplePdf } from "./helpers.tsx";

/** The browser's text reader, without its networks. */
const reader = vi.hoisted(() => ({ kind: "missing" as "none" | "missing" | "stored", prepare: vi.fn(), forget: vi.fn(), listeners: new Set<() => void>() }));
vi.mock("../src/lib/read/reader.ts", async () => {
  const { useSyncExternalStore } = await import("react");
  const states = { none: { kind: "none" }, missing: { kind: "missing", bytes: 29_438_547 }, stored: { kind: "stored", bytes: 29_438_547 } };
  const become = (kind: typeof reader.kind) => {
    reader.kind = kind;
    for (const l of reader.listeners) l();
  };
  return {
    readerState: async () => states[reader.kind],
    useReaderState: () =>
      useSyncExternalStore(
        (l) => (reader.listeners.add(l), () => void reader.listeners.delete(l)),
        () => states[reader.kind],
      ),
    prepareReader: async (opts: unknown) => {
      await reader.prepare(opts);
      become("stored");
    },
    forgetReader: async () => {
      await reader.forget();
      become("missing");
    },
  };
});
vi.mock("../src/lib/read/document.ts", async (original) => {
  const actual = await original<typeof documents>();
  return { ...actual, openDocument: vi.fn(actual.openDocument) };
});

/** 1 × 1 pixel. */
const JPEG = Uint8Array.from(
  atob("/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAAA//EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AR//Z"),
  (c) => c.charCodeAt(0),
);
const picture = (read?: DocPage): PdfImagePage => ({ bytes: JPEG, width: 1240, height: 1754, dpi: 150, ...(read ? { read } : {}) });
const scan = (pages = 1) => pdfFile("scan_001.pdf", jpegPagesToPdf(Array.from({ length: pages }, () => picture()), ""));

/** What the reader makes of a page with these lines. */
async function written(lines: string[]): Promise<DocPage> {
  const { openDocument } = await vi.importActual<typeof documents>("../src/lib/read/document.ts");
  const doc = await openDocument(samplePdf(lines));
  await doc.close();
  return doc.document.pages[0]!;
}

/** Every page of a picked file is a picture; reading one gives `lines`. */
async function scanned(lines: string[], gate: Promise<unknown> = Promise.resolve()) {
  const page = await written(lines);
  const picked = new WeakMap<Uint8Array, Map<number, DocPage>>();
  vi.mocked(documents.openDocument).mockImplementation(async (bytes, _signal, pages) => {
    const count = Math.min(pages?.length ?? Infinity, (await getPdfInfo(bytes)).pageCount);
    const read = picked.get(bytes) ?? new Map<number, DocPage>();
    picked.set(bytes, read);
    const now = () => ({ schemaVersion: 1, pages: Array.from({ length: count }, (_, i) => read.get(i + 1) ?? { ...page, page: i + 1, lines: [], blocks: [] }) }) as unknown as documents.OpenDocument["document"];
    const doc = {
      document: now(),
      unread: Array.from({ length: count }, (_, i) => i + 1).filter((n) => !read.has(n)),
      read,
      async readRest({ signal, onProgress }: Parameters<documents.OpenDocument["readRest"]>[0]) {
        onProgress(1, count, 0.4);
        await Promise.race([gate, new Promise((_, stop) => signal.addEventListener("abort", () => stop(signal.reason as Error)))]);
        for (const n of doc.unread) read.set(n, { ...page, page: n });
        doc.unread = [];
        doc.document = now();
      },
      close: async () => undefined,
    };
    return doc as unknown as documents.OpenDocument;
  });
}

const RECEIPT = ["COSTCO WHOLESALE", "Date: 2026-03-14", "SUBTOTAL 80.00", "TAX 3.20", "TOTAL 83.20", "VISA ****1234"];

const added = async (store: MemoryStore) => (await store.getAll<LocalDocRecord>("documents")).filter((d) => !d.sample);
const bytesOf = async (store: MemoryStore, d: LocalDocRecord, version = d.versionNumber) => new Uint8Array((await store.get<ArrayBuffer>("files", `${d.id}@${version}`))!);

/** Opens the dialog and picks the file. */
async function pick(file: File, prefs: { readText?: boolean | null } = {}) {
  const user = userEvent.setup();
  const app = renderApp("/documents", { prefs });
  const [open] = await screen.findAllByRole("button", { name: "Upload" });
  await user.click(open!);
  await user.upload(await screen.findByTestId("upload-input"), [file]);
  return { user, store: app.store, save: () => user.click(screen.getByRole("button", { name: "Save" })) };
}

beforeEach(() => {
  reader.kind = "missing";
  reader.prepare.mockReset();
  reader.forget.mockReset();
  vi.mocked(documents.openDocument).mockReset();
});

describe("scans on their way into the library", () => {
  it("are read after one question, and named and filed by what they say", async () => {
    await scanned(RECEIPT);
    const { user, store, save } = await pick(scan());
    expect(screen.getByRole("checkbox", { name: /Recognize text/ })).toHaveProperty("checked", true);
    expect(screen.getByText(/to download the first time/)).toBeTruthy();
    await save();
    expect(await screen.findByText("Recognize the text?")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Download and read" }));
    await waitFor(async () => expect(await added(store)).toHaveLength(1));
    await waitFor(async () => expect((await added(store))[0]!.versionNumber).toBe(2));
    const [doc] = await added(store);
    expect(doc!.type).toBe("receipt");
    expect(doc!.title).toMatch(/costco/i);
    expect(doc!.fields.some((f) => f.key === "total")).toBe(true);
    expect(doc!.text[0]!.text).toContain("COSTCO");
    // What came in stays as it was; the text is in the version after it.
    expect((await extractText(await bytesOf(store, doc!, 1))).map((p) => p.text.trim()).join("")).toBe("");
    expect((await extractText(await bytesOf(store, doc!)))[0]!.text).toContain("WHOLESALE");
    expect(JSON.parse(localStorage.getItem("fs.prefs")!).readText).toBe(true);
  });

  it("are saved as they are when the answer is no, and the answer is kept", async () => {
    await scanned(RECEIPT);
    const { user, store, save } = await pick(scan());
    await save();
    await user.click(await screen.findByRole("button", { name: "Not now" }));
    await waitFor(async () => expect(await added(store)).toHaveLength(1));
    const [doc] = await added(store);
    expect(doc).toMatchObject({ title: "scan 001", type: "other", versionNumber: 1, needsReview: false, text: [] });
    expect(reader.prepare).not.toHaveBeenCalled();
    expect(JSON.parse(localStorage.getItem("fs.prefs")!).readText).toBe(false);
  });

  it("are not asked about again once somebody agreed", async () => {
    await scanned(RECEIPT);
    const { store, save } = await pick(scan(), { readText: true });
    await save();
    await waitFor(async () => expect((await added(store))[0]?.versionNumber).toBe(2));
    expect(reader.prepare).toHaveBeenCalledTimes(1);
    expect(screen.queryByText("Recognize the text?")).toBeNull();
  });

  it("can be saved without waiting for the text", async () => {
    reader.kind = "stored";
    await scanned(RECEIPT, new Promise(() => undefined));
    const { user, store, save } = await pick(scan());
    await save();
    expect((await screen.findAllByText("Reading scan_001.pdf")).length).toBeGreaterThan(0);
    await user.click(screen.getByRole("button", { name: "Skip reading" }));
    await waitFor(async () => expect(await added(store)).toHaveLength(1));
    expect((await added(store))[0]).toMatchObject({ versionNumber: 1, text: [] });
  });

  it("are saved all the same when the networks can't be fetched", async () => {
    await scanned(RECEIPT);
    reader.prepare.mockRejectedValue(new TypeError("Failed to fetch"));
    const { store, save } = await pick(scan(), { readText: true });
    await save();
    await waitFor(async () => expect(await added(store)).toHaveLength(1));
    expect(await screen.findByText(/The text reader couldn’t be downloaded/)).toBeTruthy();
  });

  it("need no question and no networks when the file has text", async () => {
    const { openDocument } = await vi.importActual<typeof documents>("../src/lib/read/document.ts");
    vi.mocked(documents.openDocument).mockImplementation(openDocument);
    const { store, save } = await pick(pdfFile("r.pdf", samplePdf(RECEIPT)));
    await save();
    await waitFor(async () => expect(await added(store)).toHaveLength(1));
    expect((await added(store))[0]).toMatchObject({ type: "receipt", versionNumber: 1 });
    expect(reader.prepare).not.toHaveBeenCalled();
  });
});

describe("a document whose pages are pictures", () => {
  it("can be read on its page", async () => {
    await scanned(["Passport No.: X1234567", "Surname: EXAMPLE", "Date of expiry: 2031-05-01"]);
    const store = new MemoryStore();
    const first = await pickInto(store);
    renderApp(paths.doc(first.id), { store });
    const user = userEvent.setup();
    expect(await screen.findByText(/search doesn’t find what they say/)).toBeTruthy();
    await user.click(await screen.findByRole("button", { name: "Recognize text" }));
    await user.click(await screen.findByRole("button", { name: "Download and read" }));
    await waitFor(async () => expect((await added(store))[0]!.versionNumber).toBe(2));
    expect((await added(store))[0]!.text[0]!.text).toContain("X1234567");
    await waitFor(() => expect(screen.queryByText(/search doesn’t find what they say/)).toBeNull());
    // It went by the name of its file, and nobody had filed it.
    expect((await added(store))[0]).toMatchObject({ type: "passport", title: expect.stringMatching(/passport/i) });
    await user.click(await screen.findByRole("button", { name: /^Move to / }));
    await waitFor(async () => expect((await added(store))[0]!.folderId).not.toBe(first.folderId));
  });

  /** A scan that was saved without its text. */
  async function pickInto(store: MemoryStore): Promise<LocalDocRecord> {
    const user = userEvent.setup();
    const app = renderApp("/documents", { store, prefs: { readText: false } });
    const [open] = await screen.findAllByRole("button", { name: "Upload" });
    await user.click(open!);
    await user.upload(await screen.findByTestId("upload-input"), [scan()]);
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(async () => expect(await added(store)).toHaveLength(1));
    app.unmount();
    return (await added(store))[0]!;
  }
});

describe("the networks in the settings", () => {
  it("can be fetched ahead and removed again", async () => {
    renderApp("/settings/storage");
    const user = userEvent.setup();
    const row = (await screen.findByText("Text recognition")).closest<HTMLElement>(".fs-row")!;
    expect(row.textContent).toMatch(/Not downloaded · 2\d(\.\d)?\sMB/);
    await user.click(within(row).getByRole("button", { name: "Download: Text recognition" }));
    await waitFor(() => expect(row.textContent).toMatch(/also offline/));
    await user.click(within(row).getByRole("button", { name: "Remove: Text recognition" }));
    await waitFor(() => expect(row.textContent).toMatch(/Not downloaded/));
    expect(reader.forget).toHaveBeenCalledTimes(1);
  });
});

describe("text behind pictures", () => {
  const box = (word: { box: readonly number[] }) => word.box.map((v) => Math.round(v * 100) / 100);

  it("lies where it stands on the page, also when that lies on its side", async () => {
    const page = await written(["Top of the page"]);
    const upright = (await extractText(await photoPdf([picture(page)], "t")))[0]!;
    const word = upright.words.find((w) => w.text === "Top")!;
    // The same picture, lying: a quarter turn clockwise brings it upright.
    const turned = (await extractText(await photoPdf([{ ...picture({ ...page, rotation: 90 }), width: 1754, height: 1240 }], "t")))[0]!;
    const [x0, y0, x1, y1] = word.box;
    expect(box(turned.words.find((w) => w.text === "Top")!)).toEqual(box({ box: [y0, 1 - x1, y1, 1 - x0] }));
  });

  it("goes only behind the pages that were read", async () => {
    const page = await written(["Second page"]);
    const pdf = jpegPagesToPdf([picture(), picture()], "Scan");
    const out = await searchablePdf(pdf, 2, new Map([[2, page]]));
    expect((await getPdfInfo(out)).pageCount).toBe(2);
    const text = await extractText(out);
    expect(text.find((p) => p.page === 1)?.text ?? "").toBe("");
    expect(text.find((p) => p.page === 2)!.text).toContain("Second");
  });

  it("does not break a signature", () => {
    const bytes = (s: string) => new TextEncoder().encode(s);
    expect(isSigned(bytes("%PDF-1.7 /Type /Sig /ByteRange [0 10 20 30]"))).toBe(true);
    expect(isSigned(bytes("%PDF-1.7 /Byte /ByteRang"))).toBe(false);
  });
});

describe("what a photo says about itself", () => {
  it("turns it upright when all its text agrees", async () => {
    const page = await written(["A line that is long enough to tell"]);
    const lying = { ...page, rotation: 90 as const, confidence: 0.9 };
    expect(turnOf([lying])).toBe(90);
    expect(turnOf([lying, { ...lying, rotation: 0 as const }])).toBe(0);
    expect(turnOf([{ ...lying, confidence: 0.4 }])).toBe(0);
    expect(turnOf([undefined])).toBe(0);
  });

  it("keeps the name of the file when it says nothing", async () => {
    const o = { locale: "en" as const, region: "intl-us" as const, title: "IMG 2041" };
    expect(await understand([], null, o)).toMatchObject({ title: "IMG 2041", type: "other", needsReview: false });
    expect(await understand([{ page: 1, text: "hello there", lines: [] }], null, o)).toMatchObject({ title: "IMG 2041", type: "other" });
  });
});
