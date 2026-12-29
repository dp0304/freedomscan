/**
 * Moiré (摩尔纹): photographing a screen, or a halftone print, samples a fine periodic pattern
 * with the camera's own pixel grid; the beat shows up as stripes or rosettes in luma and, through
 * the colour filter array, as rainbow bands.
 *
 * Detection — Hann-windowed 128² FFT tiles across the page (luma and chroma), spectra averaged
 * (each tile normalized to unit AC power, so busy tiles don't dominate); a periodic pattern is a
 * sharp off-axis peak far above the radial median of the spectrum. Text-line / column rhythm
 * (on the axes) and natural 1/f content have no such peaks. A peak counts when its pattern covers
 * the page (a screen) or, where present, carries a large share of the local detail (a halftone
 * print, a screen's pixel beat) — a document's own fine lines (guilloche, security print) and
 * resampling residue spread theirs over many frequencies. The rainbow
 * bands of a photographed screen are often curved (the beat drifts across the frame), which
 * smears any peak: they are measured directly as the page's typical colour texture at periods
 * 3 … 24 px (median over the tiles; printed pages, even guilloche cards, stay ≤ ≈ 2.5 levels). Where the
 * camera nearly keeps step with the screen, the bands are broader than a tile can tell: waves of colour
 * over the whole paper (internal/waves.ts).
 * Everything is measured on the page resampled to a fixed size (long side 1400 px, ≈ 120 dpi on
 * A4), i.e. relative to the document, not to the photo's pixels: a 1400 px preview and the full
 * photo of the same page get the same answer.
 *
 * Reduction — a pattern that covers the page with one frequency: each strong peak is removed by
 * local demodulation (a spatial notch): the image is multiplied by the carrier e^{-i2πf·x},
 * low-passed (σ ≈ 1.2 periods) to get the local amplitude and phase of that one sinusoid, which
 * is then subtracted — only the pattern goes, text and edges (broadband) stay sharp (frequencies
 * re-measured at the image's own resolution). A photographed screen (colour texture): its bands
 * are curved, several at once, and strong (± 15 % of the paper's brightness, ± 40 levels of
 * colour), on the letters as well as between them. Over 64 px they are a few plane waves all the
 * same, and their colour tells them from the strokes of text: they are taken out window by window
 * (`notchScreen`, internal/screen.ts). Waves broader than that are divided out of the whole page before
 * (`waveGains`, internal/waves.ts). What is left of them on blank paper is then flattened. Which
 * pixels are paper is decided on a page-scale copy, as in the analysis (the same page gets the same
 * treatment at any size), from how far the rest still swings locally: text is what lies below the
 * paper by much more than that. Every paper pixel is replaced by the average of the paper around it
 * (σ ≈ 1.2 % of the page for luma, 2.5 × that for colour); text and marks keep theirs. Then the
 * chroma is guided-filtered by the cleaned luma over ≈ 2 band periods (colour edges stay), and a
 * tint too weak to be the text's own goes. All of this takes a pale printed area for one more band,
 * so tints and pictures are found beforehand and get their own pixels back (internal/keeptints.ts).
 * Halftone print (the pattern only in some tiles — the pictures): the screened areas are found by
 * coherent demodulation at the screen frequencies (plus fine texture inside pictures of the paper
 * model) and descreened with a blur at the screen scale; text is not touched.
 */
import type { RgbaImage } from "./types.ts";
import { boxBlur } from "./internal/channel.ts";
import { labelComponents } from "./internal/components.ts";
import { binomialBlur8, dilate8, estimatePaper, gaussFromBoxes, paperOf } from "./internal/paper.ts";
import { pictureGrid, pictureWeights } from "./internal/scan.ts";
import { fastDownscale, packedPixels, resampleRect, upsamplePlane } from "./internal/resample.ts";
import { screenPattern, withoutGrain } from "./internal/screen.ts";
import { lostColour, printedTints, type Tints } from "./internal/keeptints.ts";
import { native } from "./internal/native.ts";
import { assertImage, clamp } from "./internal/util.ts";
import { screenWaves, waveGains } from "./internal/waves.ts";

export interface MoirePeak {
  /** Frequency in cycles / px of the input image (fx: horizontal, fy: vertical). */
  fx: number;
  fy: number;
  /** Period in px of the input image. */
  period: number;
  /** Peak power ÷ radial median of the spectrum. */
  prominence: number;
  channel: "luma" | "chroma";
}

export interface MoireAnalysis {
  /** 0 … 1 — moiré strength (≥ 0.5: clearly visible; worth reducing). */
  score: number;
  /** Strongest periodic peaks (most prominent first; at most 10). */
  peaks: MoirePeak[];
  /** Max prominence in luma / chroma (≈ 1–4 on ordinary pages). */
  lumaProminence: number;
  chromaProminence: number;
  /** Fraction of analysed tiles in which the main pattern is present. */
  coverage: number;
  /**
   * RMS amplitude (grey levels, averaged over the analysed tiles) of the periodic content at the
   * main luma / chroma peaks — a pattern of ≲ 1 level is invisible however regular it is.
   */
  lumaAmplitude: number;
  chromaAmplitude: number;
  /**
   * Colour texture: median over the page's tiles of the chroma RMS (grey levels) at periods
   * 3 … 24 px — the rainbow bands of a photographed screen (≥ 4), even where they are too curved
   * for a spectral peak. Printed pages, guilloche cards included, stay ≤ ≈ 2.5.
   */
  texture: number;
  /**
   * Typical period of that colour texture, in px of the input image (power-weighted over the
   * tiles; 0 without texture) — the scale of a screen's bands.
   */
  texturePeriod: number;
  /** Size (grey levels) of the broad colour waves a screen's slow beat leaves on blank paper; 0 without. */
  waves: number;
  /**
   * Median share (0 … 1) of a pattern tile's detail power in its strongest bin at the main peaks:
   * a print screen or a screen's pixel beat concentrates it (≥ 2 %), a document's own fine lines
   * (guilloche, security print) spread it (≤ 1 %).
   */
  concentration: number;
}

/** @internal Colour texture (`MoireAnalysis.texture`) from which a page counts as a photographed screen. */
export const SCREEN_TEXTURE = 4;
/**
 * Long side of the page copy the measurement is made on (≈ 120 dpi on A4, the editor's preview
 * size): decisions do not depend on the resolution the page is handed in at.
 */
const MEASURE_SIDE = 1400;
/** Long side of the copy the exact frequencies for notching / descreening are measured on. */
const DETAIL_SIDE = 2400;

const N = 128;
/** Bins of the half spectrum v = 0 … N / 2 (the spectrum of a real tile is point-symmetric). */
const HALF = (N / 2 + 1) * N;

// ---------------------------------------------------------------------------------------------
// 2-D FFT of a tile (N = 128 = 4 · 4 · 4 · 2)
// ---------------------------------------------------------------------------------------------

const COS = new Float64Array(N);
const SIN = new Float64Array(N);
for (let k = 0; k < N; k++) {
  COS[k] = Math.cos((2 * Math.PI * k) / N);
  SIN[k] = -Math.sin((2 * Math.PI * k) / N);
}
/** Row in which `fftColumns` leaves frequency k (its output stays in digit-reversed order). */
const ROW = new Int32Array(N);
for (let a = 0; a < 4; a++) {
  for (let b = 0; b < 4; b++) for (let c = 0; c < 4; c++) for (let d = 0; d < 2; d++) ROW[a + 4 * b + 16 * c + 64 * d] = 32 * a + 8 * b + 2 * c + d;
}
const HANN = new Float64Array(N);
for (let i = 0; i < N; i++) HANN[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * (i + 0.5)) / N);
/** Mean of the 2-D Hann window squared (power loss of a windowed tile). */
const HANN2 = (() => {
  let a = 0;
  for (let i = 0; i < N; i++) a += HANN[i] * HANN[i];
  return (a / N) ** 2;
})();

/**
 * Bins of the half spectrum (off the axes) at periods 3 … 24 px: the colour-texture band; and
 * their radius in bins (power-weighted, the texture's typical frequency).
 */
const [TEXTURE_BINS, TEXTURE_R] = (() => {
  const bins: number[] = [];
  const radii: number[] = [];
  for (let v = 2; v < N / 2; v++) {
    for (let u = -N / 2 + 1; u < N / 2; u++) {
      if (Math.abs(u) < 2) continue;
      const r = Math.hypot(u, v);
      if (r >= N / 24 && r <= N / 3) {
        bins.push(v * N + ((u + N) % N));
        radii.push(r);
      }
    }
  }
  return [Int32Array.from(bins), Float32Array.from(radii)] as const;
})();

/**
 * In-place FFT down all N columns of an N × N tile at once: every butterfly combines four (or two)
 * whole rows, so the inner loops are long, sequential and free of twiddle look-ups.
 */
function fftColumns(re: Float64Array, im: Float64Array): void {
  for (let q = N / 4; q >= 2; q >>= 2) {
    const step = N / (4 * q);
    for (let g = 0; g < N; g += 4 * q) {
      for (let n = 0; n < q; n++) {
        const k = n * step;
        butterfly4(re, im, (g + n) * N, q * N, COS[k], SIN[k], COS[2 * k], SIN[2 * k], COS[3 * k], SIN[3 * k]);
      }
    }
  }
  for (let a = 0; a < N * N; a += 2 * N) {
    for (let i = a, j = a + N, e = a + N; i < e; i++, j++) {
      const r = re[j];
      const s = im[j];
      re[j] = re[i] - r;
      im[j] = im[i] - s;
      re[i] += r;
      im[i] += s;
    }
  }
}

