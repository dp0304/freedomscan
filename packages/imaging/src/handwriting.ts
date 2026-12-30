/**
 * Exam papers (§8.6 試卷去手寫 / 拍试卷): separate handwriting and grading marks from print,
 * produce the "blank" exam, and let the user erase/restore with a brush.
 *
 * Heuristic v2 (limits in README):
 *  1. Paper normalization (divide by the local paper colour): darkness d and chroma (Cb, Cr) no
 *     longer depend on warm / cool / dim light.
 *  2. Ink = 3×3-mean darkness above a noise-adaptive threshold. "Strong colour" pixels pass a 3×3
 *     opening, so 1–2 px colour fringes on black print (lens CA, 4:2:0 chroma) don't count.
 *  3. Long thin achromatic runs (underlines, boxes, table rules) are taken out before labelling, so
 *     an answer touching its underline becomes its own component.
 *  4. Per component: darkness²-weighted tint, 90th-percentile darkness, colour-pixel counts. The
 *     print's own residual tint (fringes, white balance) is a smooth quadratic field fitted robustly
 *     to print-like components; tint *relative to it* separates dark, low-chroma blue ballpoint
 *     (≈ 9 units) from black print (≈ 1.5).
 *  5. Classes: pen (blue / purple / green / …), red (grading: red / pink / orange), highlighter
 *     (light, wide, saturated), pencil (achromatic, clearly lighter than the print around it), print,
 *     and — experimental, opt-in — black-ink handwriting from layout / stroke features.
 *  6. Not all that is light is pencil: gray headings, table rules and dotted lines are print. Light
 *     strokes are judged by the line they form (`settleLight`): print stands on one height in one
 *     darkness, a hand wobbles in both. Signs, dots and dashes go with what is next to them.
 *  7. Not all that is coloured is a pen: forms are printed in brown, green or blue (`formColour`: the
 *     hue of the long straight lines, when most of the ink in it looks printed). Seals and
 *     letterheads: internal/seals.ts.
 *  8. The removal mask grows over anti-aliased stroke edges, never into print; removed strokes are
 *     filled with the paper right around them.
 *  9. Printed areas (the shaded head of a table, a bar behind a title, a coloured box, a picture) are
 *     ground like the paper: all of the above is relative to them (internal/fills.ts).
 */
import type { Point, Rgb, RgbaImage } from "./types.ts";
import { forEachBackgroundRow, type PaperBackground, sampleBackground } from "./internal/background.ts";
import { cellsOf, type Fills, fillsOf, groundAt, onPaper } from "./internal/fills.ts";
import { paperOf } from "./internal/paper.ts";
import { boxBlur } from "./internal/channel.ts";
import { closeMask, dilateMask, openMask } from "./internal/binmorph.ts";
import { labelComponents } from "./internal/components.ts";
import { estimateChannelShift, readAlignedRow } from "./internal/lateral-ca.ts";
import { native } from "./internal/native.ts";
import { fastDownscale, resamplePlane, upsamplePlane } from "./internal/resample.ts";
import { findSeals, onSeal, type Seal, sealInk } from "./internal/seals.ts";
import { BOTH, coveredRules, FAINT, PLATE, RULE, SEAL, STROKE, thinLines, voteStrokes } from "./internal/strokes.ts";
import { assertImage, clamp, fail, median } from "./internal/util.ts";

export interface HandwritingOptions {
  mode: "all" | "answers_only";
  /**
   * Pencil / light gray strokes: "auto" removes them (default), "keep" never touches ink without a colour.
   */
  darkStrokes?: "auto" | "keep";
  /**
   * EXPERIMENTAL — black / dark pen handwriting, judged by layout and stroke features: answers on
   * a blank's underline or in a choice slot "（　）", and leaning, larger-than-print rows off the
   * printed lines. Precision first: printed lines, bold print, titles, table headers and figures
   * are protected (print loss ≈ that of "keep"), so upright or print-sized handwriting is missed
   * (≈ 45–55 % removed on an exam answered in black only, ≈ 80 % of the black answers on a
   * mixed-ink exam). Default "keep"; the brush is the fallback (see README).
   */
  blackInk?: "keep" | "remove";
  /**
   * What a network says about this page (`findHandwriting` of @freedomscan/vision). Black pen, ink and
   * pencil then go too, whatever `blackInk` says, and print in a colour stays (internal/strokes.ts).
   */
  segmentation?: HandwritingSegmentation;
}

/** Per-pixel ink classes (exported for UI overlays / debugging). */
export const INK_CLASS = {
  paper: 0,
  /** Print (achromatic, kept). */
  dark: 1,
  /** Coloured pen: blue, blue-black, purple, green… (answers). */
  pen: 2,
  /** Red / pink / orange (grading marks). */
  red: 3,
  /** Pencil / light gray strokes. */
  pencil: 4,
  /** Highlighter (light, wide, saturated). */
  highlighter: 5,
  /** Black-ink handwriting (only with `blackInk: "remove"` or a segmentation). */
  handwriting: 6,
  /** Coloured print: logo, name and line of a letterhead, seals and stamps (kept, with its colour). */
  letterhead: 7,
} as const;

export interface HandwritingAnalysis {
  /** INK_CLASS per pixel. */
  classes: Uint8Array;
  /** Darkness relative to the local paper, 0..255. */
  darkness: Uint8Array;
}

/**
 * On-device model that tells handwriting from print. The app runs it (async, any input size) and
 * passes the result as `segmentation` to `cleanExamPaper` / `removeHandwriting`, which vote on every
 * stroke with it and the colours of the ink — or uses `cleanExamPaperWith`.
 */
export interface HandwritingSegmenter {
  segment(img: RgbaImage): Promise<HandwritingSegmentation>;
}

export interface HandwritingSegmentation {
  /** Size of the planes (any resolution; resampled bilinearly to the image). */
  width: number;
  height: number;
  /** Handwriting probability 0..255 (answers and grading marks). */
  handwriting: Uint8Array;
  /**
   * Probability 0..255 that there is print, on its own: where a pen crosses print both are high.
   * Without it, print is taken to be what is not handwriting.
   */
  print?: Uint8Array;
  /**
   * Optional grading-mark probability 0..255 (kept with keepRed / "answers_only"). Without it,
   * red / pink ink inside the handwriting mask is recognised by colour.
   */
  grading?: Uint8Array;
  /**
   * The ink the network looked at (`inkPlane`). With it a page loses the same strokes at every
   * size, in its preview as in the stored picture; without it the ink of the picture is used.
   */
  ink?: Uint8Array;
}

// ---------------------------------------------------------------------------------------------
// Analysis
// ---------------------------------------------------------------------------------------------

/**
 * Highlighter regions (labels on a half-resolution grid, `hw` wide: index (y >> 1) · hw + (x >> 1))
 * and their colour (paper-relative 0..255) — divided out of the print under them.
 */
interface HighlighterZones {
  labels: Int32Array;
  hw: number;
  hh: number;
  /** Grid cells per output pixel (0.5 at analysis resolution). */
  fx: number;
  fy: number;
  ok: Uint8Array;
  r: Float64Array;
  g: Float64Array;
  b: Float64Array;
}

/** Highlighter zone label at output pixel (x, y) — 0 when none. */
function zoneAt(hl: HighlighterZones, x: number, y: number): number {
  const gx = Math.min(hl.hw - 1, Math.floor(x * hl.fx));
  const gy = Math.min(hl.hh - 1, Math.floor(y * hl.fy));
  const z = hl.labels[gy * hl.hw + gx];
  return hl.ok[z] ? z : 0;
}

interface InkAnalysis extends HandwritingAnalysis {
  bg: PaperBackground;
  /** Printed areas, which are ground like the paper: darkness and colours are relative to them. */
  fills: Fills | null;
  hl: HighlighterZones | null;
  /** Typical 90th-percentile darkness of printed components. */
  printLevel: number;
  /** Colour of every pixel, like its darkness relative to the paper. */
  cb: Int8Array;
  cr: Int8Array;
  /** Pixels of stamps: 1 their ink, 2 a pen across it. */
  seal: Uint8Array | null;
}

const HUE_RED_LO = 60; // degrees in the Cb–Cr plane (see internal/color.ts chromaAngle)
const HUE_RED_HI = 150;
const isRedHue = (cb: number, cr: number): boolean => {
  const h = (Math.atan2(cr, cb) * 180) / Math.PI;
  return h >= HUE_RED_LO && h <= HUE_RED_HI;
};

/** 3×3 box mean of a byte plane (edges replicated). */
function box3(src: Uint8Array, W: number, H: number): Uint8Array {
  const tmp = new Uint16Array(W * H);
  for (let y = 0; y < H; y++) {
    const r = y * W;
    for (let x = 0; x < W; x++) {
      const a = src[r + (x > 0 ? x - 1 : 0)];
      const c = src[r + (x < W - 1 ? x + 1 : x)];
      tmp[r + x] = a + src[r + x] + c;
    }
  }
  const out = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) {
    const up = (y > 0 ? y - 1 : 0) * W;
    const dn = (y < H - 1 ? y + 1 : y) * W;
    const r = y * W;
    for (let x = 0; x < W; x++) out[r + x] = (tmp[up + x] + tmp[r + x] + tmp[dn + x] + 4) / 9;
  }
  return out;
}

/**
 * Pixels on horizontal (or vertical) runs of `mask` at least `minLen` long. Gaps of up to `maxGap`
 * plain pixels — or up to `maxBridge` pixels of `bridge` (coloured ink crossing the rule) — don't
 * break a run; bridged pixels are returned as rule too, so a rule crossed by a pen stroke stays
 * whole when the stroke is removed.
 */
function longRuns(
  mask: Uint8Array,
  bridge: Uint8Array,
  W: number,
  H: number,
  minLen: number,
  vertical: boolean,
  maxGap: number,
  maxBridge: number,
): Uint8Array {
  const out = new Uint8Array(W * H);
  const outer = vertical ? W : H;
  const inner = vertical ? H : W;
  const stride = vertical ? W : 1;
  for (let o = 0; o < outer; o++) {
    const base = vertical ? o : o * W;
    let start = -1;
    let last = -1;
    let plain = 0;
    let onCount = 0;
    for (let k = 0; k <= inner; k++) {
      const i = base + k * stride;
      const on = k < inner && mask[i] === 1;
      if (on) {
        if (start < 0) {
          start = k;
          onCount = 0;
        }
        last = k;
        plain = 0;
        onCount++;
        continue;
      }
      if (start < 0) continue;
      if (k < inner) {
        if (bridge[i] !== 1) plain++;
        if (plain <= maxGap && k - last <= maxBridge) continue;
      }
      const span = last - start + 1;
      if (span >= minLen && onCount >= 0.6 * span) {
        for (let t = start; t <= last; t++) {
          const j = base + t * stride;
          if (mask[j] || bridge[j]) out[j] = 1;
        }
      }
      start = -1;
      plain = 0;
    }
  }
  return out;
}

/** Robust estimate of the pixel noise σ of a plane from neighbour differences (paper area only). */
function noiseSigma(p: Uint8Array, W: number, H: number, lag: number, below: number): number {
  const diffs: number[] = [];
  const step = Math.max(1, Math.floor((W * H) / 60000));
  for (let i = 0; i + lag < W * H; i += step) {
    if (i % W >= W - lag) continue;
    const a = p[i];
    const b = p[i + lag];
    if (a < below && b < below) diffs.push(Math.abs(a - b));
  }
  if (diffs.length < 100) return 2;
  return (1.4826 * median(diffs)) / Math.SQRT2;
}

/** 6×6 normal equations solver (Gaussian elimination with partial pivoting). */
function solve6(A: Float64Array, b: Float64Array): Float64Array {
  const n = 6;
  const M = Float64Array.from(A);
  const v = Float64Array.from(b);
  for (let i = 0; i < n; i++) {
    let p = i;
    for (let r = i + 1; r < n; r++) if (Math.abs(M[r * n + i]) > Math.abs(M[p * n + i])) p = r;
    if (p !== i) {
      for (let j = 0; j < n; j++) {
        const t = M[i * n + j];
        M[i * n + j] = M[p * n + j];
        M[p * n + j] = t;
      }
      const t = v[i];
      v[i] = v[p];
      v[p] = t;
    }
    const piv = M[i * n + i];
    if (Math.abs(piv) < 1e-12) continue;
    for (let r = i + 1; r < n; r++) {
      const f = M[r * n + i] / piv;
      if (!f) continue;
      for (let j = i; j < n; j++) M[r * n + j] -= f * M[i * n + j];
      v[r] -= f * v[i];
    }
  }
  const x = new Float64Array(n);
  for (let i = n - 1; i >= 0; i--) {
    let s = v[i];
    for (let j = i + 1; j < n; j++) s -= M[i * n + j] * x[j];
    const piv = M[i * n + i];
    x[i] = Math.abs(piv) < 1e-12 ? 0 : s / piv;
  }
  return x;
}

const quadBasis = (x: number, y: number, f: Float64Array): void => {
  f[0] = 1;
  f[1] = x;
  f[2] = y;
  f[3] = x * y;
  f[4] = x * x;
  f[5] = y * y;
};

/** Paper-relative colour of one pixel → darkness and chroma planes. */
function setColour(dark: Uint8Array, cbP: Int8Array, crP: Int8Array, i: number, r: number, g: number, b: number): void {
  r = r > 255 ? 255 : r < 0 ? 0 : r;
  g = g > 255 ? 255 : g < 0 ? 0 : g;
  b = b > 255 ? 255 : b < 0 ? 0 : b;
  dark[i] = 255 - (0.299 * r + 0.587 * g + 0.114 * b);
  const cb = -0.168736 * r - 0.331264 * g + 0.5 * b;
  const cr = 0.5 * r - 0.418688 * g - 0.081312 * b;
  cbP[i] = cb < -127 ? -127 : cb > 127 ? 127 : cb;
  crP[i] = cr < -127 ? -127 : cr > 127 ? 127 : cr;
}

/**
 * "Strong colour" pixels: the 5×5 mean colour has chroma ≥ 8 and ≥ 12 % of its darkness (and the
 * pixel itself isn't paper). Averaging over a stroke's whole cross-section cancels the opposite
 * fringes that lens CA and 4:2:0 chroma put on the two sides of a thin black line — a per-pixel
 * test calls such lines "magenta" or "blue".
 */
