/**
 * Image XObjects ⇄ RGBA rasters, for compression and redaction.
 * Supports what scanners and our own writer produce: DCT (JPEG, via the injected codec),
 * Flate/LZW/RunLength/ASCII* with PNG/TIFF predictors at 1/2/4/8/16 bits per component in
 * Gray/RGB/CMYK/Indexed (+ ICCBased/Cal* by component count).
 */
import {
  PDFArray,
  PDFBool,
  PDFDict,
  PDFHexString,
  PDFName,
  PDFNumber,
  PDFRawStream,
  PDFStream,
  PDFString,
  decodePDFRawStream,
  type PDFContext,
  type PDFDocument,
  type PDFRef,
} from "@cantoo/pdf-lib";
import type { ImageCodec, ImageInput, RasterImage } from "../types.ts";
import { PdfError } from "../errors.ts";
import { orientationSwaps, parseJpeg, parsePng, sniffMime } from "./sniff.ts";
import { toBilevel, toGray, toRgb } from "./raster.ts";

export type ImageEncoding = "jpeg" | "flate-gray" | "flate-rgb" | "bilevel";

export interface ImageXObjectInfo {
  width: number;
  height: number;
  bitsPerComponent: number;
  filters: string[];
  colorComponents: number;
  imageMask: boolean;
  hasSMask: boolean;
  /** Encoded size of the stream contents. */
  byteLength: number;
}

function filterNames(dict: PDFDict): string[] {
  const f = dict.lookup(PDFName.of("Filter"));
  if (f instanceof PDFName) return [f.decodeText()];
  if (f instanceof PDFArray) {
    const out: string[] = [];
    for (let i = 0; i < f.size(); i++) {
      const n = f.lookup(i);
      if (n instanceof PDFName) out.push(n.decodeText());
    }
    return out;
  }
  return [];
}

function numberOf(dict: PDFDict, key: string, d: number): number {
  const v = dict.lookup(PDFName.of(key));
  return v instanceof PDFNumber ? v.asNumber() : d;
}

interface ColorSpaceInfo {
  kind: "gray" | "rgb" | "cmyk" | "indexed" | "lab" | "unknown";
  components: number;
  base?: ColorSpaceInfo;
  hival?: number;
  lookup?: Uint8Array;
}

function colorSpaceInfo(cs: unknown, depth = 0): ColorSpaceInfo {
  if (depth > 4) return { kind: "unknown", components: 0 };
  if (cs instanceof PDFName) {
    const n = cs.decodeText();
    if (n === "DeviceGray" || n === "CalGray" || n === "G") return { kind: "gray", components: 1 };
    if (n === "DeviceRGB" || n === "CalRGB" || n === "RGB") return { kind: "rgb", components: 3 };
    if (n === "DeviceCMYK" || n === "CMYK") return { kind: "cmyk", components: 4 };
    return { kind: "unknown", components: 0 };
  }
  if (cs instanceof PDFArray && cs.size() > 0) {
    const head = cs.lookup(0);
    const name = head instanceof PDFName ? head.decodeText() : "";
    if (name === "ICCBased") {
      const s = cs.lookup(1);
      const n = s instanceof PDFStream ? numberOf(s.dict, "N", 3) : 3;
      return n === 1 ? { kind: "gray", components: 1 } : n === 4 ? { kind: "cmyk", components: 4 } : { kind: "rgb", components: 3 };
    }
    if (name === "CalGray") return { kind: "gray", components: 1 };
    if (name === "CalRGB") return { kind: "rgb", components: 3 };
    if (name === "Lab") return { kind: "lab", components: 3 };
    if (name === "Indexed" || name === "I") {
      const base = colorSpaceInfo(cs.lookup(1), depth + 1);
      const hivalObj = cs.lookup(2);
      const hival = hivalObj instanceof PDFNumber ? hivalObj.asNumber() : 255;
      const lk = cs.lookup(3);
      let lookup: Uint8Array | undefined;
      if (lk instanceof PDFHexString || lk instanceof PDFString) lookup = lk.asBytes();
      else if (lk instanceof PDFRawStream) lookup = decodePDFRawStream(lk).decode();
      return { kind: "indexed", components: 1, base, hival, ...(lookup ? { lookup } : {}) };
    }
    if (name === "DeviceN" || name === "Separation") return { kind: "unknown", components: 0 };
  }
  return { kind: "unknown", components: 0 };
}

