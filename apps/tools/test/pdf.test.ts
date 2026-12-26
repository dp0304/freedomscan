import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Mark } from "../src/lib/jobs/wire.ts";
import { type PdfHost, createPdfEngine } from "../src/lib/pdf/engine.ts";
import { fakeWorkers, settle } from "./fake-worker.ts";

const file = new Blob(["%PDF-1.7"]);

describe("the jobs with a PDF", () => {
  /** What a job said while it worked. */
  function notes() {
    const marks: Mark[] = [];
    return { marks, serving: { at: async (step: Mark["step"], from: number, to: number) => void marks.push({ step, from, to }) } };
  }
  const forwards = (marks: Mark[]) => {
    let at = 0;
    for (const { from, to } of marks) {
      expect(from).toBeGreaterThanOrEqual(at);
      expect(to).toBeGreaterThanOrEqual(from);
      expect(to).toBeLessThanOrEqual(1);
      at = from;
    }
  };

  it("tell how far the pictures are, and then the pages that have to become pictures", async () => {
    type Compress = PdfHost["pdf"]["compressPdf"];
    const drawn: { page: number; dpi: number; first: boolean }[] = [];
    // As packages/pdf goes about it: every picture, then a round of pages for each quality until it fits.
    const compressPdf = (async (bytes, _, deps) => {
      for (let i = 0; i < 4; i++) {
        await deps.checkpoint?.();
        deps.onProgress?.(i / 4);
      }
      for (const dpi of [150, 110]) {
        for (let page = 0; page < 3; page++) {
          await deps.checkpoint?.();
          await deps.rasterizer!.renderPage(bytes, page, { dpi });
        }
      }
      return { pdf: bytes, bytes: bytes.length, achieved: true };
    }) as Compress;
    const engine = createPdfEngine({
      pdf: { compressPdf, getPdfInfo: async () => ({ pageCount: 3 }) } as unknown as PdfHost["pdf"],
      codec: {} as PdfHost["codec"],
      draw: async (_, page, dpi, first) => {
        drawn.push({ page, dpi, first });
        return { width: 1, height: 1, data: new Uint8ClampedArray(4) };
      },
    });
    const { marks, serving } = notes();
    await engine.compress({ file, maxBytes: 1 }, serving);
    expect(marks).toHaveLength(10);
    forwards(marks);
    // It has moved by a page at the end of each, and a second look at the same pages goes on from there.
    expect(marks.at(-1)!.from).toBeGreaterThan(marks[6]!.from);
    // The page opens the file once.
    expect(drawn.map((d) => d.first)).toEqual([true, false, false, false, false, false]);
  });

  it("say when a page can't be drawn instead of leaving it out", async () => {
    const compressPdf = async (bytes: Uint8Array, _: unknown, deps: Parameters<PdfHost["pdf"]["compressPdf"]>[2]) => deps.rasterizer!.renderPage(bytes, 0, { dpi: 150 });
    const engine = createPdfEngine({ pdf: { compressPdf, getPdfInfo: async () => ({ pageCount: 1 }) } as unknown as PdfHost["pdf"], codec: {} as PdfHost["codec"], draw: async () => null });
    await expect(engine.compress({ file, maxBytes: 1 }, notes().serving)).rejects.toThrow("can't be drawn");
  });

  it("know a scan without text from a document that has some, and from one whose text can't be read", async () => {
    const of = (texts: string[] | null) => {
      const extractText = async () => (texts ? texts.map((text) => ({ text })) : Promise.reject(new Error("no")));
      return createPdfEngine({ pdf: { pdfToDocx: async () => new Uint8Array(1), extractText } as unknown as PdfHost["pdf"], codec: {} as PdfHost["codec"], draw: async () => null }).docx({ file });
    };
    expect([(await of(["", " \n"])).scanned, (await of(["", "Lease"])).scanned, (await of(null)).scanned]).toEqual([true, false, false]);
  });
});

describe("the PDF worker", () => {
  let crew: ReturnType<typeof fakeWorkers>["crew"];
  const load = () => import("../src/lib/pdf/client.ts");
  beforeEach(() => {
    vi.resetModules();
    const fake = fakeWorkers();
    crew = fake.crew;
    vi.stubGlobal("Worker", fake.Worker);
  });
  afterEach(() => vi.unstubAllGlobals());

  it("passes on what is wrong with a file, so that the page can say it", async () => {
    const { isPasswordError, pdfErrorCode } = await import("../src/lib/errors.ts");
    const { askPdf } = await load();
    const locked = askPdf("compress", { file, maxBytes: 1 }).catch((e: unknown) => e);
    await settle();
    crew.made[0]!.says({ id: crew.made[0]!.got.at(-1)!.id, error: "This PDF is password-protected.", name: "PdfError:encrypted" });
    expect(isPasswordError(await locked)).toBe(true);
    const broken = askPdf("docx", { file }).catch((e: unknown) => e);
    await settle();
    crew.made[0]!.says({ id: crew.made[0]!.got.at(-1)!.id, error: "Not a PDF", name: "PdfError:invalid_pdf" });
    expect(pdfErrorCode(await broken)).toBe("invalid_pdf");
  });

  it("has the page draw what needs the browser's fonts: the file is opened once and closed when the job is over", async () => {
    const dispose = vi.fn();
    const renderPage = vi.fn(async (_: Uint8Array, page: number) => (page === 2 ? Promise.reject(new Error("no")) : { width: 1, height: 1, data: new Uint8ClampedArray(4) }));
    const createPdfJsRasterizer = vi.fn(() => ({ renderPage, dispose }));
    vi.doMock("../src/lib/browser/rasterizer.ts", () => ({ createPdfJsRasterizer }));
    const { askPdf } = await load();
    const made = askPdf("compress", { file, maxBytes: 1 });
    await settle();
    const [w] = crew.made;
    for (const page of [0, 1, 2]) {
      w!.says({ question: page + 1, asked: { file, page, dpi: 150, first: page === 0 } });
      await vi.waitFor(() => expect(w!.got.at(-1)).toMatchObject({ type: "told", question: page + 1 }));
    }
    expect(w!.got.filter((m) => m.type === "told").map((m) => m.answer !== null)).toEqual([true, true, false]);
    expect(createPdfJsRasterizer).toHaveBeenCalledTimes(1);
    expect(dispose).not.toHaveBeenCalled();
    w!.answer({ achieved: true });
    await made;
    await settle();
    expect(dispose).toHaveBeenCalledTimes(1);
  });
});
