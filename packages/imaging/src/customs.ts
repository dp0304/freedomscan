/**
 * Customs & travel (海关 / 出入境): locate the machine-readable zone of passports, ID cards and
 * visas without OCR (so the page can be auto-rotated and cropped before an injected OCR reads it),
 * and clean multi-part carbon forms (报关单 / declaration copies on coloured paper).
 */
import type { Point, Quad, Rect, RgbaImage } from "./types.ts";
import { estimatePaperBackground, forEachBackgroundRow } from "./internal/background.ts";
import { dilateMask, openMask } from "./internal/binmorph.ts";
import { labelComponents } from "./internal/components.ts";
import { native } from "./internal/native.ts";
import { fastDownscale } from "./internal/resample.ts";
import { tan as tangent } from "./internal/trig.ts";
import { assertImage, clamp, fail, median } from "./internal/util.ts";

// ---------------------------------------------------------------------------------------------
// MRZ
// ---------------------------------------------------------------------------------------------

export type MrzFormat = "TD1" | "TD2" | "TD3";

export interface MrzLocation {
  /**
   * The zone with a margin, in input pixels (axis-aligned in the input): the characters plus one
   * character pitch left and right and 0.4 character heights above and below (and, when skewed,
   * the tilt). Meant for cropping / highlighting the MRZ — not a document edge: for the passport
   * data page use `passportDataPageQuad`.
   */
  box: Rect;
  /** Tight box of the MRZ characters (ink of the first to last character, top to bottom line). */
  chars: Rect;
  /** One box per text line, top to bottom as the document is read (± ½ pitch, ± 0.15 height). */
  lines: Rect[];
  /** By line count × characters per line: 3 × 30 TD1 (ID cards), 2 × 36 TD2 / MRV-B, 2 × 44 TD3 / MRV-A. */
  format: MrzFormat | null;
  charsPerLine: number;
  /** Character pitch and height in input pixels. */
  pitch: number;
  charHeight: number;
  /** Clockwise rotation that makes the document upright (apply with `rotate(img, …)`). */
  rotation: 0 | 90 | 180 | 270;
  /**
   * Residual tilt of the MRZ lines in degrees after `rotation` (positive = clockwise, lines
   * descending to the right); ±8° is searched when the straight analysis finds nothing.
   */
  skew: number;
  /** Shorthand: rotation === 180. */
  upsideDown: boolean;
  /** 0..1. */
  confidence: number;
}

interface LineInfo {
  y0: number;
  y1: number;
  x0: number;
  x1: number;
  pitch: number;
  periodicity: number;
  chars: number;
  /** Ink mass per character cell, left to right. */
  cells: Float64Array;
  /**
   * Per cell: vertical ink spread of its right third minus its left third (in rows). A '<' filler
   * opens to the right (positive); upside down it becomes '>' (negative).
   */
  chevron: Float64Array;
}

const FORMATS: { format: MrzFormat; lines: number; chars: number }[] = [
  { format: "TD1", lines: 3, chars: 30 },
  { format: "TD2", lines: 2, chars: 36 },
  { format: "TD3", lines: 2, chars: 44 },
];

/** Darkness (paper-relative, 0..255) of a downscaled copy. */
function darknessOf(img: RgbaImage): Uint8Array {
  const W = img.width;
  const n = W * img.height;
  const out = new Uint8Array(n);
  const bg = estimatePaperBackground(img);
  const d = img.data;
  forEachBackgroundRow(bg, (y, R, G, B) => {
    for (let x = 0, i = y * W, p = i * 4; x < W; x++, i++, p += 4) {
      const r = Math.min(255, (d[p] * 255) / Math.max(1, R[x]));
      const g = Math.min(255, (d[p + 1] * 255) / Math.max(1, G[x]));
      const b = Math.min(255, (d[p + 2] * 255) / Math.max(1, B[x]));
      out[i] = 255 - (0.299 * r + 0.587 * g + 0.114 * b);
    }
  });
  return out;
}

/** Transpose-rotate a plane 90° clockwise. */
function rotPlane(src: Uint8Array, W: number, H: number): Uint8Array {
  const out = new Uint8Array(W * H);
  // out is H wide, W tall: out(x', y') = src(x = y', y = H − 1 − x')
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) out[x * H + (H - 1 - y)] = src[y * W + x];
  return out;
}

/**
 * Dominant text-line tilt (degrees, positive = descending to the right) by projection profiles:
 * maximise the sum of squared differences of adjacent row bins of the sheared ink (Postl).
 */
function estimateSkew(ink: Uint8Array, W: number, H: number, maxDeg: number): number {
  let count = 0;
  for (let i = 0; i < ink.length; i++) count += ink[i];
  if (count < 200) return 0;
  const step = Math.max(1, Math.ceil(count / 80000));
  const cap = Math.ceil(count / step) + 1;
  const xs = new Float32Array(cap);
  const ys = new Float32Array(cap);
  let k = 0;
  let c = 0;
  for (let y = 0; y < H; y++) {
    for (let x = 0, i = y * W; x < W; x++, i++) {
      if (!ink[i]) continue;
      if (c++ % step === 0 && k < cap) {
        xs[k] = x - W / 2;
        ys[k] = y;
        k++;
      }
    }
  }
  const off = Math.ceil((tangent((maxDeg * Math.PI) / 180) * W) / 2) + 2;
  const bins = new Float64Array(H + 2 * off + 1);
  const score = (deg: number): number => {
    const t = tangent((deg * Math.PI) / 180);
    bins.fill(0);
    for (let j = 0; j < k; j++) bins[(ys[j] - xs[j] * t + off) | 0]++;
    let s = 0;
    for (let i = 1; i < bins.length; i++) {
      const d = bins[i] - bins[i - 1];
      s += d * d;
    }
    return s;
  };
  let best = 0;
  let bestS = -1;
  for (let deg = -maxDeg; deg <= maxDeg + 1e-9; deg += 0.25) {
    const v = score(deg);
    if (v > bestS) {
      bestS = v;
      best = deg;
    }
  }
  const coarse = best;
  for (let deg = coarse - 0.2; deg <= coarse + 0.2 + 1e-9; deg += 0.05) {
    const v = score(deg);
    if (v > bestS) {
      bestS = v;
      best = deg;
    }
  }
  return best;
}

/** Shift each column so lines tilted by `tan` become horizontal; `off` rows of padding each side. */
function shearPlane(src: Uint8Array, W: number, H: number, tan: number): { plane: Uint8Array; height: number; off: number } {
  const off = Math.ceil((Math.abs(tan) * W) / 2) + 1;
  const H2 = H + 2 * off;
  const out = new Uint8Array(W * H2);
  for (let x = 0; x < W; x++) {
    const d = off - Math.round((x - W / 2) * tan);
    for (let y = 0; y < H; y++) out[(y + d) * W + x] = src[y * W + x];
  }
  return { plane: out, height: H2, off };
}

