import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { getPdfInfo } from "@freedomscan/pdf";
import { nextStep, type Cleaned, type ExamPage } from "../src/features/tools/exam.ts";
import { FULL_FRAME } from "../src/lib/scan/helpers.ts";
import { pdfFile, renderApp, samplePdf } from "./helpers.tsx";

/** The scan engine, as far as an exam paper needs it. */
const engine = vi.hoisted(() => ({
  calls: [] as { op: string; arg: Record<string, any> }[],
  network: true,
  unsure: false,
  /** What is put right on the paper of a photo. */
  paper: {} as Record<string, unknown>,
  /** The head of a JPEG: enough to be put into a PDF. */
  sheet: (w: number, h: number) => new Uint8Array([0xff, 0xd8, 0xff, 0xc0, 0, 17, 8, h >> 8, h & 255, w >> 8, w & 255, 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1, 0xff, 0xd9]),
}));
vi.mock("../src/lib/scan/client.ts", () => {
  let n = 0;
  const size = { width: 1000, height: 1414 };
  return {
    scanKey: (prefix: string) => `${prefix}-${++n}`,
    releaseScans: vi.fn(),
    scan: async (op: string, arg: Record<string, any>) => {
      engine.calls.push({ op, arg });
      if (op === "photo") return new Promise(() => {});
      if (op === "examLoad") {
        if (arg.source.name === "broken.jpg") throw new Error("not a picture");
        return { view: engine.sheet(100, 141), ...size, found: !engine.unsure, needsCorners: engine.unsure, blurry: false, sheet: arg.repair === false ? {} : engine.paper, timings: {} };
      }
      if (op === "examProbe") return { blackInk: 0.02, timings: {} };
      if (op === "examBrush") return { bytes: engine.sheet(1000, 1414), ...size, timings: {} };
      const pixels = { pen: 9000, red: arg.keepRed ? 0 : 9000, pencil: 0, highlighter: 0, handwriting: 0, print: 50_000 };
      return { before: engine.sheet(1000, 1414), after: engine.sheet(1000, 1414), ...size, paper: [255, 255, 255], stats: { removedFraction: 0.01, printLevel: 0, segmenter: engine.network, pixels }, timings: {} };
    },
  };
});
vi.mock("../src/lib/read/writing.ts", () => ({ prepareWriting: async () => engine.network, findWriting: async () => null }));
vi.mock("../src/lib/pdfjs.ts", async (original) => ({
  ...(await original<typeof import("../src/lib/pdfjs.ts")>()),
  openPdf: async () => ({ getPage: async () => ({ getViewport: () => ({ width: 595, height: 842 }) }), loadingTask: { destroy: async () => undefined } }),
  renderPageToCanvas: async () => ({ canvas: { width: 2067, height: 2924, toBlob: (done: (b: Blob) => void) => done(new Blob(["page"], { type: "image/png" })) } }),
}));
const saved = vi.hoisted(() => [] as { name: string; bytes: Uint8Array }[]);
vi.mock("../src/lib/download.ts", async (original) => ({
  ...(await original<typeof import("../src/lib/download.ts")>()),
  downloadBytes: (bytes: Uint8Array, name: string) => void saved.push({ name, bytes }),
}));

beforeEach(() => {
  Object.assign(engine, { calls: [], network: true, unsure: false, paper: {} });
  saved.length = 0;
});

const photo = (name: string) => new File([engine.sheet(10, 14) as BlobPart], name, { type: "image/jpeg" });
const cleaned = () => engine.calls.filter((c) => c.op === "examClean").map((c) => c.arg);
const button = (name: string) => screen.getByRole<HTMLButtonElement>("button", { name });
const ready = () => waitFor(() => expect(button("Download PDF").disabled).toBe(false));

async function open(...files: File[]) {
  const user = userEvent.setup();
  renderApp("/tools/exam-clean");
  await user.upload(await screen.findByTestId("tool-file-input", {}, { timeout: 10_000 }), files);
  return user;
}

describe("what is to do next on an exam paper", () => {
  const choice = { keepRed: false, keepPencil: false, blackInk: false };
  const page = (key: string, more: Partial<ExamPage> = {}): ExamPage => ({ key, source: photo(key), quad: null, seen: null, made: null, strokes: [], brushed: null, ...more });
  const seen = { cut: "", view: new Blob(), width: 10, height: 14, found: true, needsCorners: false, blurry: false, sheet: {} };
  const made = { as: "|false|false|false" } as Cleaned;
  const next = (pages: ExamPage[], front = 0, c = choice) => {
    const step = nextStep(pages, front, c);
    return step && `${step.step} ${step.page.key}`;
  };

  it("is on the page that is looked at, then on those after it", () => {
    const pages = [page("a"), page("b"), page("c")];
    expect(next(pages, 1)).toBe("look b");
    pages[1] = page("b", { seen, made });
    expect(next(pages, 1)).toBe("look c");
    pages[2] = page("c", { seen });
    expect(next(pages, 1)).toBe("clean c");
    pages[2] = page("c", { failed: true });
    expect(next(pages, 1)).toBe("look a");
  });

  it("follows a change of mind, new corners and the brush", () => {
    const strokes = [{ points: [{ x: 1, y: 1 }], radius: 3, action: "erase" as const }];
    const done = page("a", { seen, made });
    expect(next([done])).toBeNull();
    expect(next([done], 0, { ...choice, keepRed: true })).toBe("clean a");
    expect(next([{ ...done, quad: FULL_FRAME }])).toBe("look a");
    expect(next([{ ...done, strokes }])).toBe("brush a");
    const brushed = { made, strokes, picture: new Blob() };
    expect(next([{ ...done, strokes, brushed }])).toBeNull();
    expect(next([{ ...done, strokes: [], brushed }])).toBeNull();
    // Cleaned anew: the strokes go on again.
    expect(next([{ ...done, made: { ...made }, strokes, brushed }])).toBe("brush a");
  });
});

