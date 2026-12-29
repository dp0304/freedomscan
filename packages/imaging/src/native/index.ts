/**
 * What is slow in this package, compiled from Rust: finding the page, straightening it, fingers and table beside it, bends,
 * books, every look, grain, moiré, print from the back, handwriting, notes, carbon copies, old photos. crates/imaging has the
 * sources; `imaging.wasm` beside this file is built by `node scripts/native.ts`. Install it once in each worker; from then on
 * the functions of this package use it by themselves. It gives what the TypeScript gives, to the pixel, in about a third of
 * the time.
 *
 * It needs WebAssembly with vectors (Chrome 91, Firefox 89, Safari 16.4). Where that is missing, or when something goes wrong
 * in there (no memory left, above all), the TypeScript does the work.
 */
import type { FingerDetection } from "../book.ts";
import type { DocumentKind } from "../detect.ts";
import type { AutoFilterAnalysis } from "../filters.ts";
import { type Native, type PaperCells, useNative } from "../internal/native.ts";
import type { PaperModel } from "../internal/paper.ts";
import { packedPixels } from "../internal/resample.ts";
import type { FilterMode } from "../modes.ts";
import type { MoireAnalysis } from "../moire.ts";
import type { PageEdges } from "../pageedges.ts";
import type { PhotoHdStep } from "../photohd.ts";
import { HINT_ORDER } from "../quality.ts";
import type { Quad, RgbaImage } from "../types.ts";

// (this package is written without the types of browsers: it runs in workers, in Node and in the engine of the phones)
declare const WebAssembly: { Module: new (code: Uint8Array) => object; Instance: new (module: object) => { exports: unknown } };
declare const setTimeout: (f: () => void, ms: number) => { unref?(): void } | number;
declare const clearTimeout: (timer: unknown) => void;
declare const console: { warn(...what: unknown[]): void };

/** Addresses and handles are numbers; those above 2 GB come out negative. See crates/imaging/src/abi.rs and what is beside it in abi/. */
interface Exports {
  memory: { buffer: ArrayBuffer };
  scan_memory_new(bytes: number): number;
  scan_memory_drop(memory: number, bytes: number): void;
  scan_picture_new(width: number, height: number): number;
  scan_picture_drop(picture: number): void;
  scan_picture_width(picture: number): number;
  scan_picture_height(picture: number): number;
  scan_picture_pixels(picture: number): number;
  scan_detect(picture: number, side: number, least: number, area: number, expect: number, whole: number, out: number): number;
  scan_quality(picture: number, corners: number, missing: number, light: number, blur: number, edges: number, out: number): void;
  scan_warp(picture: number, corners: number, width: number, height: number, trim: number): number;
  scan_divide(picture: number, gw: number, gh: number, paper: number, white: number, luma: number): number;
  scan_sharpen(picture: number, amount: number, radius: number, threshold: number, overshoot: number): number;
  scan_photo_hd(picture: number, double: number, denoise: number, sharpen: number, out: number): number;
  scan_page_new(picture: number): number;
  scan_page_drop(page: number): void;
  scan_page_width(page: number): number;
  scan_page_height(page: number): number;
  scan_page_pixels(page: number): number;
  scan_page_paper(page: number, out: number): void;
  scan_page_look(page: number, filter: number, photo: number, window: number, k: number): number;
  scan_page_analyze(page: number, photo: number, repaired: number, pattern: number, out: number): number;
  scan_page_even(page: number, white: number): number;
  scan_page_grain(page: number, out: number): number;
  scan_page_calm(page: number): number;
  scan_page_moire(page: number, grid: number, photo: number, out: number): number;
  scan_page_demoire(page: number, strength: number, least: number, known: number, analysis: number): number;
  scan_page_ghosts(page: number, cut: number, gw: number, gh: number, paper: number, out: number): void;
  scan_page_lift(page: number, cut: number, gw: number, gh: number, paper: number, strength: number): number;
  scan_page_classes(page: number, classes: number, darkness: number): void;
  scan_page_ink(page: number, side: number, ink: number, out: number): void;
  scan_page_strokes(page: number, bits: number, width: number, height: number, planes: number, taken: number, classes: number, out: number): number;
  scan_page_fingers(page: number, out: number): void;
  scan_page_uncover(page: number): number;
  scan_page_edges(page: number, around: number, out: number): number;
  scan_page_cover(page: number, counts: number, depths: number): number;
  scan_page_flatten(page: number, drawn: number, least: number, focal: number, crop: number, out: number): number;
  scan_page_unroll(page: number, side: number, least: number, focal: number, below: number, arc: number, crop: number): number;
  scan_page_gutter(page: number, out: number): void;
  scan_page_fold(page: number, most: number): number;
  scan_page_ruled(page: number, strength: number, vertical: number): number;
  scan_page_carbon(page: number, stamps: number, boost: number): number;
}

