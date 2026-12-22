/**
 * Duplicate detection (§8.3 step 8): exact duplicates by content hash of the normalized text,
 * near duplicates (re-scans, re-OCR) by a 64-bit simhash over word shingles and CJK bigrams.
 */
import type { DuplicateMatch } from "./types.ts";
import { fnv1a64, hex32 } from "./util/hash.ts";
import { sha256Hex } from "./util/sha256.ts";
import { foldAccents, isCjk, isWordChar, safeNormalize } from "./util/text.ts";

/** NFKC, lower-case, accents folded, punctuation → space, whitespace collapsed. */
export function normalizeText(text: string): string {
  const s = foldAccents(safeNormalize(String(text ?? ""), "NFKC"));
  let out = "";
  let space = false;
  for (const ch of s) {
    const cp = ch.codePointAt(0)!;
    if (isWordChar(cp) || isCjk(cp)) {
      if (space && out) out += " ";
      space = false;
      out += ch;
    } else {
      space = true;
    }
  }
  return out;
}

/** Hash of the normalized text: identical for re-OCRs that differ only in spacing/case/punctuation. */
export function contentHash(text: string): string {
  return sha256Hex(normalizeText(text));
}

function tokens(norm: string): string[] {
  const out: string[] = [];
  let word = "";
  const flush = () => {
    if (word) out.push(word);
    word = "";
  };
  for (const ch of norm) {
    const cp = ch.codePointAt(0)!;
    if (ch === " ") flush();
    else if (isCjk(cp)) {
      flush();
      out.push(ch);
    } else word += ch;
  }
  flush();
  return out;
}

/** 64-bit simhash as 16 hex chars; CJK-aware shingles. */
export function simhash(text: string): string {
  const t = tokens(normalizeText(text));
  const features = new Map<string, number>();
  const add = (f: string) => features.set(f, (features.get(f) ?? 0) + 1);
  if (t.length === 1) add(t[0]!);
  for (let i = 0; i + 1 < t.length; i++) add(`${t[i]} ${t[i + 1]}`);
  if (features.size === 0) return "0".repeat(16);
  const v = new Array<number>(64).fill(0);
  for (const [f, w] of features) {
    const [hi, lo] = fnv1a64(f);
    for (let b = 0; b < 32; b++) {
      v[b] += (hi >>> (31 - b)) & 1 ? w : -w;
      v[32 + b] += (lo >>> (31 - b)) & 1 ? w : -w;
    }
  }
  let hi = 0;
  let lo = 0;
  for (let b = 0; b < 32; b++) {
    if (v[b]! > 0) hi |= 1 << (31 - b);
    if (v[32 + b]! > 0) lo |= 1 << (31 - b);
  }
  return hex32(hi) + hex32(lo);
}

function popcount32(n: number): number {
  let x = n >>> 0;
  x -= (x >>> 1) & 0x55555555;
  x = (x & 0x33333333) + ((x >>> 2) & 0x33333333);
  x = (x + (x >>> 4)) & 0x0f0f0f0f;
  return Math.imul(x, 0x01010101) >>> 24;
}

/** Bit distance between two 16-hex-char fingerprints (64 when either is malformed). */
export function hammingDistance(a: string, b: string): number {
  if (!/^[0-9a-f]{16}$/i.test(a ?? "") || !/^[0-9a-f]{16}$/i.test(b ?? "")) return 64;
  const d = (x: string, y: string) => popcount32((parseInt(x, 16) ^ parseInt(y, 16)) >>> 0);
  return d(a.slice(0, 8), b.slice(0, 8)) + d(a.slice(8), b.slice(8));
}

const EMPTY = "0".repeat(16);

/** Exact matches (same content hash) first, then near matches by ascending distance. */
export function findDuplicates(
  candidate: { fingerprint: string; contentHash?: string },
  existing: { id: string; fingerprint?: string; contentHash?: string }[],
  opts: { maxDistance?: number } = {},
): DuplicateMatch[] {
  const max = opts.maxDistance ?? 3;
  const out: DuplicateMatch[] = [];
  for (const e of existing) {
    if (candidate.contentHash && e.contentHash && candidate.contentHash === e.contentHash) {
      out.push({ id: e.id, kind: "exact", distance: 0 });
      continue;
    }
    if (!e.fingerprint || !candidate.fingerprint || candidate.fingerprint === EMPTY || e.fingerprint === EMPTY) continue;
    const distance = hammingDistance(candidate.fingerprint, e.fingerprint);
    if (distance <= max) out.push({ id: e.id, kind: "near", distance });
  }
  return out.sort((a, b) => (a.kind === b.kind ? a.distance - b.distance : a.kind === "exact" ? -1 : 1));
}