function strongColour(
  dark: Uint8Array,
  cbP: Int8Array,
  crP: Int8Array,
  W: number,
  H: number,
  hl: HighlighterZones | null,
): Uint8Array {
  const n = W * H;
  const hd = new Uint16Array(n);
  const hb = new Int16Array(n);
  const hr = new Int16Array(n);
  const R = 2;
  for (let y = 0; y < H; y++) {
    const r = y * W;
    let sd = 0;
    let sb = 0;
    let sr = 0;
    for (let k = -R; k <= R; k++) {
      const j = r + (k < 0 ? 0 : k >= W ? W - 1 : k);
      sd += dark[j];
      sb += cbP[j];
      sr += crP[j];
    }
    for (let x = 0; x < W; x++) {
      hd[r + x] = sd;
      hb[r + x] = sb;
      hr[r + x] = sr;
      const add = r + (x + R + 1 >= W ? W - 1 : x + R + 1);
      const sub = r + (x - R < 0 ? 0 : x - R);
      sd += dark[add] - dark[sub];
      sb += cbP[add] - cbP[sub];
      sr += crP[add] - crP[sub];
    }
  }
  const cd = new Int32Array(W);
  const cb = new Int32Array(W);
  const cr = new Int32Array(W);
  for (let k = -R; k <= R; k++) {
    const row = (k < 0 ? 0 : k >= H ? H - 1 : k) * W;
    for (let x = 0; x < W; x++) {
      cd[x] += hd[row + x];
      cb[x] += hb[row + x];
      cr[x] += hr[row + x];
    }
  }
  const sc = new Uint8Array(n);
  const minC2 = (8 * 25) ** 2;
  // Under a highlighter the colour is only approximately divided out: demand a clearer colour.
  const minC2Hl = (16 * 25) ** 2;
  for (let y = 0; y < H; y++) {
    const r = y * W;
    const hr0 = (y >> 1) * (hl ? hl.hw : 0);
    for (let x = 0; x < W; x++) {
      const i = r + x;
      if (dark[i] >= 8) {
        const D = cd[x];
        const c2 = cb[x] * cb[x] + cr[x] * cr[x];
        if (hl && hl.ok[hl.labels[hr0 + (x >> 1)]]) {
          if (c2 >= minC2Hl && c2 >= 0.0625 * D * D) sc[i] = 1;
        } else if (c2 >= minC2 && c2 >= 0.0144 * D * D) sc[i] = 1;
      }
    }
    const add = (y + R + 1 >= H ? H - 1 : y + R + 1) * W;
    const sub = (y - R < 0 ? 0 : y - R) * W;
    for (let x = 0; x < W; x++) {
      cd[x] += hd[add + x] - hd[sub + x];
      cb[x] += hb[add + x] - hb[sub + x];
      cr[x] += hr[add + x] - hr[sub + x];
    }
  }
  return sc;
}

/**
 * Highlighter layer: wide regions of light, strongly coloured pixels (closing fills the print
 * inside them, opening drops the light rims of pen strokes). Inside a region every pixel is
 * re-normalised by the highlighter's own colour, so the print under it reads as print and a pen
 * stroke over it as pen. Returns the region mask (or null) after updating the planes in place.
 */
function separateHighlighter(
  dark: Uint8Array,
  cbP: Int8Array,
  crP: Int8Array,
  W: number,
  H: number,
  lightLevel: number,
): HighlighterZones | null {
  const unit = Math.max(1, Math.max(W, H) / 2338);
  const isLight = (i: number): boolean => {
    const d = dark[i];
    if (d < 8 || d >= lightLevel) return false;
    const c2 = cbP[i] * cbP[i] + crP[i] * crP[i];
    return c2 >= 256 && c2 >= 0.0144 * d * d;
  };
  // Light, strongly coloured pixels per 2×2 block; the morphology runs at half resolution.
  const hw = (W + 1) >> 1;
  const hh = (H + 1) >> 1;
  const blocks = new Uint8Array(hw * hh);
  let cnt = 0;
  for (let y = 0; y < H; y++) {
    const r = y * W;
    const br = (y >> 1) * hw;
    for (let x = 0; x < W; x++) {
      if (isLight(r + x)) {
        blocks[br + (x >> 1)]++;
        cnt++;
      }
    }
  }
  const minArea = (16 * unit) ** 2;
  if (cnt < minArea) return null;
  for (let k = 0; k < blocks.length; k++) blocks[k] = blocks[k] >= 2 ? 1 : 0;
  const rc = Math.max(1, Math.round(1.5 * unit));
  const ro = Math.max(2, Math.round(3 * unit));
  const opened = openMask(closeMask(blocks, hw, hh, rc), hw, hh, ro);
  const zc = labelComponents(opened, hw, hh, true);
  if (!zc.count) return null;
  const K = zc.count + 1;
  const nl = new Int32Array(K);
  const sr = new Float64Array(K);
  const sg = new Float64Array(K);
  const sb = new Float64Array(K);
  const lab = zc.labels;
  for (let y = 0; y < H; y++) {
    const br = (y >> 1) * hw;
    for (let x = 0; x < W; x++) {
      const l = lab[br + (x >> 1)];
      const i = y * W + x;
      if (!l || !isLight(i)) continue;
      const Y = 255 - dark[i];
      nl[l]++;
      sr[l] += Y + 1.402 * crP[i];
      sg[l] += Y - 0.344136 * cbP[i] - 0.714136 * crP[i];
      sb[l] += Y + 1.772 * cbP[i];
    }
  }
  const ok = new Uint8Array(K);
  let any = false;
  for (let l = 1; l < K; l++) {
    if (4 * zc.area[l] >= minArea && nl[l] >= 0.55 * 4 * zc.area[l]) {
      ok[l] = 1;
      any = true;
      sr[l] = Math.max(40, sr[l] / nl[l]);
      sg[l] = Math.max(40, sg[l] / nl[l]);
      sb[l] = Math.max(40, sb[l] / nl[l]);
    }
  }
  if (!any) return null;
  for (let y = 0; y < H; y++) {
    const br = (y >> 1) * hw;
    for (let x = 0; x < W; x++) {
      const l = lab[br + (x >> 1)];
      if (!l || !ok[l]) continue;
      const i = y * W + x;
      const Y = 255 - dark[i];
      const cb = cbP[i];
      const cr = crP[i];
      setColour(
        dark,
        cbP,
        crP,
        i,
        ((Y + 1.402 * cr) * 255) / sr[l],
        ((Y - 0.344136 * cb - 0.714136 * cr) * 255) / sg[l],
        ((Y + 1.772 * cb) * 255) / sb[l],
      );
    }
  }
  return { labels: lab, hw, hh, fx: 0.5, fy: 0.5, ok, r: sr, g: sg, b: sb };
}

/** The star in the middle of a seal, or a solid one, is no highlighter: puts its colour back. */
function undoHighlighter(seals: readonly Seal[], hl: HighlighterZones, dark: Uint8Array, cbP: Int8Array, crP: Int8Array, W: number, H: number): void {
  const all = new Int32Array(hl.ok.length);
  const within = new Int32Array(hl.ok.length);
  for (let y = 0, g = 0; y < hl.hh; y++) {
    for (let x = 0; x < hl.hw; x++, g++) {
      const z = hl.labels[g];
      if (!z || !hl.ok[z]) continue;
      all[z]++;
      if (seals.some((s) => onSeal(s, 2 * x, 2 * y))) within[z]++;
    }
  }
  const undo = all.map((n, z) => (n && within[z] > 0.8 * n ? 1 : 0));
  if (!undo.some(Boolean)) return;
  for (let y = 0; y < H; y++) {
    for (let x = 0, i = y * W; x < W; x++, i++) {
      const z = hl.labels[(y >> 1) * hl.hw + (x >> 1)];
      if (!undo[z]) continue;
      const l = 255 - dark[i];
      const r = l + 1.402 * crP[i];
      const g = l - 0.344136 * cbP[i] - 0.714136 * crP[i];
      const b = l + 1.772 * cbP[i];
      setColour(dark, cbP, crP, i, (r * hl.r[z]) / 255, (g * hl.g[z]) / 255, (b * hl.b[z]) / 255);
    }
  }
  for (let z = 0; z < undo.length; z++) if (undo[z]) hl.ok[z] = 0;
}

