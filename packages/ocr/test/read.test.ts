import { describe, expect, it } from "vitest";
import { type Bounds, createOcrEngine, decodeCtc, documentText, lineWidth, type OcrRuntime, type RgbaImage, type TextQuad, toPictureQuad } from "../src/index.ts";
import { boundsOf, dist, quadOf, rotateQuad } from "../src/geometry.ts";

/** What stands on the upright page. */
interface Printed {
  text: string;
  box: Bounds;
}
const CHARSET = Array.from(new Set("The quick brown fox jumps over a lazy dog and naps 0123456789:.-,範例公司報價單客戶總計元<")).filter((c) => c !== " ");

/**
 * A runtime that knows the page. Like the real models it finds text in any position, but reads a line
 * only along its writing direction; the wrong way round gives rubbish with a low probability.
 */
function pretend(page: readonly Printed[], width: number, height: number, turned: 0 | 90 | 180 | 270 = 0) {
  // The picture is the page turned by `turned`.
  const [W, H] = turned % 180 ? [height, width] : [width, height];
  const lines = page.map((p) => ({ text: p.text, quad: turned ? rotateQuad(quadOf(p.box), turned, width, height) : quadOf(p.box) }));
  const calls = { detect: 0, read: 0 };
  const runtime: OcrRuntime = {
    async detectText({ page: source }) {
      calls.detect++;
      // A crop is offset by an unknown amount: find it by the marker pixels.
      const [w, h] = [source.pixels.width, source.pixels.height];
      const [ox, oy] = [source.pixels.data[0]! * 256 + source.pixels.data[1]!, source.pixels.data[2]! * 256 + source.pixels.data[3]!];
      const data = new Uint8Array(w * h);
      for (const l of lines) {
        const [x0, y0, x1, y1] = boundsOf(l.quad);
        for (let y = y0 + 8 - oy; y < y1 - 8 - oy; y++) for (let x = x0 + 8 - ox; x < x1 - 8 - ox; x++) if (x >= 0 && y >= 0 && x < w && y < h) data[Math.round(y) * w + Math.round(x)] = 240;
      }
      return { data, width: w, height: h, scaleX: 1, scaleY: 1 };
    },
    async recognizeText({ quads, onProgress }) {
      calls.read += quads.length;
      return quads.map((q, k) => {
        onProgress?.((k + 1) / quads.length);
        const middle = (c: TextQuad) => ({ x: (c[0].x + c[2].x) / 2, y: (c[0].y + c[2].y) / 2 });
        const l = lines.reduce((a, b) => (dist(middle(b.quad), middle(q)) < dist(middle(a.quad), middle(q)) ? b : a));
        const along = ((q[1].x - q[0].x) * (l.quad[1].x - l.quad[0].x) + (q[1].y - q[0].y) * (l.quad[1].y - l.quad[0].y)) / (dist(q[0], q[1]) * dist(l.quad[0], l.quad[1]));
        const steps = Math.ceil(lineWidth(q) / 8);
        const chars = Array.from(along > 0.9 ? l.text : "a:.-");
        return { ids: chars.map((c) => (c === " " ? CHARSET.length + 1 : CHARSET.indexOf(c) + 1)), at: chars.map((_, i) => Math.floor(((i + 0.5) / chars.length) * steps)), probs: chars.map(() => (along > 0.9 ? 0.98 : 0.4)), steps };
      });
    },
  };
  // Every pixel says where it is, so that crops can be told apart (see detectText).
  const pixels: RgbaImage = { width: W, height: H, data: new Uint8ClampedArray(W * H * 4) };
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) pixels.data.set([x >> 8, x & 255, y >> 8, y & 255], (y * W + x) * 4);
  return { engine: createOcrEngine({ runtime, dictionary: CHARSET }), pixels, calls };
}

const PAGE: Printed[] = [
  { text: "The quick brown fox jumps", box: [60, 80, 460, 112] },
  { text: "over a lazy dog and naps:", box: [60, 128, 460, 160] },
  { text: "範例公司報價單", box: [60, 260, 300, 296] },
  { text: "總計: 1,250.00", box: [60, 330, 300, 362] },
];