/** Radix-4 butterfly (decimation in frequency) of the rows a, a + q, a + 2q, a + 3q. */
function butterfly4(
  re: Float64Array,
  im: Float64Array,
  a: number,
  q: number,
  c1: number,
  s1: number,
  c2: number,
  s2: number,
  c3: number,
  s3: number,
): void {
  for (let i = a, e = a + N; i < e; i++) {
    const j = i + q;
    const k = j + q;
    const l = k + q;
    const p0 = re[i] + re[k];
    const q0 = im[i] + im[k];
    const p1 = re[i] - re[k];
    const q1 = im[i] - im[k];
    const p2 = re[j] + re[l];
    const q2 = im[j] + im[l];
    const p3 = im[j] - im[l]; // −i · (second − fourth)
    const q3 = re[l] - re[j];
    re[i] = p0 + p2;
    im[i] = q0 + q2;
    let r = p1 + p3;
    let s = q1 + q3;
    re[j] = r * c1 - s * s1;
    im[j] = r * s1 + s * c1;
    r = p0 - p2;
    s = q0 - q2;
    re[k] = r * c2 - s * s2;
    im[k] = r * s2 + s * c2;
    r = p1 - p3;
    s = q1 - q3;
    re[l] = r * c3 - s * s3;
    im[l] = r * s3 + s * c3;
  }
}

/** In-place transposition of an N × N plane, in 8 × 8 blocks (neighbouring cache lines). */
function transposeTile(m: Float64Array): void {
  for (let by = 0; by < N; by += 8) {
    for (let bx = by; bx < N; bx += 8) {
      for (let y = by; y < by + 8; y++) {
        for (let x = bx === by ? y + 1 : bx; x < bx + 8; x++) {
          const t = m[y * N + x];
          m[y * N + x] = m[x * N + y];
          m[x * N + y] = t;
        }
      }
    }
  }
}

/**
 * Power spectra (half plane, bin (u, v) at v · N + u) of one Hann-windowed N × N tile, luma and
 * chroma at once: both are real, so a single complex FFT of Z = Y + i·C yields both
 * (Y_k = (Z_k + conj Z_−k) / 2, C_k = (Z_k − conj Z_−k) / 2i). Means removed; each spectrum is
 * normalized to unit AC power (over the full plane). `pow` receives the mean AC power per bin of
 * luma and chroma.
 */
function tileSpectra(
  px: Int32Array,
  w: number,
  x0: number,
  y0: number,
  re: Float64Array,
  im: Float64Array,
  outY: Float64Array,
  outC: Float64Array,
  pow: Float64Array,
): void {
  let sy = 0;
  let sc = 0;
  for (let y = 0; y < N; y++) {
    for (let i = y * N, e = i + N, q = (y0 + y) * w + x0; i < e; i++, q++) {
      const p = px[q];
      const r = p & 255;
      const g = (p >>> 8) & 255;
      const b = (p >>> 16) & 255;
      const yv = 0.299 * r + 0.587 * g + 0.114 * b;
      // one chroma axis is enough to see colour moiré; a mix of both (R − Y and B − Y)
      const cv = 0.25 * r + 0.5 * g - 0.75 * b;
      re[i] = yv;
      im[i] = cv;
      sy += yv;
      sc += cv;
    }
  }
  const my = sy / (N * N);
  const mc = sc / (N * N);
  for (let y = 0; y < N; y++) {
    const wy = HANN[y];
    for (let x = 0, i = y * N; x < N; x++, i++) {
      const wxy = wy * HANN[x];
      re[i] = (re[i] - my) * wxy;
      im[i] = (im[i] - mc) * wxy;
    }
  }
  // along x (as columns of the transposed tile), then along y: Z(u, v) at row ROW[v], column ROW[u]
  transposeTile(re);
  transposeTile(im);
  fftColumns(re, im);
  transposeTile(re);
  transposeTile(im);
  fftColumns(re, im);
  let tY = 0;
  let tC = 0;
  for (let v = 0; v <= N / 2; v++) {
    const vp = ROW[v] * N;
    const vm = ROW[(N - v) & (N - 1)] * N;
    let rowY = 0;
    let rowC = 0;
    for (let u = 0, k = v * N; u < N; u++, k++) {
      const i = vp + ROW[u];
      const m = vm + ROW[(N - u) & (N - 1)];
      const ar = re[i] + re[m];
      const ai = im[i] - im[m];
      const br = im[i] + im[m];
      const bi = re[i] - re[m];
      const py = 0.25 * (ar * ar + ai * ai);
      const pc = 0.25 * (br * br + bi * bi);
      outY[k] = py;
      outC[k] = pc;
      rowY += py;
      rowC += pc;
    }
    const twice = v === 0 || v === N / 2 ? 1 : 2; // the other rows stand for their mirror, too
    tY += twice * rowY;
    tC += twice * rowC;
  }
  if (tY > 0) for (let i = 0, k = 1 / tY; i < HALF; i++) outY[i] *= k;
  if (tC > 0) for (let i = 0, k = 1 / tC; i < HALF; i++) outC[i] *= k;
  pow[0] = tY / (N * N);
  pow[1] = tC / (N * N);
}

/** Full plane from the half spectrum (point symmetry). */
function mirrored(half: Float64Array): Float64Array {
  const full = new Float64Array(N * N);
  full.set(half);
  for (let v = N / 2 + 1; v < N; v++) for (let u = 0; u < N; u++) full[v * N + u] = half[(N - v) * N + ((N - u) & (N - 1))];
  return full;
}

interface SpectrumPeak {
  u: number;
  v: number;
  prominence: number;
}

/**
 * Peaks of an averaged spectrum: local maxima (3×3) in the half-plane, off the axes (|u|, |v| ≥
 * `axis` bins: text lines, columns, page edges), radius 4 … rMax bins (period 32 … N / rMax
 * analysis px), ranked by power ÷ the median power of all off-axis bins at the same radius.
 */
function spectrumPeaks(P: Float64Array, rMax = 58, axis = 2): SpectrumPeak[] {
  const rMin = 4;
  // radial medians of off-axis bins
  const byR: number[][] = [];
  for (let r = 0; r <= rMax + 2; r++) byR.push([]);
  const at = (u: number, v: number) => P[((v + N) % N) * N + ((u + N) % N)];
  for (let v = 0; v <= N / 2; v++) {
    for (let u = -N / 2 + 1; u < N / 2; u++) {
      if (Math.abs(u) < 2 || Math.abs(v) < 2) continue;
      const r = Math.round(Math.hypot(u, v));
      if (r < rMin - 1 || r > rMax + 1) continue;
      byR[r].push(at(u, v));
    }
  }
  const med = new Float64Array(rMax + 3);
  for (let r = 0; r < byR.length; r++) {
    const a = byR[r].sort((x, y) => x - y);
    med[r] = a.length ? a[a.length >> 1] : 0;
  }
  const peaks: SpectrumPeak[] = [];
  for (let v = 0; v <= N / 2; v++) {
    for (let u = -N / 2 + 1; u < N / 2; u++) {
      if (Math.abs(u) < axis || Math.abs(v) < axis) continue;
      if (v === 0 && u < 0) continue;
      const rr = Math.hypot(u, v);
      const r = Math.round(rr);
      if (r < rMin || r > rMax) continue;
      const p = at(u, v);
      let isMax = true;
      for (let dv = -1; dv <= 1 && isMax; dv++) for (let du = -1; du <= 1; du++) if ((du || dv) && at(u + du, v + dv) > p) isMax = false;
      if (!isMax) continue;
      const m = med[r] > 0 ? med[r] : 1e-12;
      // include the leakage into the neighbours (a peak between bins splits its power)
      let s = p;
      for (let dv = -1; dv <= 1; dv++) for (let du = -1; du <= 1; du++) if (du || dv) s += 0.5 * at(u + du, v + dv);
      peaks.push({ u, v, prominence: s / (5 * m) });
    }
  }
  peaks.sort((a, b) => b.prominence - a.prominence);
  return peaks.slice(0, 12);
}

/**
 * Moiré analysis (deterministic). Measured on the page resampled to a long side of 1400 px (a
 * smaller page as it is), so the answer depends on the document, not on the resolution it is
 * handed in at; frequencies and periods are given in px of the input.
 */
export function analyzeMoire(img: RgbaImage): MoireAnalysis {
  assertImage(img, "analyzeMoire");
  return moireAnalysis(img, 8);
}

/** @internal The page at the measuring size — exactly what `resizeToFit(img, 1400)` makes. */
export function measuringCopy(img: RgbaImage): RgbaImage {
  const m = Math.max(img.width, img.height);
  if (m <= MEASURE_SIDE) return img;
  const k = MEASURE_SIDE / m;
  return resampleRect(img, 0, 0, img.width, img.height, Math.max(1, Math.round(img.width * k)), Math.max(1, Math.round(img.height * k)));
}

/**
 * @internal `analyzeMoire` with a `grid` × `grid` tile grid (8 = the full analysis). `detail`:
 * measured on a ≤ 2400 px copy instead (the exact frequencies of fine patterns, for removing
 * them at that resolution; a page up to 10 % larger is analysed as it is). `photo`: whether it is a
 * photograph, if known (what is light in one is no paper on which a screen's waves would show).
 * `page`: gives the `measuringCopy` of `img`.
 */
