import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AppNotification, Folder } from "@freedomscan/schema";
import { App } from "../src/app/App.tsx";
import { MemoryStore } from "../src/data/store.ts";
import { isAt } from "../src/features/notifications/news.ts";
import enMessages from "../src/i18n/locales/en/index.ts";
import { localConfig } from "./helpers.tsx";
import { fakeServer, Refused, signedIn } from "./server.ts";

const inbox: Folder = { id: "f-inbox", libraryId: "lib-me", parentId: null, name: "Inbox", path: "Inbox", systemKey: "inbox", sensitive: false, shared: false };
const told = (id: string, over: Partial<AppNotification> = {}): AppNotification => ({ id, kind: "reminder_due", title: `Paper ${id}`, body: "Passport expiry · September 25, 2027", channels: ["push"], createdAt: "2026-12-24T09:00:00.000Z", readAt: null, link: `/d/${id}`, ...over });
const request = told("ask", { kind: "ai_write_request", title: "Claude is asking for your confirmation", body: "Claude wants to rename “Scan 12”", link: "/proposals/p1" });
const papers = told("sent", { kind: "inbox_submission", title: "New files for “Lease”", body: "Jane sent 3 files.", link: "/documents?folder=f-inbox" });
const old = told("old", { kind: "ai_connected", title: "Claude is connected", body: "…", link: "/settings/ai", readAt: "2026-12-20T09:00:00.000Z" });

/** Which rows are in the window. */
let inSight: (row: Element) => boolean = () => true;
beforeEach(() => {
  inSight = () => true;
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      constructor(private readonly tell: (entries: { target: Element; isIntersecting: boolean; boundingClientRect: { height: number } }[]) => void) {}
      observe(target: Element) {
        queueMicrotask(() => this.tell([{ target, isIntersecting: inSight(target), boundingClientRect: { height: 60 } }]));
      }
      unobserve() {}
      disconnect() {}
    },
  );
});
afterEach(() => vi.unstubAllGlobals());

function visit(path: string, list: AppNotification[], answers: Parameters<typeof fakeServer>[0] = {}) {
  let now = list;
  const read = (ids: readonly string[]) => (now = now.map((n) => (ids.includes(n.id) ? { ...n, readAt: "2026-12-25T08:00:00.000Z" } : n)));
  const server = fakeServer({
    "GET /v1/folders": [inbox],
    "GET /v1/notifications": (c: { url: URL }) => now.filter((n) => c.url.searchParams.get("unread") !== "true" || !n.readAt),
    "POST /v1/notifications/read": (c: { body: unknown }) => (read((c.body as { ids: string[] }).ids), { ok: true }),
    ...answers,
  });
  render(<App initialEntries={[path]} config={localConfig} locale="en" messages={enMessages} store={new MemoryStore()} initialPrefs={{ onboarded: true }} initialSession={signedIn} fetchImpl={server.fetchImpl} />);
  return { ...server, news: () => now, readIds: () => server.of("POST /v1/notifications/read").map((c) => (c.body as { ids: string[] }).ids) };
}
const bell = (name: string | RegExp = /notification/i) => screen.findByRole("button", { name });

