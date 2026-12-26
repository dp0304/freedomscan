import type { Point, Quad } from "../types.ts";

export const dist = (a: Point, b: Point): number => Math.hypot(a.x - b.x, a.y - b.y);

/** Signed shoelace area. Positive = clockwise on screen (y axis pointing down). */
export function polygonArea(p: readonly Point[]): number {
  let s = 0;
  for (let i = 0, n = p.length; i < n; i++) {
    const a = p[i];
    const b = p[(i + 1) % n];
    s += a.x * b.y - b.x * a.y;
  }
  return s / 2;
}

/** Andrew's monotone chain. Returns the hull in on-screen clockwise order (positive area). */
export function convexHull(points: readonly Point[]): Point[] {
  const pts = points.slice().sort((a, b) => a.x - b.x || a.y - b.y);
  const n = pts.length;
  if (n < 3) return pts;
  const cross = (o: Point, a: Point, b: Point) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const lower: Point[] = [];
  for (const p of pts) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) lower.pop();
    lower.push(p);
  }
  const upper: Point[] = [];
  for (let i = n - 1; i >= 0; i--) {
    const p = pts[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) upper.pop();
    upper.push(p);
  }
  lower.pop();
  upper.pop();
  const hull = lower.concat(upper);
  if (polygonArea(hull) < 0) hull.reverse();
  return hull;
}

export function isConvex(p: readonly Point[]): boolean {
  const n = p.length;
  let sign = 0;
  for (let i = 0; i < n; i++) {
    const a = p[i];
    const b = p[(i + 1) % n];
    const c = p[(i + 2) % n];
    const z = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
    if (Math.abs(z) < 1e-9) return false;
    const s = z > 0 ? 1 : -1;
    if (sign === 0) sign = s;
    else if (s !== sign) return false;
  }
  return true;
}

/** Interior angles in degrees (convex polygon). */
export function interiorAngles(p: readonly Point[]): number[] {
  const n = p.length;
  const out: number[] = [];
  for (let i = 0; i < n; i++) {
    const prev = p[(i + n - 1) % n];
    const cur = p[i];
    const nxt = p[(i + 1) % n];
    const ax = prev.x - cur.x;
    const ay = prev.y - cur.y;
    const bx = nxt.x - cur.x;
    const by = nxt.y - cur.y;
    const c = (ax * bx + ay * by) / (Math.hypot(ax, ay) * Math.hypot(bx, by) || 1);
    out.push((Math.acos(Math.max(-1, Math.min(1, c))) * 180) / Math.PI);
  }
  return out;
}

/** Visvalingam–Whyatt: drop the vertex spanning the smallest triangle until `k` remain. */
export function reducePolygon(poly: readonly Point[], k = 4): Point[] | null {
  if (poly.length < k) return null;
  const pts = poly.slice();
  const tri = (a: Point, b: Point, c: Point) => Math.abs((b.x - a.x) * (c.y - a.y) - (c.x - a.x) * (b.y - a.y));
  while (pts.length > k) {
    let minA = Infinity;
    let mi = 0;
    const n = pts.length;
    for (let i = 0; i < n; i++) {
      const a = tri(pts[(i + n - 1) % n], pts[i], pts[(i + 1) % n]);
      if (a < minA) {
        minA = a;
        mi = i;
      }
    }
    pts.splice(mi, 1);
  }
  return pts;
}

/**
 * Order 4 points as TL, TR, BR, BL (clockwise on screen). Expects a convex quadrilateral in
 * any rotation/orientation; TL = corner with the smallest x + y.
 */
export function orderQuad(pts: readonly Point[]): Quad {
  const cx = (pts[0].x + pts[1].x + pts[2].x + pts[3].x) / 4;
  const cy = (pts[0].y + pts[1].y + pts[2].y + pts[3].y) / 4;
  const sorted = pts
    .map((p) => ({ p, a: Math.atan2(p.y - cy, p.x - cx) }))
    .sort((u, v) => u.a - v.a)
    .map((u) => u.p);
  // increasing atan2 with y down = clockwise on screen
  let start = 0;
  let best = Infinity;
  for (let i = 0; i < 4; i++) {
    const s = sorted[i].x + sorted[i].y;
    if (s < best) {
      best = s;
      start = i;
    }
  }
  const q: Point[] = [];
  for (let i = 0; i < 4; i++) {
    const p = sorted[(start + i) % 4];
    q.push({ x: p.x, y: p.y });
  }
  return q as Quad;
}

/** Is `p` inside the convex `q` (clockwise on the screen, see `orderQuad`), at least `margin` pixels from every side? */
export function pointInConvex(p: Point, q: Quad, margin: number): boolean {
  for (let i = 0; i < 4; i++) {
    const a = q[i];
    const b = q[(i + 1) % 4];
    const len = dist(a, b) || 1;
    const cross = ((b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x)) / len;
    if (cross < margin) return false;
  }
  return true;
}

