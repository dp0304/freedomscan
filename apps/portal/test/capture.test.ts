import type { Quad, QuadDetection, RgbaImage } from "@freedomscan/imaging";
import { describe, expect, it, vi } from "vitest";
import { makeSamplePdf } from "../src/api/demoPdf.ts";
import { AutoCaptureGate } from "../src/capture/autoCapture.ts";
import { buildUploads, safeFileName } from "../src/capture/buildPdf.ts";
import { lookFor } from "../src/capture/cleanup.ts";
import * as imaging from "../src/capture/imaging.ts";
import { createEngine, isPageInPicture, localIsStable, type DetectResponse, type Find, type ImagingLike, type ProcessResponse } from "../src/capture/engine.ts";
import { DecodeError } from "../src/capture/photoErrors.ts";
import { MAX_UPLOAD_BYTES, pagesFromFiles, scanPdf } from "../src/capture/pages.ts";
import { swapPicture } from "../src/capture/types.ts";
import { fakePage, tinyJpeg } from "./helpers.tsx";

const samplePdf = (n: number) => makeSamplePdf(Array.from({ length: n }, (_, i) => ({ title: `Page ${i + 1}`, lines: ["Sample"] })));

const QUAD: Quad = [{ x: 10, y: 10 }, { x: 90, y: 12 }, { x: 88, y: 120 }, { x: 12, y: 118 }];
const det = (confidence = 0.9): QuadDetection => ({ quad: QUAD, confidence });
const image = (w = 100, h = 140): RgbaImage => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) });
const broken = () => {
  throw new Error("boom");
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

  it("knows when the page in view is taken, so the camera can ask for the next one", () => {
    const gate = new AutoCaptureGate();
    gate.update(det(), true, 0);
    expect(gate.waiting).toBe(false);
    gate.update(det(), true, 500);
    expect(gate.waiting).toBe(true);
    gate.update(null, false, 900);
    expect(gate.waiting).toBe(false);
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
    isIdCard: vi.fn(() => false),
    pageEdges: vi.fn(() => null),
    coverEdges: vi.fn((img: RgbaImage) => img),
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

  it("keeps the photo as it is when every step fails", () => {
    const lib: ImagingLike = { detectDocument: broken, isStable: broken, warpPerspective: broken, applyFilter: broken, assessQuality: broken, isIdCard: broken, pageEdges: broken, coverEdges: broken };
    const engine = createEngine(lib);
    const d = engine.handle({ id: 1, type: "detect", image: image() }) as DetectResponse;
    expect(d).toMatchObject({ available: true, detection: null, stable: false });
    const raw = image();
    const p = engine.handle({ id: 2, type: "process", image: raw, quad: QUAD, filter: "auto", find: {} }) as ProcessResponse;
    expect(p).toMatchObject({ warped: false, filtered: false });
    expect(p.image).toBe(raw);
  });

  it("carries the paper on over the table that shows beside a sheet that bows", () => {
    const [w, h] = [500, 650];
    const quad: Quad = [{ x: 60, y: 60 }, { x: 440, y: 60 }, { x: 440, y: 590 }, { x: 60, y: 590 }];
    const photo: RgbaImage = { width: w, height: h, data: new Uint8ClampedArray(w * h * 4).fill(255) };
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const hollow = 14 * Math.sin((Math.PI * (x - 60)) / 380);
        const paper = x >= 60 && x < 440 && y >= 60 + hollow && y < 590;
        const grain = 8 * Math.sin(x * 0.7 + Math.sin(y * 0.05) * 4);
        photo.data.set(paper ? [238, 235, 228] : [122 + grain, 86 + grain, 54 + grain], 4 * (y * w + x));
      }
    }
    const top = (lib: ImagingLike) => {
      const { image: page } = createEngine(lib).handle({ id: 1, type: "process", image: photo, quad, filter: "original" }) as ProcessResponse;
      return Math.min(...Array.from({ length: page.width - 40 }, (_, i) => page.data[4 * (3 * page.width + 20 + i)]!));
    };
    expect(top({ ...imaging, pageEdges: () => null })).toBeLessThan(150);
    expect(top(imaging)).toBeGreaterThan(200);
  });

  it("looks for the page on the photo itself, longer than on the camera's picture", () => {
    const [live, far]: Quad[] = [QUAD, QUAD.map((p) => ({ x: p.x + 9, y: p.y })) as Quad];
    const lib = working();
    const cutBy = (found: QuadDetection | null, seen: Quad | null = null, find: Find = {}) => {
      lib.detectDocument = vi.fn(() => found);
      lib.warpPerspective = vi.fn(() => image(80, 110));
      const p = createEngine(lib).handle({ id: 1, type: "process", image: image(), quad: seen, filter: "auto", find }) as ProcessResponse;
      expect(lib.detectDocument).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ whole: true }));
      return { cut: vi.mocked(lib.warpPerspective).mock.calls[0]?.[1] ?? null, filtered: p.filtered };
    };
    expect(cutBy({ quad: far!, confidence: 0.7 }, live).cut).toBe(far);
    // in doubt, what was outlined when the shutter was pressed
    expect(cutBy({ quad: far!, confidence: 0.7, reliable: false }, live).cut).toBe(live);
    expect(cutBy({ quad: far!, confidence: 0.7, reliable: false }).cut).toBe(far);
    expect(cutBy({ quad: far!, confidence: 0.4, reliable: false }).cut).toBeNull();
    expect(cutBy(null, live).cut).toBe(live);
    // a picture that is a page already, and one that shows none
    expect(cutBy({ quad: far!, confidence: 1, whole: true })).toEqual({ cut: null, filtered: true });
    expect(cutBy(null, null, { picked: true })).toEqual({ cut: null, filtered: false });
  });

  it("says what it is at, and leaves the page time to draw before it goes on", async () => {
    const lib = working();
    const heard: string[] = [];
    let go = () => {};
    const work = createEngine(lib).process(image(), null, "auto", {}, (step) => {
      heard.push(step);
      return new Promise<void>((done) => (go = done));
    });
    expect(heard).toEqual(["find"]);
    expect(lib.detectDocument).not.toHaveBeenCalled();
    go();
    await vi.waitFor(() => expect(heard).toEqual(["find", "clean"]));
    expect(lib.detectDocument).toHaveBeenCalled();
    expect(lib.applyFilter).not.toHaveBeenCalled();
    go();
    expect(await work).toMatchObject({ warped: true, filtered: true });
  });

  it("an identity card among the papers keeps its portrait", () => {
    const lib = { ...working(), isIdCard: vi.fn(() => true) };
    createEngine(lib).handle({ id: 1, type: "process", image: image(), quad: QUAD, filter: "auto", find: {} });
    expect(lib.applyFilter).toHaveBeenCalledWith(expect.anything(), "enhance");
  });

  it("disables a step that keeps failing and ignores malformed output", () => {
    const lib = working();
    lib.detectDocument = vi.fn(broken);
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

describe("building uploads", () => {
  it("turns an item's photos into one PDF", async () => {
    const page = () => fakePage({ width: 1700, height: 2200, blob: new Blob([tinyJpeg(1700, 2200) as BlobPart], { type: "image/jpeg" }) });
    const res = await buildUploads("薪資單", [page(), page()], { language: "zh-Hant" });
    expect(res.usedFallback).toBe(false);
    expect(res.files).toHaveLength(1);
    expect(res.files[0]).toMatchObject({ fileName: "薪資單.pdf", mimeType: "application/pdf", pages: 2 });
    const pdf = new TextDecoder("latin1").decode(await res.files[0]!.blob.arrayBuffer());
    expect(pdf.startsWith("%PDF-1.7")).toBe(true);
    expect(pdf.match(/\/Type \/Page /g)).toHaveLength(2);
    // About the size of a sheet of paper, whatever the camera's pixels: 11 in on the long side.
    expect(pdf).toContain("/MediaBox [0 0 612 792]");
    expect(pdf).toContain("/Lang (zh-Hant)");
  });

  it("sends JPEGs when the PDF cannot be made (never a dead end)", async () => {
    const pages = [fakePage(), fakePage()];
    const res = await buildUploads("ID card", pages, { makePdf: broken });
    expect(res.usedFallback).toBe(true);
    expect(res.files.map((f) => [f.fileName, f.mimeType])).toEqual([
      ["ID card 1.jpg", "image/jpeg"],
      ["ID card 2.jpg", "image/jpeg"],
    ]);
    const single = await buildUploads("ID card", [fakePage()], { makePdf: broken });
    expect(single.files.map((f) => f.fileName)).toEqual(["ID card.jpg"]);
  });

  it("sends a picture that is no JPEG as it is, and passes uploaded PDFs through", async () => {
    const pdf = fakePage({ kind: "pdf", mimeType: "application/pdf", pageCount: 3, name: "statement.pdf", blob: new Blob(["%PDF-1.4"], { type: "application/pdf" }) });
    const res = await buildUploads("Bank", [fakePage(), pdf]);
    expect(res.usedFallback).toBe(true);
    expect(res.files.find((f) => f.mimeType === "application/pdf")).toMatchObject({ pages: 3 });
    expect(res.files.find((f) => f.mimeType === "image/jpeg")).toBeTruthy();
  });

  it("makes safe file names", () => {
    expect(safeFileName('a/b:c*?"<>|')).not.toMatch(/[/\\:*?"<>|]/);
    expect(safeFileName("   ")).toBe("document");
  });
});

/** Photos as they are: there is no canvas here. */
const make = async (f: File) => ({ plain: { blob: f, width: 1000, height: 1400 }, scan: null });

describe("picking files", () => {
  const source = "upload";

  it("counts PDF pages from the bytes when that is unambiguous", async () => {
    expect(await scanPdf(samplePdf(3))).toEqual({ count: 3, reliable: true });
    expect((await scanPdf(new TextEncoder().encode("hello"))).count).toBeNull();
  });

  it("counts through a large PDF a piece at a time: the page goes on meanwhile, and what lies across two pieces counts once", async () => {
    const mb = 1024 * 1024;
    const bytes = new Uint8Array(5 * mb).fill(32);
    const put = (at: number, words: string) => bytes.set(new TextEncoder().encode(words), at);
    put(0, "%PDF-1.7");
    for (const at of [100, 2 * mb - 6, 2 * mb + 20, 4 * mb - 1, 4 * mb + 900]) put(at, "/Type /Page ");
    put(3 * mb, "/Type /Pages");
    put(5 * mb - 8, "%%EOF");
    const turn = vi.fn();
    const others = setInterval(turn, 0);
    expect(await scanPdf(bytes)).toEqual({ count: 5, reliable: true });
    clearInterval(others);
    expect(turn).toHaveBeenCalled();
    put(4 * mb + 2000, "%%EOF");
    expect((await scanPdf(bytes)).reliable).toBe(false);
  });

  it("applies size, type and page limits with explanations", async () => {
    const big = new File([new Uint8Array(8)], "huge.pdf", { type: "application/pdf" });
    Object.defineProperty(big, "size", { value: MAX_UPLOAD_BYTES + 1 });
    const pdf = new File([samplePdf(3) as BlobPart], "three.pdf", { type: "application/pdf" });
    const fakePdf = new File(["not a pdf"], "fake.pdf", { type: "application/pdf" });
    const txt = new File(["x"], "notes.txt", { type: "text/plain" });
    const photos = [1, 2, 3].map((i) => new File([`img${i}`], `p${i}.jpg`, { type: "image/jpeg" }));

    const res = await pagesFromFiles([big, pdf, fakePdf, txt, ...photos], 2, { make, source, countPdfPages: async () => 3 });
    expect(res.problems).toEqual([
      { kind: "too_large", name: "huge.pdf" },
      { kind: "pdf_too_long", name: "three.pdf", pages: 3, max: 2 },
      { kind: "unreadable", name: "fake.pdf" },
      { kind: "unreadable", name: "notes.txt" },
    ]);
    expect(res.pages.map((p) => p.name)).toEqual(["p1.jpg", "p2.jpg"]);
    expect(res.skipped).toBe(1);

    const unlimited = await pagesFromFiles([pdf], null, { make, source, countPdfPages: async () => 3 });
    expect(unlimited.pages[0]).toMatchObject({ kind: "pdf", pageCount: 3, mimeType: "application/pdf" });
  });

  it("takes a photo of any size: it is sent as a small JPEG", async () => {
    const photo = new File([new Uint8Array(8)], "48mp.jpg", { type: "image/jpeg" });
    Object.defineProperty(photo, "size", { value: 2 * MAX_UPLOAD_BYTES });
    expect(await pagesFromFiles([photo], null, { make, source })).toMatchObject({ problems: [], pages: [{ name: "48mp.jpg" }] });
  });

  it("goes on after a photo that can't be opened, and knows an iPhone's", async () => {
    const open = async (f: File) => {
      if (f.name.endsWith(".HEIC")) throw new DecodeError("heic");
      if (f.name.startsWith("broken")) throw new DecodeError("jpeg");
      return make(f);
    };
    const names = ["a.jpg", "IMG_1.HEIC", "broken.jpg", "b.jpg"];
    const seen: string[] = [];
    const res = await pagesFromFiles(names.map((n) => new File([n], n, { type: n.endsWith("jpg") ? "image/jpeg" : "" })), null, { make: open, source, onPage: (p) => seen.push(p.name!) });
    expect(res.problems).toEqual([
      { kind: "heic", name: "IMG_1.HEIC" },
      { kind: "unreadable", name: "broken.jpg" },
    ]);
    // Every page is given out when it is there.
    expect(seen).toEqual(["a.jpg", "b.jpg"]);
  });
});

describe("uploads become scans", () => {
  const photo = (name = "page.jpg") => new File([name], name, { type: "image/jpeg" });
  const jpeg = (text: string) => new Blob([text], { type: "image/jpeg" });

  it("only a page that is clearly seen on a background is cut out of a picked picture", () => {
    expect(isPageInPicture(det(), 100, 140)).toBe(true);
    expect(isPageInPicture(null, 100, 140)).toBe(false);
    expect(isPageInPicture(det(0.55), 100, 140)).toBe(false);
    expect(isPageInPicture({ ...det(), reliable: false }, 100, 140)).toBe(false);
    // The page fills the picture: a scan or a screenshot already.
    const whole: Quad = [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 140 }, { x: 0, y: 140 }];
    expect(isPageInPicture({ quad: whole, confidence: 0.99 }, 100, 140)).toBe(false);
  });

  it("cards keep their colours, paper becomes clean", () => {
    expect(lookFor("card")).toBe("enhance");
    expect(lookFor()).toBe("auto");
  });

  it("keeps the photo beside the scan, and the sender can change them over and back", async () => {
    const original = { blob: jpeg("photo"), width: 1000, height: 1400 };
    const { pages } = await pagesFromFiles([photo()], null, { make: async () => ({ plain: original, scan: { blob: jpeg("scan"), width: 700, height: 990 } }), source: "upload" });
    const scan = pages[0]!;
    expect(scan).toMatchObject({ width: 700, height: 990, cleaned: true, other: { width: 1000, height: 1400 } });
    const plain = swapPicture(scan);
    expect(plain).toMatchObject({ id: scan.id, width: 1000, height: 1400, cleaned: false, other: { width: 700 } });
    expect(await plain.blob.text()).toBe("photo");
    expect(await swapPicture(plain).blob.text()).toBe("scan");
  });

  it("a photo that cannot be cleaned is added as it is, with nothing to change over", async () => {
    const { pages } = await pagesFromFiles([photo()], null, { make, source: "upload" });
    expect(pages[0]).toMatchObject({ width: 1000, height: 1400 });
    expect(pages[0]!.other).toBeUndefined();
    expect(swapPicture(pages[0]!)).toBe(pages[0]);
  });
});
