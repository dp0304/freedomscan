import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DocumentSummary, Folder } from "@freedomscan/schema";
import { forgetPictures } from "../src/data/pictures.ts";
import { IdbStore } from "../src/data/store.ts";
import enMessages from "../src/i18n/locales/en/index.ts";
import { localConfig, samplePdf } from "./helpers.tsx";
import { fakeServer, Refused, signedIn } from "./server.ts";

const draw = vi.hoisted(() => vi.fn<(pdf: Uint8Array, width?: number) => Promise<Blob | null>>());
vi.mock("../src/lib/pdfjs.ts", async (original) => ({ ...(await original<object>()), renderThumbnail: draw }));

const inbox: Folder = { id: "f-inbox", libraryId: "lib-me", parentId: null, name: "Inbox", path: "Inbox", systemKey: "inbox", sensitive: false, shared: false };
const webp = new TextEncoder().encode("RIFF0000WEBPVP8 picture of a page");
const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 1, 2, 3]);

/** A server with these documents (`withPictures`: one that draws). */
function library(ids: string[], { withPictures = true } = {}) {
  const docs = ids.map((id, n): DocumentSummary => ({ id, libraryId: "lib-me", folderId: "f-inbox", folderPath: "Inbox", title: `Paper ${id}`, type: "other", documentDate: "2026-12-20", capturedAt: `2026-12-20T08:00:${String(59 - n).padStart(2, "0")}.000Z`, pages: 1, sensitivity: "normal", tags: [], needsReview: false, syncState: "synced", versionNumber: 1, ...(withPictures ? { thumbnailUrl: `/v1/documents/${id}/picture?v=1` } : {}), trashedAt: null }));
  const server = fakeServer({
    "GET /v1/folders": [inbox],
    "GET /v1/documents": () => ({ items: docs, nextCursor: null, total: docs.length }),
    ...Object.fromEntries(
      ids.flatMap((id) => [
        [`GET /v1/documents/${id}/picture`, () => new Response(webp, { headers: { "content-type": "image/webp" } })],
        [`GET /v1/documents/${id}/file`, { url: `https://docs.example.org/v1/files/${id}`, expiresAt: "2099-01-01T00:00:00.000Z" }],
        [`GET /v1/files/${id}`, () => new Response(samplePdf() as BlobPart, { headers: { "content-type": "application/pdf" } })],
      ]),
    ),
  });
  /** A new visit: of the last one nothing is left but what the browser stores. */
  const show = async () => {
    cleanup();
    vi.resetModules();
    const { App } = await import("../src/app/App.tsx");
    render(<App initialEntries={["/documents"]} config={localConfig} locale="en" messages={enMessages} initialSession={signedIn} initialPrefs={{ onboarded: true }} fetchImpl={server.fetchImpl} />);
  };
  const asked = (what: "picture" | "file") => server.calls.filter((c) => c.route.endsWith(`/${what}`)).map((c) => c.url.pathname.split("/")[3]);
  return { ...server, docs, show, asked };
}

const papers = () => document.querySelectorAll(".doc-thumb__paper img");

beforeEach(() => {
  draw.mockReset().mockResolvedValue(new Blob([jpeg]));
  // Everything is near, and a picture is there as soon as it has an address.
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      constructor(private readonly tell: (entries: { target: Element; isIntersecting: boolean; boundingClientRect: { height: number } }[]) => void) {}
      observe(target: Element) {
        queueMicrotask(() => this.tell([{ target, isIntersecting: true, boundingClientRect: { height: 200 } }]));
      }
      unobserve() {}
      disconnect() {}
    },
  );
  vi.stubGlobal(
    "Image",
    class {
      naturalWidth = 400;
      naturalHeight = 518;
      onload: (() => void) | null = null;
      set src(_: string) {
        queueMicrotask(() => this.onload?.());
      }
    },
  );
});
afterEach(async () => {
  await forgetPictures();
  vi.unstubAllGlobals();
});

