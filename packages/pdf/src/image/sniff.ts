/**
 * Header parsing for the image formats we embed (JPEG, PNG) — dimensions, color, EXIF orientation,
 * DPI — without decoding pixels.
 */
import { concatBytes } from "../util/bytes.ts";

export interface JpegInfo {
  width: number;
  height: number;
  components: number;
  /** EXIF orientation 1..8 (1 = upright). */
  orientation: number;
  dpi?: number;
}

export interface PngInfo {
  width: number;
  height: number;
  bitDepth: number;
  /** 0 gray, 2 RGB, 3 palette, 4 gray+alpha, 6 RGBA */
  colorType: number;
  interlaced: boolean;
  palette?: Uint8Array;
  hasTransparency: boolean;
  /** Concatenated IDAT data (a zlib stream with PNG row filters). */
  idat: Uint8Array;
  dpi?: number;
}

export function sniffMime(bytes: Uint8Array): "image/jpeg" | "image/png" | null {
  if (bytes[0] === 0xff && bytes[1] === 0xd8) return "image/jpeg";
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return "image/png";
  return null;
}

function readExifOrientation(b: Uint8Array, start: number, end: number): number {
  // "Exif\0\0" then TIFF header
  if (end - start < 14) return 1;
  const tiff = start + 6;
  const little = b[tiff] === 0x49;
  const view = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const u16 = (o: number) => (o + 2 <= end ? view.getUint16(o, little) : 0);
  const u32 = (o: number) => (o + 4 <= end ? view.getUint32(o, little) : 0);
  const ifd0 = tiff + u32(tiff + 4);
  const count = u16(ifd0);
  for (let i = 0; i < count; i++) {
    const entry = ifd0 + 2 + i * 12;
    if (entry + 12 > end) break;
    if (u16(entry) === 0x0112) {
      const v = u16(entry + 8);
      return v >= 1 && v <= 8 ? v : 1;
    }
  }
  return 1;
}