function analyseLines(ink: Uint8Array, W: number, H: number): LineInfo[] {
  // Ink per row, counting only horizontal runs (gaps < 5 % of the width) at least 12 % of the width
  // long: page edges, cover borders and other vertical structure beside the zone would otherwise
  // join the MRZ lines into one tall block.
  const rowCount = new Int32Array(H);
  const minSpan = Math.max(60, Math.round(0.12 * W));
  const maxGapX = Math.max(8, Math.round(0.05 * W));
  for (let y = 0; y < H; y++) {
    let c = 0;
    let start = -1;
    let last = -1;
    let cnt = 0;
    for (let x = 0, i = y * W; x < W; x++, i++) {
      if (!ink[i]) continue;
      if (start < 0 || x - last > maxGapX) {
        if (start >= 0 && last - start + 1 >= minSpan) c += cnt;
        start = x;
        cnt = 0;
      }
      last = x;
      cnt++;
    }
    if (start >= 0 && last - start + 1 >= minSpan) c += cnt;
    rowCount[y] = c;
  }
  const minRow = Math.max(3, Math.round(0.01 * W));
  const runs: [number, number][] = [];
  let s = -1;
  let gapRows = 0;
  for (let y = 0; y <= H; y++) {
    const on = y < H && rowCount[y] >= minRow;
    if (on) {
      if (s < 0) s = y;
      gapRows = 0;
    } else if (s >= 0) {
      gapRows++;
      if (gapRows > 1 || y === H) {
        runs.push([s, y - gapRows]);
        s = -1;
        gapRows = 0;
      }
    }
  }
  const lines: LineInfo[] = [];
  for (const [y0, y1] of runs) {
    const h = y1 - y0 + 1;
    if (h < 5 || h > H / 4) continue;
    const prof = new Float64Array(W);
    let total = 0;
    for (let y = y0; y <= y1; y++) {
      for (let x = 0, i = y * W; x < W; x++, i++) prof[x] += ink[i];
    }
    // MRZ lines have no spaces: keep the heaviest run of columns without a gap ≥ 0.9 h (drops
    // document edges, stray marks and other print beside the zone).
    const maxGap = Math.max(4, Math.round(0.9 * h));
    let segA = 0;
    let segB = -1;
    let segMass = 0;
    for (let x = 0; x < W; ) {
      if (prof[x] === 0) {
        x++;
        continue;
      }
      let a = x;
      let b = x;
      let m = 0;
      let gap = 0;
      for (; x < W; x++) {
        if (prof[x] > 0) {
          b = x;
          m += prof[x];
          gap = 0;
        } else if (++gap >= maxGap) break;
      }
      if (m > segMass) {
        segMass = m;
        segA = a;
        segB = b;
      }
    }
    for (let x = segA; x <= segB; x++) total += prof[x];
    if (total < 10) continue;
    // Extent: 0.3 % / 99.7 % of the ink mass (ignores specks).
    let acc = 0;
    let x0 = segA;
    let x1 = segB;
    for (let x = segA; x <= segB; x++) {
      acc += prof[x];
      if (acc >= 0.003 * total) {
        x0 = x;
        break;
      }
    }
    acc = 0;
    for (let x = segB; x >= segA; x--) {
      acc += prof[x];
      if (acc >= 0.003 * total) {
        x1 = x;
        break;
      }
    }
    if (x1 - x0 < 0.12 * W || x1 - x0 < 60) continue;
    // Pitch: autocorrelation peak of the column profile over lags 0.45 h … 1.6 h.
    let mean = 0;
    for (let x = x0; x <= x1; x++) mean += prof[x];
    mean /= x1 - x0 + 1;
    let v0 = 0;
    for (let x = x0; x <= x1; x++) v0 += (prof[x] - mean) ** 2;
    if (v0 <= 0) continue;
    let bestLag = 0;
    let best = -1;
    const lo = Math.max(3, Math.floor(0.45 * h));
    const hi = Math.min(Math.floor((x1 - x0) / 8), Math.ceil(1.6 * h));
    for (let lag = lo; lag <= hi; lag++) {
      let c = 0;
      for (let x = x0; x + lag <= x1; x++) c += (prof[x] - mean) * (prof[x + lag] - mean);
      c /= v0;
      if (c > best) {
        best = c;
        bestLag = lag;
      }
    }
    if (bestLag <= 0) continue;
    const at = (lag: number) => {
      let c = 0;
      for (let x = x0; x + lag <= x1; x++) c += (prof[x] - mean) * (prof[x + lag] - mean);
      return c / v0;
    };
    // Prefer the fundamental: a strong peak at lag / 2 or lag / 3 means the best lag is a multiple.
    for (const div of [3, 2]) {
      const f = bestLag / div;
      if (f < 3) continue;
      // Every multiple k·f (k < div) must be a strong peak too.
      let ok = true;
      let v1 = 0;
      for (let k = 1; k < div && ok; k++) {
        const c = Math.round(k * f);
        const v = Math.max(at(c - 1), at(c), at(c + 1));
        if (v < 0.6 * best) ok = false;
        if (k === 1) v1 = v;
      }
      if (ok) {
        const c = Math.round(f);
        bestLag = [c - 1, c, c + 1].reduce((a, b) => (at(b) > at(a) ? b : a));
        best = v1;
        break;
      }
    }
    // Sub-pixel pitch: parabolic interpolation around the peak.
    const cm = at(bestLag - 1);
    const cp = at(bestLag + 1);
    const den = cm - 2 * best + cp;
    const off = den < 0 ? (0.5 * (cm - cp)) / den : 0;
    let pitch = bestLag + (Math.abs(off) <= 0.5 ? off : 0);
    // Refine on a long lag (m pitches, a third of the line): the error shrinks by m, so the cell
    // grid does not drift across 30–44 characters.
    const m = Math.floor((x1 - x0) / (3 * pitch));
    if (m >= 3) {
      const c = Math.round(m * pitch);
      const r = Math.ceil(0.3 * pitch);
      let bl = c;
      let bv = -Infinity;
      for (let lag = c - r; lag <= c + r; lag++) {
        const v = at(lag);
        if (v > bv) {
          bv = v;
          bl = lag;
        }
      }
      const vm = at(bl - 1);
      const vp = at(bl + 1);
      const dd = vm - 2 * bv + vp;
      const o = dd < 0 ? (0.5 * (vm - vp)) / dd : 0;
      const p2 = (bl + (Math.abs(o) <= 0.5 ? o : 0)) / m;
      if (Math.abs(p2 - pitch) < 0.05 * pitch) pitch = p2;
    }
    const chars = Math.round((x1 - x0 + 1) / pitch + 0.2);
    const nc = Math.max(1, chars);
    // Cell phase: put the cell boundaries in the gaps between characters (least ink).
    let g0 = x0;
    let bestB = Infinity;
    const np = Math.max(1, Math.round(pitch));
    for (let ph = 1; ph <= np; ph++) {
      let b = 0;
      for (let xb = x0 - pitch + ph; xb <= x1; xb += pitch) {
        const xi = Math.round(xb);
        if (xi >= x0 && xi <= x1) b += prof[xi];
      }
      if (b < bestB) {
        bestB = b;
        g0 = x0 - pitch + ph;
      }
    }
    const cells = new Float64Array(nc);
    for (let x = x0; x <= x1; x++) {
      const k = Math.min(nc - 1, Math.max(0, Math.floor((x - g0) / pitch)));
      cells[k] += prof[x];
    }
    // Chevron cue: vertical spread (std of the ink rows) of the right third minus the left third
    // of each cell — independent of where the glyph sits in the line.
    const mom = new Float64Array(nc * 6); // per cell: n, Σy, Σy² for the left then right third
    for (let y = y0; y <= y1; y++) {
      const yy = y - y0;
      for (let x = x0, i = y * W + x0; x <= x1; x++, i++) {
        if (!ink[i]) continue;
        const u = (x - g0) / pitch;
        const k = Math.min(nc - 1, Math.max(0, Math.floor(u)));
        const f = u - k;
        const o = f < 0.36 ? k * 6 : f > 0.64 ? k * 6 + 3 : -1;
        if (o < 0) continue;
        mom[o]++;
        mom[o + 1] += yy;
        mom[o + 2] += yy * yy;
      }
    }
    const chevron = new Float64Array(nc);
    const sd = (o: number) => Math.sqrt(Math.max(0, mom[o + 2] / mom[o] - (mom[o + 1] / mom[o]) ** 2));
    for (let k = 0; k < nc; k++) {
      if (mom[k * 6] >= 2 && mom[k * 6 + 3] >= 2) chevron[k] = sd(k * 6 + 3) - sd(k * 6);
    }
    lines.push({ y0, y1, x0, x1, pitch, periodicity: best, chars, cells, chevron });
  }
  return lines;
}

interface ZoneHit {
  lines: LineInfo[];
  format: MrzFormat | null;
  chars: number;
  score: number;
  flipped: boolean;
}

