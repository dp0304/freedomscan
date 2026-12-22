import type { RgbaImage } from "@freedomscan/imaging";

/** Long side of pages we keep (~200 dpi on A4/Letter): sharp enough to read, small enough to send. */
export const MAX_PAGE_SIDE = 2400;
export const JPEG_QUALITY = 0.85;

export function fitSize(w: number, h: number, maxSide: number): { width: number; height: number } {
  const scale = Math.min(1, maxSide / Math.max(w, h));
  return { width: Math.max(1, Math.round(w * scale)), height: Math.max(1, Math.round(h * scale)) };
}

function context2d(canvas: HTMLCanvasElement, willRead = false): CanvasRenderingContext2D | null {
  try {
    return canvas.getContext("2d", willRead ? { willReadFrequently: true } : undefined) as CanvasRenderingContext2D | null;
  } catch {
    return null;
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
  const data = ctx.getImageData(0, 0, width, height);
  return { width, height, data: data.data };
}

function canvasToBlob(canvas: HTMLCanvasElement, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("encode failed"))), "image/jpeg", quality);
  });
}

/** RGBA → JPEG via canvas (the browser's encoder; no JS codec shipped). */
export async function rgbaToJpeg(img: RgbaImage, quality = JPEG_QUALITY): Promise<Blob> {
  const canvas = document.createElement("canvas");
  canvas.width = img.width;
  canvas.height = img.height;
  const ctx = context2d(canvas);
  if (!ctx) throw new Error("no canvas");
  const data = new ImageData(new Uint8ClampedArray(img.data), img.width, img.height);
  ctx.putImageData(data, 0, 0);
  return canvasToBlob(canvas, quality);
}

export interface DecodedImage {
  blob: Blob;
  width: number;
  height: number;
}

async function loadBitmap(file: Blob): Promise<{ source: CanvasImageSource; width: number; height: number; close(): void }> {
  if (typeof createImageBitmap === "function") {
    // EXIF orientation is applied by default ("from-image") in current browsers.
    const bmp = await createImageBitmap(file);
    return { source: bmp, width: bmp.width, height: bmp.height, close: () => bmp.close() };
  }
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.decoding = "async";
    img.src = url;
    await img.decode();
    return { source: img, width: img.naturalWidth, height: img.naturalHeight, close: () => undefined };
  } finally {
    URL.revokeObjectURL(url);
  }
}

/**
 * Photo from the gallery or the native camera → JPEG ≤ MAX_PAGE_SIDE. With `rgba`, also returns
 * the pixels so the caller can run edge detection / cleanup on it.
 */
export async function decodeImageFile(file: Blob, opts: { rgba?: boolean } = {}): Promise<DecodedImage & { rgba?: RgbaImage }> {
  const bmp = await loadBitmap(file);
  try {
    const { width, height } = fitSize(bmp.width, bmp.height, MAX_PAGE_SIDE);
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = context2d(canvas, opts.rgba);
    if (!ctx) throw new Error("no canvas");
    ctx.drawImage(bmp.source, 0, 0, width, height);
    const rgba = opts.rgba ? { width, height, data: ctx.getImageData(0, 0, width, height).data } : undefined;
    const blob = await canvasToBlob(canvas, JPEG_QUALITY);
    return { blob, width, height, ...(rgba ? { rgba } : {}) };
  } finally {
    bmp.close();
  }
}

/** Nearest-neighbour downsample in JS — enough for edge detection on a still photo. */
export function downsample(img: RgbaImage, maxSide: number): RgbaImage {
  const { width, height } = fitSize(img.width, img.height, maxSide);
  if (width === img.width && height === img.height) return { width, height, data: img.data.slice() };
  const out = new Uint8ClampedArray(width * height * 4);
  const sx = img.width / width;
  const sy = img.height / height;
  for (let y = 0; y < height; y++) {
    const srcRow = Math.min(img.height - 1, Math.floor(y * sy)) * img.width;
    for (let x = 0; x < width; x++) {
      const s = (srcRow + Math.min(img.width - 1, Math.floor(x * sx))) * 4;
      const d = (y * width + x) * 4;
      out[d] = img.data[s]!;
      out[d + 1] = img.data[s + 1]!;
      out[d + 2] = img.data[s + 2]!;
      out[d + 3] = img.data[s + 3]!;
    }
  }
  return { width, height, data: out };
}
