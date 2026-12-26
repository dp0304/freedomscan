import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DocPage } from "@freedomscan/ocr";
import { embedDocumentMeta, extractText, readDocumentMeta } from "@freedomscan/pdf";
import { DOCUMENT_SCHEMA_VERSION, DocumentMeta, type DocumentDetail, type Folder } from "@freedomscan/schema";
import { ApiClient } from "../src/api/client.ts";
import { App } from "../src/app/App.tsx";
import type { Prefs } from "../src/app/prefs.ts";
import { ApiDataSource } from "../src/data/api-source.ts";
import { MemoryStore } from "../src/data/store.ts";
import { type Background, readReceived } from "../src/features/upload/received.ts";
import { keepReading } from "../src/features/upload/recognize.ts";
import enMessages from "../src/i18n/locales/en/index.ts";
import { jpegPagesToPdf } from "../src/lib/jpegPdf.ts";
import * as documents from "../src/lib/read/document.ts";
import { netState, type NetState } from "../src/lib/read/netState.ts";
import { localConfig, samplePdf } from "./helpers.tsx";
import { fakeServer, Refused, signedIn } from "./server.ts";

/** Papers that others sent by link as pictures: the server marks them, and a browser with the text reader reads them. */

/** null: this browser hasn't looked yet whether it has the reader. */
const reader = vi.hoisted(() => ({ kind: "stored" as "none" | "missing" | "stored" | null, prepare: vi.fn(), listeners: new Set<() => void>() }));
vi.mock("../src/lib/read/reader.ts", async () => {
  const { useSyncExternalStore } = await import("react");
  const states = { none: { kind: "none" }, missing: { kind: "missing", bytes: 29_438_547 }, stored: { kind: "stored", bytes: 29_438_547 } };
  return {
    readerState: async () => states[reader.kind!],
    useReaderState: () =>
      useSyncExternalStore(
        (l) => (reader.listeners.add(l), () => void reader.listeners.delete(l)),
        () => reader.kind && states[reader.kind],
      ),
    prepareReader: async (opts: unknown) => {
      await reader.prepare(opts);
      reader.kind = "stored";
      for (const l of reader.listeners) l();
    },
  };
});
vi.mock("../src/lib/read/document.ts", async (original) => ({ ...(await original<typeof documents>()), openDocument: vi.fn() }));

/** 1 × 1 pixel. */
const JPEG = Uint8Array.from(
  atob("/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAAA//EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AR//Z"),
  (c) => c.charCodeAt(0),
);
const PAY = ["Example Bakery LLC", "Pay stub", "Employee: Jane Doe", "Pay period: 12/01/2026 - 12/15/2026", "Pay date: 12/18/2026", "Gross pay: $2,150.00", "Net pay: $1,702.35"];

/** What a reader makes of a page with these lines. */
async function written(lines: string[]): Promise<DocPage> {
  const { openDocument } = await vi.importActual<typeof documents>("../src/lib/read/document.ts");
  const doc = await openDocument(samplePdf(lines));
  await doc.close();
  return doc.document.pages[0]!;
}

/** All pages are pictures, and reading them gives `lines`. `gate`: how long that takes. */
async function pictures(lines: string[], { gate = Promise.resolve(), lacks = null }: { gate?: Promise<unknown>; lacks?: documents.OpenDocument["lacks"] } = {}) {
  const page = await written(lines.length ? lines : ["x"]);
  const blank: DocPage = { ...page, lines: [], blocks: [] };
  vi.mocked(documents.openDocument).mockImplementation(async () => {
    const doc = {
      document: { schemaVersion: 1, pages: [blank] },
      unread: [1],
      read: new Map<number, DocPage>(),
      lacks: null as documents.OpenDocument["lacks"],
      async readRest({ signal }: { signal: AbortSignal }) {
        await Promise.race([gate, new Promise((_, stop) => signal.addEventListener("abort", () => stop(signal.reason as Error)))]);
        if (lines.length) {
          doc.read.set(1, page);
          doc.document = { schemaVersion: 1, pages: [page] };
        }
        doc.lacks = lacks;
      },
      close: async () => undefined,
    };
    return doc as unknown as documents.OpenDocument;
  });
}

const folder = (id: string, name: string, more: Partial<Folder> = {}): Folder => ({ id, libraryId: "lib-me", parentId: null, name, path: name, sensitive: false, ...more }) as Folder;
const FOLDERS = [folder("in", "Inbox", { systemKey: "inbox" }), folder("jane", "Jane Doe"), folder("theirs", "Lent to me", { readOnly: true })];

