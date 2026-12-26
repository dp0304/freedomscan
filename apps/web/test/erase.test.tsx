import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { extractText, getPdfInfo } from "@freedomscan/pdf";
import type { RgbaImage } from "@freedomscan/imaging";
import { asItWas, EraseDesk, erasedPdf, erasePages, inkLeft } from "../src/features/tools/erase.ts";
import type { PdfSource } from "../src/features/tools/common.tsx";
import { canvasOf, installCanvas, pixelsOf } from "./canvas.ts";
import { pdfFile, renderApp, samplePdf } from "./helpers.tsx";

installCanvas();

const W = 600;
const H = 848;
const STAMP = { x: 380, y: 600, r: 60 };

/** Paper with lines of words, and a red ring over nothing. */
const page = (): RgbaImage => {
  const data = new Uint8ClampedArray(W * H * 4).fill(255);
  const dot = (x: number, y: number, c: readonly number[]) => data.set(c, (y * W + x) * 4);
  for (let line = 80; line < 480; line += 40) {
    for (let word = 60; word < 500; word += 70) {
      for (let x = word; x < word + 48; x++) for (let y = line; y < line + 14; y++) if ((x - word) % 8 < 3 || y - line < 2) dot(x, y, [30, 30, 34]);
    }
  }
  for (let y = STAMP.y - 70; y < STAMP.y + 70; y++) {
    for (let x = STAMP.x - 70; x < STAMP.x + 70; x++) {
      const d = Math.hypot(x - STAMP.x, y - STAMP.y);
      if (Math.abs(d - STAMP.r) < 3 || d < 12) dot(x, y, [205, 30, 40]);
    }
  }
  return { width: W, height: H, data };
};

/** What is on the canvas of a photo or a PDF's page. */
const drawing = vi.hoisted(() => ({ photo: null as (() => HTMLCanvasElement) | null, page: null as ((n: number, canvas: HTMLCanvasElement) => void) | null }));
vi.mock("../src/lib/codec.ts", async (original) => ({
  ...(await original<typeof import("../src/lib/codec.ts")>()),
  blobToCanvas: async (file: File) => {
    if (file.name === "broken.jpg") throw new Error("not a picture");
    return drawing.photo!();
  },
}));
vi.mock("../src/lib/pdfjs.ts", async (original) => ({
  ...(await original<typeof import("../src/lib/pdfjs.ts")>()),
  openPdf: async () => ({ getPage: async () => ({ getViewport: () => ({ width: 612, height: 792 }) }), loadingTask: { destroy: async () => undefined } }),
  renderPageToCanvas: async (_: unknown, n: number, _scale: number, canvas: HTMLCanvasElement) => {
    drawing.page!(n, canvas);
    return { canvas };
  },
}));
const saved = vi.hoisted(() => [] as { name: string; bytes: Uint8Array; mime?: string }[]);
vi.mock("../src/lib/download.ts", async (original) => ({
  ...(await original<typeof import("../src/lib/download.ts")>()),
  downloadBytes: (bytes: Uint8Array, name: string, mime?: string) => void saved.push({ name, bytes, ...(mime ? { mime } : {}) }),
}));

const photo = (name: string, type = "image/jpeg") => new File(["x"], name, { type });
/** How much there is that isn't paper. */
const inkOn = (canvas: HTMLCanvasElement) => {
  const { data } = pixelsOf(canvas);
  let red = 0;
  let black = 0;
  for (let i = 0; i < data.length; i += 4) {
    if (data[i]! > 150 && data[i + 1]! < 120) red++;
    else if (data[i]! < 110) black++;
  }
  return { red, black };
};
const fill = (canvas: HTMLCanvasElement, img: RgbaImage) => {
  [canvas.width, canvas.height] = [img.width, img.height];
  pixelsOf(canvas).data.set(img.data);
};

beforeEach(() => {
  drawing.photo = () => canvasOf(page());
  drawing.page = (_, canvas) => fill(canvas, page());
  saved.length = 0;
});

/** Until everything that was begun is done. */
const quiet = (desk: EraseDesk) => waitFor(() => expect([desk.get().opening, desk.get().marks.length]).toEqual([false, 0]), { timeout: 10_000 });
const canvasIn = (desk: EraseDesk) => desk.get().canvas!;
const onStamp = { kind: "tap", at: { x: STAMP.x + STAMP.r, y: STAMP.y }, radius: 9 } as const;