export function moireAnalysis(img: RgbaImage, grid: number, detail = false, photo?: boolean, page = () => measuringCopy(img)): MoireAnalysis {
  const told = detail ? null : native()?.moire(img, grid, photo);
  if (told) return told;
  const side = Math.max(img.width, img.height);
  const s = !detail ? page() : side <= DETAIL_SIDE * 1.1 ? img : fastDownscale(img, DETAIL_SIDE).image;
  const w = s.width;
  const h = s.height;
  /** analysis px → input px */
  const scale = img.width / w;
  const none: MoireAnalysis = {
    score: 0,
    peaks: [],
    lumaProminence: 0,
    chromaProminence: 0,
    coverage: 0,
    lumaAmplitude: 0,
    chromaAmplitude: 0,
    texture: 0,
    texturePeriod: 0,
    waves: 0,
    concentration: 0,
  };
  if (w < N || h < N) return none;
  // tile grid: up to grid × grid positions, evenly spread (overlap allowed)
  const nx = Math.min(grid, Math.max(1, Math.floor(w / N)));
  const ny = Math.min(grid, Math.max(1, Math.floor(h / N)));
  const px = packedPixels(s.data);
  const re = new Float64Array(N * N);
  const im = new Float64Array(N * N);
  const specY = new Float64Array(HALF);
  const specC = new Float64Array(HALF);
  const pow = new Float64Array(2);
  const sumY = new Float64Array(HALF);
  const sumC = new Float64Array(HALF);
  // per-tile spectra, kept for the coverage test; null = blank tile
  const tileY: (Float32Array | null)[] = [];
  const tileC: (Float32Array | null)[] = [];
  let usedY = 0;
  let usedC = 0;
  let powY = 0;
  let powC = 0;
  const tex: number[] = [];
  // power-weighted radius of the colour texture (Σ power · radius, Σ power over the tiles)
  let texPR = 0;
  let texP = 0;
  for (let ty = 0; ty < ny; ty++) {
    for (let tx = 0; tx < nx; tx++) {
      const x0 = nx === 1 ? (w - N) >> 1 : Math.round((tx * (w - N)) / (nx - 1));
      const y0 = ny === 1 ? (h - N) >> 1 : Math.round((ty * (h - N)) / (ny - 1));
      tileSpectra(px, w, x0, y0, re, im, specY, specC, pow);
      // colour texture: chroma RMS in the 3 … 24 px band (unit-power spectrum × tile power)
      let band = 0;
      let bandR = 0;
      for (let k = 0; k < TEXTURE_BINS.length; k++) {
        const q = 2 * specC[TEXTURE_BINS[k]];
        band += q;
        bandR += q * TEXTURE_R[k];
      }
      tex.push(Math.sqrt((band * pow[1]) / (N * N * HANN2)));
      texPR += bandR * pow[1];
      texP += band * pow[1];
      // blank tiles (paper, flat fills) carry no information
      if (pow[0] > 4) {
        for (let i = 0; i < HALF; i++) sumY[i] += specY[i];
        usedY++;
        powY += pow[0];
        tileY.push(new Float32Array(specY));
      } else tileY.push(null);
      if (pow[1] > 4) {
        for (let i = 0; i < HALF; i++) sumC[i] += specC[i];
        usedC++;
        powC += pow[1];
        tileC.push(new Float32Array(specC));
      } else tileC.push(null);
    }
  }
  if (!usedY && !usedC) return none;
  const avgY = mirrored(sumY);
  const avgC = mirrored(sumC);
  const toPeak = (p: SpectrumPeak, channel: "luma" | "chroma"): MoirePeak => {
    const fx = p.u / N / scale;
    const fy = p.v / N / scale;
    return { fx, fy, period: 1 / Math.hypot(fx, fy), prominence: p.prominence, channel };
  };
  // luma: periods ≥ 2.6 analysis px — closer to Nyquist are resampling / JPEG residue (a warped
  // page beats with its source grid) and, however regular, too fine to see as stripes
  const pkY = usedY ? spectrumPeaks(avgY, 49).map((p) => toPeak(p, "luma")) : [];
  // chroma: periods ≥ 3.3 px only — finer colour patterns are demosaicing / JPEG residue that
  // every camera image has (near Nyquist, on the axes), not moiré
  // … and fine chroma patterns aligned with the sensor axes (within 8°) are the same residue.
  // Text is neutral, so chroma may come closer to the axes (screen stripes a few ° off vertical),
  // but one bin from an axis a peak needs 4× the evidence (coloured rules, frames, page edges).
  const pkC = usedC
    ? spectrumPeaks(avgC, 38, 1)
        .filter((p) => {
          const a = (Math.atan2(p.v, p.u) * 180) / Math.PI;
          const m = ((a % 90) + 90) % 90;
          return Math.min(m, 90 - m) >= 8 || N / Math.hypot(p.u, p.v) >= 6;
        })
        .map((p) => (Math.min(Math.abs(p.u), Math.abs(p.v)) < 2 ? { ...p, prominence: p.prominence / 4 } : p))
        .sort((a, b) => b.prominence - a.prominence)
        .map((p) => toPeak(p, "chroma"))
    : [];
  const lumaProminence = pkY.length ? pkY[0].prominence : 0;
  const chromaProminence = pkC.length ? pkC[0].prominence : 0;
  const peaks = [...pkY, ...pkC].sort((a, b) => b.prominence - a.prominence).slice(0, 10);
  // coverage: in how many (non-blank) tiles is the pattern itself present — a strong single bin
  // within 3 bins of one of the main peaks, in luma or chroma (the pattern drifts in frequency
  // across a photographed screen; text has strong peaks too, but elsewhere: its glyph lattice).
  // Screens: nearly all tiles; halftone: the pictures only.
  const binsOf = (pk: MoirePeak[]) =>
    pk
      .filter((p) => p.prominence >= 12)
      .slice(0, 6)
      .map((p) => [Math.round(p.fx * scale * N), Math.round(p.fy * scale * N)]);
  // strongest single bin (share of the tile's AC power) within 3 bins of the main peaks
  const strongest = (spec: Float32Array | null, bins: number[][]) => {
    let best = 0;
    if (!spec) return best;
    for (const [bu, bv] of bins) {
      for (let v = bv - 3; v <= bv + 3; v++) {
        for (let u = bu - 3; u <= bu + 3; u++) {
          if (Math.abs(u) < 1 || Math.abs(v) < 1) continue;
          // point symmetry for the lower half plane
          const q = v > 0 ? spec[v * N + ((u + N) % N)] : spec[-v * N + ((N - u) % N)];
          if (q > best) best = q;
        }
      }
    }
    return best;
  };
  const bY = binsOf(pkY);
  const bC = binsOf(pkC);
  let coverage = 0;
  const shares: number[] = [];
  if (bY.length || bC.length) {
    let used = 0;
    for (let t = 0; t < tileY.length; t++) {
      const sy = tileY[t];
      const sc = tileC[t];
      if (!sy && !sc) continue;
      used++;
      const q = Math.max(strongest(sy, bY), strongest(sc, bC));
      // single-bin power relative to the mean bin power (unit AC power → 1 / N²)
      if (q * N * N > 60) shares.push(q);
    }
    coverage = used ? shares.length / used : 0;
  }
  // ordinary pages stay ≤ ≈ 12 (luma ≤ 3); screen moiré is in the hundreds, halftone ≈ 40+
  const top = Math.max(lumaProminence, chromaProminence);
  const peakScore = clamp(Math.log2(Math.max(1, top) / 12) / 2, 0, 1);
  // a pattern across the page (a screen), or one that dominates the detail where it is (a print
  // screen, a screen's pixel beat); a document's own fine lines spread their power
  // (the back of an ID card is covered with them, too: ≈ 0.6 %; a screen has ≥ 1.7 %)
  const concentration = median(shares);
  const periodic = peakScore * clamp(coverage >= 0.6 ? (concentration - 0.008) / 0.004 : (concentration - 0.01) / 0.01, 0, 1);
  const texture = median(tex);
  const texturePeriod = texP > 1e-6 ? (N / (texPR / texP)) * scale : 0; // (less is rounding, on a page without colour)
  let score = Math.max(periodic, clamp((texture - SCREEN_TEXTURE + 1) / 2, 0, 1));
  const waves = detail || (photo ?? !!paperOf(img).photo) ? 0 : screenWaves(s);
  if (waves) score = Math.max(score, clamp(waves / 4, 0.5, 1));
  // amplitude of the periodic content: the power within ±1 bin of the main peaks (prominence ≥ 4,
  // at most 6; ×2 for the mirrored half of the spectrum) of the mean normalized spectrum, times
  // the mean tile power, undoing the window's power loss → grey levels RMS
  const amplitude = (avg: Float64Array, used: number, powSum: number, pk: MoirePeak[]): number => {
    if (!used) return 0;
    const seen = new Uint8Array(N * N);
    let share = 0;
    for (const p of pk.filter((q) => q.prominence >= 4).slice(0, 6)) {
      const bu = Math.round(p.fx * scale * N);
      const bv = Math.round(p.fy * scale * N);
      for (let dv = -1; dv <= 1; dv++) {
        for (let du = -1; du <= 1; du++) {
          const k = ((((bv + dv) % N) + N) % N) * N + ((((bu + du) % N) + N) % N);
          if (seen[k]) continue;
          seen[k] = 1;
          share += avg[k];
        }
      }
    }
    return Math.sqrt((((2 * share) / used) * (powSum / used)) / (N * N * HANN2));
  };
  const lumaAmplitude = amplitude(avgY, usedY, powY, pkY);
  const chromaAmplitude = amplitude(avgC, usedC, powC, pkC);
  return { score, peaks, lumaProminence, chromaProminence, coverage, lumaAmplitude, chromaAmplitude, texture, texturePeriod, waves, concentration };
}