let count = 0;
const paper = (over: Partial<DocumentDetail> = {}): DocumentDetail => ({
  id: `01JH00000000000000000000${String(++count).padStart(2, "0")}`,
  libraryId: "lib-me",
  folderId: "jane",
  folderPath: "Jane Doe",
  title: "Pay slip - Jane Doe",
  type: "other",
  documentDate: null,
  capturedAt: `2026-12-24T10:00:${String(count).padStart(2, "0")}.000Z`,
  pages: 1,
  sensitivity: "normal",
  tags: [],
  needsReview: false,
  needsReading: true,
  syncState: "synced",
  versionNumber: 1,
  fields: [],
  versions: [],
  reminders: [],
  aiAccess: [],
  source: { kind: "inbox_link", originalFileName: "IMG_2041.jpg" },
  ...over,
});

const papersOf = (d: DocumentDetail) =>
  DocumentMeta.parse({
    schema: DOCUMENT_SCHEMA_VERSION,
    region: "intl-us",
    id: d.id,
    title: d.title,
    type: d.type,
    documentDate: d.documentDate,
    capturedAt: d.capturedAt,
    source: d.source,
    folder: d.folderPath,
    sensitivity: d.sensitivity,
    pages: d.pages,
    fields: d.fields,
    version: { number: d.versionNumber, author: { kind: "inbox", name: "Jane Doe" }, createdAt: d.capturedAt },
  });

/** A server with these documents. Each file carries the papers of its document, as on a real one. */
async function serverWith(docs: DocumentDetail[], pdf = jpegPagesToPdf([{ bytes: JPEG, width: 1240, height: 1754, dpi: 150 }], "")) {
  const now = new Map(docs.map((d) => [d.id, d]));
  const files = new Map<string, Uint8Array>();
  for (const d of docs) files.set(d.id, await embedDocumentMeta(pdf, papersOf(d)));
  const server = fakeServer({
    "GET /v1/folders": FOLDERS,
    "GET /v1/documents": () => ({ items: [...now.values()], nextCursor: null }),
    ...Object.fromEntries(
      docs.flatMap(({ id }) => [
        [`GET /v1/documents/${id}`, () => now.get(id)],
        [`GET /v1/documents/${id}/file`, { url: `/v1/files/${id}` }],
        [`GET /v1/files/${id}`, () => new Response(files.get(id) as BlobPart, { headers: { "content-type": "application/pdf" } })],
        [
          `POST /v1/documents/${id}/versions`,
          async ({ body }: { body: unknown }) => {
            const bytes = new Uint8Array(await ((body as FormData).get("file") as Blob).arrayBuffer());
            const { type, fields, documentDate, title } = (await readDocumentMeta(bytes))!;
            const { needsReading: _read, ...d } = now.get(id)!;
            files.set(id, bytes);
            now.set(id, { ...d, type, fields, documentDate: documentDate ?? null, title, versionNumber: d.versionNumber + 1 });
            return now.get(id);
          },
        ],
        [
          `PATCH /v1/documents/${id}`,
          ({ body }: { body: unknown }) => {
            const { needsReading, ...patch } = body as Partial<DocumentDetail>;
            const { needsReading: was, ...d } = now.get(id)!;
            now.set(id, { ...d, ...patch, ...(was && needsReading !== false ? { needsReading: was } : {}) });
            return now.get(id);
          },
        ],
      ]),
    ),
  });
  const writes = (id: string) => server.calls.filter((c) => c.url.pathname.startsWith(`/v1/documents/${id}`) && !c.route.startsWith("GET")).map((c) => c.route.replace(id, ":id"));
  return { ...server, now: (id: string) => now.get(id)!, file: (id: string) => files.get(id)!, writes };
}
type Server = Awaited<ReturnType<typeof serverWith>>;

const running: AbortController[] = [];
/** The reader at work in the background, without the app around it. */
function work(server: Server, over: Partial<Background> = {}) {
  const stop = new AbortController();
  running.push(stop);
  const data = new ApiDataSource(new ApiClient({ baseUrl: "https://docs.example.org", fetch: server.fetchImpl }));
  const done = readReceived({ data, locale: "en", region: "intl-us", reason: "Text recognized", at: () => "/", soon: true, signal: stop.signal, ...over }).catch(() => undefined);
  return { data, stop: () => (stop.abort(), done) };
}
const opened = (server: Server, id: string) => server.of(`GET /v1/documents/${id}/file`).length;
/** Long enough for it to do something it should not do. */
const aWhile = () => new Promise((go) => setTimeout(go, 150));
const tries = () => JSON.parse(localStorage.getItem("fs.received") ?? "{}") as Record<string, { times: number; at: number }>;