export function parseJpeg(b: Uint8Array): JpegInfo | null {
  if (b[0] !== 0xff || b[1] !== 0xd8) return null;
  let pos = 2;
  let orientation = 1;
  let dpi: number | undefined;
  while (pos + 4 <= b.length) {
    if (b[pos] !== 0xff) {
      pos++;
      continue;
    }
    const marker = b[pos + 1]!;
    if (marker === 0xff) {
      pos++;
      continue;
    }
    if (marker === 0xd8 || (marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) {
      pos += 2;
      continue;
    }
    const len = (b[pos + 2]! << 8) | b[pos + 3]!;
    const segStart = pos + 4;
    const segEnd = Math.min(b.length, pos + 2 + len);
    if (marker === 0xe0 && segEnd - segStart >= 12 && b[segStart] === 0x4a && b[segStart + 1] === 0x46) {
      // JFIF: units at +7, Xdensity at +8
      const units = b[segStart + 7];
      const xd = (b[segStart + 8]! << 8) | b[segStart + 9]!;
      if (xd > 0 && units === 1) dpi = xd;
      else if (xd > 0 && units === 2) dpi = xd * 2.54;
    } else if (marker === 0xe1 && says(b, segStart, "Exif")) {
      // Not the other kind of this segment (XMP), which phones write after it.
      orientation = readExifOrientation(b, segStart, segEnd);
    } else if (
      (marker >= 0xc0 && marker <= 0xc3) ||
      (marker >= 0xc5 && marker <= 0xc7) ||
      (marker >= 0xc9 && marker <= 0xcb) ||
      (marker >= 0xcd && marker <= 0xcf)
    ) {
      const height = (b[segStart + 1]! << 8) | b[segStart + 2]!;
      const width = (b[segStart + 3]! << 8) | b[segStart + 4]!;
      const components = b[segStart + 5]!;
      if (!width || !height) return null;
      return { width, height, components, orientation, ...(dpi ? { dpi } : {}) };
    } else if (marker === 0xda || marker === 0xd9) {
      break;
    }
    pos = pos + 2 + len;
  }
  return null;
}

const says = (b: Uint8Array, at: number, s: string): boolean => {
  for (let i = 0; i < s.length; i++) if (b[at + i] !== s.charCodeAt(i)) return false;
  return true;
};

/** Where the picture of a JPEG file ends that has its first scan at `at`: what follows is another file. */
function endOfPicture(b: Uint8Array, at: number): number {
  let pos = at;
  while (pos + 4 <= b.length) {
    // A scan, or a table between two scans: the length stands behind the marker.
    pos += 2 + ((b[pos + 2]! << 8) | b[pos + 3]!);
    // Then pixels, in which 0xFF is followed by 0, or by a mark to start again.
    for (;;) {
      pos = b.indexOf(0xff, pos);
      const next = pos < 0 ? undefined : b[pos + 1];
      if (next === undefined) return b.length;
      if (next === 0xd9) return pos + 2;
      if (next === 0xff) pos++;
      else if (next === 0 || (next >= 0xd0 && next <= 0xd7)) pos += 2;
      else break;
    }
  }
  return b.length;
}

/**
 * What of a JPEG file goes into a document that is passed on. A photo says more than it shows: where
 * and when it was taken and by whose phone, a small picture from before it was cut, a second picture
 * or a film behind it. Only what the pixels need goes along, untouched: `lead`, then the bytes of the
 * file from `from` to `to`. `head`: the start of the file of `size` bytes, or all of it; what hangs on
 * behind the picture is only seen in the latter case.
 */
export function bareJpeg(head: Uint8Array, size = head.length): { lead: Uint8Array; from: number; to: number } {
  const kept: Uint8Array[] = [head.subarray(0, 2)];
  let whole = true;
  let pos = 2;
  let to = size;
  while (pos + 4 <= head.length) {
    const marker = head[pos + 1]!;
    if (head[pos] !== 0xff || marker === 0xff) {
      // Bytes that only fill up.
      whole = false;
      pos++;
      continue;
    }
    if (marker === 0xd9) break;
    if (marker === 0xda) {
      if (head.length === size) to = endOfPicture(head, pos);
      break;
    }
    const end = pos + 2 + ((head[pos + 2]! << 8) | head[pos + 3]!);
    const data = pos + 4;
    const app = marker >= 0xe0 && marker <= 0xef;
    // Too little is known to tell what it is.
    if (app && end > head.length && data + 12 > head.length) break;
    const jfif = marker === 0xe0 && says(head, data, "JFIF\0");
    // The colour profile, and Adobe's note on how the colours were mixed: without them it looks different.
    const needed = jfif || (marker === 0xe2 && says(head, data, "ICC_PROFILE\0")) || (marker === 0xee && says(head, data, "Adobe"));
    if ((app && !needed) || marker === 0xfe) whole = false;
    else if (end > head.length) break;
    else if (jfif && end - pos > 18) {
      // The density, then the size of a small picture: none.
      kept.push(new Uint8Array([0xff, 0xe0, 0, 16, ...head.subarray(data, data + 12), 0, 0]));
      whole = false;
    } else kept.push(head.subarray(pos, end));
    pos = end;
  }
  if (whole || pos > to) return { lead: new Uint8Array(0), from: 0, to };
  return { lead: concatBytes(kept), from: pos, to };
}

/** `bareJpeg` as a file of its own; the given bytes when nothing had to go. */
export function onlyPicture(jpeg: Uint8Array): Uint8Array {
  const { lead, from, to } = bareJpeg(jpeg);
  return lead.length > 0 ? concatBytes([lead, jpeg.subarray(from, to)]) : jpeg.subarray(0, to);
}

export function parsePng(b: Uint8Array): PngInfo | null {
  if (!(b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47)) return null;
  const view = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let pos = 8;
  let width = 0, height = 0, bitDepth = 0, colorType = 0, interlaced = false;
  let palette: Uint8Array | undefined;
  let hasTransparency = false;
  let dpi: number | undefined;
  const idat: Uint8Array[] = [];
  while (pos + 8 <= b.length) {
    const len = view.getUint32(pos);
    const type = String.fromCharCode(b[pos + 4]!, b[pos + 5]!, b[pos + 6]!, b[pos + 7]!);
    const data = b.subarray(pos + 8, Math.min(b.length, pos + 8 + len));
    if (type === "IHDR" && data.length >= 13) {
      width = view.getUint32(pos + 8);
      height = view.getUint32(pos + 12);
      bitDepth = data[8]!;
      colorType = data[9]!;
      interlaced = data[12] === 1;
    } else if (type === "PLTE") palette = data;
    else if (type === "tRNS") hasTransparency = true;
    else if (type === "pHYs" && data.length >= 9) {
      const ppu = view.getUint32(pos + 8);
      if (data[8] === 1 && ppu > 0) dpi = ppu * 0.0254;
    } else if (type === "IDAT") idat.push(data);
    else if (type === "IEND") break;
    pos += 12 + len;
  }
  if (!width || !height) return null;
  if (colorType === 4 || colorType === 6) hasTransparency = true;
  return {
    width,
    height,
    bitDepth,
    colorType,
    interlaced,
    ...(palette ? { palette } : {}),
    hasTransparency,
    idat: concatBytes(idat),
    ...(dpi ? { dpi: Math.round(dpi) } : {}),
  };
}

/**
 * Matrix placing an image whose stored pixels have EXIF `orientation` so it appears upright in a
 * w×h (displayed) rectangle at (x, y). Image space is the unit square (PDF convention).
 */
export function orientedImageMatrix(orientation: number, x: number, y: number, w: number, h: number): [number, number, number, number, number, number] {
  switch (orientation) {
    case 2: return [-w, 0, 0, h, x + w, y]; // mirror horizontal
    case 3: return [-w, 0, 0, -h, x + w, y + h]; // rotate 180
    case 4: return [w, 0, 0, -h, x, y + h]; // mirror vertical
    case 5: return [0, -h, -w, 0, x + w, y + h]; // transpose
    case 6: return [0, -h, w, 0, x, y + h]; // rotate 90 CW
    case 7: return [0, h, w, 0, x, y]; // transverse
    case 8: return [0, h, -w, 0, x + w, y]; // rotate 270 CW
    default: return [w, 0, 0, h, x, y];
  }
}

/** Whether the orientation swaps width/height. */
export function orientationSwaps(orientation: number): boolean {
  return orientation >= 5 && orientation <= 8;
}