/** The part of a convex polygon inside the picture (pixel centres 0 … w − 1, 0 … h − 1). */
export function clipToFrame(poly: readonly Point[], w: number, h: number): Point[] {
  let p = poly.slice();
  for (const [nx, ny, c] of [[1, 0, 0], [-1, 0, 1 - w], [0, 1, 0], [0, -1, 1 - h]]) {
    const kept: Point[] = [];
    for (let i = 0; i < p.length; i++) {
      const [a, b] = [p[i], p[(i + 1) % p.length]];
      const [da, db] = [nx * a.x + ny * a.y - c, nx * b.x + ny * b.y - c];
      if (da >= 0) kept.push(a);
      if (da * db < 0) kept.push({ x: a.x + ((b.x - a.x) * da) / (da - db), y: a.y + ((b.y - a.y) * da) / (da - db) });
    }
    p = kept;
  }
  return p;
}

/** Line in normal form n·p = c with |n| = 1. */
export interface Line {
  nx: number;
  ny: number;
  c: number;
}

export function lineThrough(a: Point, b: Point): Line {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = Math.hypot(dx, dy) || 1;
  const nx = -dy / len;
  const ny = dx / len;
  return { nx, ny, c: nx * a.x + ny * a.y };
}

export function intersectLines(l1: Line, l2: Line): Point | null {
  const det = l1.nx * l2.ny - l1.ny * l2.nx;
  if (Math.abs(det) < 1e-9) return null;
  return { x: (l1.c * l2.ny - l1.ny * l2.c) / det, y: (l1.nx * l2.c - l1.c * l2.nx) / det };
}

/** Weighted total-least-squares line through points (selected by `sel`). */
export function fitLine(
  xs: ArrayLike<number>,
  ys: ArrayLike<number>,
  ws: ArrayLike<number>,
  sel: ArrayLike<number>,
  count: number,
): Line | null {
  let sw = 0;
  let mx = 0;
  let my = 0;
  for (let k = 0; k < count; k++) {
    const i = sel[k];
    const w = ws[i];
    sw += w;
    mx += w * xs[i];
    my += w * ys[i];
  }
  if (sw <= 0) return null;
  mx /= sw;
  my /= sw;
  let sxx = 0;
  let syy = 0;
  let sxy = 0;
  for (let k = 0; k < count; k++) {
    const i = sel[k];
    const w = ws[i];
    const dx = xs[i] - mx;
    const dy = ys[i] - my;
    sxx += w * dx * dx;
    syy += w * dy * dy;
    sxy += w * dx * dy;
  }
  const theta = 0.5 * Math.atan2(2 * sxy, sxx - syy); // direction of largest variance
  const nx = -Math.sin(theta);
  const ny = Math.cos(theta);
  return { nx, ny, c: nx * mx + ny * my };
}

/** Rasterize a polygon: 1 where the pixel center is inside (even-odd rule). */
export function polygonMask(poly: readonly Point[], w: number, h: number): Uint8Array {
  const mask = new Uint8Array(w * h);
  const n = poly.length;
  const xs: number[] = [];
  let minY = Infinity;
  let maxY = -Infinity;
  for (const p of poly) {
    if (p.y < minY) minY = p.y;
    if (p.y > maxY) maxY = p.y;
  }
  const y0 = Math.max(0, Math.floor(minY - 0.5));
  const y1 = Math.min(h - 1, Math.ceil(maxY));
  for (let y = y0; y <= y1; y++) {
    const yc = y + 0.5;
    xs.length = 0;
    for (let i = 0; i < n; i++) {
      const a = poly[i];
      const b = poly[(i + 1) % n];
      if ((a.y <= yc && b.y > yc) || (b.y <= yc && a.y > yc)) {
        xs.push(a.x + ((yc - a.y) * (b.x - a.x)) / (b.y - a.y));
      }
    }
    xs.sort((u, v) => u - v);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const xa = Math.max(0, Math.ceil(xs[k] - 0.5));
      const xb = Math.min(w - 1, Math.ceil(xs[k + 1] - 0.5) - 1);
      if (xb >= xa) mask.fill(1, y * w + xa, y * w + xb + 1);
    }
  }
  return mask;
}

// ---------------------------------------------------------------------------
// Homography (projective transform), row-major 3×3 with h[8] = 1.
// ---------------------------------------------------------------------------

