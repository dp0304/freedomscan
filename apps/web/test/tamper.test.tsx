import { beforeEach, describe, expect, it, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { imagesToPdf } from "@freedomscan/pdf";
import type { PdfSign, PdfTraces } from "@freedomscan/pdf/traces";
import type { RgbaImage, TamperReport } from "@freedomscan/imaging";
import { buildMiniPdf } from "../src/lib/miniPdf.ts";
import type { PdfSource } from "../src/features/tools/common.tsx";
import { pageSources } from "../src/features/tools/pagePictures.ts";
import { TamperDesk } from "../src/features/tools/tamper.ts";
import { markedPage } from "../src/features/tools/tamperOut.ts";
import { notesOf, numbered, ofPdfPage, ofPicture } from "../src/features/tools/tamperReport.ts";
import { canvasOf, installCanvas, jpegHead } from "./canvas.ts";
import { pdfFile, renderApp, samplePdf } from "./helpers.tsx";

installCanvas();

const [W, H] = [960, 640];
/** A photo with grain all over, or with one small place that was painted over. */
const photo = (painted: boolean): RgbaImage => {
  const data = new Uint8ClampedArray(W * H * 4).fill(255);
  let seed = 7;
  const next = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const flat = painted && x >= 400 && x < 520 && y >= 240 && y < 304;
      const v = 205 + (flat ? 0 : Math.round((next() + next() + next() - 1.5) * 14));
      data.fill(v, (y * W + x) * 4, (y * W + x) * 4 + 3);
    }
  }
  return { width: W, height: H, data };
};

const shown = vi.hoisted(() => ({ pixels: null as ((turned: boolean) => RgbaImage) | null, asked: [] as boolean[] }));
vi.mock("../src/lib/codec.ts", async (original) => ({
  ...(await original<typeof import("../src/lib/codec.ts")>()),
  blobToCanvas: async () => canvasOf({ width: 96, height: 64, data: new Uint8ClampedArray(96 * 64 * 4).fill(255) }),
  storedPixels: async (blob: Blob, turned = true) => {
    if ((blob as File).name === "broken.jpg") throw new Error("not a picture");
    shown.asked.push(turned);
    return shown.pixels!(turned);
  },
}));
const drawn = vi.hoisted(() => ({ creator: "" }));
vi.mock("../src/lib/pdfjs.ts", async (original) => ({
  ...(await original<typeof import("../src/lib/pdfjs.ts")>()),
  openPdf: async () => ({
    getPage: async () => ({ getViewport: () => ({ width: 612, height: 792 }) }),
    getMetadata: async () => ({ info: { Creator: drawn.creator } }),
    loadingTask: { destroy: async () => undefined },
  }),
  renderPageToCanvas: async (_: unknown, _n: number, _scale: number, canvas: HTMLCanvasElement) => {
    [canvas.width, canvas.height] = [306, 396];
    return { canvas };
  },
}));
const saved = vi.hoisted(() => [] as { name: string; bytes: Uint8Array; mime?: string }[]);
vi.mock("../src/lib/download.ts", async (original) => ({
  ...(await original<typeof import("../src/lib/download.ts")>()),
  downloadBytes: (bytes: Uint8Array, name: string, mime?: string) => void saved.push({ name, bytes, ...(mime ? { mime } : {}) }),
}));

beforeEach(() => {
  shown.pixels = () => photo(false);
  shown.asked.length = 0;
  drawn.creator = "";
  saved.length = 0;
});

/** An invoice whose total lies under a white patch. */
const patched = () =>
  buildMiniPdf([
    {
      lines: [{ text: "Invoice 0042", at: { x: 60, y: 80 } }, { text: "Total 12,000.00", at: { x: 60, y: 200 }, size: 14 }, { text: "Thank you for your order", at: { x: 60, y: 300 } }],
      shapes: [{ kind: "rect", x: 90, y: 184, w: 100, h: 24, fill: "#ffffff", over: true }],
    },
  ]).bytes;
const source = (bytes: Uint8Array, pages = 1): PdfSource => ({ name: "Invoice", bytes, pages });
const checked = (desk: TamperDesk) => waitFor(() => expect(desk.get().pages.every((p) => p.report || p.failed)).toBe(true), { timeout: 15_000 });

