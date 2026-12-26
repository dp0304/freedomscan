import { describe, expect, it } from "vitest";
import type { QuadDetection, RgbaImage } from "@freedomscan/imaging";
import { createEngine } from "../src/lib/scan/engine.ts";
import * as imaging from "../src/lib/scan/imaging.ts";
import { defaultScanSettings, isCardShaped, sheetFixes, type ScanSettings } from "../src/lib/scan/helpers.ts";

const W = 700;
const H = 980;
const LEFT = 60;
const RIGHT = 640;

/** A page of set text, every line from margin to margin; `bend`: rolled from top to bottom, its middle is nearer to the camera. */
function textPage(bend = 0): RgbaImage {
  const flat = new Uint8Array(W * H).fill(240);
  let seed = 4;
  const rand = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  for (let top = 80; top < H - 80; top += 32) {
    let word = 5;
    for (let x = LEFT; x + 11 <= RIGHT; x += 12) {
      if (word-- === 0 && x + 40 < RIGHT) {
        word = 3 + Math.floor(rand() * 6);
        continue;
      }
      const bar = Math.floor(rand() * 14);
      for (let y = 0; y < 15; y++) for (let dx = 0; dx < 11; dx++) if (dx < 2 || dx > 8 || Math.abs(y - bar) < 2) flat[(top + y) * W + x + dx] = 42;
    }
  }
  const data = new Uint8ClampedArray(W * H * 4).fill(255);
  for (let y = 0; y < H; y++) {
    const wider = 1 + bend * Math.sin((Math.PI * (y + 0.5)) / H);
    for (let x = 0; x < W; x++) {
      const u = Math.min(W - 1.001, Math.max(0, W / 2 + (x + 0.5 - W / 2) / wider - 0.5));
      const i = Math.floor(u);
      const v = flat[y * W + i]! * (i + 1 - u) + flat[y * W + i + 1]! * (u - i);
      data.set([v + 4, v + 1, v - 6], (y * W + x) * 4);
    }
  }
  return { width: W, height: H, data };
}

/** How far the left ends of the lines are off one straight line at most, in pixels. */
function marginBend(img: RgbaImage): number {
  const starts: { x: number; y: number }[] = [];
  for (let y = 2; y < img.height; y += 2) {
    for (let x = 0; x < img.width / 2; x++) {
      if (img.data[(y * img.width + x) * 4 + 1]! >= 130) continue;
      starts.push({ x, y });
      break;
    }
  }
  const [a, b] = [starts[0]!, starts.at(-1)!];
  return Math.max(...starts.map((p) => Math.abs(p.x - a.x - ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y))));
}

function setUp(instead: Partial<typeof imaging> = {}) {
  const pages: RgbaImage[] = [];
  const engine = createEngine({
    // (the pages fill their pictures: no outline to look for)
    imaging: { ...imaging, detectDocument: () => null, ...instead },
    decode: () => Promise.reject(new Error("no decoder in tests")),
    encodeJpeg: async (img) => (pages.push(img), new Uint8Array(1)),
  });
  /** The preview and the page stored from it. */
  const both = async (source: RgbaImage, change: Partial<ScanSettings>) => {
    const settings: ScanSettings = { ...defaultScanSettings(), ...change };
    const seen = await engine.run("preview", { key: "p", source, settings });
    const { timings } = await engine.run("render", { key: "p", source, settings, sheet: seen.sheet, applied: seen.applied, resolved: seen.resolved, photo: seen.photo });
    return { seen, stored: pages.at(-1)!, timings };
  };
  return { engine, both };
}

