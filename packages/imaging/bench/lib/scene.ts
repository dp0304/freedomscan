/**
 * Phone-photo simulator (own math — the library under test is never used to make test data).
 *
 * Pipeline per scene, in linear light where it matters:
 *   background texture (wood / cloth / white table / wall / granite) + optional desk clutter
 *   → document placed by a pinhole camera (focal 0.722 × long side ≈ 26 mm-equivalent main
 *     camera) with tilt about a random in-plane axis, yaw and distance; planar documents use the
 *     exact plane homography, book spreads a rasterized 3D mesh (cylindrical curl, arc length
 *     preserved) with Lambert shading + gutter occlusion; trilinear mip-mapped texture sampling
 *   → contact shadow, cast shadow (soft, bluish), illumination gradient, vignetting, glare
 *   → LCD sub-pixel emission + Bayer CFA mosaic/demosaic (screen scenes, real colour moiré)
 *   → white-balance cast → sRGB → defocus / motion blur → ISP sharpening → signal-dependent
 *     luma + chroma noise. The caller then JPEG-encodes it in Chrome (camera output).
 */
import type { GroundTruth } from "./gt.ts";
import {
  applyH,
  type Camera,
  homography,
  inv3,
  type Mat3,
  mul3,
  planeHomography,
  project,
  type Pt,
  type Quad4,
  rotAxis,
  type Vec3,
} from "./geometry.ts";
import type { Img } from "./img.ts";
import { buildMips, sampleTex } from "./mips.ts";
import { normalTable, Rng } from "./rng.ts";

export type Background = "wood" | "darkwood" | "cloth" | "white" | "wall" | "granite";

export interface SceneSpec {
  id: string;
  docId: string;
  scenario: string;
  variant: string;
  width: number;
  height: number;
  background: Background;
  clutter?: boolean;
  tiltDeg: number;
  tiltAxisDeg: number;
  yawDeg: number;
  /** Fraction of the frame the object's bounding box should fill. */
  fill: number;
  /** Centre offset as a fraction of the frame size. */
  offset?: [number, number];
  /** Receipt segment: doc v-range (fractions) spanning the frame height. */
  segment?: [number, number];
  /** Paper white in linear light (0.6 ≈ sRGB 203, 0.75 ≈ 225). */
  exposure: number;
  gradient: number;
  gradientAngleDeg: number;
  vignette: number;
  wb: [number, number, number];
  shadow?: { strength: number; softness: number; side: "bottom" | "left" | "right" | "top"; depth: number; from: number; to: number };
  glare?: { u: number; v: number; radius: number; strength: number; aspect?: number };
  noise: number;
  chromaNoise: number;
  blur: number;
  motion?: { len: number; angleDeg: number };
  sharpen: number;
  jpegQ: number;
  /** Extra rim around the document on the same plane (book cover, board frame, passport booklet) in mm: top,right,bottom,left. */
  border?: { mm: [number, number, number, number]; color: [number, number, number]; fold?: boolean };
  curl?: { alpha0Deg: number; tauMm: number; droopDeg: number };
  fingers?: boolean;
  lcd?: { brightness: number };
  physicalMm?: [number, number];
  /** Contact-shadow thickness (mm) — thicker for books. */
  thicknessMm?: number;
}

export interface MeshTruth {
  cols: number;
  rows: number;
  /** Per vertex: doc u, v (px), scene x, y (px), camera depth. */
  u: number[];
  v: number[];
  x: number[];
  y: number[];
  z: number[];
}

export interface SceneTruth {
  id: string;
  docId: string;
  scenario: string;
  variant: string;
  width: number;
  height: number;
  docPx: [number, number];
  docMm: [number, number];
  /** Corners of the (visible) document in scene px: TL, TR, BR, BL. */
  quad: Quad4;
  /** Planar: doc px → scene px. */
  H?: Mat3;
  mesh?: MeshTruth;
  /** Receipt segments: visible doc v-range (px). */
  segment?: [number, number];
  fingerPolys?: Pt[][];
  flags: { glare: boolean; shadow: boolean; blur: boolean; dark: boolean; moire: boolean; curl: boolean; fingers: boolean };
  spec: SceneSpec;
}

// ---------------------------------------------------------------------------------------------
// colour helpers
// ---------------------------------------------------------------------------------------------

const S2L = new Float32Array(1021);
for (let i = 0; i < S2L.length; i++) {
  const v = i / 4 / 255;
  S2L[i] = v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
}
const L2S_N = 16384;
const L2S = new Float32Array(L2S_N + 1);
for (let i = 0; i <= L2S_N; i++) {
  const v = i / L2S_N;
  L2S[i] = 255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055);
}
function s2l(v: number): number {
  const i = (v * 4 + 0.5) | 0;
  return S2L[i < 0 ? 0 : i > 1020 ? 1020 : i];
}
function l2s(v: number): number {
  const i = (v * L2S_N + 0.5) | 0;
  return L2S[i < 0 ? 0 : i > L2S_N ? L2S_N : i];
}
function srgbToLin(c: [number, number, number]): [number, number, number] {
  return [s2l(c[0]), s2l(c[1]), s2l(c[2])];
}

// ---------------------------------------------------------------------------------------------
// noise
// ---------------------------------------------------------------------------------------------

function hash2(ix: number, iy: number, seed: number): number {
  let h = (Math.imul(ix, 374761393) + Math.imul(iy, 668265263) + Math.imul(seed, 1442695041)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h & 0xffff) / 65535;
}

function vnoise(x: number, y: number, seed: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);
  const a = hash2(ix, iy, seed);
  const b = hash2(ix + 1, iy, seed);
  const c = hash2(ix, iy + 1, seed);
  const d = hash2(ix + 1, iy + 1, seed);
  return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
}

function fbm(x: number, y: number, seed: number, oct: number): number {
  let s = 0;
  let a = 0.5;
  let f = 1;
  let n = 0;
  for (let o = 0; o < oct; o++) {
    s += a * vnoise(x * f, y * f, seed + o * 17);
    n += a;
    a *= 0.5;
    f *= 2.03;
  }
  return s / n;
}

// ---------------------------------------------------------------------------------------------
// planes
// ---------------------------------------------------------------------------------------------

interface Rgb3 {
  w: number;
  h: number;
  r: Float32Array;
  g: Float32Array;
  b: Float32Array;
}

function newRgb(w: number, h: number): Rgb3 {
  return { w, h, r: new Float32Array(w * h), g: new Float32Array(w * h), b: new Float32Array(w * h) };
}

