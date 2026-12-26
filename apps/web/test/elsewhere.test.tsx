import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { DocumentDetail, DocumentSummary, Folder } from "@freedomscan/schema";
import { App } from "../src/app/App.tsx";
import enMessages from "../src/i18n/locales/en/index.ts";
import { localConfig, samplePdf } from "./helpers.tsx";
import { fakeServer, signedIn } from "./server.ts";

const inbox: Folder = { id: "f-inbox", libraryId: "lib-me", parentId: null, name: "Inbox", path: "/Inbox", sensitive: false, systemKey: "inbox" };
const paper = (title: string, versionNumber = 1): DocumentDetail => ({
  id: "d1",
  libraryId: "lib-me",
  title,
  type: "other",
  folderId: "f-inbox",
  folderPath: "/Inbox",
  tags: [],
  pageCount: 1,
  sizeBytes: 1000,
  documentDate: null,
  capturedAt: "2026-12-20T10:00:00.000Z",
  updatedAt: "2026-12-20T10:00:00.000Z",
  needsReview: false,
  sensitivity: "normal",
  versionNumber,
  trashedAt: null,
  fields: [],
  versions: [],
  reminders: [],
  aiAccess: [],
}) as unknown as DocumentDetail;
const list = (...items: DocumentSummary[]) => ({ items, nextCursor: null });
const open = (path: string, server: ReturnType<typeof fakeServer>) =>
  render(<App initialEntries={[path]} config={localConfig} locale="en" messages={enMessages} initialPrefs={{ onboarded: true }} initialSession={signedIn} fetchImpl={server.fetchImpl} />);
/** Somebody comes back to the page after `ms` elsewhere. */
function comeBack(ms: number) {
  const now = Date.now() + ms;
  vi.spyOn(Date, "now").mockReturnValue(now);
  fireEvent.focus(window);
}

afterEach(() => vi.restoreAllMocks());

describe("a library that changes elsewhere", () => {
  it("is looked at again when somebody comes back to the page", async () => {
    const server = fakeServer({ "GET /v1/folders": [inbox], "GET /v1/documents": list(paper("Receipt - Lin")) });
    open("/documents", server);
    expect(await screen.findByRole("button", { name: "More: Receipt - Lin" })).toBeTruthy();
    server.answers["GET /v1/documents"] = list(paper("Bookshop receipt"));
    const before = server.calls.length;
    comeBack(2_000);
    expect(server.calls.length).toBe(before); // only a glance at another window
    comeBack(60_000);
    expect(await screen.findByRole("button", { name: "More: Bookshop receipt" })).toBeTruthy();
  });

  it("stays as it was when the server is away", async () => {
    const server = fakeServer({ "GET /v1/folders": [inbox], "GET /v1/documents": list(paper("Receipt - Lin")) });
    open("/documents", server);
    await screen.findByRole("button", { name: "More: Receipt - Lin" });
    for (const route of Object.keys(server.answers)) server.answers[route] = () => new TypeError("fetch failed");
    const before = server.of("GET /v1/me").length;
    comeBack(60_000);
    await waitFor(() => expect(server.of("GET /v1/me").length).toBe(before + 1));
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.getByRole("button", { name: "More: Receipt - Lin" })).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("doesn't fetch the pages of an open document again as long as they are the same", async () => {
    const pdf = samplePdf();
    const server = fakeServer({
      "GET /v1/folders": [inbox],
      "GET /v1/documents/d1": paper("Receipt - Lin"),
      "GET /v1/documents/d1/file": { url: "https://docs.example.org/v1/files/abc", expiresAt: "2099-01-01T00:00:00.000Z" },
      "GET /v1/files/abc": () => new Response(pdf as BlobPart, { headers: { "content-type": "application/pdf" } }),
      "GET /v1/documents/d1/text": { pages: [] },
    });
    open("/d/d1", server);
    await waitFor(() => expect(server.of("GET /v1/files/abc").length).toBe(1));
    server.answers["GET /v1/documents/d1"] = paper("Bookshop receipt");
    comeBack(60_000);
    expect((await screen.findAllByText("Bookshop receipt")).length).toBeGreaterThan(0);
    expect(server.of("GET /v1/files/abc").length).toBe(1);
    server.answers["GET /v1/documents/d1"] = paper("Bookshop receipt", 2);
    comeBack(120_000);
    await waitFor(() => expect(server.of("GET /v1/files/abc").length).toBe(2));
  });
});
