import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { LocalDataSource } from "../src/data/local-source.ts";
import { MemoryStore } from "../src/data/store.ts";
import styles from "../src/features/compare/compare.css?raw";
import appStyles from "../src/styles/app.css?raw";
import { pdfFile, renderApp, samplePdf } from "./helpers.tsx";

afterEach(() => vi.restoreAllMocks());

const OLD = ["Lease for the flat in Orchard Lane", "The rent is $1,200 a month.", "It begins on 1 March 2025.", "Pets are allowed in the garden."];
const NEW = ["Lease for the flat in Orchard Lane", "The rent is $1,300 a month.", "It begins on 1 April 2025.", "Pets are allowed in the garden."];
const NOTE = ["Dear parents and carers", "The school trip to the museum takes place on Friday.", "Children need a packed lunch and good shoes.", "Please return the slip below."];

async function open(a: string[], b: string[]) {
  const user = userEvent.setup();
  renderApp("/tools/compare");
  await user.upload(await screen.findByTestId("compare-file-a"), pdfFile("Lease.pdf", samplePdf(a)));
  // One paper alone is not compared with anything.
  expect(await screen.findByText("One more, and the differences appear.")).toBeTruthy();
  await user.upload(screen.getByTestId("compare-file-b"), pdfFile("Lease signed.pdf", samplePdf(b)));
  return user;
}
const rows = () => within(screen.getByRole("list", { name: "Differences" })).getAllByRole("button");