function visit(path: string, server: Server, prefs: Partial<Prefs> = {}) {
  return render(<App initialEntries={[path]} config={localConfig} locale="en" messages={enMessages} store={new MemoryStore()} initialPrefs={{ onboarded: true, ...prefs }} initialSession={signedIn} fetchImpl={server.fetchImpl} />);
}

beforeEach(() => {
  reader.kind = "stored";
  reader.prepare.mockReset();
  vi.mocked(documents.openDocument).mockReset();
});
afterEach(() => {
  for (const r of running.splice(0)) r.abort();
});

describe("a paper that came by link as a picture", () => {
  it("is read in the background: one version with its text, its kind and what stands on it", async () => {
    await pictures(PAY);
    const doc = paper();
    const server = await serverWith([doc]);
    work(server);
    await vi.waitFor(() => expect(server.now(doc.id).needsReading).toBeUndefined());
    expect(server.writes(doc.id)).toEqual(["POST /v1/documents/:id/versions"]);
    const body = server.of(`POST /v1/documents/${doc.id}/versions`)[0]!.body as FormData;
    expect(body.get("reason")).toBe("Text recognized");
    expect(body.get("basedOn")).toBe("1");
    expect(JSON.parse(await (body.get("text") as Blob).text())[0].text).toContain("Net pay");
    // The name says what was asked for, and from whom it came.
    expect(server.now(doc.id)).toMatchObject({ type: "pay_stub", title: "Pay slip - Jane Doe", documentDate: "2026-12-18" });
    expect(server.now(doc.id).fields.find((f) => f.key === "netPay")?.value).toBe(1702.35);
    expect((await extractText(server.file(doc.id)))[0]!.text).toContain("Bakery");
  });

  it("without anything on it is done with a word to the server", async () => {
    await pictures([]);
    const doc = paper();
    const server = await serverWith([doc]);
    work(server);
    await vi.waitFor(() => expect(server.writes(doc.id)).toEqual(["PATCH /v1/documents/:id"]));
    expect(server.of(`PATCH /v1/documents/${doc.id}`)[0]!.body).toEqual({ needsReading: false });
  });

  it("in a script whose reader isn't here waits for that one, and is read once until then", async () => {
    await pictures([], { lacks: { script: "kore", pages: 1 } });
    const doc = paper();
    const server = await serverWith([doc]);
    work(server);
    await vi.waitFor(() => expect(tries()[`${doc.id}@1`]?.times).toBe(2));
    await aWhile();
    expect(server.writes(doc.id)).toEqual([]);
    expect(opened(server, doc.id)).toBe(1);
  });

  it("is left alone while its page is open, in a folder one may only look at, or when it is a long one", async () => {
    await pictures(PAY);
    const [open, theirs, long, short] = [paper(), paper({ folderId: "theirs" }), paper({ pages: 60 }), paper({ pages: 3 })];
    const server = await serverWith([open!, theirs!, long!, short!]);
    work(server, { at: () => `/tools/sign?doc=${open!.id}` });
    await vi.waitFor(() => expect(server.now(short!.id).needsReading).toBeUndefined());
    await aWhile();
    for (const d of [open!, theirs!, long!]) expect(opened(server, d.id)).toBe(0);
  });

  it("is not begun again and again when that ends badly, nor while another tab is at it", async () => {
    await pictures(PAY);
    const [crashed, elsewhere, onceMore] = [paper(), paper(), paper()];
    const server = await serverWith([crashed!, elsewhere!, onceMore!]);
    const ago = (min: number) => Date.now() - min * 60_000;
    localStorage.setItem("fs.received", JSON.stringify({ [`${crashed!.id}@1`]: { times: 2, at: ago(600) }, [`${elsewhere!.id}@1`]: { times: 1, at: ago(1) }, [`${onceMore!.id}@1`]: { times: 1, at: ago(20) } }));
    work(server);
    await vi.waitFor(() => expect(server.now(onceMore!.id).needsReading).toBeUndefined());
    await aWhile();
    expect(opened(server, crashed!.id) + opened(server, elsewhere!.id)).toBe(0);
  });

  it("counts as tried from the moment it is opened, but not when the page is closed, or the server is away", async () => {
    await pictures(PAY, { gate: new Promise(() => undefined) });
    const doc = paper();
    const server = await serverWith([doc]);
    const { stop } = work(server);
    const name = `${doc.id}@1`;
    await vi.waitFor(() => expect(documents.openDocument).toHaveBeenCalled());
    expect(tries()[name]!.times).toBe(1);
    window.dispatchEvent(new Event("pagehide"));
    expect(tries()[name]!.times).toBe(0);
    await stop();
    expect(tries()[name]).toEqual({ times: 0, at: 0 });

    await pictures(PAY);
    server.answers[`POST /v1/documents/${doc.id}/versions`] = () => new Refused(503, "internal");
    work(server);
    await vi.waitFor(() => expect(server.of(`POST /v1/documents/${doc.id}/versions`)).toHaveLength(1));
    await vi.waitFor(() => expect(tries()[name]).toMatchObject({ times: 0, at: expect.any(Number) }));
    expect(server.now(doc.id).needsReading).toBe(true);
  });
});

