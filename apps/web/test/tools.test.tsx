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

  it("merges PDFs in the browser and offers the result", async () => {
    vi.mocked(pdf.mergePdfs).mockResolvedValue(new Uint8Array([37, 80, 68, 70, 45, 49, 46, 55]));
    await pickTwoPdfs();
    expect(await screen.findByText("Result")).toBeTruthy();
    expect(vi.mocked(pdf.mergePdfs).mock.lastCall?.[0]).toHaveLength(2);
  });

  it("says a tool is almost ready when its engine is not built yet", async () => {
    vi.mocked(pdf.mergePdfs).mockImplementation(async () => {
      throw new Error("@freedomscan/pdf: mergePdfs is not implemented yet");
    });
    await pickTwoPdfs();
    expect(await screen.findByText("Almost ready")).toBeTruthy();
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
    expect(await screen.findByText("Result", {}, { timeout: 5000 })).toBeTruthy();
  });
});
