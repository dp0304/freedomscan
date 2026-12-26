import type { RgbaImage } from "@freedomscan/imaging";
import { PICTURE_HEAD, pictureFile } from "@freedomscan/imaging/picture-file";
import { DecodeError } from "./photoErrors.ts";
import type { PagePicture } from "./types.ts";

/** Pictures in and out of the canvas, in the worker (detect.worker.ts) and on the page alike. */

/** Long side of pages we keep (~200 dpi on A4/Letter): sharp enough to read, small enough to send. */
export const MAX_PAGE_SIDE = 2400;
export const JPEG_QUALITY = 0.85;
/** More than this no canvas of an iPhone holds. */
const CANVAS_PIXELS = 16_777_216;

type Canvas = HTMLCanvasElement | OffscreenCanvas;
type Context = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

export function fitSize(w: number, h: number, maxSide: number): { width: number; height: number } {
  const scale = Math.min(1, maxSide / Math.max(w, h));
  return { width: Math.max(1, Math.round(w * scale)), height: Math.max(1, Math.round(h * scale)) };
}

function newCanvas(width: number, height: number): Canvas {
  if (typeof document === "undefined") return new OffscreenCanvas(width, height);
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

function context2d(canvas: Canvas, willRead = false): Context | null {
  try {
    return canvas.getContext("2d", willRead ? { willReadFrequently: true } : undefined) as Context | null;
  } catch {
    return null;
  }
}

/** Safari keeps the memory of a canvas until much later, and gives a page only so much of it. */
function empty(canvas: Canvas): void {
  canvas.width = 0;
  canvas.height = 0;
}

/** Can this worker open, draw and save a picture? (Safari from 16.4, Firefox from 105.) */
export function canDraw(): boolean {
  try {
    return typeof createImageBitmap === "function" && typeof OffscreenCanvas === "function" && !!new OffscreenCanvas(1, 1).getContext("2d");
  } catch {
    return false;
  }
}

/** Current video frame as RGBA, downscaled to `maxSide`. Null when the frame isn't ready. */
export function grabFrame(video: HTMLVideoElement, maxSide: number, canvas: HTMLCanvasElement = document.createElement("canvas")): RgbaImage | null {
  const vw = video.videoWidth;
  const vh = video.videoHeight;
  if (!vw || !vh) return null;
  const { width, height } = fitSize(vw, vh, maxSide);
  canvas.width = width;
  canvas.height = height;
  const ctx = context2d(canvas, true);
  if (!ctx) return null;
  ctx.drawImage(video, 0, 0, width, height);
  return { width, height, data: ctx.getImageData(0, 0, width, height).data };
}

function canvasToBlob(canvas: Canvas): Promise<Blob> {
  if ("convertToBlob" in canvas) return canvas.convertToBlob({ type: "image/jpeg", quality: JPEG_QUALITY });
  return new Promise((resolve, reject) => {
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("encode failed"))), "image/jpeg", JPEG_QUALITY);
  });
}

/** RGBA → JPEG via canvas (the browser's encoder; no JS codec shipped). */
export async function rgbaToJpeg({ width, height, data }: RgbaImage): Promise<PagePicture> {
  const canvas = newCanvas(width, height);
  const ctx = context2d(canvas);
  if (!ctx) throw new Error("no canvas");
  ctx.putImageData(new ImageData(data as Uint8ClampedArray<ArrayBuffer>, width, height), 0, 0);
  const blob = await canvasToBlob(canvas);
  empty(canvas);
  return { blob, width, height };
}

interface Loaded {
  source: CanvasImageSource;
  width: number;
  height: number;
  close(): void;
}

async function loadPicture(file: Blob): Promise<Loaded> {
  const told = pictureFile(new Uint8Array(await file.slice(0, PICTURE_HEAD).arrayBuffer()));
  if (typeof createImageBitmap === "function") {
    try {
      // EXIF orientation is applied by default ("from-image") in current browsers. A picture that no phone holds as a
      // whole gets smaller while it is opened; one side is enough, the browser keeps the proportions.
      const huge = told && told.width * told.height > CANVAS_PIXELS;
      const bmp = await (huge ? createImageBitmap(file, { resizeWidth: fitSize(told.width, told.height, MAX_PAGE_SIDE).width, resizeQuality: "high" }) : createImageBitmap(file));
      return { source: bmp, width: bmp.width, height: bmp.height, close: () => bmp.close() };
    } catch {
      /* an <img> opens some more */
    }
  }
  if (typeof document === "undefined") throw new DecodeError(told?.kind ?? null);
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.decoding = "async";
    img.src = url;
    await img.decode();
    return { source: img, width: img.naturalWidth, height: img.naturalHeight, close: () => undefined };
  } catch {
    throw new DecodeError(told?.kind ?? null);
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Photo from the gallery or the native camera → JPEG ≤ MAX_PAGE_SIDE; with `rgba` its pixels too. */
export async function decodeImageFile(file: Blob, opts: { rgba?: boolean } = {}): Promise<PagePicture & { rgba?: RgbaImage }> {
  const opened = await loadPicture(file);
  const { width, height } = fitSize(opened.width, opened.height, MAX_PAGE_SIDE);
  const canvas = newCanvas(width, height);
  const ctx = context2d(canvas, opts.rgba);
  if (!ctx) throw new Error("no canvas");
  ctx.drawImage(opened.source, 0, 0, width, height);
  opened.close();
  const rgba = opts.rgba ? { width, height, data: ctx.getImageData(0, 0, width, height).data } : undefined;
  const blob = await canvasToBlob(canvas);
  empty(canvas);
  return { blob, width, height, ...(rgba ? { rgba } : {}) };
}
