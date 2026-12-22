import type { ImageCodec, RasterImage } from "@freedomscan/pdf";
import { decodeImage, encodeRgba } from "./canvas.ts";

/**
 * Canvas-backed `ImageCodec` for @freedomscan/pdf (compress, redact, pdfToImages…).
 * Contract (packages/pdf/src/types.ts): JPEG quality is 0..1; transparent pixels go on white.
 */
export const canvasCodec: ImageCodec = {
  encodeJpeg(img: RasterImage, quality: number): Promise<Uint8Array> {
    return encodeRgba(img, "image/jpeg", quality);
  },
  encodePng(img: RasterImage): Promise<Uint8Array> {
    return encodeRgba(img, "image/png");
  },
  async decode(bytes: Uint8Array, mimeType: string): Promise<RasterImage> {
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    const { image } = await decodeImage(new Blob([copy.buffer], { type: mimeType || "application/octet-stream" }));
    return image;
  },
};
