import { describe, expect, it } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderApp } from "./helpers.tsx";

describe("app shell", () => {
  it("renders Home with the main navigation", async () => {
    renderApp("/");
    const nav = await screen.findByRole("navigation", { name: "Main" });
    expect(within(nav).getByRole("link", { name: /^All documents/ })).toBeTruthy();
    expect(await screen.findByRole("heading", { level: 1, name: "Home" })).toBeTruthy();
  });

  it("navigates to Documents and lists the sample documents", async () => {
    const user = userEvent.setup();
    renderApp("/");
    const nav = await screen.findByRole("navigation", { name: "Main" });
    await user.click(within(nav).getByRole("link", { name: /^All documents/ }));
    expect(await screen.findByRole("heading", { level: 1, name: /documents/i })).toBeTruthy();
    expect(await screen.findByText(/Lease 12 Oak St/)).toBeTruthy();
    expect(screen.getByText(/10 documents/)).toBeTruthy();
  });

  it("focuses the search box when / is pressed", async () => {
    const user = userEvent.setup();
    renderApp("/documents");
    await screen.findByRole("heading", { level: 1, name: /documents/i });
    await user.keyboard("/");
    const box = within(screen.getByRole("search")).getByRole("searchbox");
    expect(document.activeElement).toBe(box);
  });

  it("sends first-time visitors to the welcome screen", async () => {
    renderApp("/", { prefs: { onboarded: false } });
    expect(await screen.findByRole("button", { name: "Start" })).toBeTruthy();
  });

  it("makes the samples while the questions are answered, not before the first page shows", async () => {
    const user = userEvent.setup();
    const { store } = renderApp("/welcome", { prefs: { onboarded: false } });
    const start = await screen.findByRole("button", { name: "Start" });
    expect(await store.keys("folders")).toEqual([]);
    await user.click(start);
    await waitFor(async () => expect(await store.keys("documents")).toHaveLength(10));
  });

  it("shows a not-found page for unknown addresses", async () => {
    renderApp("/no-such-page");
    expect(await screen.findByText("There's no page at this address")).toBeTruthy();
  });
});
