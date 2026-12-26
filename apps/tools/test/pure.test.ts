import { describe, expect, it } from "vitest";
import { counted, formatAndList, formatOrList } from "../src/i18n/format.ts";
import { sensitivityToThreshold } from "../src/islands/SignatureCutout.tsx";
import { defaultPaper, encodeWithinBytes, jpegOrientation, outputName } from "../src/lib/files.ts";
import {
  DEFAULT_GUIDES,
  clampGuides,
  faceInCrop,
  guideKeyDelta,
  guidesToFace,
  imageDpiForPaper,
  moveItem,
  trimTransparent,
} from "../src/lib/pure.ts";

describe("lists in a sentence", () => {
  it("have a space between Chinese and Latin letters, as the rest of the text has", () => {
    expect([formatOrList(["PDF", "JPG"], "zh-Hant"), formatOrList(["PDF", "JPG", "PNG"], "zh-Hans"), formatAndList(["PDF", "JPG"], "zh-Hant")]).toEqual(["PDF 或 JPG", "PDF、JPG 或 PNG", "PDF 和 JPG"]);
    expect([formatOrList(["白色", "米白色"], "zh-Hant"), formatOrList(["PDF", "JPG"], "en")]).toEqual(["白色或米白色", "PDF or JPG"]);
  });
});

describe("words for one of several", () => {
  it("count when there are several, and only then", () => {
    expect(counted("Preparing page {n} of {total}…", 2, 5, "Working…")).toBe("Preparing page 2 of 5…");
    expect(counted("Preparing page {n} of {total}…", 1, 1, "Working…")).toBe("Working…");
  });
});

describe("file helpers", () => {
  it("output names", () => {
    expect(outputName("Lease scan.PDF", "compressed", "pdf")).toBe("Lease scan-compressed.pdf");
    expect(outputName("a/b:c.jpg", "", "jpg")).toBe("a_b_c.jpg");
    expect(outputName("", "scan", ".pdf")).toBe("document-scan.pdf");
  });

  it("reads EXIF orientation", () => {
    // SOI, APP1 "Exif\0\0", big-endian TIFF, 1 IFD entry: tag 0x0112 SHORT 1 value 6.
    const tiff = [0x4d, 0x4d, 0, 0x2a, 0, 0, 0, 8, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, 6, 0, 0, 0, 0, 0, 0];
    const app1 = [0x45, 0x78, 0x69, 0x66, 0, 0, ...tiff];
    const len = app1.length + 2;
    const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe1, len >> 8, len & 0xff, ...app1, 0xff, 0xd9]);
    expect(jpegOrientation(jpeg)).toBe(6);
    expect(jpegOrientation(new Uint8Array([0xff, 0xd8, 0xff, 0xd9]))).toBe(1);
    expect(jpegOrientation(new Uint8Array([1, 2, 3]))).toBe(1);
  });

  it("default paper: Letter in the Americas that use it, else A4", () => {
    expect(defaultPaper(["en-US"])).toBe("Letter");
    expect(defaultPaper(["es-MX"])).toBe("Letter");
    expect(defaultPaper(["en-GB"])).toBe("A4");
    expect(defaultPaper(["zh-TW"])).toBe("A4");
    expect(defaultPaper(["en"])).toBe("Letter");
  });

  it("finds the highest JPEG quality inside a byte range", async () => {
    const encode = async (q: number) => new Uint8Array(Math.round(q * 100_000));
    const r = await encodeWithinBytes(encode, { maxBytes: 40_000 });
    expect(r.fits).toBe(true);
    expect(r.bytes.length).toBeLessThanOrEqual(40_000);
    expect(r.quality).toBeGreaterThan(0.35);
    const small = await encodeWithinBytes(encode, { minBytes: 95_000, maxBytes: 120_000 });
    expect(small.quality).toBe(1);
    expect(small.fits).toBe(true);
    const impossible = await encodeWithinBytes(encode, { maxBytes: 1_000 });
    expect(impossible.fits).toBe(false);
  });
});

describe("island helpers", () => {
  it("moves items", () => {
    const list = [{ id: "a" }, { id: "b" }, { id: "c" }];
    expect(moveItem(list, "b", -1).map((x) => x.id)).toEqual(["b", "a", "c"]);
    expect(moveItem(list, "c", 1).map((x) => x.id)).toEqual(["a", "b", "c"]);
  });

  it("guides stay ordered and inside the photo", () => {
    const g = clampGuides({ ...DEFAULT_GUIDES, top: 0.7 }, "top");
    expect(g.top).toBeLessThan(g.eyes);
    expect(g.eyes).toBeLessThan(g.chin);
    expect(g.chin).toBeLessThanOrEqual(1);
    const c = clampGuides({ ...DEFAULT_GUIDES, chin: 0.1 }, "chin");
    expect(c.top).toBeLessThan(c.eyes);
    expect(c.top).toBeGreaterThanOrEqual(0);
    expect(clampGuides({ ...DEFAULT_GUIDES, center: 2 }).center).toBe(0.95);
  });

  it("guides → face box → cropped coordinates", () => {
    const face = guidesToFace({ top: 0.2, eyes: 0.4, chin: 0.6, center: 0.5 }, 1000, 1000);
    expect(face.crown).toEqual({ x: 500, y: 200 });
    expect(face.chin).toEqual({ x: 500, y: 600 });
    expect(face.box.height).toBe(400);
    const out = faceInCrop(face, { source: { x: 100, y: 100 }, scale: 0.5 });
    expect(out.crown).toEqual({ x: 200, y: 50 });
    expect(out.box.height).toBe(200);
    expect(guideKeyDelta("ArrowUp", false, "y")).toBe(-0.005);
    expect(guideKeyDelta("ArrowRight", true, "x")).toBe(0.02);
    expect(guideKeyDelta("a", false, "x")).toBeNull();
  });

  it("DPI for paper sizes", () => {
    expect(imageDpiForPaper(2480, 3508, "fit")).toBe(300);
    const a4 = imageDpiForPaper(2480, 3508, "A4");
    expect(a4).toBeGreaterThan(300);
    expect(imageDpiForPaper(100, 100, "A4")).toBe(72);
  });

  it("trims transparent margins", () => {
    const w = 10;
    const h = 10;
    const data = new Uint8ClampedArray(w * h * 4);
    data[(5 * w + 5) * 4 + 3] = 255;
    const out = trimTransparent({ width: w, height: h, data }, 1);
    expect([out.width, out.height]).toEqual([3, 3]);
  });

  it("signature sensitivity maps to a luma threshold", () => {
    expect(sensitivityToThreshold(null)).toBeUndefined();
    expect(sensitivityToThreshold(0)).toBe(240);
    expect(sensitivityToThreshold(100)).toBe(60);
    expect(sensitivityToThreshold(50)).toBe(150);
  });
});
