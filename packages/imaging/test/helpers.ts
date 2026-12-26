/**
 * Synthetic image builders for tests. Everything is deterministic (seeded PRNG) and independent
 * of the library under test (own polygon rasterizer, blur, projective math).
 */
import type { Point, RgbaImage } from "../src/index.ts";

export type RGB = [number, number, number];

export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function solid(w: number, h: number, rgb: RGB): RgbaImage {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let p = 0; p < data.length; p += 4) {
    data[p] = rgb[0];
    data[p + 1] = rgb[1];
    data[p + 2] = rgb[2];
    data[p + 3] = 255;
  }
  return { width: w, height: h, data };
}

/** Dark textured surface: low-frequency blotches + fine grain + streaks (like wood/fabric). */
export function texturedBackground(w: number, h: number, seed = 1, base: RGB = [55, 48, 42], amp = 22): RgbaImage {
  const rand = rng(seed);
  const gw = 14;
  const gh = 10;
  const grid = new Float32Array((gw + 1) * (gh + 1)).map(() => rand() * 2 - 1);
  const img = solid(w, h, base);
  const d = img.data;
  for (let y = 0; y < h; y++) {
    const v = (y / h) * gh;
    const j = Math.min(gh - 1, Math.floor(v));
    const fy = v - j;
    for (let x = 0; x < w; x++) {
      const u = (x / w) * gw;
      const i = Math.min(gw - 1, Math.floor(u));
      const fx = u - i;
      const a = grid[j * (gw + 1) + i] * (1 - fx) + grid[j * (gw + 1) + i + 1] * fx;
      const b = grid[(j + 1) * (gw + 1) + i] * (1 - fx) + grid[(j + 1) * (gw + 1) + i + 1] * fx;
      const low = (a * (1 - fy) + b * fy) * amp;
      const streak = Math.sin(y * 0.35 + Math.sin(x * 0.02) * 3) * amp * 0.35;
      const grain = (rand() - 0.5) * amp * 0.8;
      const p = (y * w + x) * 4;
      for (let c = 0; c < 3; c++) d[p + c] = base[c] + low + streak + grain;
    }
  }
  return img;
}

function blendPixel(d: Uint8ClampedArray, p: number, rgb: RGB, a: number): void {
  d[p] = d[p] * (1 - a) + rgb[0] * a;
  d[p + 1] = d[p + 1] * (1 - a) + rgb[1] * a;
  d[p + 2] = d[p + 2] * (1 - a) + rgb[2] * a;
}

function insidePoly(poly: readonly Point[], x: number, y: number): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i];
    const b = poly[j];
    if (a.y > y !== b.y > y && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

/** Anti-aliased polygon fill (4×4 supersampling), in place. */
export function fillPolygon(img: RgbaImage, poly: readonly Point[], rgb: RGB, ss = 4): void {
  const xs = poly.map((p) => p.x);
  const ys = poly.map((p) => p.y);
  const x0 = Math.max(0, Math.floor(Math.min(...xs)));
  const x1 = Math.min(img.width - 1, Math.ceil(Math.max(...xs)));
  const y0 = Math.max(0, Math.floor(Math.min(...ys)));
  const y1 = Math.min(img.height - 1, Math.ceil(Math.max(...ys)));
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      let hit = 0;
      for (let sy = 0; sy < ss; sy++) {
        for (let sx = 0; sx < ss; sx++) {
          if (insidePoly(poly, x + (sx + 0.5) / ss, y + (sy + 0.5) / ss)) hit++;
        }
      }
      if (hit) blendPixel(img.data, (y * img.width + x) * 4, rgb, hit / (ss * ss));
    }
  }
}

/** Anti-aliased thick segment, in place. */
export function drawSegment(img: RgbaImage, a: Point, b: Point, width: number, rgb: RGB): void {
  const r = width / 2;
  const x0 = Math.max(0, Math.floor(Math.min(a.x, b.x) - r - 1));
  const x1 = Math.min(img.width - 1, Math.ceil(Math.max(a.x, b.x) + r + 1));
  const y0 = Math.max(0, Math.floor(Math.min(a.y, b.y) - r - 1));
  const y1 = Math.min(img.height - 1, Math.ceil(Math.max(a.y, b.y) + r + 1));
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy || 1;
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const px = x + 0.5;
      const py = y + 0.5;
      const t = Math.max(0, Math.min(1, ((px - a.x) * dx + (py - a.y) * dy) / len2));
      const d = Math.hypot(px - a.x - t * dx, py - a.y - t * dy);
      const cov = Math.max(0, Math.min(1, r + 0.5 - d));
      if (cov > 0) blendPixel(img.data, (y * img.width + x) * 4, rgb, cov);
    }
  }
}

