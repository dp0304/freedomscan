import { describe, expect, it } from "vitest";
import { detectMoire, inspectTampering, type Rect, type RgbaImage } from "../src/index.ts";
import { blockAt, jpegSteps } from "../src/internal/dct.ts";
import { addNoise, rng, solid } from "./helpers.ts";
import { both, same } from "./native-pages.ts";
import { glyph, moirePage } from "./scan-pages.ts";

const INK: [number, number, number] = [48, 46, 52];

/** A photographed page of text: grain, soft print, grey-white paper. */
function page(): RgbaImage {
  const img = solid(800, 640, [198, 196, 190]);
  const r = rng(5);
  for (let y = 60; y < 580; y += 40) for (let x = 60; x < 720; x += 21) if (r() > 0.14) glyph(img, x, y, 16 + 2 * r(), 2.4, INK, r);
  addNoise(img, 5, 9);
  return img;
}

/** What saving as JPEG does to a grey picture: every 8×8 block rounded to multiples of the steps. */
function saved(img: RgbaImage, quality: number): RgbaImage {
  const { width: w, height: h } = img;
  const steps = jpegSteps(quality);
  const Y = new Float32Array(w * h);
  for (let i = 0; i < Y.length; i++) Y[i] = Math.round(0.299 * img.data[4 * i] + 0.587 * img.data[4 * i + 1] + 0.114 * img.data[4 * i + 2]);
  const out = solid(w, h, [0, 0, 0]);
  const wave = (k: number, x: number): number => Math.cos(((2 * x + 1) * k * Math.PI) / 16) * (k ? 0.5 : Math.SQRT1_2 / 2);
  const c = new Float64Array(64);
  for (let y = 0; y < h; y += 8) {
    for (let x = 0; x < w; x += 8) {
      blockAt(Y, w, x, y, c);
      for (let k = 0; k < 64; k++) c[k] = Math.round(c[k] / steps[k]) * steps[k];
      for (let v = 0; v < 8; v++) {
        for (let u = 0; u < 8; u++) {
          let s = 0;
          for (let k = 0; k < 64; k++) if (c[k]) s += c[k] * wave(k & 7, u) * wave(k >> 3, v);
          out.data.fill(Math.round(s), 4 * ((y + v) * w + x + u), 4 * ((y + v) * w + x + u) + 3);
        }
      }
    }
  }
  return out;
}

/** The beginning of a JPEG file of that quality: only its table for the brightness matters here. */
function headerOf(quality: number): Uint8Array {
  const steps = jpegSteps(quality);
  const zigzag: number[] = [];
  for (let d = 0; d < 15; d++) for (let i = 0; i <= d; i++) {
    const [r, c] = d & 1 ? [i, d - i] : [d - i, i];
    if (r < 8 && c < 8) zigzag.push(steps[8 * r + c]);
  }
  return Uint8Array.from([0xff, 0xd8, 0xff, 0xdb, 0, 67, 0, ...zigzag, 0xff, 0xd9]);
}

/** A digit as a computer draws it: the same pixels every time. */
function digit(img: RgbaImage, d: number, x: number, y: number, ink: [number, number, number]): void {
  glyph(img, x, y, 22, 3, ink, rng(100 + d));
}

/** A bank transfer on a phone: rows of numbers that repeat, equal round pictures, lines, flat colours. */
function screen(dark: boolean): RgbaImage {
  const [ground, card, ink, line]: [number, number, number][] = dark ? [[18, 20, 26], [32, 34, 42], [226, 228, 234], [58, 60, 70]] : [[244, 246, 250], [255, 255, 255], [20, 24, 34], [226, 230, 238]];
  const img = solid(720, 1200, ground);
  const box = (x: number, y: number, w: number, h: number, c: readonly number[]): void => {
    for (let v = y; v < y + h; v++) for (let u = x; u < x + w; u++) img.data.set(c, 4 * (v * 720 + u));
  };
  box(0, 0, 720, 140, [36, 84, 214]);
  box(24, 180, 672, 980, card);
  for (let k = 0; k < 6; k++) digit(img, k, 60 + 30 * k, 60, [255, 255, 255]);
  for (let row = 0; row < 12; row++) {
    const y = 210 + 78 * row;
    for (let v = -20; v <= 20; v++) for (let u = -20; u <= 20; u++) if (u * u + v * v <= 400) img.data.set([200, 120, 60 + 10 * (row & 1)], 4 * ((y + 12 + v) * 720 + 76 + u));
    for (let k = 0; k < 5; k++) digit(img, 20 + ((3 * row + k) % 7), 120 + 27 * k, y, ink);
    // account numbers: zeros, and only the last digit differs
    for (let k = 0; k < 12; k++) digit(img, k === 11 ? row % 10 : 0, 330 + 27 * k, y, ink);
    box(52, y + 54, 616, 2, line);
  }
  return img;
}

const touches = (a: Rect, b: Rect): boolean => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

