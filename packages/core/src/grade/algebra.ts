/**
 * Values with at most one unknown: a quotient of two polynomials with exact coefficients and a
 * physical dimension. That is enough for sums, fractions, unit conversion, "8 + ( ) = 15",
 * linear equations and simple quadratic ones.
 */
import { add, div, eq, isZero, mul, neg, ONE, pow as ratPow, rat, sqrtExact, sub, ZERO, type Rat } from "./rational.ts";
import { dimAdd, dimEq, dimSub, hasDim, NO_DIM, type Dim } from "./units.ts";

/** Coefficients by power: [c, b, a] is ax² + bx + c. No trailing zeros; [] is 0. */
export type Poly = readonly Rat[];

const MAX_DEGREE = 6;

function trim(p: Rat[]): Rat[] {
  let n = p.length;
  while (n > 0 && isZero(p[n - 1]!)) n--;
  return n === p.length ? p : p.slice(0, n);
}

const polyAdd = (a: Poly, b: Poly): Poly => {
  const out: Rat[] = [];
  for (let i = 0; i < Math.max(a.length, b.length); i++) out.push(add(a[i] ?? ZERO, b[i] ?? ZERO));
  return trim(out);
};
const polyNeg = (a: Poly): Poly => a.map(neg);
const polyMul = (a: Poly, b: Poly): Poly | null => {
  if (a.length === 0 || b.length === 0) return [];
  if (a.length + b.length - 2 > MAX_DEGREE) return null;
  const out: Rat[] = new Array<Rat>(a.length + b.length - 1).fill(ZERO);
  a.forEach((x, i) => b.forEach((y, j) => (out[i + j] = add(out[i + j]!, mul(x, y)))));
  return trim(out);
};
const polyAt = (p: Poly, x: Rat): Rat => {
  let r = ZERO;
  for (let i = p.length - 1; i >= 0; i--) r = add(mul(r, x), p[i]!);
  return r;
};

export interface Value {
  p: Poly;
  /** Never 0. */
  q: Poly;
  dim: Dim;
}

export const constant = (r: Rat, dim: Dim = NO_DIM): Value => ({ p: isZero(r) ? [] : [r], q: [ONE], dim });
export const unknown = (factor: Rat = ONE, dim: Dim = NO_DIM): Value => ({ p: [ZERO, factor], q: [ONE], dim });

/** The number, when there is no unknown in it. */
export function asConstant(v: Value): Rat | null {
  if (v.p.length === 0) return ZERO;
  return v.p.length === 1 && v.q.length === 1 ? div(v.p[0]!, v.q[0]!) : null;
}

function make(p: Poly | null, q: Poly | null, dim: Dim): Value | null {
  if (!p || !q || q.length === 0) return null;
  // Keep constant denominators at 1 so that most values stay plain polynomials.
  if (q.length === 1 && !eq(q[0]!, ONE)) {
    const d = q[0]!;
    return { p: p.map((c) => div(c, d)!), q: [ONE], dim };
  }
  return { p, q, dim };
}

/**
 * A plain number next to a quantity takes over its unit when nothing else makes sense
 * ("3 kg + 2 = 5 kg" is how children write); different units cannot be added.
 */
function sumDim(a: Value, b: Value): Dim | null {
  if (dimEq(a.dim, b.dim)) return a.dim;
  if (!hasDim(a.dim) && a.p.length === 0) return b.dim;
  if (!hasDim(b.dim) && b.p.length === 0) return a.dim;
  return null;
}

export function addV(a: Value, b: Value): Value | null {
  const dim = sumDim(a, b);
  if (!dim) return null;
  const x = polyMul(a.p, b.q);
  const y = polyMul(b.p, a.q);
  return x && y ? make(polyAdd(x, y), polyMul(a.q, b.q), dim) : null;
}
export const negV = (a: Value): Value => ({ p: polyNeg(a.p), q: a.q, dim: a.dim });
export const subV = (a: Value, b: Value): Value | null => addV(a, negV(b));
export const mulV = (a: Value, b: Value): Value | null => make(polyMul(a.p, b.p), polyMul(a.q, b.q), dimAdd(a.dim, b.dim));
export const divV = (a: Value, b: Value): Value | null => (b.p.length === 0 ? null : make(polyMul(a.p, b.q), polyMul(a.q, b.p), dimSub(a.dim, b.dim)));