function median(a: number[]): number {
  if (!a.length) return 0;
  const s = [...a].sort((x, y) => x - y);
  return s[s.length >> 1];
}

/** Moiré score 0 … 1 (≥ 0.5: clearly visible). */
export function detectMoire(img: RgbaImage): number {
  return analyzeMoire(img).score;
}

export interface MoireOptions {
  /** 0 … 1 (default 1): fraction of the detected pattern that is removed. */
  strength?: number;
  /** Peaks below this prominence are left alone (default 16; ordinary pages stay below ≈ 12). */
  minProminence?: number;
  /** @internal The pattern was found at another size of the picture: where this one is a close case, it is a screen. */
  known?: boolean;
}

/**
 * Bilinear upsampling (hw × hh → w × ·; default ×2 — pixel centres aligned; `sx`, `sy` = low-res
 * px per output px), streamed row by row so no full-size plane is allocated: `rows(y)` fills
 * `out[k]` (length w) with row y of every plane.
 */
function upsampler(planes: Float32Array[], hw: number, hh: number, w: number, sx = 0.5, sy = 0.5) {
  const x0 = new Int32Array(w);
  const x1 = new Int32Array(w);
  const fx = new Float32Array(w);
  for (let x = 0; x < w; x++) {
    let u = (x + 0.5) * sx - 0.5;
    if (u < 0) u = 0;
    if (u > hw - 1) u = hw - 1;
    x0[x] = Math.floor(u);
    x1[x] = Math.min(hw - 1, x0[x] + 1);
    fx[x] = u - x0[x];
  }
  const tmp = new Float32Array(hw);
  const out = planes.map(() => new Float32Array(w));
  const rows = (y: number): Float32Array[] => {
    let v = (y + 0.5) * sy - 0.5;
    if (v < 0) v = 0;
    if (v > hh - 1) v = hh - 1;
    const j0 = Math.floor(v) * hw;
    const j1 = Math.min(hh - 1, Math.floor(v) + 1) * hw;
    const fy = v - Math.floor(v);
    for (let k = 0; k < planes.length; k++) {
      const P = planes[k];
      for (let i = 0; i < hw; i++) tmp[i] = P[j0 + i] + (P[j1 + i] - P[j0 + i]) * fy;
      const o = out[k];
      for (let x = 0; x < w; x++) {
        const a = tmp[x0[x]];
        o[x] = a + (tmp[x1[x]] - a) * fx[x];
      }
    }
    return out;
  };
  return rows;
}

/** 2×2 box downsampling of a float plane (w × h → ⌈w/2⌉ × ⌈h/2⌉, partial blocks averaged). */
function half(src: Float32Array, w: number, h: number): Float32Array {
  const hw = Math.ceil(w / 2);
  const hh = Math.ceil(h / 2);
  const out = new Float32Array(hw * hh);
  for (let y = 0; y < hh; y++) {
    const a = 2 * y * w;
    const b = Math.min(h - 1, 2 * y + 1) * w;
    for (let x = 0; x < hw; x++) {
      const x0 = 2 * x;
      const x1 = Math.min(w - 1, x0 + 1);
      out[y * hw + x] = 0.25 * (src[a + x0] + src[a + x1] + src[b + x0] + src[b + x1]);
    }
  }
  return out;
}

/** p-th quantile of non-negative values (histogram, O(n)). */
function quantile(v: Float32Array, p: number): number {
  let max = 0;
  for (let i = 0; i < v.length; i++) if (v[i] > max) max = v[i];
  if (max <= 0) return 0;
  const bins = 4096;
  const hist = new Uint32Array(bins);
  const k = (bins - 1) / max;
  for (let i = 0; i < v.length; i++) hist[(v[i] * k) | 0]++;
  const target = p * v.length;
  let acc = 0;
  for (let b = 0; b < bins; b++) {
    acc += hist[b];
    if (acc >= target) return (b + 0.5) / k;
  }
  return max;
}

/**
 * Remove one sinusoid (frequency fx, fy in cycles/px) from plane P by local demodulation: the
 * detail plane D (P minus its local mean) is shifted to DC by the carrier, low-passed at half
 * resolution (σ ≈ 1.2 periods → ± ≈ 15 % bandwidth, so a slightly chirped pattern is followed)
 * and the recovered sinusoid is subtracted. Its amplitude is capped at 1.5 × the page's typical
 * pattern amplitude: next to strong edges the estimate would include some of the edge.
 */
function notch(P: Float32Array, D: Float32Array, w: number, h: number, fx: number, fy: number, strength: number): void {
  const period = 1 / Math.hypot(fx, fy);
  const hw = Math.ceil(w / 2);
  const hh = Math.ceil(h / 2);
  const cx = new Float32Array(w + 1);
  const sx = new Float32Array(w + 1);
  const cy = new Float32Array(h);
  const sy = new Float32Array(h);
  for (let x = 0; x <= w; x++) {
    cx[x] = Math.cos(2 * Math.PI * fx * x);
    sx[x] = Math.sin(2 * Math.PI * fx * x);
  }
  for (let y = 0; y < h; y++) {
    cy[y] = Math.cos(2 * Math.PI * fy * y);
    sy[y] = Math.sin(2 * Math.PI * fy * y);
  }
  // demodulate, summing 2×2 blocks (the 2f term is suppressed by the block sum + low-pass)
  const re = new Float32Array(hw * hh);
  const im = new Float32Array(hw * hh);
  for (let y = 0; y < h; y++) {
    const b = y * w;
    const c1 = cy[y];
    const s1 = sy[y];
    const o = (y >> 1) * hw;
    for (let x = 0; x < w; x += 2) {
      // x + 1 may be the padding column (D there is the next row's first pixel × 0)
      const v0 = D[b + x];
      const v1 = x + 1 < w ? D[b + x + 1] : 0;
      const j = o + (x >> 1);
      re[j] += v0 * (cx[x] * c1 - sx[x] * s1) + v1 * (cx[x + 1] * c1 - sx[x + 1] * s1);
      im[j] -= v0 * (sx[x] * c1 + cx[x] * s1) + v1 * (sx[x + 1] * c1 + cx[x + 1] * s1);
    }
  }
  const sigma = 0.6 * period; // 1.2 periods at full resolution
  const RE = gaussFromBoxes(re, hw, hh, sigma);
  const IM = gaussFromBoxes(im, hw, hh, sigma);
  // block sums → means (×¼), then ×2 for the one-sided demodulation; amplitude cap
  const amp = re; // reuse
  for (let j = 0; j < amp.length; j++) {
    RE[j] *= 0.5;
    IM[j] *= 0.5;
    amp[j] = Math.hypot(RE[j], IM[j]);
  }
  const cap = 1.5 * quantile(amp, 0.75) + 1e-6;
  for (let j = 0; j < amp.length; j++) {
    if (amp[j] > cap) {
      const k = cap / amp[j];
      RE[j] *= k;
      IM[j] *= k;
    }
  }
  // remodulate and subtract (bilinear ×2 of the local amplitude / phase, streamed)
  const rows = upsampler([RE, IM], hw, hh, w);
  for (let y = 0; y < h; y++) {
    const [rr, ii] = rows(y);
    const b = y * w;
    const c1 = cy[y];
    const s1 = sy[y];
    for (let x = 0; x < w; x++) {
      const c = cx[x] * c1 - sx[x] * s1;
      const s = sx[x] * c1 + cx[x] * s1;
      P[b + x] -= strength * (rr[x] * c - ii[x] * s);
    }
  }
}

/**
 * Guided filter (He et al.) of the chroma planes with the luma as guide: in flat luma regions the
 * chroma becomes its local mean (colour moiré of any frequency is gone), across luma edges it
 * follows the edge (colour boundaries stay where they are). The "fast" variant: the linear
 * coefficients are computed at half resolution (box filters, O(N)) and applied at full
 * resolution to the full-resolution guide. Returns the coefficients (a, b per plane, half res).
 */
function guidedCoefficients(Ih: Float32Array, ps: Float32Array[], hw: number, hh: number, r: number, eps: number): Float32Array[] {
  const n = hw * hh;
  const meanI = boxBlur(Ih, hw, hh, r);
  const t = new Float32Array(n);
  for (let i = 0; i < n; i++) t[i] = Ih[i] * Ih[i];
  const varI = boxBlur(t, hw, hh, r);
  for (let i = 0; i < n; i++) varI[i] -= meanI[i] * meanI[i];
  const out: Float32Array[] = [];
  for (const p of ps) {
    const meanP = boxBlur(p, hw, hh, r);
    for (let i = 0; i < n; i++) t[i] = Ih[i] * p[i];
    const corr = boxBlur(t, hw, hh, r);
    const A = new Float32Array(n);
    const B = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const a = (corr[i] - meanI[i] * meanP[i]) / (varI[i] + eps);
      A[i] = a;
      B[i] = meanP[i] - a * meanI[i];
    }
    out.push(boxBlur(A, hw, hh, r), boxBlur(B, hw, hh, r));
  }
  return out;
}