function analyzeInk(img: RgbaImage, opts: { pencil: boolean; blackInk: boolean }): InkAnalysis {
  const W = img.width;
  const H = img.height;
  const n = W * H;
  const bg = paperOf(img);
  const fills = fillsOf(img);
  // Lateral chromatic aberration would paint colour fringes on black print: align R, B to G.
  const shift = estimateChannelShift(img, bg);
  const dark = new Uint8Array(n);
  const cbP = new Int8Array(n);
  const crP = new Int8Array(n);
  const rr = new Float32Array(W);
  const rg = new Float32Array(W);
  const rb = new Float32Array(W);
  const cells = fills && cellsOf(fills, W, H);
  const rgb = new Float32Array(3);
  forEachBackgroundRow(bg, (y, R, G, B) => {
    readAlignedRow(img, shift, y, rr, rg, rb);
    const row = cells ? cells.row(y) : 0;
    for (let x = 0, i = y * W; x < W; x++, i++) {
      rgb[0] = (rr[x] * 255) / Math.max(1, R[x]);
      rgb[1] = (rg[x] * 255) / Math.max(1, G[x]);
      rgb[2] = (rb[x] * 255) / Math.max(1, B[x]);
      if (fills && cells && fills.least[row + cells.xs[x]] !== -1) onPaper(rgb, fills.least[row + cells.xs[x]]);
      setColour(dark, cbP, crP, i, rgb[0], rgb[1], rgb[2]);
    }
  });
  // Levels: print core darkness (here only to scale the highlighter test) and paper noise.
  const hist = new Float64Array(256);
  let inkCount = 0;
  for (let i = 0; i < n; i++) {
    if (dark[i] >= 40) {
      hist[dark[i]]++;
      inkCount++;
    }
  }
  let printLevel = 160;
  if (inkCount > 50) {
    let acc = 0;
    for (let v = 40; v < 256; v++) {
      acc += hist[v];
      if (acc >= 0.9 * inkCount) {
        printLevel = v;
        break;
      }
    }
  }
  printLevel = Math.max(80, printLevel);
  const lightLevel = 0.5 * printLevel;
  const hl = separateHighlighter(dark, cbP, crP, W, H, lightLevel);
  const ds = box3(dark, W, H);
  const sc = strongColour(dark, cbP, crP, W, H, hl);
  // Seals are taken out first: letters that touch their frame would be taken for coloured ink too.
  const seals = findSeals(sc, cbP, crP, W, H, isRedHue);
  if (seals.length && hl) undoHighlighter(seals, hl, dark, cbP, crP, W, H);
  const seal = seals.length ? sealInk(seals, dark, cbP, crP, W, H) : null;
  const sigma = noiseSigma(ds, W, H, 3, 48);
  const tInk = clamp(Math.round(3.5 * sigma + 10), 20, 0.33 * printLevel);

  // Printed rules: long, thin, dark, achromatic runs — on darkness smoothed *along* the run, so a
  // 1-px rule keeps its contrast. (Its anti-aliased edges stay ink: slivers of print, or part of a
  // stroke that touches the rule — removed with it.)
  const tRule = Math.max(tInk, 0.4 * printLevel);
  const daH = new Uint8Array(n);
  const daV = new Uint8Array(n);
  const brH = new Uint8Array(n);
  const brV = new Uint8Array(n);
  for (let y = 0; y < H; y++) {
    const r = y * W;
    const up = (y > 0 ? y - 1 : y) * W;
    const dn = (y < H - 1 ? y + 1 : y) * W;
    for (let x = 0; x < W; x++) {
      const i = r + x;
      const h3 = dark[r + (x > 0 ? x - 1 : x)] + dark[i] + dark[r + (x < W - 1 ? x + 1 : x)];
      const v3 = dark[up + x] + dark[i] + dark[dn + x];
      if (sc[i]) {
        if (dark[i] >= tRule) brH[i] = brV[i] = 1;
        continue;
      }
      if (h3 >= 3 * tRule) daH[i] = 1;
      if (v3 >= 3 * tRule) daV[i] = 1;
    }
  }
  const minLen = Math.max(24, Math.round(0.028 * Math.max(W, H)));
  const maxBridge = Math.round(24 * Math.max(1, Math.max(W, H) / 2338));
  const rulesH = longRuns(daH, brH, W, H, minLen, false, 2, maxBridge);
  const rulesV = longRuns(daV, brV, W, H, minLen, true, 2, maxBridge);
  const rule = new Uint8Array(n);
  for (let i = 0; i < n; i++) if (rulesH[i] || rulesV[i]) rule[i] = 1;
  // A rule's anti-aliased / fringed edges (≤ 2 px of ink, then paper) belong to it; a stroke that
  // merely touches the rule continues further and stays separate.
  const edge = (i: number, step: number, lim: number): void => {
    let j = i + step;
    for (let k = 0; k < 3; k++, j += step) {
      if (j < 0 || j >= n || (step === 1 || step === -1 ? ((j % W) - (i % W)) * step <= 0 : false)) return;
      if (rule[j]) return;
      if (ds[j] < tInk) {
        for (let t = i + step; t !== j; t += step) rule[t] = 2;
        return;
      }
      if (k === lim) return;
    }
  };
  for (let i = 0; i < n; i++) {
    if (rule[i] !== 1) continue;
    if (rulesH[i]) {
      edge(i, -W, 2);
      edge(i, W, 2);
    }
    if (rulesV[i]) {
      edge(i, -1, 2);
      edge(i, 1, 2);
    }
  }
  const ink = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    if (rule[i] || seal?.[i] === 1) continue;
    if (ds[i] >= tInk || sc[i]) ink[i] = 1;
  }
  const comps = labelComponents(ink, W, H, true);
  const K = comps.count + 1;
  const lab = comps.labels;
  // Per-component accumulation.
  const sw = new Float64Array(K);
  const sTb = new Float64Array(K);
  const sTr = new Float64Array(K);
  const sx = new Float64Array(K);
  const sy = new Float64Array(K);
  const nPen = new Int32Array(K);
  const nRed = new Int32Array(K);
  const nLight = new Int32Array(K);
  const perim = new Int32Array(K);
  const dh = new Int32Array(K * 32);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      const l = lab[i];
      if (!l) continue;
      const d = dark[i];
      const w = d * d + 1;
      sw[l] += w;
      sTb[l] += w * cbP[i];
      sTr[l] += w * crP[i];
      sx[l] += x;
      sy[l] += y;
      dh[l * 32 + (d >> 3)]++;
      if (sc[i]) {
        if (d < lightLevel) nLight[l]++;
        else if (isRedHue(cbP[i], crP[i])) nRed[l]++;
        else nPen[l]++;
      }
      if (
        x === 0 ||
        y === 0 ||
        x === W - 1 ||
        y === H - 1 ||
        lab[i - 1] !== l ||
        lab[i + 1] !== l ||
        lab[i - W] !== l ||
        lab[i + W] !== l
      ) {
        perim[l]++;
      }
    }
  }
  const p90 = new Float32Array(K);
  for (let l = 1; l < K; l++) {
    const a = comps.area[l];
    const target = 0.9 * a;
    let acc = 0;
    let v = 255;
    for (let b = 0; b < 32; b++) {
      const c = dh[l * 32 + b];
      if (acc + c >= target) {
        v = b * 8 + 8 * ((target - acc) / Math.max(1, c));
        break;
      }
      acc += c;
    }
    p90[l] = v;
  }
  // Width at half the component's darkness (thin print lines are light only because they are thin;
  // pencil is light *and* wide).
  const aHalf = new Int32Array(K);
  for (let i = 0; i < n; i++) {
    const l = lab[i];
    if (l && dark[i] >= 0.5 * p90[l]) aHalf[l]++;
  }
  // Print reference: robust quadratic tint field over print-like components.
  const cand: number[] = [];
  for (let l = 1; l < K; l++) {
    const a = comps.area[l];
    if (a < 12 || nPen[l] + nRed[l] + nLight[l] > 0.1 * a) continue;
    const tb = sTb[l] / sw[l];
    const tr = sTr[l] / sw[l];
    if (tb * tb + tr * tr > 24 * 24) continue;
    cand.push(l);
  }
  const coefB = new Float64Array(6);
  const coefR = new Float64Array(6);
  const f = new Float64Array(6);
  const relB = new Float32Array(K);
  const relR = new Float32Array(K);
  const nx = (l: number) => sx[l] / comps.area[l] / W - 0.5;
  const ny = (l: number) => sy[l] / comps.area[l] / H - 0.5;
  let spread = 2;
  if (cand.length >= 12) {
    const wts = new Float64Array(cand.length).fill(1);
    for (let iter = 0; iter < 4; iter++) {
      for (const [coef, sum] of [
        [coefB, sTb],
        [coefR, sTr],
      ] as const) {
        const A = new Float64Array(36);
        const b = new Float64Array(6);
        for (let k = 0; k < cand.length; k++) {
          const l = cand[k];
          const w = wts[k] * Math.min(400, comps.area[l]);
          if (w <= 0) continue;
          quadBasis(nx(l), ny(l), f);
          const t = sum[l] / sw[l];
          for (let r = 0; r < 6; r++) {
            b[r] += w * f[r] * t;
            for (let c = 0; c < 6; c++) A[r * 6 + c] += w * f[r] * f[c];
          }
        }
        for (let r = 0; r < 6; r++) A[r * 6 + r] += 1e-6;
        coef.set(solve6(A, b));
      }
      const res: number[] = [];
      const mags = new Float64Array(cand.length);
      for (let k = 0; k < cand.length; k++) {
        const l = cand[k];
        quadBasis(nx(l), ny(l), f);
        let eb = sTb[l] / sw[l];
        let er = sTr[l] / sw[l];
        for (let r = 0; r < 6; r++) {
          eb -= coefB[r] * f[r];
          er -= coefR[r] * f[r];
        }
        mags[k] = Math.hypot(eb, er);
        res.push(mags[k]);
      }
      spread = Math.max(0.8, 1.4826 * median(res));
      for (let k = 0; k < cand.length; k++) {
        const u = mags[k] / (4.685 * spread);
        wts[k] = u >= 1 ? 0 : (1 - u * u) ** 2;
      }
    }
  }
  for (let l = 1; l < K; l++) {
    quadBasis(nx(l), ny(l), f);
    let eb = sTb[l] / sw[l];
    let er = sTr[l] / sw[l];
    for (let r = 0; r < 6; r++) {
      eb -= coefB[r] * f[r];
      er -= coefR[r] * f[r];
    }
    relB[l] = eb;
    relR[l] = er;
  }
  // Print darkness level from character-sized print candidates.
  const levels: number[] = [];
  for (const l of cand) if (comps.area[l] >= 30) levels.push(p90[l]);
  const printP90 = levels.length >= 8 ? printDarkness(levels) : printLevel;
  const tTint = Math.max(4.5, 3.5 * spread);
  const tBlue = Math.max(4, 2 * spread);
  const unit = Math.max(1, Math.max(W, H) / 2338);
  // Pencil: achromatic and clearly lighter than the print. Thin print strokes are light too (blur
  // spreads them), so lightness counts more the thinner the stroke: ≤ 76 % of the print's
  // darkness for wide strokes (≥ 2.8 px at ≥ 200 dpi), ≤ 62 % down to 2 px at 200 dpi in true
  // page units — at the app's 1600-px capture an A4 page is ≈ 110 dpi and a pencil stroke only
  // ≈ 2 px wide, which the ≥ 200 dpi floor of `unit` used to reject outright.
  const pencilWidth = 2 * Math.max(0.45, Math.max(W, H) / 2338);
  const isPencil = (rel: number, wHalf: number): boolean =>
    (rel < 0.76 && wHalf >= 2.8 * unit) || (rel < 0.62 && wHalf >= pencilWidth);
  // Glare washes ink out. Print around a stroke says how far, as long as the paper is brighter there
  // and that explains it: a corner with nothing but pencil in it is no glare.
  const level = opts.pencil ? localLevels(bg, comps, p90, sx, sy, cand, printP90, W, H) : new Float32Array(K).fill(printP90);

  // Character-sized bars (Song 一 二 三, minus signs, "|"): light only because they are thin at
  // phone resolution, like pencil, but strongly anisotropic (pixel-weighted run lengths along x and
  // y differ ≥ 2×). Longer bars (a pencil construction line) can still be pencil.
  const hRun = new Float64Array(K);
  const vRun = new Float64Array(K);
  let textH0 = 24 * Math.max(0.45, Math.max(W, H) / 2338);
  if (opts.pencil) {
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; ) {
        const l = lab[y * W + x];
        let e = x + 1;
        while (e < W && lab[y * W + e] === l) e++;
        if (l) hRun[l] += (e - x) * (e - x);
        x = e;
      }
    }
    for (let x = 0; x < W; x++) {
      for (let y = 0; y < H; ) {
        const l = lab[y * W + x];
        let e = y + 1;
        while (e < H && lab[e * W + x] === l) e++;
        if (l) vRun[l] += (e - y) * (e - y);
        y = e;
      }
    }
    const sc = Math.max(0.45, Math.max(W, H) / 2338);
    const hts: number[] = [];
    for (let l = 1; l < K; l++) {
      const h = comps.maxY[l] - comps.minY[l] + 1;
      if (comps.area[l] >= 20 * sc * sc && h >= 6 * sc && h <= H / 20 && comps.maxX[l] - comps.minX[l] + 1 <= 4 * h) hts.push(h);
    }
    if (hts.length >= 20) textH0 = median(hts);
  }
  // A small component's tint is mostly its edges: lens CA (R and B scaled about the centre) and
  // 4:2:0 chroma leave thin print strokes, dots and bars with a few units of false tint. Demand
  // more tint below ≈ 300 px at 200 dpi (∝ 1 / √area).
  const tintArea = 300 * Math.max(0.45, Math.max(W, H) / 2338) ** 2;
  const barLike = (l: number): boolean =>
    Math.max(hRun[l], vRun[l]) >= 2 * Math.min(hRun[l], vRun[l]) &&
    Math.max(comps.maxX[l] - comps.minX[l], comps.maxY[l] - comps.minY[l]) + 1 <= 1.3 * textH0;

  // Component classes.
  const cls = new Uint8Array(K);
  for (let l = 1; l < K; l++) {
    const a = comps.area[l];
    const mag = Math.hypot(relB[l], relR[l]);
    const rel = p90[l] / printP90;
    const hue = (Math.atan2(relR[l], relB[l]) * 180) / Math.PI;
    // Under a highlighter its colour is only approximately divided out: demand a clear tint.
    const inHl =
      !!hl && !!hl.ok[hl.labels[(Math.round(sy[l] / a) >> 1) * hl.hw + (Math.round(sx[l] / a) >> 1)]];
    if (nLight[l] >= 0.5 * a && rel < 0.6) cls[l] = INK_CLASS.highlighter;
    else if (nRed[l] >= 0.25 * a) cls[l] = INK_CLASS.red;
    else if (nPen[l] >= 0.25 * a) cls[l] = INK_CLASS.pen;
    else if (mag >= (inHl ? Math.max(20, 3 * tTint) : tTint * Math.max(1, Math.sqrt(tintArea / a))) && a >= 6) {
      cls[l] = isRedHue(relB[l], relR[l]) ? INK_CLASS.red : INK_CLASS.pen;
    }
    // Dark, low-chroma blue / blue-black ballpoint: a weaker tint, but in the blue sector.
    else if (!inHl && mag >= tBlue && a >= 20 && hue >= -65 && hue <= 35) cls[l] = INK_CLASS.pen;
    else if (opts.pencil && a >= 6 && !barLike(l) && isPencil(p90[l] / level[l], (2 * aHalf[l]) / Math.max(1, perim[l]))) {
      cls[l] = INK_CLASS.pencil;
    } else cls[l] = INK_CLASS.dark;
  }
  if (keepLetterhead(cls, comps, relB, relR, (l) => (2 * aHalf[l]) / Math.max(1, perim[l]), seals, fills, W, H, unit) && hl) {
    // (its light edges are no highlighter)
    for (let i = 0; i < n; i++) if (lab[i] && cls[lab[i]] === INK_CLASS.letterhead) hl.ok[hl.labels[((i / W) >> 1) * hl.hw + ((i % W) >> 1)]] = 0;
  }
  const form = formColour(cls, comps, { cb: cbP, cr: crP, relB, relR }, textH0, W, H);
  if (form) {
    for (let l = 1; l < K; l++) {
      if (form.lines.has(l) || ((cls[l] === INK_CLASS.pen || cls[l] === INK_CLASS.red || cls[l] === INK_CLASS.highlighter) && sameHue(Math.atan2(relR[l], relB[l]), form.hue))) cls[l] = INK_CLASS.letterhead;
    }
  }
  // Pencil must also be clearly lighter than the print around it (small or gray print in a
  // footer is light too, but so is its whole line).
  const loose = opts.pencil ? settleLight(cls, comps, { level, p90, textH: textH0, bar: barLike }) : [];
  if (opts.blackInk) {
    markBlackInk(cls, comps, { W, H, perim, aHalf, rulesH, rulesV, dark });
  }
  followNeighbours(cls, comps, loose, textH0);

  // What is left on a seal in a shade of its colour is black print that shines through its ink, or
  // a signature that touches it
  for (let l = 1; seals.length && l < K; l++) {
    if (cls[l] === INK_CLASS.dark || cls[l] === INK_CLASS.pen) continue;
    const s = seals.find((q) => onSeal(q, sx[l] / comps.area[l], sy[l] / comps.area[l]));
    if (s) cls[l] = nPen[l] > 0.1 * comps.area[l] ? INK_CLASS.pen : p90[l] > 0.45 * printP90 ? INK_CLASS.dark : INK_CLASS.letterhead;
  }

  // Pixel classes: component class, with strong-colour overrides inside print components.
  const classes = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const l = lab[i];
    if (seal?.[i] === 2) classes[i] = INK_CLASS.pen;
    else if (seal?.[i]) {
      classes[i] = INK_CLASS.letterhead;
      if (hl) hl.ok[hl.labels[((i / W) >> 1) * hl.hw + ((i % W) >> 1)]] = 0; // (its pale parts are no highlighter)
    } else if (l) {
      const c = cls[l];
      if (c === INK_CLASS.dark && sc[i]) {
        const c1 = pixelColourClass(i, W, H, dark, cbP, crP, lab, l, lightLevel) ?? INK_CLASS.dark;
        classes[i] = form && c1 !== INK_CLASS.dark && sameHue(Math.atan2(crP[i], cbP[i]), form.hue) ? INK_CLASS.letterhead : c1;
      } else if (form && c === INK_CLASS.letterhead && sc[i] && !sameHue(Math.atan2(crP[i], cbP[i]), form.hue)) {
        classes[i] = pixelColourClass(i, W, H, dark, cbP, crP, lab, l, lightLevel) ?? c; // (a pen that crosses it)
      } else classes[i] = c;
    } else if (rule[i]) classes[i] = INK_CLASS.dark;
    else if (hl && hl.ok[hl.labels[((i / W) >> 1) * hl.hw + ((i % W) >> 1)]]) classes[i] = INK_CLASS.highlighter;
  }
  return { classes, darkness: dark, bg, fills, hl, printLevel: printP90, cb: cbP, cr: crP, seal };
}

/** How dark print is around every stroke: `printP90`, less where glare lies on the paper. */
function localLevels(
  bg: PaperBackground,
  comps: ReturnType<typeof labelComponents>,
  p90: Float32Array,
  sx: Float64Array,
  sy: Float64Array,
  cand: readonly number[],
  printP90: number,
  W: number,
  H: number,
): Float32Array {
  const K = comps.count + 1;
  const level = new Float32Array(K).fill(printP90);
  const paper: number[] = [];
  for (let k = 0; k < bg.gw * bg.gh; k++) paper.push(0.299 * bg.r[k] + 0.587 * bg.g[k] + 0.114 * bg.b[k]);
  const usual = Math.max(1, median(paper));
  const cell = Math.max(24, Math.max(W, H) / 16);
  const gw = Math.ceil(W / cell);
  const gh = Math.ceil(H / cell);
  const grid: number[][] = Array.from({ length: gw * gh }, () => []);
  const at = (v: number, n: number) => Math.min(n - 1, Math.floor(v / cell));
  for (const l of cand) if (comps.area[l] >= 30) grid[at(sy[l] / comps.area[l], gh) * gw + at(sx[l] / comps.area[l], gw)].push(p90[l]);
  const seen = new Float32Array(gw * gh);
  const px = new Float32Array(3);
  for (let l = 1; l < K; l++) {
    const x = sx[l] / comps.area[l];
    const y = sy[l] / comps.area[l];
    sampleBackground(bg, x, y, px);
    const light = (0.299 * px[0] + 0.587 * px[1] + 0.114 * px[2]) / usual;
    if (light < 1.03) continue;
    const g = at(y, gh) * gw + at(x, gw);
    if (!seen[g]) {
      const v: number[] = [];
      for (let b = Math.max(0, at(y, gh) - 1); b <= Math.min(gh - 1, at(y, gh) + 1); b++) {
        for (let a = Math.max(0, at(x, gw) - 1); a <= Math.min(gw - 1, at(x, gw) + 1); a++) v.push(...grid[b * gw + a]);
      }
      v.sort((p, q) => p - q);
      seen[g] = v.length >= 6 ? v[Math.floor(0.75 * (v.length - 1))] : 1;
    }
    // Light that lies on ink and paper alike (in linear terms, print reflecting 4 % of the paper's light).
    const veil = light ** 2.2 - 1;
    const least = (1 - ((0.04 + veil) / (1 + veil)) ** (1 / 2.2)) / (1 - 0.04 ** (1 / 2.2));
    level[l] = printP90 * Math.max(least, Math.min(1, seen[g] / printP90));
  }
  return level;
}

/**
 * How dark the print of a page is, from the strokes of character size: their median — but on a page
 * filled in with pencil most strokes are pencil. Then they fall into two groups, and the darker one is print.
 */
function printDarkness(levels: number[]): number {
  const v = [...levels].sort((a, b) => a - b);
  const mid = v[v.length >> 1];
  let total = 0;
  for (const x of v) total += x;
  let low = 0;
  let best = 0;
  let cut = 0;
  for (let k = 1; k < v.length; k++) {
    low += v[k - 1];
    const d = (total - low) / (v.length - k) - low / k;
    const score = k * (v.length - k) * d * d;
    if (score > best) {
      best = score;
      cut = k;
    }
  }
  if (cut < 0.08 * v.length || v.length - cut < Math.max(6, 0.08 * v.length)) return mid;
  const dark = v[(cut + v.length) >> 1];
  return dark >= 1.6 * v[cut >> 1] && dark > mid ? dark : mid;
}

