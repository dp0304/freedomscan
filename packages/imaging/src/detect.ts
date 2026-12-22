/**
 * Document edge detection (§8.2.1): find the page's four corners in a camera frame.
 *
 * Pipeline (on a downscaled copy, maxSide 640 by default):
 *  1. luma + chroma planes; morphological closing of luma removes text so only the page outline
 *     and large structures produce edges; Gaussian blur suppresses background texture.
 *  2. Canny: Sobel (per pixel the stronger of luma/chroma gradient), non-maximum suppression,
 *     hysteresis with thresholds relative to the strongest edges; sub-pixel edge positions.
 *  3. Candidates: (a) largest bright / dark region after Otsu + opening, (b) long edge
 *     components and greedy unions of them. Each candidate → convex hull → Visvalingam
 *     reduction to 4 vertices → per-side robust line fit to nearby edge pixels → corners.
 *  4. Scoring: convexity/angles/area gates; edge support along each side (edge pixels with a
 *     gradient normal to the side). Best candidate wins; confidence 0..1.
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
  polygonArea,
  reducePolygon,
} from "./internal/geometry.ts";
import { fastDownscale } from "./internal/resample.ts";
import { assertImage, clamp } from "./internal/util.ts";

export interface QuadDetection {
  quad: Quad;
  /** 0..1 — used to lock the frame (turns primary-500) and auto-capture after 0.5s stable. */
  confidence: number;
}

export interface DetectDocumentOptions {
  /** Working resolution (longest side). Default 640; use 320–480 on slow devices. */
  maxSide?: number;
  /** Detections below this confidence return null. Default 0.25. */
  minConfidence?: number;
  /** Smallest page area as a fraction of the frame. Default 0.06. */
  minAreaRatio?: number;
}

// ---------------------------------------------------------------------------
// Edge extraction
// ---------------------------------------------------------------------------

interface Edges {
  w: number;
  h: number;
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

function extractEdges(L: Float32Array, C: Float32Array, w: number, h: number): Edges {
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
  const edge = new Uint8Array(n);
  const empty: Edges = {
    w,
    h,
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
  };
  if (maxM < 1) return empty;
  // Thresholds relative to the strongest edges (99.5th percentile of the magnitude).
  const bins = 1024;
  const hist = new Uint32Array(bins);
  const sc = (bins - 1) / maxM;
  for (let i = 0; i < n; i++) hist[(mag[i] * sc) | 0]++;
  let acc = 0;
  let p995 = maxM;
  for (let b = 0; b < bins; b++) {
    acc += hist[b];
    if (acc >= 0.995 * n) {
      p995 = (b + 0.5) / sc;
      break;
    }
  }
  const high = Math.max(20, 0.3 * p995);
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
      e++;
    }
  }
  return { w, h, mag, gx, gy, edge, n: count, px, py, nx, ny, wt };
}

// ---------------------------------------------------------------------------
// Candidate scoring & refinement
// ---------------------------------------------------------------------------

interface Scored {
  quad: Quad;
  rank: number;
  confidence: number;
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
  for (let i = 0; i < 4; i++) {
    const s = sideSupport(E, quad[i], quad[(i + 1) % 4]);
    sum += s;
    if (s < min) min = s;
  }
  const support = 0.55 * (sum / 4) + 0.45 * min;
  const areaRatio = area / (w * h);
  const sizeFactor = Math.min(1, Math.sqrt(areaRatio / 0.1));
  const rank = support * (0.6 + 0.4 * Math.min(1, Math.sqrt(areaRatio / 0.5))) * angleFactor;
  return { quad, rank, confidence: clamp(support * sizeFactor * angleFactor, 0, 1) };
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
  const out: Point[] = [];
  for (let i = 0; i < 4; i++) {
    const p = intersectLines(lines[(i + 3) % 4], lines[i]);
    if (!p) return null;
    // corner i is the intersection of side (i-1) and side i
    const moved = dist(p, q[i]);
    const ref = Math.min(dist(q[i], q[(i + 1) % 4]), dist(q[i], q[(i + 3) % 4]));
    if (moved > 0.25 * ref) return null;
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

function edgeCandidates(E: Edges, minArea: number, out: Quad[]): void {
  const { w, h } = E;
  const comps = labelComponents(E.edge, w, h, true);
  const minExtent = 0.15 * Math.min(w, h);
  const ids: number[] = [];
  for (let l = 1; l <= comps.count; l++) {
    const ext = Math.max(comps.maxX[l] - comps.minX[l], comps.maxY[l] - comps.minY[l]);
    if (ext >= minExtent) ids.push(l);
  }
  ids.sort((a, b) => comps.area[b] - comps.area[a]);
  const top = ids.slice(0, 8);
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

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/** Find the document's four corners. Works on downscaled frames (maxSide default 640). */
export function detectDocument(img: RgbaImage, opts: DetectDocumentOptions = {}): QuadDetection | null {
  assertImage(img, "detectDocument");
  const maxSide = opts.maxSide ?? 640;
  const minConfidence = opts.minConfidence ?? 0.25;
  const { image: small, sx, sy } = fastDownscale(img, maxSide);
  const w = small.width;
  const h = small.height;
  if (w < 16 || h < 16) return null;
  const n = w * h;
  const minArea = (opts.minAreaRatio ?? 0.06) * n;
  const d = small.data;
  const luma = new Uint8Array(n);
  const chroma = new Float32Array(n);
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
  const L = fastGaussianBlur(closed, w, h, sigma);
  const C = fastGaussianBlur(chroma, w, h, sigma);
  const E = extractEdges(L, C, w, h);

  const candidates: Quad[] = [];
  regionCandidates(L, w, h, minArea, candidates);
  if (E.n > 0) edgeCandidates(E, minArea, candidates);

  let best: Scored | null = null;
  for (const c of candidates) {
    const refined = E.n > 0 ? refineQuad(c, E) : null;
    for (const q of refined ? [refined, c] : [c]) {
      const s = evaluate(q, E, minArea);
      if (s && (!best || s.rank > best.rank)) best = s;
    }
  }
  if (!best || best.confidence < minConfidence) return null;
  const W = img.width;
  const H = img.height;
  const quad = best.quad.map((p) => ({
    x: clamp((p.x + 0.5) / sx, 0, W),
    y: clamp((p.y + 0.5) / sy, 0, H),
  })) as Quad;
  return { quad, confidence: Math.round(best.confidence * 1000) / 1000 };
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
