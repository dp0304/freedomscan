/**
 * What is slow in this package, compiled from Rust: the way from a photo to a scan with all its repairs and looks, and the tools,
 * from the eraser to counting. crates/imaging has the sources; `imaging.wasm` beside this file is built by
 * `node scripts/native.ts`. Install it once in each worker; from then on the functions of this package use it by themselves. It
 * gives what the TypeScript gives, to the pixel, in a third to a half of the time.
 *
 * It needs WebAssembly with vectors (Chrome 91, Firefox 89, Safari 16.4). Where that is missing, or when something goes wrong
 * in there (no memory left, above all), the TypeScript does the work.
 */
import { AUTO_FIXES, type AutoFixId } from "../autofix.ts";
import type { FingerDetection } from "../book.ts";
import type { CardSideResult } from "../copies.ts";
import type { CountedObject } from "../count.ts";
import type { MrzFormat } from "../customs.ts";
import type { DocumentKind } from "../detect.ts";
import type { AutoFilterAnalysis } from "../filters.ts";
import type { PhotoPart } from "../idphoto.ts";
import type { InpaintOptions } from "../inpaint.ts";
import { type Native, type PaperCells, useNative } from "../internal/native.ts";
import type { PaperModel } from "../internal/paper.ts";
import type { TextOver } from "../internal/printing.ts";
import { packedPixels } from "../internal/resample.ts";
import { type BendWay, NODES, type PageBend } from "../flatten.ts";
import type { FilterMode } from "../modes.ts";
import type { MoireAnalysis } from "../moire.ts";
import type { PageEdges } from "../pageedges.ts";
import type { PhotoHdStep } from "../photohd.ts";
import { HINT_ORDER } from "../quality.ts";
import type { StitchPlacement } from "../stitch.ts";
import type { TamperReason, TamperRegion } from "../tamper.ts";
import type { TypefaceClass } from "../textstyle.ts";
import type { Point, Quad, Rect, Rgb, RgbaImage } from "../types.ts";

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
  scan_resize(picture: number, x: number, y: number, w: number, h: number, width: number, height: number): number;
  scan_rotate(picture: number, turns: number): number;
  scan_adjust(picture: number, brightness: number, contrast: number, saturation: number, sharpness: number): number;
  scan_hash(picture: number, out: number): void;
  scan_signature(picture: number, threshold: number, ink: number, padding: number): number;
  scan_card_corners(picture: number, long: number, out: number): number;
  scan_card_side(picture: number, face: number, out: number): void;
  scan_is_card(picture: number): number;
  scan_zone(picture: number, out: number): number;
  scan_passport(picture: number, corners: number, scale: number, line: number): void;
  scan_person(picture: number, face: number, side: number, mask: number): void;
  scan_person_on(picture: number, mask: number, red: number, green: number, blue: number): number;
  scan_person_measure(picture: number, mask: number, face: number, out: number): void;
  scan_print_new(width: number, height: number, background: number): number;
  scan_print_place(sheet: number, picture: number, place: number): void;
  scan_print_caption(sheet: number, text: number, x: number, y: number, width: number, height: number): void;
  scan_print_outline(sheet: number, x: number, y: number, width: number, height: number, ink: number, wide: number): void;
  scan_print_watermark(sheet: number, text: number, how: number): void;
  scan_print_photos(picture: number, sheetWidth: number, sheetHeight: number, width: number, height: number, turned: number, cells: number, count: number, gap: number, cut: number): number;
  scan_count(picture: number, example: number, boxed: number, region: number, corners: number, out: number): number;
  scan_stitch(pictures: number, count: number, how: number, out: number): number;
  scan_traces(picture: number, steps: number, map: number, out: number): number;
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
  scan_page_moire(page: number, grid: number, photo: number, out: number): void;
  scan_page_demoire(page: number, strength: number, least: number, known: number, analysis: number): number;
  scan_page_fix(page: number, skip: number, force: number, how: number, photo: number, out: number): number;
  scan_page_ghosts(page: number, cut: number, gw: number, gh: number, paper: number, out: number): void;
  scan_page_lift(page: number, cut: number, gw: number, gh: number, paper: number, strength: number): number;
  scan_page_classes(page: number, classes: number, darkness: number): void;
  scan_page_ink(page: number, side: number, ink: number, out: number): void;
  scan_page_strokes(page: number, bits: number, width: number, height: number, planes: number, taken: number, classes: number, out: number): number;
  scan_page_fingers(page: number, out: number): void;
  scan_page_uncover(page: number): number;
  scan_page_edges(page: number, around: number, out: number): number;
  scan_page_cover(page: number, counts: number, depths: number): number;
  scan_page_flatten(page: number, drawn: number, least: number, focal: number, crop: number, known: number, out: number): number;
  scan_page_unroll(page: number, side: number, least: number, focal: number, below: number, arc: number, crop: number): number;
  scan_page_gutter(page: number, out: number): void;
  scan_page_fold(page: number, most: number): number;
  scan_page_ruled(page: number, strength: number, vertical: number): number;
  scan_page_carbon(page: number, stamps: number, boost: number): number;
  scan_page_erase(page: number, strokes: number, strokeCount: number, boxes: number, boxCount: number, brushed: number, tapX: number, tapY: number, snap: number, text: number, fill: number, mask: number, out: number): number;
  scan_page_brush(page: number, cleaned: number, strokes: number, count: number, paper: number, mask: number): number;
  scan_page_inpaint(page: number, mask: number, ground: number): number;
  scan_page_text(page: number, frame: number, box: number, words: number, out: number): number;
  scan_page_watermark(page: number, least: number, lift: number, out: number): number;
  scan_blend(picture: number, layer: number, left: number, top: number, how: number, bilevel: number): number;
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