/**
 * The strongest peaks, at most `max`, skipping any within 12 % of the frequency of a stronger one
 * (luma and chroma may report the same pattern; a notch follows ± ≈ 15 % around its frequency,
 * so it already takes those out).
 */
function distinctPeaks(peaks: MoirePeak[], max: number): MoirePeak[] {
  const out: MoirePeak[] = [];
  for (const p of peaks) {
    if (out.length >= max) break;
    const near = out.some((q) => {
      const tol = 0.12 * Math.hypot(q.fx, q.fy);
      return Math.hypot(q.fx - p.fx, q.fy - p.fy) < tol || Math.hypot(q.fx + p.fx, q.fy + p.fy) < tol;
    });
    if (!near) out.push(p);
  }
  return out;
}

/**
 * Per cell (`cs` px, among pixels ≥ 100 — lighter than half the paper): the median of `src` and
 * its spread up to the 85th percentile; then the median over each cell's 3 × 3 neighbourhood (a
 * cell with too little such paper takes its neighbours'). Returns the two cw × ch grids.
 */
function bandStats(src: Uint8Array, w: number, h: number, cs: number): [Float32Array, Float32Array] {
  const cw = Math.ceil(w / cs);
  const ch = Math.ceil(h / cs);
  const mid = new Float32Array(cw * ch).fill(-1);
  const spr = new Float32Array(cw * ch);
  const hist = new Int32Array(256);
  for (let cy = 0; cy < ch; cy++) {
    for (let cx = 0; cx < cw; cx++) {
      const x0 = cx * cs;
      const y0 = cy * cs;
      const x1 = Math.min(w, x0 + cs);
      const y1 = Math.min(h, y0 + cs);
      hist.fill(0);
      for (let y = y0; y < y1; y++) for (let i = y * w + x0, e = y * w + x1; i < e; i++) hist[src[i]]++;
      let count = 0;
      for (let v = 100; v < 256; v++) count += hist[v];
      if (count < 0.3 * (x1 - x0) * (y1 - y0)) continue;
      let v = 100;
      let acc = hist[100];
      while (acc < 0.5 * count && v < 255) acc += hist[++v];
      const m50 = v;
      while (acc < 0.85 * count && v < 255) acc += hist[++v];
      mid[cy * cw + cx] = m50;
      spr[cy * cw + cx] = v - m50;
    }
  }
  const out: Float32Array[] = [];
  const nb: number[] = [];
  for (const cell of [mid, spr]) {
    const sm = new Float32Array(cw * ch);
    for (let cy = 0; cy < ch; cy++) {
      for (let cx = 0; cx < cw; cx++) {
        nb.length = 0;
        for (let j = Math.max(0, cy - 1); j <= Math.min(ch - 1, cy + 1); j++) {
          for (let i = Math.max(0, cx - 1); i <= Math.min(cw - 1, cx + 1); i++) if (mid[j * cw + i] >= 0) nb.push(cell[j * cw + i]);
        }
        nb.sort((a, b) => a - b);
        sm[cy * cw + cx] = nb.length ? nb[nb.length >> 1] : cell === mid ? 200 : 0;
      }
    }
    out.push(sm);
  }
  return [out[0], out[1]];
}

/**
 * How surely a place of a small copy of the ground (luma, chroma offsets, share of bare ground) is the page's paper,
 * 0 … 1: not much darker than the paper around it, nor of another colour. The rest are pictures and coloured areas.
 */
function paperShare(y: Float32Array, r: Float32Array, b: Float32Array, g: Float32Array, w: number, h: number): Float32Array {
  const n = w * h;
  const data = new Uint8ClampedArray(4 * n);
  for (let i = 0, p = 0; i < n; i++, p += 4) {
    data[p + 3] = 255;
    if (!g[i]) continue; // print
    data[p] = y[i] + r[i];
    data[p + 1] = y[i] - (0.299 * r[i] + 0.114 * b[i]) / 0.587;
    data[p + 2] = y[i] + b[i];
  }
  // the paper's light changes from place to place, its colour does not: what the model tells of that is the colour of the
  // light side of the bands
  const { gw, gh, r: mr, g: mg, b: mb } = estimatePaper({ width: w, height: h, data });
  const light = new Float32Array(gw * gh);
  const red = new Float32Array(gw * gh);
  const blue = new Float32Array(gw * gh);
  for (let j = 0; j < light.length; j++) {
    light[j] = Math.max(1, 0.299 * mr[j] + 0.587 * mg[j] + 0.114 * mb[j]);
    red[j] = mr[j] / light[j] - 1;
    blue[j] = mb[j] / light[j] - 1;
  }
  const pr = red.sort()[light.length >> 1];
  const pb = blue.sort()[light.length >> 1];
  const unit = Math.max(w, h) / 600;
  const t = new Float32Array(n);
  const mean = (p: Float32Array): Float32Array => {
    for (let i = 0; i < n; i++) t[i] = p[i] * g[i];
    return gaussFromBoxes(t, w, h, 2.5 * unit);
  };
  const [ay, ar, ab, ag] = [mean(y), mean(r), mean(b), gaussFromBoxes(g, w, h, 2.5 * unit)];
  const step = (v: number): number => {
    const c = clamp(v, 0, 1);
    return c * c * (3 - 2 * c);
  };
  const other = new Uint8Array(n);
  for (let v = 0, i = 0; v < h; v++) {
    const row = Math.min(gh - 1, Math.floor(((v + 0.5) * gh) / h)) * gw;
    for (let u = 0; u < w; u++, i++) {
      const l = light[row + Math.min(gw - 1, Math.floor(((u + 0.5) * gw) / w))];
      const k = 1 / Math.max(1e-3, ag[i]);
      const away = Math.hypot(ar[i] * k - pr * l, ab[i] * k - pb * l);
      other[i] = 255 * (1 - step(((ay[i] * k) / l - 0.65) / 0.13) * (1 - step((away - 45) / 17)));
    }
  }
  // specks are the darkest places of a band; a light spot in a picture belongs to the picture
  const R = (r: number): number => Math.max(1, Math.round(r * unit));
  const area = dilate8(dilate8(dilate8(other, w, h, R(2), true), w, h, R(8)), w, h, R(4), true);
  return Float32Array.from(area, (v) => 1 - v / 255);
}

/**
 * A photographed screen's pattern (in place on Y and the chroma offsets cr, cb): found on the bare ground, taken off
 * everything by its light (`screenPattern`). The fine one of the luma at full size; the slow bands, and the pattern of
 * the colour, on small copies of the ground, print left out, and on the paper alone: the step to a picture or a coloured
 * area would pass for a band. (What is left of the fine pattern of the colour is below the reach of those copies: the
 * guided filter that follows smooths it.)
 */
function notchScreen(src: Uint8ClampedArray, Y: Float32Array, cr: Float32Array, cb: Float32Array, W: number, H: number, strength: number): void {
  const n = W * H;
  const tone = new Float32Array(n);
  for (let i = 0, p = 0; i < n; i++, p += 4) tone[i] = 0.25 * src[p] + 0.5 * src[p + 1] - 0.75 * src[p + 2];
  const { a: fine, bare, light } = screenPattern(Y, tone, W, H, "fine");
  // how much of it a pixel shows: all on the ground, however dark a trough of the pattern is; none where a pixel is dark
  // with the pattern taken off, too
  const share = light; // (in place, as is the page without the fine pattern)
  const calm = fine;
  for (let i = 0; i < n; i++) {
    const t = clamp(((Y[i] - fine[i]) / Math.max(1, light[i]) - 0.4) / 0.4, 0, 1);
    share[i] = t * t * (3 - 2 * t);
    calm[i] = Y[i] - fine[i] * share[i];
  }
  withoutGrain(calm, W, H);
  const hw = Math.ceil(W / 2);
  const hh = Math.ceil(H / 2);
  const qw = Math.ceil(hw / 2);
  const qh = Math.ceil(hh / 2);
  // (blurred on the way: the fine pattern must not come back as a slow one)
  const quarter = (p: Float32Array): Float32Array => half(gaussFromBoxes(half(p, W, H), hw, hh, 1.2), hw, hh);
  const g = quarter(bare);
  const t = new Float32Array(n);
  const ground = (p: Float32Array): Float32Array => {
    for (let i = 0; i < n; i++) t[i] = p[i] * bare[i];
    const q = quarter(t);
    for (let i = 0; i < q.length; i++) q[i] = g[i] > 0.02 ? q[i] / g[i] : 0;
    return q;
  };
  for (let i = 0; i < g.length; i++) if (g[i] <= 0.02) g[i] = 0;
  const [qy, qt, qr, qb] = [ground(calm), ground(tone), ground(cr), ground(cb)];
  const paper = paperShare(qy, qr, qb, g, qw, qh);
  for (let i = 0; i < g.length; i++) g[i] *= paper[i];
  const { a: slow } = screenPattern(qy, qt, qw, qh, "slow", g);
  const { a: r, b } = screenPattern(qr, qb, qw, qh, "colour", g);
  for (const plane of [slow, r, b]) for (let i = 0; i < plane.length; i++) plane[i] *= paper[i];
  const rows = upsampler([slow, r, b], qw, qh, W, 0.25, 0.25);
  for (let y = 0, i = 0; y < H; y++) {
    const [d, r1, b1] = rows(y);
    for (let x = 0; x < W; x++, i++) {
      const k = share[i];
      Y[i] += (calm[i] - d[x] * k - Y[i]) * strength;
      cr[i] -= r1[x] * k * strength;
      cb[i] -= b1[x] * k * strength;
    }
  }
}

