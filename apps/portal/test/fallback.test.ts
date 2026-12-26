import { describe, expect, it, vi } from "vitest";
import { buildUploads } from "../src/capture/buildPdf.ts";
import { createDetector } from "../src/capture/detector.ts";
import { fakePage } from "./helpers.tsx";

// A phone on which nothing works: out of memory, or a browser without what the libraries need.
vi.mock("@freedomscan/imaging", () => {
  const broken = () => {
    throw new RangeError("Array buffer allocation failed");
  };
  return { detectDocument: broken, isStable: broken, warpPerspective: broken, applyFilter: broken, assessQuality: broken, isIdCard: broken, pageEdges: broken, coverEdges: broken };
});
vi.mock("@freedomscan/pdf/photos", () => ({
  jpegsToPdf: () => {
    throw new RangeError("Array buffer allocation failed");
  },
}));

describe("a phone on which scanning fails", () => {
  it("the camera goes on by hand, with the photo as it is", async () => {
    const detector = await createDetector();
    try {
      const frame = { width: 64, height: 48, data: new Uint8ClampedArray(64 * 48 * 4) };
      const answers = [];
      for (let i = 0; i < 3; i++) answers.push(await detector.detect(frame));
      expect(answers.map((a) => a.available)).toEqual([true, true, false]);
      expect(answers.every((a) => a.detection === null)).toBe(true);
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