/** Bits of `scan_page_fix`; the repairs themselves are in the order of `Fix` in crates/imaging/src/fixes.rs. */
const FIXES = { replayed: 1, specks: 2, beforeLook: 4, dry: 8 } as const;

/** Room for the numbers that go in and out, doubles: moiré has 11, and 5 for each of its ten peaks. */
const NUMBERS = 64 * 8;

/** A bend as numbers: how far lines were bent both ways (pixels), whether the page lies, the part of it that was left, and both ways (NaN: not there). */
const WAY = 3 + 3 * NODES;
const BEND = 2 + 5 + 2 * WAY;

const wayNumbers = (way: BendWay | undefined): number[] => (way ? [way.bow, way.long, way.wide, ...way.at, ...way.a, ...way.b] : new Array<number>(WAY).fill(NaN));
const bendNumbers = ({ lying, part, across, sides }: PageBend): Float64Array => Float64Array.from([0, 0, lying ? 1 : 0, ...(part ?? [NaN, NaN, NaN, NaN]), ...wayNumbers(across), ...wayNumbers(sides)]);

function bendOf([lying, x0, y0, x1, y1, ...ways]: number[]): PageBend {
  const way = (from: number): BendWay | undefined => {
    const [bow, long, wide, ...rest] = ways.slice(from, from + WAY);
    return Number.isNaN(bow) ? undefined : { bow, long, wide, at: rest.slice(0, NODES), a: rest.slice(NODES, 2 * NODES), b: rest.slice(2 * NODES) };
  };
  const [across, sides] = [way(0), way(WAY)];
  return { ...(lying ? { lying: true } : {}), ...(across ? { across } : {}), ...(sides ? { sides } : {}), ...(Number.isNaN(x0) ? {} : { part: [x0, y0, x1, y1] }) };
}
/** WebAssembly never gives memory back. An instance that has grown beyond this goes as soon as its page is done … */
const LARGE = 64 << 20;
/** … and any other after so many milliseconds without work. */
const IDLE = 20_000;
/** After so many failures nobody asks again. */
const PATIENCE = 3;