/**
 * What `notchScreen` left of a photographed screen's bands on the paper (in place on Y and the
 * chroma offsets cr, cb; `page` = the page-scale copy of the page as it is now). Returns, row by
 * row, the paper's own colour (chroma offsets) and how far from it the print around is on average:
 * a coloured word is all of one colour, the tints that a screen leaves on black letters change from
 * one to the next and cancel out.
 *
 * Decided at the page scale (long side ≤ 1400, as the analysis — a full-size photo resolves the
 * bands' troughs as sharply as text strokes, and the same page must get the same treatment at any
 * size). The paper's local level and how far the bands swing: the median of the brightness
 * relative to the paper model (q, paper = 200) and its spread up to the 85th percentile, in cells
 * of 1/16 of the page (`bandStats` — the bright side of the bands is all bands, text only adds to
 * the dark side). Also on a slightly blurred copy (σ = 1 px: the bands' fine troughs fade more than
 * the text's strokes). A dim capture or glare lifts text and bands alike; a strong band region
 * raises the bar for text.
 *
 * Text: cores below the paper by more than 2.2 × the swing (blurred copy), grown by up to 3 px
 * through pixels below it by more than the swing — the light strokes and blurred edges of the same
 * glyphs; a band's troughs can be as dark, but they don't touch the text — then widened by a
 * pixel. Paper weight m: 1 down to 1.4 × the swing below the paper, 0 at the cores and for marks
 * lighter than the paper by more than 2 × the swing.
 *
 * Every paper pixel is replaced by the average of the paper around it — a normalized convolution
 * with the weights m (in 4 × 4 blocks: the averages are smooth): luma over σ = `sigma` px, colour
 * over 2.5 σ (the paper's own colour changes slowly, a screen's colour bands are broad). Where too
 * little paper is near (large dark areas) nothing changes, nor inside pictures, whose light parts are no
 * paper, nor in printed `tints`. A full-size page also keeps, near text, whatever is darker than the bands
 * could make it (a glyph's thin strokes can be lighter than the bands at the page scale).
 */
function flattenPaper(page: RgbaImage, Y: Float32Array, cr: Float32Array, cb: Float32Array, W: number, H: number, sigma: number, strength: number, tints: Tints | null): (y: number) => Float32Array[] {
  const w = page.width;
  const h = page.height;
  const n = w * h;
  const full = w !== W || h !== H;
  const pd = page.data;
  // brightness relative to the paper model, ×200 (255 = 1.275 and above)
  const model = estimatePaper(page);
  const { gw, gh } = model;
  const pl = new Float32Array(gw * gh);
  for (let i = 0; i < gw * gh; i++) pl[i] = Math.max(1, 0.299 * model.r[i] + 0.587 * model.g[i] + 0.114 * model.b[i]);
  const q = new Uint8Array(n);
  const gx = new Int32Array(w);
  for (let x = 0; x < w; x++) gx[x] = Math.min(gw - 1, Math.floor(((x + 0.5) * gw) / w));
  for (let y = 0; y < h; y++) {
    const row = Math.min(gh - 1, Math.floor(((y + 0.5) * gh) / h)) * gw;
    for (let x = 0, i = y * w, p = 4 * i; x < w; x++, i++, p += 4) {
      const v = (200 * (0.299 * pd[p] + 0.587 * pd[p + 1] + 0.114 * pd[p + 2])) / pl[row + gx[x]];
      q[i] = v >= 255 ? 255 : v;
    }
  }
  const qb = binomialBlur8(q, w, h, 5);
  const cs = Math.max(16, Math.round(Math.max(w, h) / 16));
  const cw = Math.ceil(w / cs);
  const ch = Math.ceil(h / cs);
  const [mc, sc] = bandStats(q, w, h, cs);
  const [mcb, scb] = bandStats(qb, w, h, cs);
  for (let i = 0; i < cw * ch; i++) mcb[i] -= Math.max(6, 2.2 * scb[i] + 2); // core level
  const mid = upsamplePlane(mc, cw, ch, w, h);
  const spr = upsamplePlane(sc, cw, ch, w, h);
  const coreLevel = upsamplePlane(mcb, cw, ch, w, h);
  // text: cores, grown by up to 3 px (breadth-first) through darker pixels
  const text = new Uint8Array(n);
  const queue = new Int32Array(n);
  let qn = 0;
  for (let i = 0; i < n; i++) {
    if (qb[i] < coreLevel[i]) {
      text[i] = 1;
      queue[qn++] = i;
    }
  }
  for (let step = 0, head = 0; step < 3; step++) {
    const end = qn;
    for (; head < end; head++) {
      const i = queue[head];
      const x = i % w;
      const y = (i - x) / w;
      for (let dy = -1; dy <= 1; dy++) {
        const yy = y + dy;
        if (yy < 0 || yy >= h) continue;
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx;
          if (xx < 0 || xx >= w) continue;
          const j = yy * w + xx;
          if (text[j] || q[j] >= mid[j] - Math.max(4, spr[j] + 2)) continue;
          text[j] = 1;
          queue[qn++] = j;
        }
      }
    }
  }
  // near text (within 4 px) a full-size page keeps whatever is darker than the bands could make it
  const keep = new Float32Array(full ? n : 0);
  if (full) {
    const near = dilate8(text, w, h, 4);
    for (let i = 0; i < n; i++) keep[i] = near[i] ? 1.6 * spr[i] + 3 : 1e9;
  }
  const wide = dilate8(text, w, h, 1);
  // paper weight, and its weighted sums in 4 × 4 blocks (the averages are smooth: σ ≥ 1.2 % of the
  // page), blurred; averages = blurred sums ÷ blurred weights
  const m = new Float32Array(n);
  const pictures = pictureWeights(model, w, h);
  const bw = Math.ceil(w / 4);
  const bh = Math.ceil(h / 4);
  const sw = new Float32Array(bw * bh);
  const sy = new Float32Array(bw * bh);
  const sr = new Float32Array(bw * bh);
  const sb = new Float32Array(bw * bh);
  for (let y = 0; y < h; y++) {
    const o = (y >> 2) * bw;
    for (let x = 0, i = y * w, p = 4 * i; x < w; x++, i++, p += 4) {
      const dq = mid[i] - q[i];
      if (wide[i] || -dq > Math.max(25, 2 * spr[i] + 10)) continue;
      const core = Math.max(6, 2.2 * spr[i] + 2);
      const fullAt = Math.min(core - 2, Math.max(4, 1.4 * spr[i] + 2));
      const t = (core - dq) / (core - fullAt);
      const mi = (t >= 1 ? 1 : t <= 0 ? 0 : t * t * (3 - 2 * t)) * (1 - pictures[i] / 255);
      if (!mi) continue;
      m[i] = mi;
      const yv = 0.299 * pd[p] + 0.587 * pd[p + 1] + 0.114 * pd[p + 2];
      const j = o + (x >> 2);
      sw[j] += mi;
      sy[j] += mi * yv;
      sr[j] += mi * (pd[p] - yv);
      sb[j] += mi * (pd[p + 2] - yv);
    }
  }
  const s = (sigma * w) / W / 4;
  for (let i = 0; tints && i < bw * bh; i++) {
    const k = 1 - tints.share[i];
    sw[i] *= k;
    sy[i] *= k;
    sr[i] *= k;
    sb[i] *= k;
  }
  const g = gaussFromBoxes(sw, bw, bh, s);
  const ay = gaussFromBoxes(sy, bw, bh, s);
  const g2 = gaussFromBoxes(sw, bw, bh, 2.5 * s);
  const ar = gaussFromBoxes(sr, bw, bh, 2.5 * s);
  const ab = gaussFromBoxes(sb, bw, bh, 2.5 * s);
  for (let i = 0; i < bw * bh; i++) {
    const gi = g[i];
    const g2i = g2[i];
    ay[i] = gi > 1e-3 ? ay[i] / gi : 0;
    ar[i] = g2i > 1e-3 ? ar[i] / g2i : 0;
    ab[i] = g2i > 1e-3 ? ab[i] / g2i : 0;
    g[i] = Math.min(1, gi / 2.4) * (tints ? 1 - tints.share[i] : 1); // reliable with ≥ 15 % paper around (a block holds 16 pixels)
  }
  // the colour of the print around, against the paper's: the darker or the more coloured a pixel, the more it counts
  const iw = new Float32Array(bw * bh);
  const ir = new Float32Array(bw * bh);
  const ib = new Float32Array(bw * bh);
  for (let y = 0; y < h; y++) {
    const o = (y >> 2) * bw;
    for (let x = 0, p = 4 * y * w; x < w; x++, p += 4) {
      const j = o + (x >> 2);
      if (!g2[j]) continue;
      const yv = 0.299 * pd[p] + 0.587 * pd[p + 1] + 0.114 * pd[p + 2];
      const er = pd[p] - yv - ar[j];
      const eb = pd[p + 2] - yv - ab[j];
      const k = Math.min(1, Math.max(0, ay[j] - yv - 20) / 40 + Math.max(0, Math.abs(er) + Math.abs(eb) - 8) / 30);
      iw[j] += k;
      ir[j] += k * er;
      ib[j] += k * eb;
    }
  }
  const aw = gaussFromBoxes(iw, bw, bh, 2 * s);
  const cr2 = gaussFromBoxes(ir, bw, bh, 2 * s);
  const cb2 = gaussFromBoxes(ib, bw, bh, 2 * s);
  for (let i = 0; i < bw * bh; i++) {
    const k = aw[i] > 1e-2 ? 1 / aw[i] : 0;
    cr2[i] *= k;
    cb2[i] *= k;
  }
  const fine = upsampler(full ? [m, keep] : [m], w, h, W, w / W, h / H);
  const smooth = upsampler([g, ay, ar, ab], bw, bh, W, w / W / 4, h / H / 4);
  for (let y = 0; y < H; y++) {
    const [mf, kp] = fine(y);
    const [rel, py, pr, pb] = smooth(y);
    for (let x = 0, i = y * W; x < W; x++, i++) {
      const t = mf[x] * rel[x] * strength;
      if (t <= 0) continue;
      const yv = Y[i];
      const a = py[x];
      if (full && 200 * (a - yv) > kp[x] * a) continue;
      Y[i] = yv + (a - yv) * t;
      cr[i] += (pr[x] - cr[i]) * t;
      cb[i] += (pb[x] - cb[i]) * t;
    }
  }
  return upsampler([ar, ab, cr2, cb2], bw, bh, W, w / W / 4, h / H / 4);
}