/** Upsample a half-resolution RGB to full size (bilinear). */
function upsample2(src: Rgb3, w: number, h: number): Rgb3 {
  const out = newRgb(w, h);
  const sx = src.w / w;
  const sy = src.h / h;
  for (let y = 0; y < h; y++) {
    const fy = Math.min(src.h - 1, Math.max(0, (y + 0.5) * sy - 0.5));
    const y0 = fy | 0;
    const y1 = Math.min(src.h - 1, y0 + 1);
    const ty = fy - y0;
    for (let x = 0; x < w; x++) {
      const fx = Math.min(src.w - 1, Math.max(0, (x + 0.5) * sx - 0.5));
      const x0 = fx | 0;
      const x1 = Math.min(src.w - 1, x0 + 1);
      const tx = fx - x0;
      const i00 = y0 * src.w + x0;
      const i10 = y0 * src.w + x1;
      const i01 = y1 * src.w + x0;
      const i11 = y1 * src.w + x1;
      const o = y * w + x;
      for (const k of ["r", "g", "b"] as const) {
        const p = src[k];
        const a = p[i00] + (p[i10] - p[i00]) * tx;
        const b = p[i01] + (p[i11] - p[i01]) * tx;
        out[k][o] = a + (b - a) * ty;
      }
    }
  }
  return out;
}

function blurPlaneInPlace(p: Float32Array, w: number, h: number, sigma: number): void {
  if (sigma <= 0.1) return;
  const r = Math.max(1, Math.ceil(sigma * 3));
  const k = new Float32Array(2 * r + 1);
  let s = 0;
  for (let i = -r; i <= r; i++) {
    k[i + r] = Math.exp((-i * i) / (2 * sigma * sigma));
    s += k[i + r];
  }
  for (let i = 0; i < k.length; i++) k[i] /= s;
  const tmp = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      let acc = 0;
      for (let i = -r; i <= r; i++) {
        let xx = x + i;
        xx = xx < 0 ? 0 : xx >= w ? w - 1 : xx;
        acc += p[row + xx] * k[i + r];
      }
      tmp[row + x] = acc;
    }
  }
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let acc = 0;
      for (let i = -r; i <= r; i++) {
        let yy = y + i;
        yy = yy < 0 ? 0 : yy >= h ? h - 1 : yy;
        acc += tmp[yy * w + x] * k[i + r];
      }
      p[y * w + x] = acc;
    }
  }
}

// ---------------------------------------------------------------------------------------------
// backgrounds (linear RGB)
// ---------------------------------------------------------------------------------------------

function makeBackground(kind: Background, W: number, H: number, rng: Rng): Rgb3 {
  const seed = rng.int(1, 1e6);
  const hw = Math.ceil(W / 2);
  const hh = Math.ceil(H / 2);
  const half = newRgb(hw, hh);
  const k = 4032 / Math.max(W, H); // feature scale relative to a 12 MP frame
  const ang = rng.range(-0.4, 0.4) + (rng.next() < 0.5 ? 0 : Math.PI / 2);
  const ca = Math.cos(ang);
  const sa = Math.sin(ang);
  const light = srgbToLin(kind === "darkwood" ? [120, 78, 50] : [204, 150, 102]);
  const dark = srgbToLin(kind === "darkwood" ? [66, 40, 25] : [146, 92, 55]);
  const cloth = srgbToLin([50, 52, 60]);
  const white = srgbToLin([236, 236, 232]);
  const wall = srgbToLin([226, 214, 194]);
  const plank = 700 / k;
  for (let y = 0; y < hh; y++) {
    for (let x = 0; x < hw; x++) {
      const X = x * 2 * k;
      const Y = y * 2 * k;
      const i = y * hw + x;
      let r = 0;
      let g = 0;
      let b = 0;
      if (kind === "wood" || kind === "darkwood") {
        const s = X * ca + Y * sa;
        const t = -X * sa + Y * ca;
        const warp = 60 * fbm(X / 900, Y / 900, seed, 3);
        const ring = 0.5 + 0.5 * Math.sin(((t + warp) * 2 * Math.PI) / 52 + 4 * vnoise(s / 1400, t / 160, seed + 5));
        const streak = vnoise(s / 500, t / 3.2, seed + 9);
        const m = Math.min(1, Math.max(0, 0.55 * ring ** 1.6 + 0.45 * streak));
        const seam = Math.abs(((t / k) % plank) + plank) % plank < 3 / k ? 0.55 : 1;
        r = (light[0] + (dark[0] - light[0]) * m) * seam;
        g = (light[1] + (dark[1] - light[1]) * m) * seam;
        b = (light[2] + (dark[2] - light[2]) * m) * seam;
      } else if (kind === "cloth") {
        const fold = 0.75 + 0.5 * fbm(X / 1400, Y / 1400, seed, 3);
        const weave = 0.92 + 0.08 * Math.sin(X * 1.1) * Math.sin(Y * 1.1);
        const f = fold * weave * (0.95 + 0.1 * vnoise(X / 6, Y / 6, seed + 3));
        r = cloth[0] * f;
        g = cloth[1] * f;
        b = cloth[2] * f;
      } else if (kind === "white") {
        const f = 0.985 + 0.03 * fbm(X / 1200, Y / 1200, seed, 3) + 0.01 * vnoise(X / 5, Y / 5, seed + 2);
        r = white[0] * f;
        g = white[1] * f;
        b = white[2] * f;
      } else if (kind === "wall") {
        const f = 0.96 + 0.06 * fbm(X / 1600, Y / 1600, seed, 3) + 0.025 * vnoise(X / 4, Y / 4, seed + 4);
        r = wall[0] * f;
        g = wall[1] * f;
        b = wall[2] * f;
      } else {
        // granite: speckles
        const v = vnoise(X / 7, Y / 7, seed) * 0.65 + vnoise(X / 19, Y / 19, seed + 1) * 0.35;
        const w2 = vnoise(X / 3, Y / 3, seed + 2);
        let c: [number, number, number];
        if (v > 0.72 && w2 > 0.4) c = [0.62, 0.6, 0.58];
        else if (v < 0.3) c = [0.025, 0.024, 0.024];
        else if (w2 > 0.82) c = [0.36, 0.22, 0.2];
        else c = [0.16 + 0.08 * w2, 0.155 + 0.08 * w2, 0.15 + 0.08 * w2];
        r = c[0];
        g = c[1];
        b = c[2];
      }
      half.r[i] = r;
      half.g[i] = g;
      half.b[i] = b;
    }
  }
  return upsample2(half, W, H);
}

