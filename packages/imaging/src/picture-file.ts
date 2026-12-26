/**
 * What a picture file says about itself at its start: its kind, its size, whether it lies on its side. Nothing is
 * decoded: a page has to know that a photo has 48 megapixels before opening it takes 200 MB, and that a photo it
 * can't open is an iPhone's HEIC, to be able to say what to do about it.
 */

export type PictureKind = "jpeg" | "png" | "webp" | "gif" | "bmp" | "tiff" | "heic" | "avif";

export interface PictureFile {
  kind: PictureKind;
  /** As it is shown, upright. 0: the start of the file doesn't tell. */
  width: number;
  height: number;
}

/** How much of the file `pictureFile` wants to see: what phones write before the size (a small copy, colour profiles) fits in. */
export const PICTURE_HEAD = 512 * 1024;

const text = (b: Uint8Array, at: number, n: number): string => String.fromCharCode(...b.subarray(at, at + n));
const be16 = (b: Uint8Array, at: number): number => ((b[at] ?? 0) << 8) | (b[at + 1] ?? 0);
const be32 = (b: Uint8Array, at: number): number => be16(b, at) * 65536 + be16(b, at + 2);
const le16 = (b: Uint8Array, at: number): number => (b[at] ?? 0) | ((b[at + 1] ?? 0) << 8);
const le24 = (b: Uint8Array, at: number): number => le16(b, at) | ((b[at + 2] ?? 0) << 16);

/** `head`: the first `PICTURE_HEAD` bytes of the file, or all of it. Null: no kind of picture a browser has ever opened. */
export function pictureFile(head: Uint8Array): PictureFile | null {
  const b = head;
  if (b[0] === 0xff && b[1] === 0xd8) return jpeg(b);
  if (be32(b, 0) === 0x89504e47) return { kind: "png", width: be32(b, 16), height: be32(b, 20) };
  if (text(b, 0, 4) === "RIFF" && text(b, 8, 4) === "WEBP") return webp(b);
  if (text(b, 0, 4) === "GIF8") return { kind: "gif", width: le16(b, 6), height: le16(b, 8) };
  if (text(b, 4, 4) === "ftyp") return heif(b);
  if (text(b, 0, 2) === "BM") return { kind: "bmp", width: le16(b, 18), height: le16(b, 22) };
  if (text(b, 0, 4) === "II*\0" || text(b, 0, 4) === "MM\0*") return { kind: "tiff", width: 0, height: 0 };
  return null;
}

function jpeg(b: Uint8Array): PictureFile {
  let turned = false;
  for (let at = 2; at + 9 <= b.length; ) {
    if (b[at] !== 0xff) break;
    const mark = b[at + 1]!;
    if (mark === 0xff) {
      at++;
      continue;
    }
    if (mark === 0xda || mark === 0xd9) break;
    if (mark === 0xe1 && text(b, at + 4, 4) === "Exif") turned = orientation(b, at + 10, Math.min(b.length, at + 2 + be16(b, at + 2))) >= 5;
    // Every "start of frame" there is; C4, C8 and CC in between are something else.
    if (mark >= 0xc0 && mark <= 0xcf && mark !== 0xc4 && mark !== 0xc8 && mark !== 0xcc) {
      const [h, w] = [be16(b, at + 5), be16(b, at + 7)];
      return turned ? { kind: "jpeg", width: h, height: w } : { kind: "jpeg", width: w, height: h };
    }
    at += 2 + Math.max(2, be16(b, at + 2));
  }
  return { kind: "jpeg", width: 0, height: 0 };
}

/** The EXIF orientation, 1 to 8, in the TIFF block at `at`. */
function orientation(b: Uint8Array, at: number, end: number): number {
  const little = text(b, at, 2) === "II";
  const u16 = (o: number) => (little ? le16(b, o) : be16(b, o));
  const u32 = (o: number) => (little ? le16(b, o) + le16(b, o + 2) * 65536 : be32(b, o));
  const list = at + u32(at + 4);
  if (list + 2 > end) return 1;
  for (let i = 0, n = u16(list); i < n; i++) {
    const entry = list + 2 + i * 12;
    if (entry + 12 > end) break;
    if (u16(entry) === 0x0112) return u16(entry + 8);
  }
  return 1;
}

function webp(b: Uint8Array): PictureFile {
  const kind = text(b, 12, 4);
  if (kind === "VP8X") return { kind: "webp", width: le24(b, 24) + 1, height: le24(b, 27) + 1 };
  if (kind === "VP8 ") return { kind: "webp", width: le16(b, 26) & 0x3fff, height: le16(b, 28) & 0x3fff };
  if (kind === "VP8L") {
    const bits = le24(b, 21) + (b[24] ?? 0) * 0x1000000;
    return { kind: "webp", width: (bits % 16384) + 1, height: (Math.floor(bits / 16384) % 16384) + 1 };
  }
  return { kind: "webp", width: 0, height: 0 };
}

/** HEIC and AVIF are the same box of boxes; the first one names the kind, "ispe" boxes give the sizes of the picture, its tiles and its small copy. */
function heif(b: Uint8Array): PictureFile | null {
  const brands = text(b, 8, Math.min(64, Math.max(0, be32(b, 0) - 8)));
  const kind = /avi[fs]/.test(brands) ? "avif" : /hei[cxms]|hev[cxms]|mif1|msf1/.test(brands) ? "heic" : null;
  if (!kind) return null;
  let [width, height] = [0, 0];
  // The boxes that tell stand in front of the pixels ("mdat").
  const end = Math.min(b.length, 64 * 1024) - 16;
  for (let i = 8; i < end; i++) {
    if (b[i] !== 0x69 || text(b, i, 4) !== "ispe") continue;
    const [w, h] = [be32(b, i + 8), be32(b, i + 12)];
    if (w * h > width * height && w < 65536 && h < 65536) [width, height] = [w, h];
  }
  return { kind, width, height };
}