export function drawPolyline(img: RgbaImage, pts: readonly Point[], width: number, rgb: RGB): void {
  for (let i = 0; i + 1 < pts.length; i++) drawSegment(img, pts[i], pts[i + 1], width, rgb);
}

export function fillEllipse(img: RgbaImage, cx: number, cy: number, rx: number, ry: number, rgb: RGB): void {
  const pts: Point[] = [];
  for (let i = 0; i < 96; i++) {
    const t = (i / 96) * Math.PI * 2;
    pts.push({ x: cx + rx * Math.cos(t), y: cy + ry * Math.sin(t) });
  }
  fillPolygon(img, pts, rgb, 3);
}

export function fillRectRgb(img: RgbaImage, x: number, y: number, w: number, h: number, rgb: RGB): void {
  for (let yy = Math.max(0, y); yy < Math.min(img.height, y + h); yy++) {
    for (let xx = Math.max(0, x); xx < Math.min(img.width, x + w); xx++) {
      const p = (yy * img.width + xx) * 4;
      img.data[p] = rgb[0];
      img.data[p + 1] = rgb[1];
      img.data[p + 2] = rgb[2];
      img.data[p + 3] = 255;
    }
  }
}

/**
 * A finger from beyond the picture: its tip at `tip`, its root in the direction of `angle` (0: to the right), half as
 * thick as `r`. It is round, so darker towards its rim. `shadow`: how far its shadow is shifted, how deep and soft it is.
 * Returns how far a place is from its outline (negative: under it).
 */
export function drawFinger(
  img: RgbaImage,
  tip: Point,
  angle: number,
  r: number,
  skin: RGB,
  shadow?: { dx: number; dy: number; depth: number; soft: number },
): (x: number, y: number) => number {
  const [ux, uy] = [Math.cos(angle), Math.sin(angle)];
  const off = (x: number, y: number): number => {
    const along = Math.max(0, (x - tip.x) * ux + (y - tip.y) * uy);
    return Math.hypot(x - tip.x - along * ux, y - tip.y - along * uy) - r;
  };
  for (let y = 0, p = 0; y < img.height; y++) {
    for (let x = 0; x < img.width; x++, p += 4) {
      if (shadow) {
        const k = 1 - shadow.depth * Math.min(1, Math.max(0, (shadow.soft - off(x - shadow.dx, y - shadow.dy)) / shadow.soft));
        for (let c = 0; c < 3; c++) img.data[p + c] *= k;
      }
      const o = off(x, y);
      if (o >= 0.5) continue;
      const light = 0.6 + 0.4 * Math.sqrt(1 - Math.min(1, (o + r) / r) ** 2);
      blendPixel(img.data, p, [skin[0] * light, skin[1] * light, skin[2] * light], Math.min(1, 0.5 - o));
    }
  }
  return off;
}

/** Simple independent box blur (radius r, `passes` times). */
export function blurImage(img: RgbaImage, r: number, passes = 1): RgbaImage {
  let cur = img;
  for (let pass = 0; pass < passes; pass++) {
    const { width: w, height: h } = cur;
    const tmp = new Float32Array(w * h * 4);
    const out = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        for (let c = 0; c < 4; c++) {
          let s = 0;
          for (let k = -r; k <= r; k++) s += cur.data[(y * w + Math.min(w - 1, Math.max(0, x + k))) * 4 + c];
          tmp[(y * w + x) * 4 + c] = s / (2 * r + 1);
        }
      }
    }
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        for (let c = 0; c < 4; c++) {
          let s = 0;
          for (let k = -r; k <= r; k++) s += tmp[(Math.min(h - 1, Math.max(0, y + k)) * w + x) * 4 + c];
          out[(y * w + x) * 4 + c] = s / (2 * r + 1);
        }
      }
    }
    cur = { width: w, height: h, data: out };
  }
  return cur;
}

export function addNoise(img: RgbaImage, amp: number, seed = 7): void {
  const rand = rng(seed);
  for (let p = 0; p < img.data.length; p += 4) {
    const n = (rand() - 0.5) * 2 * amp;
    img.data[p] += n;
    img.data[p + 1] += n;
    img.data[p + 2] += n;
  }
}

export function pixel(img: RgbaImage, x: number, y: number): [number, number, number, number] {
  const p = (Math.floor(y) * img.width + Math.floor(x)) * 4;
  return [img.data[p], img.data[p + 1], img.data[p + 2], img.data[p + 3]];
}

export const luma = (rgb: readonly number[]): number => 0.299 * rgb[0] + 0.587 * rgb[1] + 0.114 * rgb[2];

