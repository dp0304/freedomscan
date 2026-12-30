/** Pictures for the tests of the Rust version, and what compares it with the TypeScript. */
import { expect } from "vitest";
import type { RgbaImage } from "../src/index.ts";
import { useNative } from "../src/internal/native.ts";
import { installNative } from "../src/native/index.ts";
import { addNoise, docScene, fillRectRgb, rng, solid } from "./helpers.ts";
import { scanPage, screenPage, showThroughPage } from "./scan-pages.ts";

// (this package is written without the types of Node)
const FS = "node:fs";
const HERE = (import.meta as unknown as { dirname: string }).dirname;
const fs = (await import(/* @vite-ignore */ FS)) as { readFileSync(file: string): Uint8Array };
export const code = fs.readFileSync(`${HERE}/../src/native/imaging.wasm`);

export const copy = (img: RgbaImage): RgbaImage => ({ ...img, data: img.data.slice() });

const { console } = globalThis as unknown as { console: { warn(...what: unknown[]): void } };

/** What a function makes of a picture: without the Rust version, and with it. (Where that gives up, the TypeScript goes on, and says so.) */
export function both<T>(img: RgbaImage, f: (img: RgbaImage) => T): [ts: T, rust: T] {
  useNative(null);
  const ts = f(copy(img));
  expect(installNative(code)).toBe(true);
  const { warn } = console;
  const warnings: unknown[] = [];
  console.warn = (...what) => warnings.push(what.map(String).join(" "));
  try {
    const rust = f(copy(img));
    expect(warnings).toEqual([]);
    return [ts, rust];
  } finally {
    console.warn = warn;
    useNative(null);
  }
}

/** Alike to the last bit; measured numbers to the last digits, for sin and cos of V8 are not quite those of Rust. (`toEqual` takes seconds for a picture.) */
export function same(a: unknown, b: unknown, what: string): void {
  if (ArrayBuffer.isView(a) && ArrayBuffer.isView(b)) {
    const [p, q] = [a as Uint8Array, b as Uint8Array];
    expect(q.constructor, what).toBe(p.constructor);
    expect(q.length, what).toBe(p.length);
    const at = p.findIndex((v, i) => !Object.is(v, q[i]));
    expect(at < 0 ? "same" : `${at}: ${q[at]} instead of ${p[at]}`, what).toBe("same");
  } else if (a && b && typeof a === "object") {
    expect(Object.keys(b).sort(), what).toEqual(Object.keys(a).sort());
    for (const [k, v] of Object.entries(a)) same(v, (b as Record<string, unknown>)[k], `${what}.${k}`);
  } else if (typeof a === "number" && typeof b === "number" && !Number.isInteger(a)) expect(Math.abs(a - b), `${what}: ${b} instead of ${a}`).toBeLessThanOrEqual(1e-12 * Math.max(1, Math.abs(a)));
  else expect(b, what).toBe(a);
}

export type Tasks = Record<string, () => unknown>;

/** What each of them gives, or what it says instead: a line of pixels has no room for some of it. */
export const all = (tasks: Tasks): Record<string, unknown> =>
  Object.fromEntries(
    Object.entries(tasks).map(([name, f]) => {
      try {
        return [name, f()];
      } catch (e) {
        return [name, String(e)];
      }
    }),
  );

/** A picture to its edges: sky, and grain in the dark. */
function landscape(w: number, h: number): RgbaImage {
  const img = solid(w, h, [0, 0, 0]);
  const rand = rng(4);
  for (let y = 0, p = 0; y < h; y++) {
    for (let x = 0; x < w; x++, p += 4) {
      const t = y / h;
      img.data.set(t < 0.55 + 0.1 * Math.sin((7 * x) / w) ? [90 + 150 * t, 130 + 100 * t, 190 + 30 * t] : [40 + 30 * rand(), 52 + 30 * rand(), 38], p);
    }
  }
  return img;
}

export const [W, H] = [620, 860];
export const inkOn = (w: number, h: number): RgbaImage => {
  const img = solid(w, h, [236, 232, 220]);
  fillRectRgb(img, Math.floor(w / 3), Math.floor(h / 3), Math.ceil(w / 5), Math.ceil(h / 7), [40, 42, 60]);
  return img;
};
const glass = (): RgbaImage => {
  const img = inkOn(90, 70);
  for (let i = 3; i < img.data.length; i += 4) img.data[i] = i % 251;
  return img;
};
const noisy = (img: RgbaImage): RgbaImage => (addNoise(img, 9, 3), img);

export const PAGES: Record<string, () => RgbaImage> = {
  "a page with everything on it": () => scanPage({ w: W, h: H, shade: true, stamp: true, signature: true, photo: true, portrait: true, block: true }).img,
  "a grainy page on yellow paper": () => noisy(scanPage({ w: W, h: H, paper: [236, 214, 150], shade: true, stamp: true }).img),
  "a page with print from the back": () => showThroughPage().img,
  "a photographed screen": () => screenPage({ areas: true }).img,
  "a photograph": () => landscape(W, 420),
  "a page on a desk": () => docScene(W, 480, [{ x: 90, y: 50 }, { x: 540, y: 70 }, { x: 520, y: 430 }, { x: 70, y: 420 }]),
  "white paper": () => solid(300, 200, [250, 250, 250]),
  "a dark evening": () => noisy(solid(240, 330, [34, 33, 31])),
  "see-through pixels": glass,
  "a pixel": () => solid(1, 1, [200, 180, 90]),
  "a line": () => inkOn(37, 1),
  "a column": () => inkOn(1, 53),
  "a stamp": () => inkOn(7, 5),
  "a ticket": () => inkOn(41, 977),
};
