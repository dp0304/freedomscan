/**
 * Long receipts captured in segments → one image (§8.2.2 收據). Consecutive segments are
 * aligned by normalized cross-correlation of their row profiles (coarse 64-px-wide pass, then a
 * full-resolution refinement), and joined at the middle of the overlap.
 */
import type { RgbaImage } from "./types.ts";
import { resize } from "./basics.ts";
import { resamplePlane } from "./internal/resample.ts";
import { assertImage, fail, lumaPlane } from "./internal/util.ts";

export interface StitchOptions {
  /** Smallest overlap tried, as a fraction of the shorter segment (default 0.03). */
  minOverlap?: number;
  /** Largest overlap tried, as a fraction of the shorter segment (default 0.85). */
  maxOverlap?: number;
  /** Below this correlation the segments are simply concatenated (default 0.6). */
  minCorrelation?: number;
}

export interface StitchResult {
  image: RgbaImage;
  /** Overlap in rows between segment i and i+1 (0 = no match found, concatenated). */
  overlaps: number[];
  /** Correlation (−1..1) of each accepted match; 0 when concatenated. */
  scores: number[];
}

/** Best NCC between the last `o` rows of A and the first `o` rows of B for o in [lo, hi]. */
function bestOverlap(
  a: Float32Array,
  ha: number,
  b: Float32Array,
  hb: number,
  w: number,
  lo: number,
  hi: number,
): { o: number; score: number } {
  let best = { o: 0, score: -2 };
  for (let o = lo; o <= hi; o++) {
    const aStart = (ha - o) * w;
    const len = o * w;
    let sa = 0;
    let sb = 0;
    for (let k = 0; k < len; k++) {
      sa += a[aStart + k];
      sb += b[k];
    }
    const ma = sa / len;
    const mb = sb / len;
    let sab = 0;
    let saa = 0;
    let sbb = 0;
    for (let k = 0; k < len; k++) {
      const da = a[aStart + k] - ma;
      const db = b[k] - mb;
      sab += da * db;
      saa += da * da;
      sbb += db * db;
    }
    // need texture in both overlaps (std ≥ 4 levels), otherwise any offset "matches"
    if (saa / len < 16 || sbb / len < 16) continue;
    const score = sab / Math.sqrt(saa * sbb);
    if (score > best.score + 1e-4 || (Math.abs(score - best.score) <= 1e-4 && o > best.o)) best = { o, score };
  }
  return best;
}

function findOverlap(A: RgbaImage, B: RgbaImage, opts: Required<StitchOptions>): { o: number; score: number } {
  const W = A.width;
  const lumA = lumaPlane(A);
  const lumB = lumaPlane(B);
  const F = Math.min(64, W);
  const k = F / W;
  const ha = Math.max(1, Math.round(A.height * k));
  const hb = Math.max(1, Math.round(B.height * k));
  const fa = resamplePlane(lumA, W, A.height, F, ha);
  const fb = resamplePlane(lumB, W, B.height, F, hb);
  const minH = Math.min(ha, hb);
  const lo = Math.max(2, Math.round(opts.minOverlap * minH));
  const hi = Math.max(lo, Math.floor(opts.maxOverlap * minH));
  const coarse = bestOverlap(fa, ha, fb, hb, F, lo, hi);
  if (coarse.score < opts.minCorrelation) return { o: 0, score: 0 };
  // Refine at full vertical resolution around the coarse estimate.
  const F2 = Math.min(128, W);
  const ra = resamplePlane(lumA, W, A.height, F2, A.height);
  const rb = resamplePlane(lumB, W, B.height, F2, B.height);
  const center = Math.round(coarse.o / k);
  const span = Math.ceil(2 / k);
  const minFull = Math.min(A.height, B.height);
  const flo = Math.max(1, center - span);
  const fhi = Math.min(minFull, center + span);
  const fine = bestOverlap(ra, A.height, rb, B.height, F2, flo, fhi);
  return fine.score >= opts.minCorrelation ? fine : { o: Math.min(minFull, center), score: coarse.score };
}

export function stitchVerticalDetailed(images: RgbaImage[], options: StitchOptions = {}): StitchResult {
  if (!images.length) fail("stitchVertical", "no images");
  images.forEach((im, i) => assertImage(im, `stitchVertical[${i}]`));
  const opts: Required<StitchOptions> = {
    minOverlap: options.minOverlap ?? 0.03,
    maxOverlap: options.maxOverlap ?? 0.85,
    minCorrelation: options.minCorrelation ?? 0.6,
  };
  const W = images[0].width;
  const segs = images.map((im) =>
    im.width === W ? im : resize(im, W, Math.max(1, Math.round((im.height * W) / im.width))),
  );
  const overlaps: number[] = [];
  const scores: number[] = [];
  for (let i = 0; i + 1 < segs.length; i++) {
    const r = findOverlap(segs[i], segs[i + 1], opts);
    overlaps.push(r.o);
    scores.push(r.score);
  }
  // Each pair is joined at the middle of its overlap.
  const starts = segs.map((_, i) => (i === 0 ? 0 : Math.floor(overlaps[i - 1] / 2)));
  const ends = segs.map((s, i) => (i === segs.length - 1 ? s.height : s.height - (overlaps[i] - Math.floor(overlaps[i] / 2))));
  let H = 0;
  for (let i = 0; i < segs.length; i++) H += Math.max(0, ends[i] - starts[i]);
  const out = new Uint8ClampedArray(W * H * 4);
  let row = 0;
  for (let i = 0; i < segs.length; i++) {
    const s = segs[i];
    const rows = Math.max(0, ends[i] - starts[i]);
    out.set(s.data.subarray(starts[i] * W * 4, (starts[i] + rows) * W * 4), row * W * 4);
    row += rows;
  }
  return { image: { width: W, height: H, data: out }, overlaps, scores };
}

/** Long receipts captured in segments → one image (overlap matching). */
export function stitchVertical(images: RgbaImage[], options?: StitchOptions): RgbaImage {
  return stitchVerticalDetailed(images, options).image;
}
