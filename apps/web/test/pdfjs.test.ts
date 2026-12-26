import { afterEach, describe, expect, it, vi } from "vitest";
import { extractText } from "@freedomscan/pdf/text";
import { connectPdfLibrary, openPdf, renderPageToCanvas } from "../src/lib/pdfjs.ts";
import { samplePdf } from "./helpers.tsx";

/** What pdf.js was asked for; it opens nothing here. */
const asked = vi.hoisted(() => [] as Record<string, unknown>[]);
vi.mock("pdfjs-dist", async (original) => ({
  ...(await original<object>()),
  getDocument: (params: Record<string, unknown>) => (asked.push(params), { promise: Promise.reject(new Error("not opened")), destroy: async () => undefined }),
}));
afterEach(() => void asked.splice(0));

describe("pdf.js", () => {
  it("is told where its decoders and tables are, for the pages the app draws and for those of the library", async () => {
    connectPdfLibrary();
    await expect(openPdf(samplePdf())).rejects.toThrow("not opened");
    await expect(extractText(samplePdf())).rejects.toThrow("not opened");
    expect(asked).toHaveLength(2);
    // Without them fax, JBIG2 and JPEG 2000 scans are white pages, without a word, and stay white in what is made of them.
    for (const params of asked) expect(params).toMatchObject({ wasmUrl: "/pdfjs/wasm/", cMapUrl: "/pdfjs/cmaps/", cMapPacked: true, standardFontDataUrl: "/pdfjs/standard_fonts/", iccUrl: "/pdfjs/iccs/" });
  });

  it("doesn't hand out a page without its picture where the page is kept", async () => {
    const canvas = { width: 0, height: 0, getContext: () => ({ fillRect: () => undefined }) } as never;
    const paper = (pictures: [string, unknown][]) => ({ getPage: async () => ({ getViewport: () => ({ width: 100, height: 100 }), render: () => ({ promise: Promise.resolve() }), objs: new Map(pictures), commonObjs: new Map() }) }) as never;
    const [read, unreadable] = [paper([["img_1", { width: 1 }]]), paper([["img_1", null]])];
    await expect(renderPageToCanvas(read, 1, 1, canvas, { whole: true })).resolves.toBeTruthy();
    await expect(renderPageToCanvas(unreadable, 1, 1, canvas, { whole: true })).rejects.toMatchObject({ code: "unsupported_image" });
    // To look at, a page with something missing is better than none.
    await expect(renderPageToCanvas(unreadable, 1, 1, canvas)).resolves.toBeTruthy();
  });
});