describe("what the checks found, on the page", () => {
  const found = (over: Partial<TamperReport>): TamperReport => ({ level: "likely_edited", regions: [], notes: [], map: { width: 1, height: 1, data: new Uint8Array(1) }, ...over });

  it("lies where people see it, also of a photo that is turned and has a margin", () => {
    const report = found({ regions: [{ box: { x: 100, y: 0, width: 50, height: 40 }, reasons: ["painted", "compression"], score: 0.9 }] });
    expect(ofPicture(report, { width: 200, height: 400 }).signs).toEqual([{ box: [0.5, 0, 0.75, 0.1], why: ["painted", "compression"], strong: true }]);
    const [sign] = ofPicture(report, { width: 200, height: 400 }, 90, [0.1, 0.1, 0.9, 0.9]).signs;
    expect(sign!.box.map((v) => Math.round(v * 1000) / 1000)).toEqual([0.82, 0.5, 0.9, 0.7]);
  });

  it("tells of a copy once, and of two equal figures in one number not at all", () => {
    const [a, b] = [{ x: 0, y: 0, width: 40, height: 20 }, { x: 100, y: 100, width: 40, height: 20 }];
    const copy = found({ regions: [{ box: a, reasons: ["copied"], score: 0.7, twin: b }, { box: b, reasons: ["copied"], score: 0.7, twin: a }] });
    expect(ofPicture(copy, { width: 200, height: 200 }).signs).toMatchObject([{ why: ["copied"], strong: false, twin: [0.5, 0.5, 0.7, 0.6] }]);
    const same = found({ regions: [{ box: a, reasons: ["compression", "copied"], score: 0.9, twin: { ...a, x: 4 } }] });
    expect(ofPicture(same, { width: 200, height: 200 }).signs).toEqual([{ box: [0, 0, 0.2, 0.1], why: ["compression"], strong: true }]);
  });

  it("calls other words than before probably altered, and words that were only covered or added worth a look", () => {
    const sign = (kind: PdfSign["kind"], page: number, y: number, before: string, after: string): PdfSign => ({ kind, page, box: [0.1, y, 0.3, y + 0.02], before, after });
    const traces: PdfTraces = { signs: [sign("covered", 0, 0.5, "12,000", ""), sign("changed", 0, 0.5, "", "92,000"), sign("changed", 0, 0.2, "", "Paid"), sign("mixed", 1, 0.4, "", "456")], scans: [], additions: 1, signed: false, created: "2026-11-02T09:00:00", modified: "2026-11-02T09:01:00", editor: "iLovePDF" };
    expect(ofPdfPage(traces, 0)).toMatchObject({ level: "look_closer", signs: [{ why: ["covered", "changed"], strong: false, before: "12,000", after: "92,000" }, { why: ["changed"], strong: false, after: "Paid" }] });
    expect(ofPdfPage({ ...traces, signs: [sign("covered", 0, 0.5, "12,000", "92,000")] }, 0)).toMatchObject({ level: "likely_edited", signs: [{ strong: true }] });
    // Numbers go through all pages, from top to bottom; what the file says is told once. A minute between two dates is one saving.
    const reports = [ofPdfPage(traces, 0), null, ofPdfPage(traces, 1)];
    expect(numbered(reports).map((s) => [s.n, s.page, s.sign, s.after])).toEqual([
      [1, 0, 1, "Paid"],
      [2, 0, 0, "92,000"],
      [3, 2, 0, "456"],
    ]);
    expect(notesOf(reports)).toEqual([{ code: "editor", name: "iLovePDF" }, { code: "additions", count: 1 }]);
  });

  it("gets room for its words below the page on the copy that is passed on", () => {
    const page = canvasOf({ width: 600, height: 800, data: new Uint8ClampedArray(600 * 800 * 4) });
    const spots = [{ n: 1, box: [0, 0, 0.1, 0.1] as [number, number, number, number], strong: true }];
    const words = { title: "1 place probably altered", rows: [{ n: 1, strong: true, text: "Painted over" }], foot: ["A sign is not proof of a forgery."] };
    const small = markedPage(page, spots, words);
    expect(small.width).toBe(600);
    expect(small.height).toBeGreaterThan(900);
    expect(markedPage(page, spots, { ...words, rows: [...words.rows, { text: "What the file tells", more: "Saved with iLovePDF" }] }).height).toBeGreaterThan(small.height);
  });
});