/**
 * A coloured logo is no pen: a solid area far wider than any stroke, near the upper or lower edge.
 * What is printed beside it in its colour (the name of the firm, the line below) belongs to it.
 */
function keepLetterhead(cls: Uint8Array, comps: ReturnType<typeof labelComponents>, relB: Float32Array, relR: Float32Array, width: (l: number) => number, seals: readonly Seal[], fills: Fills | null, W: number, H: number, unit: number): boolean {
  const coloured = (l: number): boolean => cls[l] === INK_CLASS.pen || cls[l] === INK_CLASS.red || cls[l] === INK_CLASS.highlighter;
  const logos = seals.map((s) => ({ l: 0, x0: s.x - s.rx, x1: s.x + s.rx, y0: s.y - s.ry, y1: s.y + s.ry, hue: Math.atan2(s.cr, s.cb) }));
  // (−1: it is ground already)
  for (const f of fills?.coloured ?? []) logos.push({ l: -1, x0: f.x0 * W, x1: f.x1 * W, y0: f.y0 * H, y1: f.y1 * H, hue: Math.atan2(f.cr, f.cb) });
  for (let l = 1; l < cls.length; l++) {
    if (!coloured(l) || comps.area[l] < 900 * unit * unit || width(l) < 13 * unit) continue;
    logos.push({ l, x0: comps.minX[l], x1: comps.maxX[l], y0: comps.minY[l], y1: comps.maxY[l], hue: Math.atan2(relR[l], relB[l]) });
  }
  let any = false;
  for (const { l, x0, x1, y0, y1, hue } of logos) {
    const mid = (y0 + y1) / 2;
    // (at the foot of a page a stamp stands next to signatures, not to a firm's name)
    if (mid > 0.22 * H && (!l || mid < 0.9 * H)) continue;
    const h = y1 - y0 + 1;
    for (let q = 1; q < cls.length; q++) {
      if (cls[q] === INK_CLASS.pencil && comps.minY[q] >= y0 - 0.1 * h && comps.maxY[q] <= y1 + 0.1 * h) cls[q] = INK_CLASS.dark; // (small grey print)
      if (q === l || !coloured(q) || comps.maxY[q] < y0 - 0.4 * h || comps.minY[q] > y1 + 0.6 * h) continue;
      const inside = comps.minX[q] >= x0 - 0.2 * h && comps.maxX[q] <= x1 + 0.2 * h;
      if (inside || Math.cos(Math.atan2(relR[q], relB[q]) - hue) > 0.75) cls[q] = INK_CLASS.letterhead;
    }
    if (l > 0) cls[l] = INK_CLASS.letterhead;
    any = true;
  }
  return any;
}

const sameHue = (a: number, b: number): boolean => Math.cos(a - b) > 0.9;

/**
 * Forms are printed in a colour of their own (brown, green or blue lines and labels), and that is no
 * pen: the hue of the page's long straight lines and the strokes they are part of, or null when it
 * has none in a colour.
 */
function formColour(
  cls: Uint8Array,
  comps: ReturnType<typeof labelComponents>,
  tint: { cb: Int8Array; cr: Int8Array; relB: Float32Array; relR: Float32Array },
  textH: number,
  W: number,
  H: number,
): { hue: number; lines: Set<number> } | null {
  const { labels, minX, maxX, minY, maxY } = comps;
  const long = Math.round(0.07 * Math.max(W, H));
  const seen = (l: number): boolean => cls[l] === INK_CLASS.pen || cls[l] === INK_CLASS.red || cls[l] === INK_CLASS.highlighter;
  // Straight pieces of coloured strokes, `long` and longer; rows of one line count once.
  const lines: { l: number; hue: number; len: number }[] = [];
  for (let l = 1; l <= comps.count; l++) {
    if (!seen(l)) continue;
    for (const up of [false, true]) {
      const [u0, u1, v0, v1] = up ? [minY[l], maxY[l], minX[l], maxX[l]] : [minX[l], maxX[l], minY[l], maxY[l]];
      if (u1 - u0 + 1 < long) continue;
      let last: [number, number, number] = [-9, 0, 0];
      for (let v = v0; v <= v1; v++) {
        let from = -1;
        for (let u = u0; u <= u1 + 1; u++) {
          const on = u <= u1 && labels[up ? u * W + v : v * W + u] === l;
          if (on && from < 0) from = u;
          if (on || from < 0) continue;
          if (u - from >= long) {
            // (else the next row of the line above it)
            if (!(v - last[0] <= 3 && from < last[2] && u > last[1])) {
              // Its own colour: a pen that crosses it belongs to the same stroke.
              let b = 0;
              let r = 0;
              for (let t = from; t < u; t++) {
                const i = up ? t * W + v : v * W + t;
                b += tint.cb[i];
                r += tint.cr[i];
              }
              lines.push({ l, hue: Math.atan2(r, b), len: u - from });
            }
            last = [v, from, u];
          }
          from = -1;
        }
      }
    }
  }
  let best: { hue: number; len: number } | null = null;
  for (const a of lines) {
    const same = lines.filter((b) => sameHue(a.hue, b.hue));
    const len = same.reduce((t, b) => t + b.len, 0);
    if (same.length < 4 || len < 1.5 * W || (best && best.len >= len)) continue;
    best = { hue: Math.atan2(same.reduce((t, b) => t + b.len * Math.sin(b.hue), 0), same.reduce((t, b) => t + b.len * Math.cos(b.hue), 0)), len };
  }
  if (!best) return null;
  // Is print in that colour too, or is it ruled paper with writing on it?
  const strokes: number[] = [];
  for (let l = 1; l <= comps.count; l++) {
    const h = maxY[l] - minY[l] + 1;
    if (seen(l) && h >= 0.4 * textH && h <= 3 * textH && maxX[l] - minX[l] < 12 * textH && sameHue(Math.atan2(tint.relR[l], tint.relB[l]), best.hue)) strokes.push(l);
  }
  let print = 0;
  let all = 0;
  for (const run of runsOf(strokes, comps, textH)) {
    const { pairs, even } = evenness(run, comps);
    if (pairs < 6) continue;
    all += run.length;
    print += run.length * even;
  }
  if (all < 5 || print < 0.4 * all) return null;
  const { hue } = best;
  return { hue, lines: new Set(lines.filter((a) => sameHue(a.hue, hue)).map((a) => a.l)) };
}

/**
 * Light strokes are pencil, or print that is small, thin or gray. A stroke doesn't tell which, its
 * line does: print of one line stands on it and reaches the same height, writing rarely does both.
 * Returns the strokes that are too few to say: they go with what is around them.
 */
function settleLight(
  cls: Uint8Array,
  comps: ReturnType<typeof labelComponents>,
  s: { level: Float32Array; p90: Float32Array; textH: number; bar: (l: number) => boolean },
): number[] {
  const { minX, maxX, minY, maxY } = comps;
  const K = comps.count + 1;
  const T = s.textH;
  const h = (l: number) => maxY[l] - minY[l] + 1;
  const w = (l: number) => maxX[l] - minX[l] + 1;
  const rel = (l: number) => s.p90[l] / s.level[l];
  const off = (a: number, b: number) => Math.abs(minY[a] + maxY[a] - minY[b] - maxY[b]) / 2;
  // Light strokes, the bars among them too, and the print they may belong to.
  const light: number[] = [];
  const print: number[] = [];
  let pencils = 0;
  for (let l = 1; l < K; l++) {
    if (cls[l] === INK_CLASS.pencil) {
      pencils++;
      light.push(l);
    } else if (cls[l] === INK_CLASS.dark) {
      if (rel(l) < 0.7 && s.bar(l)) light.push(l);
      else if (h(l) >= 0.45 * T && h(l) <= 3 * T) print.push(l);
    }
  }
  if (!pencils) return [];
  // A sign in a line of print ("=", "∠", "°", a thin "1") is light because it is thin.
  const cell = Math.max(8, 2 * T);
  const rows = new Map<number, number[]>();
  for (const l of print) {
    for (let r = Math.floor(minY[l] / cell); r <= Math.floor(maxY[l] / cell); r++) (rows.get(r) ?? rows.set(r, []).get(r)!).push(l);
  }
  const besidePrint = (l: number): boolean => {
    let n = 0;
    for (let r = Math.floor((minY[l] - T) / cell); r <= Math.floor((maxY[l] + T) / cell); r++) {
      for (const d of rows.get(r) ?? []) {
        const gap = Math.max(minX[d] - maxX[l], minX[l] - maxX[d]);
        if (gap <= 0.9 * T && gap > -0.5 * T && off(l, d) <= 0.75 * Math.max(T, h(d))) n++;
        if (n > 1) return true;
      }
    }
    return false;
  };
  const free: number[] = [];
  for (const l of light) {
    if (rel(l) >= 0.5 && h(l) <= 1.3 * T && w(l) <= 1.6 * T && besidePrint(l)) cls[l] = INK_CLASS.dark;
    else free.push(l);
  }
  const loose: number[] = [];
  for (const ls of linesOf(runsOf(free, comps, T), comps, T, rel)) {
    const { high, pairs, even } = evenness(ls, comps);
    const dark = median(ls.map(rel));
    let print: boolean;
    // Dotted lines to write on, hairlines that fell to pieces, the tint of a table's head.
    if ((ls.length >= 6 && high <= 0.5 * T) || dark < 0.2) print = true;
    else if (pairs >= 3) print = even + 1.9 * dark - 0.95 * Math.min(2, high / T) > 0.05;
    // Too few strokes for a line: specks and signs are print, and what is nearly as dark as print.
    else {
      print = high < 0.7 * T || (dark >= 0.5 && high < 1.4 * T);
      loose.push(...ls);
    }
    for (const l of ls) cls[l] = print ? INK_CLASS.dark : INK_CLASS.pencil;
  }
  return loose;
}

/** Dots, and `loose` strokes, that have nothing but handwriting around them are part of it. */
function followNeighbours(cls: Uint8Array, comps: ReturnType<typeof labelComponents>, loose: readonly number[], textH: number): void {
  const { minX, maxX, minY, maxY } = comps;
  const size = (l: number) => Math.max(maxX[l] - minX[l], maxY[l] - minY[l]) + 1;
  const reach = 0.8 * textH;
  const cell = Math.max(8, 4 * textH);
  const unsure = new Uint8Array(cls.length);
  for (const l of loose) unsure[l] = 1;
  const grid = new Map<number, number[]>();
  const key = (x: number, y: number) => y * 4096 + x;
  const todo: number[] = [];
  for (let l = 1; l < cls.length; l++) {
    if (cls[l] === INK_CLASS.dark && size(l) <= 0.5 * textH) unsure[l] = 1;
    if (unsure[l]) todo.push(l);
    for (let y = Math.floor(minY[l] / cell); y <= Math.floor(maxY[l] / cell); y++) {
      for (let x = Math.floor(minX[l] / cell); x <= Math.floor(maxX[l] / cell); x++) (grid.get(key(x, y)) ?? grid.set(key(x, y), []).get(key(x, y))!).push(l);
    }
  }
  for (const l of todo) {
    let nearest = Infinity;
    let hand = 0;
    let print = false;
    for (let y = Math.floor((minY[l] - reach) / cell); y <= Math.floor((maxY[l] + reach) / cell) && !print; y++) {
      for (let x = Math.floor((minX[l] - reach) / cell); x <= Math.floor((maxX[l] + reach) / cell) && !print; x++) {
        for (const q of grid.get(key(x, y)) ?? []) {
          if (q === l || unsure[q]) continue;
          const gap = Math.max(minX[q] - maxX[l], minX[l] - maxX[q], minY[q] - maxY[l], minY[l] - maxY[q]);
          if (gap > reach) continue;
          const c = cls[q];
          if (c === INK_CLASS.dark || c === INK_CLASS.letterhead) print = true;
          else if (gap < nearest) {
            nearest = gap;
            hand = c;
          }
        }
      }
    }
    if (!print && hand && hand !== INK_CLASS.highlighter) cls[l] = hand;
  }
}

/** Strokes that follow each other on a line, letter by letter. */
function runsOf(strokes: number[], comps: ReturnType<typeof labelComponents>, textH: number): number[][] {
  const { minX, maxX, minY, maxY } = comps;
  const h = (l: number) => maxY[l] - minY[l] + 1;
  const ls = [...strokes].sort((a, b) => minX[a] - minX[b]);
  const up = new Map(ls.map((l) => [l, l]));
  const root = (l: number): number => {
    while (up.get(l) !== l) l = up.get(l)!;
    return l;
  };
  for (let i = 0; i < ls.length; i++) {
    const a = ls[i];
    for (let j = i + 1; j < ls.length; j++) {
      const b = ls[j];
      if (minX[b] - maxX[a] > textH) break;
      const small = Math.min(h(a), h(b));
      const apart =
        small < 0.5 * textH
          ? Math.abs(minY[a] + maxY[a] - minY[b] - maxY[b]) / 2 > 0.6 * Math.max(textH, h(a), h(b))
          : Math.min(maxY[a], maxY[b]) - Math.max(minY[a], minY[b]) + 1 < 0.4 * small;
      if (!apart) up.set(root(a), root(b));
    }
  }
  const runs = new Map<number, number[]>();
  for (const l of ls) {
    const r = root(l);
    const run = runs.get(r);
    if (run) run.push(l);
    else runs.set(r, [l]);
  }
  return [...runs.values()];
}

/** Runs of one height and darkness that stand on one line, with room between them. */
function linesOf(runs: number[][], comps: ReturnType<typeof labelComponents>, textH: number, dark: (l: number) => number): number[][] {
  const { minX, maxX, minY, maxY } = comps;
  const boxes = runs.map((ls) => {
    const tops = ls.map((l) => minY[l]).sort((a, b) => a - b);
    const feet = ls.map((l) => maxY[l]).sort((a, b) => a - b);
    return { ls: [...ls], x0: Math.min(...ls.map((l) => minX[l])), x1: Math.max(...ls.map((l) => maxX[l])), y0: tops[Math.floor(0.2 * (tops.length - 1))], y1: feet[Math.floor(0.8 * (feet.length - 1))], dark: median(ls.map(dark)) };
  });
  boxes.sort((a, b) => a.x0 - b.x0);
  const out: typeof boxes = [];
  for (const b of boxes) {
    const h = b.y1 - b.y0 + 1;
    const line = out.find((a) => {
      const g = a.y1 - a.y0 + 1;
      return b.x0 - a.x1 <= 3 * textH && Math.abs(a.y0 + a.y1 - b.y0 - b.y1) <= 0.4 * Math.min(g, h) && Math.max(g, h) <= 1.35 * Math.min(g, h) && Math.abs(a.dark - b.dark) <= 0.1;
    });
    if (line) {
      line.ls.push(...b.ls);
      line.x1 = Math.max(line.x1, b.x1);
    } else out.push(b);
  }
  return out.map((b) => b.ls);
}