/** In the order of `Typeface` in crates/imaging/src/textstyle.rs, and the bits of `scan_page_text`. */
const TYPEFACES = ["sans", "serif", "mono", "handwriting"] as const satisfies TypefaceClass[];
const WORDS = { read: 1, letters: 2, cjk: 4, digits: 8, low: 16, withT: 32 } as const;
/** In the order of `Ground` in crates/imaging/src/inpaint.rs. */
const GROUNDS = ["auto", "document", "photo"] as const satisfies InpaintOptions["mode"][];
/** In the order of `Side` in crates/imaging/src/cards.rs. */
const CARD_SIDES = ["unknown", "front", "back"] as const satisfies CardSideResult["side"][];
/** In the order of `Format` in crates/imaging/src/mrz.rs. */
const ZONES = [null, "TD1", "TD2", "TD3"] as const satisfies (MrzFormat | null)[];
/** In the order of `Reason` in crates/imaging/src/tamper.rs. */
const TRACES = ["compression", "copied", "painted", "text"] as const satisfies TamperReason[];

/** A colour in a number, as a canvas would round it. */
const packed = (color: Rgb): number => {
  const [r, g, b] = new Uint8ClampedArray(color);
  return r | (g << 8) | (b << 16);
};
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

  /** The numbers that `work` leaves (their count is the first of `doubles`); null if it leaves none. */
  function left(x: Exports, at: number): Float64Array | null {
    if (!at) return null;
    const n = 8 * doubles(x)[0];
    const out = new Float64Array(bytes(x, at, n).slice().buffer);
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

  /** Numbers that go in, where the others are; 0 for none. */
  const told = (x: Exports, values: readonly number[] | undefined): number => (values ? (doubles(x).set(values), numbers) : 0);
  const corners = (x: Exports, quad: Quad): number => told(x, quad.flatMap((p) => [p.x, p.y]));
  const cornersIn = ([x0, y0, x1, y1, x2, y2, x3, y3]: Float64Array): Quad => [{ x: x0, y: y0 }, { x: x1, y: y1 }, { x: x2, y: y2 }, { x: x3, y: y3 }];
  const box = (r: Rect): number[] => [r.x, r.y, r.width, r.height];

  /** A picture that is needed as long as `work` lasts. */
  function within<T>(x: Exports, img: RgbaImage, work: (picture: number) => T): T {
    const picture = given(x, img);
    const result = work(picture);
    x.scan_picture_drop(picture);
    return result;
  }
  const over = (x: Exports, sheet: number, text: RgbaImage, rect: Rect, { opacity, color, angle, spacing }: TextOver): void => {
    const turn = (angle * Math.PI) / 180;
    within(x, text, (text) => x.scan_print_watermark(sheet, text, told(x, [...box(rect), opacity, ...color, Math.cos(turn), Math.sin(turn), spacing])));
  };

  const patternIn = ([score, lumaProminence, chromaProminence, coverage, lumaAmplitude, chromaAmplitude, texture, texturePeriod, waves, concentration, count, ...at]: Float64Array): MoireAnalysis => {
    const peaks = Array.from({ length: count }, (_, i): MoireAnalysis["peaks"][number] => {
      const [fx, fy, period, prominence, chroma] = at.slice(5 * i, 5 * i + 5);
      return { fx, fy, period, prominence, channel: chroma ? "chroma" : "luma" };
    });
    return { score, peaks, lumaProminence, chromaProminence, coverage, lumaAmplitude, chromaAmplitude, texture, texturePeriod, waves, concentration };
  };

  const cellsOf = <T>(x: Exports, cells: PaperCells | undefined, work: (gw: number, gh: number, paper: number) => T): T =>
    cells ? lent(x, [cells.paper], (at) => work(cells.gw, cells.gh, at)) : work(0, 0, 0);

  return {
    detect(img, { maxSide = 640, whole = false, minConfidence = whole ? 0.1 : 0.25, minAreaRatio = 0.06, expect = "page" }) {
      if (!Number.isInteger(maxSide)) return null;
      return once(img, (x, picture) => {
        if (!x.scan_detect(picture, maxSide, minConfidence, minAreaRatio, KINDS.indexOf(expect), whole ? 1 : 0, numbers)) return { found: null };
        const all = doubles(x);
        const [confidence, a, b, c, d, reliable, isWhole] = all.subarray(8);
        return { found: { quad: cornersIn(all), confidence, edgeSupport: [a, b, c, d], reliable: reliable > 0, ...(isWhole ? { whole: true } : {}) } };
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

    resampled: (img, part, width, height) => once(img, (x, picture) => taken(x, x.scan_resize(picture, part.x, part.y, part.width, part.height, width, height))),

    rotated: (img, degrees) => once(img, (x, picture) => taken(x, x.scan_rotate(picture, degrees / 90))),

    adjusted: (img, o) => once(img, (x, picture) => taken(x, x.scan_adjust(picture, o.brightness, o.contrast, o.saturation, o.sharpness))),

    hash: (img) =>
      once(img, (x, picture) => {
        x.scan_hash(picture, numbers);
        return [...doubles(x).subarray(0, 2)].map((half) => half.toString(16).padStart(8, "0")).join("");
      }),

    signature(img, { threshold = NaN, inkColor, trim = false, padding = 8 }) {
      const whole = (v: number): boolean => Number.isInteger(v) && v >= 0;
      if ((!Number.isNaN(threshold) && !(whole(threshold) && threshold < 256)) || (trim && !whole(padding))) return null;
      return once(img, (x, picture) => taken(x, x.scan_signature(picture, threshold, told(x, inkColor), trim ? padding : NaN)));
    },

    cardCorners: (img, longSideMm) =>
      once(img, (x, picture) => {
        const image = takenIf(x, x.scan_card_corners(picture, longSideMm, numbers));
        return image ? { image, corners: doubles(x)[0] } : { image: img, corners: 0 };
      }),

    cardSide: (img, face) =>
      once(img, (x, picture) => {
        x.scan_card_side(picture, face ? 1 : 0, numbers);
        const [side, confidence, score, photo, text, blank, emblem, portrait, gap, rows] = doubles(x);
        return { side: CARD_SIDES[side], confidence, score, features: { photo, text, blank, emblem, portrait, gap, rows } };
      }),

    isCard: (img) => once(img, (x, picture) => ({ card: x.scan_is_card(picture) > 0 })),

    zone: (img) =>
      once(img, (x, picture) => {
        const count = x.scan_zone(picture, numbers);
        const [format, charsPerLine, pitch, charHeight, turns, slope, confidence, ...at] = doubles(x);
        const [around, chars, ...lines] = Array.from({ length: 2 + count }, (_, k): Rect => ({ x: at[4 * k], y: at[4 * k + 1], width: at[4 * k + 2], height: at[4 * k + 3] }));
        return { found: count ? { box: around, chars, lines, format: ZONES[format], charsPerLine, pitch, charHeight, turns, slope, confidence } : null };
      }),

    passport: (img, quad, scale, line) =>
      once(img, (x, picture) => {
        x.scan_passport(picture, corners(x, quad), scale, line);
        return cornersIn(doubles(x));
      }),

    person(img, face, maxSide) {
      if (!Number.isInteger(maxSide)) return null;
      return once(img, (x, picture) => written(x, img.width * img.height, (mask) => x.scan_person(picture, told(x, face && box(face)), maxSide, mask)));
    },

    personOn: (img, mask, [r, g, b]) => once(img, (x, picture) => lent(x, [mask], (mask) => taken(x, x.scan_person_on(picture, mask, r, g, b)))),

    measured: (img, mask, face) =>
      once(img, (x, picture) => {
        const out = written(x, 78 * 8, (out) => lent(x, [mask], (mask) => x.scan_person_measure(picture, mask, told(x, face && box(face)), out)));
        const [all, ...of] = new Float64Array(out.buffer);
        const [background, ...parts] = Array.from({ length: 11 }, (_, k): PhotoPart | null => {
          const [cells, light, uneven, colored, r, g, b] = of.slice(7 * k, 7 * k + 7);
          return cells ? { cells, light, uneven, colored, rgb: [r, g, b] } : null;
        });
        return { cells: all, background, halves: parts.slice(0, 4), face: parts.slice(4, 6), beside: parts.slice(6) };
      }),

    photos: (photo, { sheet, photo: size, cells, rotated, gapPx }, cutLines) =>
      once(photo, (x, picture) =>
        lent(x, [Float64Array.from(cells.flatMap(box))], (at) => taken(x, x.scan_print_photos(picture, sheet.width, sheet.height, size.width, size.height, rotated ? 1 : 0, at, cells.length, gapPx, cutLines ? 1 : 0))),
      ),

    printed: (width, height, background, steps) =>
      run(false, (x) => {
        const sheet = x.scan_print_new(width, height, packed(background));
        for (const s of steps) {
          if (s.draw === "picture") within(x, s.image, (picture) => x.scan_print_place(sheet, picture, told(x, [...box(s.part), ...box(s.at), s.radius])));
          else if (s.draw === "caption") within(x, s.text, (text) => x.scan_print_caption(sheet, text, s.at.x, s.at.y, s.at.width, s.at.height));
          else if (s.draw === "outline") x.scan_print_outline(sheet, s.at.x, s.at.y, s.at.width, s.at.height, packed(s.color), s.width);
          else over(x, sheet, s.text, s.over, s);
        }
        return taken(x, sheet);
      }),

    watermarked: (img, rect, text, how) =>
      run(false, (x) => {
        const page = given(x, img);
        over(x, page, text, rect, how);
        return taken(x, page);
      }),

    stitched: (images, { minOverlap, maxOverlap, minCorrelation, maxScale }) =>
      run(false, (x) => {
        const pictures = images.map((img) => given(x, img));
        const all = lent(x, [Uint32Array.from(pictures)], (at) => left(x, x.scan_stitch(at, images.length, told(x, [minOverlap, maxOverlap, minCorrelation, maxScale]), numbers))) as Float64Array;
        for (const picture of pictures) x.scan_picture_drop(picture);
        const image = taken(x, all[0]);
        const seams = Array.from({ length: images.length - 1 }, (_, k) => {
          const [overlap, score, confidence, scale] = all.subarray(1 + 4 * k);
          return { score, seam: { overlap, confidence, scale } };
        });
        const placements = images.map((_, k): StitchPlacement => {
          const [top, rows, srcTop, srcStep, srcStepX, blend, ...align] = all.subarray(4 * images.length - 3 + 15 * k).slice(0, 15);
          return { top, rows, srcTop, srcStep, srcStepX, blend, ...(Number.isNaN(align[0]) ? {} : { align }) };
        });
        return { image, overlaps: seams.map((s) => s.seam.overlap), scores: seams.map((s) => s.score), seams: seams.map((s) => s.seam), placements };
      }),

    counted(img, { example, region }) {
      const at = example && ("width" in example ? box(example) : [example.x, example.y]);
      const shape = Array.isArray(region);
      const where = shape ? (region as readonly Point[]).flatMap((p) => [p.x, p.y]) : region ? box(region as Rect) : [];
      if (![...(at ?? []), ...where].every(Number.isFinite) || (shape && !where.length)) return null;
      return once(img, (x, picture) =>
        lent(x, [Float64Array.from(where)], (region) => {
          const all = left(x, x.scan_count(picture, told(x, at), at?.length === 4 ? 1 : 0, where.length ? region : 0, shape ? where.length / 2 : 0, numbers));
          if (!all) return { objects: [], unsure: [], clear: 0, example: null };
          const [clear, x0, y0, radius0, sure] = all;
          const each = Array.from({ length: (all.length - 5) / 7 }, (_, k): CountedObject => {
            const [x, y, radius, long, across, angle, score] = all.subarray(5 + 7 * k);
            return { x, y, radius, long, across, angle, score };
          });
          return { objects: each.slice(0, sure), unsure: each.slice(sure), clear, example: { x: x0, y: y0, radius: radius0 } };
        }),
      );
    },

    traces: (img, first) =>
      once(img, (x, picture) => {
        const [width, height] = [Math.ceil(img.width / 8), Math.ceil(img.height / 8)];
        let all: Float64Array = new Float64Array(0);
        const data = written(x, width * height, (map) => void (all = left(x, x.scan_traces(picture, told(x, first ?? undefined), map, numbers)) ?? all));
        const [twice, one, eight, nine] = all;
        const regions: TamperRegion[] = [];
        for (let i = 4; i < all.length; i += 10) {
          const [left, top, w, h, why, score, u, v, across, down] = all.subarray(i, i + 10);
          const reasons: TamperReason[] = [];
          for (let k = why; k; k >>= 3) reasons.push(TRACES[(k & 7) - 1]);
          regions.push({ box: { x: left, y: top, width: w, height: h }, reasons, score, ...(Number.isNaN(u) ? {} : { twin: { x: u, y: v, width: across, height: down } }) });
        }
        return { regions, map: { width, height, data }, twice: twice > 0, steps: Number.isNaN(one) ? null : [one, eight, nine] };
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
        x.scan_page_moire(pageOf(x, img), grid, answer(photo), numbers);
        return patternIn(doubles(x));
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

    fixed: (img, { skip = [], force = [], replay, specks, beforeLook, photo, dryRun }) =>
      run(false, (x) => {
        const page = pageOf(x, img);
        const setOf = (some: readonly AutoFixId[]): number => AUTO_FIXES.reduce((bits, id, i) => (some.includes(id) ? bits | (1 << i) : bits), 0);
        const has = { replayed: !!replay, specks: !!specks, beforeLook: !!beforeLook, dry: !!dryRun };
        const how = (Object.keys(FIXES) as (keyof typeof FIXES)[]).reduce((bits, k) => (has[k] ? bits | FIXES[k] : bits), 0);
        const all = left(x, x.scan_page_fix(page, setOf(skip), setOf(force), how, answer(photo), numbers)) as Float64Array;
        const [image, done, calm, paperFraction, shading, paperLevel, colorCast, softness, dust, score, ghostFraction, textSharpness, textMarks, level, share] = all;
        return {
          image: takenIf(x, image),
          applied: AUTO_FIXES.filter((_, i) => done & (1 << i)),
          calm: calm > 0,
          analysis: {
            paperFraction,
            shading,
            paperLevel,
            colorCast,
            showThrough: Number.isNaN(score) ? null : { score, ghostFraction, textSharpness, textMarks },
            moire: all.length > 15 ? patternIn(all.subarray(15)) : null,
            grain: Number.isNaN(level) ? null : { level, share },
            softness,
            specks: dust,
          },
        };
      }),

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

    flattened: (img, { pixels = img, minBow = NaN, focalLength, cropToEdges = true, bend }) =>
      run(false, (x) => {
        // (a bend that is known is not looked for: only the page that is drawn matters)
        const page = pageOf(x, bend ? pixels : img);
        const drawn = bend || pixels === img ? 0 : given(x, pixels);
        let image: RgbaImage | null = null;
        const told = lent(x, bend ? [bendNumbers(bend)] : [], (known) =>
          written(x, 8 * BEND, (out) => (image = takenIf(x, x.scan_page_flatten(page, drawn, minBow, focalLength || NaN, cropToEdges ? 1 : 0, bend ? known : 0, out)))),
        );
        if (drawn) x.scan_picture_drop(drawn);
        if (!image) return { found: null };
        const long = Math.max(img.width, img.height);
        const [bow, sideBow, ...numbers] = new Float64Array(told.buffer);
        return { found: { image, flat: false, bow: bend ? (bend.across?.bow ?? 0) * long : bow, sideBow: bend ? (bend.sides?.bow ?? 0) * long : sideBow, bend: bend ?? bendOf(numbers) } };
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

    brushed(original, cleaned, strokes, { mask, paperColor }) {
      const ways = strokes.flatMap(({ points, radius, action }) => [action === "restore" ? 1 : 0, radius, points.length, ...points.flatMap((p) => [p.x, p.y])]);
      if (![...ways, ...(paperColor ?? [])].every(Number.isFinite)) return null;
      return run(false, (x) => {
        const page = pageOf(x, original);
        return within(x, cleaned, (cleaned) =>
          lent(x, [Float64Array.from(ways), mask ?? new Uint8Array(0)], (at) => {
            const removed = mask ? at + 8 * ways.length : 0;
            const out = x.scan_page_brush(page, cleaned, at, strokes.length, told(x, paperColor), removed);
            mask?.set(bytes(x, removed, mask.length));
            return taken(x, out);
          }),
        );
      });
    },

    erased(img, { strokes = [], boxes = [], mask: brushed, tap }, { snap = true, text = false }, fill) {
      const ways = strokes.flatMap(({ points, radius }) => [radius, points.length, ...points.flatMap((p) => [p.x, p.y])]);
      const rects = boxes.flatMap(box);
      const at = tap ? [tap.x, tap.y] : [];
      if (![...ways, ...rects, ...at].every(Number.isFinite)) return null;
      const [tapX = NaN, tapY = NaN] = at;
      return run(fill, (x) => {
        const page = pageOf(x, img);
        const [all, own] = [Float64Array.from([...ways, ...rects]), brushed ?? new Uint8Array(0)];
        let out = 0;
        const mask = written(x, img.width * img.height, (mask) =>
          lent(x, [all, own], (at) => {
            out = x.scan_page_erase(page, at, strokes.length, at + 8 * ways.length, boxes.length, brushed ? at + all.byteLength : 0, tapX, tapY, snap ? 1 : 0, text ? 1 : 0, fill ? 1 : 0, mask, numbers);
          }),
        );
        const [any, left, top, width, height] = doubles(x);
        return { image: takenIf(x, out), mask, bounds: any ? { x: left, y: top, width, height } : null };
      });
    },

    textStyle: (img, f, upright, text) =>
      run(false, (x) => {
        const page = pageOf(x, img);
        const has = { read: !!text, letters: text?.cjk !== undefined, cjk: text?.cjk, digits: text?.digits, low: text?.low, withT: text?.withT };
        const bits = (Object.keys(WORDS) as (keyof typeof WORDS)[]).reduce((b, k) => (has[k] ? b | WORDS[k] : b), 0);
        if (!x.scan_page_text(page, told(x, [f.cx, f.cy, f.w, f.h, f.angle, f.cos, f.sin]), upright ? 1 : 0, bits, numbers)) return { found: null };
        const [family, cjk, size, capHeight, weight, stroke, slant, italic, left, foot, angle, width, r, g, b, R, G, B, blur, noise, bilevel] = doubles(x);
        const looks = { family: TYPEFACES[family], script: cjk ? "cjk" : "latin", size, capHeight, weight, stroke, slant, italic: italic > 0 } as const;
        return { found: { ...looks, baseline: { x: left, y: foot }, angle, width, color: [r, g, b], paper: [R, G, B], blur, noise, bilevel: bilevel > 0 } };
      }),

    blended: (img, layer, { blur, paper, bilevel }, at) =>
      once(img, (x, picture) => within(x, layer, (layer) => taken(x, x.scan_blend(picture, layer, at.x, at.y, told(x, [blur, ...paper]), bilevel ? 1 : 0)))),

    unmarked: (img, least, remove) =>
      run(remove, (x) => {
        const image = takenIf(x, x.scan_page_watermark(pageOf(x, img), least, remove ? 1 : 0, numbers));
        const [found, confidence] = doubles(x);
        return { found: found > 0, confidence, image };
      }),

    inpainted: (img, mask, mode) =>
      run(true, (x) => {
        const page = pageOf(x, img);
        return lent(x, [mask], (mask) => taken(x, x.scan_page_inpaint(page, mask, GROUNDS.indexOf(mode))));
      }),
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