export function imageInfo(stream: PDFStream): ImageXObjectInfo {
  const d = stream.dict;
  const cs = colorSpaceInfo(d.lookup(PDFName.of("ColorSpace")));
  const mask = d.lookup(PDFName.of("ImageMask"));
  return {
    width: numberOf(d, "Width", 0),
    height: numberOf(d, "Height", 0),
    bitsPerComponent: numberOf(d, "BitsPerComponent", mask instanceof PDFBool && mask.asBoolean() ? 1 : 8),
    filters: filterNames(d),
    colorComponents: cs.components,
    imageMask: mask instanceof PDFBool && mask.asBoolean(),
    hasSMask: d.has(PDFName.of("SMask")) || d.has(PDFName.of("Mask")),
    byteLength: stream instanceof PDFRawStream ? stream.contents.length : stream.getContentsSize(),
  };
}

function undoPredictor(data: Uint8Array, params: PDFDict | undefined, columns: number, colors: number, bpc: number): Uint8Array {
  if (!params) return data;
  const predictor = numberOf(params, "Predictor", 1);
  if (predictor <= 1) return data;
  const cols = numberOf(params, "Columns", columns);
  const cl = numberOf(params, "Colors", colors);
  const bits = numberOf(params, "BitsPerComponent", bpc);
  const bpp = Math.max(1, Math.ceil((cl * bits) / 8));
  const rowLen = Math.ceil((cols * cl * bits) / 8);
  if (predictor === 2) {
    // TIFF predictor (8-bit only, the common case)
    if (bits !== 8) return data;
    const out = new Uint8Array(data);
    for (let r = 0; r * rowLen < out.length; r++) {
      for (let i = bpp; i < rowLen; i++) {
        const o = r * rowLen + i;
        if (o < out.length) out[o] = (out[o]! + out[o - bpp]!) & 0xff;
      }
    }
    return out;
  }
  // PNG predictors: each row prefixed with a filter-type byte.
  const rows = Math.floor(data.length / (rowLen + 1));
  const out = new Uint8Array(rows * rowLen);
  const prev = new Uint8Array(rowLen);
  for (let r = 0; r < rows; r++) {
    const type = data[r * (rowLen + 1)]!;
    const src = data.subarray(r * (rowLen + 1) + 1, (r + 1) * (rowLen + 1));
    const cur = out.subarray(r * rowLen, (r + 1) * rowLen);
    for (let i = 0; i < rowLen; i++) {
      const left = i >= bpp ? cur[i - bpp]! : 0;
      const up = prev[i]!;
      const upLeft = i >= bpp ? prev[i - bpp]! : 0;
      const x = src[i]!;
      let v: number;
      switch (type) {
        case 1: v = x + left; break;
        case 2: v = x + up; break;
        case 3: v = x + ((left + up) >> 1); break;
        case 4: {
          const p = left + up - upLeft;
          const pa = Math.abs(p - left), pb = Math.abs(p - up), pc = Math.abs(p - upLeft);
          v = x + (pa <= pb && pa <= pc ? left : pb <= pc ? up : upLeft);
          break;
        }
        default: v = x;
      }
      cur[i] = v & 0xff;
    }
    prev.set(cur);
  }
  return out;
}

function readSamples(data: Uint8Array, width: number, height: number, comps: number, bpc: number): Uint8Array {
  // Returns 8-bit samples (comps per pixel).
  const out = new Uint8Array(width * height * comps);
  const rowBits = width * comps * bpc;
  const rowBytes = Math.ceil(rowBits / 8);
  const max = (1 << bpc) - 1;
  for (let y = 0; y < height; y++) {
    const row = y * rowBytes;
    for (let i = 0; i < width * comps; i++) {
      let v: number;
      if (bpc === 8) v = data[row + i] ?? 0;
      else if (bpc === 16) v = data[row + i * 2] ?? 0;
      else {
        const bit = i * bpc;
        const byte = data[row + (bit >> 3)] ?? 0;
        const shift = 8 - bpc - (bit & 7);
        v = Math.round((((byte >> shift) & max) * 255) / max);
      }
      out[y * width * comps + i] = v;
    }
  }
  return out;
}