describe("the check", () => {
  it("looks at the pixels as they were saved, and finds the place that was painted over", async () => {
    shown.pixels = () => photo(true);
    const desk = new TamperDesk(pageSources([], [new File([jpegHead(W, H) as BlobPart], "a.jpg", { type: "image/jpeg" })]));
    desk.show(0);
    desk.start();
    await checked(desk);
    const [page] = desk.get().pages;
    expect(page!.report!.signs).toMatchObject([{ why: ["painted"] }]);
    const [x0, y0, x1, y1] = page!.report!.signs[0]!.box;
    expect([x0 * W, y0 * H, x1 * W, y1 * H].map((v) => Math.round(v / 16) * 16)).toEqual([400, 240, 528, 304]);
    expect(page!.cuts).toHaveLength(1);
    expect(page!.heat).toMatchObject({ box: [0, 0, 1, 1] });
  });

  it("starts again at once after it was stopped", async () => {
    const desk = new TamperDesk(pageSources([source(patched())], []));
    desk.show(0);
    desk.start();
    await waitFor(() => expect(desk.get().working).toBe(0));
    desk.stop();
    expect(desk.get()).toMatchObject({ working: null, stopped: true });
    // The look that was cut short must not be taken for the answer.
    desk.start();
    await checked(desk);
    expect(desk.get().pages[0]).toMatchObject({ failed: false, report: { signs: [{ why: ["covered"] }] } });
  });

  it("reads a scanned page from the photo inside, unturned, and says when that photo was made by a scanner app", async () => {
    const jpeg = { bytes: jpegHead(W, H), mimeType: "image/jpeg" as const, width: W, height: H, dpi: 100 };
    const scan = await imagesToPdf([{ image: jpeg }]);
    drawn.creator = "Freedomscan";
    const desk = new TamperDesk(pageSources([source(scan)], []));
    desk.show(0);
    desk.start();
    await checked(desk);
    expect(shown.asked).toEqual([false]);
    expect(desk.get().pages[0]!.report).toMatchObject({ level: "none", signs: [], notes: [{ code: "scanned" }] });
  });
});

describe("the page of the check", () => {
  const open = async (...files: File[]) => {
    const user = userEvent.setup();
    renderApp("/tools/tamper");
    await user.upload(await screen.findByTestId("tool-file-input", {}, { timeout: 10_000 }), files);
    return user;
  };

  it("never calls a file genuine: nothing found is no proof, and there is nothing to pass on", async () => {
    const user = await open(pdfFile("letter.pdf", samplePdf(["Dear neighbour", "See you soon"])));
    await screen.findByRole("heading", { name: "No signs of editing" }, { timeout: 15_000 });
    screen.getByText(/That is no proof/);
    expect(screen.queryByRole("button", { name: /Download/ })).toBeNull();
    expect(document.querySelector(".verdict__tile")!.getAttribute("data-hue")).toBe("ink");
    await user.click(screen.getByRole("button", { name: "Check another file" }));
    await screen.findByTestId("tool-file-input");
  });

  it("shows the words under a patch, why that may be harmless, and passes the marked page on", async () => {
    const user = await open(pdfFile("invoice.pdf", patched()));
    await screen.findByRole("heading", { name: "1 place worth a closer look" }, { timeout: 15_000 });
    screen.getByText(/not proof of a forgery/);
    const place = within(screen.getByRole("list", { name: "Places that were found" }));
    // The first place is open by itself.
    const head = place.getByRole("button", { name: /Words under a patch/ });
    expect(head.getAttribute("aria-expanded")).toBe("true");
    place.getByText(/12,000\.00/);
    place.getByText("nothing");
    place.getByText(/blacked out like this on purpose/);
    await user.click(head);
    expect(head.getAttribute("aria-expanded")).toBe("false");
    await user.click(screen.getByRole("button", { name: "Download marked picture" }));
    await waitFor(() => expect(saved).toHaveLength(1));
    expect(saved[0]).toMatchObject({ name: "invoice (checked).jpg", mime: "image/jpeg" });
  });

  it("says which file could not be read, and tries again", async () => {
    const user = await open(new File(["x"], "broken.jpg", { type: "image/jpeg" }));
    await screen.findByRole("heading", { name: "1 page could not be checked" }, { timeout: 15_000 });
    expect(screen.queryByText("No signs of editing")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Try again" }));
    await screen.findByRole("heading", { name: "1 page could not be checked" }, { timeout: 15_000 });
  });
});
