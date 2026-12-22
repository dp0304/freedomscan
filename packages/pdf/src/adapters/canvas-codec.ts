/**
 * `@freedomscan/pdf/canvas-codec` — an ImageCodec using the browser's canvas
 * (OffscreenCanvas when available, otherwise a DOM canvas) and createImageBitmap.
 * Decodes whatever the browser supports (JPEG, PNG, WebP, AVIF; HEIC on Safari).
 */
import type { ImageCodec, RasterImage } from "../types.ts";
import { PdfError } from "../errors.ts";
import { flattenOnWhite, hasAlpha } from "../image/raster.ts";
import { copyBytes } from "../util/bytes.ts";

type AnyCanvas = OffscreenCanvas | HTMLCanvasElement;
type Ctx2D = OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D;

function makeCanvas(width: number, height: number): { canvas: AnyCanvas; ctx: Ctx2D } {
  let canvas: AnyCanvas;
  if (typeof OffscreenCanvas !== "undefined") canvas = new OffscreenCanvas(width, height);
  else if (typeof document !== "undefined") {
    canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
  } else throw new PdfError("unsupported", "No canvas available: use createJsCodec() from @freedomscan/pdf/js-codec outside browsers");
  const ctx = canvas.getContext("2d") as Ctx2D | null;
  if (!ctx) throw new PdfError("unsupported", "Could not create a 2D canvas context");
  return { canvas, ctx };
}

async function toBlob(canvas: AnyCanvas, type: string, quality?: number): Promise<Uint8Array> {
  let blob: Blob | null;
  if ("convertToBlob" in canvas) blob = await canvas.convertToBlob(quality === undefined ? { type } : { type, quality });
  else blob = await new Promise<Blob | null>((resolve) => (canvas as HTMLCanvasElement).toBlob(resolve, type, quality));
  if (!blob) throw new PdfError("unsupported", `This browser cannot encode ${type}`);
  return new Uint8Array(await blob.arrayBuffer());
}

function draw(img: RasterImage): AnyCanvas {
  const { canvas, ctx } = makeCanvas(img.width, img.height);
  const data = new ImageData(new Uint8ClampedArray(img.data), img.width, img.height);
  ctx.putImageData(data, 0, 0);
  return canvas;
}

export function createCanvasCodec(): ImageCodec {
  return {
    async encodeJpeg(img, quality) {
      // JPEG has no alpha: composite on white first (canvas would use black).
      const flat = hasAlpha(img) ? flattenOnWhite(img) : img;
      return toBlob(draw(flat), "image/jpeg", Math.min(1, Math.max(0, quality)));
    },
    async encodePng(img) {
      return toBlob(draw(img), "image/png");
    },
    async decode(bytes, mimeType) {
      if (typeof createImageBitmap === "undefined") throw new PdfError("unsupported", "createImageBitmap is not available");
      let bitmap: ImageBitmap;
      try {
        bitmap = await createImageBitmap(new Blob([copyBytes(bytes)], { type: mimeType }), { imageOrientation: "none", premultiplyAlpha: "none", colorSpaceConversion: "none" });
      } catch (e) {
        throw new PdfError("unsupported_image", `This browser cannot decode ${mimeType}`, undefined, { cause: e });
      }
      try {
        const { ctx } = makeCanvas(bitmap.width, bitmap.height);
        ctx.drawImage(bitmap, 0, 0);
        const data = ctx.getImageData(0, 0, bitmap.width, bitmap.height).data;
        return { width: bitmap.width, height: bitmap.height, data: new Uint8ClampedArray(data) };
      } finally {
        bitmap.close();
      }
    },
  };
}
