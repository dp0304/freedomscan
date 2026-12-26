import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { DocumentSummary, Folder, SearchHit } from "@freedomscan/schema";
import { App } from "../src/app/App.tsx";
import { AT_ONCE } from "../src/components/LongList.tsx";
import enMessages from "../src/i18n/locales/en/index.ts";
import { localConfig } from "./helpers.tsx";
import { fakeServer, signedIn, type Call } from "./server.ts";

const inbox: Folder = { id: "f-inbox", libraryId: "lib-me", parentId: null, name: "Inbox", path: "Inbox", systemKey: "inbox", sensitive: false, shared: false };
const doc = (n: number): DocumentSummary => {
  const day = new Date(Date.UTC(2026, 11, 20) - Math.floor(n / 10) * 86_400_000).toISOString();
  return { id: `d${n}`, libraryId: "lib-me", folderId: "f-inbox", folderPath: "Inbox", title: `Paper ${n}`, type: "other", documentDate: day.slice(0, 10), capturedAt: `${day.slice(0, 11)}${String(23 - (n % 10)).padStart(2, "0")}:00:00.000Z`, pages: 1, sensitivity: n % 4 ? "normal" : "sensitive", tags: [], needsReview: n % 100 === 0, syncState: "synced", versionNumber: 1, sizeBytes: 1000, trashedAt: null };
};

/** A server with `count` documents; what it lists as a whole waits for `whole`, each change of many documents for `change`. */
function library(count: number, { whole = Promise.resolve(), change = () => Promise.resolve(), trashed = false }: { whole?: Promise<void>; change?: () => Promise<void>; trashed?: boolean } = {}) {
  const all = Array.from({ length: count }, (_, n) => doc(n));
  let [docs, trash] = trashed ? [[] as DocumentSummary[], all.map((d) => ({ ...d, trashedAt: new Date().toISOString() }))] : [all, [] as DocumentSummary[]];
  const server = fakeServer({
    "GET /v1/folders": [inbox],
    "GET /v1/documents/changes": () => ({ changed: [], gone: [], cursor: "c", total: docs.length, versions: docs.length }),
    "GET /v1/documents": async ({ url }: Call) => {
      const limit = Number(url.searchParams.get("limit"));
      if (limit > 200) await whole;
      const list = docs.filter((d) => (!url.searchParams.get("sensitivity") || d.sensitivity === url.searchParams.get("sensitivity")) && (!url.searchParams.get("needsReview") || d.needsReview));
      const from = Number(url.searchParams.get("cursor") ?? 0);
      return { items: list.slice(from, from + limit), nextCursor: from + limit < list.length ? String(from + limit) : null, ...(from ? {} : { total: list.length }) };
    },
    "GET /v1/trash": () => trash,
    "POST /v1/documents/batch": async ({ body }: Call) => {
      const { ids, action } = body as { ids: string[]; action: string };
      await change();
      const [here, gone] = [docs, trash].map((l) => l.filter((d) => ids.includes(d.id)));
      if (action === "delete") trash = [...here!, ...trash];
      if (action === "restore") docs = all.filter((d) => docs.includes(d) || gone!.some((g) => g.id === d.id));
      if (action === "delete") docs = docs.filter((d) => !ids.includes(d.id));
      else trash = trash.filter((d) => !ids.includes(d.id));
      return { ok: (action === "delete" ? here! : gone!).length, failed: [] };
    },
  });
  const show = (path: string) => render(<App initialEntries={[path]} config={localConfig} locale="en" messages={enMessages} initialSession={signedIn} initialPrefs={{ onboarded: true }} fetchImpl={server.fetchImpl} />);
  return { ...server, show };
}

const heading = (text: string) => waitFor(() => expect(document.querySelector(".topbar__title")?.textContent).toContain(text));

