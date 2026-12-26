/**
 * QR Code (ISO/IEC 18004) encoder: versions 1–40, all four levels, numeric / alphanumeric / byte
 * (UTF-8) segments mixed for the shortest code, automatic version and mask.
 *
 * Besides the modules the matrix knows which codeword every module belongs to, so a picture in the
 * middle can be sized by what error correction can really repair (`damage`).
 */
import type { QrLevel } from "../types.ts";

export interface QrMatrix {
  version: number;
  level: QrLevel;
  mask: number;
  /** Modules per side: 17 + 4 × version. */
  size: number;
  /** 1 = dark, row by row. */
  modules: Uint8Array;
  /** 1 = finder, timing, alignment, format or version module. */
  fixed: Uint8Array;
  isDark(x: number, y: number): boolean;
  /**
   * Worst block when the given modules can't be read: damaged codewords as a share of what the
   * block can repair. Above 1 the code is unreadable.
   */
  damage(covered: (x: number, y: number) => boolean): number;
}

export interface QrEncodeOptions {
  /** Default "M". */
  level?: QrLevel;
  /** Raise the level when it doesn't make the code larger. Default true. */
  boost?: boolean;
  minVersion?: number;
  maxVersion?: number;
  /** 0–7; default: the one with the lowest penalty. */
  mask?: number;
}

const LEVELS: readonly QrLevel[] = ["L", "M", "Q", "H"];
const FORMAT_BITS: Record<QrLevel, number> = { L: 1, M: 0, Q: 3, H: 2 };

