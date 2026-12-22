/** Small deterministic non-cryptographic hashes (FNV-1a) usable on every JS engine. */
import { utf8Bytes } from "./text.ts";

/** FNV-1a 32-bit over the UTF-8 bytes of `s`. */
export function fnv1a32(s: string): number {
  let h = 0x811c9dc5;
  for (const b of utf8Bytes(s)) {
    h ^= b;
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

/** FNV-1a 64-bit over the UTF-8 bytes of `s`, as [high 32 bits, low 32 bits]. */
export function fnv1a64(s: string): [number, number] {
  let hi = 0xcbf29ce4;
  let lo = 0x84222325;
  for (const b of utf8Bytes(s)) {
    lo = (lo ^ b) >>> 0;
    // (hi:lo) * 0x100000001b3 mod 2^64 = (hi:lo) * 0x1b3 + ((hi:lo) << 40)
    const loMul = lo * 0x1b3;
    const carry = Math.floor(loMul / 4294967296);
    const newHi = (hi * 0x1b3 + carry + ((lo << 8) >>> 0)) % 4294967296;
    lo = loMul >>> 0;
    hi = newHi >>> 0;
  }
  return [hi >>> 0, lo >>> 0];
}

export function hex32(n: number): string {
  return (n >>> 0).toString(16).padStart(8, "0");
}
