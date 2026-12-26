import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { LocalDataSource } from "../src/data/local-source.ts";
import { MemoryStore } from "../src/data/store.ts";
import { TOOLS } from "../src/app/paths.ts";
import { renderApp } from "./helpers.tsx";

afterEach(() => vi.restoreAllMocks());

/** Opens the first document of the sample library and gives its address and its title. */
async function openDocument(store: MemoryStore) {
  const user = userEvent.setup();
  const { unmount } = renderApp("/documents", { store });
  const card = (await screen.findAllByRole("button", { name: /Sunlight Market/ }))[0]!;
  await user.dblClick(card);
  await screen.findByRole("heading", { level: 1, name: /Sunlight Market/ });
  await user.click((await screen.findAllByRole("button", { name: "More actions" }))[0]!);
  await user.click(await screen.findByRole("menuitem", { name: "Open in Tools" }));
  await screen.findByRole("heading", { level: 1, name: "Tools" });
  return { user, unmount };
}

const toolLinks = () => within(screen.getByRole("main")).getAllByRole("link").map((a) => a.getAttribute("href")!).filter((h) => h.startsWith("/tools/"));

describe("a tool for a document", () => {
  it("knows which document the tool is for, and the tool has it already", async () => {
    const { user } = await openDocument(new MemoryStore());
    expect(await screen.findByText(/^Choose a tool for “.*Sunlight Market.*”\.$/)).toBeTruthy();
    await user.click(screen.getByRole("link", { name: /^Watermark/ }));
    expect(await screen.findByRole("button", { name: "Add watermark" })).toBeTruthy();
    expect(screen.queryByTestId("tool-file-input")).toBeNull();
    // "Another file" means another one: the document must not come back by itself.
    await user.click(screen.getByRole("button", { name: "Change" }));
    expect(await screen.findByTestId("tool-file-input")).toBeTruthy();
  });

  it("offers only tools that can take a document, and each of them does", async () => {
    const store = new MemoryStore();
    const { unmount } = await openDocument(store);
    const links = toolLinks();
    expect(links.every((h) => h.includes("?doc="))).toBe(true);
    unmount();
    const got = vi.spyOn(LocalDataSource.prototype, "getDocumentFile").mockRejectedValue(new Error("stop here"));
    for (const href of links) {
      // Needs its language packs, which are not there in a test, and says so first.
      if (href.startsWith("/tools/translate-")) continue;
      got.mockClear();
      renderApp(href, { store });
      await waitFor(() => expect(got, href).toHaveBeenCalled(), { timeout: 8000 });
      cleanup();
    }
    // What is left out works with photos, or is another part of the app.
    const left = TOOLS.filter((tool) => !links.some((h) => h.startsWith(`/tools/${tool.id}?`))).map((tool) => tool.id);
    expect(left).toEqual(["images-to-pdf", "count", "book-scan", "id-card", "id-photo", "customs", "packets", "inbox-links", "share-links"]);
  }, 60_000);

  it("shows all tools for a document that is gone", async () => {
    renderApp("/tools?doc=nothing");
    expect(await screen.findByRole("link", { name: /ID copies/ })).toBeTruthy();
  });
});
