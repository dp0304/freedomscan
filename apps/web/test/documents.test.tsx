import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { dayLabel, nameBeside } from "../src/components/docFacts.tsx";
import { fitWidth } from "../src/features/document/PdfViewer.tsx";
import { fullRows } from "../src/features/documents/DocumentsScreen.tsx";
import { renderApp } from "./helpers.tsx";

describe("how documents are named in the library", () => {
  it("leaves the day out of the name when it stands next to it", () => {
    expect(nameBeside("2026-12-21 Math test", "2026-12-21")).toBe("Math test");
    expect(nameBeside("2026-12 PG&E bill", "2026-12-04T10:00:00Z")).toBe("PG&E bill");
    expect(nameBeside("2026 W-2 Acme Inc", "2026-12-19")).toBe("W-2 Acme Inc");
    // Another day than the one shown is information.
    expect(nameBeside("2025-01-31 Statement", "2026-12-21")).toBe("2025-01-31 Statement");
    expect(nameBeside("2026-12-21", "2026-12-21")).toBe("2026-12-21");
    expect(nameBeside("Lease 12 Oak St", null)).toBe("Lease 12 Oak St");
  });

  it("names the year of a day when it is not this one", () => {
    const now = new Date(2026, 11, 24);
    expect(dayLabel("2026-12-21", "en", now)).toBe("Dec 21");
    expect(dayLabel("2025-11-19", "en", now)).toBe("Nov 19, 2025");
  });

  it("puts months with few documents together", () => {
    const month = (key: string, count: number) => ({ key, docs: Array.from({ length: count }, (_, i) => `${key}/${i}`) });
    const sizes = (list: readonly { key: string; until: string; docs: string[] }[]) => list.map((g) => [g.key, g.until, g.docs.length]);
    expect(sizes(fullRows([month("2026-12", 6), month("2026-02", 1), month("2026-01", 1), month("2025-11", 1), month("2017-09", 1)]))).toEqual([
      ["2026-12", "2026-12", 6],
      ["2026-02", "2017-09", 4],
    ]);
    expect(sizes(fullRows([month("2026-12", 1), month("2026-11", 5), month("2026-10", 5)]))).toEqual([
      ["2026-12", "2026-11", 6],
      ["2026-10", "2026-10", 5],
    ]);
    // Papers without a day stay on their own.
    expect(sizes(fullRows([month("2026-12", 1), month("none", 2)]))).toEqual([
      ["2026-12", "2026-12", 1],
      ["none", "none", 2],
    ]);
  });

  it("shows the short name and keeps the whole one for the pointer", async () => {
    renderApp("/documents");
    const card = await screen.findByRole("button", { name: "Biology Lecture notes" });
    expect(card.closest("[title]")?.getAttribute("title")).toMatch(/^\d{4}-\d{2}-\d{2} Biology/);
    fireEvent.click(screen.getByRole("radio", { name: "List" }));
    const list = await waitFor(() => document.querySelector<HTMLElement>(".row-list--docs")!);
    expect(within(list).getByRole("button", { name: "Biology Lecture notes" })).toBeTruthy();
  });

  it("says when a paper runs out where that is what the list is about", async () => {
    renderApp("/documents?expiring=1");
    const names = await waitFor(() => {
      const list = screen.getAllByRole("article").map((card) => card.textContent!);
      expect(list.length).toBeGreaterThan(1);
      return list;
    });
    // The bill is due in a week, the insurance in 25 days; the name keeps its month, which stands nowhere else now.
    expect(names[0]).toMatch(/^\d{4}-\d{2} Clear River Energy.*Due \w{3} \d+/);
    expect(names[1]).toMatch(/Acme Mutual.*Due \w{3} \d+/);
    expect(screen.queryByRole("button", { name: /^Sort/ })).toBeNull();
  });

  it("gives a document another name from its menu in the list", async () => {
    renderApp("/documents");
    const more = (await screen.findAllByRole("button", { name: /^More: / }))[0]!;
    fireEvent.click(more);
    fireEvent.click(await screen.findByRole("menuitem", { name: "Rename" }));
    const dialog = await screen.findByRole("dialog", { name: "Rename" });
    const field = within(dialog).getByRole("textbox") as HTMLInputElement;
    expect(more.getAttribute("aria-label")).toBe(`More: ${field.value}`);
    fireEvent.change(field, { target: { value: "Bookshop receipt" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(await screen.findByRole("button", { name: "More: Bookshop receipt" })).toBeTruthy();
    expect(screen.queryByRole("dialog", { name: "Rename" })).toBeNull();
  });

  it("tells calmly that a document is gone, and where to look", async () => {
    renderApp("/d/doc_nope");
    expect(await screen.findByRole("heading", { level: 1, name: /isn’t here any more/ })).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Trash" }));
    expect(await screen.findByRole("heading", { level: 1, name: "Trash" })).toBeTruthy();
  });

  it("asks for no choice of a plan while there is no price", async () => {
    renderApp("/settings/plans");
    expect(await screen.findByRole("region", { name: "Plus" })).toBeTruthy();
    expect(screen.queryByText("—")).toBeNull();
    expect(screen.queryByRole("button", { name: /Plus/ })).toBeNull();
  });
});

describe("a file that can't be added", () => {
  it("is named and leaves the list: trying again would not help", async () => {
    const user = userEvent.setup();
    const { store } = renderApp("/documents", { prefs: { readText: false } });
    await user.click((await screen.findAllByRole("button", { name: "Upload" }))[0]!);
    await user.upload(await screen.findByTestId("upload-input"), [new File(["%PDF-1.4 cut off on its way"], "broken.pdf", { type: "application/pdf" })]);
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText("broken.pdf couldn't be added: This file is damaged or isn't what its name says.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Save" }).hasAttribute("disabled")).toBe(true);
    expect((await store.getAll<{ title: string }>("documents")).some((d) => d.title === "broken")).toBe(false);
  });
});

describe("a library without papers", () => {
  it("shows where the first one will lie instead of empty cards", async () => {
    renderApp("/");
    expect(await screen.findByRole("region", { name: /^To review/ })).toBeTruthy();
    fireEvent.click(await screen.findByRole("button", { name: "Remove samples" }));
    const first = await screen.findByRole("button", { name: "Add your first paper" });
    // "Nothing to review" and "nothing expires" used to stand in cards of their own.
    await waitFor(() => expect(screen.queryByRole("region", { name: /^To review/ })).toBeNull());
    expect(screen.queryByRole("region", { name: /^Expiring soon/ })).toBeNull();
    // One press opens the files of the computer; the dialog behind is there for dropping.
    const chooser = vi.spyOn(HTMLInputElement.prototype, "click");
    fireEvent.click(first);
    expect(await screen.findByRole("dialog", { name: "Add documents" })).toBeTruthy();
    expect(chooser.mock.contexts).toEqual([screen.getByTestId("upload-input")]);
    chooser.mockRestore();
  });

  it("offers no filters where there is nothing to filter, and names every paper in Trash", async () => {
    renderApp("/");
    fireEvent.click(await screen.findByRole("button", { name: "Remove samples" }));
    await screen.findByRole("button", { name: "Add your first paper" });
    fireEvent.click(screen.getAllByRole("link", { name: /^All documents/ })[0]!);
    expect(await screen.findByText("No documents yet")).toBeTruthy();
    expect(screen.queryByRole("toolbar", { name: "Filters" })).toBeNull();
    // Every button in Trash says which paper it is about: there are ten of each.
    fireEvent.click(screen.getAllByRole("link", { name: /^Trash/ })[0]!);
    const restore = await screen.findAllByRole("button", { name: /^Restore: / });
    expect(restore.length).toBe(10);
    expect(screen.getAllByRole("button", { name: /^Delete forever: / }).length).toBe(10);
    fireEvent.click(restore[0]!);
    await waitFor(() => expect(screen.getAllByRole("button", { name: /^Restore: / }).length).toBe(9));
    // All of it at once, after a question that says how many.
    fireEvent.click(screen.getByRole("button", { name: "Empty trash" }));
    const sure = await screen.findByRole("dialog", { name: "Empty trash" });
    within(sure).getByText(/^Delete 9 documents forever\?/);
    fireEvent.click(within(sure).getByRole("button", { name: "Delete forever" }));
    expect(await screen.findByText("Trash is empty")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Empty trash" })).toBeNull();
  });
});

describe("the size of a page in the reader", () => {
  it("uses the width of a phone, and leaves air around the paper on a large screen", () => {
    const letter = 612;
    // It used to leave 64 px on every screen: a page on a phone was 279 px wide, with double margins around it.
    expect(fitWidth(390, letter) * letter).toBeCloseTo(366);
    expect(fitWidth(664, letter) * letter).toBeCloseTo(600);
    expect(fitWidth(1600, letter) * letter).toBeCloseTo(900);
    // A receipt is not blown up, and before the first measurement a page has its own size.
    expect(fitWidth(1600, 226)).toBe(1.6);
    expect(fitWidth(0, letter)).toBe(1);
  });
});
