import { beforeEach, describe, expect, it, vi } from "vitest";
import { useState } from "react";
import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { encryptPdf, getPdfInfo } from "@freedomscan/pdf";
import type { Box } from "@freedomscan/schema";
import { I18nProvider } from "../src/i18n/index.tsx";
import enMessages from "../src/i18n/locales/en/index.ts";
import { BoxEditor, moveBox, resizeBox } from "../src/features/tools/boxes.tsx";
import * as reading from "../src/lib/read/document.ts";
import { pdfFile, renderApp, samplePdf } from "./helpers.tsx";

/** The browser's text reader, without its networks. */
const reader = vi.hoisted(() => ({ kind: "missing", prepare: vi.fn() }));
vi.mock("../src/lib/read/reader.ts", () => ({
  readerState: async () => (reader.kind === "none" ? { kind: "none" } : { kind: reader.kind, bytes: 29_438_547 }),
  prepareReader: reader.prepare,
}));
vi.mock("../src/lib/read/document.ts", async (original) => {
  const actual = await original<typeof reading>();
  return { ...actual, openDocument: vi.fn(actual.openDocument) };
});
const saved = vi.hoisted(() => [] as { name: string; bytes: Uint8Array }[]);
vi.mock("../src/lib/download.ts", async (original) => ({
  ...(await original<typeof import("../src/lib/download.ts")>()),
  downloadBytes: (bytes: Uint8Array, name: string) => void saved.push({ name, bytes }),
}));

beforeEach(() => {
  reader.kind = "missing";
  reader.prepare.mockReset();
  saved.length = 0;
});

const upload = async (path: string, file: File) => {
  const user = userEvent.setup();
  renderApp(path);
  await user.upload(await screen.findByTestId("tool-file-input"), [file]);
  return user;
};

describe("boxes on a page", () => {
  const near = (a: Box, b: Box) => a.forEach((v, i) => expect(v).toBeCloseTo(b[i]!, 6));

  it("move within the page and keep their size", () => {
    near(moveBox([0.1, 0.1, 0.3, 0.2], 0.2, -0.05), [0.3, 0.05, 0.5, 0.15]);
    near(moveBox([0.1, 0.1, 0.3, 0.2], -5, 5), [0, 0.9, 0.2, 1]);
  });

  it("are pulled at a corner, never inside out, and keep their form when they must", () => {
    near(resizeBox([0.2, 0.2, 0.4, 0.4], "se", 0.6, 0.5), [0.2, 0.2, 0.6, 0.5]);
    near(resizeBox([0.2, 0.2, 0.4, 0.4], "nw", 0.9, 0.9), [0.39, 0.39, 0.4, 0.4]);
    const [x0, y0, x1, y1] = resizeBox([0.5, 0.5, 0.7, 0.6], "nw", 0, 0.45, 0.5);
    expect((y1 - y0) / (x1 - x0)).toBeCloseTo(0.5, 6);
    expect([x1, y1]).toEqual([0.7, 0.6]);
  });

  it("obey the keyboard", () => {
    function Page() {
      const [boxes, setBoxes] = useState<Box[]>([[0.1, 0.1, 0.3, 0.2]]);
      return (
        <I18nProvider locale="en" messages={enMessages}>
          <BoxEditor src={null} aspect={1.4} boxes={boxes} onChange={setBoxes} label="Page 1" />
          <output>{boxes.map((b) => b.map((v) => v.toFixed(2)).join(" ")).join(";")}</output>
        </I18nProvider>
      );
    }
    render(<Page />);
    const box = within(screen.getByRole("group", { name: "Page 1" })).getByRole("group");
    const now = () => screen.getByRole("status").textContent;
    fireEvent.keyDown(box, { key: "ArrowRight" });
    expect(now()).toBe("0.11 0.10 0.31 0.20");
    fireEvent.keyDown(box, { key: "ArrowDown", shiftKey: true });
    expect(now()).toBe("0.11 0.10 0.31 0.21");
    fireEvent.keyDown(box, { key: "Delete" });
    expect(now()).toBe("");
  });
});

