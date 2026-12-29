/**
 * Perspective correction: DLT homography (Hartley-normalized), inverse mapping with bilinear
 * sampling, pre-shrinking for strong minification, and output-size inference that recovers
 * the page's real aspect ratio from perspective (Zhang & He, "Whiteboard scanning and image
 * enhancement", 2007) with a fallback to edge lengths.
 */
import type { Point, Quad, RgbaImage } from "./types.ts";
import { resize } from "./basics.ts";
import { computeHomography, dist } from "./internal/geometry.ts";
import { native } from "./internal/native.ts";
import { assertImage, fail } from "./internal/util.ts";

export { applyHomography, computeHomography, invert3 as invertHomography } from "./internal/geometry.ts";

export interface QuadSizeEstimate {
  /** Estimated real width / height of the page. */
  aspect: number;
  width: number;
  height: number;
  method: "perspective" | "edges";
  /** Estimated focal length in px (perspective method only). */
  focal?: number;
}

/**
 * Estimate the true aspect ratio and a resolution-preserving output size for a quad taken from an
 * image of the given size (principal point assumed at the image center, square pixels).
 */
export function estimateQuadSize(quad: Quad, imageWidth: number, imageHeight: number): QuadSizeEstimate {
  const [tl, tr, br, bl] = quad;
  const wv = Math.max(dist(tl, tr), dist(bl, br));
  const hv = Math.max(dist(tl, bl), dist(tr, br));
  const visAspect = wv / Math.max(hv, 1e-9);
  const sizeFor = (aspect: number) =>
    aspect < visAspect
      ? { width: Math.max(1, Math.round(wv)), height: Math.max(1, Math.round(wv / aspect)) }
      : { width: Math.max(1, Math.round(hv * aspect)), height: Math.max(1, Math.round(hv)) };
  const edges = (): QuadSizeEstimate => ({ aspect: visAspect, ...sizeFor(visAspect), method: "edges" });
  if (!(wv > 1 && hv > 1)) return edges();

  const u0 = imageWidth / 2;
  const v0 = imageHeight / 2;
  const m1 = [tl.x, tl.y, 1];
  const m2 = [tr.x, tr.y, 1];
  const m3 = [bl.x, bl.y, 1];
  const m4 = [br.x, br.y, 1];
  const cross = (a: number[], b: number[]) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const dot = (a: number[], b: number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const c14 = cross(m1, m4);
  const k2 = dot(c14, m3) / dot(cross(m2, m4), m3);
  const k3 = dot(c14, m2) / dot(cross(m3, m4), m2);
  if (!Number.isFinite(k2) || !Number.isFinite(k3)) return edges();
  const n2 = [k2 * m2[0] - m1[0], k2 * m2[1] - m1[1], k2 - 1];
  const n3 = [k3 * m3[0] - m1[0], k3 * m3[1] - m1[1], k3 - 1];
  const maxDim = Math.max(imageWidth, imageHeight);
  const fDefault = 0.8 * maxDim; // ≈ 65–70° FOV phone main camera
  let f = fDefault;
  const prod = n2[2] * n3[2];
  if (Math.abs(n2[2]) > 1e-4 && Math.abs(n3[2]) > 1e-4) {
    const f2 =
      -(
        n2[0] * n3[0] -
        (n2[0] * n3[2] + n2[2] * n3[0]) * u0 +
        prod * u0 * u0 +
        (n2[1] * n3[1] - (n2[1] * n3[2] + n2[2] * n3[1]) * v0 + prod * v0 * v0)
      ) / prod;
    if (f2 > 0 && Number.isFinite(f2)) {
      const fc = Math.sqrt(f2);
      if (fc > 0.3 * maxDim && fc < 5 * maxDim) f = fc;
    }
  } else if (Math.abs(n2[2]) <= 1e-4 && Math.abs(n3[2]) <= 1e-4) {
    // Affine (no perspective): aspect from the parallelogram itself.
    const a = Math.sqrt((n2[0] ** 2 + n2[1] ** 2) / (n3[0] ** 2 + n3[1] ** 2));
    return Number.isFinite(a) && a > 0 ? { aspect: a, ...sizeFor(a), method: "edges" } : edges();
  }
  // |A⁻¹ n|² with A = [[f,0,u0],[0,f,v0],[0,0,1]]
  const q = (nv: number[]) => {
    const x = (nv[0] - u0 * nv[2]) / f;
    const y = (nv[1] - v0 * nv[2]) / f;
    return x * x + y * y + nv[2] * nv[2];
  };
  const aspect = Math.sqrt(q(n2) / q(n3));
  if (!Number.isFinite(aspect) || aspect <= 0 || aspect / visAspect > 2.5 || visAspect / aspect > 2.5) return edges();
  return { aspect, ...sizeFor(aspect), method: "perspective", focal: f };
}

export interface WarpOptions {
  width?: number;
  height?: number;
  /**
   * How to infer a missing size: "perspective" (default; recovers the real page aspect),
   * or "edges" (longest opposite edges, like most scanner apps).
   */
  aspect?: "perspective" | "edges";
  /**
   * Leave out the outermost 0.15 % of the page on each side. Corners that were found are right to a
   * pixel or two, and a sliver of desk beside the paper turns into a dashed line in black and white.
   */
  trim?: boolean;
}

const TRIM = 0.0015;

/** The corners moved inwards by a share of the sides that meet there. */
function trimmed([tl, tr, br, bl]: Quad, share: number): Quad {
  const inwards = (p: Point, a: Point, b: Point): Point => ({ x: p.x + share * (a.x + b.x - 2 * p.x), y: p.y + share * (a.y + b.y - 2 * p.y) });
  return [inwards(tl, tr, bl), inwards(tr, tl, br), inwards(br, bl, tr), inwards(bl, br, tl)];
}

/** Homography warp of `quad` to a rectangle (output size inferred from edge lengths if omitted). */
export function warpPerspective(img: RgbaImage, quad: Quad, out?: WarpOptions): RgbaImage {
  assertImage(img, "warpPerspective");
  if (!quad || quad.length !== 4 || !quad.every((p) => Number.isFinite(p.x) && Number.isFinite(p.y))) {
    fail("warpPerspective", "quad must have 4 finite corners");
  }
  let W = out?.width;
  let H = out?.height;
  if (!W || !H) {
    const est =
      out?.aspect === "edges"
        ? (() => {
            const wv = Math.max(dist(quad[0], quad[1]), dist(quad[3], quad[2]));
            const hv = Math.max(dist(quad[0], quad[3]), dist(quad[1], quad[2]));
            return { aspect: wv / hv, width: Math.round(wv), height: Math.round(hv) };
          })()
        : estimateQuadSize(quad, img.width, img.height);
    if (!W && !H) {
      W = est.width;
      H = est.height;
    } else if (!W) W = Math.round((H as number) * est.aspect);
    else H = Math.round(W / est.aspect);
  }
  W = Math.max(1, Math.round(W as number));
  H = Math.max(1, Math.round(H as number));
  const done = native()?.warp(img, quad, W, H, !!out?.trim);
  if (done) return done;
  if (out?.trim) quad = trimmed(quad, TRIM);

  // Pre-shrink the source when the warp minifies a lot (bilinear alone would alias).
  const minif = Math.max(
    dist(quad[0], quad[1]) / W,
    dist(quad[3], quad[2]) / W,
    dist(quad[0], quad[3]) / H,
    dist(quad[1], quad[2]) / H,
  );
  let src = img;
  let q: Point[] = quad;
  if (minif >= 2) {
    const f = Math.floor(minif);
    src = resize(img, Math.max(1, Math.round(img.width / f)), Math.max(1, Math.round(img.height / f)));
    const kx = src.width / img.width;
    const ky = src.height / img.height;
    q = quad.map((p) => ({ x: p.x * kx, y: p.y * ky }));
  }
  const Hm = computeHomography(
    [
      { x: 0, y: 0 },
      { x: W, y: 0 },
      { x: W, y: H },
      { x: 0, y: H },
    ],
    q,
  );
  if (!Hm) fail("warpPerspective", "degenerate quad (corners are collinear)");
  const [a, b, c, d, e, f, g, h, k] = Hm;
  const sw = src.width;
  const sh = src.height;
  const sd = src.data;
  const od = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++) {
    const Y = y + 0.5;
    let nx = a * 0.5 + b * Y + c;
    let ny = d * 0.5 + e * Y + f;
    let nz = g * 0.5 + h * Y + k;
    let o = y * W * 4;
    for (let x = 0; x < W; x++, o += 4) {
      const iz = 1 / nz;
      let sx = nx * iz - 0.5;
      let sy = ny * iz - 0.5;
      nx += a;
      ny += d;
      nz += g;
      if (sx < 0) sx = 0;
      else if (sx > sw - 1) sx = sw - 1;
      if (sy < 0) sy = 0;
      else if (sy > sh - 1) sy = sh - 1;
      const x0 = sx | 0;
      const y0 = sy | 0;
      const x1 = x0 + 1 < sw ? x0 + 1 : x0;
      const y1 = y0 + 1 < sh ? y0 + 1 : y0;
      const fx = sx - x0;
      const fy = sy - y0;
      const p00 = (y0 * sw + x0) * 4;
      const p10 = (y0 * sw + x1) * 4;
      const p01 = (y1 * sw + x0) * 4;
      const p11 = (y1 * sw + x1) * 4;
      const w00 = (1 - fx) * (1 - fy);
      const w10 = fx * (1 - fy);
      const w01 = (1 - fx) * fy;
      const w11 = fx * fy;
      od[o] = sd[p00] * w00 + sd[p10] * w10 + sd[p01] * w01 + sd[p11] * w11;
      od[o + 1] = sd[p00 + 1] * w00 + sd[p10 + 1] * w10 + sd[p01 + 1] * w01 + sd[p11 + 1] * w11;
      od[o + 2] = sd[p00 + 2] * w00 + sd[p10 + 2] * w10 + sd[p01 + 2] * w01 + sd[p11 + 2] * w11;
      od[o + 3] = sd[p00 + 3] * w00 + sd[p10 + 3] * w10 + sd[p01 + 3] * w01 + sd[p11 + 3] * w11;
    }
  }
  return { width: W, height: H, data: od };
}
