/**
 * `@freedomscan/pdf/canvas-codec` — an ImageCodec using the browser's canvas
 * (OffscreenCanvas when available, otherwise a DOM canvas) and createImageBitmap.
 * Decodes whatever the browser supports (JPEG, PNG, WebP, AVIF; HEIC on Safari).
 */
import type { ImageCodec, RasterImage } from "../types.ts";
import { PdfError } from "../errors.ts";
import { flattenOnWhite, hasAlpha } from "../image/raster.ts";
import { copyBytes } from "../util/bytes.ts";
import { type AnyCanvas, canvasBytes, makeCanvas } from "./canvas.ts";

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
      return canvasBytes(draw(flat), "image/jpeg", Math.min(1, Math.max(0, quality)));
    },
    async encodePng(img) {
      return canvasBytes(draw(img), "image/png");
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
    resize(img, width, height) {
      // By halves: one big step skips pixels in some browsers and thin strokes break.
      let from = draw(img);
      for (;;) {
        const w = Math.max(width, Math.ceil(from.width / 2));
        const h = Math.max(height, Math.ceil(from.height / 2));
        const { canvas, ctx } = makeCanvas(w, h);
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = "high";
        ctx.drawImage(from, 0, 0, w, h);
        // Safari keeps dead canvases until the next garbage collection.
        from.width = from.height = 0;
        if (w === width && h === height) return { width, height, data: new Uint8ClampedArray(ctx.getImageData(0, 0, w, h).data) };
        from = canvas;
      }
    },
  };
}