describe("what was read on a document of a server", () => {
  /** "Recognize text" on its page, or what a phone has sent. */
  async function recognize(doc: DocumentDetail) {
    const { openDocument } = await vi.importActual<typeof documents>("../src/lib/read/document.ts");
    const server = await serverWith([doc], samplePdf(PAY));
    const data = new ApiDataSource(new ApiClient({ baseUrl: "https://docs.example.org", fetch: server.fetchImpl }));
    const bytes = await data.getDocumentFile(doc.id);
    const open = await openDocument(bytes);
    // Every file from there is called what its document is called.
    expect(open.title).toBe(doc.title);
    await keepReading(data, doc, bytes, open, { locale: "en", region: "intl-us", reason: "Text recognized" });
    await open.close();
    expect(server.writes(doc.id)).toEqual(["POST /v1/documents/:id/versions"]);
    return server.now(doc.id);
  }
  const source = { kind: "upload" as const, originalFileName: "scan_001.pdf" };

  it("doesn't take the name away that somebody gave it", async () => {
    expect(await recognize(paper({ title: "Grandma’s first job", source, needsReading: false }))).toMatchObject({ title: "Grandma’s first job", type: "pay_stub" });
  });
  it("names it when it still goes by that of its file", async () => {
    expect(await recognize(paper({ title: "scan 001", source, needsReading: false }))).toMatchObject({ title: expect.stringMatching(/^2026-12-18 .*Bakery/), type: "pay_stub" });
  });
  it("fills in what is missing where the kind is known, and leaves the day that is there", async () => {
    const after = await recognize(paper({ title: "Pay slip", type: "pay_stub", documentDate: "2026-12-20", source, needsReading: false }));
    expect(after).toMatchObject({ title: "Pay slip", type: "pay_stub", documentDate: "2026-12-20" });
    expect(after.fields.find((f) => f.key === "netPay")?.value).toBe(1702.35);
  });
});

