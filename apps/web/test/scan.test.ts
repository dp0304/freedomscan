import { describe, expect, it } from "vitest";
import { AUTO_FIXES, FILTER_MODES, type HandwritingSegmentation, type InkPlane, type RgbaImage } from "@freedomscan/imaging";
import { removedInks } from "../src/features/tools/exam.ts";
import { createEngine, transferables } from "../src/lib/scan/engine.ts";
import * as imaging from "../src/lib/scan/imaging.ts";
import {
  CARD_SIZE_IDS,
  COPY_SIZE_ORDER,
  defaultScanSettings,
  guessSizeId,
  dataPageSize,
  denormQuad,
  FULL_FRAME,
  insetQuad,
  isFullFrame,
  isUsableQuad,
  normQuad,
  pageDpi,
  rotateBy,
  SCAN_FILTERS,
  SCAN_FIXES,
  sourceDpiAt,
  TRAVEL_SIZE_ORDER,
} from "../src/lib/scan/helpers.ts";

/** A light page with dark text lines on a darker desk. */
function photo(w: number, h: number, page: { x: number; y: number; w: number; h: number }): RgbaImage {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const inPage = x >= page.x && x < page.x + page.w && y >= page.y && y < page.y + page.h;
      const line = inPage && (y - page.y) % 24 < 4 && x > page.x + 30 && x < page.x + page.w - 30 && y > page.y + 30 && y < page.y + page.h - 30;
      const v = !inPage ? 70 : line ? 30 : 236;
      const i = (y * w + x) * 4;
      data[i] = v;
      data[i + 1] = v;
      data[i + 2] = inPage ? v - 6 : v;
      data[i + 3] = 255;
    }
  }
  return { width: w, height: h, data };
}

/** Pale sand, brighter towards one corner, with shells on it: a photograph that could be a page. */
function sand(w: number, h: number): RgbaImage {
  const data = new Uint8ClampedArray(w * h * 4);
  let seed = 7;
  const grain = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) >>> 16) % 7;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const shell = [[240, 300], [500, 640], [600, 220], [260, 780]].some(([cx, cy]) => (x - cx!) ** 2 + (y - cy!) ** 2 < 900);
      const v = shell ? 104 : 186 + (60 * (x + y)) / (w + h) + grain();
      data.set([v, v - 8, v - 26, 255], (y * w + x) * 4);
    }
  }
  return { width: w, height: h, data };
}

/** A finished page: text above and below a dark-headed, striped table. */
function savedPage(): RgbaImage {
  const w = 850;
  const h = 1200;
  const data = new Uint8ClampedArray(w * h * 4).fill(255);
  const rect = (x0: number, y0: number, rw: number, rh: number, rgb: [number, number, number]) => {
    for (let y = y0; y < y0 + rh; y++) for (let x = x0; x < x0 + rw; x++) data.set(rgb, (y * w + x) * 4);
  };
  const print = (y0: number, y1: number) => {
    for (let y = y0; y < y1; y += 26) {
      for (let x = 90, i = 0; x < 750; x += i++ % 6 === 5 ? 20 : 11) {
        rect(x, y, 2, 11, [40, 40, 46]);
        rect(x, y + (i % 3) * 4, 7, 2, [40, 40, 46]);
      }
    }
  };
  print(90, 330);
  for (let i = 0; i < 9; i++) rect(90, 380 + i * 34, 670, 34, i === 0 ? [44, 62, 100] : i % 2 ? [255, 255, 255] : [206, 214, 230]);
  print(760, 1090);
  return { width: w, height: h, data };
}

/**
 * A photo of a screen: rows of dark text strokes on a light page, under a luma stripe pattern
 * (7 px, 30°) and a colour one (12 px, −25°), like a monitor photographed.
 */
