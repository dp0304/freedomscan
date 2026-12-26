// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import en from "../src/i18n/en.ts";
import type { AskOptions } from "../src/lib/jobs/client.ts";

/** The jobs, as each test wants them. */
let jobs: Record<string, (arg: never, opts?: AskOptions) => Promise<unknown>>;
let ids = 0;
const job = async (op: string, arg: never, opts?: AskOptions) => jobs[op]!(arg, opts);
vi.mock("../src/islands/shared/engine.ts", () => ({
  work: job,
  pdfWork: job,
  nextId: (p = "f") => `${p}${++ids}`,
  stopNow: () => Object.assign(new Error("stopped"), { name: "AbortError", now: true }),
}));

const { default: MergePdf } = await import("../src/islands/MergePdf.tsx");
const { default: CompressPdf } = await import("../src/islands/CompressPdf.tsx");
const { default: JpgToPdf } = await import("../src/islands/JpgToPdf.tsx");

const appUrl = "https://app.example";
const pdf = (name: string) => new File([new TextEncoder().encode(`%PDF-1.7 ${name}`)], name, { type: "application/pdf" });
const choose = (container: HTMLElement, files: File[]) => fireEvent.change(container.querySelector<HTMLInputElement>('input[type="file"]')!, { target: { files } });
const pdfError = (code: string) => Object.assign(new Error(code), { name: "PdfError", code });

beforeEach(() => {
  jobs = {};
  vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: () => "blob:x", revokeObjectURL: () => undefined }));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("merging", () => {
  it("names the file that is locked, not all of them", async () => {
    jobs.info = async ({ file }: { file: File }) => ({ pages: 2, encrypted: file.name === "locked.pdf" });
    jobs.merge = async () => Promise.reject(pdfError("encrypted"));
    const { container } = render(<MergePdf locale="en" ui={en.ui} t={en.tools.mergePdf.ui} appUrl={appUrl} />);
    choose(container, [pdf("lease.pdf"), pdf("locked.pdf")]);
    await waitFor(() => expect(screen.getAllByText(/2 pages/)).toHaveLength(2));
    fireEvent.click(screen.getByRole("button", { name: en.tools.mergePdf.ui.merge }));
    await waitFor(() => expect(screen.getByRole("status").textContent).toContain("locked.pdf is password-protected"));
    expect(screen.getByRole("status").textContent).not.toContain("lease.pdf");
  });
});

describe("the blue button", () => {
  it("is the next thing to do: first to make the file, then to download it", async () => {
    jobs.info = async () => ({ pages: 2, encrypted: false });
    jobs.merge = async () => new Uint8Array(3);
    const { container } = render(<MergePdf locale="en" ui={en.ui} t={en.tools.mergePdf.ui} appUrl={appUrl} />);
    const blue = () => [...container.querySelectorAll(".btn-primary")].map((b) => b.textContent);
    choose(container, [pdf("lease.pdf"), pdf("annex.pdf")]);
    await waitFor(() => expect(blue()).toEqual([en.tools.mergePdf.ui.merge]));
    fireEvent.click(screen.getByRole("button", { name: en.tools.mergePdf.ui.merge }));
    await waitFor(() => expect(blue()).toEqual([en.ui.downloadPdf]));
  });
});

describe("making a PDF smaller", () => {
  it("says what it is doing and stops at once; what comes in afterwards is not shown", async () => {
    let end = (_: unknown) => undefined as void;
    let signal: AbortSignal | undefined;
    jobs.compress = (_, opts) => {
      signal = opts?.signal;
      opts?.onStart?.();
      opts?.onMark?.({ step: "shrink", from: 0.25, to: 0.5 });
      return new Promise((done) => (end = done));
    };
    const { container } = render(<CompressPdf locale="en" ui={en.ui} t={en.tools.compressPdf.ui} appUrl={appUrl} targets={[{ bytes: 100_000, label: "100 KB" }]} />);
    choose(container, [pdf("photos.pdf")]);
    const compress = await screen.findByRole("button", { name: en.tools.compressPdf.ui.compress });
    fireEvent.click(compress);
    await waitFor(() => expect(screen.getByRole("status").textContent).toContain(en.ui.steps.shrink));
    expect(compress).toHaveProperty("disabled", true);
    fireEvent.click(screen.getByRole("button", { name: en.ui.stop }));
    expect((signal!.reason as { now?: boolean }).now).toBe(true);
    expect(compress).toHaveProperty("disabled", false);
    end({ pdf: new Uint8Array(1), bytes: 1, achieved: true });
    await new Promise((go) => setTimeout(go, 20));
    expect(screen.queryByRole("button", { name: en.ui.downloadPdf })).toBeNull();
  });
});

describe("a locked file that is small enough", () => {
  it("is not called ready to use in the same breath as locked", async () => {
    jobs.compress = async () => Promise.reject(pdfError("encrypted"));
    const { container } = render(<CompressPdf locale="en" ui={en.ui} t={en.tools.compressPdf.ui} appUrl={appUrl} targets={[{ bytes: 100_000, label: "100 KB" }]} />);
    choose(container, [pdf("locked.pdf")]);
    await screen.findByText(/You can use it as it is/);
    fireEvent.click(screen.getByRole("button", { name: en.tools.compressPdf.ui.compress }));
    await waitFor(() => expect(screen.getByRole("status").textContent).toContain("locked.pdf is password-protected"));
    expect(screen.queryByText(/You can use it as it is/)).toBeNull();
  });
});

describe("pictures for a PDF", () => {
  it("say which one can't be opened when it is added, and the rest are there", async () => {
    jobs.size = async ({ file }: { file: File }) => (file.name.endsWith(".HEIC") ? Promise.reject(Object.assign(new Error("no"), { name: "DecodeError", kind: "heic" })) : { width: 30, height: 40 });
    const { container } = render(<JpgToPdf locale="en" ui={en.ui} t={en.tools.jpgToPdf.ui} appUrl={appUrl} />);
    choose(container, [new File(["a"], "one.jpg"), new File(["b"], "IMG_0001.HEIC"), new File(["c"], "two.jpg")]);
    await screen.findByText("two.jpg");
    await waitFor(() => expect(document.body.textContent).toContain("IMG_0001.HEIC is an HEIC photo"));
    expect(screen.getByText("one.jpg")).toBeTruthy();
    expect(document.body.textContent).toContain("save the photo as JPG first");
    expect(screen.getByRole("button", { name: en.tools.jpgToPdf.ui.create })).toHaveProperty("disabled", false);
  });

  it("are shown as small as the row they are in: a photo is 4000 pixels high, and would cover the tool", async () => {
    const style = document.head.appendChild(document.createElement("style"));
    style.textContent = readFileSync("src/styles/tool.css", "utf8");
    jobs.size = async () => ({ width: 3000, height: 4000 });
    const { container } = render(<JpgToPdf locale="en" ui={en.ui} t={en.tools.jpgToPdf.ui} appUrl={appUrl} />);
    choose(container, [new File(["a"], "one.jpg")]);
    await screen.findByText("one.jpg");
    const picture = container.querySelector(".file-row img")!;
    const { width, height, objectFit } = getComputedStyle(picture);
    expect([width, height, objectFit]).toEqual(["100%", "100%", "cover"]);
    expect(getComputedStyle(picture.parentElement!).overflow).toBe("hidden");
    style.remove();
  });
});