function findZone(lines: LineInfo[], H: number): ZoneHit | null {
  let bestHit: ZoneHit | null = null;
  for (let i = 0; i < lines.length; i++) {
    for (const nl of [3, 2]) {
      if (i + nl > lines.length) continue;
      const g = lines.slice(i, i + nl);
      const h0 = g[0].y1 - g[0].y0 + 1;
      const p0 = g[0].pitch;
      let ok = true;
      for (let k = 0; k < nl && ok; k++) {
        const L = g[k];
        const h = L.y1 - L.y0 + 1;
        if (L.periodicity < 0.15 || Math.abs(h - h0) > 0.35 * h0 + 1 || Math.abs(L.pitch - p0) > 0.08 * p0 + 0.3) ok = false;
        // Same start and end (fixed-length lines), pitch / height of a monospace font.
        if (Math.abs(L.x0 - g[0].x0) > 1.6 * p0 + 2 || Math.abs(L.x1 - g[0].x1) > 1.6 * p0 + 2) ok = false;
        if (L.pitch < 0.55 * h || L.pitch > 1.6 * h) ok = false;
        // No spaces: every character cell has ink ('<' fillers included).
        const m = median(Array.from(L.cells));
        let empty = 0;
        for (let c = 0; c < L.cells.length; c++) if (L.cells[c] < 0.08 * m) empty++;
        if (empty > 2) ok = false;
        if (k > 0 && L.y0 - g[k - 1].y1 > 2.2 * h0) ok = false;
      }
      if (!ok) continue;
      const chars = median(g.map((L) => L.chars));
      let format: MrzFormat | null = null;
      let fit = 0;
      for (const f of FORMATS) {
        if (f.lines !== nl) continue;
        const dc = Math.abs(chars - f.chars);
        if (dc <= 2) {
          format = f.format;
          fit = 1 - dc / 3;
        }
      }
      if (!format && chars < 26) continue;
      // Signature of an MRZ: a run of ≥ 3 '<' fillers — consecutive identical (±10 % ink),
      // clearly chevron-shaped cells, lighter than the line's other characters. The runs also
      // give the orientation: '<' opens to the right ('>' when upside down) and the fillers pad
      // the right end of the fields.
      let chevRun = 0;
      let vote = 0;
      for (const L of g) {
        const hL = L.y1 - L.y0 + 1;
        const nc = L.cells.length;
        const sg = (k: number) => {
          const v = L.chevron[k] / hL;
          return v >= 0.08 ? 1 : v <= -0.08 ? -1 : 0;
        };
        let best: { a: number; b: number; sign: number } | null = null;
        for (let a = 0; a < nc; a++) {
          const s0 = sg(a);
          if (!s0) continue;
          let b = a;
          let sum = L.cells[a];
          while (b + 1 < nc && sg(b + 1) === s0) {
            const m = sum / (b - a + 1);
            if (Math.abs(L.cells[b + 1] - m) > 0.1 * m) break;
            b++;
            sum += L.cells[b];
          }
          const len = b - a + 1;
          if (len < 3 || (best && len <= best.b - best.a + 1)) continue;
          const others: number[] = [];
          for (let k = 0; k < nc; k++) if (k < a || k > b) others.push(L.cells[k]);
          if (others.length >= 3 && sum / len > 0.8 * median(others)) continue;
          best = { a, b, sign: s0 };
        }
        if (!best) continue;
        const len = best.b - best.a + 1;
        chevRun = Math.max(chevRun, len);
        const centre = (best.a + best.b) / 2 - (nc - 1) / 2;
        vote += len * (2 * best.sign + Math.sign(centre));
      }
      if (chevRun < 3) continue;
      const per = g.reduce((s, L) => s + L.periodicity, 0) / nl;
      const flipped = vote !== 0 ? vote < 0 : g[0].y0 < H / 2;
      const score = (format ? 2 : 0) + fit + per + nl * 0.2;
      if (!bestHit || score > bestHit.score) bestHit = { lines: g, format, chars, score, flipped };
    }
  }
  return bestHit;
}

/**
 * Find the machine-readable zone (MRZ) of a passport / ID card / visa image — layout only, no OCR:
 * 2–3 long text lines with one uniform character pitch (column-profile autocorrelation, refined
 * on a long lag), no spaces, identical extents and spacing, and a run of '<' fillers (identical,
 * light, chevron-shaped cells). 30 / 36 / 44 characters per line give TD1 / TD2 / TD3. The way
 * the chevrons open and where the fillers sit give the reading direction; a page turned a
 * quarter is analysed rotated, a tilted one (≤ 8°) deskewed by projection profiles first.
 * Returns null when nothing MRZ-like is found. Works on whole photos; best when the document is
 * at least ~30 % of the frame width (MRZ characters ≥ ~12 px at the 1400 px analysis size).
 */
export function findMrz(img: RgbaImage): MrzLocation | null {
  assertImage(img, "findMrz");
  const told = native()?.zone(img);
  const zone = told ? told.found : zoneOf(img);
  if (!zone) return null;
  const { turns, slope, ...of } = zone;
  const skew = Math.round(((Math.atan(slope) * 180) / Math.PI) * 10) / 10;
  return { ...of, rotation: ([0, 90, 180, 270] as const)[turns], skew, upsideDown: turns === 2 };
}

/** @internal What `findMrz` tells, but for the way its lines run: `slope` once the document has been turned clockwise by so many quarters (`turns`). */
export type Zone = Omit<MrzLocation, "rotation" | "skew" | "upsideDown"> & { turns: number; slope: number };

function zoneOf(img: RgbaImage): Zone | null {
  const ds = fastDownscale(img, 1400);
  const small = ds.image;
  const W = small.width;
  const H = small.height;
  const dark = darknessOf(small);
  // Ink threshold from the darkness distribution (MRZ print is dark and crisp).
  const hist = new Float64Array(256);
  for (let i = 0; i < dark.length; i++) hist[dark[i]]++;
  let acc = 0;
  let p995 = 255;
  for (let v = 255; v >= 0; v--) {
    acc += hist[v];
    if (acc >= 0.005 * dark.length) {
      p995 = v;
      break;
    }
  }
  const t = clamp(Math.round(0.4 * p995), 40, 110);
  const thick = new Uint8Array(dark.length);
  for (let i = 0; i < dark.length; i++) thick[i] = dark[i] >= t ? 1 : 0;
  // Strokes only: drop solid dark areas (photo, table / background around the document).
  const blobs = openMask(thick, W, H, Math.max(2, Math.round(Math.max(W, H) / 400)));
  const ink = new Uint8Array(dark.length);
  for (let i = 0; i < dark.length; i++) ink[i] = thick[i] && !blobs[i] ? 1 : 0;

  // Straight first; when no MRZ format is found, deskew (projection-profile search) and retry;
  // then the same with the page turned a quarter.
  let found: { hit: ZoneHit; quarter: boolean; tan: number; off: number; w: number } | null = null;
  const attempt = (plane: Uint8Array, w: number, h: number, quarter: boolean): boolean => {
    const consider = (hit: ZoneHit | null, tan: number, off: number) => {
      if (hit && (!found || hit.score > found.hit.score)) found = { hit, quarter, tan, off, w };
    };
    const straight = findZone(analyseLines(plane, w, h), h);
    consider(straight, 0, 0);
    if (straight && straight.format) return true;
    const deg = estimateSkew(plane, w, h, 8);
    if (Math.abs(deg) < 0.2) return false;
    const tan = tangent((deg * Math.PI) / 180);
    const sh = shearPlane(plane, w, h, tan);
    const hit = findZone(analyseLines(sh.plane, w, sh.height), sh.height);
    consider(hit, tan, sh.off);
    return !!hit && !!hit.format;
  };
  if (!attempt(ink, W, H, false)) attempt(rotPlane(ink, W, H), H, W, true);
  if (!found) return null;
  const { hit, quarter, tan, off, w: planeW } = found as { hit: ZoneHit; quarter: boolean; tan: number; off: number; w: number };
  const sx = 1 / ds.sx;
  const sy = 1 / ds.sy;
  // Map a rect from the analysed (sheared) plane back to input pixels.
  const toInput = (x0: number, y0: number, x1: number, y1: number): Rect => {
    let rx0 = x0;
    let rx1 = x1;
    // Undo the shear: plane row y' ↔ y = y' − off + round((x − w/2)·tan).
    const s0 = Math.round((x0 - planeW / 2) * tan) - off;
    const s1 = Math.round((x1 - planeW / 2) * tan) - off;
    let ry0 = y0 + Math.min(s0, s1);
    let ry1 = y1 + Math.max(s0, s1);
    if (quarter) {
      // analysed plane (H wide, W tall): (x', y') ↔ input (x = y', y = H − 1 − x')
      const qx0 = ry0;
      const qx1 = ry1;
      ry0 = H - 1 - rx1;
      ry1 = H - 1 - rx0;
      rx0 = qx0;
      rx1 = qx1;
    }
    const X0 = Math.max(0, Math.floor(rx0 * sx));
    const Y0 = Math.max(0, Math.floor(ry0 * sy));
    const X1 = Math.min(img.width, Math.ceil((rx1 + 1) * sx));
    const Y1 = Math.min(img.height, Math.ceil((ry1 + 1) * sy));
    return { x: X0, y: Y0, width: Math.max(1, X1 - X0), height: Math.max(1, Y1 - Y0) };
  };
  const g = hit.lines;
  const pitch = median(g.map((L) => L.pitch));
  const hgt = median(g.map((L) => L.y1 - L.y0 + 1));
  const lineRects = g.map((L) =>
    toInput(Math.max(0, L.x0 - pitch / 2), L.y0 - 0.15 * hgt, L.x1 + pitch / 2, L.y1 + 0.15 * hgt),
  );
  const first = g[0];
  const last = g[g.length - 1];
  const box = toInput(
    Math.max(0, Math.min(...g.map((L) => L.x0)) - pitch),
    first.y0 - 0.4 * hgt,
    Math.max(...g.map((L) => L.x1)) + pitch,
    last.y1 + 0.4 * hgt,
  );
  const chars = toInput(Math.min(...g.map((L) => L.x0)), first.y0, Math.max(...g.map((L) => L.x1)), last.y1);
  // Lines top-to-bottom as the document reads (reverse when flipped).
  const lines = hit.flipped ? lineRects.reverse() : lineRects;
  const scale = quarter ? sx : sy;
  return {
    box,
    chars,
    lines,
    format: hit.format,
    charsPerLine: Math.round(hit.chars),
    pitch: pitch * (quarter ? sy : sx),
    charHeight: hgt * scale,
    // In the analysed orientation the text reads left → right unless flipped; a quarter-turned
    // analysis came from rotating the input 90° clockwise.
    turns: (quarter ? 1 : 0) + (hit.flipped ? 2 : 0),
    slope: tan,
    confidence: clamp(hit.score / 4.2, 0, 1),
  };
}

