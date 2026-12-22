import type { Quad, QuadDetection, RgbaImage } from "@freedomscan/imaging";
import { describe, expect, it, vi } from "vitest";
import { makeSamplePdf } from "../src/api/demoPdf.ts";
import { AutoCaptureGate } from "../src/capture/autoCapture.ts";
import { buildUploads, safeFileName, type PdfLike } from "../src/capture/buildPdf.ts";
import { createEngine, localIsStable, type DetectResponse, type ImagingLike, type ProcessResponse } from "../src/capture/engine.ts";
import { heuristicPdfPageCount, MAX_UPLOAD_BYTES, pagesFromFiles, scanPdf } from "../src/capture/pages.ts";
import { fakePage } from "./helpers.tsx";

const samplePdf = (n: number) => makeSamplePdf(Array.from({ length: n }, (_, i) => ({ title: `Page ${i + 1}`, lines: ["Sample"] })));

const QUAD: Quad = [{ x: 10, y: 10 }, { x: 90, y: 12 }, { x: 88, y: 120 }, { x: 12, y: 118 }];
const det = (confidence = 0.9): QuadDetection => ({ quad: QUAD, confidence });
const image = (w = 100, h = 140): RgbaImage => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) });
const notImplemented = () => {
  throw new Error("@freedomscan/imaging: detectDocument is not implemented yet");
};

describe("auto-capture", () => {
  it("fires once the document has been steady for 0.5 s, then waits to re-arm", () => {
    const gate = new AutoCaptureGate();
    expect(gate.update(det(), true, 0)).toEqual({ locked: true, fire: false });
    expect(gate.update(det(), true, 400).fire).toBe(false);
    expect(gate.update(det(), true, 500)).toEqual({ locked: true, fire: true });
    // Same steady page: no second shot.
    expect(gate.update(det(), true, 3000).fire).toBe(false);
    // Page removed and a new one placed → fires again after it settles.
    expect(gate.update(null, false, 3100).locked).toBe(false);
    gate.update(det(), true, 3200);
    expect(gate.update(det(), true, 3700).fire).toBe(true);
  });

  it("ignores weak detections, respects the auto switch and manual shots", () => {
    const gate = new AutoCaptureGate();
    gate.update(det(0.3), true, 0);
    expect(gate.update(det(0.3), true, 1000)).toEqual({ locked: false, fire: false });
    gate.update(det(), true, 0);
    expect(gate.update(det(), true, 600, false)).toEqual({ locked: true, fire: false });
    gate.noteManualCapture(700);
    expect(gate.update(det(), true, 1500, true).fire).toBe(false);
  });

  it("judges stability by corner movement relative to the frame", () => {
    const moved: Quad = QUAD.map((p) => ({ x: p.x + 1, y: p.y })) as Quad;
    const far: Quad = QUAD.map((p) => ({ x: p.x + 30, y: p.y })) as Quad;
    expect(localIsStable(QUAD, moved, 140)).toBe(true);
    expect(localIsStable(QUAD, far, 140)).toBe(false);
    expect(localIsStable(null, QUAD, 140)).toBe(false);
  });
});

describe("imaging engine (guards @freedomscan/imaging)", () => {
  const working = (): ImagingLike => ({
    detectDocument: vi.fn(() => det()),
    isStable: vi.fn(() => true),
    warpPerspective: vi.fn(() => image(80, 110)),
    applyFilter: vi.fn((img: RgbaImage) => ({ ...img, data: img.data.slice() })),
    assessQuality: vi.fn(() => ({ hints: ["too_dark", "tilted"] }) as never),
  });

  it("detects, warps and filters with a working library", () => {
    const lib = working();
    const engine = createEngine(lib);
    const d = engine.handle({ id: 1, type: "detect", image: image() }) as DetectResponse;
    expect(d).toMatchObject({ type: "detect", available: true, stable: true, detection: det() });
    for (let i = 2; i <= 5; i++) engine.handle({ id: i, type: "detect", image: image() });
    expect(lib.assessQuality).toHaveBeenCalledTimes(1);
    const p = engine.handle({ id: 9, type: "process", image: image(), quad: QUAD, filter: "auto" }) as ProcessResponse;
    expect(p).toMatchObject({ type: "process", warped: true, filtered: true });
    expect(p.image.width).toBe(80);
  });

  it("switches to manual capture and raw photos when the library is not implemented", () => {
    const lib: ImagingLike = { detectDocument: notImplemented, isStable: notImplemented, warpPerspective: notImplemented, applyFilter: notImplemented, assessQuality: notImplemented };
    const engine = createEngine(lib);
    const d = engine.handle({ id: 1, type: "detect", image: image() }) as DetectResponse;
    expect(d).toMatchObject({ available: false, detection: null, stable: false });
    const raw = image();
    const p = engine.handle({ id: 2, type: "process", image: raw, quad: QUAD, filter: "auto" }) as ProcessResponse;
    expect(p).toMatchObject({ warped: false, filtered: false });
    expect(p.image).toBe(raw);
  });

  it("disables a step that keeps failing and ignores malformed output", () => {
    const lib = working();
    lib.detectDocument = vi.fn(() => {
      throw new Error("boom");
    });
    lib.warpPerspective = vi.fn(() => ({ width: 0, height: 0, data: new Uint8ClampedArray() }));
    const engine = createEngine(lib);
    const results = [1, 2, 3].map((id) => engine.handle({ id, type: "detect", image: image() }) as DetectResponse);
    expect(results.map((r) => r.available)).toEqual([true, true, false]);
    const p = engine.handle({ id: 4, type: "process", image: image(), quad: QUAD, filter: "bw" }) as ProcessResponse;
    expect(p.warped).toBe(false);
    expect(p.filtered).toBe(true);
  });

  it("works with the real @freedomscan/imaging on a synthetic frame", async () => {
    const imaging = await import("@freedomscan/imaging");
    const w = 160, h = 120;
    const img = image(w, h);
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const paper = x > 30 && x < 130 && y > 15 && y < 105;
        img.data.fill(paper ? 240 : 30, (y * w + x) * 4, (y * w + x) * 4 + 3);
        img.data[(y * w + x) * 4 + 3] = 255;
      }
    const engine = createEngine(imaging);
    const d = engine.handle({ id: 1, type: "detect", image: img }) as DetectResponse;
    expect(d.type).toBe("detect");
    const p = engine.handle({ id: 2, type: "process", image: img, quad: d.detection?.quad ?? null, filter: "auto" }) as ProcessResponse;
    expect(p.type).toBe("process");
    expect(p.image.width * p.image.height).toBeGreaterThan(0);
  });
});

