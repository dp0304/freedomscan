/**
 * Document edge detection (§8.2.1): find the page's four corners in a camera frame.
 *
 * Pipeline (on a downscaled copy, maxSide 640 by default):
 *  1. luma + chroma planes; morphological closing of luma and opening + closing of chroma remove
 *     text, ruled lines and coloured strokes, so only the page outline and large structures
 *     produce edges; Gaussian blur suppresses background texture.
 *  2. Canny: Sobel (per pixel the stronger of luma/chroma gradient), non-maximum suppression,
 *     hysteresis; sub-pixel edge positions. The "strong" pass uses thresholds relative to the
 *     strongest edges in the frame. When it finds nothing convincing (a white page on a white
 *     table, a busy granite top, glare), a "fine" pass repeats the search with thresholds relative
 *     to the frame's noise level, which keeps faint but clean page outlines.
 *  3. Candidates: (a) largest bright / dark region after Otsu + opening, (b) long edge
 *     components and greedy unions of them, (c) in the fine pass, pairs of long anti-parallel
 *     straight segments (LSD-style region growing), which survive background texture and objects
 *     touching the page. Each candidate → convex hull → Visvalingam reduction to 4 vertices →
 *     sides refined: a narrow least-squares fit, and a robust (angle × offset) vote over a wider
 *     band that reaches the straight outer edge of objects with rounded corners (ID cards,
 *     passports), whose hull-based quad cuts the corners — once with any polarity, once with page
 *     polarity only (brighter inside).
 *  4. Scoring: convexity/angles/area gates; edge support along each side (edge pixels with a
 *     gradient normal to the side, discounted when the side separates nothing — a ruled line or a
 *     text line inside the page); optional shape prior (`expect`); an outline nested in a plain
 *     frame (screen bezel, whiteboard frame, book cover, sheet under a card) wins over the frame.
 *     Confidence 0..1, per-side support and a `reliable` flag for the UI.
 *  5. A page or a part of it (`internal/parts.ts`): the photograph on a page has sharper edges than
 *     the page on a white desk. When two sides of an outline go on in the plane of the page, or
 *     letters stand between it and an outline around it, that is the page.
 *  6. A photo that has been taken (`whole`) gets a longer look (`internal/judge.ts`): what was found so far
 *     is one candidate among many, judged by what real photos of real paper look like.
 *  7. A picture that is the page already (`internal/wholepage.ts`): the table or the portrait that
 *     was found is a part of it, not the page.
 */
import type { Point, Quad, RgbaImage } from "./types.ts";
import { fastGaussianBlur, histogram256, maxFilter, minFilter, otsuThreshold } from "./internal/channel.ts";
import { labelComponents } from "./internal/components.ts";
import {
  convexHull,
  dist,
  fitLine,
  interiorAngles,
  intersectLines,
  isConvex,
  type Line,
  lineThrough,
  orderQuad,
  pointInConvex,
  polygonArea,
  polygonMask,
  reducePolygon,
} from "./internal/geometry.ts";
import { native } from "./internal/native.ts";
import { fastDownscale } from "./internal/resample.ts";
import { assertImage, clamp } from "./internal/util.ts";
import { candidates as judged, verdict } from "./internal/judge.ts";
import { grownQuads, isSheet, pageAround, PRINT } from "./internal/parts.ts";
import { tonesOf } from "./internal/tones.ts";
import { isPaperRim, isSquare, type Print, printOf, printOutside } from "./internal/wholepage.ts";
import { estimateQuadSize } from "./warp.ts";

/** What is in front of the camera (shape prior for `detectDocument`). */
export type DocumentKind = "page" | "card" | "passport" | "spread";

export interface QuadDetection {
  quad: Quad;
  /** 0..1 — used to lock the frame (turns primary-500) and auto-capture after 0.5s stable. */
  confidence: number;
  /**
   * Edge support 0..1 per side (side i runs from quad[i] to quad[(i + 1) % 4]): the share of the
   * side backed by an image edge. A low side is occluded, out of frame or barely visible.
   */
  edgeSupport?: [number, number, number, number];
  /**
   * false when the outline is uncertain (faint or missing edges, page partly out of frame,
   * several competing outlines): show the corner editor instead of trusting the crop. Of a photo that
   * has been taken (`whole`) a page that ends at the picture's border may well be certain: there is no
   * more of it to find.
   */
  reliable?: boolean;
  /** The picture is the page already (see `DetectDocumentOptions.whole`): `quad` is its own frame. */
  whole?: boolean;
}

export interface DetectDocumentOptions {
  /** Working resolution (longest side). Default 640; use 320–480 on slow devices. */
  maxSide?: number;
  /** Detections below this confidence return null. Default 0.25, for a photo that has been taken (`whole`) 0.1. */
  minConfidence?: number;
  /** Smallest page area as a fraction of the frame. Default 0.06. */
  minAreaRatio?: number;
  /**
   * What is being photographed. "card" (ID-1, 85.6 × 54 mm) and "passport" (TD3 data page or
   * booklet, ≈ 1.42) favour outlines with that true aspect ratio over other objects in the
   * frame; "spread" (open book) and "page" (default) apply no aspect prior.
   */
  expect?: DocumentKind;
  /**
   * For a photo that has been taken, or a picture somebody has chosen: it is looked at for two to three
   * times as long (a tenth of a second more on a desktop), and what is said about how sure the answer is
   * holds for real photos. It may also be the page already: a screenshot, a scan from another app. Then
   * its own frame is the answer (`whole: true`), and not the table or the portrait that stands out on it.
   * Without this option (a camera's live frames) such a thing is no outline either: null.
   */
  whole?: boolean;
}

// ---------------------------------------------------------------------------
// Edge extraction
// ---------------------------------------------------------------------------

interface Edges {
  w: number;
  h: number;
  /** Smoothed (text-free) luma and chroma the gradients were computed on. */
  L: Float32Array;
  C: Float32Array;
  mag: Float32Array;
  gx: Float32Array;
  gy: Float32Array;
  edge: Uint8Array;
  /** Sub-pixel edge points (index space: pixel centers at integers) and unit normals. */
  n: number;
  px: Float32Array;
  py: Float32Array;
  nx: Float32Array;
  ny: Float32Array;
  wt: Float32Array;
  /** Pixel index of each edge point. */
  pix: Int32Array;
}

function bilinear(p: Float32Array, w: number, h: number, x: number, y: number): number {
  if (x < 0) x = 0;
  if (y < 0) y = 0;
  if (x > w - 1) x = w - 1;
  if (y > h - 1) y = h - 1;
  const x0 = x | 0;
  const y0 = y | 0;
  const x1 = x0 + 1 < w ? x0 + 1 : x0;
  const y1 = y0 + 1 < h ? y0 + 1 : y0;
  const fx = x - x0;
  const fy = y - y0;
  const a = p[y0 * w + x0] + (p[y0 * w + x1] - p[y0 * w + x0]) * fx;
  const b = p[y1 * w + x0] + (p[y1 * w + x1] - p[y1 * w + x0]) * fx;
  return a + (b - a) * fy;
}

/** Three 3 × 3 box blurs (σ = √2) of a byte plane in one go: weights 1 3 6 7 6 3 1 along each axis. */
function blur27(src: Uint8Array, w: number, h: number): Float32Array {
  const out = new Float32Array(w * h);
  const sum = new Int32Array(w + 6);
  const at = (y: number) => clamp(y, 0, h - 1) * w;
  for (let y = 0; y < h; y++) {
    const r0 = y * w;
    const u1 = at(y - 1);
    const u2 = at(y - 2);
    const u3 = at(y - 3);
    const d1 = at(y + 1);
    const d2 = at(y + 2);
    const d3 = at(y + 3);
    for (let x = 0; x < w; x++) {
      sum[x + 3] = src[u3 + x] + src[d3 + x] + 3 * (src[u2 + x] + src[d2 + x]) + 6 * (src[u1 + x] + src[d1 + x]) + 7 * src[r0 + x];
    }
    sum.fill(sum[3], 0, 3);
    sum.fill(sum[w + 2], w + 3);
    let a = sum[0];
    let b = sum[1];
    let c = sum[2];
    let d = sum[3];
    let e = sum[4];
    let f = sum[5];
    for (let x = 0; x < w; x++) {
      const g = sum[x + 6];
      out[r0 + x] = (a + g + 3 * (b + f) + 6 * (c + e) + 7 * d) / 729;
      a = b;
      b = c;
      c = d;
      d = e;
      e = f;
      f = g;
    }
  }
  return out;
}

interface Gradient {
  w: number;
  h: number;
  L: Float32Array;
  C: Float32Array;
  mag: Float32Array;
  gx: Float32Array;
  gy: Float32Array;
  maxM: number;
  hist: Uint32Array;
  /** Histogram bin width (magnitude per bin). */
  binW: number;
}