describe("the exam paper tool", () => {
  it("cleans photos and every page of a PDF, and makes one PDF of them", async () => {
    const user = await open(pdfFile("Maths.pdf", samplePdf(["Maths"], 2)), photo("extra.jpg"));
    await screen.findByText("Page 1 of 3");
    await ready();
    expect(cleaned().map((c) => c.flat)).toEqual([true, true, false]);
    screen.getByText("Answers");
    screen.getByText("Red-pen marking");
    // The network decides: nothing about black pen.
    expect(screen.queryByText(/Black pen/)).toBeNull();

    await user.click(button("Download PDF"));
    await waitFor(() => expect(saved).toHaveLength(1));
    expect(saved[0]!.name).toBe("Maths (Blank).pdf");
    const { pages } = await getPdfInfo(saved[0]!.bytes);
    expect(pages).toHaveLength(3);
    // A page of the PDF is as wide as it was.
    expect(pages[0]!.widthPt).toBeCloseTo(595, 0);
  });

  it("does it again with the marking kept", async () => {
    const user = await open(photo("a.jpg"), photo("b.jpg"));
    await ready();
    await user.click(screen.getByRole("radio", { name: "Answers only" }));
    await waitFor(() => expect(cleaned()).toHaveLength(4));
    expect(cleaned().map((c) => c.keepRed)).toEqual([false, false, true, true]);
    await waitFor(() => expect(screen.queryByText("Red-pen marking")).toBeNull());
  });

  it("goes by the ink where the network can't be had, and says what stays", async () => {
    engine.network = false;
    const user = await open(photo("a.jpg"));
    await screen.findByText(/black pen are probably left/);
    await user.click(screen.getByRole("checkbox", { name: /Black pen too/ }));
    await waitFor(() => expect(cleaned().at(-1)).toMatchObject({ blackInk: true }));
  });

  it("puts brush strokes on the page and takes them back", async () => {
    const user = await open(photo("a.jpg"));
    await ready();
    await user.click(button("Erase"));
    const canvas = document.querySelector<HTMLCanvasElement>(".exam-sheet canvas")!;
    canvas.getBoundingClientRect = () => ({ left: 0, top: 0, width: 500, height: 707 }) as DOMRect;
    const at = (clientX: number, clientY: number) => ({ clientX, clientY, button: 0, isPrimary: true, pointerId: 1 });
    fireEvent.pointerDown(canvas, at(100, 50));
    fireEvent.pointerMove(canvas, at(150, 50));
    fireEvent.pointerUp(canvas, at(150, 50));
    await waitFor(() => expect(engine.calls.at(-1)!.op).toBe("examBrush"));
    const [stroke] = engine.calls.at(-1)!.arg.strokes;
    expect(stroke.action).toBe("erase");
    expect(stroke.points.map((p: { x: number; y: number }) => [p.x, Math.round(p.y)])).toEqual([[200, 100], [300, 100]]);
    await ready();
    const undo = button("Undo");
    await user.click(undo);
    expect(undo.disabled).toBe(true);
    await ready();
  });

  it("asks about a page it can't open, and goes on without it", async () => {
    const user = await open(photo("a.jpg"), photo("broken.jpg"), photo("c.jpg"));
    await screen.findByText("Page 2 can’t be opened");
    expect(button("Download PDF").disabled).toBe(true);
    await waitFor(() => expect(cleaned()).toHaveLength(2));
    await user.click(button("Next page"));
    await user.click(button("Remove page"));
    await screen.findByText("Page 2 of 2");
    await ready();
  });

  it("asks for the corners when the outline is not sure, once", async () => {
    engine.unsure = true;
    const user = await open(photo("a.jpg"));
    const dialog = await screen.findByRole<HTMLDialogElement>("dialog", { name: "Adjust corners" });
    await user.click(button("Cancel"));
    await waitFor(() => expect(dialog.open).toBe(false));
    await ready();
  });

  it("tells what was put right on the paper of a photo, and leaves it as it was on request", async () => {
    engine.paper = { fingers: true, bow: 0.01 };
    const user = await open(photo("held.jpg"));
    await ready();
    screen.getByText("Fingers removed");
    screen.getByText("Bent paper flattened");
    await user.click(screen.getByRole("checkbox", { name: "Flatten the paper, take off fingers and dark edges" }));
    await waitFor(() => expect(cleaned().at(-1)).toMatchObject({ repair: false }));
    await ready();
    expect(screen.queryByText("Fingers removed")).toBeNull();
    // It can be had again.
    expect(screen.getByRole<HTMLInputElement>("checkbox", { name: "Flatten the paper, take off fingers and dark edges" }).checked).toBe(false);
  });
});
