/** Bench-side geometry (independent of the library): homographies, camera poses, polygons. */

export interface Pt {
  x: number;
  y: number;
}
export type Quad4 = [Pt, Pt, Pt, Pt];
/** Row-major 3×3. */
export type Mat3 = number[];

export function applyH(H: Mat3, x: number, y: number): Pt {
  const w = H[6] * x + H[7] * y + H[8];
  return { x: (H[0] * x + H[1] * y + H[2]) / w, y: (H[3] * x + H[4] * y + H[5]) / w };
}

export function mul3(a: Mat3, b: Mat3): Mat3 {
  const o = new Array(9).fill(0);
  for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) for (let k = 0; k < 3; k++) o[r * 3 + c] += a[r * 3 + k] * b[k * 3 + c];
  return o;
}

export function inv3(m: Mat3): Mat3 {
  const [a, b, c, d, e, f, g, h, i] = m;
  const A = e * i - f * h;
  const B = -(d * i - f * g);
  const C = d * h - e * g;
  const det = a * A + b * B + c * C;
  if (Math.abs(det) < 1e-18) throw new Error("singular matrix");
  const D = -(b * i - c * h);
  const E = a * i - c * g;
  const F = -(a * h - b * g);
  const G = b * f - c * e;
  const Hh = -(a * f - c * d);
  const I = a * e - b * d;
  return [A / det, D / det, G / det, B / det, E / det, Hh / det, C / det, F / det, I / det];
}

/** Homography mapping src[i] → dst[i] (4 points), solved by Gaussian elimination (8×8). */
export function homography(src: Pt[], dst: Pt[]): Mat3 {
  const A: number[][] = [];
  const bv: number[] = [];
  for (let i = 0; i < 4; i++) {
    const { x, y } = src[i];
    const { x: u, y: v } = dst[i];
    A.push([x, y, 1, 0, 0, 0, -u * x, -u * y]);
    bv.push(u);
    A.push([0, 0, 0, x, y, 1, -v * x, -v * y]);
    bv.push(v);
  }
  const n = 8;
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r;
    [A[c], A[p]] = [A[p], A[c]];
    [bv[c], bv[p]] = [bv[p], bv[c]];
    const d = A[c][c];
    if (Math.abs(d) < 1e-14) throw new Error("degenerate homography");
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const f = A[r][c] / d;
      if (f === 0) continue;
      for (let k = c; k < n; k++) A[r][k] -= f * A[c][k];
      bv[r] -= f * bv[c];
    }
  }
  const h = bv.map((v, i) => v / A[i][i]);
  return [h[0], h[1], h[2], h[3], h[4], h[5], h[6], h[7], 1];
}

export function rectQuad(w: number, h: number): Quad4 {
  return [
    { x: 0, y: 0 },
    { x: w, y: 0 },
    { x: w, y: h },
    { x: 0, y: h },
  ];
}

export function mapQuad(H: Mat3, q: Pt[]): Quad4 {
  return q.map((p) => applyH(H, p.x, p.y)) as Quad4;
}

export function dist(a: Pt, b: Pt): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

export function polyArea(p: Pt[]): number {
  let s = 0;
  for (let i = 0; i < p.length; i++) {
    const a = p[i];
    const b = p[(i + 1) % p.length];
    s += a.x * b.y - b.x * a.y;
  }
  return s / 2;
}

/** Sutherland–Hodgman clip of subject by a convex clip polygon (both CCW or both CW). */
function clipPoly(subject: Pt[], clip: Pt[]): Pt[] {
  let out = subject;
  const sgn = Math.sign(polyArea(clip)) || 1;
  for (let i = 0; i < clip.length && out.length; i++) {
    const a = clip[i];
    const b = clip[(i + 1) % clip.length];
    const inside = (p: Pt) => sgn * ((b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x)) >= 0;
    const inter = (p: Pt, q: Pt): Pt => {
      const x1 = p.x;
      const y1 = p.y;
      const x2 = q.x;
      const y2 = q.y;
      const den = (x1 - x2) * (a.y - b.y) - (y1 - y2) * (a.x - b.x);
      const t = ((x1 - a.x) * (a.y - b.y) - (y1 - a.y) * (a.x - b.x)) / (den || 1e-12);
      return { x: x1 + t * (x2 - x1), y: y1 + t * (y2 - y1) };
    };
    const inp = out;
    out = [];
    for (let k = 0; k < inp.length; k++) {
      const cur = inp[k];
      const prev = inp[(k + inp.length - 1) % inp.length];
      const ci = inside(cur);
      const pi = inside(prev);
      if (ci) {
        if (!pi) out.push(inter(prev, cur));
        out.push(cur);
      } else if (pi) out.push(inter(prev, cur));
    }
  }
  return out;
}