describe("the small pictures of a library on a server", () => {
  it("come from the server, not from the PDFs, and are there at the next visit", async () => {
    const { show, asked, calls } = library(["a1", "a2"]);
    await show();
    await waitFor(() => expect(papers()).toHaveLength(2));
    expect(asked("picture").sort()).toEqual(["a1", "a2"]);
    expect(asked("file")).toEqual([]);
    expect(calls.find((c) => c.route.endsWith("/a1/picture"))!.token).toBe("fss_test");

    const later = library(["a1", "a2"]);
    later.docs[1]!.thumbnailUrl = "/v1/documents/a2/picture?v=2"; // another page meanwhile
    await later.show();
    await waitFor(() => expect(papers()).toHaveLength(2));
    expect(later.asked("picture")).toEqual(["a2"]);
  });

  it("are drawn here when the server can't or is an older one, once", async () => {
    const { answers, show, asked } = library(["b1"]);
    answers["GET /v1/documents/b1/picture"] = () => new Refused(404, "not_found");
    await show();
    await waitFor(() => expect(papers()).toHaveLength(1));
    expect([asked("picture"), asked("file"), draw.mock.calls.length]).toEqual([["b1"], ["b1"], 1]);

    const old = library(["b2"], { withPictures: false });
    await old.show();
    await waitFor(() => expect(papers()).toHaveLength(1));
    expect([old.asked("picture"), old.asked("file"), draw.mock.calls.length]).toEqual([[], ["b2"], 2]);
    const kept = await new IdbStore("freedomscan-pictures").get<{ bytes: Uint8Array }>("thumbnails", "b2");
    expect([...kept!.bytes]).toEqual([...jpeg]);
  });

  it("a file that opens only with a password is not fetched again to find that out; one that didn't arrive is", async () => {
    const stored = async (id: string) => (await new IdbStore("freedomscan-pictures").get<{ bytes: Uint8Array | null }>("thumbnails", id))?.bytes;
    const { answers, show, asked } = library(["c1", "c2"]);
    for (const id of ["c1", "c2"]) answers[`GET /v1/documents/${id}/picture`] = () => new Refused(404, "not_found");
    answers["GET /v1/files/c2"] = () => new Response("", { status: 503 });
    draw.mockRejectedValue(Object.assign(new Error("No password given"), { name: "PasswordException" }));
    await show();
    await waitFor(() => expect(asked("file").sort()).toEqual(["c1", "c2"]));
    await waitFor(async () => expect(await stored("c1")).toBeNull());
    expect(await stored("c2")).toBeUndefined();
    expect(papers()).toHaveLength(0);
  });

  it("leave some connections to whoever opens a document", async () => {
    const ids = Array.from({ length: 12 }, (_, n) => `d${n}`);
    const { answers, show } = library(ids);
    let open = 0;
    let most = 0;
    for (const id of ids) {
      answers[`GET /v1/documents/${id}/picture`] = async () => {
        most = Math.max(most, ++open);
        await new Promise((r) => setTimeout(r, 5));
        open--;
        return new Response(webp, { headers: { "content-type": "image/webp" } });
      };
    }
    await show();
    await waitFor(() => expect(papers()).toHaveLength(12));
    expect(most).toBe(3);
  });

  it("go when somebody signs out, also one that was still on its way, and when the document has gone", async () => {
    const store = new IdbStore("freedomscan-pictures");
    await store.put("thumbnails", "gone", { name: "x", bytes: webp });
    const { answers, show } = library(["e1", "e2"]);
    let arrive!: () => void;
    const late = new Promise<void>((r) => (arrive = r));
    answers["GET /v1/documents/e2/picture"] = async () => (await late, new Response(webp, { headers: { "content-type": "image/webp" } }));
    await show();
    await waitFor(async () => expect(await store.keys("thumbnails")).toEqual(["e1"]));

    fireEvent.click(screen.getAllByRole("link", { name: "Settings" })[0]!);
    fireEvent.click((await screen.findAllByRole("link", { name: /^Account/ }))[0]!);
    fireEvent.click(await screen.findByRole("button", { name: "Sign out" }));
    await waitFor(async () => expect(await store.keys("thumbnails")).toEqual([]));
    await act(async () => {
      arrive();
      await new Promise((r) => setTimeout(r, 20));
    });
    expect(await store.keys("thumbnails")).toEqual([]);
  });
});