function solveLinear(A: Float64Array, b: Float64Array, n: number): Float64Array | null {
  // Gaussian elimination with partial pivoting; A is n×n row-major (destroyed).
  for (let col = 0; col < n; col++) {
    let piv = col;
    let best = Math.abs(A[col * n + col]);
    for (let r = col + 1; r < n; r++) {
      const v = Math.abs(A[r * n + col]);
      if (v > best) {
        best = v;
        piv = r;
      }
    }
    if (best < 1e-12) return null;
    if (piv !== col) {
      for (let c = 0; c < n; c++) {
        const t = A[col * n + c];
        A[col * n + c] = A[piv * n + c];
        A[piv * n + c] = t;
      }
      const t = b[col];
      b[col] = b[piv];
      b[piv] = t;
    }
    const d = A[col * n + col];
    for (let r = col + 1; r < n; r++) {
      const f = A[r * n + col] / d;
      if (f === 0) continue;
      for (let c = col; c < n; c++) A[r * n + c] -= f * A[col * n + c];
      b[r] -= f * b[col];
    }
  }
  const x = new Float64Array(n);
  for (let r = n - 1; r >= 0; r--) {
    let s = b[r];
    for (let c = r + 1; c < n; c++) s -= A[r * n + c] * x[c];
    x[r] = s / A[r * n + r];
  }
  return x;
}

function normalizer(pts: readonly Point[]): { s: number; cx: number; cy: number } {
  let cx = 0;
  let cy = 0;
  for (const p of pts) {
    cx += p.x;
    cy += p.y;
  }
  cx /= pts.length;
  cy /= pts.length;
  let d = 0;
  for (const p of pts) d += Math.hypot(p.x - cx, p.y - cy);
  d /= pts.length;
  return { s: d > 0 ? Math.SQRT2 / d : 1, cx, cy };
}

/** 3×3 homography H (row-major, H[8] = 1) with H·src[i] ∝ dst[i], from 4 correspondences. */
export function computeHomography(src: readonly Point[], dst: readonly Point[]): number[] | null {
  if (src.length !== 4 || dst.length !== 4) return null;
  const ns = normalizer(src);
  const nd = normalizer(dst);
  const A = new Float64Array(64);
  const b = new Float64Array(8);
  for (let i = 0; i < 4; i++) {
    const x = (src[i].x - ns.cx) * ns.s;
    const y = (src[i].y - ns.cy) * ns.s;
    const u = (dst[i].x - nd.cx) * nd.s;
    const v = (dst[i].y - nd.cy) * nd.s;
    const r1 = 2 * i * 8;
    const r2 = r1 + 8;
    A[r1] = x;
    A[r1 + 1] = y;
    A[r1 + 2] = 1;
    A[r1 + 6] = -u * x;
    A[r1 + 7] = -u * y;
    b[2 * i] = u;
    A[r2 + 3] = x;
    A[r2 + 4] = y;
    A[r2 + 5] = 1;
    A[r2 + 6] = -v * x;
    A[r2 + 7] = -v * y;
    b[2 * i + 1] = v;
  }
  const h = solveLinear(A, b, 8);
  if (!h) return null;
  const Hn = [h[0], h[1], h[2], h[3], h[4], h[5], h[6], h[7], 1];
  // H = Td^-1 · Hn · Ts
  const Ts = [ns.s, 0, -ns.s * ns.cx, 0, ns.s, -ns.s * ns.cy, 0, 0, 1];
  const TdInv = [1 / nd.s, 0, nd.cx, 0, 1 / nd.s, nd.cy, 0, 0, 1];
  const H = mul3(TdInv, mul3(Hn, Ts));
  const k = H[8];
  if (!Number.isFinite(k) || Math.abs(k) < 1e-14) return null;
  for (let i = 0; i < 9; i++) H[i] /= k;
  return H.every(Number.isFinite) ? H : null;
}

export function mul3(a: readonly number[], b: readonly number[]): number[] {
  const o = new Array<number>(9);
  for (let r = 0; r < 3; r++) {
    for (let c = 0; c < 3; c++) {
      o[r * 3 + c] = a[r * 3] * b[c] + a[r * 3 + 1] * b[3 + c] + a[r * 3 + 2] * b[6 + c];
    }
  }
  return o;
}

export function invert3(m: readonly number[]): number[] | null {
  const [a, b, c, d, e, f, g, h, i] = m;
  const A = e * i - f * h;
  const B = -(d * i - f * g);
  const C = d * h - e * g;
  const det = a * A + b * B + c * C;
  if (Math.abs(det) < 1e-14) return null;
  const inv = [A, -(b * i - c * h), b * f - c * e, B, a * i - c * g, -(a * f - c * d), C, -(a * h - b * g), a * e - b * d];
  return inv.map((v) => v / det);
}

export function applyHomography(H: readonly number[], p: Point): Point {
  const z = H[6] * p.x + H[7] * p.y + H[8];
  return { x: (H[0] * p.x + H[1] * p.y + H[2]) / z, y: (H[3] * p.x + H[4] * p.y + H[5]) / z };
}