describe("a page that things are taken off", () => {
  it("loses the whole stamp by one tap, gets it back and loses it again", async () => {
    const desk = new EraseDesk(erasePages([], [photo("a.jpg")]));
    desk.show(0);
    await quiet(desk);
    const before = inkOn(canvasIn(desk));
    expect(before.red).toBeGreaterThan(1500);

    desk.mark(onStamp);
    expect(desk.get().marks).toHaveLength(1);
    await quiet(desk);
    expect(inkOn(canvasIn(desk))).toEqual({ red: 0, black: before.black });
    const clean = new Uint8ClampedArray(pixelsOf(canvasIn(desk)).data);

    desk.undo();
    await waitFor(() => expect(desk.get().pages[0]!.gone).toHaveLength(0));
    expect(pixelsOf(canvasIn(desk)).data).toEqual(page().data);
    desk.redo();
    await waitFor(() => expect(desk.get().pages[0]!.gone).toHaveLength(1));
    expect(pixelsOf(canvasIn(desk)).data).toEqual(clean);

    // Held to compare, it is as it came; and only as long as it is held.
    desk.compare(true);
    expect(pixelsOf(canvasIn(desk)).data).toEqual(page().data);
    desk.compare(false);
    expect(pixelsOf(canvasIn(desk)).data).toEqual(clean);
  });

  it("goes on from where undo left it, in the engine too", async () => {
    const desk = new EraseDesk(erasePages([], [photo("a.jpg")]));
    desk.show(0);
    desk.mark(onStamp);
    desk.undo();
    desk.mark({ kind: "box", box: { x: 55, y: 74, width: 60, height: 26 } });
    await quiet(desk);
    // The word is gone and the stamp is there: the engine worked on the page that people see.
    const ink = inkOn(canvasIn(desk));
    expect(ink.red).toBe(inkOn(canvasOf(page())).red);
    expect(ink.black).toBeLessThan(inkOn(canvasOf(page())).black);
    expect(desk.get().pages[0]).toMatchObject({ gone: [{ x: expect.any(Number) }], undone: [] });
  });

  it("says when there was nothing, and a dab takes a grey spot that is no ink", async () => {
    const desk = new EraseDesk(erasePages([], [photo("a.jpg")]));
    desk.show(0);
    desk.mark({ kind: "tap", at: { x: 300, y: 790 }, radius: 9 });
    await quiet(desk);
    expect(desk.get()).toMatchObject({ missed: true, pages: [{ gone: [] }] });
    desk.mark(onStamp);
    expect(desk.get().missed).toBe(false);
    await quiet(desk);
    expect(desk.get().missed).toBe(false);
  });

  it("keeps what went off a page while another one is in view", async () => {
    const desk = new EraseDesk(erasePages([], [photo("a.jpg"), photo("b.jpg")]));
    desk.show(0);
    desk.mark(onStamp);
    await quiet(desk);
    const clean = new Uint8ClampedArray(pixelsOf(canvasIn(desk)).data);
    desk.show(1);
    await quiet(desk);
    expect(inkOn(canvasIn(desk)).red).toBeGreaterThan(1500);
    // It was finished before the next one was opened.
    expect(desk.get().pages[0]!.finished).toMatchObject({ width: W, height: H });
    desk.show(0);
    await quiet(desk);
    expect(pixelsOf(canvasIn(desk)).data).toEqual(clean);
    desk.undo();
    await waitFor(() => expect(inkOn(canvasIn(desk)).red).toBeGreaterThan(1500));
  });

  it("does not leave words in the PDF that are gone from the page, and copies the other pages", async () => {
    const bytes = samplePdf(["Rent agreement", "Account 5550199"], 3);
    const source: PdfSource = { name: "Lease", bytes, pages: 3 };
    const words = (await extractText(bytes, { pages: [2] }))[0]!.words;
    const of = (text: string) => words.find((w) => w.text === text)!.box;
    // The page at 300 dpi, as pictures of its words: strokes where they are.
    const [PX, PY] = [2550, 3300];
    drawing.page = (_, canvas) => {
      const img: RgbaImage = { width: PX, height: PY, data: new Uint8ClampedArray(PX * PY * 4).fill(255) };
      for (const { box } of words) {
        const [x0, y0, x1, y1] = [box[0] * PX, box[1] * PY, box[2] * PX, box[3] * PY].map(Math.round) as [number, number, number, number];
        for (let y = y0 + 12; y < y1 - 12; y++) for (let x = x0; x < x1; x++) if ((x - x0) % 24 < 8) img.data.set([20, 20, 20], (y * PX + x) * 4);
      }
      fill(canvas, img);
    };
    const desk = new EraseDesk(erasePages([source], []));
    desk.show(1);
    const [x0, y0, x1, y1] = of("5550199");
    desk.mark({ kind: "box", box: { x: x0 * PX - 6, y: y0 * PY, width: (x1 - x0) * PX + 12, height: (y1 - y0) * PY } });
    await quiet(desk);
    expect(desk.get().pages[1]!.gone).toHaveLength(1);

    const pdf = await erasedPdf(await desk.finish(), "Lease");
    const info = await getPdfInfo(pdf);
    expect(info.pages.map((p) => Math.round(p.widthPt))).toEqual([612, 612, 612]);
    const text = (await extractText(pdf)).map((p) => p.text.replace(/\s+/g, " ").trim());
    expect(text[0]).toContain("Account 5550199");
    expect(text[1]).toContain("Rent agreement Account");
    expect(text[1]).not.toContain("5550199");
    expect(text[2]).toContain("Account 5550199");
    expect(new TextDecoder("latin1").decode(pdf)).not.toContain("5550199 ");
  });

  it("tells the ink of a word from the paper around it, dark on light or light on dark", () => {
    const strip = (paper: number, ink: number, upTo: number): RgbaImage => {
      const data = new Uint8ClampedArray(100 * 10 * 4).fill(255);
      for (let i = 0; i < 1000; i++) data.fill(i % 100 < upTo && (i % 100) % 5 === 0 ? ink : paper, i * 4, i * 4 + 3);
      return { width: 100, height: 10, data };
    };
    expect(inkLeft(strip(240, 20, 100), strip(240, 20, 100))).toBe(1);
    expect(inkLeft(strip(240, 20, 100), strip(240, 20, 50))).toBeCloseTo(0.5);
    expect(inkLeft(strip(30, 230, 100), strip(30, 230, 0))).toBe(0);
    // Pieces that lie over each other are taken back in turn.
    const piece = (v: number) => ({ width: 2, height: 1, data: new Uint8ClampedArray(8).fill(v) });
    const now = { width: 4, height: 1, data: new Uint8ClampedArray(16).fill(9) };
    const was = asItWas(now, { x: 10, y: 0, width: 4, height: 1 }, [
      { x: 10, y: 0, before: piece(1), after: piece(9) },
      { x: 11, y: 0, before: piece(2), after: piece(9) },
    ]);
    expect([...was.data].filter((_, i) => i % 4 === 0)).toEqual([1, 1, 2, 9]);
  });
});

