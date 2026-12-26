import { describe, expect, it, vi } from "vitest";
import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import * as pdf from "@freedomscan/pdf";
import { pdfFile, renderApp } from "./helpers.tsx";

vi.mock("@freedomscan/pdf", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@freedomscan/pdf")>();
  return { ...actual, mergePdfs: vi.fn() };
});

async function pickTwoPdfs() {
  const user = userEvent.setup();
  renderApp("/tools/merge");
  const input = await screen.findByTestId("tool-file-input");
  await user.upload(input as HTMLInputElement, [pdfFile("a.pdf"), pdfFile("b.pdf")]);
  await screen.findByRole("button", { name: "Remove: b" });
  await user.click(screen.getByRole("button", { name: "Merge PDFs" }));
}

describe("tools", () => {
  it("lists the tools on the hub", async () => {
    renderApp("/tools");
    expect(await screen.findByRole("link", { name: /Merge PDFs|Merge/ })).toBeTruthy();
  });

  it("has the ID copies and customs tools", async () => {
    renderApp("/tools");
    expect(await screen.findByRole("link", { name: /Customs papers/ })).toBeTruthy();
    expect(screen.getByRole("link", { name: /ID copies/ })).toBeTruthy();
  });

  it("opens the customs tool", async () => {
    renderApp("/tools/customs");
    expect(await screen.findByText("Drop photos of passports, permits and forms here")).toBeTruthy();
  });

  it("merges PDFs in the browser and offers the result", async () => {
    vi.mocked(pdf.mergePdfs).mockResolvedValue(new Uint8Array([37, 80, 68, 70, 45, 49, 46, 55]));
    await pickTwoPdfs();
    expect(await screen.findByText("Ready")).toBeTruthy();
    expect(vi.mocked(pdf.mergePdfs).mock.lastCall?.[0]).toHaveLength(2);
  });

  it("says what went wrong when the PDF cannot be read", async () => {
    vi.mocked(pdf.mergePdfs).mockImplementation(async () => {
      throw new Error("no such page");
    });
    await pickTwoPdfs();
    expect(await screen.findByText(/no such page/)).toBeTruthy();
  });

  const damaged = () => new File(["%PDF-1.4 cut off on its way"], "broken.pdf", { type: "application/pdf" });

  it("refuses a file nothing can open where it was dropped, instead of showing a blank page", async () => {
    const user = userEvent.setup();
    renderApp("/tools/merge");
    await user.upload(await screen.findByTestId("tool-file-input"), [damaged()]);
    expect(await screen.findByText("This file is not a PDF we can read. It may be damaged.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Remove: / })).toBeNull();
    expect(screen.getByTestId("tool-file-input")).toBeTruthy();
  });

  it("goes on with the good ones of several, and names the one that is left out", async () => {
    const user = userEvent.setup();
    renderApp("/tools/merge");
    await user.upload(await screen.findByTestId("tool-file-input"), [pdfFile("a.pdf"), damaged(), pdfFile("b.pdf")]);
    expect(await screen.findByRole("button", { name: "Remove: b" })).toBeTruthy();
    expect(screen.getAllByRole("button", { name: /^Remove: / })).toHaveLength(2);
    expect(screen.getByText(/^broken\.pdf couldn't be added/)).toBeTruthy();
  });

  it("offers the documents of the library, and searches them", async () => {
    const user = userEvent.setup();
    renderApp("/tools/compress");
    const cards = await screen.findAllByRole("button", { name: /Sunlight Market/ });
    await user.click(cards[0]!);
    expect(await screen.findByRole("button", { name: /Compress/ })).toBeTruthy();
  });
});

describe("password tool", () => {
  it("adds a password with the real PDF library", async () => {
    const user = userEvent.setup();
    renderApp("/tools/protect");
    const input = await screen.findByTestId("tool-file-input");
    await user.upload(input as HTMLInputElement, [pdfFile("lease.pdf")]);
    await user.type(await screen.findByLabelText("Password", { selector: "input" }), "s3cret");
    await user.click(screen.getByRole("button", { name: "Add password" }));
    expect(await screen.findByText("Ready", {}, { timeout: 5000 })).toBeTruthy();
  });
});
