/**
 * Hashing for sync: SHA-256 (content identity, SigV4), HMAC-SHA256 (SigV4), SHA-1 (OneDrive/Aliyun
 * content hashes), MD5 (Baidu block lists, Google/S3 checksums) and Dropbox's content_hash.
 *
 * WebCrypto (`crypto.subtle`) is used when available, or what the app hands in (`setNativeDigest`:
 * Hermes has no WebCrypto). Otherwise compact pure-JS implementations take over, as for MD5, which
 * WebCrypto does not offer.
 */
import { concatBytes, toArrayBuffer, toHex, utf8Encode } from "./bytes.ts";

type Subtle = {
  digest(alg: string, data: ArrayBuffer): Promise<ArrayBuffer>;
  importKey(...args: unknown[]): Promise<unknown>;
  sign(alg: string, key: unknown, data: ArrayBuffer): Promise<ArrayBuffer>;
};

function subtle(): Subtle | undefined {
  const c = (globalThis as { crypto?: { subtle?: Subtle } }).crypto;
  return c?.subtle;
}

const asBytes = (data: Uint8Array | string): Uint8Array => (typeof data === "string" ? utf8Encode(data) : data);

export type NativeDigest = (algorithm: "SHA-256" | "SHA-1" | "MD5", data: Uint8Array) => Promise<Uint8Array>;

let native: NativeDigest | null = null;
/**
 * The platform's own digests, for engines without WebCrypto. On Hermes the versions in JavaScript below manage
 * about one megabyte a second and hold up the screen for as long; `null` takes them back.
 */
export function setNativeDigest(digest: NativeDigest | null): void {
  native = digest;
}

/** The platform's digest, else WebCrypto's; null when there is neither, or it failed. */
async function platformDigest(algorithm: "SHA-256" | "SHA-1" | "MD5", bytes: Uint8Array): Promise<Uint8Array | null> {
  try {
    if (native) return await native(algorithm, bytes);
    const s = algorithm === "MD5" ? undefined : subtle();
    return s ? new Uint8Array(await s.digest(algorithm, toArrayBuffer(bytes))) : null;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Pure-JS cores
// ---------------------------------------------------------------------------
const rotr = (x: number, n: number) => (x >>> n) | (x << (32 - n));
const rotl = (x: number, n: number) => (x << n) | (x >>> (32 - n));

/** Merkle–Damgård padding: 0x80, zeros, 64-bit bit length (big- or little-endian). */
function pad(data: Uint8Array, littleEndian: boolean): Uint8Array {
  const len = data.length;
  const total = Math.ceil((len + 9) / 64) * 64;
  const out = new Uint8Array(total);
  out.set(data);
  out[len] = 0x80;
  const view = new DataView(out.buffer);
  const bitsLo = (len * 8) >>> 0;
  const bitsHi = Math.floor(len / 0x20000000) >>> 0;
  if (littleEndian) {
    view.setUint32(total - 8, bitsLo, true);
    view.setUint32(total - 4, bitsHi, true);
  } else {
    view.setUint32(total - 8, bitsHi, false);
    view.setUint32(total - 4, bitsLo, false);
  }
  return out;
}

const K256 = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98,
  0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786,
  0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8,
  0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13,
  0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819,
  0xd6990624, 0xf40e3585, 0x106aa070, 0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a,
  0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7,
  0xc67178f2,
]);

export function sha256Sync(data: Uint8Array | string): Uint8Array {
  const p = pad(asBytes(data), false);
  const view = new DataView(p.buffer);
  const h = new Uint32Array([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]);
  const w = new Uint32Array(64);
  for (let off = 0; off < p.length; off += 64) {
    for (let i = 0; i < 16; i++) w[i] = view.getUint32(off + i * 4, false);
    for (let i = 16; i < 64; i++) {
      const w15 = w[i - 15]!;
      const w2 = w[i - 2]!;
      const s0 = rotr(w15, 7) ^ rotr(w15, 18) ^ (w15 >>> 3);
      const s1 = rotr(w2, 17) ^ rotr(w2, 19) ^ (w2 >>> 10);
      w[i] = (w[i - 16]! + s0 + w[i - 7]! + s1) | 0;
    }
    let a = h[0]!, b = h[1]!, c = h[2]!, d = h[3]!, e = h[4]!, f = h[5]!, g = h[6]!, hh = h[7]!;
    for (let i = 0; i < 64; i++) {
      const s1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const t1 = (hh + s1 + ch + K256[i]! + w[i]!) | 0;
      const s0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const t2 = (s0 + maj) | 0;
      hh = g;
      g = f;
      f = e;
      e = (d + t1) | 0;
      d = c;
      c = b;
      b = a;
      a = (t1 + t2) | 0;
    }
    h[0] = h[0]! + a;
    h[1] = h[1]! + b;
    h[2] = h[2]! + c;
    h[3] = h[3]! + d;
    h[4] = h[4]! + e;
    h[5] = h[5]! + f;
    h[6] = h[6]! + g;
    h[7] = h[7]! + hh;
  }
  const out = new Uint8Array(32);
  const ov = new DataView(out.buffer);
  for (let i = 0; i < 8; i++) ov.setUint32(i * 4, h[i]!, false);
  return out;
}