/** In the order of `Filter` and `Reason` in crates/imaging/src/filters.rs, of `Kind` in detect.rs, and of what `scan_photo_hd` writes. */
const LOOKS = ["clear", "brighten", "sharpen_strong", "no_shadow", "whiteboard", "invert", "lighten", "enhance", "color", "grayscale", "bw", "bw_stamp", "eco", "photocopy"] as const satisfies FilterMode[];
const REASONS = ["photo_page", "color_content", "color_ink", "gray_content", "text", "moire"] as const satisfies AutoFilterAnalysis["reason"][];
const KINDS = ["page", "card", "passport", "spread"] as const satisfies DocumentKind[];
const HD_STEPS = ["deblock", "denoise", "upscale", "sharpen"] as const satisfies PhotoHdStep[];
/** Depths along each side of a page (`POINTS` in crates/imaging/src/pageedges.rs). */
const DEPTHS = 160;
/** Bits of `scan_page_strokes`. */
const STROKES = { red: 1, plain: 2, black: 4, print: 8, grading: 16, ink: 32, base: 64 } as const;

/** Room for the numbers that go in and out, doubles: moiré has 11, and 5 for each of its ten peaks. */
const NUMBERS = 64 * 8;
/** WebAssembly never gives memory back. An instance that has grown beyond this goes as soon as its page is done … */
const LARGE = 64 << 20;
/** … and any other after so many milliseconds without work. */
const IDLE = 20_000;
/** After so many failures nobody asks again. */
const PATIENCE = 3;

const answer = (known: boolean | undefined): number => (known === undefined ? -1 : known ? 1 : 0);

