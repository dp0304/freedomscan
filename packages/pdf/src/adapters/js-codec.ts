/**
 * `@freedomscan/pdf/js-codec` — a pure-JavaScript ImageCodec (jpeg-js + fast-png).
 * No canvas, no native addons: works in Node (server), workers, tests and React Native.
 * Slower than canvas/native codecs; browsers should prefer `@freedomscan/pdf/canvas-codec`.
 */
import * as jpegNs from "jpeg-js";
import { decode as decodePng, encode as encodePng } from "fast-png";
import type { ImageCodec, RasterImage } from "../types.ts";
import { flattenOnWhite } from "../image/raster.ts";
import { PdfError } from "../errors.ts";

export interface JsCodecOptions {
  /** Refuse to decode images larger than this many megapixels (default 120). */
  maxMegapixels?: number;
}

// jpeg-js is CommonJS: depending on the bundler/runtime the API is on the namespace or on `default`.
const jpeg: typeof jpegNs = ((jpegNs as unknown as { default?: typeof jpegNs }).default ?? jpegNs) as typeof jpegNs;

type BufferShim = { from(a: ArrayLike<number>): Uint8Array; alloc(n: number): Uint8Array };

/** jpeg-js returns Buffer.from(...) when `module` exists (bundled CJS) — shim Buffer where missing. */
function withBuffer<T>(fn: () => T): T {
  const g = globalThis as { Buffer?: BufferShim };
  if (g.Buffer) return fn();
  g.Buffer = { from: (a) => Uint8Array.from(a), alloc: (n) => new Uint8Array(n) };
  try {
    return fn();
  } finally {
    delete g.Buffer;
  }
}

function pngToRgba(png: ReturnType<typeof decodePng>): RasterImage {
  const { width, height, channels, depth } = png;
  const out = new Uint8ClampedArray(width * height * 4);
  const src = png.data;
  const scale = (v: number) => (depth === 16 ? v >> 8 : depth < 8 ? Math.round((v * 255) / ((1 << depth) - 1)) : v);
  if (png.palette) {
    const pal = png.palette;
    for (let i = 0; i < width * height; i++) {
      const entry = pal[src[i]!] ?? [0, 0, 0];
      out[i * 4] = entry[0]!;
      out[i * 4 + 1] = entry[1]!;
      out[i * 4 + 2] = entry[2]!;
      out[i * 4 + 3] = entry.length > 3 ? entry[3]! : 255;
    }
    return { width, height, data: out };
  }
  for (let i = 0; i < width * height; i++) {
    const o = i * 4;
    const s = i * channels;
    if (channels === 1 || channels === 2) {
      const v = scale(src[s]!);
      out[o] = out[o + 1] = out[o + 2] = v;
      out[o + 3] = channels === 2 ? scale(src[s + 1]!) : 255;
    } else {
      out[o] = scale(src[s]!);
      out[o + 1] = scale(src[s + 1]!);
      out[o + 2] = scale(src[s + 2]!);
      out[o + 3] = channels === 4 ? scale(src[s + 3]!) : 255;
    }
  }
  return { width, height, data: out };
}

export function createJsCodec(opts: JsCodecOptions = {}): ImageCodec {
  const maxMp = opts.maxMegapixels ?? 120;
  return {
    async encodeJpeg(img, quality) {
      const flat = flattenOnWhite(img);
      const q = Math.round(Math.min(1, Math.max(0.01, quality)) * 100);
      const out = withBuffer(() => jpeg.encode({ width: flat.width, height: flat.height, data: flat.data }, q));
      return new Uint8Array(out.data.buffer, out.data.byteOffset, out.data.byteLength);
    },
    async encodePng(img) {
      return encodePng({ width: img.width, height: img.height, data: img.data, channels: 4, depth: 8 });
    },
    async decode(bytes, mimeType) {
      const isJpeg = mimeType === "image/jpeg" || (bytes[0] === 0xff && bytes[1] === 0xd8);
      const isPng = mimeType === "image/png" || (bytes[0] === 0x89 && bytes[1] === 0x50);
      if (isJpeg) {
        const r = withBuffer(() =>
          jpeg.decode(bytes, { useTArray: true, formatAsRGBA: true, maxResolutionInMP: maxMp, maxMemoryUsageInMB: maxMp * 8 + 64 }),
        );
        return { width: r.width, height: r.height, data: new Uint8ClampedArray(r.data.buffer, r.data.byteOffset, r.data.byteLength) };
      }
      if (isPng) return pngToRgba(decodePng(bytes));
      throw new PdfError("unsupported_image", `js-codec cannot decode ${mimeType}`);
    },
  };
}