/** Which share of a run's neighbouring strokes (`pairs` of them) begin and end at the same height, and how `high` they are. */
function evenness(run: readonly number[], comps: ReturnType<typeof labelComponents>): { high: number; pairs: number; even: number } {
  const { minX, maxX, minY, maxY } = comps;
  const h = (l: number) => maxY[l] - minY[l] + 1;
  const heights = run.map(h).sort((a, b) => a - b);
  const high = heights[Math.floor(0.8 * (heights.length - 1))];
  const tall = run.filter((l) => h(l) >= 0.6 * high);
  const near = Math.max(1, 0.045 * high);
  let pairs = 0;
  let even = 0;
  for (let i = 0; i < tall.length; i++) {
    for (let j = i + 1; j < tall.length; j++) {
      const a = tall[i];
      const b = tall[j];
      if (Math.abs(minX[a] + maxX[a] - minX[b] - maxX[b]) / 2 > 4 * high) continue;
      pairs++;
      if (Math.abs(maxY[a] - maxY[b]) <= near && Math.abs(minY[a] - minY[b]) <= near) even++;
    }
  }
  return { high, pairs, even: pairs ? even / pairs : 0 };
}

/**
 * A strongly coloured pixel inside a print component (pen crossing print, tick over a word,
 * highlighter over text): coloured if the mean colour of its 5×5 neighbourhood (same component)
 * is still clearly chromatic — the fringes of a black stroke cancel over its cross-section.
 */
function pixelColourClass(
  i: number,
  W: number,
  H: number,
  dark: Uint8Array,
  cbP: Int8Array,
  crP: Int8Array,
  lab: Int32Array,
  l: number,
  lightLevel: number,
): number | null {
  const x = i % W;
  const y = (i - x) / W;
  let cnt = 0;
  let sd = 0;
  let sb = 0;
  let sr = 0;
  for (let dy = -2; dy <= 2; dy++) {
    const yy = y + dy;
    if (yy < 0 || yy >= H) continue;
    for (let dx = -2; dx <= 2; dx++) {
      const xx = x + dx;
      if (xx < 0 || xx >= W) continue;
      const j = yy * W + xx;
      if (lab[j] !== l) continue;
      cnt++;
      sd += dark[j];
      sb += cbP[j];
      sr += crP[j];
    }
  }
  const c = Math.hypot(sb, sr);
  if (c < 10 * cnt || c < 0.15 * sd) return null;
  if (dark[i] < lightLevel) return INK_CLASS.highlighter;
  return isRedHue(sb, sr) ? INK_CLASS.red : INK_CLASS.pen;
}

/**
 * EXPERIMENTAL black-ink handwriting (v2, precision first). Black handwriting looks like print to
 * a colour test; it is told apart by where it sits and, off the printed lines, by its look:
 * - answer slots: on a blank's underline (a thin line ≥ 2.5 em, inline with print, not a table
 *   row) or inside a roomy pair of parentheses that ends its line (a choice answer);
 * - elsewhere, rows of glyphs that lean (structure-tensor shear), are bigger / heavier than the
 *   body print, are not aligned to the pixel with upright print on their row (a table header
 *   cell), and do not sit on a printed line; heavier strokes need more evidence.
 * Printed lines (protected): most glyphs like the body print, upright characters sharing one top
 * and height or one centre line (CJK print centres glyphs in the em box), a title centred on the
 * page and indented from the text block, or a form row with blanks (its labels). Bold-weight
 * strokes (≥ 1.55× the body's) and figure strokes are never taken. Upright or print-sized
 * handwriting is missed (see README).
 */