/** Point at (u, v) ∈ [0,1]² inside a quad (bilinear interpolation of corners TL,TR,BR,BL). */
export function quadPoint(q: readonly Point[], u: number, v: number): Point {
  const top = { x: q[0].x + (q[1].x - q[0].x) * u, y: q[0].y + (q[1].y - q[0].y) * u };
  const bot = { x: q[3].x + (q[2].x - q[3].x) * u, y: q[3].y + (q[2].y - q[3].y) * u };
  return { x: top.x + (bot.x - top.x) * v, y: top.y + (bot.y - top.y) * v };
}

/** White page with rows of dark "words" on a textured background. */
export function docScene(w: number, h: number, quad: readonly Point[], seed = 3, text = true): RgbaImage {
  const img = texturedBackground(w, h, seed);
  fillPolygon(img, quad, [236, 234, 228]);
  if (text) {
    const rand = rng(seed + 100);
    for (let row = 0; row < 14; row++) {
      const v = 0.12 + row * 0.055;
      let u = 0.1;
      while (u < 0.85) {
        const len = 0.03 + rand() * 0.08;
        const a = quadPoint(quad, u, v);
        const b = quadPoint(quad, Math.min(0.9, u + len), v);
        drawSegment(img, a, b, 3, [40, 40, 45]);
        u += len + 0.02;
      }
    }
  }
  return img;
}

/** Rotate points around a center by `deg` degrees. */
export function rotatePts(pts: readonly Point[], cx: number, cy: number, deg: number): Point[] {
  const t = (deg * Math.PI) / 180;
  const c = Math.cos(t);
  const s = Math.sin(t);
  return pts.map((p) => ({ x: cx + (p.x - cx) * c - (p.y - cy) * s, y: cy + (p.x - cx) * s + (p.y - cy) * c }));
}

// --- independent 3×3 projective helpers -------------------------------------------------------

export type Mat3 = [number, number, number, number, number, number, number, number, number];

export function inv3(m: Mat3): Mat3 {
  const [a, b, c, d, e, f, g, h, i] = m;
  const A = e * i - f * h;
  const B = -(d * i - f * g);
  const C = d * h - e * g;
  const det = a * A + b * B + c * C;
  return [
    A / det,
    -(b * i - c * h) / det,
    (b * f - c * e) / det,
    B / det,
    (a * i - c * g) / det,
    -(a * f - c * d) / det,
    C / det,
    -(a * h - b * g) / det,
    (a * e - b * d) / det,
  ];
}

export function apply3(m: Mat3, x: number, y: number): Point {
  const z = m[6] * x + m[7] * y + m[8];
  return { x: (m[0] * x + m[1] * y + m[2]) / z, y: (m[3] * x + m[4] * y + m[5]) / z };
}

/** Render a planar pattern seen through homography `H` (plane → image), 3×3 supersampled. */
export function renderProjected(
  w: number,
  h: number,
  H: Mat3,
  pattern: (u: number, v: number) => RGB | null,
  bg: RGB = [30, 30, 30],
): RgbaImage {
  const Hi = inv3(H);
  const img = solid(w, h, bg);
  const ss = 3;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let r = 0;
      let g = 0;
      let b = 0;
      for (let sy = 0; sy < ss; sy++) {
        for (let sx = 0; sx < ss; sx++) {
          const p = apply3(Hi, x + (sx + 0.5) / ss, y + (sy + 0.5) / ss);
          const c = pattern(p.x, p.y) ?? bg;
          r += c[0];
          g += c[1];
          b += c[2];
        }
      }
      const p = (y * w + x) * 4;
      img.data[p] = r / (ss * ss);
      img.data[p + 1] = g / (ss * ss);
      img.data[p + 2] = b / (ss * ss);
    }
  }
  return img;
}

export function maxCornerError(a: readonly Point[], b: readonly Point[]): number {
  let m = 0;
  for (let i = 0; i < 4; i++) m = Math.max(m, Math.hypot(a[i].x - b[i].x, a[i].y - b[i].y));
  return m;
}

/** Minimal logger that type-checks without DOM/Node lib types. */
export function log(...args: unknown[]): void {
  (globalThis as unknown as { console: { log: (...a: unknown[]) => void } }).console.log(...args);
}

export function now(): number {
  const perf = (globalThis as unknown as { performance?: { now(): number } }).performance;
  return perf ? perf.now() : Date.now();
}

/** Milliseconds this process has worked, for bounds that hold on a machine that is busy with other things as well. */
export function worked(): number {
  const cpu = (globalThis as unknown as { process?: { cpuUsage?(): { user: number } } }).process?.cpuUsage?.();
  return cpu ? cpu.user / 1000 : now();
}
