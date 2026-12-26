import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import type { RgbaImage } from "@freedomscan/imaging";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type Arg, type Host, type Judged, type Photo, type SheetRead, createEngine } from "../src/lib/photo/engine.ts";
import { transferables } from "../src/lib/jobs/wire.ts";
import { Memo, pictureMemory } from "../src/lib/photo/memo.ts";
import { fullQuad } from "../src/lib/scan.ts";
import { fakeWorkers, settle } from "./fake-worker.ts";

const rgba = (width: number, height: number): RgbaImage => ({ width, height, data: new Uint8ClampedArray(width * height * 4) });
const never = { at: async () => undefined };

describe("pictures that are kept", () => {
  it("stay within the memory there is: what nobody asked for the longest goes first", () => {
    const memo = new Memo(100);
    memo.keep("a", 1, 40);
    memo.keep("b", 2, 40);
    memo.peek("a");
    memo.keep("c", 3, 40);
    expect([memo.peek("a"), memo.peek("b"), memo.peek("c")]).toEqual([1, undefined, 3]);
    expect(memo.bytes).toBe(80);
    // The one being worked on stays, however large; there is no room for others then.
    memo.keep("d", 4, 500);
    expect([memo.peek("a"), memo.peek("c"), memo.peek("d")]).toEqual([undefined, undefined, 4]);
    memo.keep("d", 5, 10);
    expect(memo.bytes).toBe(10);
  });
  it("take less where there is less: Safari doesn't tell, and is on phones", () => {
    expect([undefined, 1, 4, 8, 64].map((gb) => pictureMemory(gb) / 1024 / 1024)).toEqual([128, 96, 192, 384, 512]);
  });
});

describe("the jobs", () => {
  /** A library that takes notes instead of looking at pixels, and photos of 1000 × 800. */
  function bench(memory: number) {
    const decode = vi.fn(async () => rgba(1000, 800));
    const warpPerspective = vi.fn(() => rgba(900, 700));
    const encodeRgba = vi.fn(async (_: RgbaImage) => new Uint8Array(5));
    const engine = createEngine({
      imaging: {
        detectDocument: () => ({ quad: fullQuad(900, 700), reliable: true }),
        assessQuality: () => ({ hints: [] }),
        warpPerspective,
        pageEdges: () => null,
        resizeToFit: (x: RgbaImage, side: number) => (Math.max(x.width, x.height) <= side ? x : rgba(side, Math.round((side * x.height) / x.width))),
        isIdCard: () => false,
        isPhotograph: () => false,
        analyzeFilter: () => ({ mode: "clear" }),
        applyFilter: (x: RgbaImage) => rgba(x.width, x.height),
        rotate: (x: RgbaImage) => x,
      },
      canvas: { encodeRgba, scaleRgba: (x: RgbaImage) => x, toPicture: async ({ width, height }: RgbaImage) => ({ width, height }) },
      decode,
      findWriting: async () => null,
      writingSide: 1600,
      memory,
    } as unknown as Host);
    return { engine, decode, warpPerspective, encodeRgba };
  }
  const photos = Array.from({ length: 20 }, (_, i): Photo => ({ id: `p${i}`, file: new Blob([String(i)]) }));

  it("make a page again from its photo when its pixels had to go: twenty photos fit where one does", async () => {
    // Room for one page and its copy, not for more.
    const { engine, decode, warpPerspective, encodeRgba } = bench(6e6);
    const pages: { photo: Photo; seen: SheetRead & Partial<Judged> }[] = [];
    for (const photo of photos) pages.push({ photo, seen: await engine.read({ id: `s-${photo.id}`, photo, judge: true, measure: false }, never) });
    expect(decode).toHaveBeenCalledTimes(20);
    const wish = ({ photo, seen }: (typeof pages)[0]): Arg<"page"> => ({ sheet: { id: `s-${photo.id}`, photo, quad: seen.outline }, look: "auto", fixes: [], auto: seen.auto!, photo: seen.photo, net: false, rotation: 0, adjust: { brightness: 0, contrast: 0, sharpness: 0 }, quality: 0.85 });
    // The last one is still there; the first is opened and flattened anew, with the same corners.
    await engine.page(wish(pages[19]!), never);
    expect(decode).toHaveBeenCalledTimes(20);
    const file = await engine.page(wish(pages[0]!), never);
    expect(decode).toHaveBeenCalledTimes(21);
    expect(warpPerspective.mock.calls.at(-1)).toEqual(warpPerspective.mock.calls[0]);
    expect(encodeRgba.mock.calls.at(-1)![0]).toMatchObject({ width: 900, height: 700 });
    expect(file).toMatchObject({ width: 900, height: 700 });
  });

  it("say what they are doing in the order it happens, up to the end", async () => {
    const { engine } = bench(1e9);
    const said: [string, number, number][] = [];
    const at = async (step: string, from: number, to: number) => void said.push([step, from, to]);
    await engine.read({ id: "s", photo: photos[0]!, judge: true, measure: false }, { at });
    expect(said.map(([step]) => step)).toEqual(["open", "edges", "cut", "look"]);
    for (const [i, [, from]] of said.entries()) expect(from).toBe(i ? said[i - 1]![2] : 0);
    expect(said.at(-1)![2]).toBe(1);
  });

  it("stop between two steps", async () => {
    const { engine, warpPerspective } = bench(1e9);
    const at = async (step: string) => {
      if (step === "cut") throw new Error("stopped");
    };
    await expect(engine.read({ id: "s", photo: photos[0]!, judge: true, measure: false }, { at })).rejects.toThrow("stopped");
    expect(warpPerspective).not.toHaveBeenCalled();
  });

  it("hand files over instead of copying them", () => {
    const bytes = new Uint8Array(8);
    expect(transferables({ a: [{ bytes }], n: 1, s: "x", none: null })).toEqual([bytes.buffer]);
  });
});