function nativeOf(module: object): Native {
  let x: Exports | null = null;
  let numbers = 0;
  /** The page that was looked at last. Several things are usually asked about one: its paper, which look suits it, the look. */
  let page = 0;
  let failures = 0;
  let timer: unknown;

  const forget = (): void => {
    x = null;
    page = 0;
  };

  /** `done`: the page is not needed any more, as far as one can tell. */
  function run<T>(done: boolean, work: (x: Exports) => T): T | null {
    if (failures >= PATIENCE) return null;
    clearTimeout(timer);
    try {
      if (!x) {
        x = new WebAssembly.Instance(module).exports as Exports;
        numbers = x.scan_memory_new(NUMBERS) >>> 0;
      }
      const result = work(x);
      if ((done || !page) && x.memory.buffer.byteLength > LARGE) forget();
      else {
        const idle = setTimeout(forget, IDLE);
        if (typeof idle === "object") idle.unref?.(); // (Node would wait for it)
        timer = idle;
      }
      return result;
    } catch (e) {
      // (whatever stopped halfway has left its memory in disorder)
      forget();
      failures++;
      console.warn("@freedomscan/imaging: going on without WebAssembly", e);
      return null;
    }
  }

  // Memory moves when it grows: views of it are made where they are used, after everything that takes some.
  const bytes = (x: Exports, at: number, n: number): Uint8Array => new Uint8Array(x.memory.buffer, at >>> 0, n);
  const doubles = (x: Exports): Float64Array => new Float64Array(x.memory.buffer, numbers, NUMBERS / 8);

  function given(x: Exports, { width, height, data }: RgbaImage): number {
    const picture = x.scan_picture_new(width, height);
    new Uint8ClampedArray(x.memory.buffer, x.scan_picture_pixels(picture) >>> 0, data.length).set(data);
    return picture;
  }

  function taken(x: Exports, picture: number): RgbaImage {
    const width = x.scan_picture_width(picture);
    const height = x.scan_picture_height(picture);
    const data = new Uint8ClampedArray(x.memory.buffer, x.scan_picture_pixels(picture) >>> 0, 4 * width * height).slice();
    x.scan_picture_drop(picture);
    return { width, height, data };
  }

  /** … if there is one (0: none). */
  const takenIf = (x: Exports, picture: number): RgbaImage | null => (picture ? taken(x, picture) : null);

  /** Makes a picture the page that is remembered, unless it is that already. */
  function pageOf(x: Exports, img: RgbaImage): number {
    if (page && unchanged(x, page, img)) return page;
    if (page) x.scan_page_drop(page);
    page = 0;
    return (page = x.scan_page_new(given(x, img)));
  }

  /** (somebody may have drawn on it since) */
  function unchanged(x: Exports, at: number, img: RgbaImage): boolean {
    const px = packedPixels(img.data);
    if (x.scan_page_width(at) !== img.width || x.scan_page_height(at) !== img.height) return false;
    const own = new Int32Array(x.memory.buffer, x.scan_page_pixels(at) >>> 0, px.length);
    for (let i = 0; i < px.length; i++) if (px[i] !== own[i]) return false;
    return true;
  }

  /** Memory with these bytes in it, as long as `work` lasts. */
  function lent<T>(x: Exports, planes: readonly ArrayBufferView[], work: (at: number) => T): T {
    const size = planes.reduce((n, p) => n + p.byteLength, 0);
    const at = x.scan_memory_new(size);
    let to = 0;
    for (const p of planes) (bytes(x, at, size).set(new Uint8Array(p.buffer, p.byteOffset, p.byteLength), to), (to += p.byteLength));
    const result = work(at);
    x.scan_memory_drop(at, size);
    return result;
  }

  /** `n` bytes that `work` writes. */
  function written(x: Exports, n: number, work: (at: number) => void): Uint8Array {
    const at = x.scan_memory_new(n);
    work(at);
    const out = bytes(x, at, n).slice();
    x.scan_memory_drop(at, n);
    return out;
  }

  /** Something about a picture that is not remembered. */
  const once = <T>(img: RgbaImage, work: (x: Exports, picture: number) => T): T | null =>
    run(false, (x) => {
      const picture = given(x, img);
      const result = work(x, picture);
      x.scan_picture_drop(picture);
      return result;
    });

  /** The corners of a page, among the numbers. */
  const corners = (x: Exports, quad: Quad): number => (doubles(x).set(quad.flatMap((p) => [p.x, p.y])), numbers);

  const cellsOf = <T>(x: Exports, cells: PaperCells | undefined, work: (gw: number, gh: number, paper: number) => T): T =>
    cells ? lent(x, [cells.paper], (at) => work(cells.gw, cells.gh, at)) : work(0, 0, 0);

  return {
    detect(img, { maxSide = 640, whole = false, minConfidence = whole ? 0.1 : 0.25, minAreaRatio = 0.06, expect = "page" }) {
      if (!Number.isInteger(maxSide)) return null;
      return once(img, (x, picture) => {
        if (!x.scan_detect(picture, maxSide, minConfidence, minAreaRatio, KINDS.indexOf(expect), whole ? 1 : 0, numbers)) return { found: null };
        const [x0, y0, x1, y1, x2, y2, x3, y3, confidence, a, b, c, d, reliable, isWhole] = doubles(x);
        const quad: Quad = [{ x: x0, y: y0 }, { x: x1, y: y1 }, { x: x2, y: y2 }, { x: x3, y: y3 }];
        return { found: { quad, confidence, edgeSupport: [a, b, c, d], reliable: reliable > 0, ...(isWhole ? { whole: true } : {}) } };
      });
    },

    quality(img, quad, { maxSide = 512, blurMaxSide = 1024, sigmaMaxSide = 1600 }) {
      if (![maxSide, blurMaxSide, sigmaMaxSide].every(Number.isInteger)) return null;
      return once(img, (x, picture) => {
        x.scan_quality(picture, quad ? corners(x, quad) : 0, quad === null ? 1 : 0, maxSide, blurMaxSide, sigmaMaxSide, numbers);
        const [brightness, sharpness, glareRatio, blurRatio, blurSigma, outlineSigma, ...told] = doubles(x);
        const hints = HINT_ORDER.filter((_, i) => told[i]);
        const orNone = (v: number): number | undefined => (Number.isNaN(v) ? undefined : v);
        return { brightness, sharpness, glareRatio, hints, suggestFlashOff: hints.includes("glare"), blurRatio: orNone(blurRatio), blurSigma: orNone(blurSigma), outlineSigma: orNone(outlineSigma) };
      });
    },

    warp: (img, quad, width, height, trim) => once(img, (x, picture) => takenIf(x, x.scan_warp(picture, corners(x, quad), width, height, trim ? 1 : 0))),

    divide: (img, { gw, gh, r, g, b }, white, luma) =>
      once(img, (x, picture) =>
        lent(x, [r, g, b], (planes) => {
          let out = 0;
          if (luma) luma.set(written(x, img.width * img.height, (at) => (out = x.scan_divide(picture, gw, gh, planes, white, at))));
          else out = x.scan_divide(picture, gw, gh, planes, white, 0);
          return taken(x, out);
        }),
      ),

    sharpen: (img, { amount, radius, threshold, overshoot }) => once(img, (x, picture) => taken(x, x.scan_sharpen(picture, amount, radius, threshold, overshoot))),

    photoHd: (img, { scale, denoise = 1, sharpen = 1 }) =>
      once(img, (x, picture) => {
        const image = taken(x, x.scan_photo_hd(picture, answer(scale === undefined ? undefined : scale === 2), denoise, sharpen, numbers));
        const told = doubles(x);
        const [noise, quality, blur] = told.subarray(HD_STEPS.length);
        return { image, steps: HD_STEPS.filter((_, i) => told[i]), noise, jpegQuality: Number.isNaN(quality) ? null : quality, blur };
      }),

    paper: (img) =>
      run(false, (x) => {
        x.scan_page_paper(pageOf(x, img), numbers);
        const [gw, gh, r, g, b, red, green, blue, paper, tints, paperFraction, small, colEnd, rowEnd, darkest, photo, light, pattern] = doubles(x);
        const n = gw * gh;
        const { buffer } = x.memory;
        const floats = (at: number): Float32Array => new Float32Array(buffer, at, n).slice();
        const cells = (at: number): Uint8Array => bytes(x, at, n).slice();
        return {
          gw,
          gh,
          r: floats(r),
          g: floats(g),
          b: floats(b),
          level: [red, green, blue],
          fullW: img.width,
          fullH: img.height,
          paper: cells(paper),
          tints: tints ? cells(tints) : null,
          paperFraction,
          small: { width: gw, height: gh, data: new Uint8ClampedArray(buffer, small, 4 * n).slice() },
          cells: { colEnd: new Int32Array(buffer, colEnd, gw).slice(), rowEnd: new Int32Array(buffer, rowEnd, gh).slice(), darkest: cells(darkest) },
          photo: photo ? { light: light ? new Float64Array(buffer, light, 18).slice() : null } : null,
          pattern,
        } satisfies PaperModel;
      }),

    even: (img, white) => run(true, (x) => taken(x, x.scan_page_even(pageOf(x, img), white))),

    grain: (img) =>
      run(false, (x) => {
        if (!x.scan_page_grain(pageOf(x, img), numbers)) return { found: null };
        const [level, share] = doubles(x);
        return { found: { level, share } };
      }),

    calm: (img) => run(true, (x) => takenIf(x, x.scan_page_calm(pageOf(x, img)))),

    moire: (img, grid, photo) =>
      run(false, (x) => {
        const n = x.scan_page_moire(pageOf(x, img), grid, answer(photo), numbers);
        const [score, lumaProminence, chromaProminence, coverage, lumaAmplitude, chromaAmplitude, texture, texturePeriod, waves, concentration, , ...at] = doubles(x);
        const peaks = Array.from({ length: n }, (_, i): MoireAnalysis["peaks"][number] => {
          const [fx, fy, period, prominence, chroma] = at.slice(5 * i, 5 * i + 5);
          return { fx, fy, period, prominence, channel: chroma ? "chroma" : "luma" };
        });
        return { score, peaks, lumaProminence, chromaProminence, coverage, lumaAmplitude, chromaAmplitude, texture, texturePeriod, waves, concentration };
      }),

    withoutMoire(img, strength, minProminence, known, a) {
      if (a && a.peaks.length > 10) return null;
      return run(true, (x) => {
        const page = pageOf(x, img);
        if (a) {
          const all = [a.score, a.lumaProminence, a.chromaProminence, a.coverage, a.lumaAmplitude, a.chromaAmplitude, a.texture ?? 0, a.texturePeriod ?? 0, a.waves ?? 0, a.concentration, a.peaks.length];
          doubles(x).set([...all, ...a.peaks.flatMap((p) => [p.fx, p.fy, p.period, p.prominence, p.channel === "chroma" ? 1 : 0])]);
        }
        return taken(x, x.scan_page_demoire(page, strength, minProminence, known ? 1 : 0, a ? numbers : 0));
      });
    },

    ghosts: (img, cut, cells) =>
      run(false, (x) => {
        const page = pageOf(x, img);
        cellsOf(x, cells, (gw, gh, paper) => x.scan_page_ghosts(page, cut, gw, gh, paper, numbers));
        const [score, ghostFraction, textSharpness, textMarks] = doubles(x);
        return { score, ghostFraction, textSharpness, textMarks };
      }),

    withoutGhosts: (img, cut, cells, strength) =>
      run(true, (x) => {
        const page = pageOf(x, img);
        return cellsOf(x, cells, (gw, gh, paper) => taken(x, x.scan_page_lift(page, cut, gw, gh, paper, strength)));
      }),

    look(img, mode, opts) {
      const at = (LOOKS as readonly FilterMode[]).indexOf(mode);
      return at < 0 ? null : run(true, (x) => taken(x, x.scan_page_look(pageOf(x, img), at, answer(opts.photo), opts.window ?? NaN, opts.k ?? NaN)));
    },

    analyze(img, opts, hasPattern) {
      const ask = (pattern?: boolean): AutoFilterAnalysis | "pattern" | null =>
        run(false, (x) => {
          if (!x.scan_page_analyze(pageOf(x, img), answer(opts.photo), (opts.moire ?? 0) >= 0.5 ? 1 : 0, answer(pattern), numbers)) return "pattern";
          const [look, reason, colorFraction, midtoneFraction, colorInkFraction, inkFraction, paperTexture] = doubles(x);
          return { mode: LOOKS[look], colorFraction, midtoneFraction, colorInkFraction, inkFraction, paperTexture, reason: REASONS[reason] };
        });
      let told = ask();
      if (told === "pattern") told = ask(hasPattern());
      return told === "pattern" ? null : told;
    },

    classes: (img) =>
      run(false, (x) => {
        const page = pageOf(x, img);
        const n = img.width * img.height;
        const both = written(x, 2 * n, (at) => x.scan_page_classes(page, at, at + n));
        return { classes: both.slice(0, n), darkness: both.slice(n) };
      }),

    ink: (img, side) =>
      run(false, (x) => {
        const page = pageOf(x, img);
        const all = written(x, img.width * img.height, (at) => x.scan_page_ink(page, side, at, numbers));
        const [width, height] = doubles(x);
        return { width, height, data: width * height < all.length ? all.slice(0, width * height) : all };
      }),

    strokes: (img, { mode, darkStrokes, blackInk, segmentation: seen }, base) =>
      run(true, (x) => {
        const page = pageOf(x, img);
        const n = img.width * img.height;
        const planes = seen ? [seen.handwriting, seen.print, seen.grading, seen.ink].filter((p) => !!p) : [];
        const has = { red: mode === "all", plain: darkStrokes !== "keep", black: blackInk === "remove", print: seen?.print, grading: seen?.grading, ink: seen?.ink, base };
        const bits = (Object.keys(STROKES) as (keyof typeof STROKES)[]).reduce((b, k) => (has[k] ? b | STROKES[k] : b), 0);
        let out = 0;
        const both = written(x, 2 * n, (at) => {
          const ask = (planes: number): void => void (out = x.scan_page_strokes(page, bits, seen?.width ?? 0, seen?.height ?? 0, planes, at, at + n, numbers));
          if (seen) lent(x, planes, ask);
          else ask(0);
        });
        const [printLevel, red, green, blue, all] = doubles(x);
        return { image: taken(x, out), base: base ? taken(x, all) : undefined, mask: both.slice(0, n), classes: both.slice(n), printLevel, paper: [red, green, blue] };
      }),

    fingers: (img) =>
      run(false, (x) => {
        x.scan_page_fingers(pageOf(x, img), numbers);
        const [count, mask, boxes] = doubles(x);
        const n = img.width * img.height;
        if (!count) return { mask: new Uint8Array(n), boxes: [] };
        const all = [...new Float64Array(x.memory.buffer, boxes, 4 * count)];
        const box = (_: unknown, i: number): FingerDetection["boxes"][number] => ({ x: all[4 * i], y: all[4 * i + 1], width: all[4 * i + 2], height: all[4 * i + 3] });
        return { mask: bytes(x, mask, n).slice(), boxes: Array.from({ length: count }, box) };
      }),

    withoutFingers: (img) => run(true, (x) => taken(x, x.scan_page_uncover(pageOf(x, img)))),

    edges: (img, around) =>
      run(false, (x) => {
        const page = pageOf(x, img);
        const table = Float64Array.from(around.flat().flatMap((o) => (o ? [...o.c, o.rough] : [NaN, NaN, NaN, NaN])));
        return lent(x, [table], (table) => {
          let any = 0;
          const depths = new Float64Array(written(x, 4 * DEPTHS * 8, (out) => (any = x.scan_page_edges(page, table, out))).buffer);
          const side = (k: number): number[] | null => (Number.isNaN(depths[k * DEPTHS]) ? null : [...depths.subarray(k * DEPTHS, (k + 1) * DEPTHS)]);
          return { found: any ? ([side(0), side(1), side(2), side(3)] satisfies PageEdges) : null };
        });
      }),

    covered: (img, edges) =>
      run(false, (x) => {
        const page = pageOf(x, img);
        return lent(x, edges.map((depths) => Float64Array.from(depths ?? [])), (depths) => {
          doubles(x).set(edges.map((depths) => depths?.length ?? 0));
          return taken(x, x.scan_page_cover(page, numbers, depths));
        });
      }),

    flattened: (img, { pixels = img, minBow = NaN, focalLength, cropToEdges = true }) =>
      run(false, (x) => {
        const page = pageOf(x, img);
        const drawn = pixels === img ? 0 : given(x, pixels);
        const image = takenIf(x, x.scan_page_flatten(page, drawn, minBow, focalLength || NaN, cropToEdges ? 1 : 0, numbers));
        if (drawn) x.scan_picture_drop(drawn);
        const [bow, sideBow] = doubles(x);
        return { found: image && { image, flat: false, bow, sideBow } };
      }),

    dewarped(img, { maxSide = 1000, minCurlPx = 1.5, focalLength = NaN, nadir, arcLength = true, cropToEdges = false }) {
      if (!Number.isInteger(maxSide)) return null;
      return run(true, (x) => taken(x, x.scan_page_unroll(pageOf(x, img), maxSide, minCurlPx, focalLength, nadir?.x ?? NaN, arcLength ? 1 : 0, cropToEdges ? 1 : 0)));
    },

    gutter: (img) =>
      run(false, (x) => {
        x.scan_page_gutter(pageOf(x, img), numbers);
        const [at, confidence] = doubles(x);
        return { x: at, confidence };
      }),

    withoutGutter: (img, maxGain) => run(true, (x) => taken(x, x.scan_page_fold(pageOf(x, img), maxGain))),

    withoutRules: (img, strength, vertical) => run(true, (x) => taken(x, x.scan_page_ruled(pageOf(x, img), strength, vertical ? 1 : 0))),

    carbon: (img, keepStamps, boostFaint) => run(true, (x) => taken(x, x.scan_page_carbon(pageOf(x, img), keepStamps ? 1 : 0, boostFaint ? 1 : 0))),
  };
}

/** `code`: the bytes of `imaging.wasm`, or the module compiled from them. False when it cannot run here; all goes on as before then. */
export function installNative(code: Uint8Array | object): boolean {
  try {
    const module = code instanceof Uint8Array ? new WebAssembly.Module(code) : code;
    new WebAssembly.Instance(module);
    useNative(nativeOf(module));
    return true;
  } catch {
    return false;
  }
}
