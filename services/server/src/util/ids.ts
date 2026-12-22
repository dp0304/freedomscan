import { randomBytes, randomInt } from "node:crypto";

const CROCKFORD = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

/** ULID (26 chars, Crockford base32): 48-bit ms timestamp + 80 random bits. Sortable by creation time. */
export function newId(now: number = Date.now()): string {
  let t = Math.max(0, Math.floor(now));
  let time = "";
  for (let i = 0; i < 10; i++) {
    time = CROCKFORD[t % 32] + time;
    t = Math.floor(t / 32);
  }
  const rnd = randomBytes(16);
  let rand = "";
  // 256 % 32 === 0 → no modulo bias.
  for (let i = 0; i < 16; i++) rand += CROCKFORD[rnd[i]! % 32];
  return time + rand;
}

/** URL-safe random secret. 32 bytes = 256 bits (share/inbox tokens must be ≥128 bits, §8.11/§8.12). */
export function randomToken(bytes = 32): string {
  return randomBytes(bytes).toString("base64url");
}

/** Numeric one-time code, uniformly distributed (no modulo bias). */
export function numericCode(digits = 6): string {
  let s = "";
  for (let i = 0; i < digits; i++) s += String(randomInt(0, 10));
  return s;
}

/** Unambiguous alphabet for short human codes (no 0/O, 1/I/L). */
const CODE_ALPHABET = "23456789abcdefghjkmnpqrstuvwxyz";

/** CN share-link extraction code (提取碼): 4 chars by default (§8.11). Case-insensitive. */
export function extractionCode(length = 4): string {
  let s = "";
  for (let i = 0; i < length; i++) s += CODE_ALPHABET[randomInt(0, CODE_ALPHABET.length)];
  return s;
}