describe("opening a photo", () => {
  /** What the browser is asked for: `w` × `h` is the picture, turned upright. */
  function browser(w: number, h: number) {
    const canvases: { width: number; height: number; most: number }[] = [];
    vi.stubGlobal(
      "OffscreenCanvas",
      class {
        most: number;
        constructor(
          public width: number,
          public height: number,
        ) {
          this.most = width * height;
          canvases.push(this);
        }
        getContext() {
          return { drawImage: () => undefined, getImageData: (_x: number, _y: number, width: number, height: number) => ({ data: { length: width * height * 4 } }) };
        }
      },
    );
    const createImageBitmap = vi.fn(async (_: Blob, o: ImageBitmapOptions) => ({ width: o.resizeWidth ?? w, height: o.resizeWidth ? Math.round((o.resizeWidth * h) / w) : h, close: () => undefined }));
    vi.stubGlobal("createImageBitmap", createImageBitmap);
    return { canvases, createImageBitmap };
  }
  const jpeg = (w: number, h: number) => new Blob([Uint8Array.from([0xff, 0xd8, 0xff, 0xc0, 0, 17, 8, h >> 8, h & 255, w >> 8, w & 255, 3, 0, 0, 0, 0, 0, 0, 0, 0, 0])]);
  afterEach(() => vi.unstubAllGlobals());

  it("makes one of 48 megapixels smaller while it is decoded: Safari can't hold it in one piece", async () => {
    const { decodeImage } = await import("../src/lib/browser/canvas.ts");
    const { canvases, createImageBitmap } = browser(6048, 8064);
    const { image, naturalWidth, naturalHeight } = await decodeImage(jpeg(6048, 8064), { maxSide: 3200 });
    expect(createImageBitmap.mock.calls[0]![1]).toMatchObject({ resizeWidth: 2400, resizeQuality: "high", imageOrientation: "from-image" });
    expect([image.width, image.height, naturalWidth, naturalHeight]).toEqual([2400, 3200, 6048, 8064]);
    // Nothing is left behind for the garbage collector to find.
    expect(canvases.map((c) => c.width * c.height)).toEqual([0]);
  });
  it("never asks a phone for a larger canvas than it has, whatever is allowed", async () => {
    const { CANVAS_PIXELS, decodeImage } = await import("../src/lib/browser/canvas.ts");
    for (const [w, h] of [
      [8064, 6048],
      [5000, 5000],
      [12000, 1500],
    ] as const) {
      const { canvases } = browser(w, h);
      const { image } = await decodeImage(jpeg(w, h), { maxSide: 6000 });
      for (const c of canvases) expect(c.most).toBeLessThanOrEqual(CANVAS_PIXELS);
      expect(Math.abs(image.width / image.height - w / h)).toBeLessThan(0.01);
    }
  });
  it("leaves everything else to the browser as before", async () => {
    const { decodeImage } = await import("../src/lib/browser/canvas.ts");
    const { createImageBitmap } = browser(4032, 3024);
    const { image } = await decodeImage(jpeg(4032, 3024), { maxSide: 3200 });
    expect(createImageBitmap.mock.calls[0]![1]).toEqual({ imageOrientation: "from-image" });
    expect([image.width, image.height]).toEqual([3200, 2400]);
  });
  it("says what it was that didn't open", async () => {
    const { decodeImage, pictureSize } = await import("../src/lib/browser/canvas.ts");
    vi.stubGlobal("createImageBitmap", () => Promise.reject(new Error("no")));
    const heic = new Blob([Uint8Array.from([0, 0, 0, 24, ...[..."ftypheic"].map((c) => c.charCodeAt(0)), 0, 0, 0, 0])]);
    await expect(decodeImage(heic)).rejects.toMatchObject({ name: "DecodeError", kind: "heic" });
    await expect(pictureSize(heic)).rejects.toMatchObject({ name: "DecodeError", kind: "heic" });
    await expect(decodeImage(new Blob(["hello"]))).rejects.toMatchObject({ name: "DecodeError", kind: null });
  });
});