function gradient(L: Float32Array, C: Float32Array, w: number, h: number): Gradient {
  const n = w * h;
  const gx = new Float32Array(n);
  const gy = new Float32Array(n);
  const mag = new Float32Array(n);
  let maxM = 0;
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      const a = i - w - 1;
      const b = i - w;
      const c = i - w + 1;
      const d = i - 1;
      const f = i + 1;
      const g = i + w - 1;
      const k = i + w;
      const m = i + w + 1;
      const lx = L[c] + 2 * L[f] + L[m] - L[a] - 2 * L[d] - L[g];
      const ly = L[g] + 2 * L[k] + L[m] - L[a] - 2 * L[b] - L[c];
      const cx = C[c] + 2 * C[f] + C[m] - C[a] - 2 * C[d] - C[g];
      const cy = C[g] + 2 * C[k] + C[m] - C[a] - 2 * C[b] - C[c];
      const ml = lx * lx + ly * ly;
      const mc = cx * cx + cy * cy;
      let v: number;
      if (mc > ml) {
        gx[i] = cx;
        gy[i] = cy;
        v = Math.sqrt(mc);
      } else {
        gx[i] = lx;
        gy[i] = ly;
        v = Math.sqrt(ml);
      }
      mag[i] = v;
      if (v > maxM) maxM = v;
    }
  }
  const bins = 1024;
  const hist = new Uint32Array(bins);
  const binW = Math.max(maxM, 1) / (bins - 1);
  for (let i = 0; i < n; i++) hist[(mag[i] / binW) | 0]++;
  return { w, h, L, C, mag, gx, gy, maxM, hist, binW };
}

function magPercentile(G: Gradient, p: number): number {
  const n = G.w * G.h;
  let acc = 0;
  for (let b = 0; b < G.hist.length; b++) {
    acc += G.hist[b];
    if (acc >= p * n) return (b + 0.5) * G.binW;
  }
  return G.maxM;
}

/**
 * Canny on a precomputed gradient. "strong": high threshold 0.3 × the 99.5th percentile of the
 * magnitude (the frame's strongest edges). "fine": a multiple of the median magnitude (the frame's
 * noise / texture level), never above the strong threshold — keeps faint outlines on plain
 * backgrounds and adapts to busy ones.
 */
function extractEdges(G: Gradient, mode: "strong" | "fine"): Edges {
  const { w, h, L, C, mag, gx, gy, maxM } = G;
  const n = w * h;
  const edge = new Uint8Array(n);
  const empty: Edges = {
    w,
    h,
    L,
    C,
    mag,
    gx,
    gy,
    edge,
    n: 0,
    px: new Float32Array(0),
    py: new Float32Array(0),
    nx: new Float32Array(0),
    ny: new Float32Array(0),
    wt: new Float32Array(0),
    pix: new Int32Array(0),
  };
  if (maxM < 1) return empty;
  const strongHigh = Math.max(20, 0.3 * magPercentile(G, 0.995));
  const high = mode === "strong" ? strongHigh : Math.min(strongHigh, Math.max(8, 6 * magPercentile(G, 0.5), 2.2 * magPercentile(G, 0.8)));
  const low = 0.4 * high;
  // Non-maximum suppression: 1 = weak, 2 = strong.
  const nms = new Uint8Array(n);
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      const m = mag[i];
      if (m < low) continue;
      const ax = Math.abs(gx[i]);
      const ay = Math.abs(gy[i]);
      let m1: number;
      let m2: number;
      if (ay <= ax * 0.41421356) {
        m1 = mag[i - 1];
        m2 = mag[i + 1];
      } else if (ay >= ax * 2.41421356) {
        m1 = mag[i - w];
        m2 = mag[i + w];
      } else if (gx[i] > 0 === gy[i] > 0) {
        m1 = mag[i - w - 1];
        m2 = mag[i + w + 1];
      } else {
        m1 = mag[i - w + 1];
        m2 = mag[i + w - 1];
      }
      if (m > m1 && m >= m2) nms[i] = m >= high ? 2 : 1;
    }
  }
  // Hysteresis.
  const stack = new Int32Array(n);
  let sp = 0;
  for (let i = 0; i < n; i++) {
    if (nms[i] === 2) {
      edge[i] = 1;
      stack[sp++] = i;
    }
  }
  const nbOff = new Int32Array([-w - 1, -w, -w + 1, -1, 1, w - 1, w, w + 1]);
  while (sp > 0) {
    const i = stack[--sp];
    for (let k = 0; k < 8; k++) {
      const j = i + nbOff[k];
      if (nms[j] && !edge[j]) {
        edge[j] = 1;
        stack[sp++] = j;
      }
    }
  }
  // Sub-pixel edge list.
  let count = 0;
  for (let i = 0; i < n; i++) count += edge[i];
  const px = new Float32Array(count);
  const py = new Float32Array(count);
  const nx = new Float32Array(count);
  const ny = new Float32Array(count);
  const wt = new Float32Array(count);
  const pix = new Int32Array(count);
  let e = 0;
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      if (!edge[i]) continue;
      const m0 = mag[i];
      const dx = gx[i] / m0;
      const dy = gy[i] / m0;
      const mA = bilinear(mag, w, h, x - dx, y - dy);
      const mB = bilinear(mag, w, h, x + dx, y + dy);
      const den = mA - 2 * m0 + mB;
      let off = den < 0 ? (0.5 * (mA - mB)) / den : 0;
      off = clamp(off, -0.5, 0.5);
      px[e] = x + off * dx;
      py[e] = y + off * dy;
      nx[e] = dx;
      ny[e] = dy;
      wt[e] = m0;
      pix[e] = i;
      e++;
    }
  }
  return { w, h, L, C, mag, gx, gy, edge, n: count, px, py, nx, ny, wt, pix };
}

// ---------------------------------------------------------------------------
// Candidate scoring & refinement
// ---------------------------------------------------------------------------

interface Scored {
  quad: Quad;
  rank: number;
  confidence: number;
  support: [number, number, number, number];
  /** Every side was fitted to an edge with a brighter inside (page polarity). */
  bright?: boolean;
}

function sideSupport(E: Edges, p0: Point, p1: Point): number {
  const { w, h, edge, gx, gy, mag } = E;
  const dx = p1.x - p0.x;
  const dy = p1.y - p0.y;
  const len = Math.hypot(dx, dy);
  if (len < 1) return 0;
  const nx = -dy / len;
  const ny = dx / len;
  const samples = Math.max(16, Math.round(len / 2));
  let hit = 0;
  for (let s = 0; s < samples; s++) {
    const t = 0.05 + (0.9 * (s + 0.5)) / samples;
    const sx = p0.x + dx * t;
    const sy = p0.y + dy * t;
    for (let o = 0; o <= 4; o++) {
      const off = o === 0 ? 0 : o === 1 ? -1 : o === 2 ? 1 : o === 3 ? -2 : 2;
      const qx = Math.round(sx + nx * off);
      const qy = Math.round(sy + ny * off);
      if (qx < 0 || qy < 0 || qx >= w || qy >= h) continue;
      const i = qy * w + qx;
      if (!edge[i]) continue;
      if (Math.abs(gx[i] * nx + gy[i] * ny) >= 0.8 * mag[i]) {
        hit++;
        break;
      }
    }
  }
  return hit / samples;
}

/**
 * Does the side separate two different regions? Median luma / chroma difference between points
 * just inside and just outside it. A page outline always shows some step (even white on white:
 * ≈ 7–15 levels); a ruled line, a table rule or a text line inside the page shows none — after the
 * closing that removed the line itself, both sides are the same paper.
 */
function sideContrast(E: Edges, p0: Point, p1: Point, cx: number, cy: number): number {
  const { luma, chroma } = sideStep(E, p0, p1, cx, cy);
  return Math.max(Math.abs(luma), Math.abs(chroma));
}

/** Inside minus outside, of luma and chroma: medians along the side. */
function sideStep(E: Edges, p0: Point, p1: Point, cx: number, cy: number): { luma: number; chroma: number } {
  const { w, h, L, C } = E;
  const dx = p1.x - p0.x;
  const dy = p1.y - p0.y;
  const len = Math.hypot(dx, dy);
  if (len < 1) return { luma: 0, chroma: 0 };
  let nx = -dy / len;
  let ny = dx / len;
  if ((p0.x - cx) * nx + (p0.y - cy) * ny < 0) {
    nx = -nx;
    ny = -ny;
  }
  const off = clamp(Math.round(Math.max(w, h) / 160), 2, 6);
  const dl = new Float32Array(15);
  const dc = new Float32Array(15);
  for (let k = 0; k < 15; k++) {
    const t = 0.05 + (0.9 * (k + 0.5)) / 15;
    const x = p0.x + dx * t;
    const y = p0.y + dy * t;
    const xi = x - nx * off;
    const yi = y - ny * off;
    const xo = x + nx * off;
    const yo = y + ny * off;
    dl[k] = bilinear(L, w, h, xi, yi) - bilinear(L, w, h, xo, yo);
    dc[k] = bilinear(C, w, h, xi, yi) - bilinear(C, w, h, xo, yo);
  }
  dl.sort();
  dc.sort();
  return { luma: dl[7], chroma: dc[7] };
}