/** IoU of two convex quads. */
export function quadIoU(a: Pt[], b: Pt[]): number {
  const A = Math.abs(polyArea(a));
  const B = Math.abs(polyArea(b));
  // make orientations consistent
  const aa = polyArea(a) < 0 ? a.slice().reverse() : a;
  const bb = polyArea(b) < 0 ? b.slice().reverse() : b;
  const I = Math.abs(polyArea(clipPoly(aa, bb)));
  return I / Math.max(1e-9, A + B - I);
}

/** Max corner error after the best cyclic alignment of corners. */
export function cornerErrors(gt: Pt[], det: Pt[]): { max: number; mean: number; errors: number[] } {
  let best: number[] | null = null;
  for (let s = 0; s < 4; s++) {
    for (const rev of [false, true]) {
      const errs: number[] = [];
      for (let i = 0; i < 4; i++) {
        const j = rev ? (s - i + 8) % 4 : (s + i) % 4;
        errs.push(dist(gt[i], det[j]));
      }
      if (!best || errs.reduce((a, b) => a + b) < best.reduce((a, b) => a + b)) best = errs;
    }
  }
  const e = best!;
  return { max: Math.max(...e), mean: e.reduce((a, b) => a + b) / 4, errors: e };
}

// ---------------------------------------------------------------------------------------------
// Camera model
// ---------------------------------------------------------------------------------------------

export type Vec3 = [number, number, number];
export type Mat3x3 = number[]; // row-major

export function rotAxis(axis: Vec3, ang: number): Mat3x3 {
  const [x, y, z] = axis;
  const n = Math.hypot(x, y, z);
  const ux = x / n;
  const uy = y / n;
  const uz = z / n;
  const c = Math.cos(ang);
  const s = Math.sin(ang);
  const t = 1 - c;
  return [
    t * ux * ux + c,
    t * ux * uy - s * uz,
    t * ux * uz + s * uy,
    t * ux * uy + s * uz,
    t * uy * uy + c,
    t * uy * uz - s * ux,
    t * ux * uz - s * uy,
    t * uy * uz + s * ux,
    t * uz * uz + c,
  ];
}

export function mulRV(R: Mat3x3, v: Vec3): Vec3 {
  return [R[0] * v[0] + R[1] * v[1] + R[2] * v[2], R[3] * v[0] + R[4] * v[1] + R[5] * v[2], R[6] * v[0] + R[7] * v[1] + R[8] * v[2]];
}

export interface Camera {
  f: number;
  cx: number;
  cy: number;
  R: Mat3x3;
  T: Vec3;
}

/** Project a world point (mm, document frame: x right, y down, z toward the camera). */
export function project(cam: Camera, p: Vec3): Pt & { z: number } {
  const local: Vec3 = [p[0], p[1], -p[2]];
  const c = mulRV(cam.R, local);
  const X = c[0] + cam.T[0];
  const Y = c[1] + cam.T[1];
  const Z = c[2] + cam.T[2];
  return { x: (cam.f * X) / Z + cam.cx, y: (cam.f * Y) / Z + cam.cy, z: Z };
}

/** Homography for the z = 0 plane: world mm (x, y) → image px. */
export function planeHomography(cam: Camera): Mat3 {
  const { f, cx, cy, R, T } = cam;
  const K = [f, 0, cx, 0, f, cy, 0, 0, 1];
  const M = [R[0], R[1], T[0], R[3], R[4], T[1], R[6], R[7], T[2]];
  return mul3(K, M);
}
