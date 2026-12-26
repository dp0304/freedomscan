import type { RgbaImage } from "@freedomscan/imaging";
import { PICTURE_HEAD, pictureFile, type PictureFile } from "@freedomscan/imaging/picture-file";
import type { Picture } from "./picture.ts";

/**
 * Canvas ↔ RgbaImage adapters, for the page and for a worker: with `OffscreenCanvas` where there is no document.
 * `RgbaImage` (@freedomscan/imaging) and `RasterImage` (@freedomscan/pdf) share the DOM ImageData layout, so one set
 * of helpers serves both libraries.
 *
 * A canvas keeps its pixels until the garbage collector comes by, and phones stop handing out new ones long before
 * that: whatever is not returned is emptied here.
 */

export type MimeOut = "image/jpeg" | "image/png";
export type AnyCanvas = HTMLCanvasElement | OffscreenCanvas;
type Context = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

/** Safari on iPhones and iPads has no larger canvas (4096 × 4096), and draws nothing on one that is. */
export const CANVAS_PIXELS = 16_777_216;

export function createCanvas(width: number, height: number): AnyCanvas {
  const w = Math.max(1, Math.round(width));
  const h = Math.max(1, Math.round(height));
  if (typeof document === "undefined") return new OffscreenCanvas(w, h);
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  return canvas;
}

export function context2d(canvas: AnyCanvas): Context {
  const ctx = canvas.getContext("2d", { willReadFrequently: true }) as Context | null;
  if (!ctx) throw new Error("Canvas 2D is not available in this browser");
  return ctx;
}

/** Its pixels, given back at once. */
function empty(canvas: AnyCanvas): void {
  canvas.width = 0;
  canvas.height = 0;
}

/** The pixels as they are, no copy, where the browser takes them. */
function imageData(img: RgbaImage): ImageData {
  const length = img.width * img.height * 4;
  const own = img.data.length === length && img.data.buffer instanceof ArrayBuffer;
  return new ImageData(own ? (img.data as Uint8ClampedArray<ArrayBuffer>) : new Uint8ClampedArray(img.data.subarray(0, length)), img.width, img.height);
}

/** Copy pixels into a canvas (resizing it to the image). */
export function rgbaToCanvas<C extends AnyCanvas = AnyCanvas>(img: RgbaImage, canvas: C = createCanvas(img.width, img.height) as C): C {
  canvas.width = img.width;
  canvas.height = img.height;
  context2d(canvas).putImageData(imageData(img), 0, 0);
  return canvas;
}

export function canvasToRgba(canvas: AnyCanvas): RgbaImage {
  const { width, height } = canvas;
  const data = context2d(canvas).getImageData(0, 0, width, height).data;
  return { width, height, data };
}

export function blobFromCanvas(canvas: AnyCanvas, type: MimeOut, quality?: number): Promise<Blob> {
  if ("convertToBlob" in canvas) return canvas.convertToBlob({ type, ...(quality === undefined ? {} : { quality }) });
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
    empty(canvas);
    canvas = flat;
  }
  const blob = await blobFromCanvas(canvas, type, type === "image/jpeg" ? clampQuality(quality) : undefined);
  empty(canvas);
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

/** This browser can't open the picture. `kind`: what it is, as far as its first bytes tell. */
export class DecodeError extends Error {
  readonly kind: PictureFile["kind"] | null;
  constructor(kind: PictureFile["kind"] | null) {
    super(`Can't open this picture (${kind ?? "no kind of picture"})`);
    this.name = "DecodeError";
    this.kind = kind;
  }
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

/** Scale factor so the longer side is at most `maxSide` and the picture fits on a phone's canvas (never upscales). */
export function fitScale(width: number, height: number, maxSide?: number): number {
  const fits = Math.min(1, Math.sqrt(CANVAS_PIXELS / Math.max(1, width * height)));
  return !maxSide || maxSide <= 0 ? fits : Math.min(fits, maxSide / Math.max(width, height));
}

/** Whole pixels, and never more of them than a phone's canvas takes. */
function fitted(width: number, height: number, maxSide?: number): { width: number; height: number } {
  const s = fitScale(width, height, maxSide);
  const w = Math.max(1, Math.round(width * s));
  const h = Math.max(1, Math.round(height * s));
  return w * h > CANVAS_PIXELS ? { width: Math.floor(width * s), height: Math.floor(height * s) } : { width: w, height: h };
}

/**
 * Decode any image the browser can open (JPEG, PNG, WebP, GIF; HEIC in Safari) with EXIF orientation
 * applied, downscaled so the longer side ≤ `maxSide` (keeps memory sane on phones).
 *
 * A photo with more pixels than a phone's canvas has is made smaller while it is decoded: 48 megapixels
 * are 190 MB, and Safari can't hold them in one piece at all.
 */
export async function decodeImage(source: Blob, opts: { maxSide?: number } = {}): Promise<DecodedImage> {
  const told = pictureFile(new Uint8Array(await source.slice(0, PICTURE_HEAD).arrayBuffer()));
  const huge = !!told && told.width * told.height > CANVAS_PIXELS;
  let drawable: ImageBitmap | HTMLImageElement;
  let w: number;
  let h: number;
  try {
    // One side is enough: the browser keeps the proportions, also where it reads the orientation differently.
    const small = huge ? { resizeWidth: fitted(told.width, told.height, opts.maxSide).width, resizeQuality: "high" as const } : {};
    const bitmap = await createImageBitmap(source, { imageOrientation: "from-image", ...small });
    drawable = bitmap;
    w = bitmap.width;
    h = bitmap.height;
  } catch {
    if (typeof document === "undefined") throw new DecodeError(told?.kind ?? null);
    const el = await loadImageElement(source).catch(() => null);
    if (!el) throw new DecodeError(told?.kind ?? null);
    drawable = el;
    w = el.naturalWidth;
    h = el.naturalHeight;
  }
  if (!w || !h) throw new DecodeError(told?.kind ?? null);
  const size = fitted(w, h, opts.maxSide);
  const canvas = createCanvas(size.width, size.height);
  const ctx = context2d(canvas);
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(drawable, 0, 0, canvas.width, canvas.height);
  if ("close" in drawable) drawable.close();
  const image = canvasToRgba(canvas);
  empty(canvas);
  return { image, naturalWidth: huge ? told.width : w, naturalHeight: huge ? told.height : h };
}

/** How large a picture is shown, once it is clear that this browser can open it. For files that stay as they are: their pixels are not kept. */
export async function pictureSize(file: Blob): Promise<{ width: number; height: number }> {
  const told = pictureFile(new Uint8Array(await file.slice(0, PICTURE_HEAD).arrayBuffer()));
  const bitmap = await createImageBitmap(file, { imageOrientation: "from-image", ...(told?.width ? { resizeWidth: 64 } : {}) }).catch(() => null);
  const size = told?.width ? told : bitmap && { width: bitmap.width, height: bitmap.height };
  bitmap?.close();
  if (!bitmap || !size) throw new DecodeError(told?.kind ?? null);
  return { width: size.width, height: size.height };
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
  empty(src);
  const turned = canvasToRgba(out);
  empty(out);
  return turned;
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
  empty(src);
  const small = canvasToRgba(out);
  empty(out);
  return small;
}

export const toPicture = (img: RgbaImage): Promise<Picture> => createImageBitmap(imageData(img));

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