function evaluate(q: readonly Point[], E: Edges, minArea: number): Scored | null {
  if (q.length !== 4 || !q.every((p) => Number.isFinite(p.x) && Number.isFinite(p.y))) return null;
  const quad = orderQuad(q);
  const { w, h } = E;
  // corners may lie slightly outside the frame (page partly out of view), not far
  const mx = 0.15 * w;
  const my = 0.15 * h;
  for (const p of quad) if (p.x < -mx || p.y < -my || p.x > w - 1 + mx || p.y > h - 1 + my) return null;
  if (!isConvex(quad)) return null;
  const area = polygonArea(quad);
  if (area < minArea) return null;
  const minSide = 0.06 * Math.min(w, h);
  for (let i = 0; i < 4; i++) if (dist(quad[i], quad[(i + 1) % 4]) < minSide) return null;
  const angles = interiorAngles(quad);
  let angleFactor = 1;
  for (const a of angles) {
    if (a < 25 || a > 155) return null;
    const dev = Math.abs(a - 90);
    if (dev > 35) angleFactor = Math.min(angleFactor, clamp(1 - (dev - 35) / 30, 0.3, 1));
  }
  let sum = 0;
  let min = 1;
  const support: [number, number, number, number] = [0, 0, 0, 0];
  const qcx = (quad[0].x + quad[1].x + quad[2].x + quad[3].x) / 4;
  const qcy = (quad[0].y + quad[1].y + quad[2].y + quad[3].y) / 4;
  // sides along the frame border: the page continues out of view
  const onBorder: boolean[] = [];
  for (let i = 0; i < 4; i++) {
    const p = quad[i];
    const q = quad[(i + 1) % 4];
    onBorder.push((p.x <= 1.5 && q.x <= 1.5) || (p.y <= 1.5 && q.y <= 1.5) || (p.x >= w - 2.5 && q.x >= w - 2.5) || (p.y >= h - 2.5 && q.y >= h - 2.5));
    let s = sideSupport(E, p, q);
    // an edge with the same surface on both sides (a line inside the page) is not an outline
    if (s > 0) s *= clamp(sideContrast(E, p, q, qcx, qcy) / 4, 0.1, 1);
    support[i] = s;
    sum += s;
    if (s < min) min = s;
  }
  const sup = 0.55 * (sum / 4) + 0.45 * min;
  // For ranking only, a cut-off side counts as half-supported (one or two of them): a page running
  // out of the frame beats the part of it bounded by a text line or a ruled line. Confidence keeps
  // the evidence alone, so such pages still come back unreliable.
  let supR = sup;
  const nb = onBorder.filter(Boolean).length;
  if (nb > 0 && nb <= 2) {
    let sumR = 0;
    let minR = 1;
    for (let i = 0; i < 4; i++) {
      const v = onBorder[i] ? Math.max(support[i], 0.4) : support[i];
      sumR += v;
      if (v < minR) minR = v;
    }
    supR = 0.55 * (sumR / 4) + 0.45 * minR;
  }
  const areaRatio = area / (w * h);
  const sizeFactor = Math.min(1, Math.sqrt(areaRatio / 0.1));
  // an object running out of the frame ranks below one in full view
  const cut = cutOff(quad, w, h) ? 0.85 : 1;
  const rank = supR * (0.6 + 0.4 * Math.min(1, Math.sqrt(areaRatio / 0.5))) * angleFactor * cut;
  return { quad, rank, confidence: clamp(sup * sizeFactor * angleFactor, 0, 1), support };
}

/** A corner lies outside the frame (beyond 1 % of its size): the object is not fully in view. */
function cutOff(q: readonly Point[], w: number, h: number): boolean {
  const m = 0.01 * Math.max(w, h);
  return q.some((p) => p.x < -m || p.y < -m || p.x > w - 1 + m || p.y > h - 1 + m);
}

const selBuf = { sel: new Int32Array(1024) };

/** Robust line fit to edge pixels near the side p0→p1 whose normals agree with the side. */
function fitSide(E: Edges, p0: Point, p1: Point): Line | null {
  const dx = p1.x - p0.x;
  const dy = p1.y - p0.y;
  const len = Math.hypot(dx, dy);
  if (len < 4) return null;
  const ux = dx / len;
  const uy = dy / len;
  const nx = -uy;
  const ny = ux;
  const maxD = Math.max(2.5, 0.03 * len);
  if (selBuf.sel.length < E.n) selBuf.sel = new Int32Array(E.n);
  const sel = selBuf.sel;
  let count = 0;
  for (let i = 0; i < E.n; i++) {
    const rx = E.px[i] - p0.x;
    const ry = E.py[i] - p0.y;
    const t = (rx * ux + ry * uy) / len;
    if (t < 0.04 || t > 0.96) continue;
    const d = rx * nx + ry * ny;
    if (d > maxD || d < -maxD) continue;
    if (Math.abs(E.nx[i] * nx + E.ny[i] * ny) < 0.9) continue;
    sel[count++] = i;
  }
  if (count < Math.max(8, 0.2 * len)) return null;
  let line = fitLine(E.px, E.py, E.wt, sel, count);
  if (!line) return null;
  // Two rounds of trimming: drop residuals > max(1 px, 2.5 × median).
  for (let round = 0; round < 2; round++) {
    const res = new Float32Array(count);
    for (let k = 0; k < count; k++) {
      const i = sel[k];
      res[k] = Math.abs(line.nx * E.px[i] + line.ny * E.py[i] - line.c);
    }
    const sorted = res.slice().sort();
    const med = sorted[count >> 1];
    const lim = Math.max(1, 2.5 * med);
    let kept = 0;
    for (let k = 0; k < count; k++) if (res[k] <= lim) sel[kept++] = sel[k];
    if (kept < Math.max(6, 0.15 * len)) break;
    count = kept;
    const next = fitLine(E.px, E.py, E.wt, sel, count);
    if (!next) break;
    line = next;
  }
  return line;
}

function refineQuad(q: Quad, E: Edges): Quad | null {
  const lines: Line[] = [];
  let fitted = 0;
  for (let i = 0; i < 4; i++) {
    const a = q[i];
    const b = q[(i + 1) % 4];
    const l = fitSide(E, a, b);
    if (l) fitted++;
    lines.push(l ?? lineThrough(a, b));
  }
  if (!fitted) return null;
  return intersectSides(q, lines);
}

/** Corner i = intersection of side (i − 1) and side i; null when a corner jumps too far. */
function intersectSides(q: Quad, lines: Line[]): Quad | null {
  const out: Point[] = [];
  for (let i = 0; i < 4; i++) {
    const p = intersectLines(lines[(i + 3) % 4], lines[i]);
    if (!p) return null;
    const moved = dist(p, q[i]);
    const ref = Math.min(dist(q[i], q[(i + 1) % 4]), dist(q[i], q[(i + 3) % 4]));
    if (moved > 0.25 * ref) return null;
    out.push(p);
  }
  return out as Quad;
}

/**
 * Robust side fit for an approximate side p0→p1: edge pixels in a band around the side whose
 * gradient is normal to it vote in a small (angle × offset) space; of the lines with at least 60 %
 * of the best support, the one nearest the guess wins (a corner-cutting guess lies inside the
 * outline with no edge of its own, while a guess already on an edge — a screen's display inside
 * its bezel — must not jump to a parallel edge). Least squares on its inliers, trimmed twice.
 * Unlike `fitSide`, the band reaches the straight outer edge from a hull-based guess that cut a
 * rounded corner (ID cards, passports), and corner arcs drop out as outliers.
 */
interface SideSearch {
  /** Offsets (px, + = outward) searched. */
  dMin: number;
  dMax: number;
  /** Which of the well-supported lines: nearest the guess, or the innermost one. */
  prefer: "nearest" | "innermost";
  /** +1: the gradient must point inward (brighter inside), 0: either. */
  polarity: number;
  /** Only lines with a clearly brighter inside (a page against its surroundings) qualify. */
  bright?: boolean;
}