function screenPhoto(print = 32): RgbaImage {
  const w = 1000;
  const h = 700;
  const data = new Uint8ClampedArray(w * h * 4);
  const a1 = Math.PI / 6;
  const a2 = (-25 * Math.PI) / 180;
  let seed = 7;
  const rand = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
  const ink = new Uint8Array(w * h);
  for (let top = 60; top + 18 < h - 60; top += 34) {
    for (let x = 60; x < w - 120; ) {
      const end = Math.min(w - 60, x + 30 + Math.floor(rand() * 70));
      for (let sx = x; sx < end; sx += 6 + Math.floor(rand() * 4)) {
        const y0 = top + (rand() < 0.3 ? 0 : 5);
        for (let y = y0; y < top + 18; y++) for (let dx = 0; dx < 3; dx++) ink[y * w + sx + dx] = 1;
      }
      for (let sx = x; sx < end; sx++) for (let dy = 0; dy < 2; dy++) ink[(top + 16 + dy) * w + sx] = 1;
      x = end + 14;
    }
  }
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const g = 1 + 0.1 * Math.sin((2 * Math.PI * (Math.cos(a1) * x + Math.sin(a1) * y)) / 7);
      const c = Math.sin((2 * Math.PI * (Math.cos(a2) * x + Math.sin(a2) * y)) / 12);
      const v = ink[y * w + x] ? print : 236;
      data[i] = v * g + 16 * c;
      data[i + 1] = v * g - 8 * c;
      data[i + 2] = v * g - 16 * c;
      data[i + 3] = 255;
    }
  }
  return { width: w, height: h, data };
}

const host = {
  imaging,
  decode: async (): Promise<RgbaImage> => {
    throw new Error("no decoder in tests");
  },
  encodeJpeg: async (img: RgbaImage) => new Uint8Array(Math.max(1, Math.round(img.width / 10))),
};

describe("scan helpers", () => {
  it("offers looks and fixes the library knows", () => {
    expect(FILTER_MODES).toEqual(expect.arrayContaining([...SCAN_FILTERS]));
    expect(new Set(SCAN_FILTERS).size).toBe(SCAN_FILTERS.length);
    expect([...SCAN_FIXES]).toEqual([...AUTO_FIXES]);
  });

  it("offers every document size in both copy pickers", () => {
    const ids = Object.keys(imaging.DOCUMENT_SIZES_MM).sort();
    expect([...COPY_SIZE_ORDER].sort()).toEqual(ids);
    expect([...new Set(TRAVEL_SIZE_ORDER)].sort()).toEqual(ids);
    for (const id of CARD_SIZE_IDS) expect(imaging.DOCUMENT_SIZES_MM[id].widthMm).toBeCloseTo(85.6, 1);
  });

  it("gives scanned pages a plausible resolution", () => {
    expect(pageDpi(2263, 3200)).toBe(274);
    expect(pageDpi(400, 600)).toBe(150);
    expect(pageDpi(6000, 8000)).toBe(400);
  });

  it("sizes the passport data page at exactly 125 : 88 from its corners", () => {
    const quad = [
      { x: 100, y: 200 },
      { x: 1350, y: 220 },
      { x: 1340, y: 1100 },
      { x: 110, y: 1080 },
    ];
    const size = dataPageSize(quad);
    expect(size.width).toBe(1250);
    expect(Math.abs(size.width / size.height - 125 / 88)).toBeLessThan(0.002);
    // A page seen foreshortened top-to-bottom keeps the resolution of its longer side.
    expect(dataPageSize([{ x: 0, y: 0 }, { x: 125, y: 0 }, { x: 125, y: 176 }, { x: 0, y: 176 }]).width).toBe(250);
  });

  it("checks hand-set corners and maps them to photo pixels", () => {
    expect(isUsableQuad(insetQuad(0.05))).toBe(true);
    expect(isUsableQuad(FULL_FRAME)).toBe(true);
    // Crossed (two corners swapped) or collapsed outlines are refused.
    const [a, b, c, d] = insetQuad(0.1);
    expect(isUsableQuad([a, c, b, d])).toBe(false);
    expect(isUsableQuad([a, a, c, d])).toBe(false);
    expect(isUsableQuad([{ x: 0.5, y: 0.5 }, { x: 0.55, y: 0.5 }, { x: 0.55, y: 0.55 }, { x: 0.5, y: 0.55 }])).toBe(false);
    expect(isFullFrame(normQuad(denormQuad(FULL_FRAME, 4000, 3000), 4000, 3000))).toBe(true);
    expect(denormQuad(insetQuad(0.25), 400, 200)[2]).toEqual({ x: 300, y: 150 });
  });

  it("guesses document types from shape and MRZ", () => {
    expect(guessSizeId(1000, 1000, "TD3")).toBe("passport");
    expect(guessSizeId(1586, 1000, null)).toBe("id1");
    expect(guessSizeId(1420, 1000, null)).toBe("passport");
    expect(guessSizeId(1000, 1414, null)).toBe("a4");
  });

  it("measures the dpi a copy prints at, whichever way the photo is turned", () => {
    const id1 = imaging.DOCUMENT_SIZES_MM.id1;
    expect(Math.round(sourceDpiAt(1011, 638, id1))).toBe(300);
    expect(Math.round(sourceDpiAt(638, 1011, id1))).toBe(300);
    expect(rotateBy(0, -90)).toBe(270);
    expect(rotateBy(270, 90)).toBe(0);
  });

  it("lists the ink kinds an exam clean removed", () => {
    const stats = { removedFraction: 0.02, segmenter: false, printLevel: 120, pixels: { pen: 900, red: 400, pencil: 5, highlighter: 0, handwriting: 0, print: 9000 } };
    expect(removedInks(stats, 1_000_000, { keepRed: false, keepPencil: false })).toEqual(["pen", "red"]);
    expect(removedInks(stats, 1_000_000, { keepRed: true, keepPencil: false })).toEqual(["pen"]);
  });
});