// ---------------------------------------------------------------------------------------------
// camera pose solving
// ---------------------------------------------------------------------------------------------

function solveCamera(spec: SceneSpec, pts: Vec3[], fit: { fillX: number; fillY: number; cx: number; cy: number }): Camera {
  const W = spec.width;
  const H = spec.height;
  const f = 0.722 * Math.max(W, H);
  const tilt = (spec.tiltDeg * Math.PI) / 180;
  const axisA = (spec.tiltAxisDeg * Math.PI) / 180;
  const yaw = (spec.yawDeg * Math.PI) / 180;
  const R = mul3(rotAxis([Math.cos(axisA), Math.sin(axisA), 0], tilt), rotAxis([0, 0, 1], yaw));
  const cam: Camera = { f, cx: W / 2, cy: H / 2, R, T: [0, 0, 1000] };
  for (let it = 0; it < 30; it++) {
    const pr = pts.map((p) => project(cam, p));
    let x0 = Infinity;
    let y0 = Infinity;
    let x1 = -Infinity;
    let y1 = -Infinity;
    for (const p of pr) {
      x0 = Math.min(x0, p.x);
      y0 = Math.min(y0, p.y);
      x1 = Math.max(x1, p.x);
      y1 = Math.max(y1, p.y);
    }
    const s = Math.max((x1 - x0) / (fit.fillX * W), (y1 - y0) / (fit.fillY * H));
    const D = cam.T[2];
    cam.T[2] = D * (1 + (s - 1) * 0.8);
    const k = cam.T[2] / D;
    cam.T[0] *= k;
    cam.T[1] *= k;
    const ex = fit.cx - (x0 + x1) / 2;
    const ey = fit.cy - (y0 + y1) / 2;
    cam.T[0] += (ex * cam.T[2]) / f;
    cam.T[1] += (ey * cam.T[2]) / f;
    if (Math.abs(s - 1) < 1e-4 && Math.abs(ex) < 0.05 && Math.abs(ey) < 0.05) break;
  }
  return cam;
}

// ---------------------------------------------------------------------------------------------
// rasterization helpers
// ---------------------------------------------------------------------------------------------

/** Fill polygon (scene px) into a mask at `scale` (coverage 0/1 on pixel centres). */
function fillPolygon(mask: Float32Array, w: number, h: number, poly: Pt[], scale: number, value = 1): void {
  let y0 = Infinity;
  let y1 = -Infinity;
  for (const p of poly) {
    y0 = Math.min(y0, p.y * scale);
    y1 = Math.max(y1, p.y * scale);
  }
  for (let y = Math.max(0, Math.floor(y0)); y <= Math.min(h - 1, Math.ceil(y1)); y++) {
    const yc = y + 0.5;
    const xs: number[] = [];
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i];
      const b = poly[(i + 1) % poly.length];
      const ay = a.y * scale;
      const by = b.y * scale;
      if ((ay <= yc && by > yc) || (by <= yc && ay > yc)) xs.push(a.x * scale + ((yc - ay) / (by - ay)) * (b.x - a.x) * scale);
    }
    xs.sort((p, q) => p - q);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      for (let x = Math.max(0, Math.ceil(xs[k] - 0.5)); x <= Math.min(w - 1, Math.floor(xs[k + 1] - 0.5)); x++) mask[y * w + x] = value;
    }
  }
}

function capsulePoly(a: Pt, b: Pt, r: number, n = 12): Pt[] {
  const ang = Math.atan2(b.y - a.y, b.x - a.x);
  const pts: Pt[] = [];
  for (let i = 0; i <= n; i++) {
    const t = ang + Math.PI / 2 + (i / n) * Math.PI;
    pts.push({ x: a.x + r * Math.cos(t), y: a.y + r * Math.sin(t) });
  }
  for (let i = 0; i <= n; i++) {
    const t = ang - Math.PI / 2 + (i / n) * Math.PI;
    pts.push({ x: b.x + r * Math.cos(t), y: b.y + r * Math.sin(t) });
  }
  return pts;
}

/** Rasterize a projected mesh: per-pixel doc u, v (NaN outside), depth test, optional shading. */
export function rasterizeMesh(
  mesh: MeshTruth,
  W: number,
  H: number,
  scale = 1,
  shade?: number[],
): { u: Float32Array; v: Float32Array; s: Float32Array | null } {
  const n = W * H;
  const U = new Float32Array(n).fill(NaN);
  const V = new Float32Array(n).fill(NaN);
  const S = shade ? new Float32Array(n) : null;
  const Z = new Float32Array(n).fill(Infinity);
  const { cols, rows } = mesh;
  const tri = (i0: number, i1: number, i2: number) => {
    const x0 = mesh.x[i0] * scale;
    const y0 = mesh.y[i0] * scale;
    const x1 = mesh.x[i1] * scale;
    const y1 = mesh.y[i1] * scale;
    const x2 = mesh.x[i2] * scale;
    const y2 = mesh.y[i2] * scale;
    const den = (y1 - y2) * (x0 - x2) + (x2 - x1) * (y0 - y2);
    if (Math.abs(den) < 1e-9) return;
    const bx0 = Math.max(0, Math.floor(Math.min(x0, x1, x2)));
    const bx1 = Math.min(W - 1, Math.ceil(Math.max(x0, x1, x2)));
    const by0 = Math.max(0, Math.floor(Math.min(y0, y1, y2)));
    const by1 = Math.min(H - 1, Math.ceil(Math.max(y0, y1, y2)));
    for (let y = by0; y <= by1; y++) {
      const py = y + 0.5;
      for (let x = bx0; x <= bx1; x++) {
        const px = x + 0.5;
        const l0 = ((y1 - y2) * (px - x2) + (x2 - x1) * (py - y2)) / den;
        const l1 = ((y2 - y0) * (px - x2) + (x0 - x2) * (py - y2)) / den;
        const l2 = 1 - l0 - l1;
        if (l0 < -1e-6 || l1 < -1e-6 || l2 < -1e-6) continue;
        const i = y * W + x;
        const z = l0 * mesh.z[i0] + l1 * mesh.z[i1] + l2 * mesh.z[i2];
        if (z >= Z[i]) continue;
        Z[i] = z;
        U[i] = l0 * mesh.u[i0] + l1 * mesh.u[i1] + l2 * mesh.u[i2];
        V[i] = l0 * mesh.v[i0] + l1 * mesh.v[i1] + l2 * mesh.v[i2];
        if (S && shade) S[i] = l0 * shade[i0] + l1 * shade[i1] + l2 * shade[i2];
      }
    }
  };
  for (let r = 0; r + 1 < rows; r++) {
    for (let c = 0; c + 1 < cols; c++) {
      const a = r * cols + c;
      const b = a + 1;
      const d = a + cols;
      const e = d + 1;
      tri(a, b, e);
      tri(a, e, d);
    }
  }
  return { u: U, v: V, s: S };
}