function fitSideRobust(E: Edges, p0: Point, p1: Point, cx: number, cy: number, band: number, search?: SideSearch): Line | null {
  const dMin = search ? search.dMin : -band;
  const dMax = search ? search.dMax : band;
  const prefer = search ? search.prefer : "nearest";
  const polarity = search ? search.polarity : 0;
  const brightOnly = search ? !!search.bright : false;
  const dx = p1.x - p0.x;
  const dy = p1.y - p0.y;
  const len = Math.hypot(dx, dy);
  if (len < 8) return null;
  const ux = dx / len;
  const uy = dy / len;
  let nx = -uy;
  let ny = ux;
  // outward normal (away from the quad centroid)
  if ((p0.x - cx) * nx + (p0.y - cy) * ny < 0) {
    nx = -nx;
    ny = -ny;
  }
  const mx = (p0.x + p1.x) / 2;
  const my = (p0.y + p1.y) / 2;
  const half = len / 2;
  if (selBuf.sel.length < E.n) selBuf.sel = new Int32Array(E.n);
  const sel = selBuf.sel;
  const ss: number[] = [];
  const ds: number[] = [];
  let count = 0;
  for (let i = 0; i < E.n; i++) {
    const rx = E.px[i] - mx;
    const ry = E.py[i] - my;
    const s = rx * ux + ry * uy;
    if (s < -0.44 * len || s > 0.44 * len) continue;
    const d = rx * nx + ry * ny;
    if (d > dMax || d < dMin) continue;
    const dot = E.nx[i] * nx + E.ny[i] * ny;
    if (Math.abs(dot) < 0.94) continue; // ±20°
    if (polarity > 0 && dot > 0) continue; // gradient (dark → bright) must point inward
    sel[count++] = i;
    ss.push(s);
    ds.push(d);
  }
  if (count < Math.max(8, 0.12 * len)) return null;
  // votes: offset at the side's midpoint (1 px bins) × angle (±3° in 0.5° steps)
  const NA = 13;
  const maxShift = half * Math.tan((3 * Math.PI) / 180);
  const lo = dMin - maxShift - 2;
  const NB = Math.ceil(dMax - dMin + 2 * (maxShift + 2)) + 1;
  const acc = new Float32Array(NA * NB);
  const tans = new Float64Array(NA);
  for (let a = 0; a < NA; a++) tans[a] = Math.tan(((a - 6) * 0.5 * Math.PI) / 180);
  for (let k = 0; k < count; k++) {
    for (let a = 0; a < NA; a++) {
      const off = ds[k] - ss[k] * tans[a] - lo;
      const b = Math.floor(off);
      const f = off - b;
      if (b >= 0 && b + 1 < NB) {
        acc[a * NB + b] += 1 - f;
        acc[a * NB + b + 1] += f;
      }
    }
  }
  const sm = new Float32Array(NA * NB);
  let best = 0;
  for (let a = 0; a < NA; a++) {
    for (let b = 1; b + 1 < NB; b++) {
      const v = 0.25 * acc[a * NB + b - 1] + 0.5 * acc[a * NB + b] + 0.25 * acc[a * NB + b + 1];
      sm[a * NB + b] = v;
      if (v > best) best = v;
    }
  }
  if (best <= 0) return null;
  // luma step across a candidate line (inside − outside), median over the side
  const step = (a: number, b: number) => {
    const d0 = b + lo;
    const ta = tans[a];
    const vals: number[] = [];
    for (let k = 1; k <= 9; k++) {
      const sOff = (k / 10 - 0.5) * 0.88 * len;
      const dd = d0 + sOff * ta;
      const bx = mx + ux * sOff;
      const by = my + uy * sOff;
      const vin = bilinear(E.L, E.w, E.h, bx + nx * (dd - 3), by + ny * (dd - 3));
      const vout = bilinear(E.L, E.w, E.h, bx + nx * (dd + 3), by + ny * (dd + 3));
      vals.push(vin - vout);
    }
    vals.sort((u, v) => u - v);
    return vals[4];
  };
  // significant peaks; when some have the page polarity (brighter inside) only those compete
  const peaks: { a: number; b: number }[] = [];
  for (let b = 1; b + 1 < NB; b++) {
    for (let a = 0; a < NA; a++) {
      const v = sm[a * NB + b];
      if (v < 0.6 * best) continue;
      let isMax = true;
      for (let da = -1; da <= 1 && isMax; da++) {
        for (let db = -2; db <= 2; db++) {
          if (!da && !db) continue;
          const aa = a + da;
          const bb = b + db;
          if (aa < 0 || aa >= NA || bb < 0 || bb >= NB) continue;
          if (sm[aa * NB + bb] > v) {
            isMax = false;
            break;
          }
        }
      }
      if (isMax) peaks.push({ a, b });
    }
  }
  let pool = peaks;
  if (brightOnly) {
    pool = peaks.filter((pk) => step(pk.a, pk.b) >= 10);
    if (!pool.length) return null;
  }
  let pa = -1;
  let pb = -1;
  let pDist = Infinity;
  for (const { a, b } of pool) {
    const dd = prefer === "nearest" ? Math.abs(b + lo) : b + lo;
    if (dd < pDist) {
      pDist = dd;
      pa = a;
      pb = b;
    }
  }
  if (pa < 0) return null;
  const tanA = tans[pa];
  const d0 = pb + lo;
  let kept = 0;
  for (let k = 0; k < count; k++) {
    if (Math.abs(ds[k] - ss[k] * tanA - d0) <= 1.5) sel[kept++] = sel[k];
  }
  if (kept < Math.max(6, 0.1 * len)) return null;
  let line = fitLine(E.px, E.py, E.wt, sel, kept);
  if (!line) return null;
  for (let round = 0; round < 2; round++) {
    const res = new Float32Array(kept);
    for (let k = 0; k < kept; k++) {
      const i = sel[k];
      res[k] = Math.abs(line.nx * E.px[i] + line.ny * E.py[i] - line.c);
    }
    const sorted = res.slice().sort();
    const lim = Math.max(0.75, 2.5 * sorted[kept >> 1]);
    let k2 = 0;
    for (let k = 0; k < kept; k++) if (res[k] <= lim) sel[k2++] = sel[k];
    if (k2 < Math.max(6, 0.1 * len)) break;
    kept = k2;
    const next = fitLine(E.px, E.py, E.wt, sel, kept);
    if (!next) break;
    line = next;
  }
  return line;
}

function refineQuadRobust(q: Quad, E: Edges, bright = false): Quad | null {
  const cx = (q[0].x + q[1].x + q[2].x + q[3].x) / 4;
  const cy = (q[0].y + q[1].y + q[2].y + q[3].y) / 4;
  let minSide = Infinity;
  for (let i = 0; i < 4; i++) minSide = Math.min(minSide, dist(q[i], q[(i + 1) % 4]));
  const band = clamp(0.06 * minSide, 4, 18);
  const lines: Line[] = [];
  let fitted = 0;
  for (let i = 0; i < 4; i++) {
    const a = q[i];
    const b = q[(i + 1) % 4];
    const l = fitSideRobust(E, a, b, cx, cy, band, bright ? { dMin: -band, dMax: band, prefer: "nearest", polarity: 0, bright } : undefined);
    if (l) fitted++;
    else if (bright) return null; // all four sides must show the page polarity
    lines.push(l ?? lineThrough(a, b));
  }
  if (!fitted) return null;
  return intersectSides(q, lines);
}

/**
 * The outline just inside `q` on all four sides (a screen inside its bezel, a whiteboard inside its
 * frame, book pages inside the cover): the innermost well-supported parallel edge, brighter inside,
 * within 15 % of the shorter side.
 */
function peelQuad(q: Quad, E: Edges): Quad | null {
  const cx = (q[0].x + q[1].x + q[2].x + q[3].x) / 4;
  const cy = (q[0].y + q[1].y + q[2].y + q[3].y) / 4;
  let minSide = Infinity;
  for (let i = 0; i < 4; i++) minSide = Math.min(minSide, dist(q[i], q[(i + 1) % 4]));
  const lines: Line[] = [];
  for (let i = 0; i < 4; i++) {
    const l = fitSideRobust(E, q[i], q[(i + 1) % 4], cx, cy, 0, {
      dMin: -0.15 * minSide,
      dMax: -2,
      prefer: "innermost",
      polarity: 1,
    });
    if (!l) return null;
    lines.push(l);
  }
  const out: Point[] = [];
  for (let i = 0; i < 4; i++) {
    const p = intersectLines(lines[(i + 3) % 4], lines[i]);
    if (!p) return null;
    out.push(p);
  }
  return out as Quad;
}

// ---------------------------------------------------------------------------
// Candidate generation
// ---------------------------------------------------------------------------

/** Per-row leftmost/rightmost pixel of each selected label → points for hull computation. */
function rowExtremes(labels: Int32Array, w: number, h: number, wanted: Map<number, number>): Point[][] {
  const k = wanted.size;
  const lo = new Int32Array(k * h).fill(-1);
  const hi = new Int32Array(k * h).fill(-1);
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      const l = labels[row + x];
      if (!l) continue;
      const s = wanted.get(l);
      if (s === undefined) continue;
      const j = s * h + y;
      if (lo[j] < 0) lo[j] = x;
      hi[j] = x;
    }
  }
  const out: Point[][] = [];
  for (let s = 0; s < k; s++) {
    const pts: Point[] = [];
    for (let y = 0; y < h; y++) {
      const j = s * h + y;
      if (lo[j] < 0) continue;
      pts.push({ x: lo[j], y });
      if (hi[j] !== lo[j]) pts.push({ x: hi[j], y });
    }
    out.push(pts);
  }
  return out;
}

function quadFromPoints(pts: readonly Point[]): Quad | null {
  if (pts.length < 4) return null;
  const hull = convexHull(pts);
  const q = reducePolygon(hull, 4);
  return q ? orderQuad(q) : null;
}

