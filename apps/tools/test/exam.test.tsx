// @vitest-environment happy-dom
import type { ExamCleanOptions, HandwritingSegmentation, RgbaImage } from "@freedomscan/imaging";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import en from "../src/i18n/en.ts";
import { type Host, type Op, createEngine } from "../src/lib/photo/engine.ts";

const page: RgbaImage = { width: 90, height: 120, data: new Uint8ClampedArray(90 * 120 * 4).fill(255) };
const found: HandwritingSegmentation = { width: 90, height: 120, handwriting: new Uint8Array(90 * 120) };

/** The network as the test wants it: `arrive(true)` it is here, `arrive(false)` it won't come. */
let arrive: (ok: boolean) => void;
let tellProgress: ((done: number) => void) | undefined;
const prepareWriting = vi.fn((onProgress?: (done: number) => void) => {
  tellProgress = onProgress;
  return new Promise<boolean>((ok) => (arrive = ok));
});
const cleanExamPaper = vi.fn((image: RgbaImage, opts: ExamCleanOptions) => ({
  image,
  base: image,
  paperColor: [255, 255, 255],
  stats: { pixels: { pen: 0, red: 0, pencil: 0, highlighter: 0, handwriting: opts.blackInk === "remove" ? 400 : 0, print: 1000 } },
}));

/** The real jobs, on a photo that is the page already, with a library that only takes notes. */
const same = (x: RgbaImage) => x;
const engine = createEngine({
  imaging: { cleanExamPaper, detectDocument: () => ({ quad: [], whole: true }), assessQuality: () => ({ hints: [] }), inkPlane: same, withReadableLetters: same, resizeToFit: same, rotate: same, applyBrush: same },
  canvas: { scaleRgba: same, encodeRgba: async () => new Uint8Array(3), toPicture: async ({ width, height }: RgbaImage) => ({ width, height }) },
  decode: async () => page,
  findWriting: async () => found,
  writingSide: 1600,
  memory: 1e8,
} as unknown as Host);
let ids = 0;
vi.mock("../src/islands/shared/engine.ts", () => ({
  work: async (op: Op, arg: never) => (engine[op] as unknown as (arg: never, serving: object) => Promise<unknown>)(arg, { at: async () => undefined }),
  loadWriting: async () => ({ prepareWriting }),
  nextId: () => `pg${++ids}`,
  pagesToPdf: () => new Uint8Array(3),
}));

const { default: ExamCleaner } = await import("../src/islands/ExamCleaner.tsx");
const t = en.tools.examCleaner.ui;

/** How the pages were cleaned, a letter each: `n` by the network, `c` by the colour of the ink. */
const ways = () => cleanExamPaper.mock.calls.map(([, o]) => (o.segmentation ? "n" : "c")).join("");
async function pick(): Promise<HTMLElement> {
  const { container } = render(<ExamCleaner locale="en" ui={en.ui} t={t} pages={en.tools.photoToScan.ui} appUrl="https://app.example" />);
  fireEvent.change(container.querySelector('input[type="file"]')!, { target: { files: [new File(["photo"], "maths.jpg", { type: "image/jpeg" })] } });
  await screen.findByText(t.cleaned);
  await waitFor(() => expect(prepareWriting).toHaveBeenCalledTimes(1));
  return container;
}
const loading = () => document.body.textContent?.includes("Loading handwriting detection") ?? false;

beforeEach(() => vi.clearAllMocks());
afterEach(cleanup);

describe("a blank exam paper", () => {
  it("waits a moment for the network and is cleaned once, black pen too", async () => {
    await pick();
    expect(cleanExamPaper).not.toHaveBeenCalled();
    await act(async () => arrive(true));
    await waitFor(() => expect(ways()).toBe("nn")); // the page and its thumbnail
    expect(screen.queryByLabelText(t.blackInk)).toBeNull();
    expect(loading()).toBe(false);
  });

  it("shows what the colours tell when the network takes its time, and is cleaned again when it is here", async () => {
    await pick();
    await waitFor(() => expect(ways()).toBe("cc"), { timeout: 3000 });
    act(() => tellProgress?.(0.4));
    expect(document.body.textContent).toContain("40%");
    // No word about black ink: it is about to go.
    expect(screen.queryByLabelText(t.blackInk)).toBeNull();
    expect(screen.queryByText(t.blackInkLikely)).toBeNull();
    await act(async () => arrive(true));
    await waitFor(() => expect(ways()).toBe("ccnn"));
    expect(loading()).toBe(false);
  });

  it("offers the old way for black ink where there is no network, and says when some is left", async () => {
    await pick();
    await act(async () => arrive(false));
    await waitFor(() => expect(screen.getByText(t.blackInkLikely)).toBeTruthy());
    expect(ways()).toMatch(/^c+$/);
    fireEvent.click(screen.getByLabelText(t.blackInk));
    await waitFor(() => expect(cleanExamPaper.mock.calls.at(-1)![1].blackInk).toBe("remove"));
  });
});