describe("building uploads (guards @freedomscan/pdf)", () => {
  const pdfBytes = new TextEncoder().encode("%PDF-1.7\n…");

  it("turns an item's photos into one PDF", async () => {
    const imagesToPdf = vi.fn<PdfLike["imagesToPdf"]>(async () => pdfBytes);
    const pages = [fakePage(), fakePage()];
    const res = await buildUploads("Pay stubs", pages, { title: "Pay stubs", language: "en", loadPdf: async () => ({ imagesToPdf }) });
    expect(res.usedFallback).toBe(false);
    expect(res.files).toHaveLength(1);
    expect(res.files[0]).toMatchObject({ fileName: "Pay stubs.pdf", mimeType: "application/pdf", pages: 2 });
    expect(imagesToPdf.mock.calls[0]?.[0]).toHaveLength(2);
  });

  it("sends JPEGs when PDF creation is not implemented (never a dead end)", async () => {
    const pages = [fakePage(), fakePage()];
    const res = await buildUploads("ID card", pages, {
      loadPdf: async () => ({
        imagesToPdf: async () => {
          throw new Error("@freedomscan/pdf: imagesToPdf is not implemented yet");
        },
      }),
    });
    expect(res.usedFallback).toBe(true);
    expect(res.files.map((f) => [f.fileName, f.mimeType])).toEqual([
      ["ID card 1.jpg", "image/jpeg"],
      ["ID card 2.jpg", "image/jpeg"],
    ]);
    const single = await buildUploads("ID card", [fakePage()], { loadPdf: () => Promise.reject(new Error("chunk failed")) });
    expect(single.files.map((f) => f.fileName)).toEqual(["ID card.jpg"]);
  });

  it("rejects output that is not a PDF, and passes uploaded PDFs through", async () => {
    const pdf = fakePage({ kind: "pdf", mimeType: "application/pdf", pageCount: 3, name: "statement.pdf", blob: new Blob(["%PDF-1.4"], { type: "application/pdf" }) });
    const res = await buildUploads("Bank", [fakePage(), pdf], { loadPdf: async () => ({ imagesToPdf: async () => new Uint8Array([1, 2, 3]) }) });
    expect(res.usedFallback).toBe(true);
    expect(res.files.find((f) => f.mimeType === "application/pdf")).toMatchObject({ pages: 3 });
    expect(res.files.find((f) => f.mimeType === "image/jpeg")).toBeTruthy();
  });

  it("makes safe file names", () => {
    expect(safeFileName('a/b:c*?"<>|')).not.toMatch(/[/\\:*?"<>|]/);
    expect(safeFileName("   ")).toBe("document");
  });
});

describe("picking files", () => {
  const decode = vi.fn(async (f: Blob) => ({ blob: f, width: 1000, height: 1400 }));

  it("counts PDF pages from the bytes when that is unambiguous", () => {
    const sample = samplePdf(3);
    expect(heuristicPdfPageCount(sample)).toBe(3);
    expect(scanPdf(sample).reliable).toBe(true);
    expect(heuristicPdfPageCount(new TextEncoder().encode("hello"))).toBeNull();
  });

  it("applies size, type and page limits with explanations", async () => {
    const big = new File([new Uint8Array(8)], "huge.jpg", { type: "image/jpeg" });
    Object.defineProperty(big, "size", { value: MAX_UPLOAD_BYTES + 1 });
    const pdf = new File([samplePdf(3) as BlobPart], "three.pdf", { type: "application/pdf" });
    const fakePdf = new File(["not a pdf"], "fake.pdf", { type: "application/pdf" });
    const txt = new File(["x"], "notes.txt", { type: "text/plain" });
    const photos = [1, 2, 3].map((i) => new File([`img${i}`], `p${i}.jpg`, { type: "image/jpeg" }));

    const res = await pagesFromFiles([big, pdf, fakePdf, txt, ...photos], 2, { decode, countPdfPages: async () => 3 });
    expect(res.problems).toEqual([
      { kind: "too_large", name: "huge.jpg" },
      { kind: "pdf_too_long", name: "three.pdf", pages: 3, max: 2 },
      { kind: "unreadable", name: "fake.pdf" },
      { kind: "unreadable", name: "notes.txt" },
    ]);
    expect(res.pages.map((p) => p.name)).toEqual(["p1.jpg", "p2.jpg"]);
    expect(res.skipped).toBe(1);

    const unlimited = await pagesFromFiles([pdf], null, { decode, countPdfPages: async () => 3 });
    expect(unlimited.pages[0]).toMatchObject({ kind: "pdf", pageCount: 3, mimeType: "application/pdf" });
  });
});