function readIndices(data: Uint8Array, width: number, height: number, bpc: number): Uint8Array {
  const out = new Uint8Array(width * height);
  const rowBytes = Math.ceil((width * bpc) / 8);
  const max = (1 << bpc) - 1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let v: number;
      if (bpc === 8) v = data[y * rowBytes + x] ?? 0;
      else {
        const bit = x * bpc;
        const byte = data[y * rowBytes + (bit >> 3)] ?? 0;
        v = (byte >> (8 - bpc - (bit & 7))) & max;
      }
      out[y * width + x] = v;
    }
  }
  return out;
}

function cmykToRgb(c: number, m: number, y: number, k: number): [number, number, number] {
  return [255 - Math.min(255, c + k), 255 - Math.min(255, m + k), 255 - Math.min(255, y + k)];
}

export interface DecodedImage {
  raster: RasterImage;
  /** How the image was stored — redaction re-encodes the same way. */
  encoding: ImageEncoding;
}

/**
 * Decode an image XObject to RGBA. Returns null for images we cannot or should not touch
 * (stencil masks, JBIG2/CCITT/JPX, DeviceN, …).
 */
export async function decodeImageXObject(stream: PDFStream, codec: ImageCodec | undefined): Promise<DecodedImage | null> {
  if (!(stream instanceof PDFRawStream)) return null;
  const info = imageInfo(stream);
  if (info.imageMask || !info.width || !info.height) return null;
  const d = stream.dict;
  const filters = info.filters;
  const last = filters[filters.length - 1];
  if (last === "DCTDecode" || last === "DCT") {
    if (filters.length !== 1 || !codec) return null;
    if (stream.transform) return null; // still encrypted
    const raster = await codec.decode(stream.contents, "image/jpeg");
    return { raster, encoding: "jpeg" };
  }
  if (filters.some((f) => !["FlateDecode", "Fl", "LZWDecode", "LZW", "ASCII85Decode", "A85", "ASCIIHexDecode", "AHx", "RunLengthDecode", "RL"].includes(f))) {
    return null; // JBIG2, CCITT, JPX, Crypt …
  }
  let data: Uint8Array;
  try {
    data = decodePDFRawStream(stream).decode();
  } catch {
    return null;
  }
  const cs = colorSpaceInfo(d.lookup(PDFName.of("ColorSpace")));
  if (cs.kind === "unknown" || cs.kind === "lab") return null;
  const bpc = info.bitsPerComponent;
  if (![1, 2, 4, 8, 16].includes(bpc)) return null;
  const parmsObj = d.lookup(PDFName.of("DecodeParms"));
  const parms = parmsObj instanceof PDFDict ? parmsObj : parmsObj instanceof PDFArray ? parmsObj.lookupMaybe(parmsObj.size() - 1, PDFDict) : undefined;
  const comps = cs.kind === "indexed" ? 1 : cs.components;
  data = undoPredictor(data, parms, info.width, comps, bpc);

  const { width, height } = info;
  const rgba = new Uint8ClampedArray(width * height * 4);
  const decodeArr = d.lookup(PDFName.of("Decode"));
  const inverted =
    decodeArr instanceof PDFArray && decodeArr.size() >= 2 && (decodeArr.lookup(0) as PDFNumber | undefined)?.asNumber?.() === 1 && (decodeArr.lookup(1) as PDFNumber | undefined)?.asNumber?.() === 0;

  if (cs.kind === "indexed") {
    const idx = readIndices(data, width, height, bpc);
    const base = cs.base ?? { kind: "rgb", components: 3 };
    const lookup = cs.lookup ?? new Uint8Array(0);
    const bc = base.components || 3;
    for (let i = 0; i < idx.length; i++) {
      const o = idx[i]! * bc;
      let r: number, g: number, b: number;
      if (base.kind === "gray") r = g = b = lookup[o] ?? 0;
      else if (base.kind === "cmyk") [r, g, b] = cmykToRgb(lookup[o] ?? 0, lookup[o + 1] ?? 0, lookup[o + 2] ?? 0, lookup[o + 3] ?? 0);
      else [r, g, b] = [lookup[o] ?? 0, lookup[o + 1] ?? 0, lookup[o + 2] ?? 0];
      rgba[i * 4] = r;
      rgba[i * 4 + 1] = g;
      rgba[i * 4 + 2] = b;
      rgba[i * 4 + 3] = 255;
    }
    return { raster: { width, height, data: rgba }, encoding: "flate-rgb" };
  }

  const samples = readSamples(data, width, height, cs.components, bpc);
  for (let p = 0; p < width * height; p++) {
    let r: number, g: number, b: number;
    if (cs.kind === "gray") {
      r = g = b = inverted ? 255 - samples[p]! : samples[p]!;
    } else if (cs.kind === "rgb") {
      r = samples[p * 3]!;
      g = samples[p * 3 + 1]!;
      b = samples[p * 3 + 2]!;
    } else {
      [r, g, b] = cmykToRgb(samples[p * 4]!, samples[p * 4 + 1]!, samples[p * 4 + 2]!, samples[p * 4 + 3]!);
    }
    rgba[p * 4] = r;
    rgba[p * 4 + 1] = g;
    rgba[p * 4 + 2] = b;
    rgba[p * 4 + 3] = 255;
  }
  const encoding: ImageEncoding = cs.kind === "gray" ? (bpc === 1 ? "bilevel" : "flate-gray") : "flate-rgb";
  return { raster: { width, height, data: rgba }, encoding };
}