/**
 * Reduce moiré. A pattern covering the page: its strongest peaks are notched out of the luma (text
 * and edges stay sharp). A photographed screen (colour texture ≥ 4, or waves): the pattern is taken out
 * window by window, with its colour as the guide (`notchScreen`), and what is left of it on the
 * paper is replaced by the surrounding paper's average, luma and colour (`flattenPaper`). Then
 * chroma is guided-filtered by the cleaned luma (colour moiré and its tint on the text go, colour
 * edges stay). Halftone print: the screened areas are descreened. A page without a strong peak
 * (prominence ≥ `minProminence`) or a screen's colour texture comes back unchanged (copy). Pass
 * `analysis` (from `analyzeMoire(img)`) to skip re-analysing.
 */
export function reduceMoire(img: RgbaImage, opts: MoireOptions = {}, analysis?: MoireAnalysis): RgbaImage {
  assertImage(img, "reduceMoire");
  return reduceMoireWith(img, opts, analysis);
}

/** Broad waves out, everything else as it was (`waveGains`). */
function withoutWaves(img: RgbaImage, page: RgbaImage, size: number, strength: number): RgbaImage {
  const { width: W, height: H } = img;
  const out = new Uint8ClampedArray(img.data);
  const field = waveGains(page, size);
  if (field) {
    const rows = upsampler(field.gains, field.w, field.h, W, page.width / W / 4, page.height / H / 4);
    for (let y = 0, p = 0; y < H; y++) {
      const [r, g, b] = rows(y);
      for (let x = 0; x < W; x++, p += 4) {
        out[p] *= 1 + strength * (r[x] - 1);
        out[p + 1] *= 1 + strength * (g[x] - 1);
        out[p + 2] *= 1 + strength * (b[x] - 1);
      }
    }
  }
  return { width: W, height: H, data: out };
}

/** @internal `reduceMoire`; `copy` gives the `measuringCopy` of `img`. */
export function reduceMoireWith(img: RgbaImage, opts: MoireOptions = {}, analysis?: MoireAnalysis, copy = () => measuringCopy(img)): RgbaImage {
  const W = img.width;
  const H = img.height;
  const n = W * H;
  const strength = clamp(opts.strength ?? 1, 0, 1);
  const minProm = opts.minProminence ?? 16;
  const done = native()?.withoutMoire(img, strength, minProm, !!opts.known, analysis);
  if (done) return done;
  let page: RgbaImage | undefined;
  let a = analysis ?? moireAnalysis(img, 8, false, undefined, copy);
  const strong = (p: MoirePeak) => p.prominence >= minProm && p.period >= 2.2;
  const waves = a.waves || (opts.known && (a.texture ?? 0) < SCREEN_TEXTURE && !a.peaks.some(strong) ? 2 : 0);
  if (waves && strength > 0) {
    img = withoutWaves(img, copy(), waves, strength);
    const smooth = (page = measuringCopy(img));
    a = moireAnalysis(img, 8, false, true, () => smooth);
  }
  const src = img.data;
  const out = new Uint8ClampedArray(src);
  // rainbow bands across the page (a screen), with or without spectral peaks
  const bands = (a.texture ?? 0) >= SCREEN_TEXTURE || waves > 0;
  if ((!a.peaks.some(strong) && !bands) || strength === 0) return { width: W, height: H, data: out };
  // notch and descreen need the exact frequencies at this resolution: a large page was measured on
  // a smaller copy, which cannot see (or aliases) its finest patterns
  const exact = (a.coverage >= 0.6 || !bands) && Math.max(W, H) > MEASURE_SIDE ? moireAnalysis(img, 8, true) : a;
  const peaks = exact.peaks.filter(strong);
  const Y = new Float32Array(n);
  for (let i = 0, p = 0; i < n; i++, p += 4) Y[i] = 0.299 * src[p] + 0.587 * src[p + 1] + 0.114 * src[p + 2];
  // Halftone (a print screen: the pattern is only inside pictures, not across the page): descreen
  // the screened areas with a blur at the screen scale — text on paper is not touched. (Peaks
  // near Nyquist are aliased harmonics of the screen; the fundamentals set the blur.)
  if (a.coverage < 0.6 && !bands) {
    const screen = peaks.filter((p) => p.period >= 2.5 && p.period <= 8);
    if (screen.length) return descreen(img, Y, screen, strength);
  }
  // luma: notch the strongest distinct patterns — a chroma pattern has a luma component too
  // (green / magenta stripes differ in brightness), and the guided chroma filter below can only
  // flatten colour where the luma is flat. Only a pattern that covers the page has one frequency
  // to notch: a screen's curved bands drift, `notchScreen` follows them from window to window.
  const lumaPeaks = a.coverage >= 0.6 && !bands ? distinctPeaks(peaks, 6) : [];
  // local mean removed at the longest period (a shorter base would keep part of the longer
  // patterns in the mean, and they would only be partly notched)
  const D = new Float32Array(n);
  if (lumaPeaks.length) {
    const pMax = Math.max(...lumaPeaks.map((p) => p.period));
    const base = gaussFromBoxes(Y, W, H, 0.7 * pMax);
    for (let i = 0; i < n; i++) D[i] = Y[i] - base[i];
    for (const p of lumaPeaks) notch(Y, D, W, H, p.fx, p.fy, strength);
  }
  // chroma offsets from the original luma
  const cr = D; // reuse
  const cb = new Float32Array(n);
  for (let i = 0, p = 0; i < n; i++, p += 4) {
    const y0 = 0.299 * src[p] + 0.587 * src[p + 1] + 0.114 * src[p + 2];
    cr[i] = src[p] - y0;
    cb[i] = src[p + 2] - y0;
  }
  // a screen: its pattern out, then the paper flattened (σ ≈ 1.2 % of the page, ≥ 2 band periods)
  const pBand = bands ? a.texturePeriod ?? 0 : 0;
  let paperTone: ((y: number) => Float32Array[]) | null = null;
  let tints: Tints | null = null;
  if (bands) {
    page ??= copy();
    tints = printedTints(page, pBand * measuringScale(W, H));
    notchScreen(src, Y, cr, cb, W, H, strength);
    for (let i = 0, p = 0; i < n; i++, p += 4) {
      out[p] = Y[i] + cr[i];
      out[p + 1] = Y[i] - (0.299 * cr[i] + 0.114 * cb[i]) / 0.587;
      out[p + 2] = Y[i] + cb[i];
    }
    paperTone = flattenPaper(measuringCopy({ width: W, height: H, data: out }), Y, cr, cb, W, H, Math.max(0.012 * Math.max(W, H), 2 * pBand), strength, tints);
  }
  // chroma: guided filter over ≈ 2 periods (half resolution: window 4r + 2 px) of the screen's
  // bands (its texture period), else of the longest pattern
  const pLong = peaks.length ? Math.max(...peaks.map((p) => p.period)) : 16;
  const r = pBand > 0 ? clamp(Math.round(pBand / 2), 2, 16) : clamp(Math.round(pLong / 2), 2, 8);
  const eps = 144; // luma variance below (12 levels)² counts as flat
  const hw = Math.ceil(W / 2);
  const hh = Math.ceil(H / 2);
  const [Ar, Br, Ab, Bb] = guidedCoefficients(half(Y, W, H), [half(cr, W, H), half(cb, W, H)], hw, hh, r, eps);
  const rows = upsampler([Ar, Br, Ab, Bb], hw, hh, W);
  // what is left of a screen's colours on the letters: a tint weaker than this (against the paper) goes, and so does a
  // stronger one that the print around does not have; one seven times as strong is the text's own in any case
  const tint = 8 + 0.2 * Math.min(25, a.texture ?? 0);
  const ramp = (v: number): number => {
    const t = clamp(v - 1, 0, 1);
    return t * t * (3 - 2 * t);
  };
  for (let y = 0; y < H; y++) {
    const [ar, br, ab, bb] = rows(y);
    const tone = paperTone?.(y);
    for (let x = 0, i = y * W, p = i * 4; x < W; x++, i++, p += 4) {
      const yv = Y[i];
      const r0 = cr[i];
      const b0 = cb[i];
      let dr = r0 + (ar[x] * yv + br[x] - r0) * strength;
      let db = b0 + (ab[x] * yv + bb[x] - b0) * strength;
      if (tone) {
        const er = dr - tone[0][x];
        const eb = db - tone[1][x];
        const e = Math.hypot(er, eb) / tint;
        const own = 1 - strength * (1 - Math.max(ramp(e + 0.5) * ramp(Math.hypot(tone[2][x], tone[3][x]) / (0.5 * tint)), ramp(e / 3.5)));
        dr = tone[0][x] + er * own;
        db = tone[1][x] + eb * own;
      }
      out[p] = yv + dr;
      out[p + 1] = yv - (0.299 * dr + 0.114 * db) / 0.587;
      out[p + 2] = yv + db;
    }
  }
  const result = { width: W, height: H, data: out };
  if (page && waves) keepColoured(img, page, tints, result);
  else if (page && tints) giveBack(tints, lostColour(tints, page, measuringCopy(result)), result, strength);
  return result;
}