describe("scan engine", () => {
  it("renders the full page with the decisions made on the preview", async () => {
    const engine = createEngine(host);
    const src = photo(480, 640, { x: 60, y: 50, w: 360, h: 520 });
    const prep = await engine.run("prepare", { key: "p", source: src });
    expect(prep).toMatchObject({ found: true, defaultFilter: "auto", detection: { whole: false } });
    const settings = defaultScanSettings(prep.defaultFilter);
    const prev = await engine.run("preview", { key: "p", source: src, settings, thumbs: true });
    expect(prev.images).toHaveLength(1);
    expect(prev.thumbs?.map((x) => x.mode)).toEqual([...SCAN_FILTERS]);
    const again = await engine.run("preview", { key: "p", source: src, settings });
    expect(again.images[0]!.data).not.toBe(prev.images[0]!.data); // fresh buffers: the worker transfers them
    const out = await engine.run("render", { key: "p", source: src, settings: { ...settings, rotation: 90 }, applied: prev.applied, resolved: prev.resolved });
    expect(out.pages).toHaveLength(1);
    expect(out.pages[0]!.width).toBeGreaterThan(out.pages[0]!.height); // portrait page, turned a quarter
    await engine.run("release", { keys: ["p"] });
  });

  it("asks for corners when there is no clear outline, and uses the ones set by hand", async () => {
    const engine = createEngine(host);
    const flat: RgbaImage = { width: 400, height: 300, data: new Uint8ClampedArray(400 * 300 * 4).fill(200) };
    const loaded = await engine.run("docLoad", { key: "d", source: flat, expect: "card" });
    expect(loaded.needsCorners).toBe(true);
    const shown = await engine.run("photo", { key: "d", maxSide: 200 });
    expect(shown.image.width).toBe(200);
    const fixed = await engine.run("docLoad", { key: "d", source: flat, quad: insetQuad(0.25) });
    expect(fixed.needsCorners).toBe(false);
    expect(Math.abs(fixed.width - 200)).toBeLessThanOrEqual(2);
    // The scan editor: corners by hand on the preview and on the full page.
    const src = photo(480, 640, { x: 60, y: 50, w: 360, h: 520 });
    await engine.run("prepare", { key: "q", source: src });
    const settings = { ...defaultScanSettings(), quad: insetQuad(0.25) };
    const prev = await engine.run("preview", { key: "q", source: src, settings });
    expect(Math.abs(prev.images[0]!.width - 240)).toBeLessThanOrEqual(2);
    const out = await engine.run("render", { key: "q", source: src, settings, applied: prev.applied, resolved: prev.resolved });
    expect(Math.abs(out.pages[0]!.width - 240)).toBeLessThanOrEqual(2);
    await engine.run("release", { keys: ["d", "q"] });
  });

  it("takes a picture that is the page already as it is, and asks nothing", async () => {
    const engine = createEngine(host);
    const src = savedPage();
    const prep = await engine.run("prepare", { key: "w", source: src });
    expect(prep).toMatchObject({ found: false, width: 850, height: 1200, detection: { reliable: true, whole: true } });
    const [page] = (await engine.run("render", { key: "w2", source: src, settings: defaultScanSettings(), applied: null, resolved: null })).pages;
    expect(page).toMatchObject({ width: 850, height: 1200 });
    expect(await engine.run("docLoad", { key: "w", source: src })).toMatchObject({ needsCorners: false, width: 850, height: 1200 });
    await engine.run("release", { keys: ["w", "w2"] });
  });

  it("treats the full page as its preview was treated: a photograph, or a sheet of paper", async () => {
    let made: RgbaImage | null = null;
    const engine = createEngine({ ...host, encodeJpeg: async (img: RgbaImage) => ((made = img), new Uint8Array(1)) });
    const src = sand(800, 1000);
    const settings = { ...defaultScanSettings("clear"), crop: "photo" as const };
    await engine.run("prepare", { key: "t", source: src });
    const prev = await engine.run("preview", { key: "t", source: src, settings });
    expect(prev.photo).toEqual([false]);
    const blue = (img: RgbaImage) => img.data[(80 * img.width + 60) * 4 + 2]!;
    const full = async (photo: boolean[] | null) => {
      await engine.run("render", { key: "t", source: src, settings, applied: [[]], resolved: null, photo });
      return blue(made!);
    };
    expect(blue(prev.images[0]!)).toBeGreaterThan(250);
    expect(await full(prev.photo as boolean[])).toBeGreaterThan(250);
    expect(await full([true])).toBeLessThan(235); // darker sand stays darker
    await engine.run("release", { keys: ["t"] });
  }, 30_000);

  it.each([
    ["like a page of paper", 32, "clear", "auto"],
    // print made pale by a reflection: more contrast would bring back what is left of the pattern
    ["in its own tones, by name, when the print is pale", 176, "grayscale", "grayscale"],
  ])("shows the photo of a screen, its pattern taken out, %s", async (_, print, look, start) => {
    const engine = createEngine(host);
    const src = screenPhoto(print);
    const prep = await engine.run("prepare", { key: "s", source: src });
    expect(prep.defaultFilter).toBe(start);
    const settings = { ...defaultScanSettings("auto"), crop: "photo" as const };
    const prev = await engine.run("preview", { key: "s", source: src, settings, thumbs: true });
    expect(prev.applied[0]).toContain("moire");
    // The pattern is gone by the time "auto" looks, so the fix's moiré score is the hint.
    expect(prev.resolved).toEqual([look]);
    const mode = (t: Record<string, number>) => Object.keys(t).filter((k) => k.startsWith("filter:"));
    const chosen = await engine.run("render", { key: "s", source: src, settings, applied: prev.applied, resolved: null });
    expect(mode(chosen.timings)).toEqual([`filter:${look}`]);
    const ingest = await engine.run("render", { key: "s2", source: src, settings, applied: null, resolved: null });
    expect(mode(ingest.timings)).toEqual([`filter:${look}`]);
    await engine.run("release", { keys: ["s", "s2"] });
  }, 30_000);

  it("lays out a card at true size", async () => {
    const engine = createEngine(host);
    const card = photo(700, 460, { x: 10, y: 10, w: 680, h: 440 });
    const loaded = await engine.run("docLoad", { key: "c", source: card });
    expect(loaded.preview.width).toBeLessThanOrEqual(720);
    const r = await engine.run("copies", { items: [{ key: "c", sizeId: "id1" }], paper: "a4", dpi: 100, look: "original", fix: false });
    expect(r.images).toHaveLength(1);
    expect(r.placements[0]!.widthMm).toBeCloseTo(85.6, 1);
    expect(r.page.width).toBe(Math.round((210 / 25.4) * 100));
  });

  it("takes the network's word for what is written, and asks it once a page", async () => {
    // Between the table and the text below it, in the same black as the print.
    const word = { x: 200, y: 700, w: 260, h: 44 };
    const sheet = savedPage();
    for (let x = word.x; x < word.x + word.w; x += 20) {
      for (let y = word.y; y < word.y + word.h; y++) {
        const slant = Math.round((y - word.y) / 4);
        for (let dx = 0; dx < 4; dx++) sheet.data.set([36, 36, 42], (y * sheet.width + x + slant + dx) * 4);
      }
    }
    const asked: InkPlane[] = [];
    const findWriting = async (ink: InkPlane): Promise<HandwritingSegmentation> => {
      asked.push(ink);
      const handwriting = new Uint8Array(ink.width * ink.height);
      const print = new Uint8Array(ink.width * ink.height);
      const k = sheet.width / ink.width;
      for (let i = 0; i < print.length; i++) {
        if (ink.data[i]! < 40) continue;
        const x = (i % ink.width) * k;
        const y = Math.floor(i / ink.width) * k;
        const written = x > word.x - 6 && x < word.x + word.w + 20 && y > word.y - 6 && y < word.y + word.h + 6;
        (written ? handwriting : print)[i] = 250;
      }
      return { width: ink.width, height: ink.height, handwriting, print, ink: ink.data };
    };
    const made: RgbaImage[] = [];
    const encodeJpeg = async (img: RgbaImage) => (made.push(img), new Uint8Array(4));
    /** Dark pixels of the last page made, in the word and in the print under it. */
    const dark = (y0: number, y1: number): number => {
      const { data, width } = made.at(-2)!; // the page, then the same with everything on it
      let n = 0;
      for (let y = y0; y < y1; y++) for (let x = word.x; x < word.x + word.w; x++) if (data[(y * width + x) * 4]! < 140) n++;
      return n;
    };
    const job = { key: "x", source: sheet, flat: true };
    const all = { keepRed: false, keepPencil: false, blackInk: false };

    const alone = createEngine({ ...host, encodeJpeg });
    await alone.run("examClean", { ...job, ...all });
    const print = dark(760, 1090);
    expect(dark(word.y, word.y + word.h)).toBeGreaterThan(1500);

    const engine = createEngine({ ...host, encodeJpeg, findWriting });
    const { stats } = await engine.run("examClean", { ...job, ...all });
    expect(stats.segmenter).toBe(true);
    expect(dark(word.y, word.y + word.h)).toBe(0);
    expect(dark(760, 1090)).toBeGreaterThan(print * 0.98);
    await engine.run("examClean", { ...job, ...all, keepRed: true });
    expect(asked).toHaveLength(1);
    // (close print is enlarged for it)
    expect(Math.max(asked[0]!.width, asked[0]!.height)).toBeLessThanOrEqual(1.4 * imaging.HANDWRITING_SIDE);
    // Cut out anew: another page.
    await engine.run("examClean", { ...job, ...all, quad: insetQuad(0.01) });
    expect(asked).toHaveLength(2);
    await engine.run("release", { keys: ["x"] });
  }, 30_000);

  it("hands result buffers to the worker transfer list", () => {
    expect(transferables({ a: { data: new Uint8ClampedArray(5000) }, b: [new Uint8Array(10)] })).toHaveLength(1);
  });
});