describe("in the library", () => {
  it("the card says that it is being read, and then what it is", async () => {
    let go!: () => void;
    await pictures(PAY, { gate: new Promise<void>((done) => (go = done)) });
    const doc = paper();
    const server = await serverWith([doc, paper({ title: "Old letter", needsReading: false })]);
    reader.kind = "missing";
    visit("/documents", server);
    const card = (await screen.findByRole("button", { name: /^Pay slip - Jane Doe/ })).closest("article") ?? (await screen.findByText("Pay slip - Jane Doe")).closest("li")!;
    expect(screen.getByText("1 paper you received is a picture")).toBeTruthy();
    // Fetched somewhere else: nobody has to press anything here.
    act(() => {
      reader.kind = "stored";
      for (const l of reader.listeners) l();
    });
    await within(card as HTMLElement).findByText("Reading the text");
    expect(screen.queryByText("1 paper you received is a picture")).toBeNull();
    expect(screen.getAllByText("Reading the text")).toHaveLength(1);
    go();
    await waitFor(() => expect(server.now(doc.id).type).toBe("pay_stub"));
    await waitFor(() => expect(screen.queryByText("Reading the text")).toBeNull());
  });

  it("the reader is offered above the list, fetched once, and the rest goes by itself", async () => {
    const user = userEvent.setup();
    await pictures(PAY);
    const docs = [paper(), paper()];
    const server = await serverWith(docs);
    reader.kind = "missing";
    let fetched!: () => void;
    reader.prepare.mockImplementation(({ onProgress }: { onProgress: (done: number) => void }) => (onProgress(0.4), new Promise<void>((done) => (fetched = done))));
    visit("/documents?folder=jane", server);
    expect(await screen.findByRole("group", { name: "2 papers you received are pictures" })).toBeTruthy();
    expect(screen.getByText(/one-time download of 2\d(\.\d)?\sMB/)).toBeTruthy();
    expect(server.calls.some((c) => c.route.endsWith("/file"))).toBe(false);
    await user.click(screen.getByRole("button", { name: "Download and read" }));
    expect(await screen.findByText("40%")).toBeTruthy();
    // Whoever looks at something else meanwhile doesn't end the download.
    await user.click(screen.getByRole("link", { name: "Trash" }));
    await waitFor(() => expect(screen.queryByText("40%")).toBeNull());
    fetched();
    for (const d of docs) await waitFor(() => expect(server.now(d.id).type).toBe("pay_stub"));
    expect(reader.prepare).toHaveBeenCalledTimes(1);
    expect(JSON.parse(localStorage.getItem("fs.prefs")!).readText).toBe(true);
  });

  it("the papers come together with the offer above them, not before it: it would push them down", async () => {
    const server = await serverWith([paper()]);
    reader.kind = null;
    const { unmount } = visit("/documents", server);
    await waitFor(() => expect(server.of("GET /v1/documents")).not.toHaveLength(0));
    await aWhile();
    expect(screen.queryByText("Pay slip - Jane Doe")).toBeNull();
    act(() => {
      reader.kind = "missing";
      for (const l of reader.listeners) l();
    });
    expect(screen.getByText("Pay slip - Jane Doe")).toBeTruthy();
    expect(screen.getByRole("group", { name: "1 paper you received is a picture" })).toBeTruthy();
    unmount();
    // Where nothing is to be offered, nothing waits.
    reader.kind = null;
    visit("/documents", await serverWith([paper({ title: "Old letter", needsReading: false })]));
    expect(await screen.findByText("Old letter")).toBeTruthy();
  });

  it("a browser whose storage can't be looked through is one without a reader", async () => {
    const state = netState(() => Promise.reject(new DOMException("Internal error.", "UnknownError")));
    expect(await state.get()).toEqual({ kind: "none" });
    // The list waits for the answer, so there is one in time, and a better one later.
    vi.useFakeTimers();
    try {
      let answer!: (state: NetState) => void;
      const slow = netState(() => new Promise((go) => (answer = go)));
      const first = slow.get();
      await vi.advanceTimersByTimeAsync(3_000);
      expect(await first).toEqual({ kind: "none" });
      answer({ kind: "missing", bytes: 29 });
      await vi.advanceTimersByTimeAsync(0);
      expect(await slow.get()).toEqual({ kind: "missing", bytes: 29 });
      // What was fetched meanwhile is newer than what an old look finds.
      const busy = netState(() => new Promise((go) => (answer = go)));
      const asked = busy.get();
      busy.set({ kind: "stored", bytes: 29 });
      answer({ kind: "missing", bytes: 29 });
      expect(await asked).toEqual({ kind: "stored", bytes: 29 });
    } finally {
      vi.useRealTimers();
    }
  });

  it("nobody is asked again after “Not now”, and nothing is read", async () => {
    const user = userEvent.setup();
    const doc = paper();
    const server = await serverWith([doc]);
    reader.kind = "missing";
    const { unmount } = visit("/documents", server);
    const notice = await screen.findByRole("group", { name: "1 paper you received is a picture" });
    await user.click(within(notice).getByRole("button", { name: "Not now" }));
    expect(screen.queryByRole("group", { name: "1 paper you received is a picture" })).toBeNull();
    expect(JSON.parse(localStorage.getItem("fs.prefs")!).readText).toBe(false);
    unmount();
    visit("/documents", server, { readText: false });
    await screen.findByText("Pay slip - Jane Doe");
    await aWhile();
    expect(screen.queryByRole("button", { name: "Download and read" })).toBeNull();
    expect(opened(server, doc.id)).toBe(0);
  });

  it("a download that fails says so, and is offered once more", async () => {
    const user = userEvent.setup();
    const server = await serverWith([paper()]);
    reader.kind = "missing";
    reader.prepare.mockRejectedValue(new TypeError("Failed to fetch"));
    visit("/documents", server);
    await user.click(await screen.findByRole("button", { name: "Download and read" }));
    expect(await screen.findByText(/The text reader couldn’t be downloaded/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Download and read" })).toBeTruthy();
  });
});