describe("two and a half thousand documents", () => {
  it("shows the first ones and how many there are before the rest is there, and draws only what can be seen", async () => {
    let arrive!: () => void;
    const { show, of } = library(2500, { whole: new Promise((r) => (arrive = r)) });
    show("/documents");
    await heading("2,500 documents");
    expect(await screen.findByRole("button", { name: "Paper 0" })).toBeTruthy();
    expect(document.querySelectorAll(".place")).toHaveLength(200);
    // The months above the last one are complete; how many the last one has nobody knows yet.
    expect([...document.querySelectorAll(".doc-group__title")].at(-1)!.querySelector(".doc-group__count")).toBeNull();
    // In the frame, too: the number is there at once.
    expect(screen.getAllByRole("link", { name: /^All documents/ })[0]!.textContent).toContain("2,500");
    arrive();
    await waitFor(() => expect(document.querySelectorAll(".place")).toHaveLength(2500));
    await heading("2,500 documents");
    expect(document.querySelectorAll(".place > *")).toHaveLength(AT_ONCE);
    expect([...document.querySelectorAll(".doc-group__title")].at(-1)!.querySelector(".doc-group__count")).toBeTruthy();
    // The frame, the page and the counts beside the folders share one list: it used to be five answers for each of them.
    expect(of("GET /v1/documents").filter((c) => c.url.searchParams.get("limit") === "1000")).toHaveLength(3);
    // A filter needs no server.
    const asked = of("GET /v1/documents").length;
    fireEvent.click(screen.getByRole("button", { name: "Sensitive" }));
    await heading("625 documents");
    expect(of("GET /v1/documents")).toHaveLength(asked);
  });

  it("chooses all of them at once, says how far it is, and brings all of them back", async () => {
    const waiting: (() => void)[] = [];
    let hold = true;
    const { show, calls } = library(1200, { change: () => (hold ? new Promise((go) => waiting.push(go)) : Promise.resolve()) });
    show("/documents");
    await waitFor(() => expect(document.querySelectorAll(".place")).toHaveLength(1200));
    fireEvent.click(screen.getByRole("checkbox", { name: "Select Paper 0" }));
    fireEvent.click(await screen.findByRole("button", { name: "Select all" }));
    expect(await screen.findByText("1,200 selected")).toBeTruthy();
    const bar = within(document.querySelector<HTMLElement>(".selection-bar")!);
    fireEvent.click(bar.getByRole("button", { name: "Move to Trash" }));
    // A hundred at a time: a small server at home takes seconds for them, and minutes for all. Until now nothing said that it is at it.
    expect((await bar.findByRole("progressbar", { name: "Progress" })).getAttribute("aria-valuenow")).toBe("0");
    expect(bar.getAllByRole("button").every((b) => (b as HTMLButtonElement).disabled)).toBe(true);
    waiting.shift()!();
    await waitFor(() => expect(bar.getByRole("progressbar").getAttribute("aria-valuenow")).toBe("100"));
    hold = false;
    for (const go of waiting) go();
    expect(await screen.findByText("No documents yet")).toBeTruthy();
    const asked = (action: string) => calls.filter((c) => c.route === "POST /v1/documents/batch" && (c.body as { action: string }).action === action);
    expect(asked("delete")).toHaveLength(12);

    // It used to ask for each of them at the same time. A browser refuses most of so many, and they stayed in the trash.
    hold = true;
    waiting.length = 0;
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    const says = (await screen.findByText("Putting 1,200 documents back as they were")).closest("li")!;
    expect(within(says).getByRole("progressbar").getAttribute("aria-valuenow")).toBe("0");
    waiting.shift()!();
    await waitFor(() => expect(within(says).getByRole("progressbar").getAttribute("aria-valuenow")).toBe("100"));
    hold = false;
    for (const go of waiting) go();
    await waitFor(() => expect(document.querySelectorAll(".place")).toHaveLength(1200));
    expect(asked("restore").map((c) => (c.body as { ids: string[] }).ids.length)).toEqual(Array(12).fill(100));
    expect(calls.filter((c) => c.route.endsWith("/restore"))).toEqual([]);
    await waitFor(() => expect(screen.queryByText("Putting 1,200 documents back as they were")).toBeNull());
  });

  it("are all offered by a tool: it used to know the 300 newest ones, and find no other by its name", async () => {
    let arrive!: () => void;
    const { show } = library(2500, { whole: new Promise((r) => (arrive = r)) });
    show("/tools/watermark");
    const find = await screen.findByRole("searchbox", { name: "Find a document" });
    fireEvent.change(find, { target: { value: "paper 2400" } });
    // Not yet: whether there is none is only known when all of them are there.
    await waitFor(() => expect(screen.queryByRole("button", { name: /^Paper/ })).toBeNull());
    expect(screen.queryByText("No document with that name.")).toBeNull();
    arrive();
    expect(await screen.findByRole("button", { name: "Paper 2400" })).toBeTruthy();
    fireEvent.change(find, { target: { value: "paper x" } });
    expect(await screen.findByText("No document with that name.")).toBeTruthy();
    fireEvent.change(find, { target: { value: "" } });
    fireEvent.click(await screen.findByRole("button", { name: "Show all 2,500" }));
    await waitFor(() => expect(document.querySelectorAll(".library-pick__grid > li")).toHaveLength(2500));
    expect(document.querySelectorAll(".library-pick__grid > li > *").length).toBeLessThan(100);
  });

  it("go to the trash once, however often the button is pressed", async () => {
    let arrive!: () => void;
    const { show, of } = library(30, { change: () => new Promise((go) => (arrive = go)) });
    show("/documents");
    await waitFor(() => expect(document.querySelectorAll(".place")).toHaveLength(30));
    fireEvent.click(screen.getByRole("checkbox", { name: "Select Paper 0" }));
    const bin = within(document.querySelector<HTMLElement>(".selection-bar")!).getByRole("button", { name: "Move to Trash" });
    // (the second time the server didn't know the paper any more: "1 document couldn't be changed")
    fireEvent.click(bin);
    fireEvent.click(bin);
    await waitFor(() => expect(of("POST /v1/documents/batch")).toHaveLength(1));
    arrive();
    expect(await screen.findByText("Moved 1 document to Trash")).toBeTruthy();
    expect(of("POST /v1/documents/batch")).toHaveLength(1);
    expect(document.querySelector(".selection-bar")).toBeNull();
  });

  it("are chosen in the trash as well, and restored or deleted together", async () => {
    const { show, of } = library(250, { trashed: true });
    const asked = (action: string) => of("POST /v1/documents/batch").map((c) => c.body as { ids: string[]; action: string }).filter((b) => b.action === action).map((b) => b.ids);
    show("/trash");
    await waitFor(() => expect(document.querySelectorAll(".place")).toHaveLength(250));
    fireEvent.click(screen.getByRole("checkbox", { name: "Select Paper 0" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Select Paper 2" }));
    expect(screen.getByText("2 selected")).toBeTruthy();
    const bar = () => within(screen.getByRole("region", { name: "Actions for selected documents" }));
    fireEvent.click(bar().getByRole("button", { name: "Delete forever" }));
    const sure = await screen.findByRole("dialog", { name: "Delete forever" });
    within(sure).getByText(/^Delete 2 documents forever\?/);
    fireEvent.click(within(sure).getByRole("button", { name: "Delete forever" }));
    await waitFor(() => expect(document.querySelectorAll(".place")).toHaveLength(248));
    expect(asked("purge")).toEqual([["d0", "d2"]]);
    expect(screen.queryByRole("region", { name: "Actions for selected documents" })).toBeNull();

    fireEvent.click(screen.getByRole("checkbox", { name: "Select Paper 1" }));
    // Another one goes its own way: what is chosen stays chosen.
    fireEvent.click(screen.getByRole("button", { name: "Delete forever: Paper 3" }));
    fireEvent.click(within(await screen.findByRole("dialog", { name: "Delete forever" })).getByRole("button", { name: "Delete forever" }));
    await waitFor(() => expect(document.querySelectorAll(".place")).toHaveLength(247));
    expect(screen.getByText("1 selected")).toBeTruthy();
    fireEvent.click(bar().getByRole("button", { name: "Select all" }));
    fireEvent.click(bar().getByRole("button", { name: "Restore" }));
    expect(await screen.findByText("Trash is empty")).toBeTruthy();
    expect(screen.getByText("247 documents restored")).toBeTruthy();
    expect(asked("restore").map((ids) => ids.length)).toEqual([100, 100, 47]);
  });
});

it("shows a paper that the phone beside it has just scanned", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  try {
    let docs = [doc(1)];
    let changed: DocumentSummary[] = [];
    const { fetchImpl, of } = fakeServer({
      "GET /v1/folders": [inbox],
      "GET /v1/documents": () => ({ items: docs, nextCursor: null, total: docs.length }),
      "GET /v1/documents/changes": () => ({ changed, gone: [], cursor: "c", total: docs.length, versions: docs.length }),
    });
    render(<App initialEntries={["/documents"]} config={localConfig} locale="en" messages={enMessages} initialSession={signedIn} initialPrefs={{ onboarded: true }} fetchImpl={fetchImpl} />);
    expect(await screen.findByRole("button", { name: "Paper 1" })).toBeTruthy();
    const read = of("GET /v1/documents").length;
    docs = [doc(2), ...docs];
    changed = [doc(2)];
    await vi.advanceTimersByTimeAsync(21_000);
    expect(await screen.findByRole("button", { name: "Paper 2" })).toBeTruthy();
    await heading("2 documents");
    expect(of("GET /v1/documents")).toHaveLength(read);
  } finally {
    vi.useRealTimers();
  }
});

it("finds more than it shows at once, says how many, and shows them when asked", async () => {
  const hits: SearchHit[] = Array.from({ length: 130 }, (_, n) => ({ document: doc(n), snippets: [], score: 1 }));
  const { fetchImpl } = fakeServer({
    "GET /v1/search": ({ url }: Call) => {
      const [limit, from] = [Number(url.searchParams.get("limit")), Number(url.searchParams.get("cursor") ?? 0)];
      return { hits: hits.slice(from, from + limit), nextCursor: from + limit < hits.length ? String(from + limit) : null, total: hits.length };
    },
  });
  render(<App initialEntries={["/search?q=paper"]} config={localConfig} locale="en" messages={enMessages} initialSession={signedIn} initialPrefs={{ onboarded: true }} fetchImpl={fetchImpl} />);
  // "50 results" it used to say.
  expect(await screen.findByText("130 results")).toBeTruthy();
  const shown = () => document.querySelectorAll(".search-result").length;
  expect(shown()).toBe(50);
  fireEvent.click(screen.getByRole("button", { name: "Show more" }));
  await waitFor(() => expect(shown()).toBe(100));
  fireEvent.click(screen.getByRole("button", { name: "Show more" }));
  await waitFor(() => expect(shown()).toBe(130));
  expect(screen.queryByRole("button", { name: "Show more" })).toBeNull();
});