export function sha1Sync(data: Uint8Array | string): Uint8Array {
  const p = pad(asBytes(data), false);
  const view = new DataView(p.buffer);
  const h = new Uint32Array([0x67452301, 0xefcdab89, 0x98badcfe, 0x10325476, 0xc3d2e1f0]);
  const w = new Uint32Array(80);
  for (let off = 0; off < p.length; off += 64) {
    for (let i = 0; i < 16; i++) w[i] = view.getUint32(off + i * 4, false);
    for (let i = 16; i < 80; i++) w[i] = rotl(w[i - 3]! ^ w[i - 8]! ^ w[i - 14]! ^ w[i - 16]!, 1);
    let a = h[0]!, b = h[1]!, c = h[2]!, d = h[3]!, e = h[4]!;
    for (let i = 0; i < 80; i++) {
      let f: number;
      let k: number;
      if (i < 20) {
        f = (b & c) | (~b & d);
        k = 0x5a827999;
      } else if (i < 40) {
        f = b ^ c ^ d;
        k = 0x6ed9eba1;
      } else if (i < 60) {
        f = (b & c) | (b & d) | (c & d);
        k = 0x8f1bbcdc;
      } else {
        f = b ^ c ^ d;
        k = 0xca62c1d6;
      }
      const t = (rotl(a, 5) + f + e + k + w[i]!) | 0;
      e = d;
      d = c;
      c = rotl(b, 30);
      b = a;
      a = t;
    }
    h[0] = h[0]! + a;
    h[1] = h[1]! + b;
    h[2] = h[2]! + c;
    h[3] = h[3]! + d;
    h[4] = h[4]! + e;
  }
  const out = new Uint8Array(20);
  const ov = new DataView(out.buffer);
  for (let i = 0; i < 5; i++) ov.setUint32(i * 4, h[i]!, false);
  return out;
}

const MD5_S = [
  7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 4,
  11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21,
];
const MD5_K = new Uint32Array([
  0xd76aa478, 0xe8c7b756, 0x242070db, 0xc1bdceee, 0xf57c0faf, 0x4787c62a, 0xa8304613, 0xfd469501, 0x698098d8,
  0x8b44f7af, 0xffff5bb1, 0x895cd7be, 0x6b901122, 0xfd987193, 0xa679438e, 0x49b40821, 0xf61e2562, 0xc040b340,
  0x265e5a51, 0xe9b6c7aa, 0xd62f105d, 0x02441453, 0xd8a1e681, 0xe7d3fbc8, 0x21e1cde6, 0xc33707d6, 0xf4d50d87,
  0x455a14ed, 0xa9e3e905, 0xfcefa3f8, 0x676f02d9, 0x8d2a4c8a, 0xfffa3942, 0x8771f681, 0x6d9d6122, 0xfde5380c,
  0xa4beea44, 0x4bdecfa9, 0xf6bb4b60, 0xbebfbc70, 0x289b7ec6, 0xeaa127fa, 0xd4ef3085, 0x04881d05, 0xd9d4d039,
  0xe6db99e5, 0x1fa27cf8, 0xc4ac5665, 0xf4292244, 0x432aff97, 0xab9423a7, 0xfc93a039, 0x655b59c3, 0x8f0ccc92,
  0xffeff47d, 0x85845dd1, 0x6fa87e4f, 0xfe2ce6e0, 0xa3014314, 0x4e0811a1, 0xf7537e82, 0xbd3af235, 0x2ad7d2bb,
  0xeb86d391,
]);

export function md5(data: Uint8Array | string): Uint8Array {
  const p = pad(asBytes(data), true);
  const view = new DataView(p.buffer);
  const h = new Uint32Array([0x67452301, 0xefcdab89, 0x98badcfe, 0x10325476]);
  const m = new Uint32Array(16);
  for (let off = 0; off < p.length; off += 64) {
    for (let i = 0; i < 16; i++) m[i] = view.getUint32(off + i * 4, true);
    let a = h[0]!, b = h[1]!, c = h[2]!, d = h[3]!;
    for (let i = 0; i < 64; i++) {
      let f: number;
      let g: number;
      if (i < 16) {
        f = (b & c) | (~b & d);
        g = i;
      } else if (i < 32) {
        f = (d & b) | (~d & c);
        g = (5 * i + 1) % 16;
      } else if (i < 48) {
        f = b ^ c ^ d;
        g = (3 * i + 5) % 16;
      } else {
        f = c ^ (b | ~d);
        g = (7 * i) % 16;
      }
      const t = (f + a + MD5_K[i]! + m[g]!) | 0;
      a = d;
      d = c;
      c = b;
      b = (b + rotl(t, MD5_S[i]!)) | 0;
    }
    h[0] = h[0]! + a;
    h[1] = h[1]! + b;
    h[2] = h[2]! + c;
    h[3] = h[3]! + d;
  }
  const out = new Uint8Array(16);
  const ov = new DataView(out.buffer);
  for (let i = 0; i < 4; i++) ov.setUint32(i * 4, h[i]!, true);
  return out;
}

