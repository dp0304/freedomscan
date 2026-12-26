/** Pictures of a PDF page as pixels: decoded by pdf.js, placed on a white page. */
import type { PDFPageProxy } from "pdfjs-dist";
import type { Bounds, Rgb } from "@freedomscan/ocr";
import type { RasterImage } from "../../types.ts";
import { createRaster } from "../../image/raster.ts";
import { pageObject, type PdfPicture } from "./content.ts";
import type { Matrix } from "./matrix.ts";

/** pdf.js picture data; `kind`: 1 = one bit per pixel, 2 = RGB, 3 = RGBA. */
interface RawPicture {
  width: number;
  height: number;
  kind?: number;
  data?: Uint8Array | Uint8ClampedArray | Uint32Array;
  bitmap?: unknown;
}

/** Painted parts of a one-bit mask are the zeros. */
function toRgba(raw: RawPicture, mask?: Rgb): RasterImage | null {
  const { width: w, height: h, data } = raw;
  if (!data || !w || !h) return null;
  const src = data instanceof Uint32Array ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength) : data;
  const out = new Uint8ClampedArray(w * h * 4);
  if (mask || raw.kind === 1) {
    const row = (w + 7) >> 3;
    if (src.length < row * h) return null;
    const [r, g, b] = mask ?? [255, 255, 255];
    for (let y = 0, o = 0; y < h; y++) {
      for (let x = 0; x < w; x++, o += 4) {
        const bit = (src[y * row + (x >> 3)]! >> (7 - (x & 7))) & 1;
        if (mask) {
          out[o] = r;
          out[o + 1] = g;
          out[o + 2] = b;
          out[o + 3] = bit ? 0 : 255;
        } else {
          out[o] = out[o + 1] = out[o + 2] = bit * 255;
          out[o + 3] = 255;
        }
      }
    }
    return { width: w, height: h, data: out };
  }
  const step = raw.kind === 2 ? 3 : 4;
  if (src.length < w * h * step) return null;
  if (step === 4) out.set(src.subarray(0, out.length));
  else for (let i = 0, o = 0; o < out.length; i += 3, o += 4) {
    out[o] = src[i]!;
    out[o + 1] = src[i + 1]!;
    out[o + 2] = src[i + 2]!;
    out[o + 3] = 255;
  }
  return { width: w, height: h, data: out };
}

/** Paint `src` (unit square of `m`, top row at y = 1) onto the page; averages when it gets smaller. */
function draw(page: RasterImage, src: RasterImage, m: Matrix, k: number, box: Bounds): void {
  const det = m[0] * m[3] - m[1] * m[2];
  if (Math.abs(det) < 1e-9) return;
  const x0 = Math.max(0, Math.floor(box[0] * k));
  const y0 = Math.max(0, Math.floor(box[1] * k));
  const x1 = Math.min(page.width, Math.ceil(box[2] * k));
  const y1 = Math.min(page.height, Math.ceil(box[3] * k));
  // Source px per page px along both axes decide how many samples one page pixel needs.
  const perX = src.width / (Math.hypot(m[0], m[1]) * k);
  const perY = src.height / (Math.hypot(m[2], m[3]) * k);
  const n = Math.max(1, Math.min(4, Math.round(Math.max(perX, perY))));
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      for (let j = 0; j < n; j++) {
        for (let i = 0; i < n; i++) {
          const px = (x + (i + 0.5) / n) / k - m[4];
          const py = (y + (j + 0.5) / n) / k - m[5];
          const u = (px * m[3] - py * m[2]) / det;
          const v = (py * m[0] - px * m[1]) / det;
          if (u < 0 || u >= 1 || v <= 0 || v > 1) continue;
          const o = (Math.min(src.height - 1, Math.floor((1 - v) * src.height)) * src.width + Math.min(src.width - 1, Math.floor(u * src.width))) * 4;
          const alpha = src.data[o + 3]!;
          r += src.data[o]! * alpha;
          g += src.data[o + 1]! * alpha;
          b += src.data[o + 2]! * alpha;
          a += alpha;
        }
      }
      if (!a) continue;
      const o = (y * page.width + x) * 4;
      const cover = a / (255 * n * n);
      page.data[o] = page.data[o]! * (1 - cover) + (r / a) * cover;
      page.data[o + 1] = page.data[o + 1]! * (1 - cover) + (g / a) * cover;
      page.data[o + 2] = page.data[o + 2]! * (1 - cover) + (b / a) * cover;
    }
  }
}

/** The page with its pictures only, `k` px per content px. Text and drawings need a real renderer. */
export async function picturesOnPage(page: PDFPageProxy, size: { width: number; height: number }, pictures: readonly PdfPicture[], k: number): Promise<RasterImage> {
  const out = createRaster(Math.max(1, Math.round(size.width * k)), Math.max(1, Math.round(size.height * k)));
  for (const p of pictures) {
    const raw = (typeof p.source === "string" ? await pageObject(page, p.source) : p.source) as RawPicture | null;
    const img = raw && toRgba(raw, p.mask);
    if (img) draw(out, img, p.matrix, k, p.box);
  }
  return out;
}