/** Rows prefixed with PNG "Up" filter bytes (PDF Predictor 12) — compresses scans better. */
export interface EmbeddedImage {
  ref: PDFRef;
  /** Stored pixel size. */
  width: number;
  height: number;
  /** Size as displayed (after EXIF orientation). */
  displayWidth: number;
  displayHeight: number;
  orientation: number;
  /** DPI from the file header, if any. */
  fileDpi?: number;
}

/**
 * Embed a JPEG or PNG. PNGs without transparency are passed through without re-encoding
 * (IDAT → FlateDecode + PNG predictors), which keeps 1-bit and grayscale scans small.
 */
export async function embedImage(doc: PDFDocument, input: ImageInput): Promise<EmbeddedImage> {
  const bytes = input.bytes;
  if (!(bytes instanceof Uint8Array) || bytes.length === 0) throw new PdfError("unsupported_image", "Image bytes are empty");
  const sniffed = sniffMime(bytes);
  const mime = sniffed ?? input.mimeType;
  if (mime === "image/jpeg") {
    const info = parseJpeg(bytes);
    if (!info) throw new PdfError("unsupported_image", "Could not read the JPEG header (is the file a JPEG?)");
    const img = await doc.embedJpg(bytes);
    const swap = orientationSwaps(info.orientation);
    return {
      ref: img.ref,
      width: info.width,
      height: info.height,
      displayWidth: swap ? info.height : info.width,
      displayHeight: swap ? info.width : info.height,
      orientation: info.orientation,
      ...(info.dpi ? { fileDpi: info.dpi } : {}),
    };
  }
  if (mime === "image/png") {
    const png = parsePng(bytes);
    if (!png) throw new PdfError("unsupported_image", "Could not read the PNG header (is the file a PNG?)");
    const base = { width: png.width, height: png.height, displayWidth: png.width, displayHeight: png.height, orientation: 1, ...(png.dpi ? { fileDpi: png.dpi } : {}) };
    const passthrough = !png.interlaced && !png.hasTransparency && (png.colorType === 0 || png.colorType === 2 || (png.colorType === 3 && png.palette));
    if (passthrough) {
      const colors = png.colorType === 2 ? 3 : 1;
      const ctx = doc.context;
      let colorSpace: unknown = colors === 3 ? PDFName.of("DeviceRGB") : PDFName.of("DeviceGray");
      if (png.colorType === 3 && png.palette) {
        let hex = "";
        for (const b of png.palette) hex += b.toString(16).padStart(2, "0");
        colorSpace = ctx.obj([PDFName.of("Indexed"), PDFName.of("DeviceRGB"), png.palette.length / 3 - 1, PDFHexString.of(hex)]);
      }
      const dict = ctx.obj({
        Type: "XObject",
        Subtype: "Image",
        Width: png.width,
        Height: png.height,
        BitsPerComponent: png.bitDepth,
        Filter: "FlateDecode",
        DecodeParms: { Predictor: 15, Colors: colors, BitsPerComponent: png.bitDepth, Columns: png.width },
        Length: png.idat.length,
      });
      dict.set(PDFName.of("ColorSpace"), colorSpace as PDFName);
      const ref = ctx.register(PDFRawStream.of(dict, png.idat));
      return { ref, ...base };
    }
    const img = await doc.embedPng(bytes);
    return { ref: img.ref, ...base };
  }
  throw new PdfError("unsupported_image", `Unsupported image type ${String(input.mimeType)}; use JPEG or PNG (convert HEIC/WebP with the image codec first)`);
}