describe("createOcrEngine", () => {
  it("reads a page: text, boxes, progress", async () => {
    const { engine, pixels } = pretend(PAGE, 640, 900);
    const progress: number[] = [];
    const doc = await engine.read(pixels, { layout: "text", page: 4, onProgress: (d) => progress.push(d) });
    expect(documentText(doc)).toBe("The quick brown fox jumps over a lazy dog and naps:\n範例公司報價單\n總計: 1,250.00");
    const [page] = doc.pages;
    expect(page).toMatchObject({ page: 4, width: 640, height: 900, rotation: 0, vertical: false });
    page!.lines.forEach((l, i) => l.bounds.forEach((v, k) => expect(Math.abs(v - PAGE[i]!.box[k]!)).toBeLessThan(4)));
    expect(progress.at(-1)).toBe(1);
    expect(progress.every((v, i) => !i || v >= progress[i - 1]!)).toBe(true);
    expect(page!.timings!.total).toBeGreaterThan(0);
  });

  it("turns pages that lie on their side or upside down; boxes belong to the upright page", async () => {
    for (const turned of [90, 180, 270] as const) {
      const { engine, pixels } = pretend(PAGE, 640, 900, turned);
      const [page] = (await engine.read(pixels, { layout: "text" })).pages;
      expect(page, `turned by ${turned}`).toMatchObject({ rotation: 360 - turned, width: 640, height: 900, vertical: false });
      expect(page!.lines.map((l) => l.text)).toEqual(PAGE.map((p) => p.text));
      page!.lines.forEach((l, i) => l.bounds.forEach((v, k) => expect(Math.abs(v - PAGE[i]!.box[k]!), `turned by ${turned}, line ${i}`).toBeLessThan(5)));
      // A line of the upright page, read again from the picture as it was given.
      expect((await engine.readLine(pixels, toPictureQuad(page!, page!.lines[2]!.bounds)))?.text).toBe(PAGE[2]!.text);
    }
  });

  it("tells which way is up from a few lines", async () => {
    const long = Array.from({ length: 20 }, (_, i): Printed => ({ text: PAGE[i % 2]!.text, box: [60, 40 + i * 42, 460, 70 + i * 42] }));
    for (const turned of [0, 90, 180, 270] as const) {
      const { engine, pixels, calls } = pretend(long, 640, 900, turned);
      const r = await engine.uprightTurn(pixels);
      expect(r.rotation, `turned by ${turned}`).toBe((360 - turned) % 360);
      expect(r.confidence).toBeGreaterThan(0.9);
      expect(calls).toEqual({ detect: 1, read: turned ? 12 : 6 });
    }
    // Two lines are too little to turn a page for.
    const { engine, pixels } = pretend(PAGE.slice(0, 2), 640, 900, 180);
    expect(await engine.uprightTurn(pixels)).toEqual({ rotation: 0, confidence: 0 });
  });

  it("reads one part of a page, and one line without looking for text", async () => {
    const { engine, pixels, calls } = pretend(PAGE, 640, 900);
    const part = await engine.read(pixels, { layout: "text", region: [40, 310, 620, 400] });
    expect(part.pages[0]!.lines.map((l) => l.text)).toEqual(["總計: 1,250.00"]);
    expect(Math.abs(part.pages[0]!.lines[0]!.bounds[1] - 330)).toBeLessThan(4); // page coordinates
    calls.detect = calls.read = 0;
    const line = await engine.readLine(pixels, [60, 260, 300, 296]);
    expect(line).toMatchObject({ text: "範例公司報價單", bounds: [60, 260, 300, 296], vertical: false });
    expect(calls).toEqual({ detect: 0, read: 1 });
    expect(await engine.readLine(pixels, [60, 260, 300, 296], { minConfidence: 0.99 })).toBeNull();
  });

  it("reads several pages into one document, one picture at a time, and can be stopped", async () => {
    const { engine, pixels } = pretend(PAGE, 640, 900);
    const loaded: number[] = [];
    const doc = await engine.readPages([() => (loaded.push(1), pixels), async () => (loaded.push(2), pixels)], { layout: "text" });
    expect(doc.pages.map((p) => p.page)).toEqual([1, 2]);
    expect(new Set(doc.pages.flatMap((p) => p.blocks.map((b) => b.id))).size).toBe(doc.pages.reduce((n, p) => n + p.blocks.length, 0));
    expect(loaded).toEqual([1, 2]);
    await expect(engine.read(pixels, { signal: AbortSignal.abort() })).rejects.toThrow();
  });
});

describe("decodeCtc", () => {
  const charset = ["", ..."AB<1", " "];
  it("joins repeats, keeps doubles that a blank parts, and places the characters", () => {
    const all = decodeCtc({ ids: [0, 1, 1, 0, 1, 2, 0, 0], probs: [1, 0.5, 0.9, 1, 0.8, 0.7, 1, 1], steps: 8 }, charset);
    expect(all.text).toBe("AAB");
    expect(all.scores).toEqual([0.9, 0.8, 0.7]);
    expect(all.spans).toHaveLength(6);
    expect(all.spans.every((v, i) => !i || v >= all.spans[i - 1]!)).toBe(true);
    // The same line without its blanks, the way native runtimes send it.
    expect(decodeCtc({ ids: [1, 1, 1, 2], at: [1, 2, 4, 5], probs: [0.5, 0.9, 0.8, 0.7], steps: 8 }, charset)).toEqual(all);
  });

  it("has no blanks in machine-readable lines", () => {
    const text = `A < < B 1 1 ${"< ".repeat(26)}`.trim();
    const ids = Array.from(text, (c) => (c === " " ? 5 : charset.indexOf(c)));
    const read = decodeCtc({ ids: ids.flatMap((v) => [v, 0]), probs: ids.flatMap(() => [0.9, 1]), steps: 2 * ids.length }, charset);
    expect(read.text).toBe(text.replaceAll(" ", ""));
    expect(read.spans).toHaveLength(2 * read.text.length);
  });
});