function markBlackInk(
  cls: Uint8Array,
  comps: ReturnType<typeof labelComponents>,
  ctx: {
    W: number;
    H: number;
    perim: Int32Array;
    aHalf: Int32Array;
    rulesH: Uint8Array;
    rulesV: Uint8Array;
    dark: Uint8Array;
  },
): void {
  const { W, H, perim, aHalf, rulesH, rulesV, dark } = ctx;
  const K = comps.count + 1;
  const lab = comps.labels;
  const hOf = (l: number) => comps.maxY[l] - comps.minY[l] + 1;
  const wOf = (l: number) => comps.maxX[l] - comps.minX[l] + 1;
  const wHalf = (l: number) => (2 * aHalf[l]) / Math.max(1, perim[l]);
  const scale = Math.max(0.45, Math.max(W, H) / 2338);
  // Print text height and stroke width (character-sized achromatic components).
  const hs: number[] = [];
  for (let l = 1; l < K; l++) {
    if (cls[l] !== INK_CLASS.dark) continue;
    const h = hOf(l);
    // (Noise specks of a dim photo are no text.)
    if (h < 6 * scale || h > H / 20 || wOf(l) > 4 * h || comps.area[l] < 20 * scale * scale) continue;
    hs.push(h);
  }
  if (hs.length < 20) return;
  const textH = median(hs);
  const sws: number[] = [];
  for (let l = 1; l < K; l++) {
    if (cls[l] !== INK_CLASS.dark) continue;
    const h = hOf(l);
    if (h < 0.5 * textH || h > 1.5 * textH || wOf(l) > 4 * h) continue;
    sws.push(wHalf(l));
  }
  const textSw = Math.max(0.5, median(sws));
  // Character-sized components.
  const isChar = new Uint8Array(K);
  const chars: number[] = [];
  for (let l = 1; l < K; l++) {
    if (cls[l] !== INK_CLASS.dark && cls[l] !== INK_CLASS.pen && cls[l] !== INK_CLASS.pencil) continue;
    const h = hOf(l);
    const w = wOf(l);
    if (h < 0.3 * textH || h > 4 * textH || w > 12 * textH || comps.area[l] < 0.04 * textH * textH) continue;
    isChar[l] = 1;
    chars.push(l);
  }
  // CJK body height: area-weighted median height of print-sized glyphs (a CJK glyph holds more
  // ink than a digit); steadier than the plain median, which digits and radicals pull down.
  const bodyH = (() => {
    const hw: [number, number][] = [];
    let tot = 0;
    for (const l of chars) {
      if (cls[l] !== INK_CLASS.dark || hOf(l) < 0.6 * textH || hOf(l) > 1.8 * textH) continue;
      hw.push([hOf(l), comps.area[l]]);
      tot += comps.area[l];
    }
    hw.sort((a, b) => a[0] - b[0]);
    let acc = 0;
    for (const [h, a] of hw) if ((acc += a) >= tot / 2) return Math.max(textH, h);
    return textH;
  })();
  // Stroke orientation per component (structure tensor over the component and its 1-px rim):
  // handwriting leans — forward-slanted downstrokes, horizontals rising to the right (左低右高) —
  // both give a positive gx·gy; print strokes are axis-aligned and its diagonals cancel.
  const jxx = new Float64Array(K);
  const jyy = new Float64Array(K);
  const jxy = new Float64Array(K);
  for (let y = 1; y < H - 1; y++) {
    for (let x = 1; x < W - 1; x++) {
      const i = y * W + x;
      let l = lab[i];
      if (!l) l = lab[i - 1] || lab[i + 1] || lab[i - W] || lab[i + W];
      if (!l || !isChar[l]) continue;
      const gx = 2 * (dark[i + 1] - dark[i - 1]) + dark[i + 1 - W] - dark[i - 1 - W] + dark[i + 1 + W] - dark[i - 1 + W];
      const gy = 2 * (dark[i + W] - dark[i - W]) + dark[i + W - 1] - dark[i - W - 1] + dark[i + W + 1] - dark[i - W + 1];
      jxx[l] += gx * gx;
      jyy[l] += gy * gy;
      jxy[l] += gx * gy;
    }
  }
  // Rows (for neighbourhood queries).
  const bucket = Math.max(2, textH / 2);
  const rows = new Map<number, number[]>();
  for (const l of chars) {
    const r = Math.floor((comps.minY[l] + comps.maxY[l]) / 2 / bucket);
    (rows.get(r) ?? rows.set(r, []).get(r)!).push(l);
  }
  const near = (l: number, span: number, f: (o: number) => boolean): boolean => {
    const r = Math.floor((comps.minY[l] + comps.maxY[l]) / 2 / bucket);
    for (let rr = r - span; rr <= r + span; rr++) for (const o of rows.get(rr) ?? []) if (o !== l && f(o)) return true;
    return false;
  };

  // --- Blanks: underline segments inline with printed text, no table structure around them.
  // Row runs of the horizontal-rule mask (gaps ≤ 2 px), merged with the overlapping run of the
  // row above.
  const segs: { y: number; y0: number; x0: number; x1: number }[] = [];
  let open: number[] = [];
  for (let y = 0; y < H; y++) {
    const next: number[] = [];
    let start = -1;
    let last = -9;
    for (let x = 0; x <= W; x++) {
      const on = x < W && rulesH[y * W + x] === 1;
      if (on) {
        if (start < 0) start = x;
        last = x;
        continue;
      }
      if (start < 0 || (x < W && x - last <= 2)) continue;
      const x1 = last + 1;
      let hit = -1;
      for (const g of open) {
        const sg = segs[g];
        if (Math.min(sg.x1, x1) - Math.max(sg.x0, start) >= 0.5 * Math.min(sg.x1 - sg.x0, x1 - start)) hit = g;
      }
      if (hit >= 0) {
        const sg = segs[hit];
        sg.y = y;
        sg.x0 = Math.min(sg.x0, start);
        sg.x1 = Math.max(sg.x1, x1);
        if (!next.includes(hit)) next.push(hit);
      } else {
        segs.push({ y, y0: y, x0: start, x1 });
        next.push(segs.length - 1);
      }
      start = -1;
    }
    open = next;
  }
  // Paper above part of a segment: an underline extends beyond what is written on it; the bottom
  // strokes of a bold heading run together have their glyphs above them all along.
  const freeAbove = (sg: { y0: number; x0: number; x1: number }): boolean => {
    let run = 0;
    let best = 0;
    const top = Math.max(0, Math.round(sg.y0 - 0.6 * textH));
    for (let x = sg.x0; x < sg.x1; x++) {
      let ink = false;
      for (let y = top; y <= sg.y0 - 2 && !ink; y++) ink = lab[y * W + x] !== 0;
      run = ink ? 0 : run + 1;
      best = Math.max(best, run);
    }
    return best >= 0.5 * textH;
  };
  const inline = (sg: { y: number; y0: number; x0: number; x1: number }): boolean => {
    for (const c of chars) {
      if (cls[c] !== INK_CLASS.dark || Math.abs(comps.maxY[c] - sg.y) > 0.6 * textH || hOf(c) > 1.6 * textH) continue;
      const left = sg.x0 - comps.maxX[c];
      const right = comps.minX[c] - sg.x1;
      if ((left >= -2 && left <= 2 * textH) || (right >= -2 && right <= 2 * textH)) return true;
    }
    return false;
  };
  const inl = segs.map(inline);
  // A blank: a thin line ≥ 2.5 em long (not the bar of 一 / 二, a fraction, or the bottom strokes
  // of a bold heading run together), inline with printed text, not part of a table (no ruled row
  // just above it, no vertical rule crossing it).
  const lonely = segs.map((sg, g) => {
    const len = sg.x1 - sg.x0;
    if (!inl[g] || len > 0.6 * W || len < 2.5 * textH || sg.y - sg.y0 + 1 > Math.max(2, 0.15 * textH) || !freeAbove(sg)) return false;
    for (let k = 0; k < segs.length; k++) {
      const o = segs[k];
      if (o === sg || inl[k] || o.y >= sg.y - 2 || sg.y - o.y > 3 * textH) continue;
      const ov = Math.min(o.x1, sg.x1) - Math.max(o.x0, sg.x0);
      if (ov > 0.5 * len) return false;
    }
    for (let x = sg.x0; x < sg.x1; x++) {
      if (rulesV[sg.y * W + x] || (sg.y > 1 && rulesV[(sg.y - 2) * W + x]) || (sg.y < H - 2 && rulesV[(sg.y + 2) * W + x])) {
        return false;
      }
    }
    return true;
  });
  const onBlank = (l: number): boolean => {
    const x0 = comps.minX[l];
    const x1 = comps.maxX[l];
    const bot = comps.maxY[l];
    const h = hOf(l);
    for (let g = 0; g < segs.length; g++) {
      const sg = segs[g];
      if (!lonely[g] || sg.y < bot - 0.35 * h || sg.y > bot + 0.6 * textH) continue;
      const ov = Math.min(sg.x1, x1) - Math.max(sg.x0, x0);
      if (ov > 0.5 * (x1 - x0 + 1)) return true;
    }
    return false;
  };
  // Hand-like by its own look: bigger than the print, heavier strokes, slanted.
  const shearOf = (l: number) => (2 * jxy[l]) / Math.max(1, jxx[l] + jyy[l]);
  const handScore = (h: number, sw: number, sh: number): number =>
    1.2 * clamp((h / bodyH - 0.95) / 0.2, -1, 1.6) + 0.8 * clamp((sw / textSw - 1.05) / 0.3, -1, 1) + clamp((sh - 0.06) / 0.06, -1, 1.5);
  const looksHand = (o: number) => handScore(hOf(o), wHalf(o), shearOf(o)) >= 1.5;
  // A glyph of the body print: Latin / digit to CJK height, upright (bold print has heavier
  // strokes but no lean).
  const printLike = (l: number) => hOf(l) >= 0.65 * bodyH && hOf(l) <= 1.2 * bodyH && Math.abs(shearOf(l)) <= 0.06;
  // --- Choice slots: a pair of parentheses (curved: a bar | is no parenthesis) ≥ 2.2 em apart
  // with nothing printed between them; the content short (≤ 3.5 em).
  const isParen = (o: number) => {
    const h = hOf(o);
    const w = wOf(o);
    return cls[o] === INK_CLASS.dark && w <= 0.45 * h && w >= 0.14 * h && h >= 0.8 * textH && h <= 1.8 * textH;
  };
  // Which way a parenthesis opens: "(" bulges left (its middle third lies left of its ends).
  const parenDir = (o: number): number => {
    let sm = 0;
    let nm = 0;
    let se = 0;
    let ne = 0;
    const h = hOf(o);
    for (let y = comps.minY[o]; y <= comps.maxY[o]; y++) {
      const t = (y - comps.minY[o]) / h;
      const mid = t >= 1 / 3 && t < 2 / 3;
      for (let x = comps.minX[o]; x <= comps.maxX[o]; x++) {
        if (lab[y * W + x] !== o) continue;
        if (mid) {
          sm += x;
          nm++;
        } else {
          se += x;
          ne++;
        }
      }
    }
    if (!nm || !ne) return 0;
    const d = sm / nm - se / ne;
    return Math.abs(d) < 0.15 * wOf(o) ? 0 : d < 0 ? -1 : 1;
  };
  const inParens = (l: number): boolean => {
    const x0 = comps.minX[l];
    const x1 = comps.maxX[l];
    const cy = (comps.minY[l] + comps.maxY[l]) / 2;
    const centred = (o: number) => Math.abs((comps.minY[o] + comps.maxY[o]) / 2 - cy) <= 0.5 * textH;
    let pl = -1;
    let pr = W;
    let po = 0;
    let pc = 0;
    near(l, 2, (o) => {
      if (!isParen(o) || !centred(o)) return false;
      if (comps.maxX[o] < x0 && x0 - comps.maxX[o] <= 5 * textH && comps.maxX[o] > pl) {
        pl = comps.maxX[o];
        po = o;
      }
      if (comps.minX[o] > x1 && comps.minX[o] - x1 <= 5 * textH && comps.minX[o] < pr) {
        pr = comps.minX[o];
        pc = o;
      }
      return false;
    });
    if (!po || !pc || pr - pl < 2.2 * textH || pr - pl > 6 * textH || x1 - x0 > 3.5 * textH) return false;
    if (parenDir(po) !== -1 || parenDir(pc) !== 1) return false;
    // A slot is roomy: what is written fills ≤ 60 % of it ("（样本）" in a title fills it).
    let cx0 = x0;
    let cx1 = x1;
    near(l, 2, (o) => {
      if (o !== po && o !== pc && centred(o) && comps.minX[o] > pl && comps.maxX[o] < pr && cls[o] !== INK_CLASS.red) {
        cx0 = Math.min(cx0, comps.minX[o]);
        cx1 = Math.max(cx1, comps.maxX[o]);
      }
      return false;
    });
    if (cx1 - cx0 + 1 > 0.6 * (pr - pl - 1)) return false;
    // An answer slot ends its line (or the sentence: punctuation follows); "(10分)如图" does not.
    const pcx = comps.maxX[pc];
    if (near(l, 2, (o) => cls[o] === INK_CLASS.dark && centred(o) && comps.minX[o] > pcx && comps.minX[o] - pcx <= 1.2 * textH && hOf(o) >= 0.5 * textH)) {
      return false;
    }
    return !near(l, 2, (o) => cls[o] === INK_CLASS.dark && o !== l && !isParen(o) && centred(o) && comps.minX[o] > pl && comps.maxX[o] < pr && !looksHand(o));
  };

  // --- Runs: components on one row with small gaps.
  const parent = new Int32Array(K);
  for (let l = 0; l < K; l++) parent[l] = l;
  const find = (a: number): number => {
    while (parent[a] !== a) {
      parent[a] = parent[parent[a]];
      a = parent[a];
    }
    return a;
  };
  const dk = chars.filter((l) => cls[l] === INK_CLASS.dark).sort((a, b) => comps.minX[a] - comps.minX[b]);
  for (let i = 0; i < dk.length; i++) {
    const a = dk[i];
    for (let j = i + 1; j < dk.length; j++) {
      const b = dk[j];
      const gap = comps.minX[b] - comps.maxX[a];
      if (gap > 4 * textH) break;
      if (gap > 0.7 * Math.max(hOf(a), hOf(b), textH)) continue;
      const ov = Math.min(comps.maxY[a], comps.maxY[b]) - Math.max(comps.minY[a], comps.minY[b]) + 1;
      if (ov < 0.5 * Math.min(hOf(a), hOf(b))) continue;
      // Same lettering: similar heights (punctuation and small marks join anything).
      const hi = Math.max(hOf(a), hOf(b));
      const lo = Math.min(hOf(a), hOf(b));
      if (lo >= 0.6 * textH && hi > 1.3 * lo) continue;
      parent[find(a)] = find(b);
    }
  }
  const runs = new Map<number, number[]>();
  for (const l of dk) {
    const r = find(l);
    (runs.get(r) ?? runs.set(r, []).get(r)!).push(l);
  }
  const mark = new Uint8Array(K);
  // Slots first (per component): printed text never sits on a blank's underline or inside an
  // answer slot; still keep a glyph that is plainly part of a printed row there (≥ 2 neighbours
  // of the same height and top).
  for (const l of dk) {
    const h = hOf(l);
    if (h < 0.5 * textH || wOf(l) < 0.12 * textH) continue;
    const blank = onBlank(l);
    const paren = !blank && inParens(l);
    if (!blank && !paren) continue;
    if (printLike(l) || (paren && handScore(h, wHalf(l), shearOf(l)) < 1)) continue;
    let regular = 0;
    near(l, 2, (o) => {
      if (cls[o] !== INK_CLASS.dark || isParen(o) || o === l) return false;
      const ho = hOf(o);
      const gap = Math.max(comps.minX[o] - comps.maxX[l], comps.minX[l] - comps.maxX[o]);
      if (gap > 1.5 * Math.max(h, ho) || Math.abs(ho - h) > 0.15 * h) return false;
      if (Math.abs(comps.minY[o] - comps.minY[l]) > 0.12 * h || Math.abs(comps.maxY[o] - comps.maxY[l]) > 0.12 * h) return false;
      if (onBlank(o) !== blank) return false;
      regular++;
      return false;
    });
    if (regular < 2 || (blank && handScore(h, wHalf(l), shearOf(l)) >= 1.5)) mark[l] = 1;
  }
  // --- Printed lines: components on one row (gaps ≤ 1.5 em, no rule between them). A line is
  // printed when a good share of its glyphs look like the body print, when its characters share
  // one top and height (a title or heading in a bigger / bolder face), or when it holds a blank
  // (the labels of a form row). Answers in its slots were marked above; nothing else on it is
  // handwriting.
  const lineOf = new Int32Array(K);
  for (let l = 0; l < K; l++) lineOf[l] = l;
  const findL = (a: number): number => {
    while (lineOf[a] !== a) {
      lineOf[a] = lineOf[lineOf[a]];
      a = lineOf[a];
    }
    return a;
  };
  const ruleBetween = (a: number, b: number): boolean => {
    const y = Math.round((Math.max(comps.minY[a], comps.minY[b]) + Math.min(comps.maxY[a], comps.maxY[b])) / 2);
    for (let x = comps.maxX[a] + 1; x < comps.minX[b]; x++) if (rulesV[y * W + x]) return true;
    return false;
  };
  // Bars (一, —, =, −) join the glyphs on either side; they are no characters themselves.
  const lk: number[] = [];
  for (let l = 1; l < K; l++) {
    if (cls[l] !== INK_CLASS.dark || hOf(l) > 4 * textH || wOf(l) > 12 * textH) continue;
    if (isChar[l] || (wOf(l) >= 0.3 * textH && wOf(l) <= 3 * textH && hOf(l) <= 0.3 * textH)) lk.push(l);
  }
  lk.sort((a, b) => comps.minX[a] - comps.minX[b]);
  // A dash / bar long enough to count as a rule (no component then) bridges a wider gap.
  const bridged = (a: number, b: number): boolean => {
    const y0 = Math.max(comps.minY[a], comps.minY[b]);
    const y1 = Math.min(comps.maxY[a], comps.maxY[b]);
    const x0 = comps.maxX[a] + 1;
    const x1 = comps.minX[b];
    for (let y = y0; y <= y1; y++) {
      let k = 0;
      for (let x = x0; x < x1; x++) k += rulesH[y * W + x] === 1 ? 1 : 0;
      if (k >= 0.6 * (x1 - x0)) return true;
    }
    return false;
  };
  for (let i = 0; i < lk.length; i++) {
    const a = lk[i];
    for (let j = i + 1; j < lk.length; j++) {
      const b = lk[j];
      const gap = comps.minX[b] - comps.maxX[a];
      if (gap > 4 * textH) break;
      if (gap > 1.5 * textH && !bridged(a, b)) continue;
      const ca = (comps.minY[a] + comps.maxY[a]) / 2;
      const cb = (comps.minY[b] + comps.maxY[b]) / 2;
      const flat = !isChar[a] || !isChar[b];
      const ov = Math.min(comps.maxY[a], comps.maxY[b]) - Math.max(comps.minY[a], comps.minY[b]) + 1;
      if (flat ? Math.abs(ca - cb) > 0.5 * textH : ov < 0.5 * Math.min(hOf(a), hOf(b))) continue;
      if (findL(a) === findL(b) || ruleBetween(a, b)) continue;
      lineOf[findL(a)] = findL(b);
    }
  }
  const lines = new Map<number, number[]>();
  for (const l of dk) {
    const r = findL(l);
    (lines.get(r) ?? lines.set(r, []).get(r)!).push(l);
  }
  const printedLine = new Uint8Array(K);
  // The text block's left edge (2nd percentile of where the glyphs start).
  const xs0 = dk.map((l) => comps.minX[l]).sort((a, b) => a - b);
  const blockL = xs0[Math.floor(0.02 * (xs0.length - 1))] ?? 0;
  for (const [root, ls] of lines) {
    const tall = ls.filter((l) => hOf(l) >= 0.75 * textH);
    let pl = 0;
    for (const l of tall) if (printLike(l)) pl++;
    let align = -1;
    if (tall.length >= 4) {
      let best = 0;
      for (const a of tall) {
        const tol = Math.max(1, 0.05 * hOf(a));
        let c = 0;
        for (const b of tall) if (Math.abs(comps.minY[b] - comps.minY[a]) <= tol && Math.abs(hOf(b) - hOf(a)) <= tol) c++;
        best = Math.max(best, c);
      }
      align = best / tall.length;
    }
    let y0 = H;
    let y1 = 0;
    let x0 = W;
    let x1 = 0;
    for (const l of ls) {
      y0 = Math.min(y0, comps.minY[l]);
      y1 = Math.max(y1, comps.maxY[l]);
      x0 = Math.min(x0, comps.minX[l]);
      x1 = Math.max(x1, comps.maxX[l]);
    }
    let blank = false;
    for (let g = 0; g < segs.length && !blank; g++) {
      const sg = segs[g];
      blank = lonely[g] && sg.y >= y0 && sg.y <= y1 + 0.6 * textH && sg.x1 >= x0 - 3 * textH && sg.x0 <= x1 + 3 * textH;
    }
    // CJK print centres every glyph in its em box: the glyph centres of a printed line agree to
    // the pixel even where heights differ (a bold title broken into pieces at low resolution).
    let centred = false;
    if (tall.length >= 5) {
      const cs = tall.map((l) => comps.minY[l] + comps.maxY[l]);
      const mc = median(cs);
      const mad = median(cs.map((v) => Math.abs(v - mc))) / 2;
      centred = mad <= 0.015 * median(tall.map(hOf));
    }
    // A title / heading centred on the page: the row (everything beside this line at its height)
    // spans ≥ 30 % of the width, centred to 3 %, and starts indented from the left edge of the
    // text block (a question line with notes in the right margin can be centred too).
    let mid = false;
    if (tall.length >= 3) {
      let rx0 = x0;
      let rx1 = x1;
      for (const o of lk) {
        const ov = Math.min(comps.maxY[o], y1) - Math.max(comps.minY[o], y0) + 1;
        if (ov < 0.5 * Math.min(hOf(o), y1 - y0 + 1)) continue;
        rx0 = Math.min(rx0, comps.minX[o]);
        rx1 = Math.max(rx1, comps.maxX[o]);
      }
      mid =
        rx1 - rx0 >= 0.3 * W &&
        Math.abs((rx0 + rx1) / 2 - W / 2) <= 0.03 * W &&
        rx0 - blockL >= 0.05 * W;
    }
    // Shared top line and height, or shared centres, only count for an upright line: handwriting
    // written evenly can line up as well (at ~110 dpi a pixel is 5 % of a glyph), but it leans.
    let jx = 0;
    let jy = 0;
    let jc = 0;
    for (const l of tall) {
      jx += jxx[l];
      jy += jyy[l];
      jc += jxy[l];
    }
    const upright = (2 * jc) / Math.max(1, jx + jy) < 0.14;
    const printed = (pl >= 2 && pl >= 0.34 * tall.length) || (upright && (align >= 0.6 || centred)) || mid || blank;
    if (printed) printedLine[root] = 1;
  }
  // Runs anywhere else (answer areas, table cells, margins): judged by their look as a whole —
  // they must lean (print is upright; bold or large print is upright too) and be bigger or
  // heavier than the body print, and not share one top line and height like a printed row.
  for (const ls of runs.values()) {
    if (ls.some((l) => printedLine[findL(l)])) continue;
    let maxH = 0;
    let area = 0;
    let swA = 0;
    let jx = 0;
    let jy = 0;
    let jc = 0;
    for (const l of ls) {
      maxH = Math.max(maxH, hOf(l));
      area += comps.area[l];
      swA += wHalf(l) * comps.area[l];
      jx += jxx[l];
      jy += jyy[l];
      jc += jxy[l];
    }
    // (A curve or line of a figure is no lettering.)
    if (area < 0.25 * textH * textH || maxH > 2.2 * bodyH) continue;
    const tall = ls.filter((l) => hOf(l) >= 0.6 * maxH);
    const tallH = median(tall.map(hOf));
    const sw = swA / area;
    const sh = (2 * jc) / Math.max(1, jx + jy);
    let score = handScore(tallH, sw, sh);
    if (tall.length >= 4) {
      // Print glyphs share one top line and height (to the pixel); handwriting jitters.
      const tol = Math.max(1, 0.04 * maxH);
      let best = 0;
      for (const a of tall) {
        let c = 0;
        for (const b of tall) {
          if (Math.abs(comps.minY[b] - comps.minY[a]) <= tol && Math.abs(hOf(b) - hOf(a)) <= tol) c++;
        }
        best = Math.max(best, c);
      }
      const align = best / tall.length;
      if (align >= 0.6) score -= 2;
      else if (align <= 0.4) score += 0.5;
    }
    // The same across the row, past table rules: a printed cell (a bold header) shares centre
    // line and height with the (upright) print in the other cells to the pixel.
    const root = find(ls[0]);
    let matched = 0;
    for (const a of tall) {
      const tol = Math.max(1, 0.04 * hOf(a));
      const ca = comps.minY[a] + comps.maxY[a];
      let c = 0;
      near(a, 2, (o) => {
        if (
          cls[o] === INK_CLASS.dark &&
          find(o) !== root &&
          Math.abs(comps.minY[o] + comps.maxY[o] - ca) <= 2 * tol &&
          Math.abs(hOf(o) - hOf(a)) <= tol &&
          Math.abs(shearOf(o)) <= 0.06
        ) {
          c++;
        }
        return c >= 2;
      });
      if (c >= 2) matched++;
    }
    if (matched >= Math.max(1, 0.5 * tall.length)) score -= 2;
    // Heavy strokes (bold print, a broad pen, or a pen stroke run into a printed label) need more
    // evidence the heavier they are; bold-weight strokes (≥ 1.55 × the body print) are no pen.
    const heavy = sw / textSw;
    if (sh < 0.08 || heavy > 1.55 || score - 4 * Math.max(0, heavy - 1.25) < 2.2) continue;
    for (const l of ls) if (!printLike(l)) mark[l] = 1;
  }
  for (let l = 1; l < K; l++) if (mark[l] && cls[l] === INK_CLASS.dark) cls[l] = INK_CLASS.handwriting;
}

/** Classify every pixel (paper / print / pen / red / pencil / highlighter) — v2 heuristics. */
export function classifyInk(img: RgbaImage): HandwritingAnalysis {
  assertImage(img, "classifyInk");
  const told = native()?.classes(img);
  if (told) return told;
  const a = analyzeInk(img, { pencil: true, blackInk: false });
  return { classes: a.classes, darkness: a.darkness };
}

/** Resample a segmentation plane to W × H (0..255). */
function segPlane(plane: Uint8Array, sw: number, sh: number, W: number, H: number): Uint8Array {
  if (sw === W && sh === H) return plane;
  const up = upsamplePlane(Float32Array.from(plane), sw, sh, W, H);
  const out = new Uint8Array(W * H);
  for (let i = 0; i < out.length; i++) out[i] = up[i];
  return out;
}

