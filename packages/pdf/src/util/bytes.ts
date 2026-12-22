/** Small, allocation-conscious byte helpers (browser + Node, no Buffer). */

export function concatBytes(chunks: readonly Uint8Array[]): Uint8Array<ArrayBuffer> {
  let total = 0;
  for (const c of chunks) total += c.length;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.length;
  }
  return out;
}

/** Latin-1 / ASCII string → bytes (each char code & 0xff). */
export function latin1Bytes(s: string): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i) & 0xff;
  return out;
}

/** Bytes → Latin-1 string (chunked to avoid call-stack limits). */
export function bytesToLatin1(b: Uint8Array, start = 0, end = b.length): string {
  let s = "";
  const CHUNK = 0x8000;
  for (let i = start; i < end; i += CHUNK) {
    s += String.fromCharCode(...b.subarray(i, Math.min(end, i + CHUNK)));
  }
  return s;
}

const utf8Encoder = new TextEncoder();
const utf8Decoder = new TextDecoder("utf-8", { fatal: false });

export function utf8Bytes(s: string): Uint8Array<ArrayBuffer> {
  return utf8Encoder.encode(s) as Uint8Array<ArrayBuffer>;
}

export function utf8String(b: Uint8Array): string {
  return utf8Decoder.decode(b);
}

export function hex4(n: number): string {
  return n.toString(16).toUpperCase().padStart(4, "0");
}

export function startsWithBytes(hay: Uint8Array, prefix: readonly number[], at = 0): boolean {
  if (hay.length < at + prefix.length) return false;
  for (let i = 0; i < prefix.length; i++) if (hay[at + i] !== prefix[i]) return false;
  return true;
}

/** Index of `needle` in `hay` (naive; used on small needles in tests and sniffing). */
export function indexOfBytes(hay: Uint8Array, needle: Uint8Array, from = 0): number {
  if (needle.length === 0) return from;
  const first = needle[0];
  outer: for (let i = from; i <= hay.length - needle.length; i++) {
    if (hay[i] !== first) continue;
    for (let j = 1; j < needle.length; j++) if (hay[i + j] !== needle[j]) continue outer;
    return i;
  }
  return -1;
}

/** A copy backed by a fresh ArrayBuffer (safe to transfer, satisfies BufferSource typing). */
export function copyBytes(b: Uint8Array): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(b.length);
  out.set(b);
  return out;
}

export function isPdfHeader(b: Uint8Array): boolean {
  // "%PDF-" may be preceded by junk (up to 1 KB) in real-world files.
  const limit = Math.min(b.length - 5, 1024);
  for (let i = 0; i <= limit; i++) {
    if (b[i] === 0x25 && b[i + 1] === 0x50 && b[i + 2] === 0x44 && b[i + 3] === 0x46 && b[i + 4] === 0x2d) return true;
  }
  return false;
}