describe("the bell", () => {
  it("counts what is new, shows it in the words of the server, and each leads to the thing itself", async () => {
    visit("/", [told("a"), request, papers, old]);
    await userEvent.click(await bell("3 new notifications"));
    const list = within(await screen.findByRole("dialog", { name: "Notifications" }));
    await list.findByText("Claude is connected"); // (what was seen before comes with the whole list)
    expect(list.getAllByRole("link").map((l) => [l.textContent, l.getAttribute("href")])).toEqual([
      ["New: Paper a", "/d/a"],
      ["New: Claude is asking for your confirmation", "/proposals/p1"],
      ["New: New files for “Lease”", "/documents?folder=f-inbox"],
      ["Claude is connected", "/settings/ai"],
    ]);
    expect(list.getByText("Jane sent 3 files.")).toBeTruthy();
    expect(list.queryByRole("button", { name: "Mark all as read" })).toBeNull(); // they are all in sight anyway
    await userEvent.click(list.getByRole("link", { name: /Claude is connected/ }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Notifications" })).toBeNull());
  });

  it("takes what was in sight for a moment as seen; the mark stays until the list is closed", async () => {
    inSight = (row) => !row.textContent!.includes("Paper far");
    const { readIds } = visit("/", [told("a"), told("b"), told("far")]);
    await userEvent.click(await bell("3 new notifications"));
    const dialog = await screen.findByRole("dialog", { name: "Notifications" });
    expect(readIds()).toEqual([]); // (a look is more than opening and closing)
    await waitFor(() => expect(readIds()).toEqual([["a", "b"]]), { timeout: 3000 });
    expect(within(dialog).getAllByText("New:", { exact: false })).toHaveLength(3);
    await userEvent.keyboard("{Escape}");
    await userEvent.click(await bell("1 new notification"));
    await waitFor(() => expect(within(screen.getByRole("dialog", { name: "Notifications" })).getAllByRole("link").map((l) => l.textContent)).toEqual(["Paper a", "Paper b", "New: Paper far"]));
  });

  it("has a short way when there are many", async () => {
    inSight = () => false;
    const many = Array.from({ length: 12 }, (_, i) => told(`n${i}`));
    const { readIds } = visit("/", many);
    await userEvent.click(await bell("12 new notifications"));
    await userEvent.click(await screen.findByRole("button", { name: "Mark all as read" }));
    await waitFor(() => expect(readIds()).toEqual([many.map((n) => n.id)]));
    expect(screen.queryAllByText("New:", { exact: false })).toEqual([]);
    await userEvent.keyboard("{Escape}");
    expect(await bell("Notifications")).toBeTruthy();
  });

  it("says so when there is nothing, and when the server is away", async () => {
    let away = false;
    visit("/", [], { "GET /v1/notifications": () => (away ? new Refused(500, "internal") : []) });
    await userEvent.click(await bell("Notifications"));
    expect(await screen.findByText("Nothing new")).toBeTruthy();
    await userEvent.keyboard("{Escape}");
    away = true;
    await userEvent.click(await bell("Notifications"));
    const dialog = within(await screen.findByRole("dialog", { name: "Notifications" }));
    away = false;
    await userEvent.click(await dialog.findByRole("button", { name: /try again/i }));
    expect(await dialog.findByText("Nothing new")).toBeTruthy();
  });

  it("works with a server of last month, which takes them one by one", async () => {
    const list = [told("a"), old];
    const { of } = visit("/", list, {
      "GET /v1/notifications": list, // (it doesn't know what "unread" means)
      "POST /v1/notifications/read": () => new Refused(404, "not_found"),
      "POST /v1/notifications/a/read": { ok: true },
    });
    await userEvent.click(await bell("1 new notification"));
    await waitFor(() => expect(of("POST /v1/notifications/a/read")).toHaveLength(1), { timeout: 3000 });
  });

  it("is not there without an account: nobody tells anything", async () => {
    render(<App initialEntries={["/"]} config={localConfig} locale="en" messages={enMessages} store={new MemoryStore()} initialPrefs={{ onboarded: true }} />);
    await screen.findByRole("link", { name: "Home" });
    expect(screen.queryByRole("button", { name: /notification/i })).toBeNull();
  });
});

describe("what is new", () => {
  it("is seen by whoever opens the folder it came into, not by opening a paper that has a day", async () => {
    const { readIds } = visit("/documents?folder=f-inbox&sort=title", [told("a"), papers, request]);
    await waitFor(() => expect(readIds()).toEqual([["sent"]]));
    expect(await bell("2 new notifications")).toBeTruthy();
    expect(isAt("/d/a", { pathname: "/d/a", search: "" })).toBe(true);
    expect(isAt("/documents?folder=f-inbox", { pathname: "/documents", search: "?folder=other" })).toBe(false);
    expect(isAt("/documents?folder=f-inbox", { pathname: "/documents", search: "" })).toBe(false);
  });

  it("is asked for every minute while the page is in sight, and what was seen meanwhile stays seen", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      let list = [told("a")];
      const { of } = visit("/", [], { "GET /v1/notifications": () => list, "POST /v1/notifications/read": () => new Refused(503, "unavailable") });
      await bell("1 new notification");
      list = [told("b"), told("a")];
      await act(() => vi.advanceTimersByTimeAsync(60_000));
      await userEvent.setup({ advanceTimers: vi.advanceTimersByTime }).click(await bell("2 new notifications"));
      await act(() => vi.advanceTimersByTimeAsync(1500));
      expect(of("POST /v1/notifications/read")).toHaveLength(1);
      // The server didn't hear of it and still calls them new.
      await act(() => vi.advanceTimersByTimeAsync(60_000));
      expect(await bell("Notifications")).toBeTruthy();
    } finally {
      vi.useRealTimers();
    }
  });
});
