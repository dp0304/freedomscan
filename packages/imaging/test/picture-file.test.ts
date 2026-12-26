import { describe, expect, it } from "vitest";
import { pictureFile } from "../src/picture-file.ts";

const bytes = (...parts: (string | number[])[]): Uint8Array => Uint8Array.from(parts.flatMap((p) => (typeof p === "string" ? [...p].map((c) => c.charCodeAt(0)) : p)));
const b16 = (n: number) => [n >> 8, n & 255];
const b32 = (n: number) => [...b16(Math.floor(n / 65536)), ...b16(n % 65536)];
const l16 = (n: number) => [n & 255, n >> 8];

/** A JPEG as phones write it: EXIF with an orientation, other blocks, then the size. */
function jpeg(width: number, height: number, turn = 1, little = false, between = 0): Uint8Array {
  const u16 = little ? l16 : b16;
  const u32 = (n: number) => (little ? [...l16(n), 0, 0] : b32(n));
  const tiff = [...bytes(little ? "II" : "MM"), ...u16(42), ...u32(8), ...u16(1), ...u16(0x0112), ...u16(3), ...u32(1), ...u16(turn), 0, 0, ...u32(0)];
  const exif = [0xff, 0xe1, ...b16(2 + 6 + tiff.length), ...bytes("Exif"), 0, 0, ...tiff];
  const more = Array.from({ length: between }, () => [0xff, 0xe2, ...b16(2 + 60_000), ...new Array<number>(60_000).fill(0xc0)]).flat();
  return Uint8Array.from([0xff, 0xd8, ...exif, ...more, 0xff, 0xdb, ...b16(4), 0, 0, 0xff, 0xc2, ...b16(17), 8, ...b16(height), ...b16(width), 3, ...new Array<number>(9).fill(0)]);
}
const ispe = (w: number, h: number) => [...b32(20), ...bytes("ispe"), 0, 0, 0, 0, ...b32(w), ...b32(h)];
const heif = (brand: string, ...sizes: [number, number][]) => bytes(b32(24), "ftyp", brand, [0, 0, 0, 0], "mif1", brand, sizes.flatMap(([w, h]) => ispe(w, h)), new Array<number>(40).fill(0));

describe("what a picture file says about itself", () => {
  it("knows the size of a JPEG as it is shown, however it was held", () => {
    expect(pictureFile(jpeg(8064, 6048))).toEqual({ kind: "jpeg", width: 8064, height: 6048 });
    expect(pictureFile(jpeg(8064, 6048, 6))).toEqual({ kind: "jpeg", width: 6048, height: 8064 });
    expect(pictureFile(jpeg(8064, 6048, 8, true))).toEqual({ kind: "jpeg", width: 6048, height: 8064 });
    expect(pictureFile(jpeg(8064, 6048, 3, true))).toEqual({ kind: "jpeg", width: 8064, height: 6048 });
    // A colour profile or a second picture in between, whose bytes look like the marks that are looked for.
    expect(pictureFile(jpeg(4032, 3024, 6, false, 3))).toEqual({ kind: "jpeg", width: 3024, height: 4032 });
  });
  it("says 0 where the start of the file ends too early, and never reads on into the pixels", () => {
    expect(pictureFile(jpeg(8064, 6048).subarray(0, 48))).toEqual({ kind: "jpeg", width: 0, height: 0 });
    expect(pictureFile(Uint8Array.from([0xff, 0xd8, 0xff, 0xda, 0, 4, 0, 0, 0xff, 0xc0, 0, 17, 8, 1, 1, 1, 1, 3]))).toEqual({ kind: "jpeg", width: 0, height: 0 });
  });
  it("knows PNG, WebP, GIF and BMP", () => {
    expect(pictureFile(bytes([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10], b32(13), "IHDR", b32(640), b32(480), [8, 6]))).toEqual({ kind: "png", width: 640, height: 480 });
    expect(pictureFile(bytes("RIFF", [0, 0, 0, 0], "WEBPVP8X", [10, 0, 0, 0], [0, 0, 0, 0], [0x7f, 0x1f, 0], [0x9f, 0x17, 0]))).toEqual({ kind: "webp", width: 8064, height: 6048 });
    expect(pictureFile(bytes("RIFF", [0, 0, 0, 0], "WEBPVP8 ", [10, 0, 0, 0], [0, 0, 0, 0x9d, 1, 0x2a], l16(1200), l16(900)))).toEqual({ kind: "webp", width: 1200, height: 900 });
    // 14 bits each, one less than the size
    expect(pictureFile(bytes("RIFF", [0, 0, 0, 0], "WEBPVP8L", [10, 0, 0, 0], [0x2f], [0x3f, 0xc1, 0x95, 0x00]))).toEqual({ kind: "webp", width: 320, height: 600 });
    expect(pictureFile(bytes("GIF89a", l16(300), l16(200)))).toEqual({ kind: "gif", width: 300, height: 200 });
    expect(pictureFile(bytes("BM", new Array<number>(16).fill(0), l16(300), [0, 0], l16(200), [0, 0]))).toEqual({ kind: "bmp", width: 300, height: 200 });
  });
  it("tells an iPhone's photo from an AVIF and takes the size of the picture, not of its tiles", () => {
    expect(pictureFile(heif("heic", [512, 512], [4032, 3024], [320, 240]))).toEqual({ kind: "heic", width: 4032, height: 3024 });
    expect(pictureFile(heif("avif", [1600, 1200]))).toEqual({ kind: "avif", width: 1600, height: 1200 });
    expect(pictureFile(heif("isom"))?.kind).toBe("heic"); // "mif1" stands behind it
    expect(pictureFile(bytes(b32(24), "ftyp", "mp42", [0, 0, 0, 0], "mp42", "isom", new Array<number>(40).fill(0)))).toBeNull();
  });
  it("says that anything else is no picture", () => {
    for (const other of ["%PDF-1.7 ....................", "PK......................", "", "hello"]) expect(pictureFile(bytes(other))).toBeNull();
  });
});