// ---------------------------------------------------------------------------------------------
// Passport data page from the MRZ
// ---------------------------------------------------------------------------------------------

export interface DataPageOptions {
  /**
   * Snap each side to the straight page edge or booklet fold found within a few mm of the
   * MRZ-based estimate (perspective, MRZ print tolerances, the cover border around the page).
   * Default true; false returns the pure MRZ geometry.
   */
  refine?: boolean;
}

/** ICAO 9303-4 TD3 data page geometry, mm. */
const TD3_PAGE = {
  width: 125,
  height: 88,
  pitch: 2.54,
  /** Left edge of the first MRZ character from the left page edge (± 1 mm). */
  left: 6.0,
  /** Reference centre lines of MRZ lines 1 and 2 above the bottom edge. */
  line1: 15.75,
  line2: 9.4,
};

/**
 * TD3 passport data page (125 × 88 mm) from its MRZ (`findMrz`): the 2.54 mm character pitch fixes
 * the scale, the MRZ lines the orientation, and the ICAO 9303-4 print position (first character
 * 6.0 mm from the left edge, line centres 15.75 / 9.40 mm above the bottom edge) the offset. Each
 * side is then snapped to the straight page edge or booklet fold found within a few mm (10 mm for
 * the fold), whose inner side must look like the page — so perspective, print tolerances and a
 * cover border around the page don't end up in the copy; sides without a clear edge keep the MRZ
 * estimate.
 *
 * Corners are in document order — top-left, top-right, bottom-right, bottom-left of the upright
 * page — in input pixels, so `warpPerspective(img, quad, { width, height })` with a 125 : 88 size
 * gives the upright data page. Works on the raw photo and on an already-warped booklet. Null unless
 * the MRZ is TD3 (2 × 44); 2 × 44 visas (MRV-A, 120 × 80 mm) are not told apart.
 */
export function passportDataPageQuad(img: RgbaImage, mrz: MrzLocation, opts: DataPageOptions = {}): Quad | null {
  assertImage(img, "passportDataPageQuad");
  if (!mrz || !Array.isArray(mrz.lines) || !(mrz.pitch > 0)) fail("passportDataPageQuad", "mrz must be a findMrz result");
  if (mrz.format !== "TD3" || mrz.lines.length < 2) return null;
  const th = ((mrz.skew || 0) * Math.PI) / 180;
  const rot = (-mrz.rotation * Math.PI) / 180;
  const cr = Math.cos(rot);
  const sr = Math.sin(rot);
  // Upright-document directions in the input: u along the MRZ lines (reading direction), v down.
  const u = { x: cr * Math.cos(th) - sr * Math.sin(th), y: sr * Math.cos(th) + cr * Math.sin(th) };
  const v = { x: -u.y, y: u.x };
  // The line boxes are centred on the lines' ink, line 1 first.
  const c = mrz.lines.slice(0, 2).map((r) => ({ x: r.x + r.width / 2, y: r.y + r.height / 2 }));
  const m = { x: (c[0].x + c[1].x) / 2, y: (c[0].y + c[1].y) / 2 };
  // The pitch is measured along the image axis: undo the skew's cosine. px per mm:
  const s = mrz.pitch / Math.max(0.9, Math.cos(th)) / TD3_PAGE.pitch;
  // MRZ ink centre on the page: 44 cells, the last glyph ≈ 0.75 pitch wide.
  const xm = TD3_PAGE.left + (43.75 * TD3_PAGE.pitch) / 2;
  const ym = TD3_PAGE.height - (TD3_PAGE.line1 + TD3_PAGE.line2) / 2;
  const at = (X: number, Y: number): Point => ({
    x: m.x + (X - xm) * s * u.x + (Y - ym) * s * v.x,
    y: m.y + (X - xm) * s * u.y + (Y - ym) * s * v.y,
  });
  const quad: Quad = [at(0, 0), at(TD3_PAGE.width, 0), at(TD3_PAGE.width, TD3_PAGE.height), at(0, TD3_PAGE.height)];
  return opts.refine === false ? quad : refinePageQuad(img, quad, s, ym / TD3_PAGE.height);
}

/** A candidate side: outward offsets (analysis px) at its two ends, and its edge strength. */
interface SideCandidate {
  t0: number;
  t1: number;
  score: number;
}

/**
 * Move the sides of `quad` (document order, clockwise; the MRZ near the bottom side) onto the page
 * outline. Candidates per side: straight lines whose profile across them is a step (page ↔
 * surround) or a dark fold line, continuous along ≥ 60 % of the side, with page-like brightness on
 * their inner side. Search bands grow with the distance from the MRZ (perspective): 3.5 mm in
 * (5 mm for the bottom) / 3 mm out next to it, ± 18 mm at the far ends of the sides, ± 12 mm for
 * the fold. Left and right are chosen as a pair whose distance at
 * the MRZ (`mrzY`: its height as a fraction of the page from the top) is 125 mm ± 2 mm — rejects a
 * cover border around the page; a side without a candidate keeps the MRZ estimate.
 */