describe("inspectTampering", () => {
  it("finds what was typed over and copied after saving, and nothing on the page itself", () => {
    const original = saved(page(), 85);
    const clean = inspectTampering(original);
    expect(clean.level).toBe("none");
    expect(clean.regions).toEqual([]);
    expect(Math.max(...clean.map.data)).toBe(0);

    // new letters over a painted patch, then saved again, with less loss
    const typed: Rect = { x: 268, y: 176, width: 130, height: 32 };
    const forged = { ...original, data: original.data.slice() };
    for (let y = typed.y; y < typed.y + typed.height; y++) forged.data.fill(196, 4 * (y * 800 + typed.x), 4 * (y * 800 + typed.x + typed.width));
    for (let y = typed.y; y < typed.y + typed.height; y++) for (let x = typed.x; x < typed.x + typed.width; x++) forged.data[4 * (y * 800 + x) + 3] = 255;
    const r = rng(77);
    for (let x = typed.x + 6; x < typed.x + 120; x += 21) glyph(forged, x, typed.y + 8, 17, 2.4, INK, r);
    const found = inspectTampering(saved(forged, 95));
    expect(found.level).toBe("likely_edited");
    expect(found.regions.length).toBe(1);
    expect(found.regions[0].reasons).toContain("compression");
    expect(touches(found.regions[0].box, typed)).toBe(true);
    expect(found.regions[0].box.width).toBeLessThan(170);

    // four letters copied to another line; the picture was never saved with loss
    const plain = page();
    const copy = { ...plain, data: plain.data.slice() };
    for (let y = 0; y < 30; y++) copy.data.set(plain.data.subarray(4 * ((y + 296) * 800 + 226), 4 * ((y + 296) * 800 + 316)), 4 * ((y + 413) * 800 + 431));
    const twice = inspectTampering(copy);
    const place = twice.regions.find((q) => touches(q.box, { x: 431, y: 413, width: 90, height: 30 }));
    expect(place?.reasons).toContain("copied");
    expect(place?.twin && touches(place.twin, { x: 226, y: 296, width: 90, height: 30 })).toBe(true);
    expect(inspectTampering(plain).regions).toEqual([]);
  });

  it("finds the same in Rust", { timeout: 30_000 }, () => {
    const once = saved(page(), 80);
    for (let y = 0; y < 30; y++) once.data.copyWithin(4 * ((y + 413) * 800 + 431), 4 * ((y + 296) * 800 + 226), 4 * ((y + 296) * 800 + 316)); // copied
    for (let y = 176; y < 208; y++) for (let p = 4 * (y * 800 + 268); p < 4 * (y * 800 + 398); p++) if ((p & 3) < 3) once.data[p] = 196; // painted over
    const twice = saved(once, 95);
    const [ts, rust] = both(twice, (img) => [inspectTampering(img), inspectTampering(img, { fileBytes: headerOf(95) }), inspectTampering(once), inspectTampering(screen(true))]);
    expect(ts.map((r) => r.regions.length > 0)).toEqual([true, true, true, false]);
    same(ts, rust, "it");
  });

  it("leaves untouched screenshots alone, whatever repeats in them", { timeout: 20_000 }, () => {
    for (const dark of [false, true]) {
      const png = screen(dark);
      expect(inspectTampering(png)).toMatchObject({ level: "none", regions: [], notes: [] });
      for (const quality of [75, 85, 95]) {
        const r = inspectTampering(saved(png, quality), { fileBytes: headerOf(quality) });
        expect([dark, quality, r.level, r.regions]).toEqual([dark, quality, "none", []]);
      }
    }
  });

  it("does not take the pattern of a photographed screen for copies", { timeout: 20_000 }, () => {
    const photo = moirePage().img;
    for (const img of [photo, saved(photo, 90)]) expect(inspectTampering(img)).toMatchObject({ level: "none", regions: [] });
  });

  it("still finds copies on a page that lies on a table with a pattern of its own", { timeout: 20_000 }, () => {
    const sheet = page();
    const copy = { ...sheet, data: sheet.data.slice() };
    for (let y = 0; y < 30; y++) copy.data.set(sheet.data.subarray(4 * ((y + 296) * 800 + 226), 4 * ((y + 296) * 800 + 316)), 4 * ((y + 413) * 800 + 431));
    const onTable = (on: RgbaImage): RgbaImage => {
      const photo = solid(1200, 960, [92, 66, 44]);
      for (let y = 0; y < 960; y++) for (let x = 0; x < 1200; x++) for (let k = 0; k < 3; k++) photo.data[4 * (y * 1200 + x) + k] *= 1 + 0.3 * Math.sin(2 * Math.PI * (0.124 * x + 0.071 * y));
      addNoise(photo, 5, 12);
      for (let y = 0; y < 640; y++) photo.data.set(on.data.subarray(4 * 800 * y, 4 * 800 * (y + 1)), 4 * ((y + 160) * 1200 + 200));
      return photo;
    };
    expect(detectMoire(onTable(sheet))).toBeGreaterThan(0.5); // (by itself the table looks like a screen)
    expect(inspectTampering(onTable(sheet)).regions).toEqual([]);
    const found = inspectTampering(onTable(copy));
    expect(found.regions.find((q) => touches(q.box, { x: 631, y: 573, width: 90, height: 30 }))?.reasons).toContain("copied");
  });

  it("finds what was changed between two savings, also when the last one was finer", { timeout: 20_000 }, () => {
    // a photographed page
    const place: Rect = { x: 268, y: 176, width: 130, height: 32 };
    const first = saved(page(), 80);
    const forged = { ...first, data: first.data.slice() };
    for (let y = place.y; y < place.y + place.height; y++) for (let x = place.x; x < place.x + place.width; x++) forged.data.fill(196, 4 * (y * 800 + x), 4 * (y * 800 + x) + 3);
    const r = rng(77);
    for (let x = place.x + 6; x < place.x + 120; x += 21) glyph(forged, x, place.y + 8, 17, 2.4, INK, r);
    const photo = inspectTampering(saved(forged, 86), { fileBytes: headerOf(86) });
    expect(photo.level).toBe("likely_edited");
    expect(photo.regions[0].reasons).toContain("compression");
    expect(touches(photo.regions[0].box, place)).toBe(true);
    expect(photo.regions[0].box.width * photo.regions[0].box.height).toBeLessThan(3 * place.width * place.height);
    expect(photo.notes).toContainEqual({ code: "resaved" });
    // the page itself, saved twice, is only that
    const twice = inspectTampering(saved(first, 86), { fileBytes: headerOf(86) });
    expect([twice.level, twice.regions, twice.notes]).toEqual(["none", [], [{ code: "resaved" }]]);

    // an amount on a screenshot, on pure white and on dark ground
    for (const dark of [false, true]) {
      const shot = saved(screen(dark), 85);
      const amount: Rect = { x: 330, y: 442, width: 324, height: 28 };
      const edited = { ...shot, data: shot.data.slice() };
      for (let y = amount.y; y < amount.y + amount.height; y++) for (let x = amount.x; x < amount.x + amount.width; x++) edited.data.fill(dark ? 34 : 255, 4 * (y * 720 + x), 4 * (y * 720 + x) + 3);
      for (let k = 0; k < 12; k++) digit(edited, 40 + k, 330 + 27 * k, 444, dark ? [226, 226, 226] : [24, 24, 24]);
      const found = inspectTampering(saved(edited, 92), { fileBytes: headerOf(92) });
      expect([dark, found.level]).toEqual([dark, "likely_edited"]);
      expect(touches(found.regions[0].box, amount)).toBe(true);
      expect(found.regions.length).toBe(1);
      expect(inspectTampering(saved(shot, 92), { fileBytes: headerOf(92) }).regions).toEqual([]);
    }
  });

  it("reads what the file says about itself", () => {
    // a JPEG header with an Exif block: Software, DateTime and DateTimeOriginal
    const text = (s: string): number[] => [...s].map((c) => c.charCodeAt(0));
    const u16 = (v: number): number[] => [v & 255, v >> 8];
    const u32 = (v: number): number[] => [...u16(v & 65535), ...u16(v >>> 16)];
    const entry = (tag: number, type: number, count: number, value: number): number[] => [...u16(tag), ...u16(type), ...u32(count), ...u32(value)];
    const tool = "Adobe Photoshop 25.0\0";
    const ifd = [...u16(3), ...entry(0x0131, 2, tool.length, 80), ...entry(0x0132, 2, 20, 110), ...entry(0x8769, 4, 1, 60), ...u32(0)];
    const sub = [...u16(1), ...entry(0x9003, 2, 20, 130), ...u32(0)];
    const tiff = [...text("II"), ...u16(42), ...u32(8), ...ifd];
    const put = (at: number, bytes: number[]): void => {
      while (tiff.length < at) tiff.push(0);
      tiff.splice(at, bytes.length, ...bytes);
    };
    put(60, sub);
    put(80, text(tool));
    put(110, text("2026:12:02 09:00:00\0"));
    put(130, text("2026:12:01 18:30:00\0"));
    const exif = [...text("Exif\0\0"), ...tiff];
    const fileBytes = Uint8Array.from([0xff, 0xd8, 0xff, 0xe1, (exif.length + 2) >> 8, (exif.length + 2) & 255, ...exif, 0xff, 0xd9]);
    const small = solid(160, 120, [190, 190, 188]);
    addNoise(small, 4, 3);
    const r = inspectTampering(small, { fileBytes });
    expect(r.notes).toEqual([
      { code: "editor", detail: "Adobe Photoshop 25.0" },
      { code: "changed_later", detail: "2026:12:02 09:00:00" },
    ]);
    expect(r.level).toBe("look_closer");
    // cut short or nonsense: never an error
    for (const n of [3, 20, 60, 120]) expect(() => inspectTampering(small, { fileBytes: fileBytes.slice(0, n) })).not.toThrow();
  });
});