function regionCandidates(L: Float32Array, w: number, h: number, minArea: number, out: Quad[]): void {
  const n = w * h;
  const g8 = new Uint8Array(n);
  for (let i = 0; i < n; i++) g8[i] = L[i] < 0 ? 0 : L[i] > 255 ? 255 : L[i];
  const hist = histogram256(g8);
  const t = otsuThreshold(hist);
  let s0 = 0;
  let c0 = 0;
  let s1 = 0;
  let c1 = 0;
  for (let v = 0; v < 256; v++) {
    if (v <= t) {
      s0 += v * hist[v];
      c0 += hist[v];
    } else {
      s1 += v * hist[v];
      c1 += hist[v];
    }
  }
  if (!c0 || !c1 || s1 / c1 - s0 / c0 < 25) return;
  const bright = new Uint8Array(n);
  for (let i = 0; i < n; i++) bright[i] = g8[i] > t ? 1 : 0;
  const r = Math.max(1, Math.round(Math.max(w, h) / 320));
  const opened = maxFilter(minFilter(bright, w, h, r), w, h, r);
  const comps = labelComponents(opened, w, h, false);
  let best = 0;
  for (let l = 1; l <= comps.count; l++) if (!best || comps.area[l] > comps.area[best]) best = l;
  const wanted = new Map<number, number>();
  if (best && comps.area[best] >= minArea && comps.area[best] < 0.97 * n) wanted.set(best, wanted.size);
  // Dark page on a bright surface: largest dark component not touching the frame.
  const dark = new Uint8Array(n);
  for (let i = 0; i < n; i++) dark[i] = opened[i] ? 0 : 1;
  const dc = labelComponents(dark, w, h, false);
  let bestDark = 0;
  for (let l = 1; l <= dc.count; l++) {
    if (dc.minX[l] === 0 || dc.minY[l] === 0 || dc.maxX[l] === w - 1 || dc.maxY[l] === h - 1) continue;
    if (!bestDark || dc.area[l] > dc.area[bestDark]) bestDark = l;
  }
  if (wanted.size) {
    const [pts] = rowExtremes(comps.labels, w, h, wanted);
    const q = quadFromPoints(pts);
    if (q) out.push(q);
  }
  if (bestDark && dc.area[bestDark] >= minArea) {
    const [pts] = rowExtremes(dc.labels, w, h, new Map([[bestDark, 0]]));
    const q = quadFromPoints(pts);
    if (q) out.push(q);
  }
}

interface Segment {
  /** Unit normal (gradient direction, dark → bright) and offset: nx·x + ny·y = c. */
  nx: number;
  ny: number;
  c: number;
  /** End points. */
  ax: number;
  ay: number;
  bx: number;
  by: number;
  len: number;
  /** Point moments (for refits after merging) and the summed gradient direction (polarity). */
  n: number;
  sx: number;
  sy: number;
  sxx: number;
  sxy: number;
  syy: number;
  gx: number;
  gy: number;
}

/** Total least-squares line from the moments; end points projected onto it. */
function fitSegment(sg: Segment, pts: number[]): void {
  const mx = sg.sx / sg.n;
  const my = sg.sy / sg.n;
  const cxx = sg.sxx / sg.n - mx * mx;
  const cxy = sg.sxy / sg.n - mx * my;
  const cyy = sg.syy / sg.n - my * my;
  const theta = 0.5 * Math.atan2(2 * cxy, cxx - cyy);
  let nx = -Math.sin(theta);
  let ny = Math.cos(theta);
  if (nx * sg.gx + ny * sg.gy < 0) {
    nx = -nx;
    ny = -ny;
  }
  const c = nx * mx + ny * my;
  let t0 = Infinity;
  let t1 = -Infinity;
  for (let k = 0; k < pts.length; k += 2) {
    const t = -ny * pts[k] + nx * pts[k + 1];
    if (t < t0) t0 = t;
    if (t > t1) t1 = t;
  }
  sg.nx = nx;
  sg.ny = ny;
  sg.c = c;
  sg.ax = nx * c - ny * t0;
  sg.ay = ny * c + nx * t0;
  sg.bx = nx * c - ny * t1;
  sg.by = ny * c + nx * t1;
  sg.len = t1 - t0;
}

/**
 * Straight segments, LSD-style: regions of 8-connected edge points grown from the strongest ones
 * while each new point's gradient stays within 22.5° of the region's mean direction (so regions
 * end at corners and never follow texture), fitted with a line; collinear pieces of one side
 * (split by an occluder, by texture touching it or by a gap in contrast) are merged and refitted.
 */
function lineSegments(E: Edges, minLen: number): Segment[] {
  const { w, h, edge, pix } = E;
  const n = w * h;
  const at = new Int32Array(n).fill(-1);
  for (let e = 0; e < E.n; e++) at[pix[e]] = e;
  const order = new Int32Array(E.n);
  for (let e = 0; e < E.n; e++) order[e] = e;
  order.sort((a, b) => E.wt[b] - E.wt[a]);
  const used = new Uint8Array(n);
  const nb = [-w - 1, -w, -w + 1, -1, 1, w - 1, w, w + 1];
  const cosTol = Math.cos((22.5 * Math.PI) / 180);
  const pieces: Segment[] = [];
  const region: number[] = [];
  for (let k = 0; k < E.n; k++) {
    const s = order[k];
    if (used[pix[s]]) continue;
    used[pix[s]] = 1;
    region.length = 0;
    region.push(s);
    let sx = E.nx[s];
    let sy = E.ny[s];
    for (let r = 0; r < region.length; r++) {
      const q0 = pix[region[r]];
      for (let j = 0; j < 8; j++) {
        const q = q0 + nb[j];
        if (!edge[q] || used[q]) continue;
        const f = at[q];
        if (E.nx[f] * sx + E.ny[f] * sy < cosTol * Math.hypot(sx, sy)) continue;
        used[q] = 1;
        region.push(f);
        sx += E.nx[f];
        sy += E.ny[f];
      }
    }
    if (region.length < minLen) continue;
    // total least squares, then again on the points within 1.5 px (texture that joined the
    // region with a similar gradient direction drops out)
    let cnt = region.length;
    let line: Line | null = null;
    for (let round = 0; round < 3 && cnt >= minLen; round++) {
      line = fitLine(E.px, E.py, E.wt, region, cnt);
      if (!line) break;
      let kept = 0;
      for (let r = 0; r < cnt; r++) {
        const f = region[r];
        if (Math.abs(line.nx * E.px[f] + line.ny * E.py[f] - line.c) <= 1.5) region[kept++] = f;
      }
      if (kept === cnt) break;
      cnt = kept;
    }
    if (!line || cnt < minLen || cnt < 0.6 * region.length) continue; // a curve, not a side
    const sg: Segment = { nx: 0, ny: 0, c: 0, ax: 0, ay: 0, bx: 0, by: 0, len: 0, n: 0, sx: 0, sy: 0, sxx: 0, sxy: 0, syy: 0, gx: sx, gy: sy };
    const ext: number[] = [];
    let t0 = Infinity;
    let t1 = -Infinity;
    let i0 = 0;
    let i1 = 0;
    for (let r = 0; r < cnt; r++) {
      const f = region[r];
      const x = E.px[f];
      const y = E.py[f];
      sg.n++;
      sg.sx += x;
      sg.sy += y;
      sg.sxx += x * x;
      sg.sxy += x * y;
      sg.syy += y * y;
      const t = -line.ny * x + line.nx * y;
      if (t < t0) {
        t0 = t;
        i0 = f;
      }
      if (t > t1) {
        t1 = t;
        i1 = f;
      }
    }
    ext.push(E.px[i0], E.py[i0], E.px[i1], E.py[i1]);
    fitSegment(sg, ext);
    if (sg.len >= minLen) pieces.push(sg);
  }
  pieces.sort((a, b) => b.len - a.len);
  // merge collinear pieces into the longest one, refitting as the group grows
  const out: Segment[] = [];
  const maxGap = 0.5 * Math.min(w, h);
  const cos3 = Math.cos((3 * Math.PI) / 180);
  for (const pc of pieces) {
    let merged = false;
    for (const g of out) {
      if (g.nx * pc.nx + g.ny * pc.ny < cos3) continue; // same polarity, ≤ 3°
      const ta = -g.ny * pc.ax + g.nx * pc.ay;
      const tb = -g.ny * pc.bx + g.nx * pc.by;
      const g0 = -g.ny * g.ax + g.nx * g.ay;
      const g1 = -g.ny * g.bx + g.nx * g.by;
      const gap = Math.max(0, Math.min(ta, tb) - g1, g0 - Math.max(ta, tb));
      if (gap > maxGap) continue;
      const tol = 2 + 0.0175 * gap;
      if (Math.abs(g.nx * pc.ax + g.ny * pc.ay - g.c) > tol || Math.abs(g.nx * pc.bx + g.ny * pc.by - g.c) > tol) continue;
      g.n += pc.n;
      g.sx += pc.sx;
      g.sy += pc.sy;
      g.sxx += pc.sxx;
      g.sxy += pc.sxy;
      g.syy += pc.syy;
      g.gx += pc.gx;
      g.gy += pc.gy;
      fitSegment(g, [g.ax, g.ay, g.bx, g.by, pc.ax, pc.ay, pc.bx, pc.by]);
      merged = true;
      break;
    }
    if (!merged) out.push({ ...pc });
  }
  out.sort((a, b) => b.len - a.len);
  return out;
}