describe("pages that are only a picture", () => {
  /** The picked file has one page, a scan; reading it gives `text`. */
  async function scanned(text: string, gate: Promise<unknown> = Promise.resolve()) {
    const { openDocument } = await vi.importActual<typeof reading>("../src/lib/read/document.ts");
    const { document: written } = await openDocument(samplePdf([text]));
    vi.mocked(reading.openDocument).mockImplementation(async () => {
      const doc = {
        document: { ...written, pages: written.pages.map((p) => ({ ...p, lines: [], blocks: [] })) } as typeof written,
        unread: [1],
        read: new Map(),
        async readRest({ signal, onProgress }: Parameters<reading.OpenDocument["readRest"]>[0]) {
          onProgress(1, 1, 0.4);
          await Promise.race([gate, new Promise((_, stop) => signal.addEventListener("abort", () => stop(signal.reason as Error)))]);
          doc.unread = [];
          doc.document = written;
        },
        close: async () => undefined,
      };
      return doc as unknown as reading.OpenDocument;
    });
  }

  it("are read after one question", async () => {
    await scanned("Rent is due on the first");
    const user = await upload("/tools/extract-text", pdfFile("scan.pdf"));
    expect(await screen.findByText("Read the text on this page?")).toBeTruthy();
    expect(screen.getByText(/one-time download of \d+(\.\d)? MB/)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Download and read" }));
    expect((await screen.findByRole("article", { name: "Result" })).textContent).toBe("Rent is due on the first");
    expect(reader.prepare).toHaveBeenCalledTimes(1);
  });

  it("stay pictures when the answer is no, and can be read later", async () => {
    await scanned("Rent");
    const user = await upload("/tools/extract-text", pdfFile("scan.pdf"));
    await user.click(await screen.findByRole("button", { name: "Not now" }));
    expect(await screen.findByText("1 page is a picture that was not read.")).toBeTruthy();
    expect(reader.prepare).not.toHaveBeenCalled();
    reader.kind = "stored";
    await user.click(screen.getByRole("button", { name: "Read the text" }));
    expect(await screen.findByRole("article", { name: "Result" })).toBeTruthy();
  });

  it("can be stopped", async () => {
    reader.kind = "stored";
    await scanned("Rent", new Promise(() => undefined));
    const user = await upload("/tools/extract-text", pdfFile("scan.pdf"));
    expect((await screen.findAllByText("Reading the text")).length).toBeGreaterThan(0);
    await user.click(screen.getByRole("button", { name: "Stop" }));
    expect(await screen.findByRole("button", { name: "Read the text" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Stop" })).toBeNull();
  });
});

describe("finding personal data", () => {
  it("marks what it finds, by kind, and asks before it takes names", async () => {
    const { openDocument } = await vi.importActual<typeof reading>("../src/lib/read/document.ts");
    vi.mocked(reading.openDocument).mockImplementation(openDocument);
    const user = await upload("/tools/redact", pdfFile("letter.pdf", samplePdf(["Name: Alice Example", "SSN 111-22-3333", "Phone: (415) 555-0132", "E-mail: alice@example.test"])));
    await user.click(await screen.findByRole("button", { name: "Find personal data" }));
    const list = await screen.findByRole("group", { name: "Find personal data" });
    const kind = (name: RegExp) => within(list).getByRole("checkbox", { name }) as HTMLInputElement;
    expect(kind(/Social Security/).checked).toBe(true);
    expect(kind(/phone/).checked).toBe(true);
    expect(kind(/name/).checked).toBe(false);
    expect(within(list).getByText("111-22-3333")).toBeTruthy();
    expect(screen.getByText("3 areas marked")).toBeTruthy();

    await user.click(kind(/phone/));
    expect(screen.getByText("2 areas marked")).toBeTruthy();
    await user.click(kind(/name/));
    expect(screen.getByText("3 areas marked")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Undo" }));
    expect(kind(/name/).checked).toBe(false);
    expect(screen.getByRole("button", { name: "Redact 2 areas" })).toBeTruthy();
  });
});

describe("a file with a password", () => {
  it("is opened before the tool starts", async () => {
    const { openDocument } = await vi.importActual<typeof reading>("../src/lib/read/document.ts");
    vi.mocked(reading.openDocument).mockImplementation(openDocument);
    const locked = await encryptPdf(samplePdf(["Only for Alice"]), { userPassword: "s3cret" });
    const user = await upload("/tools/extract-text", pdfFile("private.pdf", locked));
    expect(await screen.findByText("“private” has a password")).toBeTruthy();
    const field = screen.getByLabelText("Password", { selector: "input" });
    await user.type(field, "wrong");
    await user.click(screen.getByRole("button", { name: "Open" }));
    expect(await screen.findByText(/password/i, { selector: ".fs-field-input__error span" })).toBeTruthy();
    await user.clear(field);
    await user.type(field, "s3cret");
    await user.click(screen.getByRole("button", { name: "Open" }));
    expect((await screen.findByRole("article", { name: "Result" }, { timeout: 5000 })).textContent).toContain("Only for Alice");
  });

  it("says how many pages it has once it is open", async () => {
    const locked = await encryptPdf(samplePdf(["Rent"], 3), { userPassword: "s3cret" });
    const user = await upload("/tools/split", pdfFile("private.pdf", locked));
    await user.type(await screen.findByLabelText("Password", { selector: "input" }), "s3cret");
    await user.click(screen.getByRole("button", { name: "Open" }));
    expect(await screen.findByText(/3 pages/, undefined, { timeout: 5000 })).toBeTruthy();
  });

  it("goes to the password tool as it is, which takes the password off", async () => {
    const locked = await encryptPdf(samplePdf(["Only for Alice"]), { userPassword: "s3cret" });
    const user = await upload("/tools/protect", pdfFile("private.pdf", locked));
    await user.type(await screen.findByLabelText("Password", { selector: "input" }), "s3cret");
    await user.click(screen.getByRole("button", { name: "Remove password" }));
    await user.click(await screen.findByRole("button", { name: "Download" }, { timeout: 5000 }));
    expect((await getPdfInfo(saved[0]!.bytes)).encrypted).toBe(false);
  });
});