/**
 * The vote over strokes (STROKE per pixel of the picture), taken on the network's own picture of
 * the page. `kind`: which pixels of `a` have a colour (`InkColour`); `gray`: the lean of its pencil.
 */
function voteOnPage(a: InkAnalysis, seg: HandwritingSegmentation, W: number, H: number, hand: Uint8Array, kind: Uint8Array, gray: number): Uint8Array {
  const { width: w, height: h } = seg;
  const dark = seg.ink ?? (w === W && h === H ? a.darkness : Uint8Array.from(resamplePlane(a.darkness, W, H, w, h)));
  const print = seg.print ?? seg.handwriting.map((v) => 255 - v);
  // The darkness of the print, by the network alone: it must not depend on the size either.
  const levels = new Uint32Array(256);
  let sum = 0;
  for (let j = 0; j < dark.length; j++) if (print[j] >= 200 && dark[j] >= 40) (levels[dark[j]]++, sum++);
  let level = 200;
  if (sum > 500) for (let v = 0, below = 0; below <= sum / 2; v++) (below += levels[v]), (level = v);
  const ink = clamp(0.09 * level, 9, 20);
  // A spot has the colour of its ink when most of it is coloured.
  const colour = { kind: new Uint8Array(w * h), cb: new Int8Array(w * h), cr: new Int8Array(w * h), dark: new Uint8Array(w * h), lean: new Int16Array(w * h) };
  for (let y = 0, j = 0; y < h; y++) {
    const y0 = Math.floor((y * H) / h);
    const y1 = Math.max(y0 + 1, Math.floor(((y + 1) * H) / h));
    for (let x = 0; x < w; x++, j++) {
      const x0 = Math.floor((x * W) / w);
      const x1 = Math.max(x0 + 1, Math.floor(((x + 1) * W) / w));
      let coloured = 0;
      let plain = 0;
      let pencil = 0;
      let from = -1;
      let cb = 0;
      let cr = 0;
      let d = 0;
      for (let v = y0; v < y1; v++) {
        for (let i = v * W + x0; i < v * W + x1; i++) {
          cb += a.cb[i];
          cr += a.cr[i];
          d += a.darkness[i];
          if (kind[i]) {
            coloured++;
            if (from < 0 || a.darkness[i] > a.darkness[from]) from = i;
          } else if (a.classes[i] !== INK_CLASS.paper) {
            plain++;
            if (a.classes[i] === INK_CLASS.pencil) pencil++;
          }
        }
      }
      const all = (y1 - y0) * (x1 - x0);
      colour.cb[j] = cb / all;
      colour.cr[j] = cr / all;
      colour.dark[j] = d / all;
      if (from >= 0 && coloured >= plain) colour.kind[j] = kind[from];
      else if (2 * pencil > plain) colour.lean[j] = gray;
    }
  }
  const vote = voteStrokes({ width: w, height: h, dark, hand: seg.handwriting, print }, ink, colour);
  // The soft edge of a stroke was paper there, and is ink in a larger picture: it goes with the stroke.
  const wide = vote.slice();
  for (let y = 1; y < h - 1; y++) {
    for (let j = y * w + 1; j < (y + 1) * w - 1; j++) {
      if (vote[j]) continue;
      let best = 0;
      for (const k of [j - 1, j + 1, j - w, j + w, j - w - 1, j - w + 1, j + w - 1, j + w + 1]) {
        if (vote[k] && dark[k] > best) {
          best = dark[k];
          wide[j] = vote[k];
        }
      }
    }
  }
  const out = new Uint8Array(W * H);
  const xm = Int32Array.from({ length: W }, (_, x) => Math.min(w - 1, Math.floor(((x + 0.5) * w) / W)));
  for (let y = 0, i = 0; y < H; y++) {
    const row = Math.min(h - 1, Math.floor(((y + 0.5) * h) / H)) * w;
    for (let x = 0; x < W; x++, i++) if (a.darkness[i] >= ink || (a.darkness[i] >= FAINT && hand[i] >= BOTH)) out[i] = wide[row + xm[x]];
  }
  return out;
}

/** Most that the gray of a pencil says for writing, and how much ink of it is enough to know. */
const PENCIL_LEAN = 110;
const PENCIL_INK = 100 * 100 * 500;

/**
 * Pencil gray is a colour like others: on a page where the network finds most of the ink
 * that the ink analysis calls pencil to be writing, the rest is that pencil too, however neat. On a
 * page where it does not, the gray is print, and says nothing.
 */
function pencilLean({ classes, darkness }: InkAnalysis, hand: Uint8Array, print: Uint8Array, side: number): number {
  let forHand = 0;
  let forPrint = 0;
  for (let i = 0; i < classes.length; i++) {
    if (classes[i] !== INK_CLASS.pencil) continue;
    const e = hand[i] - print[i];
    if (e > 32) forHand += e * darkness[i];
    else if (e < -32) forPrint -= e * darkness[i];
  }
  const share = forHand / Math.max(1, forHand + forPrint);
  const known = Math.min(1, (forHand + forPrint) / (PENCIL_INK * (side / 1600) ** 2));
  return known * clamp(44 * (Math.log((share + 0.02) / (1.02 - share)) + 1.7), 0, PENCIL_LEAN);
}

/**
 * Strokes by the network, colours by the ink analysis: fills `remove` with 1 where writing is, and
 * brings the classes in line (coloured ink that is print after all, a form in brown, becomes
 * `letterhead`). Returns the pixels where writing covers a printed line (RULE).
 */
function decideBySegmentation(a: InkAnalysis, seg: HandwritingSegmentation, W: number, H: number, removeRed: boolean, removeBlack: boolean, remove: Uint8Array): Uint8Array {
  const n = W * H;
  const c = a.classes;
  const hand = segPlane(seg.handwriting, seg.width, seg.height, W, H);
  const print = seg.print ? segPlane(seg.print, seg.width, seg.height, W, H) : hand.map((v) => 255 - v);
  const gr = seg.grading ? segPlane(seg.grading, seg.width, seg.height, W, H) : null;
  // (a signature across a stamp: two inks, two decisions)
  const kind = c.map((k, i) => (k === INK_CLASS.pen ? 1 : k === INK_CLASS.red ? 2 : k === INK_CLASS.letterhead ? (a.seal?.[i] === 1 ? SEAL : PLATE) : 0));
  const vote = voteOnPage(a, seg, W, H, hand, kind, removeBlack ? pencilLean(a, hand, print, Math.max(W, H)) : 0);
  // Lines run on under the pen
  const line = new Uint8Array(n);
  const over = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    if (vote[i] === STROKE.hand || (vote[i] && hand[i] >= BOTH)) over[i] = 1;
    else if (vote[i] === STROKE.print) line[i] = 1;
  }
  const side = Math.max(W, H);
  const rules = coveredRules(line, over, W, H, Math.round(0.028 * side), Math.round(0.045 * side));
  // The pale lines of a notebook are no highlighter: that is ten times as broad. (Now and then a piece
  // of them is dark enough for ink, and they run on under what somebody wrote.)
  const lines = thinLines(c.map((k, i) => (k === INK_CLASS.highlighter || vote[i] ? 1 : 0)), W, H, Math.max(4, 0.003 * side), 0.015 * side);
  const printed = printedPale(c, vote, W, H);
  for (let i = 0; i < n; i++) {
    const k = c[i];
    if (k === INK_CLASS.highlighter) {
      if ((lines[i] || printed[i]) && vote[i] !== STROKE.hand) c[i] = INK_CLASS.letterhead;
      else remove[i] = 1;
      continue;
    }
    const red = gr ? gr[i] >= 128 : k === INK_CLASS.red;
    const stays = (red && !removeRed) || (!red && k !== INK_CLASS.pen && !removeBlack);
    if (vote[i] === STROKE.hand && !stays) {
      if (k !== INK_CLASS.pen && k !== INK_CLASS.red) c[i] = INK_CLASS.handwriting;
      if (rules[i]) c[i] = INK_CLASS.dark;
      else remove[i] = 1;
    } else {
      if (stays) rules[i] = RULE.none;
      if (vote[i] === STROKE.print) c[i] = kind[i] ? INK_CLASS.letterhead : INK_CLASS.dark;
      // (the faint edge of a stroke: free for the mask to grow over)
      else if (removeBlack && (k === INK_CLASS.dark || k === INK_CLASS.pencil) && !vote[i] && hand[i] > print[i]) c[i] = INK_CLASS.paper;
    }
  }
  pencilOrInk(a, W, H);
  return rules;
}

/** Pale coloured strokes that are print to the network (the double lines of a grid): of a highlighter it sees nothing but the letters under it. */
function printedPale(classes: Uint8Array, vote: Uint8Array, W: number, H: number): Uint8Array {
  const pale = classes.map((k) => (k === INK_CLASS.highlighter ? 1 : 0));
  const out = new Uint8Array(W * H);
  if (!pale.includes(1)) return out;
  const { labels, count, area } = labelComponents(pale, W, H, true);
  const print = new Uint32Array(count + 1);
  for (let i = 0; i < labels.length; i++) if (labels[i] && vote[i] === STROKE.print) print[labels[i]]++;
  for (let i = 0; i < labels.length; i++) if (labels[i] && print[labels[i]] > 0.6 * area[labels[i]]) out[i] = 1;
  return out;
}

/** Writing without a colour: pencil where a stroke is clearly lighter than the print, black pen otherwise. */
function pencilOrInk(a: InkAnalysis, W: number, H: number): void {
  const c = a.classes;
  const plain = new Uint8Array(W * H);
  for (let i = 0; i < plain.length; i++) if (c[i] === INK_CLASS.handwriting) plain[i] = 1;
  const { labels, count } = labelComponents(plain, W, H, true);
  const hist = new Uint32Array((count + 1) * 32);
  const area = new Uint32Array(count + 1);
  for (let i = 0; i < labels.length; i++) {
    if (!labels[i]) continue;
    hist[labels[i] * 32 + (a.darkness[i] >> 3)]++;
    area[labels[i]]++;
  }
  const pencil = new Uint8Array(count + 1);
  for (let l = 1; l <= count; l++) {
    let above = 0;
    let v = 31;
    while (v > 0 && above + hist[l * 32 + v] < 0.15 * area[l]) above += hist[l * 32 + v--];
    if (v * 8 + 4 < 0.7 * a.printLevel) pencil[l] = 1;
  }
  for (let i = 0; i < labels.length; i++) if (pencil[labels[i]]) c[i] = INK_CLASS.pencil;
}

interface RemovalPlan {
  remove: Uint8Array;
  classes: Uint8Array;
  darkness: Uint8Array;
  bg: PaperBackground;
  fills: Fills | null;
  hl: HighlighterZones | null;
  printLevel: number;
  /** Printed lines under removed writing (RULE per pixel): drawn on from both sides. */
  rules?: Uint8Array;
}

/** Longest side the classification runs at; larger pages are analysed downscaled. */
const ANALYSIS_MAX_SIDE = 2400;

function planRemoval(img: RgbaImage, opts: HandwritingOptions): RemovalPlan {
  const W = img.width;
  const H = img.height;
  const ds = fastDownscale(img, ANALYSIS_MAX_SIDE);
  if (ds.image === img) return planRemovalAt(img, opts);
  // Analyse the downscaled page, bring mask (bilinear, ≥ 50 %) and classes (nearest) back.
  const sw = ds.image.width;
  const sh = ds.image.height;
  const small = planRemovalAt(ds.image, opts);
  const up = upsamplePlane(Float32Array.from(small.remove), sw, sh, W, H);
  const remove = new Uint8Array(W * H);
  for (let i = 0; i < remove.length; i++) if (up[i] >= 128) remove[i] = 255;
  const classes = new Uint8Array(W * H);
  const darkness = new Uint8Array(W * H);
  const rules = small.rules && new Uint8Array(W * H);
  const xm = new Int32Array(W);
  for (let x = 0; x < W; x++) xm[x] = Math.min(sw - 1, Math.floor(((x + 0.5) * sw) / W));
  for (let y = 0; y < H; y++) {
    const r = Math.min(sh - 1, Math.floor(((y + 0.5) * sh) / H)) * sw;
    for (let x = 0; x < W; x++) {
      classes[y * W + x] = small.classes[r + xm[x]];
      darkness[y * W + x] = small.darkness[r + xm[x]];
      if (rules && small.rules) rules[y * W + x] = small.rules[r + xm[x]];
    }
  }
  const hl = small.hl ? { ...small.hl, fx: small.hl.fx * (sw / W), fy: small.hl.fy * (sh / H) } : null;
  return { remove, classes, darkness, bg: paperOf(img), fills: small.fills, hl, printLevel: small.printLevel, rules };
}

function planRemovalAt(img: RgbaImage, opts: HandwritingOptions): RemovalPlan {
  const W = img.width;
  const H = img.height;
  const n = W * H;
  const removeRed = opts.mode === "all";
  const seg = opts.segmentation;
  let a: InkAnalysis;
  let rules: Uint8Array | undefined;
  const remove = new Uint8Array(n);
  if (seg) {
    const removeBlack = opts.darkStrokes !== "keep";
    a = analyzeInk(img, { pencil: removeBlack, blackInk: false });
    rules = decideBySegmentation(a, seg, W, H, removeRed, removeBlack, remove);
  } else {
    a = analyzeInk(img, {
      pencil: opts.darkStrokes !== "keep",
      blackInk: opts.blackInk === "remove",
    });
    const c = a.classes;
    for (let i = 0; i < n; i++) {
      const k = c[i];
      if (
        k === INK_CLASS.pen ||
        k === INK_CLASS.highlighter ||
        k === INK_CLASS.pencil ||
        k === INK_CLASS.handwriting ||
        (removeRed && k === INK_CLASS.red)
      ) {
        remove[i] = 1;
      }
    }
  }
  // Grow over anti-aliased stroke edges / halos, never into print (or kept red marks).
  const r = Math.max(1, Math.round(Math.min(W, H) / 800));
  const grown = dilateMask(remove, W, H, r);
  const mask = new Uint8Array(n);
  const c = a.classes;
  for (let i = 0; i < n; i++) {
    if (!grown[i]) continue;
    if (remove[i]) {
      mask[i] = 255;
      continue;
    }
    const k = c[i];
    if (k === INK_CLASS.dark || k === INK_CLASS.letterhead || (!removeRed && k === INK_CLASS.red)) continue;
    if (a.darkness[i] > 6 || k !== INK_CLASS.paper) mask[i] = 255;
  }
  if (a.fills) growAlongEdges(mask, img, a, a.fills);
  return { remove: mask, classes: c, darkness: a.darkness, bg: a.bg, fills: a.fills, hl: a.hl, printLevel: a.printLevel, rules };
}

/** Distance from every mix of the two grounds that is still the soft edge between them. */
const MIXED = 14;

/**
 * At the edge of a printed area ink has to be darker than the darker side to count: there a pencil
 * stroke that runs into the head of a table ends too early. What is left of it is no mix of the two
 * colours that meet, and goes with the stroke.
 */