describe("comparing two papers", () => {
  it("begins by itself with the second file and says what differs in them", async () => {
    await open(OLD, NEW);
    expect(await screen.findByText("2 differences")).toBeTruthy();
    expect(screen.getByText("1 amount, 1 date")).toBeTruthy();
    const [rent, day] = rows();
    expect(rent!.querySelector("del")!.textContent).toBe("$1,200");
    expect(rent!.querySelector("ins")!.textContent).toBe("$1,300");
    expect(day!.textContent).toContain("1 March 2025→1 April 2025");
    expect(await screen.findByRole("region", { name: "Before: Lease" })).toBeTruthy();
    expect(screen.getByRole("region", { name: "After: Lease signed" })).toBeTruthy();
  });

  it("writes the old value so that it can be read: a line through 二 would make 三 of it", async () => {
    const style = document.head.appendChild(document.createElement("style"));
    // (what differs looks alike everywhere: that rule stands with the ones of the whole app)
    style.textContent = appStyles + styles;
    try {
      await open(OLD, NEW);
      await screen.findByText("2 differences");
      const [rent, day] = rows();
      expect(getComputedStyle(rent!.querySelector("del")!).textDecoration).toBe("none");
      // Old and new stay in one line where they fit; two whole dates may be broken.
      expect(rent!.querySelector(".cmp-said__pair")!.textContent).toBe("$1,200→$1,300");
      expect(day!.querySelector(".cmp-said__pair")).toBeNull();
    } finally {
      style.remove();
    }
  });

  it("goes through them with the arrow keys, and shows only what is asked for", async () => {
    const user = await open(OLD, NEW);
    await screen.findByText("2 differences");
    fireEvent.keyDown(window, { key: "ArrowDown" });
    await waitFor(() => expect(rows()[0]!.getAttribute("aria-current")).toBe("true"));
    fireEvent.keyDown(window, { key: "ArrowDown" });
    await waitFor(() => expect(rows()[1]!.getAttribute("aria-current")).toBe("true"));
    expect(screen.getByText("2 of 2")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: /^Date/ }));
    expect(rows()).toHaveLength(1);
    expect(rows()[0]!.textContent).toMatch(/^2/); // it keeps its number
  });

  it("changes sides, and the new becomes the old", async () => {
    const user = await open(OLD, NEW);
    await screen.findByText("2 differences");
    await user.click(screen.getByRole("button", { name: "Swap before and after" }));
    await waitFor(() => expect(rows()[0]!.querySelector("del")!.textContent).toBe("$1,300"));
    expect(await screen.findByRole("region", { name: "Before: Lease signed" })).toBeTruthy();
  });

  it("shows the earlier paper in the place of the later one for as long as the space bar is held", async () => {
    await open(OLD, NEW);
    await screen.findByText("2 differences");
    const heads = () => [...document.querySelectorAll(".cmp-head .cmp-side")].map((e) => e.textContent);
    const button = await screen.findByRole("button", { name: "Hold to compare" });
    expect(heads()).toEqual(["Before", "After"]);
    fireEvent.keyDown(window, { key: " " });
    expect(heads()).toEqual(["Before", "Before"]);
    expect(button.getAttribute("aria-pressed")).toBe("true");
    fireEvent.keyUp(window, { key: " " });
    expect(heads()).toEqual(["Before", "After"]);
    // The same with the button; and whoever goes to another window has let go, too.
    fireEvent.pointerDown(button, { button: 0, pointerId: 1 });
    expect(heads()).toEqual(["Before", "Before"]);
    fireEvent.blur(window);
    expect(heads()).toEqual(["Before", "After"]);
    // On another button the space bar presses that one.
    fireEvent.keyDown(screen.getByRole("button", { name: "Swap before and after" }), { key: " " });
    expect(heads()).toEqual(["Before", "After"]);
  });

  it("copies the list as text", async () => {
    const user = await open(OLD, NEW);
    await screen.findByText("2 differences");
    const write = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue();
    await user.click(screen.getByRole("button", { name: "Copy list" }));
    expect(await screen.findByText("List copied")).toBeTruthy();
    expect(write.mock.calls[0]![0]).toContain("Lease → Lease signed\n2 differences: 1 amount, 1 date");
  });

  it("says so when nothing differs", async () => {
    await open(OLD, OLD);
    expect(await screen.findByText("Both say the same")).toBeTruthy();
    expect(screen.queryByRole("list", { name: "Differences" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Copy list" })).toBeNull();
  });

  it("keeps clauses that only got another number out of the list, in one closed group", async () => {
    const user = await open(["1. The rent is due on the first.", "2. Pets are not allowed.", "3. The tenant pays for power.", "4. Two copies are signed."], ["1. The rent is due on the first.", "2. The tenant pays for power.", "3. Two copies are signed."]);
    expect(await screen.findByText("1 difference")).toBeTruthy();
    expect(screen.getByText("1 text")).toBeTruthy();
    expect(rows()).toHaveLength(1);
    const group = screen.getByRole("button", { name: "2 clause numbers changed" });
    expect(group.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByText("3. → 2.")).toBeNull();
    // The arrows pass them by.
    fireEvent.keyDown(window, { key: "ArrowDown" });
    expect(await screen.findByText("1 of 1")).toBeTruthy();
    expect(group.getAttribute("aria-expanded")).toBe("false");
    await user.click(group);
    const clause = screen.getByRole("button", { name: /^4\. → 3\./ });
    expect(clause.textContent).toContain("Two copies are signed");
    await user.click(clause);
    expect(clause.getAttribute("aria-current")).toBe("true");
    expect(rows()[0]!.getAttribute("aria-current")).toBeNull();
  });

  it("says the same when nothing but the numbering differs", async () => {
    await open(["1. The rent is due on the first.", "2. Pets are not allowed."], ["3. The rent is due on the first.", "4. Pets are not allowed."]);
    expect(await screen.findByText("Both say the same")).toBeTruthy();
    expect(screen.getByText(/Only the numbering differs\.$/)).toBeTruthy();
    expect(screen.queryByRole("list", { name: "Differences" })).toBeNull();
    expect(screen.getByRole("button", { name: "2 clause numbers changed" }).getAttribute("aria-expanded")).toBe("false");
    expect(screen.getByRole("button", { name: "Copy list" })).toBeTruthy();
  });

  it("asks whether it is the wrong file before it lists a hundred differences", async () => {
    const user = await open(OLD, NOTE);
    expect(await screen.findByText("These look like two different papers")).toBeTruthy();
    expect(screen.queryByRole("list", { name: "Differences" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "List the differences anyway" }));
    expect((await screen.findByText(/^\d+ differences?$/)).textContent).toBeTruthy();
    expect(rows().length).toBeGreaterThan(0);
  });

  it("takes two files at once: the first is the one before", async () => {
    const user = userEvent.setup();
    renderApp("/tools/compare");
    await user.upload(await screen.findByTestId("compare-file-a"), [pdfFile("One.pdf", samplePdf(OLD)), pdfFile("Two.pdf", samplePdf(NEW))]);
    await screen.findByText("2 differences");
    expect(await screen.findByRole("region", { name: "Before: One" })).toBeTruthy();
  });
});

describe("comparing versions of a document", () => {
  const labels = { folderKey: (key: string) => key, docType: (type: string) => type };
  const pdf = (lines: string[]) => new Blob([samplePdf(lines) as Uint8Array<ArrayBuffer>], { type: "application/pdf" });
  async function library() {
    const store = new MemoryStore();
    const ds = new LocalDataSource({ store, locale: "en", labels, seedSamples: false });
    const folderId = (await ds.listFolders()).find((f) => f.systemKey === "inbox")!.id;
    const doc = await ds.createDocument({ file: pdf(OLD), fileName: "lease.pdf", title: "Lease", type: "other", folderId, pages: 1, source: { kind: "upload" }, text: [{ page: 1, text: OLD.join("\n") }] });
    await ds.addVersion(doc.id, { file: pdf(NEW), reason: "Signed" });
    return { store, id: doc.id };
  }

  it("opens the two the address names", async () => {
    const { store, id } = await library();
    renderApp(`/tools/compare?doc=${id}&from=1&to=2`, { store });
    expect(await screen.findByText("2 differences")).toBeTruthy();
    expect(rows()[0]!.querySelector("ins")!.textContent).toBe("$1,300");
    // They have one name; the number tells them apart, and the way back leads to the document.
    expect(await screen.findByRole("region", { name: "Before: Version 1 · Lease" })).toBeTruthy();
    expect(screen.getByRole("region", { name: "After: Version 2 · Lease" })).toBeTruthy();
    expect(screen.getByRole("link", { name: /Lease/ }).getAttribute("href")).toBe(`/d/${id}`);
  });

  it("is one click away from the version in the panel of the document", async () => {
    const { store, id } = await library();
    const user = userEvent.setup();
    renderApp(`/d/${id}`, { store });
    await user.click(await screen.findByRole("link", { name: /^Compare\s*: Version 1$/ }));
    expect(await screen.findByText("2 differences")).toBeTruthy();
    expect(await screen.findByRole("region", { name: "After: Version 2 · Lease" })).toBeTruthy();
  });

  it("offers the version before when a document has one", async () => {
    const { store, id } = await library();
    const user = userEvent.setup();
    renderApp(`/tools/compare?doc=${id}`, { store });
    await user.click(await screen.findByRole("button", { name: "Compare with version 1" }));
    expect(await screen.findByText("2 differences")).toBeTruthy();
    // The older one is the paper before.
    expect(rows()[0]!.querySelector("del")!.textContent).toBe("$1,200");
  });
});