// ---------------------------------------------------------------------------------------------
// main entry
// ---------------------------------------------------------------------------------------------

export function synthesize(spec: SceneSpec, gt: GroundTruth): { image: Img; truth: SceneTruth } {
  const rng = new Rng("scene:" + spec.id);
  const W = spec.width;
  const H = spec.height;
  const N = W * H;
  const tex = gt.texture;
  const Wd = tex.width;
  const Hd = tex.height;
  const [Wmm, Hmm] = spec.physicalMm ?? [gt.spec.widthMm, gt.spec.heightMm];
  const pxmm = Wd / Wmm;
  const border = spec.border?.mm ?? [0, 0, 0, 0];

  // ---- camera ----
  const framePts: Vec3[] = [];
  if (spec.segment) {
    const [a, b] = spec.segment;
    for (const [x, y] of [
      [0, a * Hmm],
      [Wmm, a * Hmm],
      [Wmm, b * Hmm],
      [0, b * Hmm],
    ])
      framePts.push([x - Wmm / 2, y - Hmm / 2, 0]);
  } else {
    for (const [x, y] of [
      [-border[3], -border[0]],
      [Wmm + border[1], -border[0]],
      [Wmm + border[1], Hmm + border[2]],
      [-border[3], Hmm + border[2]],
    ])
      framePts.push([x - Wmm / 2, y - Hmm / 2, 0]);
  }
  const off = spec.offset ?? [0, 0];
  const fit = spec.segment
    ? { fillX: 5, fillY: spec.fill, cx: W / 2 + off[0] * W, cy: H / 2 + off[1] * H }
    : { fillX: spec.fill, fillY: spec.fill, cx: W / 2 + off[0] * W, cy: H / 2 + off[1] * H };
  const cam = solveCamera(spec, framePts, fit);
  // plane homography: world mm (x, y) → scene px; doc px → world mm
  const Hw = planeHomography(cam);
  const A = [1 / pxmm, 0, -Wmm / 2, 0, 1 / pxmm, -Hmm / 2, 0, 0, 1];
  const Hdoc = mul3(Hw, A); // doc px → scene px (z = 0 plane)
  const Hinv = inv3(Hdoc);

  // ---- background ----
  const bg = makeBackground(spec.background, W, H, rng);
  const R = bg.r;
  const G = bg.g;
  const B = bg.b;
  const docMask = new Float32Array(N); // coverage of the document/object (for glossy glare / lcd)

  // clutter on the table plane (mm, doc-centred world coordinates)
  if (spec.clutter) {
    const objs: { poly: Pt[]; color: [number, number, number] }[] = [];
    const wp = (x: number, y: number) => applyH(Hw, x, y);
    const side = rng.sign();
    const px0 = side * (Wmm / 2 + border[1] + 28);
    const pen = capsulePoly(wp(px0, -Hmm * 0.3), wp(px0 + side * 12, Hmm * 0.25), 0, 8);
    const penA = wp(px0, -Hmm * 0.3);
    const penB = wp(px0 + side * 12, Hmm * 0.25);
    const rpx = Math.hypot(wp(px0 + 4.5, 0).x - wp(px0, 0).x, wp(px0 + 4.5, 0).y - wp(px0, 0).y);
    objs.push({ poly: capsulePoly(penA, penB, rpx), color: srgbToLin([30, 58, 150]) });
    void pen;
    const nx = -side * (Wmm / 2 + border[3] + 50);
    const ny = Hmm * 0.15;
    const ang = rng.range(-0.25, 0.25);
    const sq: Pt[] = [];
    for (const [dx, dy] of [
      [-38, -38],
      [38, -38],
      [38, 38],
      [-38, 38],
    ]) {
      sq.push(wp(nx + dx * Math.cos(ang) - dy * Math.sin(ang), ny + dx * Math.sin(ang) + dy * Math.cos(ang)));
    }
    objs.push({ poly: sq, color: srgbToLin([246, 222, 96]) });
    for (const o of objs) {
      const m = new Float32Array(N);
      fillPolygon(m, W, H, o.poly, 1);
      for (let i = 0; i < N; i++) {
        if (!m[i]) continue;
        R[i] = o.color[0];
        G[i] = o.color[1];
        B[i] = o.color[2];
      }
    }
  }

  const mips = buildMips(tex);
  const smp = new Float32Array(4);
  const borderLin = spec.border ? srgbToLin(spec.border.color) : null;
  const thick = spec.thicknessMm ?? (gt.spec.kind === "card" ? 0.8 : 0.25);
  let quad: Quad4;
  let meshTruth: MeshTruth | undefined;
  let fingerPolys: Pt[][] | undefined;

  if (!spec.curl) {
    // ---- planar document ----
    const [a, b, c, d, e, f, g, h, k] = Hinv;
    const bT = border[0] * pxmm;
    const bR = border[1] * pxmm;
    const bB = border[2] * pxmm;
    const bL = border[3] * pxmm;
    const lcd = spec.lcd;
    for (let y = 0; y < H; y++) {
      const Y = y + 0.5;
      for (let x = 0; x < W; x++) {
        const X = x + 0.5;
        const w = g * X + h * Y + k;
        const u = (a * X + b * Y + c) / w;
        const v = (d * X + e * Y + f) / w;
        // footprint (doc px per scene px)
        const dux = (a - u * g) / w;
        const duy = (b - u * h) / w;
        const dvx = (d - v * g) / w;
        const dvy = (e - v * h) / w;
        const rho = Math.max(Math.hypot(dux, dvx), Math.hypot(duy, dvy));
        const i = y * W + x;
        // signed distances (doc px) to the doc rect and the border rect
        const dDoc = Math.min(u, Wd - u, v, Hd - v);
        const dBor = Math.min(u + bL, Wd + bR - u, v + bT, Hd + bB - v);
        if (dBor < -rho * 1.5) {
          // outside: contact shadow of the object's edge
          const outMm = -dBor / pxmm;
          const sh = 1 - 0.45 * Math.exp(-outMm / Math.max(0.25, thick * 1.6));
          R[i] *= sh;
          G[i] *= sh;
          B[i] *= sh;
          continue;
        }
        const covB = Math.min(1, Math.max(0, dBor / rho + 0.5));
        const covD = Math.min(1, Math.max(0, dDoc / rho + 0.5));
        let ur = R[i];
        let ug = G[i];
        let ub = B[i];
        if (borderLin && covB > 0) {
          let br = borderLin[0];
          let bgc = borderLin[1];
          let bb = borderLin[2];
          if (spec.border?.fold && v < 0 && v > -1.2 * pxmm) {
            br *= 0.35;
            bgc *= 0.35;
            bb *= 0.35;
          }
          ur = ur * (1 - covB) + br * covB;
          ug = ug * (1 - covB) + bgc * covB;
          ub = ub * (1 - covB) + bb * covB;
        }
        if (covD > 0) {
          let tr: number;
          let tg: number;
          let tb: number;
          let ta: number;
          if (lcd) {
            // emissive sub-pixel stripes, 3×3 supersampling inside the camera pixel
            let sr = 0;
            let sg = 0;
            let sb = 0;
            for (let sj = 0; sj < 3; sj++) {
              for (let si = 0; si < 3; si++) {
                const XX = x + (si + 0.5) / 3;
                const YY = y + (sj + 0.5) / 3;
                const ww = g * XX + h * YY + k;
                const uu = (a * XX + b * YY + c) / ww;
                const vv = (d * XX + e * YY + f) / ww;
                const ix = Math.floor(uu);
                const iy = Math.floor(vv);
                if (ix < 0 || iy < 0 || ix >= Wd || iy >= Hd) continue;
                const fu = (uu - ix) * 3;
                const ch = fu | 0;
                const ff = fu - ch;
                const fv = vv - iy;
                if (ff < 0.12 || ff > 0.88 || fv < 0.06 || fv > 0.94) continue;
                const val = s2l(tex.data[(iy * Wd + ix) * 4 + ch]) * (3 / (0.76 * 0.88));
                if (ch === 0) sr += val;
                else if (ch === 1) sg += val;
                else sb += val;
              }
            }
            const br = lcd.brightness / 9;
            tr = sr * br;
            tg = sg * br;
            tb = sb * br;
            ta = 1;
            docMask[i] = covD;
          } else {
            sampleTex(mips, u, v, rho, smp);
            ta = smp[3] / 255;
            if (ta > 0.001) {
              tr = s2l(smp[0] / ta) * ta;
              tg = s2l(smp[1] / ta) * ta;
              tb = s2l(smp[2] / ta) * ta;
            } else {
              tr = tg = tb = 0;
            }
            docMask[i] = covD * ta;
          }
          const keep = 1 - covD * ta;
          ur = ur * keep + tr * covD;
          ug = ug * keep + tg * covD;
          ub = ub * keep + tb * covD;
        }
        R[i] = ur;
        G[i] = ug;
        B[i] = ub;
      }
    }
    quad = [applyH(Hdoc, 0, 0), applyH(Hdoc, Wd, 0), applyH(Hdoc, Wd, Hd), applyH(Hdoc, 0, Hd)];
  } else {
    // ---- curled book spread (3D mesh) ----
    const curl = spec.curl;
    const half = Wmm / 2;
    const a0 = (curl.alpha0Deg * Math.PI) / 180;
    const droop = (curl.droopDeg * Math.PI) / 180;
    const dt = 0.25;
    const tSteps = Math.ceil(half / dt) + 1;
    const rowsMm: number[] = [];
    for (let v = 0; v <= Hmm + 1e-6; v += 3) rowsMm.push(Math.min(Hmm, v));
    if (rowsMm[rowsMm.length - 1] < Hmm) rowsMm.push(Hmm);
    const colsT: number[] = [];
    for (let t = half; t > 0; t -= 1.2) colsT.push(t);
    colsT.push(0);
    const uList: number[] = [];
    for (const t of colsT) uList.push(half - t); // left page, outer edge → gutter
    for (let i = colsT.length - 2; i >= 0; i--) uList.push(half + colsT[i]); // right page
    const cols = uList.length;
    const rows = rowsMm.length;
    const mesh: MeshTruth = { cols, rows, u: [], v: [], x: [], y: [], z: [] };
    const shade: number[] = [];
    const light: Vec3 = [rng.range(-0.25, 0.25), rng.range(-0.35, -0.1), 1];
    const ln = Math.hypot(...light);
    const lx = light[0] / ln;
    const lz = light[2] / ln;
    for (const vmm of rowsMm) {
      const yv = (vmm - Hmm / 2) / (Hmm / 2);
      const al = a0 * (1 + 0.14 * yv * yv);
      // integrate the profile for this row
      const X = new Float32Array(tSteps);
      const Z = new Float32Array(tSteps);
      const ANG = new Float32Array(tSteps);
      for (let s = 1; s < tSteps; s++) {
        const t = (s - 0.5) * dt;
        const ang = al * Math.exp(-t / curl.tauMm) - droop * (t / half);
        X[s] = X[s - 1] + Math.cos(ang) * dt;
        Z[s] = Z[s - 1] + Math.sin(ang) * dt;
        ANG[s] = ang;
      }
      ANG[0] = al;
      const at = (t: number) => {
        const s = Math.min(tSteps - 1, t / dt);
        const s0 = Math.floor(s);
        const s1 = Math.min(tSteps - 1, s0 + 1);
        const fr = s - s0;
        return { x: X[s0] + (X[s1] - X[s0]) * fr, z: Z[s0] + (Z[s1] - Z[s0]) * fr, ang: ANG[s0] + (ANG[s1] - ANG[s0]) * fr };
      };
      for (const umm of uList) {
        const t = Math.abs(umm - half);
        const pr = at(t);
        const sgn = umm < half ? -1 : 1;
        const wx = sgn * pr.x;
        const wz = pr.z + 0.4; // pages sit on the cover
        const p = project(cam, [wx, vmm - Hmm / 2, wz]);
        mesh.u.push(umm * pxmm);
        mesh.v.push(vmm * pxmm);
        mesh.x.push(p.x);
        mesh.y.push(p.y);
        mesh.z.push(p.z);
        // normal: left page rises toward the gutter (+x), right page toward −x
        const nx = -sgn * Math.sin(pr.ang);
        const nz = Math.cos(pr.ang);
        const lam = Math.max(0, nx * lx + nz * lz) / lz;
        const ao = 1 - 0.5 * Math.exp(-t / 5) - 0.12 * Math.exp(-t / 22);
        shade.push(Math.max(0.12, ao * (0.25 + 0.75 * lam)));
      }
    }
    meshTruth = mesh;
    // cover board (flat) under the pages
    const coverPoly: Pt[] = [
      applyH(Hw, -Wmm / 2 - border[3], -Hmm / 2 - border[0]),
      applyH(Hw, Wmm / 2 + border[1], -Hmm / 2 - border[0]),
      applyH(Hw, Wmm / 2 + border[1], Hmm / 2 + border[2]),
      applyH(Hw, -Wmm / 2 - border[3], Hmm / 2 + border[2]),
    ];
    // contact shadow around the book block
    {
      const [a, b, c, d, e, f, g, h, k] = inv3(Hw);
      for (let y = 0; y < H; y++) {
        for (let x = 0; x < W; x++) {
          const X = x + 0.5;
          const Y = y + 0.5;
          const w = g * X + h * Y + k;
          const wx = (a * X + b * Y + c) / w;
          const wy = (d * X + e * Y + f) / w;
          const dx = Math.max(0, Math.abs(wx) - (Wmm / 2 + border[1]));
          const dy = Math.max(0, Math.abs(wy) - (Hmm / 2 + border[0]));
          const dd = Math.hypot(dx, dy);
          if (dd <= 0) continue;
          const sh = 1 - 0.55 * Math.exp(-dd / thick);
          const i = y * W + x;
          R[i] *= sh;
          G[i] *= sh;
          B[i] *= sh;
        }
      }
    }
    if (borderLin) {
      const m = new Float32Array(N);
      fillPolygon(m, W, H, coverPoly, 1);
      for (let i = 0; i < N; i++) {
        if (!m[i]) continue;
        R[i] = borderLin[0];
        G[i] = borderLin[1];
        B[i] = borderLin[2];
      }
    }
    const ras = rasterizeMesh(mesh, W, H, 1, shade);
    const U = ras.u;
    const V = ras.v;
    const S = ras.s!;
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const i = y * W + x;
        const u = U[i];
        if (Number.isNaN(u)) continue;
        const v = V[i];
        // footprint from neighbours
        const iu = x + 1 < W && !Number.isNaN(U[i + 1]) ? i + 1 : x > 0 && !Number.isNaN(U[i - 1]) ? i - 1 : i;
        const iv = y + 1 < H && !Number.isNaN(U[i + W]) ? i + W : y > 0 && !Number.isNaN(U[i - W]) ? i - W : i;
        const rho = Math.max(Math.hypot(U[iu] - u, V[iu] - v), Math.hypot(U[iv] - u, V[iv] - v), 0.5);
        sampleTex(mips, u, v, rho, smp);
        const s = S[i];
        R[i] = s2l(smp[0]) * s;
        G[i] = s2l(smp[1]) * s;
        B[i] = s2l(smp[2]) * s;
        docMask[i] = 1;
      }
    }
    // fingers (thumbs holding the outer edges)
    if (spec.fingers) {
      fingerPolys = [];
      const skin = srgbToLin([222, 168, 138]);
      for (const sgn of [-1, 1]) {
        const vy = (rng.range(0.38, 0.6) - 0.5) * Hmm;
        const ang = rng.range(-0.35, 0.35);
        const tipIn = rng.range(10, 18); // mm into the page from the outer edge
        const edgeX = sgn * (Wmm / 2);
        const tip: Vec3 = [edgeX - sgn * tipIn, vy, 2];
        const base: Vec3 = [edgeX + sgn * 60 * Math.cos(ang), vy + 60 * Math.sin(ang), 8];
        const pt = project(cam, tip);
        const pb = project(cam, base);
        const rPx = Math.hypot(project(cam, [tip[0], tip[1] + 9, 2]).x - pt.x, project(cam, [tip[0], tip[1] + 9, 2]).y - pt.y);
        const poly = capsulePoly(pt, pb, rPx, 14);
        fingerPolys.push(poly);
        // soft shadow next to the finger
        const shadowPoly = capsulePoly({ x: pt.x + rPx * 0.35, y: pt.y + rPx * 0.45 }, { x: pb.x + rPx * 0.35, y: pb.y + rPx * 0.45 }, rPx * 1.1, 14);
        const sm = new Float32Array(Math.ceil(W / 4) * Math.ceil(H / 4));
        const sw = Math.ceil(W / 4);
        const sh = Math.ceil(H / 4);
        fillPolygon(sm, sw, sh, shadowPoly, 0.25);
        blurPlaneInPlace(sm, sw, sh, rPx * 0.12);
        for (let y = 0; y < H; y++) {
          for (let x = 0; x < W; x++) {
            const m = sm[Math.min(sh - 1, y >> 2) * sw + Math.min(sw - 1, x >> 2)];
            if (m <= 0.001) continue;
            const i = y * W + x;
            const f = 1 - 0.45 * m;
            R[i] *= f;
            G[i] *= f;
            B[i] *= f;
          }
        }
        const fm = new Float32Array(N);
        fillPolygon(fm, W, H, poly, 1);
        const ax = pb.x - pt.x;
        const ay = pb.y - pt.y;
        const al = Math.hypot(ax, ay);
        for (let y = 0; y < H; y++) {
          for (let x = 0; x < W; x++) {
            const i = y * W + x;
            if (!fm[i]) continue;
            // cylindrical shading across the finger, nail near the tip
            const px = x + 0.5 - pt.x;
            const py = y + 0.5 - pt.y;
            const along = (px * ax + py * ay) / al;
            const across = Math.abs(px * ay - py * ax) / al / rPx;
            const cyl = Math.sqrt(Math.max(0.05, 1 - across * across));
            const nail = along > -rPx * 0.2 && along < rPx * 1.2 && across < 0.55 ? 1.18 : 1;
            const s = (0.55 + 0.5 * cyl) * nail;
            R[i] = skin[0] * s;
            G[i] = skin[1] * s * (nail > 1 ? 1.08 : 1);
            B[i] = skin[2] * s * (nail > 1 ? 1.12 : 1);
            docMask[i] = 0;
          }
        }
      }
    }
    const c = (r: number, cc: number) => r * cols + cc;
    const pv = (idx: number): Pt => ({ x: mesh.x[idx], y: mesh.y[idx] });
    quad = [pv(c(0, 0)), pv(c(0, cols - 1)), pv(c(rows - 1, cols - 1)), pv(c(rows - 1, 0))];
  }

  // ---- receipt segments: visible quad = strip ∩ frame ----
  let segment: [number, number] | undefined;
  if (spec.segment) {
    const vis = (upx: number, vpx: number) => applyH(Hdoc, upx, vpx).y;
    // visible doc v-range along a long edge (u fixed), by bisection against the frame lines
    const findV = (upx: number, targetY: number) => {
      let lo = 0;
      let hi = Hd;
      for (let i = 0; i < 60; i++) {
        const mid = (lo + hi) / 2;
        if ((vis(upx, mid) - targetY) * (vis(upx, lo) - targetY) <= 0) hi = mid;
        else lo = mid;
      }
      return (lo + hi) / 2;
    };
    const top = (upx: number) => (vis(upx, 0) >= 0 ? 0 : findV(upx, 0));
    const bot = (upx: number) => (vis(upx, Hd) <= H ? Hd : findV(upx, H));
    const tl = top(0);
    const tr = top(Wd);
    const br = bot(Wd);
    const bl = bot(0);
    segment = [Math.max(tl, tr), Math.min(br, bl)];
    quad = [applyH(Hdoc, 0, tl), applyH(Hdoc, Wd, tr), applyH(Hdoc, Wd, br), applyH(Hdoc, 0, bl)];
  }

  // ---- lighting ----
  const lw = Math.ceil(W / 8);
  const lh = Math.ceil(H / 8);
  const shadowM = new Float32Array(lw * lh);
  if (spec.shadow) {
    const s = spec.shadow;
    // phone/hand silhouette entering from one side, rounded tip
    const poly: Pt[] = [];
    const L = s.depth;
    const n = 24;
    const mk = (along: number, across: number): Pt => {
      if (s.side === "bottom") return { x: across * W, y: H - along * H };
      if (s.side === "top") return { x: across * W, y: along * H };
      if (s.side === "left") return { x: along * W, y: across * H };
      return { x: W - along * W, y: across * H };
    };
    poly.push(mk(-0.05, s.from));
    for (let i = 0; i <= n; i++) {
      const t = i / n;
      const across = s.from + (s.to - s.from) * t;
      const bulge = Math.sin(Math.PI * t) ** 0.6;
      poly.push(mk(L * (0.75 + 0.25 * bulge), across));
    }
    poly.push(mk(-0.05, s.to));
    fillPolygon(shadowM, lw, lh, poly, 1 / 8);
    blurPlaneInPlace(shadowM, lw, lh, (s.softness * Math.max(W, H)) / 8);
  }
  const gA = (spec.gradientAngleDeg * Math.PI) / 180;
  const gx = Math.cos(gA);
  const gy = Math.sin(gA);
  const rmax = Math.hypot(W / 2, H / 2);
  const illum = new Float32Array(lw * lh);
  for (let y = 0; y < lh; y++) {
    for (let x = 0; x < lw; x++) {
      const X = (x + 0.5) * 8 - W / 2;
      const Y = (y + 0.5) * 8 - H / 2;
      const r = Math.hypot(X, Y) / rmax;
      const grad = 1 + spec.gradient * ((X * gx + Y * gy) / rmax);
      const vig = 1 - spec.vignette * r * r;
      illum[y * lw + x] = spec.exposure * Math.max(0.05, grad) * vig;
    }
  }
  const glare = spec.glare;
  let gc: Pt | null = null;
  let gr = 0;
  if (glare) {
    gc = spec.curl ? { x: W * glare.u, y: H * glare.v } : applyH(Hdoc, glare.u * Wd, glare.v * Hd);
    gr = glare.radius * Math.hypot(quad[2].x - quad[0].x, quad[2].y - quad[0].y);
  }
  const lcd = !!spec.lcd;
  for (let y = 0; y < H; y++) {
    const ly = Math.min(lh - 1, Math.max(0, (y + 0.5) / 8 - 0.5));
    const y0 = ly | 0;
    const y1 = Math.min(lh - 1, y0 + 1);
    const ty = ly - y0;
    for (let x = 0; x < W; x++) {
      const lx = Math.min(lw - 1, Math.max(0, (x + 0.5) / 8 - 0.5));
      const x0 = lx | 0;
      const x1 = Math.min(lw - 1, x0 + 1);
      const tx = lx - x0;
      const i = y * W + x;
      const il =
        (illum[y0 * lw + x0] * (1 - tx) + illum[y0 * lw + x1] * tx) * (1 - ty) + (illum[y1 * lw + x0] * (1 - tx) + illum[y1 * lw + x1] * tx) * ty;
      const sm =
        (shadowM[y0 * lw + x0] * (1 - tx) + shadowM[y0 * lw + x1] * tx) * (1 - ty) + (shadowM[y1 * lw + x0] * (1 - tx) + shadowM[y1 * lw + x1] * tx) * ty;
      const st = spec.shadow ? spec.shadow.strength * sm : 0;
      let fr = il * (1 - st);
      let fg = il * (1 - st * 0.95);
      let fb = il * (1 - st * 0.82);
      if (lcd && docMask[i] > 0) {
        // emissive screen: only lens vignetting + a faint room reflection
        const vig = il / spec.exposure;
        const m = docMask[i];
        fr = fr * (1 - m) + m * vig;
        fg = fg * (1 - m) + m * vig;
        fb = fb * (1 - m) + m * vig;
        R[i] = R[i] * fr + m * 0.015 * il;
        G[i] = G[i] * fg + m * 0.015 * il;
        B[i] = B[i] * fb + m * 0.015 * il;
      } else {
        R[i] *= fr;
        G[i] *= fg;
        B[i] *= fb;
      }
      if (gc) {
        const dx = (x + 0.5 - gc.x) / (gr * (glare!.aspect ?? 1.6));
        const dy = (y + 0.5 - gc.y) / gr;
        const q = dx * dx + dy * dy;
        if (q < 9) {
          const gl = glare!.strength * (Math.exp(-q * 0.5) + 1.6 * Math.exp(-q * 4));
          R[i] += gl;
          G[i] += gl * 0.98;
          B[i] += gl * 0.94;
        }
      }
    }
  }

  // ---- Bayer CFA (screen scenes): mosaic + bilinear demosaic in linear light ----
  if (lcd) {
    const r2 = new Float32Array(N);
    const g2 = new Float32Array(N);
    const b2 = new Float32Array(N);
    const at = (p: Float32Array, x: number, y: number) => p[Math.min(H - 1, Math.max(0, y)) * W + Math.min(W - 1, Math.max(0, x))];
    // mosaic: R at (even,even), B at (odd,odd), G elsewhere
    const mos = new Float32Array(N);
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) {
        const i = y * W + x;
        mos[i] = (y & 1) === 0 && (x & 1) === 0 ? R[i] : (y & 1) === 1 && (x & 1) === 1 ? B[i] : G[i];
      }
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const i = y * W + x;
        const ey = (y & 1) === 0;
        const ex = (x & 1) === 0;
        if (ey && ex) {
          r2[i] = mos[i];
          g2[i] = (at(mos, x - 1, y) + at(mos, x + 1, y) + at(mos, x, y - 1) + at(mos, x, y + 1)) / 4;
          b2[i] = (at(mos, x - 1, y - 1) + at(mos, x + 1, y - 1) + at(mos, x - 1, y + 1) + at(mos, x + 1, y + 1)) / 4;
        } else if (!ey && !ex) {
          b2[i] = mos[i];
          g2[i] = (at(mos, x - 1, y) + at(mos, x + 1, y) + at(mos, x, y - 1) + at(mos, x, y + 1)) / 4;
          r2[i] = (at(mos, x - 1, y - 1) + at(mos, x + 1, y - 1) + at(mos, x - 1, y + 1) + at(mos, x + 1, y + 1)) / 4;
        } else {
          g2[i] = mos[i];
          if (ey) {
            r2[i] = (at(mos, x - 1, y) + at(mos, x + 1, y)) / 2;
            b2[i] = (at(mos, x, y - 1) + at(mos, x, y + 1)) / 2;
          } else {
            b2[i] = (at(mos, x - 1, y) + at(mos, x + 1, y)) / 2;
            r2[i] = (at(mos, x, y - 1) + at(mos, x, y + 1)) / 2;
          }
        }
      }
    }
    R.set(r2);
    G.set(g2);
    B.set(b2);
  }

  // ---- white balance cast, then to sRGB (float 0..255) ----
  const [wr, wg, wb] = spec.wb;
  for (let i = 0; i < N; i++) {
    R[i] = l2s(R[i] * wr);
    G[i] = l2s(G[i] * wg);
    B[i] = l2s(B[i] * wb);
  }

  // ---- optics ----
  if (spec.blur > 0.1) {
    blurPlaneInPlace(R, W, H, spec.blur);
    blurPlaneInPlace(G, W, H, spec.blur);
    blurPlaneInPlace(B, W, H, spec.blur);
  }
  if (spec.motion && spec.motion.len > 1) {
    const L = spec.motion.len;
    const ang = (spec.motion.angleDeg * Math.PI) / 180;
    const steps = Math.max(2, Math.ceil(L));
    for (const P of [R, G, B]) {
      const src = new Float32Array(P);
      for (let y = 0; y < H; y++) {
        for (let x = 0; x < W; x++) {
          let acc = 0;
          for (let s = 0; s < steps; s++) {
            const t = (s / (steps - 1) - 0.5) * L;
            const xx = Math.min(W - 1, Math.max(0, Math.round(x + t * Math.cos(ang))));
            const yy = Math.min(H - 1, Math.max(0, Math.round(y + t * Math.sin(ang))));
            acc += src[yy * W + xx];
          }
          P[y * W + x] = acc / steps;
        }
      }
    }
  }
  // ---- ISP sharpening on luma ----
  if (spec.sharpen > 0) {
    const Yp = new Float32Array(N);
    for (let i = 0; i < N; i++) Yp[i] = 0.299 * R[i] + 0.587 * G[i] + 0.114 * B[i];
    const Yb = new Float32Array(Yp);
    blurPlaneInPlace(Yb, W, H, 1.1 * (Math.max(W, H) / 4032) + 0.4);
    for (let i = 0; i < N; i++) {
      const dd = spec.sharpen * (Yp[i] - Yb[i]);
      R[i] += dd;
      G[i] += dd;
      B[i] += dd;
    }
  }
  // ---- sensor noise (signal dependent luma + chroma) ----
  const tab = normalTable(rng, 1 << 18);
  const mask = (1 << 18) - 1;
  let ti = rng.int(0, mask);
  const out = new Uint8ClampedArray(N * 4);
  const nl = spec.noise;
  const nc = spec.chromaNoise;
  for (let i = 0; i < N; i++) {
    const l = 0.299 * R[i] + 0.587 * G[i] + 0.114 * B[i];
    const sig = nl * Math.sqrt((Math.max(0, l) + 12) / 212);
    const n0 = tab[ti++ & mask] * sig;
    const c1 = tab[(ti += 7) & mask] * nc;
    const c2 = tab[(ti += 13) & mask] * nc;
    ti += (i & 3) + 1;
    const p = i * 4;
    out[p] = R[i] + n0 + c1;
    out[p + 1] = G[i] + n0 - 0.5 * c1 - 0.3 * c2;
    out[p + 2] = B[i] + n0 + c2;
    out[p + 3] = 255;
  }
  const truth: SceneTruth = {
    id: spec.id,
    docId: spec.docId,
    scenario: spec.scenario,
    variant: spec.variant,
    width: W,
    height: H,
    docPx: [Wd, Hd],
    docMm: [Wmm, Hmm],
    quad,
    H: spec.curl ? undefined : Hdoc,
    mesh: meshTruth,
    segment,
    fingerPolys,
    flags: {
      glare: !!spec.glare && spec.glare.strength > 0.25,
      shadow: !!spec.shadow && spec.shadow.strength > 0.25,
      blur: spec.blur > 1.4 || (spec.motion?.len ?? 0) > 4,
      dark: spec.exposure < 0.3,
      moire: lcd,
      curl: !!spec.curl,
      fingers: !!spec.fingers,
    },
    spec,
  };
  return { image: { width: W, height: H, data: out }, truth };
}

/** Homography from scene px to doc px for planar truths (helper for metrics). */
export function sceneToDocH(t: SceneTruth): Mat3 | null {
  return t.H ? inv3(t.H) : null;
}

export { homography };