describe("the photo worker", () => {
  let crew: ReturnType<typeof fakeWorkers>["crew"];
  const photo: Photo = { id: "p", file: new Blob(["x"]) };
  const load = () => import("../src/lib/photo/client.ts");
  const stopNow = () => Object.assign(new Error("stopped"), { name: "AbortError", now: true });

  beforeEach(() => {
    vi.resetModules();
    const fake = fakeWorkers();
    crew = fake.crew;
    vi.stubGlobal("Worker", fake.Worker);
  });
  afterEach(() => vi.unstubAllGlobals());

  it("gets one job at a time, and what somebody looks at before what waits longer", async () => {
    const { ask } = await load();
    const done: string[] = [];
    void ask("size", { file: photo.file }).then(() => done.push("first"));
    void ask("photo", { photo }).then(() => done.push("waits"));
    void ask("picture", { photo }, { rank: 0 }).then(() => done.push("looked at"));
    await settle();
    const [w] = crew.made;
    expect(w!.jobs).toEqual(["size"]);
    w!.answer(1);
    await settle();
    expect(w!.jobs).toEqual(["size", "picture"]);
    w!.answer(1);
    await settle();
    w!.answer(1);
    await settle();
    expect(done).toEqual(["first", "looked at", "waits"]);
    expect(crew.made).toHaveLength(1);
  });

  it("is told what is not wanted any more, and keeps what it holds for the next job", async () => {
    const { ask } = await load();
    const [old, waiting] = [new AbortController(), new AbortController()];
    const gone = ask("photo", { photo }, { signal: old.signal }).catch((e: Error) => e.name);
    const never = ask("size", { file: photo.file }, { signal: waiting.signal }).catch((e: Error) => e.name);
    const next = ask("picture", { photo });
    await settle();
    waiting.abort();
    old.abort();
    expect([await gone, await never]).toEqual(["AbortError", "AbortError"]);
    await settle();
    const [w] = crew.made;
    expect(w!.got.map((m) => m.op ?? m.type)).toEqual(["start", "photo", "stop", "picture"]);
    w!.answer("shown");
    expect(await next).toBe("shown");
    expect(crew.made).toHaveLength(1);
  });

  it("is sent home when somebody presses stop while it is deep in a step; the next job finds a new one", async () => {
    const { ask } = await load();
    const stop = new AbortController();
    const pressed = ask("photo", { photo }, { signal: stop.signal }).catch((e: Error) => e.name);
    await settle();
    crew.made[0]!.silent = true;
    stop.abort(stopNow());
    const at = performance.now();
    expect(await pressed).toBe("AbortError");
    expect(performance.now() - at).toBeLessThan(50);
    const next = ask("size", { file: photo.file });
    await vi.waitFor(() => expect(crew.made).toHaveLength(2));
    expect(crew.made[0]!.ended).toBe(true);
    await settle();
    crew.made[1]!.answer("done");
    expect(await next).toBe("done");
  });

  it("stays when it hears the stop in time", async () => {
    const { ask } = await load();
    const stop = new AbortController();
    void ask("photo", { photo }, { signal: stop.signal }).catch(() => undefined);
    await settle();
    stop.abort(stopNow());
    void ask("size", { file: photo.file });
    await settle();
    expect(crew.made).toHaveLength(1);
    expect(crew.made[0]!.jobs).toEqual(["photo", "size"]);
  });

  it("is replaced once when it breaks down or runs out of memory, and the job is done again", async () => {
    const { ask } = await load();
    const first = ask("photo", { photo });
    await settle();
    crew.made[0]!.breaks();
    await settle();
    crew.made[1]!.answer("again");
    expect(await first).toBe("again");

    const second = ask("photo", { photo });
    await settle();
    const { id } = crew.made[1]!.got.at(-1)!;
    crew.made[1]!.says({ id, error: "Array buffer allocation failed", name: "RangeError" });
    await settle();
    expect(crew.made[1]!.ended).toBe(true);
    crew.made[2]!.breaks();
    await expect(second).rejects.toThrow("broke down");
  });

  it("asks the page what only the page can find out", async () => {
    const findWriting = vi.fn(async () => ({ width: 2, height: 2, handwriting: new Uint8Array(4) }));
    vi.doMock("../src/lib/browser/writing.ts", () => ({ findWriting }));
    const { ask } = await load();
    void ask("photo", { photo });
    await settle();
    const ink = { width: 1, height: 1, data: new Uint8Array(1) };
    crew.made[0]!.says({ question: 7, asked: { ink } });
    await vi.waitFor(() => expect(crew.made[0]!.got.at(-1)).toMatchObject({ type: "told", question: 7, answer: { width: 2 } }));
    expect(findWriting).toHaveBeenCalledWith(ink);
    // A file that doesn't open here either.
    crew.made[0]!.says({ question: 8, asked: { file: new Blob(["x"]), maxSide: 100 } });
    await vi.waitFor(() => expect(crew.made[0]!.got.at(-1)).toEqual({ type: "told", question: 8, answer: null }));
  });

  it("passes on which kind of picture did not open", async () => {
    const { ask } = await load();
    const failed = ask("photo", { photo });
    await settle();
    const { id } = crew.made[0]!.got.at(-1)!;
    crew.made[0]!.says({ id, error: "no", name: "DecodeError:heic" });
    await expect(failed).rejects.toMatchObject({ name: "DecodeError", kind: "heic" });
  });

  it("is not needed: without one that can draw, the page does the job itself, and never asks again", async () => {
    crew.able = false;
    const size = vi.fn(async (_: unknown, { at }: { at(step: string, from: number, to: number): Promise<void> }) => {
      await at("open", 0, 1);
      return { width: 3, height: 4 };
    });
    vi.doMock("../src/lib/photo/engine.ts", () => ({ createEngine: () => ({ size }) }));
    vi.doMock("../src/lib/browser/imaging.ts", () => ({}));
    const { ask } = await load();
    const marks: unknown[] = [];
    expect(await ask("size", { file: photo.file }, { onMark: (m) => marks.push(m) })).toEqual({ width: 3, height: 4 });
    expect(marks).toEqual([{ step: "open", from: 0, to: 1 }]);
    await ask("size", { file: photo.file });
    expect(crew.made).toHaveLength(1);
    expect(crew.made[0]!.ended).toBe(true);
    const stop = new AbortController();
    stop.abort();
    await expect(ask("size", { file: photo.file }, { signal: stop.signal })).rejects.toMatchObject({ name: "AbortError" });
  });

  it("is not waited for by a page that nobody looks at: that one paints nothing, and goes on all the same", async () => {
    crew.able = false;
    vi.stubGlobal("requestAnimationFrame", () => 0);
    const size = async (_: unknown, { at }: { at(step: string, from: number, to: number): Promise<void> }) => at("open", 0, 1).then(() => "read");
    vi.doMock("../src/lib/photo/engine.ts", () => ({ createEngine: () => ({ size }) }));
    vi.doMock("../src/lib/browser/imaging.ts", () => ({}));
    const { ask } = await load();
    const late = new Promise((go) => setTimeout(() => go("still waiting"), 1000));
    expect(await Promise.race([ask("size", { file: photo.file }), late])).toBe("read");
  });
});

describe("the page's thread", () => {
  it("never touches pixels: no tool names the library or the canvas, they ask for jobs", () => {
    const dir = path.join(import.meta.dirname, "../src/islands");
    for (const file of readdirSync(dir, { recursive: true, encoding: "utf8" })) {
      if (!/\.tsx?$/.test(file)) continue;
      const code = readFileSync(path.join(dir, file), "utf8");
      const used = [...code.matchAll(/^(?:import|export)\s+(?!type\b)[^;]*?from\s+"([^"]+)"/gm), ...code.matchAll(/import\("([^"]+)"\)/g)].map((m) => m[1]!);
      expect(used.filter((from) => /browser\/(canvas|imaging)\.ts$|@freedomscan\/imaging$/.test(from)), file).toEqual([]);
    }
  });
});