function refinePageQuad(img: RgbaImage, quad: Quad, s: number, mrzY: number): Quad {
  const done = native()?.passport(img, quad, s, mrzY);
  if (done) return done;
  // Analyse at ≈ 6 px / mm.
  const f = Math.min(1, 6 / s);
  const ds = fastDownscale(img, Math.max(64, Math.round(Math.max(img.width, img.height) * f)));
  const sm = ds.image;
  const W = sm.width;
  const H = sm.height;
  const lum = new Float32Array(W * H);
  for (let i = 0, p = 0; i < lum.length; i++, p += 4) {
    lum[i] = 0.299 * sm.data[p] + 0.587 * sm.data[p + 1] + 0.114 * sm.data[p + 2];
  }
  const at = (x: number, y: number): number => {
    if (!(x >= 0 && y >= 0 && x <= W - 1 && y <= H - 1)) return NaN;
    const x0 = Math.min(W - 2, Math.floor(x));
    const y0 = Math.min(H - 2, Math.floor(y));
    const fx = x - x0;
    const fy = y - y0;
    const i = y0 * W + x0;
    return (1 - fy) * ((1 - fx) * lum[i] + fx * lum[i + 1]) + fy * ((1 - fx) * lum[i + W] + fx * lum[i + W + 1]);
  };
  const q = quad.map((p) => ({ x: p.x * ds.sx, y: p.y * ds.sy }));
  const mm = s * Math.sqrt(ds.sx * ds.sy);
  const N = 48;
  const pad = 3;
  const sides = [0, 1, 2, 3].map((k) => {
    const P0 = q[k];
    const P1 = q[(k + 1) % 4];
    const len = Math.hypot(P1.x - P0.x, P1.y - P0.y);
    const tx = (P1.x - P0.x) / len;
    const ty = (P1.y - P0.y) / len;
    // Outward normal (clockwise corner order); "near" = next to the MRZ.
    const nx = ty;
    const ny = -tx;
    const near0 = k === 2 || k === 3;
    const near1 = k === 1 || k === 2;
    const far = k === 0 ? 12 : 18;
    const rin = [near0 ? (k === 2 ? 5 : 3.5) : far, near1 ? (k === 2 ? 5 : 3.5) : far].map((v) => Math.round(v * mm));
    const rout = [near0 ? 3 : far, near1 ? 3 : far].map((v) => Math.round(v * mm));
    const tilt = tangent(((k === 2 ? 4 : k === 0 ? 8 : 12) * Math.PI) / 180) * len;
    const lo = Math.max(rin[0], rin[1]) + pad;
    const T = lo + Math.max(rout[0], rout[1]) + pad + 1;
    const prof = new Float32Array(N * T);
    const fr = new Float32Array(N);
    for (let j = 0; j < N; j++) {
      const t = 0.1 + (0.8 * j) / (N - 1);
      fr[j] = t;
      const bx = P0.x + t * (P1.x - P0.x);
      const by = P0.y + t * (P1.y - P0.y);
      for (let o = 0; o < T; o++) prof[j * T + o] = at(bx + (o - lo) * nx, by + (o - lo) * ny);
    }
    const cands: SideCandidate[] = [];
    // Page brightness: the innermost part of the band.
    const inner: number[] = [];
    for (let j = 0; j < N; j++) {
      for (let o = 0; o < pad + 2; o++) {
        const v = prof[j * T + o];
        if (v === v) inner.push(v);
      }
    }
    if (inner.length >= N) {
      const page = median(inner);
      const pv = (j: number, off: number): number => {
        const o = off + lo;
        const o0 = Math.floor(o);
        const a = prof[j * T + o0];
        return a + (prof[j * T + Math.min(T - 1, o0 + 1)] - a) * (o - o0);
      };
      const gs = new Float32Array(N);
      const vs = new Float32Array(N);
      for (let t0 = -rin[0]; t0 <= rout[0]; t0++) {
        for (let t1 = Math.max(-rin[1], Math.ceil(t0 - tilt)); t1 <= Math.min(rout[1], t0 + tilt); t1++) {
          let n = 0;
          let sg = 0;
          let sv = 0;
          let si = 0;
          for (let j = 0; j < N; j++) {
            const off = t0 + (t1 - t0) * fr[j];
            const g = pv(j, off - 2) - pv(j, off + 2);
            const vv = (pv(j, off - 3) + pv(j, off + 3)) / 2 - pv(j, off);
            if (!(g === g && vv === vv)) {
              gs[j] = NaN;
              continue;
            }
            gs[j] = g;
            vs[j] = vv;
            sg += g;
            sv += vv;
            si += pv(j, off - 3);
            n++;
          }
          if (n < 0.6 * N) continue;
          const mg = sg / n;
          const mv = sv / n;
          if (Math.max(Math.abs(mg), mv) < 5) continue;
          // The inner side must be the page (not a cover border or the desk).
          if (Math.abs(si / n - page) > Math.max(8, 0.3 * Math.max(Math.abs(mg), mv))) continue;
          let cg = 0;
          let cv = 0;
          for (let j = 0; j < N; j++) {
            if (gs[j] !== gs[j]) continue;
            if (Math.sign(mg) * gs[j] >= 0.4 * Math.abs(mg)) cg++;
            if (vs[j] >= 0.4 * mv) cv++;
          }
          const score = Math.max(cg >= 0.6 * n ? Math.abs(mg) : 0, mv > 0 && cv >= 0.6 * n ? mv : 0);
          if (score >= 5) cands.push({ t0, t1, score });
        }
      }
    }
    // Strongest first; drop near-duplicates (same edge, slightly different offset / angle).
    cands.sort((a, b) => b.score - a.score);
    const kept: SideCandidate[] = [];
    for (const c of cands) {
      if (kept.length >= 8) break;
      if (kept.every((o) => Math.abs(o.t0 + o.t1 - c.t0 - c.t1) > 3 * mm)) kept.push(c);
    }
    return { P0, P1, nx, ny, cands: kept };
  });
  const none: SideCandidate = { t0: 0, t1: 0, score: 0 };
  const pick: SideCandidate[] = sides.map((sd) => sd.cands[0] ?? none);
  // Left (3: BL → TL) and right (1: TR → BR) as a pair: page width at the MRZ = 125 mm ± 2 mm.
  let bestPair = -1;
  for (const a of [none, ...sides[3].cands]) {
    for (const b of [none, ...sides[1].cands]) {
      const wa = a.t0 + (a.t1 - a.t0) * (1 - mrzY);
      const wb = b.t0 + (b.t1 - b.t0) * mrzY;
      if (Math.abs(wa + wb) > 2 * mm) continue;
      if (a.score + b.score > bestPair) {
        bestPair = a.score + b.score;
        pick[3] = a;
        pick[1] = b;
      }
    }
  }
  const lines = sides.map((sd, k) => {
    const c = pick[k];
    const A = { x: sd.P0.x + c.t0 * sd.nx, y: sd.P0.y + c.t0 * sd.ny };
    const B = { x: sd.P1.x + c.t1 * sd.nx, y: sd.P1.y + c.t1 * sd.ny };
    const dl = Math.hypot(B.x - A.x, B.y - A.y);
    return { p: A, d: { x: (B.x - A.x) / dl, y: (B.y - A.y) / dl } };
  });
  // Corners = intersections of adjacent sides (corner k joins side k − 1 and side k).
  const out: Point[] = [];
  for (let k = 0; k < 4; k++) {
    const a = lines[(k + 3) % 4];
    const b = lines[k];
    const den = a.d.x * b.d.y - a.d.y * b.d.x;
    if (Math.abs(den) < 1e-6) return quad;
    const t = ((b.p.x - a.p.x) * b.d.y - (b.p.y - a.p.y) * b.d.x) / den;
    const p = { x: a.p.x + t * a.d.x, y: a.p.y + t * a.d.y };
    // A corner far from the estimate means a wrong edge: keep the MRZ geometry.
    if (Math.hypot(p.x - q[k].x, p.y - q[k].y) > 20 * mm) return quad;
    out.push({ x: p.x / ds.sx, y: p.y / ds.sy });
  }
  return out as Quad;
}

// ---------------------------------------------------------------------------------------------
// Carbon forms
// ---------------------------------------------------------------------------------------------

export interface CarbonFormOptions {
  /** Keep red / magenta stamps and seals in colour (default true); false = everything gray. */
  keepStamps?: boolean;
  /**
   * Darken faint carbon impressions (default true): faint writing is stretched against its own
   * depth instead of the page's print level, so light words come out as dark as the print.
   */
  boostFaint?: boolean;
}

/**
 * Clean a carbon-copy form (报关单 / declaration copies, multi-part receipts): coloured paper →
 * white, print kept black, faint carbon writing darkened, red stamps kept in colour.
 *
 * Paper-normalised darkness → 3×3 mean → per-cell paper level and noise σ (robust quantiles, so
 * shading the paper estimate missed and the higher noise of shadowed areas are measured, not
 * guessed) → candidate pieces ≥ 1.6σ, judged in local σ units: kept with a ≥ 4.5σ peak and a mean
 * ≥ 2.9σ, or when long (≥ 1.2 mm²) at a mean ≥ 2.9σ; weaker pieces only within 1 mm of kept ink;
 * pieces < 0.3 mm² need a ≥ 10σ peak, and small pieces far from other ink are dropped unless very
 * dark (despeckle) → tone map: table rules, their soft edges included, against the print level;
 * writing against its own depth, part by part (a part = what stands ≥ 4σ clear of the paper, so a
 * faint word is not measured by the dark label or frame its haze runs into). Red ink (Cr dominant)
 * keeps its hue.
 */
