/** Perceptual duplicate detection (§8.3 step 8). */
import type { RgbaImage } from "./types.ts";
import { native } from "./internal/native.ts";
import { fastDownscale, resamplePlane } from "./internal/resample.ts";
import { assertImage, lumaPlane } from "./internal/util.ts";

const HEX = "0123456789abcdef";

/**
 * 64-bit difference hash (16 hex chars) for duplicate photos: luma area-averaged to 9×8, each
 * bit = "right neighbor brighter than left", rows top to bottom, most significant bit first.
 */
export function differenceHash(img: RgbaImage): string {
  assertImage(img, "differenceHash");
  const done = native()?.hash(img);
  if (done) return done;
  const { image: small } = fastDownscale(img, 256);
  const lum = lumaPlane(small);
  const p = resamplePlane(lum, small.width, small.height, 9, 8);
  let out = "";
  for (let y = 0; y < 8; y++) {
    let nibble = 0;
    for (let x = 0; x < 8; x++) {
      nibble = (nibble << 1) | (p[y * 9 + x + 1] > p[y * 9 + x] ? 1 : 0);
      if ((x & 3) === 3) {
        out += HEX[nibble];
        nibble = 0;
      }
    }
  }
  return out;
}

/** Number of differing bits between two equal-length hex hashes (0 = identical). */
export function hammingDistance(a: string, b: string): number {
  if (a.length !== b.length) throw new RangeError("@freedomscan/imaging: hammingDistance: length mismatch");
  let d = 0;
  for (let i = 0; i < a.length; i++) {
    let x = parseInt(a[i], 16) ^ parseInt(b[i], 16);
    while (x) {
      d += x & 1;
      x >>= 1;
    }
  }
  return d;
}
