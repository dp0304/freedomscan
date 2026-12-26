/**
 * Canvas-based image codec for @freedomscan/pdf (ImageCodec) and helpers to move between
 * files, RGBA buffers (@freedomscan/imaging) and blobs. Everything stays in this browser.
 */

export interface Rgba {
  width: number;
  height: number;
  data: Uint8ClampedArray;
}

function makeCanvas(width: number, height: number): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(width));
  c.height = Math.max(1, Math.round(height));
  return c;
}

function ctx2d(canvas: HTMLCanvasElement): CanvasRenderingContext2D {
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw new Error("Canvas is not available in this browser");
  return ctx;
}

export function rgbaToCanvas(img: Rgba, opts: { flattenOnWhite?: boolean } = {}): HTMLCanvasElement {
  const canvas = makeCanvas(img.width, img.height);
  const ctx = ctx2d(canvas);
  const data = new Uint8ClampedArray(img.data);
  if (opts.flattenOnWhite) {
    for (let i = 0; i < data.length; i += 4) {
      const a = data[i + 3]! / 255;
      if (a < 1) {
        data[i] = Math.round(data[i]! * a + 255 * (1 - a));
        data[i + 1] = Math.round(data[i + 1]! * a + 255 * (1 - a));
        data[i + 2] = Math.round(data[i + 2]! * a + 255 * (1 - a));
        data[i + 3] = 255;
      }
    }
  }
  ctx.putImageData(new ImageData(data, img.width, img.height), 0, 0);
  return canvas;
}

export function canvasToBlob(canvas: HTMLCanvasElement, type: string, quality?: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("Could not encode the image"))), type, quality);
  });
}

export async function blobToBytes(blob: Blob): Promise<Uint8Array> {
  return new Uint8Array(await blob.arrayBuffer());
}

export async function rgbaToBlob(img: Rgba, type: "image/jpeg" | "image/png", quality = 0.9): Promise<Blob> {
  return canvasToBlob(rgbaToCanvas(img, { flattenOnWhite: type === "image/jpeg" }), type, quality);
}

/** Any picture the browser can read (JPEG, PNG, WebP, GIF; HEIC in Safari) on a canvas, upright, no larger than `maxSide`. */
export async function blobToCanvas(blob: Blob, maxSide?: number): Promise<HTMLCanvasElement> {
  let source: CanvasImageSource & { width: number; height: number };
  let close = () => {};
  if (typeof createImageBitmap === "function") {
    const bmp = await createImageBitmap(blob, { imageOrientation: "from-image" });
    source = bmp;
    close = () => bmp.close();
  } else {
    const url = URL.createObjectURL(blob);
    const el = new Image();
    el.decoding = "async";
    el.src = url;
    await el.decode();
    source = el;
    close = () => URL.revokeObjectURL(url);
  }
  try {
    const scale = maxSide ? Math.min(1, maxSide / Math.max(source.width, source.height)) : 1;
    const canvas = makeCanvas(source.width * scale, source.height * scale);
    ctx2d(canvas).drawImage(source, 0, 0, canvas.width, canvas.height);
    return canvas;
  } finally {
    close();
  }
}

/** The same as pixels. */
export async function blobToRgba(blob: Blob, maxSide?: number): Promise<Rgba> {
  const canvas = await blobToCanvas(blob, maxSide);
  const { width, height } = canvas;
  return { width, height, data: ctx2d(canvas).getImageData(0, 0, width, height).data };
}

/**
 * Every pixel as it was saved: at full size and without colour management, which would blur the traces
 * of the first encoding. `turned`: the way up is what the file says about how it was held.
 */
export async function storedPixels(blob: Blob, turned = true): Promise<Rgba> {
  let bmp: ImageBitmap;
  try {
    bmp = await createImageBitmap(blob, { imageOrientation: turned ? "from-image" : "none", colorSpaceConversion: "none" });
  } catch {
    return blobToRgba(blob);
  }
  try {
    const canvas = makeCanvas(bmp.width, bmp.height);
    const ctx = ctx2d(canvas);
    ctx.drawImage(bmp, 0, 0);
    const { width, height } = canvas;
    const { data } = ctx.getImageData(0, 0, width, height);
    canvas.width = canvas.height = 0;
    return { width, height, data };
  } finally {
    bmp.close();
  }
}

export async function rgbaToDataUrl(img: Rgba, type: "image/jpeg" | "image/png" = "image/png"): Promise<string> {
  return rgbaToCanvas(img, { flattenOnWhite: type === "image/jpeg" }).toDataURL(type, 0.9);
}

/** Image file → JPEG bytes + size (for imagesToPdf). Large photos are scaled to `maxSide`. */
export async function imageFileToJpeg(file: Blob, maxSide = 3000, quality = 0.88) {
  const rgba = await blobToRgba(file, maxSide);
  const bytes = await blobToBytes(await rgbaToBlob(rgba, "image/jpeg", quality));
  return { bytes, width: rgba.width, height: rgba.height, rgba };
}

export const isHeic = (file: { name: string; type: string }) =>
  /image\/hei[cf]/i.test(file.type) || /\.(heic|heif)$/i.test(file.name);

export const isPdfFile = (file: { name: string; type: string }) => file.type === "application/pdf" || /\.pdf$/i.test(file.name);

export const isImageFile = (file: { name: string; type: string }) =>
  file.type.startsWith("image/") || /\.(jpe?g|png|webp|gif|heic|heif|bmp)$/i.test(file.name);