export function md5Hex(data: Uint8Array | string): string {
  return toHex(md5(data));
}

function hmacSync(hash: (d: Uint8Array) => Uint8Array, blockSize: number, key: Uint8Array, data: Uint8Array): Uint8Array {
  let k = key.length > blockSize ? hash(key) : key;
  const block = new Uint8Array(blockSize);
  block.set(k);
  k = block;
  const ipad = new Uint8Array(blockSize);
  const opad = new Uint8Array(blockSize);
  for (let i = 0; i < blockSize; i++) {
    ipad[i] = k[i]! ^ 0x36;
    opad[i] = k[i]! ^ 0x5c;
  }
  return hash(concatBytes(opad, hash(concatBytes(ipad, data))));
}

export function hmacSha256Sync(key: Uint8Array | string, data: Uint8Array | string): Uint8Array {
  return hmacSync(sha256Sync, 64, asBytes(key), asBytes(data));
}

// ---------------------------------------------------------------------------
// Async API (WebCrypto first)
// ---------------------------------------------------------------------------
export async function sha256(data: Uint8Array | string): Promise<Uint8Array> {
  const bytes = asBytes(data);
  return (await platformDigest("SHA-256", bytes)) ?? sha256Sync(bytes);
}

export async function sha256Hex(data: Uint8Array | string): Promise<string> {
  return toHex(await sha256(data));
}

export async function sha1(data: Uint8Array | string): Promise<Uint8Array> {
  const bytes = asBytes(data);
  return (await platformDigest("SHA-1", bytes)) ?? sha1Sync(bytes);
}

/** MD5 of whole files: `md5` is the same in plain JavaScript. */
export async function md5Digest(data: Uint8Array | string): Promise<Uint8Array> {
  const bytes = asBytes(data);
  return (await platformDigest("MD5", bytes)) ?? md5(bytes);
}

export async function hmacSha256(key: Uint8Array | string, data: Uint8Array | string): Promise<Uint8Array> {
  const k = asBytes(key);
  const d = asBytes(data);
  const s = subtle();
  if (s) {
    try {
      const ck = await s.importKey("raw", toArrayBuffer(k), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
      return new Uint8Array(await s.sign("HMAC", ck, toArrayBuffer(d)));
    } catch {
      /* fall back */
    }
  }
  return hmacSha256Sync(k, d);
}

/** Default document content hash used by the engine: lowercase hex SHA-256. */
export async function defaultContentHash(bytes: Uint8Array): Promise<string> {
  return sha256Hex(bytes);
}

// ---------------------------------------------------------------------------
// Provider content hashes (RemoteEntry.contentHash = "<algorithm>:<lowercase hex>")
// ---------------------------------------------------------------------------
export type ContentHashAlgorithm = "md5" | "sha1" | "sha256" | "dropbox";

const DROPBOX_BLOCK = 4 * 1024 * 1024;

/** Dropbox content_hash: SHA-256 over the concatenated SHA-256 digests of each 4 MiB block. */
export async function dropboxContentHash(bytes: Uint8Array): Promise<string> {
  const digests: Uint8Array[] = [];
  for (let off = 0; off < bytes.length; off += DROPBOX_BLOCK) {
    digests.push(await sha256(bytes.subarray(off, Math.min(off + DROPBOX_BLOCK, bytes.length))));
  }
  return toHex(await sha256(concatBytes(...digests)));
}

export async function computeContentHash(algorithm: ContentHashAlgorithm, bytes: Uint8Array): Promise<string> {
  switch (algorithm) {
    case "md5":
      return `md5:${toHex(await md5Digest(bytes))}`;
    case "sha1":
      return `sha1:${toHex(await sha1(bytes))}`;
    case "sha256":
      return `sha256:${toHex(await sha256(bytes))}`;
    case "dropbox":
      return `dropbox:${await dropboxContentHash(bytes)}`;
  }
}

/** Algorithm prefix of a provider content hash, if it is one we can compute. */
export function contentHashAlgorithm(contentHash: string | undefined): ContentHashAlgorithm | null {
  if (!contentHash) return null;
  const algo = contentHash.slice(0, contentHash.indexOf(":"));
  return algo === "md5" || algo === "sha1" || algo === "sha256" || algo === "dropbox" ? algo : null;
}