describe("the eraser", () => {
  const button = (name: string) => screen.getByRole<HTMLButtonElement>("button", { name });
  const open = async (...files: File[]) => {
    const user = userEvent.setup();
    renderApp("/tools/erase");
    await user.upload(await screen.findByTestId("tool-file-input", {}, { timeout: 10_000 }), files);
    const marks = await waitFor(() => {
      const el = document.querySelector(".board__marks--brush");
      expect(el).not.toBeNull();
      return el as SVGSVGElement;
    });
    marks.getBoundingClientRect = () => ({ left: 0, top: 0, width: W / 2, height: H / 2 }) as DOMRect;
    const at = (x: number, y: number) => ({ clientX: x / 2, clientY: y / 2, button: 0, isPrimary: true, pointerId: 1 });
    const click = (x: number, y: number) => {
      fireEvent.pointerDown(marks, at(x, y));
      fireEvent.pointerUp(marks, at(x, y));
    };
    const drag = (...points: [number, number][]) => {
      fireEvent.pointerDown(marks, at(...points[0]!));
      for (const p of points.slice(1)) fireEvent.pointerMove(marks, at(...p));
      fireEvent.pointerUp(marks, at(...points.at(-1)!));
    };
    return { user, click, drag };
  };

  it("gives a photo back as a photo, once something is gone", async () => {
    const { user, click } = await open(photo("letter.jpg"));
    expect(button("Download picture").disabled).toBe(true);
    expect(button("Undo").disabled).toBe(true);
    click(STAMP.x + STAMP.r, STAMP.y);
    await screen.findByText("1 place erased", {}, { timeout: 10_000 });
    await user.click(button("Download picture"));
    await waitFor(() => expect(saved).toHaveLength(1));
    expect(saved[0]).toMatchObject({ name: "letter (erased).jpg", mime: "image/jpeg" });
    await user.click(button("Undo"));
    await waitFor(() => expect(button("Download picture").disabled).toBe(true));
    expect(button("Redo").disabled).toBe(false);
  });

  it("takes what is painted over or boxed, by its size on the page and not on the screen", async () => {
    const { user, drag } = await open(photo("letter.png", "image/png"));
    drag([55, 87], [90, 87], [112, 87]);
    await screen.findByText("1 place erased", {}, { timeout: 10_000 });
    await user.click(screen.getByRole("radio", { name: "Box" }));
    screen.getByText(/Draw a box/);
    drag([120, 70], [190, 100]);
    await screen.findByText("2 places erased", {}, { timeout: 10_000 });
    await user.click(button("Download picture"));
    await waitFor(() => expect(saved[0]).toMatchObject({ name: "letter (erased).png", mime: "image/png" }));
  });

  it("makes a PDF of a PDF, and says which pages it left alone", async () => {
    const { user, click } = await open(pdfFile("Lease.pdf", samplePdf(["Lease"], 3)));
    click(STAMP.x + STAMP.r, STAMP.y);
    await screen.findByText("1 page changed. The others stay as they are.", {}, { timeout: 10_000 });
    await user.click(button("Download PDF"));
    await waitFor(() => expect(saved).toHaveLength(1), { timeout: 10_000 });
    expect(saved[0]!.name).toBe("Lease (erased).pdf");
    expect((await getPdfInfo(saved[0]!.bytes)).pageCount).toBe(3);
  });

  it("says that a picture can't be opened, and tries again", async () => {
    const user = userEvent.setup();
    renderApp("/tools/erase");
    await user.upload(await screen.findByTestId("tool-file-input", {}, { timeout: 10_000 }), [photo("broken.jpg")]);
    await screen.findAllByText("This page could not be opened");
    expect(button("Download picture").disabled).toBe(true);
    button("Try again");
  });
});
