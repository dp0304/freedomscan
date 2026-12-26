// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import en from "../src/i18n/en.ts";

// The PDF library fails on the file it is given.
vi.mock("../src/islands/shared/engine.ts", () => ({
  pdfWork: async () => {
    throw new Error("xref table is broken");
  },
  nextId: (p = "f") => `${p}-1`,
}));

const { default: PdfToWord } = await import("../src/islands/PdfToWord.tsx");

afterEach(cleanup);

describe("islands degrade calmly", () => {
  it("says plainly that the file could not be read when the library fails on it", async () => {
    const { container } = render(<PdfToWord locale="en" ui={en.ui} t={en.tools.pdfToWord.ui} appUrl="https://app.example" />);
    const input = container.querySelector<HTMLInputElement>('input[type="file"]');
    expect(input).not.toBeNull();
    const file = new File([new TextEncoder().encode("%PDF-1.7\n%test\n")], "lease.pdf", { type: "application/pdf" });
    fireEvent.change(input!, { target: { files: [file] } });
    const convert = await screen.findByRole("button", { name: en.tools.pdfToWord.ui.convert });
    fireEvent.click(convert);
    await waitFor(() => expect(screen.getByRole("status").textContent).toContain(en.ui.genericError));
    expect(document.body.textContent).not.toContain("xref");
  });

  it("rejects non-PDF files with a specific message", async () => {
    const { container } = render(<PdfToWord locale="en" ui={en.ui} t={en.tools.pdfToWord.ui} appUrl="https://app.example" />);
    const input = container.querySelector<HTMLInputElement>('input[type="file"]')!;
    fireEvent.change(input, { target: { files: [new File(["hello"], "notes.txt", { type: "text/plain" })] } });
    await waitFor(() => expect(screen.getByText(/notes\.txt isn't a PDF/)).toBeTruthy());
  });
});