export function powV(a: Value, exp: Rat): Value | null {
  if (exp.d !== 1n) {
    // Only ½: √.
    return exp.n === 1n && exp.d === 2n ? sqrtV(a) : null;
  }
  const n = Number(exp.n);
  const c = asConstant(a);
  if (c) {
    const r = ratPow(c, n);
    return r ? constant(r, a.dim.map((x) => x * n) as unknown as Dim) : null;
  }
  if (n < 0 || n > MAX_DEGREE) return null;
  let out: Value | null = constant(ONE);
  for (let i = 0; i < n && out; i++) out = mulV(out, a);
  return out;
}

export function sqrtV(a: Value): Value | null {
  const c = asConstant(a);
  const r = c ? sqrtExact(c) : null;
  return r && a.dim.every((x) => x % 2 === 0) ? constant(r, a.dim.map((x) => x / 2) as unknown as Dim) : null;
}

export type Roots =
  /** Exact solutions; `irrational` when there are more that cannot be written as a fraction. */
  | { kind: "some"; roots: Rat[]; irrational: boolean }
  | { kind: "all" }
  | { kind: "none" };

/** Solutions of left = right; null when it is too hard. */
export function solve(left: Value, right: Value): Roots | null {
  const f = subV(left, { ...right, dim: left.dim });
  if (!f) return null;
  const p = f.p;
  const ok = (x: Rat): boolean => !isZero(polyAt(left.q, x)) && !isZero(polyAt(right.q, x));
  if (p.length === 0) return { kind: "all" };
  if (p.length === 1) return { kind: "none" };
  if (p.length === 2) {
    const x = div(neg(p[0]!), p[1]!)!;
    return ok(x) ? { kind: "some", roots: [x], irrational: false } : { kind: "none" };
  }
  // Pure powers of x times a simpler factor: x² = 4x, x³ − x = 0.
  if (isZero(p[0]!)) {
    let k = 0;
    while (isZero(p[k]!)) k++;
    const rest = p.slice(k);
    const inner = rest.length > 1 ? solve({ p: rest, q: [ONE], dim: NO_DIM }, constant(ZERO)) : null;
    if (rest.length > 1 && !inner) return null;
    const roots = [ZERO, ...(inner?.kind === "some" ? inner.roots : [])].filter(ok);
    return { kind: "some", roots: unique(roots), irrational: inner?.kind === "some" && inner.irrational };
  }
  if (p.length === 3) {
    const [c, b, a] = p as [Rat, Rat, Rat];
    const disc = sub(mul(b, b), mul(rat(4n), mul(a, c)));
    if (disc.n < 0n) return { kind: "none" };
    const s = sqrtExact(disc);
    if (!s) return { kind: "some", roots: [], irrational: true };
    const twoA = mul(rat(2n), a);
    const roots = [div(sub(neg(b), s), twoA)!, div(add(neg(b), s), twoA)!].filter(ok);
    return { kind: "some", roots: unique(roots), irrational: false };
  }
  return null;
}

/** Is `x` a solution of left = right? */
export function satisfies(left: Value, right: Value, x: Rat): boolean {
  const lq = polyAt(left.q, x);
  const rq = polyAt(right.q, x);
  if (isZero(lq) || isZero(rq)) return false;
  return eq(div(polyAt(left.p, x), lq)!, div(polyAt(right.p, x), rq)!);
}

/** The value with the unknown replaced by `x`. */
export function valueAt(v: Value, x: Rat): Rat | null {
  return div(polyAt(v.p, x), polyAt(v.q, x));
}

function unique(r: Rat[]): Rat[] {
  return r.filter((x, i) => r.findIndex((y) => eq(x, y)) === i).sort((a, b) => (a.n * b.d < b.n * a.d ? -1 : 1));
}

export const sameRoots = (a: Roots, b: Roots): boolean => {
  if (a.kind !== b.kind) return false;
  if (a.kind !== "some" || b.kind !== "some") return true;
  return a.irrational === b.irrational && a.roots.length === b.roots.length && a.roots.every((r, i) => eq(r, b.roots[i]!));
};