/**
 * Quads spanned by two opposite sides: pairs of long, roughly anti-parallel segments (gradients
 * point inward on both sides of a page, or outward on both), closed at each end by a segment that
 * crosses both near that end (the short sides) or, failing that, by a cut across the pair's full
 * extent. Works on cluttered backgrounds where the outline merges with texture or with an object
 * touching the page.
 */
function segmentCandidates(E: Edges, minArea: number, out: Quad[]): void {
  const { w, h } = E;
  const all = lineSegments(E, 0.06 * Math.min(w, h));
  const segs = all.filter((sg) => sg.len >= 0.12 * Math.min(w, h)).slice(0, 40);
  const caps = all.slice(0, 60);
  const found: { q: Quad; s: number }[] = [];
  for (let i = 0; i < segs.length; i++) {
    for (let j = i + 1; j < segs.length; j++) {
      const a = segs[i];
      const b = segs[j];
      if (a.nx * b.nx + a.ny * b.ny > -0.866) continue; // opposite sides: anti-parallel within 30°
      const dx = -a.ny;
      const dy = a.nx;
      const ts = [a.ax * dx + a.ay * dy, a.bx * dx + a.by * dy, b.ax * dx + b.ay * dy, b.bx * dx + b.by * dy];
      const lo = Math.min(...ts);
      const hi = Math.max(...ts);
      const span = hi - lo;
      const La: Line = { nx: a.nx, ny: a.ny, c: a.c };
      const Lb: Line = { nx: b.nx, ny: b.ny, c: b.c };
      const ends: [Line[], Line[]] = [[{ nx: dx, ny: dy, c: lo }], [{ nx: dx, ny: dy, c: hi }]];
      for (const cp of caps) {
        if (cp === a || cp === b || Math.abs(cp.nx * a.nx + cp.ny * a.ny) > 0.866) continue; // crosses at ≥ 30°
        const L: Line = { nx: cp.nx, ny: cp.ny, c: cp.c };
        const pa = intersectLines(La, L);
        const pb = intersectLines(Lb, L);
        if (!pa || !pb) continue;
        const ta = pa.x * dx + pa.y * dy;
        const tb = pb.x * dx + pb.y * dy;
        if (Math.abs(ta - lo) < 0.15 * span && Math.abs(tb - lo) < 0.15 * span) ends[0].push(L);
        else if (Math.abs(ta - hi) < 0.15 * span && Math.abs(tb - hi) < 0.15 * span) ends[1].push(L);
      }
      let best: { q: Quad; s: number } | null = null;
      const tryQuad = (pts: (Point | null)[]) => {
        if (pts.some((p) => !p)) return;
        const sc = evaluate(pts as Point[], E, minArea);
        if (sc && (!best || sc.rank > best.s)) best = { q: sc.quad, s: sc.rank };
      };
      tryQuad(convexHull([
        { x: a.ax, y: a.ay },
        { x: a.bx, y: a.by },
        { x: b.ax, y: b.ay },
        { x: b.bx, y: b.by },
      ]));
      for (const t of ends[0]) {
        for (const u of ends[1]) tryQuad([intersectLines(La, t), intersectLines(Lb, t), intersectLines(Lb, u), intersectLines(La, u)]);
      }
      if (best) found.push(best);
    }
  }
  found.sort((u, v) => v.s - u.s);
  for (const f of found.slice(0, 6)) out.push(f.q);
}

/**
 * Quads from long edge components: each component's hull, and greedy unions (a page outline is
 * often split into several components).
 */
function edgeCandidates(E: Edges, minArea: number, out: Quad[], maxComps = 8): void {
  const { w, h } = E;
  const comps = labelComponents(E.edge, w, h, true);
  const minExtent = 0.15 * Math.min(w, h);
  const ids: number[] = [];
  for (let l = 1; l <= comps.count; l++) {
    const ext = Math.max(comps.maxX[l] - comps.minX[l], comps.maxY[l] - comps.minY[l]);
    if (ext >= minExtent) ids.push(l);
  }
  ids.sort((a, b) => comps.area[b] - comps.area[a]);
  const top = ids.slice(0, maxComps);
  if (!top.length) return;
  const wanted = new Map<number, number>();
  top.forEach((l, i) => wanted.set(l, i));
  const pts = rowExtremes(comps.labels, w, h, wanted);
  const hulls = pts.map((p) => convexHull(p));
  const quick = (hullPts: Point[]): { q: Quad; s: number } | null => {
    const q = quadFromPoints(hullPts);
    if (!q) return null;
    const sc = evaluate(q, E, minArea);
    return sc ? { q: sc.quad, s: sc.rank } : null;
  };
  let bestIdx = -1;
  let bestScore = -1;
  for (let i = 0; i < hulls.length; i++) {
    const r = quick(hulls[i]);
    if (!r) continue;
    out.push(r.q);
    if (r.s > bestScore) {
      bestScore = r.s;
      bestIdx = i;
    }
  }
  // Greedy union: a page outline is often split into several edge components.
  const seedIdx = bestIdx >= 0 ? bestIdx : 0;
  const inSet = new Set<number>([seedIdx]);
  let union = hulls[seedIdx].slice();
  let unionScore = bestIdx >= 0 ? bestScore : -1;
  for (let iter = 0; iter < hulls.length; iter++) {
    let pick = -1;
    let pickScore = unionScore + 0.02;
    let pickHull: Point[] | null = null;
    for (let j = 0; j < hulls.length; j++) {
      if (inSet.has(j)) continue;
      const merged = convexHull(union.concat(hulls[j]));
      const r = quick(merged);
      if (r && r.s > pickScore) {
        pick = j;
        pickScore = r.s;
        pickHull = merged;
      }
    }
    if (pick < 0 || !pickHull) break;
    inSet.add(pick);
    union = pickHull;
    unionScore = pickScore;
  }
  if (inSet.size > 1) {
    const q = quadFromPoints(union);
    if (q) out.push(q);
  }
}

/** Is it darker outside the outline, on all four sides? A sheet that lies on something, then, and nothing printed on a page. */
function isOnDarker(q: Quad, E: Edges): boolean {
  const [cx, cy] = [(q[0].x + q[1].x + q[2].x + q[3].x) / 4, (q[0].y + q[1].y + q[2].y + q[3].y) / 4];
  return q.every((p, i) => sideStep(E, p, q[(i + 1) % 4], cx, cy).luma >= 10);
}

/** Every candidate, refined two ways, scored on `E`. */
function scoreAll(candidates: Quad[], E: Edges, minArea: number): Scored[] {
  const out: Scored[] = [];
  for (const c of candidates) {
    const opts: Quad[] = [];
    let bright: Quad | null = null;
    if (E.n > 0) {
      bright = refineQuadRobust(c, E, true);
      if (bright) opts.push(bright);
      const robust = refineQuadRobust(c, E);
      if (robust) opts.push(robust);
      const refined = refineQuad(c, E);
      if (refined) opts.push(refined);
    }
    opts.push(c);
    for (const q of opts) {
      const s = evaluate(q, E, minArea);
      if (!s) continue;
      if (q === bright) s.bright = true;
      out.push(s);
    }
  }
  out.sort((a, b) => b.rank - a.rank);
  return out;
}

