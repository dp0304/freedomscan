/** JPEG pages → one PDF, each page at its physical size (pixels ÷ dpi) or on a sheet of paper. */
import type { PaperSize } from "@freedomscan/schema";
import { jpegsToPdf } from "@freedomscan/pdf/photos";

export interface JpegPage {
  bytes: Uint8Array;
  width: number;
  height: number;
  dpi: number;
}

export function jpegPagesToPdf(pages: JpegPage[], title: string, size: "fit" | PaperSize = "fit"): Uint8Array {
  const pdf = jpegsToPdf(pages.map((p) => ({ bytes: p.bytes, dpi: p.dpi, size })), { title });
  if (!pdf) throw new Error("not a JPEG page");
  return pdf;
}
