/**
 * Exact fractions. Grading must never say "wrong" because 0.1 + 0.2 is not 0.3 in floating point,
 * so every number on a worksheet is a fraction of two BigInts.
 */
export interface Rat {
  readonly n: bigint;
  /** Always > 0, and reduced against `n`. */
  readonly d: bigint;
}

function gcd(a: bigint, b: bigint): bigint {
  let x = a < 0n ? -a : a;
  let y = b < 0n ? -b : b;
  while (y > 0n) [x, y] = [y, x % y];
  return x;
}

export function rat(n: bigint | number, d: bigint | number = 1n): Rat {
  let a = BigInt(n);
  let b = BigInt(d);
  if (b === 0n) throw new RangeError("division by zero");
  if (b < 0n) {
    a = -a;
    b = -b;
  }
  const g = gcd(a, b);
  return g > 1n ? { n: a / g, d: b / g } : { n: a, d: b };
}

export const ZERO: Rat = { n: 0n, d: 1n };
export const ONE: Rat = { n: 1n, d: 1n };

/** "12", "05" → 12.05 exactly. */
export function fromDecimal(int: string, frac = ""): Rat {
  return rat(BigInt((int || "0") + frac), 10n ** BigInt(frac.length));
}

export const add = (a: Rat, b: Rat): Rat => rat(a.n * b.d + b.n * a.d, a.d * b.d);
export const sub = (a: Rat, b: Rat): Rat => rat(a.n * b.d - b.n * a.d, a.d * b.d);
export const mul = (a: Rat, b: Rat): Rat => rat(a.n * b.n, a.d * b.d);
export const neg = (a: Rat): Rat => ({ n: -a.n, d: a.d });
export const abs = (a: Rat): Rat => (a.n < 0n ? neg(a) : a);
export const isZero = (a: Rat): boolean => a.n === 0n;
export const isInt = (a: Rat): boolean => a.d === 1n;
export const eq = (a: Rat, b: Rat): boolean => a.n === b.n && a.d === b.d;

/** null when dividing by zero. */
export function div(a: Rat, b: Rat): Rat | null {
  return b.n === 0n ? null : rat(a.n * b.d, a.d * b.n);
}

export function cmp(a: Rat, b: Rat): -1 | 0 | 1 {
  const l = a.n * b.d;
  const r = b.n * a.d;
  return l < r ? -1 : l > r ? 1 : 0;
}

/** Whole powers only; null for 0 to a negative power or exponents nobody writes by hand. */
export function pow(a: Rat, exp: number): Rat | null {
  if (!Number.isInteger(exp) || Math.abs(exp) > 64) return null;
  if (exp < 0) {
    const inv = div(ONE, a);
    return inv ? pow(inv, -exp) : null;
  }
  return rat(a.n ** BigInt(exp), a.d ** BigInt(exp));
}

function isqrt(n: bigint): bigint | null {
  if (n < 0n) return null;
  if (n < 2n) return n;
  let x = BigInt(Math.floor(Math.sqrt(Number(n))));
  while (x * x > n) x--;
  while ((x + 1n) * (x + 1n) <= n) x++;
  return x * x === n ? x : null;
}

/** √ of a perfect square (also of 1/4, 0.09…); null when irrational. */
export function sqrtExact(a: Rat): Rat | null {
  const n = isqrt(a.n);
  const d = isqrt(a.d);
  return n === null || d === null ? null : rat(n, d);
}

/** Can it be written as a decimal that ends? */
export function terminates(a: Rat): boolean {
  let d = a.d;
  while (d % 2n === 0n) d /= 2n;
  while (d % 5n === 0n) d /= 5n;
  return d === 1n;
}

export const toNumber = (a: Rat): number => Number(a.n) / Number(a.d);

/** Largest whole number ≤ a. */
export function floor(a: Rat): bigint {
  const q = a.n / a.d;
  return a.n < 0n && a.n % a.d !== 0n ? q - 1n : q;
}

/** Rounded half up (away from zero) to `places` decimals, as taught in school. */
export function round(a: Rat, places: number): Rat {
  const scale = 10n ** BigInt(Math.abs(places));
  const s = places >= 0 ? mul(a, rat(scale)) : rat(a.n, a.d * scale);
  const mag = abs(s);
  const q = floor(rat(mag.n * 2n + mag.d, mag.d * 2n));
  const r = a.n < 0n ? -q : q;
  return places >= 0 ? rat(r, scale) : rat(r * scale);
}

/** Decimal text of a terminating fraction, or rounded to `maxPlaces`. */
export function toDecimalText(a: Rat, maxPlaces = 12): string {
  let v = a;
  if (!terminates(a)) v = round(a, maxPlaces);
  let places = 0;
  let d = v.d;
  let scaled = abs(v).n;
  while (d !== 1n && places < 40) {
    // Multiply by 10 until the denominator is gone.
    scaled *= 10n;
    const g = gcd(scaled, d);
    scaled /= g;
    d /= g;
    places++;
  }
  let digits = scaled.toString();
  if (places > 0) {
    digits = digits.padStart(places + 1, "0");
    digits = `${digits.slice(0, -places)}.${digits.slice(-places)}`;
  }
  return v.n < 0n ? `-${digits}` : digits;
}

/** "3/4", "-7/2", "5". */
export function toFractionText(a: Rat): string {
  return a.d === 1n ? a.n.toString() : `${a.n}/${a.d}`;
}

/** "1 1/2", "-2 3/4", "3/4", "5". */
export function toMixedText(a: Rat): string {
  if (a.d === 1n) return a.n.toString();
  const m = abs(a);
  const whole = m.n / m.d;
  if (whole === 0n) return toFractionText(a);
  return `${a.n < 0n ? "-" : ""}${whole} ${m.n % m.d}/${m.d}`;
}
