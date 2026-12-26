import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, configure, fireEvent, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { Box, FormulaReading } from "@freedomscan/ocr/formula";
import type { NetState } from "../src/lib/read/netState.ts";
import type { Ink } from "../src/lib/read/formula.ts";
import { paths } from "../src/app/paths.ts";
import { mathMl, typeset } from "../src/lib/math.ts";
import { docPage } from "../../../packages/ocr/test/helpers.ts";
import { pdfFile, renderApp, samplePdf } from "./helpers.tsx";

configure({ asyncUtilTimeout: 30_000 });

const ROOTS = "x=\\frac{-b\\pm\\sqrt{b^2-4ac}}{2a}";
const known = vi.hoisted(() => ({
  net: { kind: "stored", bytes: 1 } as NetState,
  ink: { marks: [[0.2, 0.3, 0.4, 0.6], [0.45, 0.3, 0.8, 0.6]], one: [0.2, 0.3, 0.8, 0.6] } as Ink,
  /** What the network answers, one after the other. */
  says: [] as (FormulaReading | Error)[],
  asked: [] as Box[],
  fetched: 0,
  pages: [] as unknown[],
}));
vi.mock("../src/lib/read/formula.ts", () => ({
  formulaState: async () => known.net,
  useFormulaState: () => known.net,
  prepareFormula: async () => {
    known.fetched++;
    known.net = { kind: "stored", bytes: 1 };
  },
  forgetFormula: async () => undefined,
  inkOn: async () => known.ink,
  readFormulaAt: async (_: Blob, box: Box) => {
    known.asked.push(box);
    const said = known.says.shift();
    if (said instanceof Error) throw said;
    return said ?? { tex: "a+b", trust: "good" };
  },
  paperOf: () => "rgb(255 255 255)",
  cut: async () => ({ toBlob: (done: (b: Blob) => void) => done(new Blob(["x"], { type: "image/png" })) }),
}));
vi.mock("../src/lib/read/reader.ts", () => ({ readerState: async () => ({ kind: "missing", bytes: 1 }), useReaderState: () => null, prepareReader: async () => undefined, forgetReader: async () => undefined, readPicture: async () => Promise.reject(new Error("not asked for")) }));
vi.mock("../src/lib/read/document.ts", () => ({ openDocument: async () => ({ document: { pages: known.pages }, unread: [], readPage: async () => null, close: async () => undefined }) }));
vi.mock("../src/lib/pdfjs.ts", async (original) => ({
  ...(await original<typeof import("../src/lib/pdfjs.ts")>()),
  openPdf: async () => ({ getPage: async () => ({ getViewport: () => ({ width: 595, height: 842 }) }), loadingTask: { destroy: async () => undefined } }),
  renderPageToCanvas: async () => ({ canvas: { width: 1000, height: 1400, toBlob: (done: (b: Blob) => void) => done(new Blob(["x"], { type: "image/jpeg" })) } }),
}));
vi.mock("../src/lib/codec.ts", async (original) => ({ ...(await original<typeof import("../src/lib/codec.ts")>()), blobToCanvas: async () => ({ width: 1000, height: 400 }) }));

const photo = (name = "formula.png") => new File(["x"], name, { type: "image/png" });
async function open(...files: File[]) {
  const user = userEvent.setup();
  const copied: string[] = [];
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (s: string) => void copied.push(s) } });
  await renderApp(paths.tool("formula"));
  const input = await screen.findByTestId("tool-file-input");
  if (files.length) await user.upload(input, files);
  return { user, copied };
}
const field = () => screen.findByRole<HTMLTextAreaElement>("textbox", { name: "Formula in LaTeX" });

