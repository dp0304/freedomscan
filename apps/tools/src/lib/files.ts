/**
 * Pure file helpers (no DOM): output names, EXIF orientation, default paper size, quality search.
 */

/** "Lease scan.PDF" + ("compressed", "pdf") → "Lease scan-compressed.pdf". */
export function outputName(original: string, suffix: string, ext: string): string {
  const base = original.replace(/\.[^./\\]{1,5}$/, "").replace(/[\\/:*?"<>|\u0000-\u001f]+/g, "_").trim() || "document";
  const tail = suffix ? `-${suffix}` : "";
  return `${base}${tail}.${ext.replace(/^\./, "")}`;
}

/**
 * EXIF orientation (1–8) of a JPEG, or 1 when absent/unreadable. Photos from phones are usually
 * stored sideways with orientation 6/8; PDFs ignore EXIF, so such files must be re-encoded upright.
 */
export function jpegOrientation(bytes: Uint8Array): number {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return 1;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = 2;
  while (offset + 4 <= bytes.length) {
    if (bytes[offset] !== 0xff) return 1;
    const marker = bytes[offset + 1] as number;
    if (marker === 0xda || marker === 0xd9) return 1; // start of scan / end: no EXIF before the image data
    const length = view.getUint16(offset + 2);
    if (length < 2) return 1;
    if (marker === 0xe1 && offset + 4 + 6 <= bytes.length) {
      const start = offset + 4;
      const isExif =
        bytes[start] === 0x45 && bytes[start + 1] === 0x78 && bytes[start + 2] === 0x69 && bytes[start + 3] === 0x66;
      if (isExif) return readTiffOrientation(view, start + 6, Math.min(bytes.length, offset + 2 + length));
    }
    offset += 2 + length;
  }
  return 1;
}

function readTiffOrientation(view: DataView, tiff: number, end: number): number {
  if (tiff + 8 > end) return 1;
  const order = view.getUint16(tiff);
  const little = order === 0x4949;
  if (!little && order !== 0x4d4d) return 1;
  if (view.getUint16(tiff + 2, little) !== 42) return 1;
  const ifd = tiff + view.getUint32(tiff + 4, little);
  if (ifd + 2 > end) return 1;
  const count = view.getUint16(ifd, little);
  for (let i = 0; i < count; i++) {
    const entry = ifd + 2 + i * 12;
    if (entry + 12 > end) return 1;
    if (view.getUint16(entry, little) === 0x0112) {
      const value = view.getUint16(entry + 8, little);
      return value >= 1 && value <= 8 ? value : 1;
    }
  }
  return 1;
}

/** Countries that use US Letter (§4.2: "美國用 Letter"; also Canada, Mexico, the Philippines…). */
const LETTER_REGIONS = new Set(["US", "CA", "MX", "PH", "CL", "CO", "VE", "PR", "GT", "CR", "PA", "DO", "SV", "NI", "HN", "BZ"]);

/** Paper default from the browser's languages ("en-US" → Letter, else A4). */
export function defaultPaper(languages: readonly string[]): "A4" | "Letter" {
  for (const tag of languages) {
    try {
      const region = new Intl.Locale(tag).maximize().region;
      if (region) return LETTER_REGIONS.has(region) ? "Letter" : "A4";
    } catch {
      // ignore malformed tags
    }
  }
  return "A4";
}

/**
 * Find the highest JPEG quality whose output fits `[minBytes, maxBytes]` (binary search, ≤ 8 encodes).
 * Used for ID photos with a file-size rule (e.g. China ID photo upload limits, App. E).
 * Returns the best attempt even when the range can't be met (`fits: false`).
 */
export async function encodeWithinBytes(
  encode: (quality: number) => Promise<Uint8Array>,
  range: { minBytes?: number; maxBytes?: number },
  opts: { start?: number; floor?: number; steps?: number } = {},
): Promise<{ bytes: Uint8Array; quality: number; fits: boolean }> {
  const { minBytes = 0, maxBytes = Number.POSITIVE_INFINITY } = range;
  const fits = (n: number) => n >= minBytes && n <= maxBytes;
  const start = opts.start ?? 0.92;
  const first = { bytes: await encode(start), quality: start };
  if (fits(first.bytes.length)) return { ...first, fits: true };
  if (first.bytes.length < minBytes) {
    // Too small even at high quality: the best we can do is maximum quality.
    const max = { bytes: await encode(1), quality: 1 };
    return { ...max, fits: fits(max.bytes.length) };
  }
  // Too big: binary search for the highest quality that fits.
  let lo = opts.floor ?? 0.3;
  let hi = start;
  let best: { bytes: Uint8Array; quality: number } | null = null;
  let smallest = first;
  for (let i = 0; i < (opts.steps ?? 7); i++) {
    const quality = (lo + hi) / 2;
    const bytes = await encode(quality);
    if (bytes.length < smallest.bytes.length) smallest = { bytes, quality };
    if (bytes.length > maxBytes) hi = quality;
    else if (bytes.length < minBytes) lo = quality;
    else {
      best = { bytes, quality };
      lo = quality;
    }
  }
  if (best) return { ...best, fits: true };
  return { ...smallest, fits: fits(smallest.bytes.length) };
}