export function cleanCarbonForm(img: RgbaImage, opts: CarbonFormOptions = {}): RgbaImage {
  assertImage(img, "cleanCarbonForm");
  const keepStamps = opts.keepStamps ?? true;
  const boost = opts.boostFaint ?? true;
  const done = native()?.carbon(img, keepStamps, boost);
  if (done) return done;
  const W = img.width;
  const H = img.height;
  const n = W * H;
  const s = img.data;
  const bg = estimatePaperBackground(img);
  // Signed paper-relative darkness (not clamped at the paper: noise statistics stay unbiased where
  // the paper is brighter than its estimate) and red / magenta stamp pixels (Cr clearly positive
  // and dominant).
  const sd = new Int16Array(n);
  const red = new Uint8Array(n);
  forEachBackgroundRow(bg, (y, R, G, B) => {
    for (let x = 0, i = y * W, p = i * 4; x < W; x++, i++, p += 4) {
      const r = (s[p] * 255) / Math.max(1, R[x]);
      const g = (s[p + 1] * 255) / Math.max(1, G[x]);
      const b = (s[p + 2] * 255) / Math.max(1, B[x]);
      sd[i] = Math.max(-1000, Math.round(255 - (0.299 * r + 0.587 * g + 0.114 * b)));
      if (!keepStamps) continue;
      const rc = Math.min(255, r);
      const gc = Math.min(255, g);
      const bc = Math.min(255, b);
      const d = 255 - (0.299 * rc + 0.587 * gc + 0.114 * bc);
      const cr = 0.5 * rc - 0.418688 * gc - 0.081312 * bc;
      const cb = -0.168736 * rc - 0.331264 * gc + 0.5 * bc;
      if (cr >= 18 && cr >= 0.25 * d && cr > Math.abs(cb) * 0.8) red[i] = 1;
    }
  });
  // 3×3 sums (= 9 × mean; exact in Int16).
  const ss = new Int16Array(n);
  {
    const h3 = new Int16Array(n);
    for (let y = 0; y < H; y++) {
      const o = y * W;
      for (let x = 0; x < W; x++) h3[o + x] = sd[o + Math.max(0, x - 1)] + sd[o + x] + sd[o + Math.min(W - 1, x + 1)];
    }
    for (let y = 0; y < H; y++) {
      const a = Math.max(0, y - 1) * W;
      const b = y * W;
      const c = Math.min(H - 1, y + 1) * W;
      for (let x = 0; x < W; x++) ss[b + x] = h3[a + x] + h3[b + x] + h3[c + x];
    }
  }
  const field = carbonPaperField(ss, W, H);
  const { base9, sig9 } = field;
  // Candidate ink: ≥ max(3 levels, 1.6σ) above the local paper (×9 units). Low, so a faint stroke
  // stays in one piece; each piece is judged as a whole below.
  const lo = new Uint8Array(n);
  const rowB = new Float32Array(W);
  const rowS = new Float32Array(W);
  for (let y = 0; y < H; y++) {
    field.row(base9, y, rowB);
    field.row(sig9, y, rowS);
    for (let x = 0, i = y * W; x < W; x++, i++) if (ss[i] - rowB[x] >= Math.max(27, 1.6 * rowS[x])) lo[i] = 1;
  }
  // Table rules (long horizontal / vertical runs) are toned as print and kept out of the stroke
  // components, so writing that touches a rule is still boosted on its own. A run through the middle
  // of small, soft writing can be as long; there the rows a millimetre above and below hold ink too.
  const rule = new Uint8Array(n);
  const minRun = Math.max(40, Math.round(Math.max(W, H) / 25));
  const off = Math.max(5, Math.round(Math.max(W, H) / 297));
  const lone = (from: number, step: number, len: number, across: number, up: boolean, down: boolean): boolean => {
    let clear = 0;
    for (let k = 0, i = from; k < len; k++, i += step) clear += (up && lo[i - across] ? 0 : 1) + (down && lo[i + across] ? 0 : 1);
    return clear >= 1.44 * len;
  };
  for (let y = 0; y < H; y++) {
    let a = -1;
    for (let x = 0; x <= W; x++) {
      const on = x < W && lo[y * W + x] === 1;
      if (on && a < 0) a = x;
      else if (!on && a >= 0) {
        if (x - a >= minRun && lone(y * W + a, 1, x - a, off * W, y >= off, y < H - off)) rule.fill(1, y * W + a, y * W + x);
        a = -1;
      }
    }
  }
  for (let x = 0; x < W; x++) {
    let a = -1;
    for (let y = 0; y <= H; y++) {
      const on = y < H && lo[y * W + x] === 1;
      if (on && a < 0) a = y;
      else if (!on && a >= 0) {
        if (y - a >= minRun && lone(a * W + x, W, y - a, off, x >= off, x < W - off)) for (let k = a; k < y; k++) rule[k * W + x] = 1;
        a = -1;
      }
    }
  }
  // The soft edge of a rule belongs to it: whatever falls off beside it. Taken for writing it would
  // be boosted into a row of dots.
  {
    const reach = Math.max(2, Math.round(Math.max(W, H) / 800));
    for (let y = 0, i = 0; y < H; y++) {
      for (let x = 0; x < W; x++, i++) {
        if (rule[i] !== 1) continue;
        for (let side = 0; side < 4; side++) {
          const d = side === 0 ? 1 : side === 1 ? -1 : side === 2 ? W : -W;
          const room = side === 0 ? W - 1 - x : side === 1 ? x : side === 2 ? H - 1 - y : y;
          for (let k = Math.min(reach, room), j = i; k > 0; k--, j += d) {
            if (!lo[j + d] || rule[j + d] === 1 || ss[j + d] >= ss[j]) break;
            rule[j + d] = 2;
          }
        }
      }
    }
  }
  for (let i = 0; i < n; i++) if (rule[i]) lo[i] = 0;
  const comps = labelComponents(lo, W, H, true);
  const K = comps.count + 1;
  const lab = comps.labels;
  // Per component: peak excess over the local paper (levels), strongest local SNR, summed SNR,
  // and breadth — the excess of the 9×9 mean over that of the 3×3 mean: ≈ 1 for a broad ridge
  // (the paper estimate lagging behind a shadow edge, a smudge), ≈ ⅓–½ for pen strokes.
  const peak = new Float32Array(K);
  const zMax = new Float32Array(K);
  const zSum = new Float32Array(K);
  const e3 = new Float32Array(K);
  const e9 = new Float32Array(K);
  const tLoAt = new Float32Array(K);
  for (let y = 0; y < H; y++) {
    field.row(base9, y, rowB);
    field.row(sig9, y, rowS);
    const y9 = y >= 3 && y < H - 3;
    for (let x = 0, i = y * W; x < W; x++, i++) {
      const l = lab[i];
      if (!l) continue;
      const e = (ss[i] - rowB[x]) / 9;
      if (y9 && x >= 3 && x < W - 3) {
        const u = i - 3 * W;
        const d = i + 3 * W;
        const s9 = ss[u - 3] + ss[u] + ss[u + 3] + ss[i - 3] + ss[i] + ss[i + 3] + ss[d - 3] + ss[d] + ss[d + 3];
        e3[l] += e;
        e9[l] += (s9 - 9 * rowB[x]) / 81;
      }
      const sg = Math.max(1, rowS[x] / 9);
      const z = e / sg;
      zSum[l] += z;
      if (e > peak[l]) {
        peak[l] = e;
        tLoAt[l] = Math.max(3, (2.5 * rowS[x]) / 9);
      }
      if (z > zMax[l]) zMax[l] = z;
    }
  }
  // Physical scale: the form is assumed to fill the frame (A4-like); 0.3 mm² ≈ the smallest
  // deliberate mark (a full stop), anything smaller is grain or noise.
  const pxPerMm = Math.max(W, H) / 297;
  const minArea = Math.max(8, Math.round(0.3 * pxPerMm * pxPerMm));
  const keep = new Uint8Array(K);
  const weak = new Uint8Array(K);
  for (let l = 1; l < K; l++) {
    const a = comps.area[l];
    if (a < 3 || peak[l] < 6) continue;
    const zMean = zSum[l] / a;
    // Seeded (a ≥ 4.5σ pixel, and enough signal for the size: noise blobs grow through ~2σ
    // pixels around a single peak), or a long faint stroke well above the noise all along.
    // Faint and broad: shading, not writing.
    if (zMax[l] < 8 && e9[l] > 0.8 * Math.max(1e-6, e3[l])) continue;
    const strong = (zMax[l] >= 4.5 && (zMean >= 2.9 || zMax[l] >= 8)) || (a >= 4 * minArea && zMean >= 2.9);
    if (strong && (a >= minArea || (zMax[l] >= 10 && peak[l] >= 12))) keep[l] = 1;
    else if (zMax[l] >= 4 && zMean >= 2.6) weak[l] = 1;
  }
  const near = (sel: (l: number) => boolean, mm: number, rules: boolean): Uint8Array => {
    const m = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
      const l = lab[i];
      if ((rules && rule[i]) || (l && sel(l))) m[i] = 1;
    }
    const d = dilateMask(m, W, H, Math.max(2, Math.round(mm * pxPerMm)));
    const hit = new Uint8Array(K);
    for (let i = 0; i < n; i++) {
      const l = lab[i];
      if (l && d[i]) hit[l] = 1;
    }
    return hit;
  };
  // Weaker pieces of the same writing (a faint stroke breaks up in noise) within ~1 mm of kept ink.
  {
    const linked = near((l) => keep[l] === 1, 1, false);
    for (let l = 1; l < K; l++) if (weak[l] && linked[l]) keep[l] = 1;
  }
  // Despeckle: small pieces with no larger ink within ~1.5 mm must be clearly dark on their own.
  {
    const touches = near((l) => keep[l] === 1 && comps.area[l] >= 4 * minArea, 1.5, true);
    for (let l = 1; l < K; l++) {
      if (keep[l] && !touches[l] && comps.area[l] < 4 * minArea && (zMax[l] < 14 || peak[l] < 24)) keep[l] = 0;
    }
  }
  // Print level: 98th percentile of darkness over kept pixels.
  const hk = new Float64Array(256);
  let kept = 0;
  for (let y = 0; y < H; y++) {
    field.row(base9, y, rowB);
    for (let x = 0, i = y * W; x < W; x++, i++) {
      const l = lab[i];
      if ((l && keep[l]) || rule[i]) {
        hk[clamp(Math.round(sd[i] - rowB[x] / 9), 0, 255)]++;
        kept++;
      }
    }
  }
  let D = 255;
  {
    let acc = 0;
    for (let v = 255; v >= 0; v--) {
      acc += hk[v];
      if (acc >= 0.02 * kept) {
        D = v;
        break;
      }
    }
  }
  D = Math.max(D, 46);
  // The darkness that maps to (nearly) full ink: the print level, or for faint writing twice its own
  // usual depth (weighted by depth, so soft rims count little), never above its deepest spot.
  const ref = new Float32Array(K);
  const parts = boost ? inkParts(ss, lab, keep, field, W, H) : null;
  for (let l = 1; l < K; l++) if (keep[l]) ref[l] = parts ? Math.min(D, Math.max(1.25 * peak[l], tLoAt[l] + 30)) : D;
  const gamma = boost ? 0.75 : 1;
  const out = new Uint8ClampedArray(n * 4);
  forEachBackgroundRow(bg, (y, R, G, B) => {
    field.row(base9, y, rowB);
    field.row(sig9, y, rowS);
    for (let x = 0, i = y * W, p = i * 4; x < W; x++, i++, p += 4) {
      out[p + 3] = 255;
      const l = lab[i];
      let rf = rule[i] ? D : l ? ref[l] : 0;
      if (rf && parts && !rule[i]) {
        const part = parts.of[i];
        if (part && parts.area[part] >= minArea) rf = Math.min(D, Math.max(parts.depth[part], tLoAt[l] + 30));
      }
      if (!rf) {
        out[p] = out[p + 1] = out[p + 2] = 255;
        continue;
      }
      const b0 = rowB[x] / 9;
      const tLo = Math.max(3, (2.5 * rowS[x]) / 9);
      const dk = Math.max(0, sd[i] - b0);
      const v = 0.5 * (dk + Math.max(0, ss[i] / 9 - b0));
      const t = clamp((v - tLo) / Math.max(1, rf - tLo), 0, 1);
      const d = 255 * Math.pow(t, gamma);
      if (red[i]) {
        // Stamp: keep the hue, scale the paper-relative colour to the new darkness.
        const r = Math.min(255, (s[p] * 255) / Math.max(1, R[x]));
        const g = Math.min(255, (s[p + 1] * 255) / Math.max(1, G[x]));
        const b = Math.min(255, (s[p + 2] * 255) / Math.max(1, B[x]));
        const f = d / Math.max(1, 255 - (0.299 * r + 0.587 * g + 0.114 * b));
        out[p] = 255 - (255 - r) * f;
        out[p + 1] = 255 - (255 - g) * f;
        out[p + 2] = 255 - (255 - b) * f;
      } else {
        out[p] = out[p + 1] = out[p + 2] = 255 - d;
      }
    }
  });
  return { width: W, height: H, data: out };
}

