import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { loadAppMessages } from "../src/i18n/messages.ts";
import { renderApp } from "./helpers.tsx";

describe("the sidebar", () => {
  it("keeps the settings in sight however many folders there are, and knows the reminders", async () => {
    renderApp("/reminders");
    const nav = await screen.findByRole("navigation", { name: "Main" });
    // They were the last line of a list that scrolls: in a window 800 high nobody saw them.
    const settings = within(nav).getByRole("link", { name: "Settings" });
    expect(settings.closest(".sidebar__scroll")).toBeNull();
    expect(settings.getAttribute("aria-current")).toBeNull();
    expect(within(nav).getByRole("link", { name: "Reminders" }).getAttribute("aria-current")).toBe("page");
    await userEvent.click(settings);
    expect(await screen.findByRole("heading", { level: 1, name: "Settings" })).toBeTruthy();
    expect(settings.getAttribute("aria-current")).toBe("page");
  });
});

describe("the actions of a page", () => {
  it("a single one keeps its words and does not hide in a menu", async () => {
    renderApp("/documents");
    const add = await screen.findByRole("button", { name: "New folder" });
    expect(add.className).toContain("topbar-actions__btn--named");
    expect(add.closest(".topbar-actions")!.querySelector(".topbar-actions__overflow")).toBeNull();
  });
});

describe("quick open", () => {
  it("puts what is called like that before what only has to do with it, and never ends in nothing", async () => {
    const user = userEvent.setup();
    renderApp("/");
    await screen.findByRole("navigation", { name: "Main" });
    await user.keyboard("{Control>}k{/Control}");
    const field = await screen.findByRole("combobox", { name: "Where to, or which document?" });
    await user.type(field, "lease");
    const names = () => screen.getAllByRole("option").map((o) => o.textContent!.replace("↵", ""));
    // (the packets know the word, too: somebody who wants the lease wants the lease)
    await waitFor(() => expect(names()[0]).toContain("Lease 12 Oak St"));
    expect(names().at(-1)).toBe("Search for “lease”");
    expect(screen.getAllByRole("option")[0]!.getAttribute("aria-selected")).toBe("true");

    await user.clear(field);
    await user.type(field, "zebra crossing");
    expect(names()).toEqual(["Search for “zebra crossing”"]);
    await user.keyboard("{Enter}");
    expect(await screen.findByRole("heading", { level: 1, name: "Search" })).toBeTruthy();
    expect(screen.getByDisplayValue("zebra crossing")).toBeTruthy();
  });
});

describe("a folder that is gone", () => {
  it("is neither an empty one nor the whole library", async () => {
    renderApp("/documents?folder=deleted-long-ago");
    expect(await screen.findByRole("heading", { level: 1, name: /This folder isn’t here any more/ })).toBeTruthy();
    expect(screen.queryByText("No documents yet")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "All documents" }));
    expect(await screen.findByText(/10 documents/)).toBeTruthy();
  });

  it("goes for a smart folder as well", async () => {
    renderApp("/documents?smart=deleted-long-ago");
    expect(await screen.findByRole("heading", { level: 1, name: /This folder isn’t here any more/ })).toBeTruthy();
  });
});

describe("a document", () => {
  it("has nothing to turn when it is a single page", async () => {
    renderApp("/d/sample_bill-pge");
    await screen.findByRole("toolbar", { name: "Document actions" });
    expect(screen.queryByRole("button", { name: "Next page" })).toBeNull();
    expect(screen.getByRole("button", { name: "Zoom in" })).toBeTruthy();
  });

  it("and has when there are more", async () => {
    renderApp("/d/sample_lease-oak");
    expect(await screen.findByRole("button", { name: "Next page" })).toBeTruthy();
  });

  it("says once what asking takes when there is no account", async () => {
    const user = userEvent.setup();
    renderApp("/d/sample_bill-pge");
    await user.click((await screen.findAllByRole("button", { name: "More actions" }))[0]!);
    // What has a button of its own is not said twice.
    expect(screen.queryByRole("menuitem", { name: "Share" })).toBeNull();
    await user.click(await screen.findByRole("menuitem", { name: "Ask this document" }));
    const dialog = await screen.findByRole("dialog", { name: "Ask this document" });
    expect(within(dialog).getAllByText(/account/).length).toBe(1);
    expect(within(dialog).getByRole("button", { name: "Sign in" })).toBeTruthy();
  });
});

describe("an empty page", () => {
  it("explains itself in one place, with one way on", async () => {
    renderApp("/packets");
    expect(await screen.findByRole("heading", { name: "No packets yet" })).toBeTruthy();
    expect(screen.getAllByRole("button", { name: "New packet" }).length).toBe(1);
    expect(screen.getAllByText(/^A packet checks/).length).toBe(1);
  });

  // Every title of an empty page or a note in the source, in the three languages the app is written in.
  it("has a title, not a sentence with a full stop", async () => {
    const sources = import.meta.glob<string>("../src/**/*.tsx", { query: "?raw", import: "default", eager: true });
    const keys = new Set<string>();
    for (const source of Object.values(sources)) {
      for (const tag of source.matchAll(/<(?:EmptyState|Banner|Dialog)\b[^]*?\btitle=\{t\(([^]*?)[,)}]/g)) for (const key of tag[1]!.matchAll(/"([\w.-]+)"/g)) keys.add(key[1]!);
    }
    expect(keys.size).toBeGreaterThan(40);
    for (const locale of ["en", "zh-Hant", "zh-Hans"] as const) {
      const messages = await loadAppMessages(locale);
      expect([...keys].filter((k) => /[。.]$/.test(messages[k] ?? "")), locale).toEqual([]);
    }
  });
});

describe("scanning with the phone", () => {
  it("is closed in one place, not in two", async () => {
    const user = userEvent.setup();
    vi.stubGlobal("EventSource", undefined);
    renderApp("/");
    await user.click((await screen.findAllByRole("button", { name: "Scan with phone" }))[0]!);
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getAllByRole("button", { name: "Close" }).length).toBe(1);
    vi.unstubAllGlobals();
  });
});