describe("the paper itself, before its light and colours", () => {
  it("lays bent paper flat, stores the page as it was shown, and leaves it when asked to", async () => {
    const bent = textPage(0.05);
    expect(marginBend(bent)).toBeGreaterThan(8);
    const { both } = setUp();
    const { seen, stored } = await both(bent, {});
    expect(sheetFixes(seen.sheet)).toEqual(["flat"]);
    expect(marginBend(seen.images[0]!)).toBeLessThan(4);
    expect([stored.width, stored.height]).toEqual([seen.images[0]!.width, seen.images[0]!.height]);
    expect(marginBend(stored)).toBeLessThan(4);
    // The photo's own colours are no reason to keep its bends.
    const own = await both(bent, { filter: "original" });
    expect(sheetFixes(own.seen.sheet)).toEqual(["flat"]);
    expect(own.seen.applied).toEqual([[]]);
    // Off: by itself, or with the one-tap fix it is a part of; asked for, it does not need that.
    for (const change of [{ flat: "never" }, { fix: false }] as const) {
      const as = await both(bent, change);
      expect(as.seen.sheet).toEqual({});
      expect(marginBend(as.stored)).toBeGreaterThan(8);
    }
    expect(sheetFixes((await both(bent, { fix: false, flat: "always" })).seen.sheet)).toEqual(["flat"]);
  }, 60_000);

  it("shows bends and fingers when the page is compared with its photo", async () => {
    const bent = textPage(0.05);
    const { engine } = setUp();
    const { images } = await engine.run("preview", { key: "p", source: bent, settings: defaultScanSettings(), original: true });
    expect(marginBend(images[0]!)).toBeGreaterThan(8);
  }, 60_000);

  it("leaves a flat page alone, and an open book to the step for two pages", async () => {
    const { both, engine } = setUp();
    const { seen, timings } = await both(textPage(), {});
    expect(seen.sheet).toEqual({});
    // Nothing was found on the small copy: the full page is not searched again.
    expect(timings.flatten).toBeUndefined();
    const book = setUp({ findBookGutter: () => ({ x: 450, confidence: 0.9 }) as ReturnType<typeof imaging.findBookGutter>, flattenPage: () => { throw new Error("an open book is not one sheet"); } });
    const wide: RgbaImage = { width: 900, height: 640, data: new Uint8ClampedArray(900 * 640 * 4).fill(236) };
    const open = await book.engine.run("preview", { key: "b", source: wide, settings: defaultScanSettings() });
    expect(open.sheet).toEqual({});
    await engine.run("release", { keys: ["p"] });
  }, 60_000);

  it("paints fingers over before it flattens, once on the small copy and once on the page that is stored", async () => {
    const done: string[] = [];
    const { both } = setUp({
      detectFingers: () => (done.push("look"), { boxes: [{ x: 0, y: 200, width: 60, height: 90 }] }) as ReturnType<typeof imaging.detectFingers>,
      removeFingers: (img) => (done.push("paint"), imaging.cloneImage(img)),
      flattenPage: ((img) => (done.push("flatten"), { image: img, flat: true, bow: 0, sideBow: 0 })) as typeof imaging.flattenPage,
    });
    const { seen } = await both(textPage(), {});
    expect(sheetFixes(seen.sheet)).toEqual(["fingers"]);
    expect(done).toEqual(["look", "paint", "flatten", "paint"]);
  }, 60_000);

  it("covers the table beside a corner that curls, in the preview, on the stored page and in the tools", async () => {
    const page = textPage();
    const [x0, y0, w, h] = [90, 110, W + 180, H + 220];
    const photo: RgbaImage = { width: w, height: h, data: new Uint8ClampedArray(w * h * 4).fill(255) };
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const [u, v] = [x - x0, y - y0];
        // the paper ends above a curve at its lower left corner
        const paper = u >= 0 && v >= 0 && u < W && v < H - 36 * Math.max(0, 1 - u / 260) ** 2;
        const grain = ((x * 7 + y * 13) % 11) + ((y * 5) % 7);
        photo.data.set(paper ? page.data.subarray((v * W + u) * 4, (v * W + u) * 4 + 3) : [84 + grain, 60 + grain, 38 + grain], (y * w + x) * 4);
      }
    }
    const quad = [{ x: x0, y: y0 }, { x: x0 + W, y: y0 }, { x: x0 + W, y: y0 + H }, { x: x0, y: y0 + H }] as QuadDetection["quad"];
    const { both, engine } = setUp({ detectDocument: () => ({ quad, confidence: 0.95, reliable: true }) });
    /** Light in the corner, 2 % in from both sides. */
    const corner = (img: RgbaImage) => img.data[(Math.round(0.992 * img.height) * img.width + Math.round(0.02 * img.width)) * 4]!;
    const { seen, stored } = await both(photo, {});
    expect(sheetFixes(seen.sheet)).toEqual(["edges"]);
    expect(corner(seen.images[0]!)).toBeGreaterThan(225);
    expect(corner(stored)).toBeGreaterThan(225);
    // The one-tap fix is off: the page as it was cut out.
    const as = await both(photo, { fix: false, filter: "original" });
    expect(as.seen.sheet).toEqual({});
    expect(corner(as.stored)).toBeLessThan(130);
    expect(sheetFixes((await engine.run("docLoad", { key: "d", source: photo, side: false })).sheet)).toEqual(["edges"]);
    expect(sheetFixes((await engine.run("examLoad", { key: "e", source: photo })).sheet)).toEqual(["edges"]);
    expect((await engine.run("examLoad", { key: "e", source: photo, repair: false })).sheet).toEqual({});
  }, 60_000);

  it("fills the corners of a card, which has no fingers on it and does not bend", async () => {
    const never = () => {
      throw new Error("not on a card");
    };
    const { engine, both } = setUp({ cardCorners: (img) => ({ image: imaging.cloneImage(img), corners: true }) as unknown as ReturnType<typeof imaging.cardCorners>, detectFingers: never, removeFingers: never, flattenPage: never });
    const card: RgbaImage = { width: 856, height: 540, data: new Uint8ClampedArray(856 * 540 * 4).fill(210) };
    expect(isCardShaped(856, 540)).toBe(true);
    expect(isCardShaped(1400, 850)).toBe(false); // (legal paper on its side)
    expect(sheetFixes((await both(card, {})).seen.sheet)).toEqual(["corners"]);
    expect((await both(card, { fix: false })).seen.sheet).toEqual({});
    expect((await engine.run("docLoad", { key: "c", source: card, expect: "card" })).sheet).toEqual({ corners: true });
    expect((await engine.run("docLoad", { key: "c", source: card, expect: "card", repair: false })).sheet).toEqual({});
  }, 60_000);

  it("keeps the page when a repair fails", async () => {
    const { both } = setUp({
      flattenPage: () => {
        throw new Error("out of memory");
      },
    });
    const { seen, stored } = await both(textPage(0.05), {});
    expect(seen.sheet).toEqual({});
    expect(stored.width).toBe(W);
  }, 60_000);

  it("does not cut a photo down to something printed on the page", async () => {
    const box: QuadDetection = { quad: [{ x: 140, y: 530 }, { x: 546, y: 530 }, { x: 546, y: 670 }, { x: 140, y: 670 }], confidence: 0.46, reliable: false };
    const { engine } = setUp({ detectDocument: () => box });
    const r = await engine.run("prepare", { key: "s", source: textPage() });
    // Nothing found: the corner editor asks, and starts from the whole photo.
    expect(r).toMatchObject({ found: false, detection: null, width: W, height: H });
    const sure = setUp({ detectDocument: () => ({ ...box, confidence: 0.9, reliable: true }) });
    expect((await sure.engine.run("prepare", { key: "s", source: textPage() })).found).toBe(true);
  }, 60_000);
});