/** Error-correction codewords per block, versions 1–40. */
const ECC: Record<QrLevel, readonly number[]> = {
  L: [7, 10, 15, 20, 26, 18, 20, 24, 30, 18, 20, 24, 26, 30, 22, 24, 28, 30, 28, 28, 28, 28, 30, 30, 26, 28, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
  M: [10, 16, 26, 18, 24, 16, 18, 22, 22, 26, 30, 22, 22, 24, 24, 28, 28, 26, 26, 26, 26, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28],
  Q: [13, 22, 18, 26, 18, 24, 18, 22, 20, 24, 28, 26, 24, 20, 30, 24, 28, 28, 26, 30, 28, 30, 30, 30, 30, 28, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
  H: [17, 28, 22, 16, 22, 28, 26, 26, 24, 28, 24, 28, 22, 24, 24, 30, 28, 28, 26, 28, 30, 24, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
};
/** Number of blocks, versions 1–40. */
const BLOCKS: Record<QrLevel, readonly number[]> = {
  L: [1, 1, 1, 1, 1, 2, 2, 2, 2, 4, 4, 4, 4, 4, 6, 6, 6, 6, 7, 8, 8, 9, 9, 10, 12, 12, 12, 13, 14, 15, 16, 17, 18, 19, 19, 20, 21, 22, 24, 25],
  M: [1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5, 8, 9, 9, 10, 10, 11, 13, 14, 16, 17, 17, 18, 20, 21, 23, 25, 26, 28, 29, 31, 33, 35, 37, 38, 40, 43, 45, 47, 49],
  Q: [1, 1, 2, 2, 4, 4, 6, 6, 8, 8, 8, 10, 12, 16, 12, 17, 16, 18, 21, 20, 23, 23, 25, 27, 29, 34, 34, 35, 38, 40, 43, 45, 48, 51, 53, 56, 59, 62, 65, 68],
  H: [1, 1, 2, 4, 4, 4, 5, 6, 8, 8, 11, 11, 16, 16, 18, 16, 19, 21, 25, 25, 25, 34, 30, 32, 35, 37, 40, 42, 45, 48, 51, 54, 57, 60, 63, 66, 70, 74, 77, 81],
};

function rawModules(ver: number): number {
  let n = (16 * ver + 128) * ver + 64;
  if (ver >= 2) {
    const align = Math.floor(ver / 7) + 2;
    n -= (25 * align - 10) * align - 55;
    if (ver >= 7) n -= 36;
  }
  return n;
}
const dataCodewords = (ver: number, level: QrLevel): number => Math.floor(rawModules(ver) / 8) - (ECC[level][ver - 1] as number) * (BLOCKS[level][ver - 1] as number);

// ---------------------------------------------------------------------------------------------
// Segments
// ---------------------------------------------------------------------------------------------

type Mode = "num" | "alnum" | "byte";
const MODES: readonly Mode[] = ["num", "alnum", "byte"];
const MODE_BITS: Record<Mode, number> = { num: 1, alnum: 2, byte: 4 };
/** Width of the length field for versions 1–9, 10–26, 27–40. */
const COUNT_BITS: Record<Mode, readonly [number, number, number]> = { num: [10, 12, 14], alnum: [9, 11, 13], byte: [8, 16, 16] };
const ALNUM = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ $%*+-./:";

interface Segment {
  mode: Mode;
  text: string;
}

const encoder = new TextEncoder();
const sizeClass = (ver: number): 0 | 1 | 2 => (ver <= 9 ? 0 : ver <= 26 ? 1 : 2);

/** Shortest mix of modes for a version class: dynamic programming over the characters (costs in 1/6 bit). */
function segments(text: string, cls: 0 | 1 | 2): Segment[] {
  const chars = Array.from(text);
  if (chars.length === 0) return [];
  const head = MODES.map((m) => (4 + COUNT_BITS[m][cls]) * 6);
  let cost = head.slice();
  const choice: Mode[][] = [];
  for (const ch of chars) {
    const next = [Infinity, Infinity, Infinity];
    const from: Mode[] = ["byte", "byte", "byte"];
    const own = [ch >= "0" && ch <= "9" && ch.length === 1 ? 20 : Infinity, ch.length === 1 && ALNUM.includes(ch) ? 33 : Infinity, encoder.encode(ch).length * 48];
    for (let i = 0; i < 3; i++) {
      if (own[i] === Infinity) continue;
      next[i] = (cost[i] as number) + (own[i] as number);
      from[i] = MODES[i] as Mode;
    }
    // Switch mode after this character.
    for (let to = 0; to < 3; to++) {
      for (let i = 0; i < 3; i++) {
        const c = Math.ceil((next[i] as number) / 6) * 6 + (head[to] as number);
        if (from[i] === MODES[i] && c < (next[to] as number)) {
          next[to] = c;
          from[to] = MODES[i] as Mode;
        }
      }
    }
    choice.push(from);
    cost = next;
  }
  let cur = MODES[cost.indexOf(Math.min(...cost))] as Mode;
  const modes: Mode[] = new Array(chars.length);
  for (let i = chars.length - 1; i >= 0; i--) {
    cur = (choice[i] as Mode[])[MODES.indexOf(cur)] as Mode;
    modes[i] = cur;
  }
  const out: Segment[] = [];
  chars.forEach((ch, i) => {
    const last = out[out.length - 1];
    if (last && last.mode === modes[i]) last.text += ch;
    else out.push({ mode: modes[i] as Mode, text: ch });
  });
  return out;
}

class Bits {
  readonly list: number[] = [];
  add(value: number, length: number): void {
    for (let i = length - 1; i >= 0; i--) this.list.push((value >>> i) & 1);
  }
}

function toBits(segs: readonly Segment[], cls: 0 | 1 | 2): Bits | null {
  const b = new Bits();
  for (const s of segs) {
    const bytes = s.mode === "byte" ? encoder.encode(s.text) : null;
    const count = bytes ? bytes.length : s.text.length;
    if (count >= 2 ** COUNT_BITS[s.mode][cls]) return null;
    b.add(MODE_BITS[s.mode], 4);
    b.add(count, COUNT_BITS[s.mode][cls]);
    if (bytes) for (const v of bytes) b.add(v, 8);
    else if (s.mode === "num") {
      for (let i = 0; i < s.text.length; i += 3) {
        const part = s.text.slice(i, i + 3);
        b.add(Number(part), part.length * 3 + 1);
      }
    } else {
      for (let i = 0; i < s.text.length; i += 2) {
        const a = ALNUM.indexOf(s.text[i] as string);
        if (i + 1 < s.text.length) b.add(a * 45 + ALNUM.indexOf(s.text[i + 1] as string), 11);
        else b.add(a, 6);
      }
    }
  }
  return b;
}

// ---------------------------------------------------------------------------------------------
// Reed–Solomon over GF(256), polynomial 0x11d
// ---------------------------------------------------------------------------------------------

const EXP = new Uint8Array(512);
const LOG = new Uint8Array(256);
for (let i = 0, x = 1; i < 255; i++) {
  EXP[i] = x;
  LOG[x] = i;
  x = (x << 1) ^ (x & 0x80 ? 0x11d : 0);
}
for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255] as number;
const mul = (a: number, b: number): number => (a && b ? (EXP[(LOG[a] as number) + (LOG[b] as number)] as number) : 0);

function divisor(degree: number): Uint8Array {
  const r = new Uint8Array(degree);
  r[degree - 1] = 1;
  let root = 1;
  for (let i = 0; i < degree; i++) {
    for (let j = 0; j < degree; j++) {
      r[j] = mul(r[j] as number, root);
      if (j + 1 < degree) r[j] = (r[j] as number) ^ (r[j + 1] as number);
    }
    root = mul(root, 2);
  }
  return r;
}
function remainder(data: Uint8Array, div: Uint8Array): Uint8Array {
  const r = new Uint8Array(div.length);
  for (const b of data) {
    const f = b ^ (r[0] as number);
    r.copyWithin(0, 1);
    r[r.length - 1] = 0;
    for (let i = 0; i < r.length; i++) r[i] = (r[i] as number) ^ mul(div[i] as number, f);
  }
  return r;
}

// ---------------------------------------------------------------------------------------------
// Matrix
// ---------------------------------------------------------------------------------------------

export function encodeQr(text: string, options: QrEncodeOptions = {}): QrMatrix {
  const min = options.minVersion ?? 1;
  const max = options.maxVersion ?? 40;
  let level = options.level ?? "M";
  let version = 0;
  let bits: Bits | null = null;
  for (let v = min; v <= max; v++) {
    if (v === min || sizeClass(v) !== sizeClass(v - 1)) bits = toBits(segments(text, sizeClass(v)), sizeClass(v));
    if (bits && bits.list.length <= dataCodewords(v, level) * 8) {
      version = v;
      break;
    }
  }
  if (!version || !bits) throw new RangeError("@freedomscan/studio: too much text for one QR code");
  if (options.boost !== false) for (const l of LEVELS) if (LEVELS.indexOf(l) > LEVELS.indexOf(level) && bits.list.length <= dataCodewords(version, l) * 8) level = l;

  // Terminator, byte alignment, padding.
  const capacity = dataCodewords(version, level) * 8;
  bits.add(0, Math.min(4, capacity - bits.list.length));
  bits.add(0, (8 - (bits.list.length % 8)) % 8);
  for (let pad = 0xec; bits.list.length < capacity; pad ^= 0xec ^ 0x11) bits.add(pad, 8);
  const data = new Uint8Array(bits.list.length / 8);
  bits.list.forEach((b, i) => (data[i >>> 3] = (data[i >>> 3] as number) | (b << (7 - (i & 7)))));

  const { words, block } = interleave(data, version, level);
  const size = version * 4 + 17;
  const modules = new Uint8Array(size * size);
  const fixed = new Uint8Array(size * size);
  const owner = new Int32Array(size * size).fill(-1);
  const set = (x: number, y: number, dark: boolean | number) => {
    modules[y * size + x] = dark ? 1 : 0;
    fixed[y * size + x] = 1;
  };
  drawFixed(set, size, version);
  // Format area is reserved now, written with the mask.
  drawFormat(set, size, level, 0);
  placeData(modules, fixed, owner, size, words);

  let mask = options.mask ?? -1;
  if (mask < 0) {
    let best = Infinity;
    for (let m = 0; m < 8; m++) {
      applyMask(modules, fixed, size, m);
      drawFormat(set, size, level, m);
      const p = penalty(modules, size);
      if (p < best) {
        best = p;
        mask = m;
      }
      applyMask(modules, fixed, size, m);
    }
  }
  applyMask(modules, fixed, size, mask);
  drawFormat(set, size, level, mask);

  const repair = Math.floor((ECC[level][version - 1] as number) / 2);
  return {
    version,
    level,
    mask,
    size,
    modules,
    fixed,
    isDark: (x, y) => x >= 0 && y >= 0 && x < size && y < size && modules[y * size + x] === 1,
    damage(covered) {
      const hit = new Set<number>();
      for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) if ((owner[y * size + x] as number) >= 0 && covered(x, y)) hit.add(owner[y * size + x] as number);
      const per = new Map<number, number>();
      for (const w of hit) per.set(block[w] as number, (per.get(block[w] as number) ?? 0) + 1);
      return Math.max(0, ...per.values()) / repair;
    },
  };
}

function interleave(data: Uint8Array, ver: number, level: QrLevel): { words: Uint8Array; block: Int32Array } {
  const count = BLOCKS[level][ver - 1] as number;
  const eccLen = ECC[level][ver - 1] as number;
  const total = Math.floor(rawModules(ver) / 8);
  const short = count - (total % count);
  const shortLen = Math.floor(total / count);
  const div = divisor(eccLen);
  const parts: { data: Uint8Array; ecc: Uint8Array }[] = [];
  for (let i = 0, k = 0; i < count; i++) {
    const len = shortLen - eccLen + (i < short ? 0 : 1);
    const d = data.subarray(k, k + len);
    k += len;
    parts.push({ data: d, ecc: remainder(d, div) });
  }
  const words = new Uint8Array(total);
  const block = new Int32Array(total);
  let n = 0;
  const longest = shortLen - eccLen + 1;
  for (let i = 0; i < longest; i++) {
    parts.forEach((p, b) => {
      if (i < p.data.length) {
        words[n] = p.data[i] as number;
        block[n++] = b;
      }
    });
  }
  for (let i = 0; i < eccLen; i++) {
    parts.forEach((p, b) => {
      words[n] = p.ecc[i] as number;
      block[n++] = b;
    });
  }
  return { words, block };
}

export function alignmentPositions(ver: number): number[] {
  if (ver === 1) return [];
  const n = Math.floor(ver / 7) + 2;
  const size = ver * 4 + 17;
  const step = ver === 32 ? 26 : Math.ceil((size - 13) / (n * 2 - 2)) * 2;
  const out = [6];
  for (let i = 0, p = size - 7; i < n - 1; i++, p -= step) out.splice(1, 0, p);
  return out;
}

type SetFn = (x: number, y: number, dark: boolean | number) => void;

function drawFixed(set: SetFn, size: number, ver: number): void {
  for (let i = 0; i < size; i++) {
    set(6, i, i % 2 === 0);
    set(i, 6, i % 2 === 0);
  }
  for (const [cx, cy] of [
    [3, 3],
    [size - 4, 3],
    [3, size - 4],
  ] as const) {
    for (let dy = -4; dy <= 4; dy++) {
      for (let dx = -4; dx <= 4; dx++) {
        const d = Math.max(Math.abs(dx), Math.abs(dy));
        const x = cx + dx;
        const y = cy + dy;
        if (x >= 0 && x < size && y >= 0 && y < size) set(x, y, d !== 2 && d !== 4);
      }
    }
  }
  const al = alignmentPositions(ver);
  al.forEach((y, i) =>
    al.forEach((x, j) => {
      if ((i === 0 && j === 0) || (i === 0 && j === al.length - 1) || (i === al.length - 1 && j === 0)) return;
      for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) set(x + dx, y + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
    }),
  );
  if (ver >= 7) {
    let r = ver;
    for (let i = 0; i < 12; i++) r = (r << 1) ^ ((r >>> 11) * 0x1f25);
    const bits = (ver << 12) | r;
    for (let i = 0; i < 18; i++) {
      const a = size - 11 + (i % 3);
      const b = Math.floor(i / 3);
      set(a, b, (bits >>> i) & 1);
      set(b, a, (bits >>> i) & 1);
    }
  }
}

function drawFormat(set: SetFn, size: number, level: QrLevel, mask: number): void {
  const d = (FORMAT_BITS[level] << 3) | mask;
  let r = d;
  for (let i = 0; i < 10; i++) r = (r << 1) ^ ((r >>> 9) * 0x537);
  const bits = ((d << 10) | r) ^ 0x5412;
  const bit = (i: number): number => (bits >>> i) & 1;
  for (let i = 0; i <= 5; i++) set(8, i, bit(i));
  set(8, 7, bit(6));
  set(8, 8, bit(7));
  set(7, 8, bit(8));
  for (let i = 9; i < 15; i++) set(14 - i, 8, bit(i));
  for (let i = 0; i < 8; i++) set(size - 1 - i, 8, bit(i));
  for (let i = 8; i < 15; i++) set(8, size - 15 + i, bit(i));
  set(8, size - 8, 1);
}

function placeData(modules: Uint8Array, fixed: Uint8Array, owner: Int32Array, size: number, words: Uint8Array): void {
  let i = 0;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let v = 0; v < size; v++) {
      for (let j = 0; j < 2; j++) {
        const x = right - j;
        const y = ((right + 1) & 2) === 0 ? size - 1 - v : v;
        const p = y * size + x;
        if (fixed[p] || i >= words.length * 8) continue;
        modules[p] = ((words[i >>> 3] as number) >>> (7 - (i & 7))) & 1;
        owner[p] = i >>> 3;
        i++;
      }
    }
  }
}

