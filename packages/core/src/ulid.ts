/** Monotonic ULIDs (26 chars, Crockford base32): 48-bit ms timestamp + 80 random bits. */
const ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

let lastTime = -1;
let lastRandom: number[] = [];

function randomDigits(random?: () => number): number[] {
  const out = new Array<number>(16);
  const c = (globalThis as { crypto?: { getRandomValues?: (a: Uint8Array) => Uint8Array } }).crypto;
  if (!random && c && typeof c.getRandomValues === "function") {
    const bytes = c.getRandomValues(new Uint8Array(16));
    for (let i = 0; i < 16; i++) out[i] = bytes[i]! & 31;
    return out;
  }
  const r = random ?? Math.random;
  for (let i = 0; i < 16; i++) out[i] = Math.floor(r() * 32) & 31;
  return out;
}

function increment(digits: number[]): number[] | null {
  const out = digits.slice();
  for (let i = out.length - 1; i >= 0; i--) {
    if (out[i]! < 31) {
      out[i]!++;
      return out;
    }
    out[i] = 0;
  }
  return null;
}

function encodeTime(ms: number): string {
  let t = Math.max(0, Math.floor(ms));
  let s = "";
  for (let i = 0; i < 10; i++) {
    s = ALPHABET[t % 32] + s;
    t = Math.floor(t / 32);
  }
  return s;
}

/** Monotonic ULID (26 chars). Ids generated in the same millisecond (or after a clock step back) still sort. */
export function newId(now?: Date, opts: { random?: () => number } = {}): string {
  let time = (now ?? new Date()).getTime();
  let digits: number[] | null;
  if (time <= lastTime && lastRandom.length === 16) {
    time = lastTime;
    digits = increment(lastRandom);
    if (!digits) {
      time = lastTime + 1;
      digits = randomDigits(opts.random);
    }
  } else {
    digits = randomDigits(opts.random);
  }
  lastTime = time;
  lastRandom = digits;
  return encodeTime(time) + digits.map((d) => ALPHABET[d]).join("");
}

/** Millisecond timestamp encoded in a ULID, or null when malformed. */
export function ulidTime(id: string): number | null {
  if (!/^[0-9A-HJKMNP-TV-Z]{26}$/i.test(id)) return null;
  let t = 0;
  for (const ch of id.slice(0, 10).toUpperCase()) t = t * 32 + ALPHABET.indexOf(ch);
  return t;
}

export function isUlid(id: string): boolean {
  return ulidTime(id) !== null;
}