/**
 * A page that has little of a screen's fine pattern keeps its pictures and tints as they are (`img`, the broad waves
 * taken off; `page`: its measuring copy): smoothed, a grey wall in a picture passes for paper in the shade. (What is
 * paper all over once the pattern is off was no picture: letters close together with a wave across.)
 */
function keepColoured(img: RgbaImage, page: RgbaImage, tints: Tints | null, repaired: RgbaImage): void {
  const { width: W, height: H, data: src } = img;
  const out = repaired.data;
  const w = Math.ceil(page.width / 4);
  const h = Math.ceil(page.height / 4);
  const model = paperOf(page);
  const { gw, gh } = model;
  const pictures = pictureGrid(model);
  const now = estimatePaper(measuringCopy(repaired)).paper;
  const { labels, count } = labelComponents(pictures.map((v) => (v > 127 ? 1 : 0)), gw, gh);
  const [all, still] = [new Uint32Array(count + 1), new Uint32Array(count + 1)];
  for (let i = 0; i < labels.length; i++) {
    all[labels[i]]++;
    if (!now[i]) still[labels[i]]++;
  }
  const none = (l: number): boolean => l > 0 && still[l] < 0.25 * all[l];
  const beside = dilate8(Uint8Array.from(labels, (l) => (none(l) ? 255 : 0)), gw, gh, 3);
  const keep = upsamplePlane(Float32Array.from(pictures, (v, i) => (none(labels[i]) || (!labels[i] && beside[i]) ? 0 : v / 255)), gw, gh, w, h);
  if (tints) for (let i = 0; i < keep.length; i++) keep[i] = Math.max(keep[i], tints.share[i]);
  const rows = upsampler([keep], w, h, W, measuringScale(W, H) / 4, measuringScale(W, H) / 4);
  for (let y = 0, p = 0; y < H; y++) {
    const [k] = rows(y);
    for (let x = 0; x < W; x++, p += 4) {
      if (k[x] <= 0) continue;
      for (let c = 0; c < 3; c++) out[p + c] += (src[p + c] - out[p + c]) * k[x];
    }
  }
}

/** Colour (`lostColour`) added to what is printed in tints. */
function giveBack(tints: Tints, lost: Float32Array[], { width: W, height: H, data }: RgbaImage, strength: number): void {
  const rows = upsampler(lost, tints.w, tints.h, W, measuringScale(W, H) / 4, measuringScale(W, H) / 4);
  for (let y = 0, p = 0; y < H; y++) {
    const [red, blue] = rows(y);
    for (let x = 0; x < W; x++, p += 4) {
      if (!red[x] && !blue[x]) continue;
      const k = (strength * (0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2])) / 255;
      const [r, b] = [k * red[x], k * blue[x]];
      data[p] += r;
      data[p + 1] -= (0.299 * r + 0.114 * b) / 0.587;
      data[p + 2] += b;
    }
  }
}

/** Pixels of the measuring copy per pixel of a page of this size. */
const measuringScale = (w: number, h: number): number => Math.min(1, MEASURE_SIDE / Math.max(w, h));

/**
 * Where is the halftone? A print screen is periodic with a constant phase over many periods, so
 * demodulating at its frequencies and averaging *coherently* over ≈ 3 periods recovers most of the
 * local detail energy; text and photo edges are broadband — only a small share of their energy
 * falls at those frequencies. Weight = share of the local detail energy in the screen
 * frequencies (0.3 … 0.5 → 0 … 1); inside pictures (`pic`, non-paper in the paper model) any
 * fine texture also counts. Half resolution, smoothed so the blend has no seam.
 */
function halftoneWeights(
  Y: Float32Array,
  w: number,
  h: number,
  peaks: MoirePeak[],
  pic: Uint8Array,
): { wt: Float32Array; hw: number; hh: number } {
  const hw = Math.ceil(w / 2);
  const hh = Math.ceil(h / 2);
  const n2 = hw * hh;
  const pMax = Math.max(...peaks.map((p) => p.period));
  const base = gaussFromBoxes(Y, w, h, 0.7 * pMax);
  const D = new Float32Array(w * h);
  const e = new Float32Array(n2);
  for (let y = 0; y < h; y++) {
    const b = y * w;
    const o = (y >> 1) * hw;
    for (let x = 0; x < w; x++) {
      const v = Y[b + x] - base[b + x];
      D[b + x] = v;
      e[o + (x >> 1)] += v * v;
    }
  }
  const E = gaussFromBoxes(e, hw, hh, 1.5 * pMax);
  const screen = new Float32Array(n2);
  const re = new Float32Array(n2);
  const im = new Float32Array(n2);
  const cx = new Float32Array(w);
  const sx = new Float32Array(w);
  for (const p of peaks) {
    re.fill(0);
    im.fill(0);
    for (let x = 0; x < w; x++) {
      cx[x] = Math.cos(2 * Math.PI * p.fx * x);
      sx[x] = Math.sin(2 * Math.PI * p.fx * x);
    }
    for (let y = 0; y < h; y++) {
      const c1 = Math.cos(2 * Math.PI * p.fy * y);
      const s1 = Math.sin(2 * Math.PI * p.fy * y);
      const b = y * w;
      const o = (y >> 1) * hw;
      for (let x = 0; x < w; x++) {
        const v = D[b + x];
        const j = o + (x >> 1);
        re[j] += v * (cx[x] * c1 - sx[x] * s1);
        im[j] -= v * (sx[x] * c1 + cx[x] * s1);
      }
    }
    // 3 periods coherent average (half resolution: σ = 1.5 periods); block sums (×¼) and the
    // one-sided demodulation (×2) → amplitude A of the sinusoid; its mean energy is A² / 2
    const RE = gaussFromBoxes(re, hw, hh, 1.5 * p.period);
    const IM = gaussFromBoxes(im, hw, hh, 1.5 * p.period);
    for (let j = 0; j < n2; j++) screen[j] += 0.125 * (RE[j] * RE[j] + IM[j] * IM[j]);
  }
  const wt = new Float32Array(n2);
  for (let hy = 0; hy < hh; hy++) {
    const py = Math.min(h - 1, 2 * hy + 1) * w;
    for (let hx = 0; hx < hw; hx++) {
      const j = hy * hw + hx;
      // E: block sums of D² → mean ×4; + paper / sensor noise floor (σ ≈ 2 levels)
      const e2 = 0.25 * E[j];
      const share = screen[j] / (e2 + 4);
      let t = clamp((share - 0.3) / 0.2, 0, 1);
      // inside pictures (non-paper in the paper model) any fine texture counts: dark and
      // multi-ink areas spread their energy over screens at more angles than are tested
      const busy = clamp((Math.sqrt(e2) - 4) / 4, 0, 1) * (pic[py + Math.min(w - 1, 2 * hx + 1)] / 255);
      if (busy > t) t = busy;
      wt[j] = t;
    }
  }
  // close small gaps (dark / light areas of a picture where the dots merge) and soften the seam
  const sm = gaussFromBoxes(wt, hw, hh, 2 * pMax);
  for (let j = 0; j < n2; j++) wt[j] = Math.min(1, 1.6 * sm[j]);
  return { wt, hw, hh };
}

/**
 * Descreen halftone areas: Gaussian blur at the screen period (σ ≈ 0.5 · period: the rosette
 * goes, edges soften by about that much) blended in where the screen is (`halftoneWeights`).
 * Paper and text outside the screened areas keep every pixel.
 */
function descreen(img: RgbaImage, Y: Float32Array, peaks: MoirePeak[], strength: number): RgbaImage {
  const W = img.width;
  const H = img.height;
  const n = W * H;
  const src = img.data;
  const out = new Uint8ClampedArray(src);
  // each ink has its own screen (angle, ruling): test the strongest distinct frequencies
  const pic = pictureWeights(estimatePaper(img), W, H);
  const { wt, hw, hh } = halftoneWeights(Y, W, H, distinctPeaks(peaks, 6), pic);
  for (let j = 0; j < wt.length; j++) wt[j] *= strength;
  const sigma = 0.5 * Math.max(...peaks.map((p) => p.period));
  const plane = Y; // reuse (the caller is done with it)
  for (let c = 0; c < 3; c++) {
    for (let i = 0, p = c; i < n; i++, p += 4) plane[i] = src[p];
    const blurred = gaussFromBoxes(plane, W, H, sigma);
    const rows = upsampler([wt], hw, hh, W);
    for (let y = 0; y < H; y++) {
      const [k] = rows(y);
      for (let x = 0, i = y * W, p = i * 4 + c; x < W; x++, i++, p += 4) {
        const ki = k[x];
        if (ki > 0.004) out[p] = src[p] + (blurred[i] - src[p]) * ki;
      }
    }
  }
  return { width: W, height: H, data: out };
}
