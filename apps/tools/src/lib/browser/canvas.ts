import type { RgbaImage } from "@freedomscan/imaging";

/**
 * Canvas ↔ RgbaImage adapters (browser only). `RgbaImage` (@freedomscan/imaging) and `RasterImage`
 * (@freedomscan/pdf) share the DOM ImageData layout, so one set of helpers serves both libraries.
 */

export type MimeOut = "image/jpeg" | "image/png";

export function createCanvas(width: number, height: number): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width));
  canvas.height = Math.max(1, Math.round(height));
  return canvas;
}

export function context2d(canvas: HTMLCanvasElement): CanvasRenderingContext2D {
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw new Error("Canvas 2D is not available in this browser");
  return ctx;
}

/** Copy pixels into a canvas (resizing it to the image). */
export function rgbaToCanvas(img: RgbaImage, canvas: HTMLCanvasElement = createCanvas(img.width, img.height)): HTMLCanvasElement {
  canvas.width = img.width;
  canvas.height = img.height;
  const pixels = new Uint8ClampedArray(img.width * img.height * 4);
  pixels.set(img.data.subarray(0, pixels.length));
  context2d(canvas).putImageData(new ImageData(pixels, img.width, img.height), 0, 0);
  return canvas;
}

export function canvasToRgba(canvas: HTMLCanvasElement): RgbaImage {
  const { width, height } = canvas;
  const data = context2d(canvas).getImageData(0, 0, width, height).data;
  return { width, height, data };
}

export function blobFromCanvas(canvas: HTMLCanvasElement, type: MimeOut, quality?: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error(`Could not encode ${type}`))), type, quality);
  });
}

/** Encode pixels. JPEG has no alpha, so transparent pixels are composited on white first. */
export async function encodeRgba(img: RgbaImage, type: MimeOut, quality = 0.9): Promise<Uint8Array> {
  let canvas = rgbaToCanvas(img);
  if (type === "image/jpeg") {
    const flat = createCanvas(img.width, img.height);
    const ctx = context2d(flat);
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, flat.width, flat.height);
    ctx.drawImage(canvas, 0, 0);
    canvas = flat;
  }
  const blob = await blobFromCanvas(canvas, type, type === "image/jpeg" ? clampQuality(quality) : undefined);
  return new Uint8Array(await blob.arrayBuffer());
}

export function clampQuality(q: number): number {
  if (!Number.isFinite(q)) return 0.9;
  return Math.min(1, Math.max(0.05, q));
}

export interface DecodedImage {
  image: RgbaImage;
  /** Size before any downscaling (after EXIF orientation). */
  naturalWidth: number;
  naturalHeight: number;
}

async function loadImageElement(blob: Blob): Promise<HTMLImageElement> {
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image();
    img.decoding = "async";
    img.src = url;
    await img.decode();
    return img;
  } finally {
    // The decoded element keeps its pixels; the URL can go.
    setTimeout(() => URL.revokeObjectURL(url), 0);
  }
}

/** Scale factor so the longer side is at most `maxSide` (never upscales). */
export function fitScale(width: number, height: number, maxSide?: number): number {
  if (!maxSide || maxSide <= 0) return 1;
  return Math.min(1, maxSide / Math.max(width, height));
}

/**
 * Decode any image the browser can open (JPEG, PNG, WebP, GIF; HEIC in Safari) with EXIF orientation
 * applied, optionally downscaled so the longer side ≤ `maxSide` (keeps memory sane on phones).
 */
export async function decodeImage(source: Blob, opts: { maxSide?: number } = {}): Promise<DecodedImage> {
  let drawable: ImageBitmap | HTMLImageElement;
  let w: number;
  let h: number;
  try {
    const bitmap = await createImageBitmap(source, { imageOrientation: "from-image" });
    drawable = bitmap;
    w = bitmap.width;
    h = bitmap.height;
  } catch {
    const el = await loadImageElement(source);
    drawable = el;
    w = el.naturalWidth;
    h = el.naturalHeight;
  }
  if (!w || !h) throw new Error("Image has no pixels");
  const scale = fitScale(w, h, opts.maxSide);
  const canvas = createCanvas(w * scale, h * scale);
  const ctx = context2d(canvas);
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(drawable, 0, 0, canvas.width, canvas.height);
  if ("close" in drawable) drawable.close();
  return { image: canvasToRgba(canvas), naturalWidth: w, naturalHeight: h };
}

/** Rotate pixels by a quarter turn multiple (canvas-based, fast). */
export function rotateRgba(img: RgbaImage, degrees: 0 | 90 | 180 | 270): RgbaImage {
  if (degrees === 0) return img;
  const src = rgbaToCanvas(img);
  const swap = degrees === 90 || degrees === 270;
  const out = createCanvas(swap ? img.height : img.width, swap ? img.width : img.height);
  const ctx = context2d(out);
  ctx.translate(out.width / 2, out.height / 2);
  ctx.rotate((degrees * Math.PI) / 180);
  ctx.drawImage(src, -img.width / 2, -img.height / 2);
  return canvasToRgba(out);
}

/** Downscaled copy for previews (canvas resampling, high quality). */
export function scaleRgba(img: RgbaImage, maxSide: number): RgbaImage {
  const s = fitScale(img.width, img.height, maxSide);
  if (s >= 1) return img;
  const src = rgbaToCanvas(img);
  const out = createCanvas(img.width * s, img.height * s);
  const ctx = context2d(out);
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(src, 0, 0, out.width, out.height);
  return canvasToRgba(out);
}

const TEXT_FONT_STACK =
  'system-ui, -apple-system, "Segoe UI", Roboto, "PingFang SC", "PingFang TC", "Hiragino Sans", "Microsoft YaHei", "Microsoft JhengHei", "Malgun Gothic", "Noto Sans CJK SC", sans-serif';

/**
 * Text → RGBA with coverage in the alpha channel (black ink on transparent). This is the
 * `renderText` hook @freedomscan/imaging needs for ID-card watermarks: pure TypeScript can't
 * rasterize fonts, the browser can (system fonts only, §12.3; CJK works).
 */
export function renderTextRgba(text: string, sizePx: number): RgbaImage {
  const font = `600 ${Math.max(4, Math.round(sizePx))}px ${TEXT_FONT_STACK}`;
  const probe = context2d(createCanvas(1, 1));
  probe.font = font;
  const m = probe.measureText(text);
  const left = Math.ceil(m.actualBoundingBoxLeft || 0);
  const ascent = Math.ceil(m.actualBoundingBoxAscent || sizePx * 0.9);
  const descent = Math.ceil(m.actualBoundingBoxDescent || sizePx * 0.25);
  const width = Math.max(1, Math.ceil(left + (m.actualBoundingBoxRight || m.width)) + 4);
  const height = Math.max(1, ascent + descent + 4);
  const canvas = createCanvas(width, height);
  const ctx = context2d(canvas);
  ctx.font = font;
  ctx.fillStyle = "#000";
  ctx.fillText(text, left + 2, ascent + 2);
  return canvasToRgba(canvas);
}