function applyMask(modules: Uint8Array, fixed: Uint8Array, size: number, mask: number): void {
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const p = y * size + x;
      if (fixed[p]) continue;
      let flip: boolean;
      switch (mask) {
        case 0: flip = (x + y) % 2 === 0; break;
        case 1: flip = y % 2 === 0; break;
        case 2: flip = x % 3 === 0; break;
        case 3: flip = (x + y) % 3 === 0; break;
        case 4: flip = (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0; break;
        case 5: flip = ((x * y) % 2) + ((x * y) % 3) === 0; break;
        case 6: flip = (((x * y) % 2) + ((x * y) % 3)) % 2 === 0; break;
        default: flip = (((x + y) % 2) + ((x * y) % 3)) % 2 === 0;
      }
      if (flip) modules[p] = (modules[p] as number) ^ 1;
    }
  }
}

function penalty(m: Uint8Array, size: number): number {
  let score = 0;
  let dark = 0;
  for (let axis = 0; axis < 2; axis++) {
    for (let a = 0; a < size; a++) {
      let run = 0;
      let color = -1;
      /** The last 11 modules as bits: finder-like patterns 1011101 with four light modules on a side. */
      let bits = 0;
      for (let b = 0; b < size; b++) {
        const v = m[axis === 0 ? a * size + b : b * size + a] as number;
        if (v === color) {
          run++;
          if (run === 5) score += 3;
          else if (run > 5) score++;
        } else {
          color = v;
          run = 1;
        }
        bits = ((bits << 1) & 0x7ff) | v;
        if (b >= 10 && (bits === 0x05d || bits === 0x5d0)) score += 40;
        if (axis === 0) dark += v;
      }
    }
  }
  for (let y = 0; y < size - 1; y++) {
    for (let x = 0; x < size - 1; x++) {
      const p = y * size + x;
      if (m[p] === m[p + 1] && m[p] === m[p + size] && m[p] === m[p + size + 1]) score += 3;
    }
  }
  const total = size * size;
  score += (Math.ceil(Math.abs(dark * 20 - total * 10) / total) - 1) * 10;
  return score;
}
