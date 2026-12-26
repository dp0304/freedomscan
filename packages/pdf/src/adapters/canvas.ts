/** A canvas wherever there is one: off screen in pages and workers, an element in older browsers. */
import { PdfError } from "../errors.ts";

export type AnyCanvas = OffscreenCanvas | HTMLCanvasElement;
export type Ctx2D = OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D;

export function makeCanvas(width: number, height: number): { canvas: AnyCanvas; ctx: Ctx2D } {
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

export async function canvasBytes(canvas: AnyCanvas, type: string, quality?: number): Promise<Uint8Array> {
  let blob: Blob | null;
  if ("convertToBlob" in canvas) blob = await canvas.convertToBlob(quality === undefined ? { type } : { type, quality });
  else blob = await new Promise<Blob | null>((resolve) => (canvas as HTMLCanvasElement).toBlob(resolve, type, quality));
  if (!blob) throw new PdfError("unsupported", `This browser cannot encode ${type}`);
  return new Uint8Array(await blob.arrayBuffer());
}