/**
 * The ink of the kept pieces, cut apart where it is only haze: parts that stand ≥ 4σ (≥ 7 levels)
 * clear of the paper, each with the darkness that is to become full ink; the paler pixels of a piece
 * go with the nearest part. `of` = part per pixel, 0 where a piece has none.
 */
function inkParts(ss: Int16Array, lab: Int32Array, keep: Uint8Array, field: ReturnType<typeof carbonPaperField>, W: number, H: number) {
  const n = W * H;
  const rowB = new Float32Array(W);
  const rowS = new Float32Array(W);
  const clear = new Uint8Array(n);
  for (let y = 0, i = 0; y < H; y++) {
    field.row(field.base9, y, rowB);
    field.row(field.sig9, y, rowS);
    for (let x = 0; x < W; x++, i++) if (keep[lab[i]] && ss[i] - rowB[x] >= Math.max(63, 4 * rowS[x])) clear[i] = 1;
  }
  const comps = labelComponents(clear, W, H, true);
  const of = comps.labels;
  const P = comps.count + 1;
  const peak = new Float64Array(P);
  const sum = new Float64Array(P);
  const squares = new Float64Array(P);
  const queue = new Int32Array(n);
  let tail = 0;
  for (let y = 0, i = 0; y < H; y++) {
    field.row(field.base9, y, rowB);
    for (let x = 0; x < W; x++, i++) {
      const l = of[i];
      if (!l) continue;
      queue[tail++] = i;
      const e = (ss[i] - rowB[x]) / 9;
      sum[l] += e;
      squares[l] += e * e;
      if (e > peak[l]) peak[l] = e;
    }
  }
  const depth = new Float32Array(P);
  for (let l = 1; l < P; l++) depth[l] = Math.min(1.25 * peak[l], (2.1 * squares[l]) / sum[l]);
  for (let head = 0; head < tail; head++) {
    const i = queue[head];
    const x = i % W;
    const l = lab[i];
    for (let side = 0; side < 4; side++) {
      if (side === 0 ? x === W - 1 : side === 1 ? x === 0 : side === 2 ? i >= n - W : i < W) continue;
      const j = side === 0 ? i + 1 : side === 1 ? i - 1 : side === 2 ? i + W : i - W;
      if (of[j] || lab[j] !== l) continue;
      of[j] = of[i];
      queue[tail++] = j;
    }
  }
  return { of, area: comps.area, depth };
}