/** The first `n` of `scored` that are not the same outline once more. */
function distinct(scored: readonly Scored[], n: number): Scored[] {
  const out: Scored[] = [];
  for (const s of scored) {
    if (out.length >= n) break;
    if (!out.some((o) => o.quad.every((p, i) => dist(p, s.quad[i]) < 4))) out.push(s);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Selection: shape prior, nested outlines
// ---------------------------------------------------------------------------

const KIND_ASPECT: Partial<Record<DocumentKind, number>> = { card: 85.6 / 53.98, passport: 125 / 88 };

/** Multiplier 0.35..1 for how well the quad's true aspect (perspective-corrected) fits `expect`. */
function shapePrior(q: Quad, w: number, h: number, expect: DocumentKind | undefined): number {
  const target = expect ? KIND_ASPECT[expect] : undefined;
  if (!target) return 1;
  const est = estimateQuadSize(q, w, h);
  const a = est.aspect >= 1 ? est.aspect : 1 / est.aspect;
  const rel = Math.abs(Math.log(a / target));
  return clamp(1 - Math.max(0, rel - 0.06) * 4, 0.35, 1);
}

/**
 * Is `inner` an outline inside a plain frame `outer` (screen bezel, whiteboard frame, book cover,
 * the sheet under a card)? The band between them must be homogeneous and differ from the inside.
 * A photo printed on a page fails: the band around it holds text.
 */
function framedBy(inner: Quad, outer: Quad, luma: Uint8Array, w: number, h: number): boolean {
  for (const p of inner) if (!pointInConvex(p, outer, 1)) return false;
  const ar = polygonArea(inner) / polygonArea(outer);
  if (ar < 0.3 || ar > 0.97) return false;
  const mOut = polygonMask(outer, w, h);
  const mIn = polygonMask(inner, w, h);
  // keep 2 px away from both outlines
  const outerCore = minFilter(mOut, w, h, 2);
  const innerGrown = maxFilter(mIn, w, h, 2);
  const innerCore = minFilter(mIn, w, h, 3);
  const bandH = new Float64Array(256);
  const inH = new Float64Array(256);
  let bc = 0;
  let ic = 0;
  for (let i = 0; i < w * h; i++) {
    if (outerCore[i] && !innerGrown[i]) {
      bandH[luma[i]]++;
      bc++;
    } else if (innerCore[i]) {
      inH[luma[i]]++;
      ic++;
    }
  }
  if (bc < 50 || ic < 50) return false;
  const med = (hh: Float64Array, c: number) => {
    let a = 0;
    for (let v = 0; v < 256; v++) {
      a += hh[v];
      if (a >= c / 2) return v;
    }
    return 255;
  };
  const bm = med(bandH, bc);
  const im = med(inH, ic);
  let near = 0;
  for (let v = Math.max(0, bm - 25); v <= Math.min(255, bm + 25); v++) near += bandH[v];
  // a plain frame, clearly darker than what it holds
  return near >= 0.6 * bc && im - bm >= 25;
}

/**
 * Cheap test for a frame inside `q`: on at least three sides, a strip just inside the outline is
 * clearly darker than the region a little further in (bezel, whiteboard frame, book cover).
 */
function hasFrame(q: Quad, luma: Uint8Array, w: number, h: number): boolean {
  const cx = (q[0].x + q[1].x + q[2].x + q[3].x) / 4;
  const cy = (q[0].y + q[1].y + q[2].y + q[3].y) / 4;
  let minSide = Infinity;
  for (let i = 0; i < 4; i++) minSide = Math.min(minSide, dist(q[i], q[(i + 1) % 4]));
  let framed = 0;
  for (let i = 0; i < 4; i++) {
    const a = q[i];
    const b = q[(i + 1) % 4];
    const len = dist(a, b) || 1;
    let nx = -(b.y - a.y) / len;
    let ny = (b.x - a.x) / len;
    if ((cx - a.x) * nx + (cy - a.y) * ny < 0) {
      nx = -nx;
      ny = -ny;
    } // inward
    const strip = (d0: number, d1: number) => {
      const vals: number[] = [];
      for (let t = 0.2; t <= 0.8; t += 0.04) {
        for (let dd = d0; dd <= d1; dd += 1) {
          const x = Math.round(a.x + (b.x - a.x) * t + nx * dd);
          const y = Math.round(a.y + (b.y - a.y) * t + ny * dd);
          if (x >= 0 && y >= 0 && x < w && y < h) vals.push(luma[y * w + x]);
        }
      }
      vals.sort((u, v) => u - v);
      return vals.length ? vals[vals.length >> 1] : 0;
    };
    const outer = strip(2, Math.max(3, 0.035 * minSide));
    const inner = strip(0.08 * minSide, 0.14 * minSide);
    if (inner - outer >= 20) framed++;
  }
  return framed >= 3;
}

function select(
  scored: Scored[],
  E: Edges,
  getFine: () => Edges,
  minArea: number,
  luma: Uint8Array,
  w: number,
  h: number,
  prior: (q: Quad) => number,
): Scored | null {
  if (!scored.length) return null;
  // the prior folds into the rank; confidence keeps the evidence alone
  const ranked = scored.map((s) => ({ s, r: s.rank * prior(s.quad) })).sort((a, b) => b.r - a.r);
  let best = ranked[0];
  // the same object fitted to page-polarity edges (inside brighter: the board inside its frame, the
  // pages inside the cover) beats a fit that mixes in the frame's outer edge
  if (!best.s.bright) {
    const tol = 0.06 * Math.max(w, h);
    for (const c of ranked) {
      if (c.r < 0.93 * best.r) break;
      if (!c.s.bright) continue;
      let far = 0;
      for (let i = 0; i < 4; i++) far = Math.max(far, dist(c.s.quad[i], best.s.quad[i]));
      if (far <= tol) {
        best = c;
        break;
      }
    }
  }
  // an outline nested in a plain, darker frame wins over the frame (frames within frames too)
  for (let guard = 0; guard < 3; guard++) {
    let pick: typeof best | null = null;
    for (const c of ranked) {
      if (c === best || c.r < 0.8 * best.r) continue;
      if (Math.min(...c.s.support) < 0.6) continue;
      if (!framedBy(c.s.quad, best.s.quad, luma, w, h)) continue;
      if (!pick || polygonArea(c.s.quad) > polygonArea(pick.s.quad)) pick = c;
    }
    if (!pick) {
      // no candidate inside: look for the inner outline directly (with noise-level edges when the
      // frame/content step is faint, but only where a frame is visible at all)
      let peeled = E.n > 0 ? peelQuad(best.s.quad, E) : null;
      let PE = E;
      if (!peeled && hasFrame(best.s.quad, luma, w, h)) {
        PE = getFine();
        peeled = PE.n > 0 ? peelQuad(best.s.quad, PE) : null;
      }
      const ps = peeled ? evaluate(peeled, PE, minArea) : null;
      if (ps && Math.min(...ps.support) >= 0.6) {
        const r = ps.rank * prior(ps.quad);
        if (r >= 0.8 * best.r && framedBy(ps.quad, best.s.quad, luma, w, h)) pick = { s: ps, r };
      }
    }
    if (!pick) break;
    best = pick;
  }
  return best.s;
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/** An outline that is right with this probability is used without asking: of a hundred real photos two are then cut wrongly and unasked. */
const SURE = 0.75;

/** Find the document's four corners. Works on downscaled frames (maxSide default 640). */
export function detectDocument(img: RgbaImage, opts: DetectDocumentOptions = {}): QuadDetection | null {
  assertImage(img, "detectDocument");
  const done = native()?.detect(img, opts);
  if (done) return done.found;
  const maxSide = opts.maxSide ?? 640;
  // Of a photo that has been taken, an outline with one wrong corner is a better start than none.
  const minConfidence = opts.minConfidence ?? (opts.whole ? 0.1 : 0.25);
  const { image: small, sx, sy } = fastDownscale(img, maxSide);
  const w = small.width;
  const h = small.height;
  if (w < 16 || h < 16) return null;
  const n = w * h;
  const minArea = (opts.minAreaRatio ?? 0.06) * n;
  const d = small.data;
  const luma = new Uint8Array(n);
  const chroma = new Uint8Array(n);
  for (let i = 0, p = 0; i < n; i++, p += 4) {
    const r = d[p];
    const g = d[p + 1];
    const b = d[p + 2];
    luma[i] = (77 * r + 150 * g + 29 * b + 128) >> 8;
    const mx = r > g ? (r > b ? r : b) : g > b ? g : b;
    const mn = r < g ? (r < b ? r : b) : g < b ? g : b;
    chroma[i] = mx - mn;
  }
  const closeR = Math.max(1, Math.round(Math.max(w, h) / 220));
  const closed = minFilter(maxFilter(luma, w, h, closeR), w, h, closeR);
  const sigma = clamp(Math.max(w, h) / 450, 1, 2.2);
  // coloured strokes (ruled lines, pen, stamps) and dark text on coloured paper: open + close (the
  // dilations of both in one)
  const chromaClean = minFilter(maxFilter(minFilter(chroma, w, h, closeR), w, h, 2 * closeR), w, h, closeR);
  const blur = (plane: Uint8Array) => (Math.abs(sigma - Math.SQRT2) < 0.1 ? blur27(plane, w, h) : fastGaussianBlur(plane, w, h, sigma));
  const L = blur(closed);
  const C = blur(chromaClean);
  const G = gradient(L, C, w, h);
  const E = extractEdges(G, "strong");

  const candidates: Quad[] = [];
  const seen: Scored[] = [];
  regionCandidates(L, w, h, minArea, candidates);
  if (E.n > 0) edgeCandidates(E, minArea, candidates);
  let printed: Print | null = null;
  const print = () => (printed ??= printOf(luma, closed, w, h));
  // Cards and passports have a shape of their own; what they lie on, or are bound into, is no page around them.
  const parts = !opts.expect || !KIND_ASPECT[opts.expect];
  const shape = (q: Quad) => shapePrior(q, w, h, opts.expect);
  /** Where outlines are faint, the print tells: a page holds its own. */
  const holds = (q: Quad) => (parts && print().n >= 2 * PRINT ? 1 - (0.5 * printOutside(print(), q)) / print().n : 1) * shape(q);
  /** Candidates of an edge map, and what the best of them grow into; the one to take, or the page around it. */
  const pickFrom = (Em: Edges, prior: (q: Quad) => number): { scored: Scored[]; best: Scored | null } => {
    let scored = scoreAll(candidates, Em, minArea);
    if (parts) {
      const more = distinct(scored, 4).flatMap((s) => (Math.min(...s.support) >= 0.6 ? grownQuads(s.quad, Em) : []));
      if (more.length) scored = scored.concat(scoreAll(more, Em, minArea)).sort((a, b) => b.rank - a.rank);
    }
    if (opts.whole) seen.push(...scored);
    let best = select(scored, Em, getFine, minArea, luma, w, h, prior);
    if (best && parts) best = pageAround(best.quad, scored, print(), Em) ?? best;
    return { scored, best };
  };
  let E2: Edges | null = null;
  const getFine = () => (E2 ??= extractEdges(G, "fine"));
  let { scored, best } = pickFrom(E, shape);
  let confidence = best ? best.confidence : 0;
  const doubtful = (s: Scored) =>
    s.confidence < 0.6 || Math.min(...s.support) < 0.6 || shape(s.quad) < 0.9 || cutOff(s.quad, w, h) ||
    // More of the page beyond it?
    (parts && (printOutside(print(), s.quad) >= PRINT || (!isSheet(s.quad, w, h) && grownQuads(s.quad, getFine()).length > 0)));
  if (!best || doubtful(best)) {
    // Fine pass: faint outlines (white on white, glare) and busy backgrounds.
    const EF = getFine();
    if (EF.n > 0) {
      edgeCandidates(EF, minArea, candidates, 12);
      // cluttered backgrounds: straight segments, strong and faint
      if (E.n > 0) segmentCandidates(E, minArea, candidates);
      segmentCandidates(EF, minArea, candidates);
      const fine = pickFrom(EF, holds);
      const page = best && parts ? pageAround(best.quad, fine.scored, print(), EF) : null;
      let best2 = page ?? fine.best;
      // Nothing convinces: of a photo that has been taken, the outline with the most evidence is a better start than none.
      if (opts.whole && best2 && best2.confidence < 0.4) {
        const worth = (s: Scored) => s.confidence * holds(s.quad);
        for (const s of fine.scored) if (worth(s) > 1.1 * worth(best2)) best2 = s;
      }
      if (best2) {
        // evidence: strong edges where present, else noise-level edges (weaker evidence)
        const strong = evaluate(best2.quad, E, minArea);
        const c2 = Math.max(strong ? strong.confidence : 0, 0.85 * best2.confidence);
        const merit = (s: Scored, c: number) => c * holds(s.quad) * (cutOff(s.quad, w, h) ? 0.85 : 1);
        if (!best || page || merit(best2, c2) > merit(best, confidence)) {
          best = best2;
          scored = fine.scored;
          confidence = c2;
        }
      }
    }
  }
  const W = img.width;
  const H = img.height;
  let found = best !== null && confidence >= minConfidence ? best : null;
  let sure: number | null = null;
  if (opts.whole) {
    const T = tonesOf(small);
    const toTones = (q: Quad) => q.map((p) => ({ x: (p.x + 0.5) / T.scale - 0.5, y: (p.y + 0.5) / T.scale - 0.5 })) as Quad;
    const back = (q: Quad) => q.map((p) => ({ x: (p.x + 0.5) * T.scale - 0.5, y: (p.y + 0.5) * T.scale - 0.5 })) as Quad;
    const first = found?.quad;
    const seeds = distinct(seen.sort((a, b) => b.rank - a.rank), 24).map((s) => s.quad);
    const p = print();
    const all = judged(T, (first ? [first, ...seeds] : seeds).map(toTones), { n: p.n, x: p.x.map((v) => (v + 0.5) / T.scale - 0.5), y: p.y.map((v) => (v + 0.5) / T.scale - 0.5) }, opts.expect, (small) => {
      const q = back(small);
      return { first: first?.every((c, i) => dist(c, q[i]) < 3 * T.scale) ? 1 : 0, strong: evaluate(q, E, minArea)?.confidence ?? 0, fine: evaluate(q, getFine(), minArea)?.confidence ?? 0 };
    });
    const v = verdict(all, opts.expect);
    if (v) {
      sure = v.sure;
      // 0.6 is what the apps take for sure; below that they ask.
      confidence = sure < SURE ? (0.6 * sure) / SURE : 1 - (0.4 * (1 - sure)) / (1 - SURE);
      found = confidence >= minConfidence ? { quad: back(v.quad), rank: 0, confidence, support: v.support } : null;
    }
  }
  // It may be a thing on the page, and the picture the page itself. A page that fills the frame has no outline at all.
  const outside = printOutside(print(), found && polygonArea(found.quad) < 0.96 * n ? found.quad : null);
  if ((!found || confidence < 0.6 || isSquare(found.quad)) && outside >= PRINT && isPaperRim(closed, chroma, w, h) && !(found && confidence >= 0.6 && outside < 0.25 * print().n && isOnDarker(found.quad, E))) {
    if (!opts.whole) return null;
    const frame: Quad = [{ x: 0, y: 0 }, { x: W, y: 0 }, { x: W, y: H }, { x: 0, y: H }];
    return { quad: frame, confidence: 1, edgeSupport: [1, 1, 1, 1], reliable: true, whole: true };
  }
  if (!found) return null;
  const quad = found.quad.map((p) => ({
    x: clamp((p.x + 0.5) / sx, 0, W),
    y: clamp((p.y + 0.5) / sy, 0, H),
  })) as Quad;
  const edgeSupport = found.support.map((v) => Math.round(v * 1000) / 1000) as [number, number, number, number];
  const shown = Math.round(confidence * 1000) / 1000;
  if (sure !== null) return { quad, confidence: shown, edgeSupport, reliable: sure >= SURE && !cutOff(found.quad, w, h) };
  // ambiguous when a clearly different outline scores almost as well
  let ambiguous = false;
  const inside = (a: Quad, b: Quad) => a.every((p) => pointInConvex(p, b, -2));
  for (const s of scored) {
    if (s === found || s.rank < 0.92 * found.rank) continue;
    let far = 0;
    for (let i = 0; i < 4; i++) far = Math.max(far, dist(s.quad[i], found.quad[i]));
    // a frame around the chosen outline (or an outline inside it) is not a competitor
    if (far > 0.08 * Math.max(w, h) && !inside(found.quad, s.quad) && !inside(s.quad, found.quad)) {
      ambiguous = true;
      break;
    }
  }
  const reliable = confidence >= 0.6 && Math.min(...found.support) >= 0.4 && !ambiguous && !cutOff(found.quad, w, h);
  return { quad, confidence: shown, edgeSupport, reliable };
}

/** Largest bounding-box side of a quad. */
function quadSize(q: Quad): number {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const p of q) {
    x0 = Math.min(x0, p.x);
    y0 = Math.min(y0, p.y);
    x1 = Math.max(x1, p.x);
    y1 = Math.max(y1, p.y);
  }
  return Math.max(x1 - x0, y1 - y0);
}

/** Compare successive detections: stable when corners moved < tolerance (px, default 2% of size). */
export function isStable(prev: Quad | null, next: Quad | null, tolerance?: number): boolean {
  if (!prev || !next) return false;
  const tol = tolerance ?? 0.02 * quadSize(next);
  for (let i = 0; i < 4; i++) if (dist(prev[i], next[i]) > tol) return false;
  return true;
}

export interface AutoCaptureOptions {
  /** How long the frame must stay stable before capturing (ms). Default 500 (§8.2.1). */
  stableMs?: number;
  /** Detections below this confidence don't lock. Default 0.6. */
  minConfidence?: number;
  /** Corner tolerance in px (default 2% of the quad size, see `isStable`). */
  tolerance?: number;
}

export interface AutoCaptureState {
  /** Frame is locked on a document (UI: corners turn primary-500). */
  locked: boolean;
  /** Fire the shutter now (true once per stable period). */
  capture: boolean;
  /** 0..1 progress towards auto-capture. */
  progress: number;
}

/**
 * Auto-capture state machine (§8.2.1: "stable for 0.5 s → shoot"). Feed it every detection with
 * a timestamp; it reports lock state and fires `capture` once per stable period.
 */
export function createAutoCapture(opts: AutoCaptureOptions = {}): {
  update(detection: QuadDetection | null, nowMs: number): AutoCaptureState;
  reset(): void;
} {
  const stableMs = opts.stableMs ?? 500;
  const minConf = opts.minConfidence ?? 0.6;
  let anchor: Quad | null = null;
  let since = 0;
  let fired = false;
  const reset = () => {
    anchor = null;
    since = 0;
    fired = false;
  };
  return {
    reset,
    update(detection, nowMs) {
      if (!detection || detection.confidence < minConf) {
        reset();
        return { locked: false, capture: false, progress: 0 };
      }
      if (anchor && isStable(anchor, detection.quad, opts.tolerance)) {
        const elapsed = nowMs - since;
        const progress = clamp(elapsed / stableMs, 0, 1);
        if (elapsed >= stableMs && !fired) {
          fired = true;
          return { locked: true, capture: true, progress: 1 };
        }
        return { locked: true, capture: false, progress };
      }
      anchor = detection.quad;
      since = nowMs;
      fired = false;
      return { locked: true, capture: false, progress: 0 };
    },
  };
}