function growAlongEdges(mask: Uint8Array, img: RgbaImage, a: InkAnalysis, fills: Fills): void {
  const { width: W, height: H, data } = img;
  const odd = new Uint8Array(W * H);
  const cells = cellsOf(fills, W, H);
  let any = false;
  forEachBackgroundRow(a.bg, (y, R, G, B) => {
    const row = cells.row(y);
    for (let x = 0, i = y * W; x < W; x++, i++) {
      const own = fills.ground[row + cells.xs[x]];
      const least = fills.least[row + cells.xs[x]];
      if (own === least || mask[i] || a.classes[i] !== INK_CLASS.paper) continue;
      const p = [(data[4 * i] * 255) / Math.max(1, R[x]), (data[4 * i + 1] * 255) / Math.max(1, G[x]), (data[4 * i + 2] * 255) / Math.max(1, B[x])];
      const u = [own & 255, (own >>> 8) & 255, (own >>> 16) & 255];
      const v = [least & 255, (least >>> 8) & 255, (least >>> 16) & 255];
      if (p[0] + 2 * p[1] + p[2] > u[0] + 2 * u[1] + u[2] - 4 * MIXED) continue;
      let along = 0;
      let size = 0;
      for (let c = 0; c < 3; c++) (along += (p[c] - u[c]) * (v[c] - u[c])), (size += (v[c] - u[c]) ** 2);
      const t = clamp(along / Math.max(1, size), 0, 1);
      if (Math.hypot(...p.map((q, c) => q - u[c] - t * (v[c] - u[c]))) < MIXED) continue;
      odd[i] = 1;
      any = true;
    }
  });
  if (!any) return;
  let front: number[] = [];
  for (let i = W; i < mask.length - W; i++) if (mask[i] && (odd[i - 1] || odd[i + 1] || odd[i - W] || odd[i + W])) front.push(i);
  for (let steps = Math.ceil((5 * Math.max(W, H)) / 1200); steps > 0 && front.length; steps--) {
    const next: number[] = [];
    for (const i of front) {
      for (const j of [i - 1, i + 1, i - W, i + W]) {
        if (!odd[j]) continue;
        odd[j] = 0;
        mask[j] = 255;
        next.push(j);
      }
    }
    front = next;
  }
}

/** Separate handwriting from print. "answers_only" keeps red-pen grading marks. */
export function removeHandwriting(
  img: RgbaImage,
  opts: HandwritingOptions,
): { image: RgbaImage; mask: Uint8Array } {
  assertImage(img, "removeHandwriting");
  if (opts?.mode !== "all" && opts?.mode !== "answers_only") fail("removeHandwriting", 'mode must be "all" or "answers_only"');
  const { image, mask } = withoutHandwriting(img, opts, false, "removeHandwriting");
  return { image, mask };
}

/** @internal A page without what somebody wrote on it, and what was found out on the way. */
export interface WithoutStrokes {
  image: RgbaImage;
  /** Asked for: the page with everything on it, only the highlighter off its print. */
  base?: RgbaImage;
  /** 255 = taken off. */
  mask: Uint8Array;
  /** INK_CLASS per pixel. */
  classes: Uint8Array;
  /** Typical darkness of the print. */
  printLevel: number;
  /** Colour of the paper. */
  paper: Rgb;
}

/** @internal `removeHandwriting` and `cleanExamPaper` in one; `fn` is the name for errors. */
export function withoutHandwriting(img: RgbaImage, opts: HandwritingOptions, base: boolean, fn: string): WithoutStrokes {
  const seg = opts.segmentation;
  if (seg && (!(seg.width > 0 && seg.height > 0) || [seg.handwriting, seg.print, seg.grading, seg.ink].some((p) => p && p.length !== seg.width * seg.height))) {
    fail(fn, "segmentation planes do not match their size");
  }
  const done = native()?.strokes(img, opts, base);
  if (done) return done;
  const plan = planRemoval(img, opts);
  return {
    image: withoutStrokes(img, plan),
    base: base ? withoutStrokes(img, { ...plan, remove: new Uint8Array(plan.remove.length) }) : undefined,
    mask: plan.remove,
    classes: plan.classes,
    printLevel: plan.printLevel,
    paper: plan.bg.level,
  };
}

/** Paper colour around every spot of the page, from pixels that nothing was written or printed on (cells of CELL pixels; on a printed area without its colour). */
const CELL = 4;

function clearPaper(img: RgbaImage, plan: RemovalPlan): { sums: Float32Array[]; gw: number; gh: number } {
  const { width: W, height: H, data } = img;
  const gw = Math.ceil(W / CELL);
  const gh = Math.ceil(H / CELL);
  const sums = [0, 1, 2, 3].map(() => new Float32Array(gw * gh));
  const taken = new Uint8Array(gw * gh);
  for (let y = 0, i = 0; y < H; y++) {
    const row = Math.floor(y / CELL) * gw;
    for (let x = 0; x < W; x++, i++) if (plan.remove[i] || plan.classes[i] !== INK_CLASS.paper) taken[row + Math.floor(x / CELL)] = 1;
  }
  const ground = new Float32Array(3).fill(1);
  for (let y = 0; y < H; y++) {
    const row = Math.floor(y / CELL) * gw;
    for (let x = 0; x < W; x++) {
      const c = row + Math.floor(x / CELL);
      if (taken[c]) continue;
      const p = (y * W + x) * 4;
      if (plan.fills) groundAt(plan.fills, x, y, W, H, ground);
      // (a dark ground says little about the light on the page)
      if (Math.min(ground[0], ground[1], ground[2]) < 0.5) continue;
      sums[0][c] += data[p] / ground[0];
      sums[1][c] += data[p + 1] / ground[1];
      sums[2][c] += data[p + 2] / ground[2];
      sums[3][c]++;
    }
  }
  const r = Math.max(2, Math.round(Math.max(W, H) / 800));
  return { sums: sums.map((v) => boxBlur(boxBlur(v, gw, gh, r), gw, gh, r)), gw, gh };
}

/** Printed lines where a stroke crossed them: in the colour they have on both sides of it. */
function drawRulesOn(out: Uint8ClampedArray, rules: Uint8Array, plan: RemovalPlan, W: number, H: number): void {
  const colour = [0, 0, 0, 0, 0, 0];
  /** Mean colour of the line in the few pixels before (after) a gap. */
  const look = (from: number, step: number, room: number, at: number): boolean => {
    let n = 0;
    colour[at] = colour[at + 1] = colour[at + 2] = 0;
    for (let k = 0, i = from; k < Math.min(room, 9) && n < 5; k++, i += step) {
      if (rules[i] || plan.remove[i] || plan.classes[i] === INK_CLASS.paper) continue;
      for (let c = 0; c < 3; c++) colour[at + c] += out[i * 4 + c];
      n++;
    }
    for (let c = 0; c < 3 && n; c++) colour[at + c] /= n;
    return n > 0;
  };
  const walk = (outer: number, inner: number, first: number, step: number, value: number): void => {
    for (let o = 0; o < outer; o++) {
      for (let k = 0; k < inner; k++) {
        if (rules[o * first + k * step] !== value) continue;
        let e = k;
        while (e < inner && rules[o * first + e * step] === value) e++;
        const before = look(o * first + (k - 1) * step, -step, k, 0);
        const after = look(o * first + e * step, step, inner - e, 3);
        for (let t = k; t < e && (before || after); t++) {
          const u = !before ? 1 : !after ? 0 : (t - k + 1) / (e - k + 1);
          for (let c = 0; c < 3; c++) out[(o * first + t * step) * 4 + c] = colour[c] * (1 - u) + colour[3 + c] * u;
        }
        k = e;
      }
    }
  };
  walk(H, W, W, 1, RULE.alongX);
  walk(W, H, 1, W, RULE.alongY);
}

/** The page without the strokes to remove: paper as it is right around them, highlighter divided out of the print. */
function withoutStrokes(img: RgbaImage, plan: RemovalPlan): RgbaImage {
  const { width: W, height: H } = img;
  const { remove, hl } = plan;
  const out = new Uint8ClampedArray(img.data);
  if (!hl && !remove.includes(255)) return { width: W, height: H, data: out };
  if (plan.rules) drawRulesOn(out, plan.rules, plan, W, H);
  const { sums, gw, gh } = clearPaper(img, plan);
  const ground = new Float32Array(3).fill(1);
  forEachBackgroundRow(plan.bg, (y, R, G, B) => {
    const far = [R, G, B];
    const fy = clamp((y + 0.5) / CELL - 0.5, 0, gh - 1);
    const y0 = Math.min(gh - 1, Math.floor(fy));
    const y1 = Math.min(gh - 1, y0 + 1);
    for (let x = 0, i = y * W; x < W; x++, i++) {
      const p = i * 4;
      if (remove[i]) {
        const fx = clamp((x + 0.5) / CELL - 0.5, 0, gw - 1);
        const x0 = Math.min(gw - 1, Math.floor(fx));
        const x1 = Math.min(gw - 1, x0 + 1);
        const u = fx - x0;
        const v = fy - y0;
        const at = (s: Float32Array) => (s[y0 * gw + x0] * (1 - u) + s[y0 * gw + x1] * u) * (1 - v) + (s[y1 * gw + x0] * (1 - u) + s[y1 * gw + x1] * u) * v;
        // Where nothing is free nearby the paper of the whole area has to do.
        const n = at(sums[3]);
        const near = clamp(n, 0, 0.5) * 2;
        if (plan.fills) groundAt(plan.fills, x, y, W, H, ground);
        for (let c = 0; c < 3; c++) out[p + c] = (near ? (at(sums[c]) / n) * near + far[c][x] * (1 - near) : far[c][x]) * ground[c];
      } else if (hl) {
        const z = zoneAt(hl, x, y);
        if (z) {
          out[p] = (out[p] * 255) / hl.r[z];
          out[p + 1] = (out[p + 1] * 255) / hl.g[z];
          out[p + 2] = (out[p + 2] * 255) / hl.b[z];
        }
      }
    }
  });
  return { width: W, height: H, data: out };
}

// ---------------------------------------------------------------------------------------------
// Touch-ups by hand
// ---------------------------------------------------------------------------------------------

export interface BrushStroke {
  points: Point[];
  radius: number;
  /** erase = force-clean these pixels; restore = bring the original back. */
  action: "erase" | "restore";
}

/**
 * Apply manual brush strokes (補擦 / 還原) on top of the cleaned page. Erase paints the local
 * paper color (estimated from the original), restore copies original pixels back. Brush edges
 * are anti-aliased. Pass `opts.mask` (from removeHandwriting) to keep it in sync (in place).
 */
export function applyBrush(
  original: RgbaImage,
  cleaned: RgbaImage,
  strokes: BrushStroke[],
  opts: { mask?: Uint8Array; paperColor?: Rgb } = {},
): RgbaImage {
  assertImage(original, "applyBrush(original)");
  assertImage(cleaned, "applyBrush(cleaned)");
  if (original.width !== cleaned.width || original.height !== cleaned.height) {
    fail("applyBrush", "original and cleaned must have the same size");
  }
  const done = native()?.brushed(original, cleaned, strokes, opts);
  if (done) return done;
  const W = original.width;
  const H = original.height;
  const out = new Uint8ClampedArray(cleaned.data);
  const so = original.data;
  const needBg = !opts.paperColor && strokes.some((s) => s.action === "erase");
  const bg = needBg ? paperOf(original) : null;
  const tmp = new Float32Array(3);
  for (const stroke of strokes) {
    const pts = stroke.points;
    if (!pts.length || !(stroke.radius > 0)) continue;
    const rad = stroke.radius;
    let x0 = Infinity;
    let y0 = Infinity;
    let x1 = -Infinity;
    let y1 = -Infinity;
    for (const p of pts) {
      x0 = Math.min(x0, p.x);
      y0 = Math.min(y0, p.y);
      x1 = Math.max(x1, p.x);
      y1 = Math.max(y1, p.y);
    }
    const bx0 = Math.max(0, Math.floor(x0 - rad - 1));
    const by0 = Math.max(0, Math.floor(y0 - rad - 1));
    const bx1 = Math.min(W, Math.ceil(x1 + rad + 1));
    const by1 = Math.min(H, Math.ceil(y1 + rad + 1));
    if (bx1 <= bx0 || by1 <= by0) continue;
    const bw = bx1 - bx0;
    const cov = new Float32Array(bw * (by1 - by0));
    const segs = pts.length === 1 ? [[pts[0], pts[0]]] : pts.slice(1).map((p, k) => [pts[k], p]);
    for (const [a, b] of segs) {
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const len2 = dx * dx + dy * dy;
      const sx0 = Math.max(bx0, Math.floor(Math.min(a.x, b.x) - rad - 1));
      const sx1 = Math.min(bx1, Math.ceil(Math.max(a.x, b.x) + rad + 1));
      const sy0 = Math.max(by0, Math.floor(Math.min(a.y, b.y) - rad - 1));
      const sy1 = Math.min(by1, Math.ceil(Math.max(a.y, b.y) + rad + 1));
      for (let y = sy0; y < sy1; y++) {
        for (let x = sx0; x < sx1; x++) {
          const k = (y - by0) * bw + (x - bx0);
          if (cov[k] >= 1) continue;
          const px = x + 0.5;
          const py = y + 0.5;
          let t = len2 > 0 ? ((px - a.x) * dx + (py - a.y) * dy) / len2 : 0;
          t = t < 0 ? 0 : t > 1 ? 1 : t;
          const dist = Math.hypot(px - a.x - t * dx, py - a.y - t * dy);
          const c = rad + 0.5 - dist;
          if (c <= 0) continue;
          const v = c >= 1 ? 1 : c;
          if (v > cov[k]) cov[k] = v;
        }
      }
    }
    for (let y = by0; y < by1; y++) {
      for (let x = bx0; x < bx1; x++) {
        const c = cov[(y - by0) * bw + (x - bx0)];
        if (c <= 0) continue;
        const i = y * W + x;
        const p = i * 4;
        if (stroke.action === "restore") {
          out[p] = out[p] + (so[p] - out[p]) * c;
          out[p + 1] = out[p + 1] + (so[p + 1] - out[p + 1]) * c;
          out[p + 2] = out[p + 2] + (so[p + 2] - out[p + 2]) * c;
          out[p + 3] = out[p + 3] + (so[p + 3] - out[p + 3]) * c;
          if (opts.mask && c >= 0.5) opts.mask[i] = 0;
        } else {
          if (opts.paperColor) {
            tmp[0] = opts.paperColor[0];
            tmp[1] = opts.paperColor[1];
            tmp[2] = opts.paperColor[2];
          } else if (bg) sampleBackground(bg, x, y, tmp);
          out[p] = out[p] + (tmp[0] - out[p]) * c;
          out[p + 1] = out[p + 1] + (tmp[1] - out[p + 1]) * c;
          out[p + 2] = out[p + 2] + (tmp[2] - out[p + 2]) * c;
          if (opts.mask && c >= 0.5) opts.mask[i] = 255;
        }
      }
    }
  }
  return { width: W, height: H, data: out };
}