/**
 * Local paper level and noise of the 3×3-summed darkness (×9 units), per cell of ~1/72 of the
 * page: the paper estimate leaves residual shading (soft shadow edges, light fall-off) and noise
 * grows where the page is darker (it is divided by a smaller paper level).
 * Pass 1, robust to ink covering up to about half a cell: σ = (p30 − p10) / 0.757, paper = p30 +
 * 0.524 σ. Pass 2 re-measures each cell from its paper pixels only (below paper + 2σ of pass 1):
 * paper = median, σ = (median − p25) / 0.674 — unbiased next to writing. Cells far darker than
 * plausible shading (solid fills, photos), clearly above their neighbours (ink-covered) or with
 * too few paper pixels take their neighbours' values. `row` interpolates bilinearly along a row.
 */
function carbonPaperField(ss: Int16Array, W: number, H: number) {
  const cell = Math.max(12, Math.round(Math.max(W, H) / 72));
  const gw = Math.ceil(W / cell);
  const gh = Math.ceil(H / cell);
  const G = gw * gh;
  const LO = -192;
  const BW = 3;
  const hist = new Uint16Array(G * 256);
  const cnt = new Int32Array(G);
  const x0 = new Int32Array(W);
  const fx = new Float32Array(W);
  for (let x = 0; x < W; x++) {
    const u = clamp((x + 0.5) / cell - 0.5, 0, gw - 1);
    x0[x] = Math.min(Math.max(0, gw - 2), Math.floor(u));
    fx[x] = gw > 1 ? u - x0[x] : 0;
  }
  const row = (v: Float32Array, y: number, outRow: Float32Array): void => {
    const u = clamp((y + 0.5) / cell - 0.5, 0, gh - 1);
    const y0 = Math.min(Math.max(0, gh - 2), Math.floor(u));
    const fy = gh > 1 ? u - y0 : 0;
    const r0 = y0 * gw;
    const r1 = Math.min(gh - 1, y0 + 1) * gw;
    for (let x = 0; x < W; x++) {
      const a = x0[x];
      const b = Math.min(gw - 1, a + 1);
      const f = fx[x];
      const top = v[r0 + a] * (1 - f) + v[r0 + b] * f;
      const bot = v[r1 + a] * (1 - f) + v[r1 + b] * f;
      outRow[x] = top * (1 - fy) + bot * fy;
    }
  };
  /** Per-cell histograms of ss; with a field, only pixels below paper + 2σ. */
  const collect = (field: { base: Float32Array; sig: Float32Array } | null): void => {
    hist.fill(0);
    cnt.fill(0);
    const rb = new Float32Array(W);
    const rs = new Float32Array(W);
    for (let y = 0; y < H; y++) {
      const rowC = Math.floor(y / cell) * gw;
      if (field) {
        row(field.base, y, rb);
        row(field.sig, y, rs);
      }
      for (let x = 0; x < W; x++) {
        const v = ss[y * W + x];
        if (field && v >= rb[x] + 2 * Math.max(9, rs[x])) continue;
        const c = rowC + Math.floor(x / cell);
        hist[c * 256 + Math.min(255, Math.max(0, Math.floor((v - LO) / BW)))]++;
        cnt[c]++;
      }
    }
  };
  const q = (c: number, frac: number): number => {
    const target = frac * cnt[c];
    let acc = 0;
    for (let b = 0; b < 256; b++) {
      const h = hist[c * 256 + b];
      if (h && acc + h >= target) return LO + (b + (target - acc) / h) * BW;
      acc += h;
    }
    return LO + 256 * BW;
  };
  const fill = (v: Float32Array, m: Uint8Array, dflt: number): void => {
    let left = 0;
    for (let c = 0; c < G; c++) if (!m[c]) left++;
    if (left === G) {
      v.fill(dflt);
      return;
    }
    for (let pass = 0; left > 0 && pass < gw + gh; pass++) {
      const add: number[] = [];
      for (let c = 0; c < G; c++) {
        if (m[c]) continue;
        const gx = c % gw;
        const gy = (c - gx) / gw;
        let sum = 0;
        let k = 0;
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            const xx = gx + dx;
            const yy = gy + dy;
            if (xx >= 0 && yy >= 0 && xx < gw && yy < gh && m[yy * gw + xx]) {
              sum += v[yy * gw + xx];
              k++;
            }
          }
        }
        if (k) {
          v[c] = sum / k;
          add.push(c);
        }
      }
      for (const c of add) m[c] = 1;
      left -= add.length;
    }
  };
  const box = (v: Float32Array, r: number): Float32Array => {
    if (r <= 0) return v;
    const o = new Float32Array(G);
    for (let gy = 0; gy < gh; gy++) {
      for (let gx = 0; gx < gw; gx++) {
        let sum = 0;
        let k = 0;
        for (let yy = Math.max(0, gy - r); yy <= Math.min(gh - 1, gy + r); yy++) {
          for (let xx = Math.max(0, gx - r); xx <= Math.min(gw - 1, gx + r); xx++) {
            sum += v[yy * gw + xx];
            k++;
          }
        }
        o[gy * gw + gx] = sum / k;
      }
    }
    return o;
  };
  /** Mark cells clearly darker than their valid neighbours (2) or much noisier (3). */
  const outliers = (base: Float32Array, sig: Float32Array, ok: Uint8Array): void => {
    const nb: number[] = [];
    const nbS: number[] = [];
    const flag = new Uint8Array(G);
    for (let gy = 0; gy < gh; gy++) {
      for (let gx = 0; gx < gw; gx++) {
        const c = gy * gw + gx;
        if (ok[c] !== 1) continue;
        nb.length = 0;
        nbS.length = 0;
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            const xx = gx + dx;
            const yy = gy + dy;
            if ((dx || dy) && xx >= 0 && yy >= 0 && xx < gw && yy < gh && ok[yy * gw + xx] === 1) {
              nb.push(base[yy * gw + xx]);
              nbS.push(sig[yy * gw + xx]);
            }
          }
        }
        if (nb.length < 3) continue;
        const ms = median(nbS);
        if (base[c] - median(nb) > Math.max(27, 3 * ms)) flag[c] = 2;
        else if (sig[c] > 2 * ms + 9) flag[c] = 3;
      }
    }
    for (let c = 0; c < G; c++) if (flag[c]) ok[c] = flag[c];
  };
  const finish = (base: Float32Array, sig: Float32Array, ok: Uint8Array, rb: number, rs: number) => {
    outliers(base, sig, ok);
    const vb = new Uint8Array(G);
    const vs = new Uint8Array(G);
    for (let c = 0; c < G; c++) {
      vb[c] = ok[c] === 1 || ok[c] === 3 ? 1 : 0;
      vs[c] = ok[c] === 1 ? 1 : 0;
    }
    fill(base, vb, 0);
    fill(sig, vs, 9);
    return { base: box(base, rb), sig: box(sig, rs) };
  };
  // Pass 1: all pixels, low quantiles.
  collect(null);
  const b1 = new Float32Array(G);
  const s1 = new Float32Array(G);
  const ok1 = new Uint8Array(G);
  for (let c = 0; c < G; c++) {
    const p10 = q(c, 0.1);
    const p30 = q(c, 0.3);
    s1[c] = Math.max(0, (p30 - p10) / 0.7572);
    b1[c] = p30 + 0.5244 * s1[c];
    // Shading residuals stay well under 40 levels; darker cells are fills, photos or solid ink.
    ok1[c] = b1[c] <= 9 * 40 ? 1 : 0;
  }
  const f1 = finish(b1, s1, ok1, 1, 2);
  // Pass 2: paper pixels only.
  collect(f1);
  const b2 = new Float32Array(G);
  const s2 = new Float32Array(G);
  const ok2 = new Uint8Array(G);
  for (let c = 0; c < G; c++) {
    const gx = c % gw;
    const gy = (c - gx) / gw;
    const area = (Math.min(W, (gx + 1) * cell) - gx * cell) * (Math.min(H, (gy + 1) * cell) - gy * cell);
    if (cnt[c] < 0.3 * area) continue;
    const p50 = q(c, 0.5);
    s2[c] = Math.max(0, (p50 - q(c, 0.25)) / 0.6745);
    b2[c] = p50;
    ok2[c] = b2[c] <= 9 * 40 ? 1 : 0;
  }
  const f2 = finish(b2, s2, ok2, 0, 2);
  return { base9: f2.base, sig9: f2.sig, row };
}
