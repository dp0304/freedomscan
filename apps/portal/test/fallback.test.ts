import { describe, expect, it, vi } from "vitest";
import { buildUploads } from "../src/capture/buildPdf.ts";
import { createDetector } from "../src/capture/detector.ts";
import { fakePage } from "./helpers.tsx";

// The shared libraries as they looked before their workstreams landed: every call throws.
vi.mock("@freedomscan/imaging", () => {
  const stub = (name: string) => () => {
    throw new Error(`@freedomscan/imaging: ${name} is not implemented yet`);
  };
  return {
    detectDocument: stub("detectDocument"),
    isStable: stub("isStable"),
    warpPerspective: stub("warpPerspective"),
    applyFilter: stub("applyFilter"),
    assessQuality: stub("assessQuality"),
  };
});
vi.mock("@freedomscan/pdf", () => ({
  imagesToPdf: async () => {
    throw new Error("@freedomscan/pdf: imagesToPdf is not implemented yet");
  },
  getPdfInfo: async () => {
    throw new Error("@freedomscan/pdf: getPdfInfo is not implemented yet");
  },
}));

describe("library stubs (not implemented)", () => {
  it("the camera falls back to manual capture and unprocessed photos", async () => {
    const detector = await createDetector();
    try {
      const frame = { width: 64, height: 48, data: new Uint8ClampedArray(64 * 48 * 4) };
      const d = await detector.detect(frame);
      expect(d).toMatchObject({ available: false, detection: null });
      const quad = [{ x: 0, y: 0 }, { x: 63, y: 0 }, { x: 63, y: 47 }, { x: 0, y: 47 }] as const;
      const p = await detector.process({ ...frame, data: frame.data.slice() }, [...quad], "auto");
      expect(p).toMatchObject({ warped: false, filtered: false });
      expect(p.image.width).toBe(64);
    } finally {
      detector.dispose();
    }
  });

  it("an item's photos are sent as JPEGs instead of a PDF", async () => {
    const res = await buildUploads("Pay stubs", [fakePage(), fakePage(), fakePage()]);
    expect(res.usedFallback).toBe(true);
    expect(res.files.map((f) => f.fileName)).toEqual(["Pay stubs 1.jpg", "Pay stubs 2.jpg", "Pay stubs 3.jpg"]);
    expect(res.files.every((f) => f.mimeType === "image/jpeg" && f.pages === 1)).toBe(true);
  });
});