beforeEach(() => {
  Object.assign(known, { net: { kind: "stored", bytes: 1 }, ink: { marks: [[0.2, 0.3, 0.4, 0.6], [0.45, 0.3, 0.8, 0.6]], one: [0.2, 0.3, 0.8, 0.6] }, says: [], asked: [], fetched: 0, pages: [] });
  // happy-dom has no layout: the desk gets a size, so that frames have a place.
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(500);
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(700);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("formulas to LaTeX", () => {
  it("reads a picture of one formula by itself, after asking for the download", async () => {
    known.net = { kind: "missing", bytes: 39_000_000 };
    known.says = [{ tex: `${ROOTS},`, trust: "good" }];
    const { user, copied } = await open(photo());
    expect(await screen.findByText(/One download first: 3\d(?:\.\d)? ?MB/)).toBeTruthy();
    expect(known.fetched).toBe(0);
    await user.click(screen.getByRole("button", { name: "Download and read" }));
    // Without the comma of the sentence it stood in.
    expect((await field()).value).toBe(ROOTS);
    expect(known.asked).toEqual([[0.2, 0.3, 0.8, 0.6]]);

    await user.click(screen.getByRole("button", { name: "Copy LaTeX" }));
    await user.click(screen.getByRole("button", { name: "Copy MathML" }));
    expect(copied[0]).toBe(ROOTS);
    expect(copied[1]).toMatch(/^<math xmlns="http:\/\/www\.w3\.org\/1998\/Math\/MathML"[\s\S]*<mfrac>[\s\S]*<msqrt>[\s\S]*<\/math>$/);
    expect(copied[1]).not.toMatch(/annotation|semantics/);
  });

  it("says when it isn't sure, and takes what is typed", async () => {
    known.says = [{ tex: "x^2+1", trust: "check" }];
    const { user, copied } = await open(photo());
    expect(await screen.findByText("Not quite sure. Compare it with the picture.")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "It’s right" }));
    expect(screen.queryByText("Not quite sure. Compare it with the picture.")).toBeNull();

    fireEvent.change(await field(), { target: { value: "\\frac{x" } });
    expect(await screen.findByText("Not finished yet")).toBeTruthy();
    // LaTeX that isn't finished has no MathML, but it can be taken along.
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Copy MathML" }).disabled).toBe(true);
    await user.click(screen.getByRole("button", { name: "Copy LaTeX" }));
    expect(copied).toEqual(["\\frac{x"]);
  });

  it("shows no guess where nothing could be read", async () => {
    known.says = [{ tex: "", trust: "none" }];
    await open(photo());
    expect(await screen.findByText("Couldn’t be read. Type it, or draw a closer frame.")).toBeTruthy();
    expect((await field()).value).toBe("");
    cleanup();
    known.says = [new Error("out of memory")];
    await open(photo());
    expect(await screen.findByText("Couldn’t be read. Type it, or draw a closer frame.")).toBeTruthy();
  });

  it("finds the formulas of a PDF without a download, reads them all, and copies them together", async () => {
    known.pages = [docPage(["The sum is known.", "y = 3x + 1", "And so is this one.", "z = 2x - 5"], { width: 1000, height: 1400 })];
    known.ink = { marks: [], one: null };
    known.says = [{ tex: "y=3x+1", trust: "good" }, { tex: "z=2x-5", trust: "good" }];
    const { user, copied } = await open(pdfFile("maths.pdf", samplePdf(["x"])));
    const all = await screen.findByRole("button", { name: "Read 2 formulas" });
    expect(known.asked).toEqual([]);
    await user.click(all);
    await user.click(await screen.findByRole("button", { name: "Copy all as LaTeX" }));
    expect(copied).toEqual(["y=3x+1\n\nz=2x-5"]);
    // The other one opens, and goes, and comes back.
    await user.click(screen.getByRole("button", { name: "Formula 2" }));
    expect((await field()).value).toBe("z=2x-5");
    await user.click(screen.getByRole("button", { name: "Remove" }));
    expect((await field()).value).toBe("y=3x+1");
    expect(screen.queryByRole("button", { name: "Formula 2" })).toBeNull();
    // … at its old place, and open again.
    await user.click(await screen.findByRole("button", { name: "Undo" }));
    await waitFor(async () => expect((await field()).value).toBe("z=2x-5"));
    expect(screen.getByRole("button", { name: "Formula 1" })).toBeTruthy();
  });

  it("reads what a frame is drawn around, tightened to its ink", async () => {
    known.ink = { marks: [[0.3, 0.4, 0.5, 0.5], [0.05, 0.05, 0.9, 0.08]], one: null };
    known.says = [{ tex: "a^2", trust: "good" }];
    await open(photo("page.png"));
    expect(await screen.findByText("Draw around a formula")).toBeTruthy();
    const view = document.querySelector<HTMLElement>(".page-view--draw")!;
    // 1000 × 400 px in a desk of 500 × 700: half as large, 250 px from the top.
    const at = (x: number, y: number) => ({ clientX: x, clientY: 250 + y, button: 0, pointerId: 1 });
    fireEvent.pointerDown(view, at(100, 60));
    fireEvent.pointerMove(view, at(200, 90));
    fireEvent.pointerMove(view, at(290, 120));
    fireEvent.pointerUp(view, at(290, 120));
    expect((await field()).value).toBe("a^2");
    const [x0, y0, x1, y1] = known.asked[0]!;
    expect([x0 > 0.28 && x0 <= 0.3, y0 > 0.37 && y0 <= 0.4, x1 >= 0.5 && x1 < 0.52, y1 >= 0.5 && y1 < 0.53]).toEqual([true, true, true, true]);
  });

  it("reads a whole picture for those who can't drag", async () => {
    known.ink = { marks: [[0.3, 0.4, 0.5, 0.5], [0.52, 0.42, 0.6, 0.5]], one: null };
    known.says = [{ tex: "b^2", trust: "good" }];
    const { user } = await open(photo("page.png"));
    await user.click(await screen.findByRole("button", { name: "Read the whole picture" }));
    expect((await field()).value).toBe("b^2");
    const [x0, , x1] = known.asked[0]!;
    expect([x0 > 0.28 && x0 <= 0.3, x1 >= 0.6 && x1 < 0.62]).toEqual([true, true]);
  });

  it("goes into a Word file, all of them together", async () => {
    known.says = [{ tex: ROOTS, trust: "good" }];
    const { user } = await open(photo());
    await field();
    const files: Blob[] = [];
    vi.spyOn(URL, "createObjectURL").mockImplementation((b) => (files.push(b as Blob), "blob:x"));
    await user.click(await screen.findByRole("button", { name: "Download Word" }));
    const word = files.find((f) => f.type.includes("wordprocessingml"));
    expect(new TextDecoder().decode(await word!.arrayBuffer())).toContain("<m:rad>");
  });

  it("takes screenshots from the clipboard, one after the other", async () => {
    known.says = [{ tex: "a", trust: "good" }, { tex: "b", trust: "good" }];
    await open();
    const paste = () => fireEvent.paste(window, { clipboardData: { files: [photo("image.png")] } });
    paste();
    expect((await field()).value).toBe("a");
    expect(screen.getByText("Screenshot")).toBeTruthy();
    paste();
    await waitFor(async () => expect((await field()).value).toBe("b"));
    expect(screen.getByText("Page 2 of 2")).toBeTruthy();
    expect(screen.getByText("Screenshot and 1 more")).toBeTruthy();
  });

  it("can still be typed where nothing reads formulas", async () => {
    known.net = { kind: "none" };
    await open(photo());
    expect(await screen.findByText("This browser can’t read formulas. You can type them yourself.")).toBeTruthy();
    fireEvent.change(await field(), { target: { value: "e^{i\\pi}+1=0" } });
    await waitFor(() => expect(document.querySelector(".fm-card .katex")).toBeTruthy());
  });
});

describe("LaTeX for the screen and for other programs", () => {
  it("is never markup of somebody else's", () => {
    expect(typeset("\\text{<img src=x onerror=alert(1)>}")).not.toContain("<img");
    expect(mathMl("\\text{<b>}")).not.toContain("<b>");
    // Commands that would fetch or link something stay off.
    expect(typeset("\\href{javascript:alert(1)}{x}") ?? "").not.toMatch(/href=/);
    expect(typeset("\\includegraphics{https://example.org/x.png}") ?? "").not.toMatch(/<img/);
  });
  it("is nothing as long as it isn't finished", () => {
    for (const tex of ["", "  ", "\\frac{a}{", "x_"]) expect([typeset(tex), mathMl(tex)]).toEqual([null, null]);
  });
});
