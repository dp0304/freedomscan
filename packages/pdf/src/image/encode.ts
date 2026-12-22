/**
 * Encoding raster images as PDF image XObjects (compress, redact, page rebuild). Kept apart from
 * pdf-image.ts so that creating PDFs does not pull in the deflate encoder.
 */
import { PDFRawStream, type PDFContext } from "@cantoo/pdf-lib";
import { zlibSync } from "fflate";
import type { ImageCodec, RasterImage } from "../types.ts";
import { PdfError } from "../errors.ts";
import { parseJpeg } from "./sniff.ts";
import { toBilevel, toGray, toRgb } from "./raster.ts";
import type { ImageEncoding } from "./pdf-image.ts";

function pngUpRows(data: Uint8Array, rowLen: number, rows: number): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(rows * (rowLen + 1));
  for (let r = 0; r < rows; r++) {
    out[r * (rowLen + 1)] = 2;
    for (let i = 0; i < rowLen; i++) {
      const cur = data[r * rowLen + i]!;
      const up = r > 0 ? data[(r - 1) * rowLen + i]! : 0;
      out[r * (rowLen + 1) + 1 + i] = (cur - up) & 0xff;
    }
  }
  return out;
}

/** Create a new image XObject stream (not registered) from a raster. */
export async function encodeImageXObject(
  context: PDFContext,
  img: RasterImage,
  encoding: ImageEncoding,
  codec: ImageCodec | undefined,
  quality = 0.85,
): Promise<PDFRawStream> {
  const { width, height } = img;
  if (encoding === "jpeg") {
    if (!codec) throw new PdfError("invalid_argument", "An image codec is required to encode JPEG images");
    const jpeg = await codec.encodeJpeg(img, quality);
    const info = parseJpeg(jpeg);
    const comps = info?.components ?? 3;
    return PDFRawStream.of(
      context.obj({
        Type: "XObject",
        Subtype: "Image",
        Width: width,
        Height: height,
        BitsPerComponent: 8,
        ColorSpace: comps === 1 ? "DeviceGray" : comps === 4 ? "DeviceCMYK" : "DeviceRGB",
        Filter: "DCTDecode",
        Length: jpeg.length,
      }),
      jpeg,
    );
  }
  let raw: Uint8Array;
  let colors = 1;
  let bpc = 8;
  if (encoding === "bilevel") {
    raw = toBilevel(img);
    bpc = 1;
  } else if (encoding === "flate-gray") raw = toGray(img);
  else {
    raw = toRgb(img);
    colors = 3;
  }
  const rowLen = Math.ceil((width * colors * bpc) / 8);
  const filtered = pngUpRows(raw, rowLen, height);
  const compressed = zlibSync(filtered, { level: 9 });
  return PDFRawStream.of(
    context.obj({
      Type: "XObject",
      Subtype: "Image",
      Width: width,
      Height: height,
      BitsPerComponent: bpc,
      ColorSpace: colors === 1 ? "DeviceGray" : "DeviceRGB",
      Filter: "FlateDecode",
      DecodeParms: { Predictor: 15, Colors: colors, BitsPerComponent: bpc, Columns: width },
      Length: compressed.length,
    }),
    compressed,
  );
}

