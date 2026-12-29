/**
 * Page cleanup filters (§8.3 step 1, §8.2.2) — the "scan look" applied after perspective
 * correction (see `FilterMode` for the list), plus `auto`, shadow removal, Sauvola binarization,
 * whiteboard enhancement and ruled-line fading.
 *
 * Every mode except `original` first takes off the grain that white paper would show (grain.ts),
 * divides the page by a paper/illumination model (shading, shadows and colour cast gone, see
 * internal/paper.ts) and then applies its own tone curve, luma-only sharpening and colour handling
 * (internal/look.ts) or threshold (internal/ink.ts).
 */
import type { Rgb, RgbaImage } from "./types.ts";
import { calmPage } from "./grain.ts";
import { histogram256, histPercentile, maxFilter } from "./internal/channel.ts";
import { estimatePaperBackground, forEachBackgroundRow } from "./internal/background.ts";
import { areasOf, barsOf, outline, paleBars, pixelsOf } from "./internal/bars.ts";
import { chromaMagnitude } from "./internal/chroma.ts";
import { type Fills, PLAIN, REVERSED, SOLID_AREA, TINT } from "./internal/fills.ts";
import { colourInk, inkMask, type InkPage, inkPage, paintColourInk, printMask, solidGrid, vividInk, withoutColour } from "./internal/ink.ts";
import { printed, renderLevels, renderLook } from "./internal/look.ts";
import { maxRect } from "./internal/morph.ts";
import { native } from "./internal/native.ts";
import { estimatePaper, normalizeToPaper, PAGE_PAPER, type PaperModel, paperOf, Upsampler } from "./internal/paper.ts";
import { photoModel } from "./internal/photograph.ts";
import { packedPixels, unpackedPixels } from "./internal/resample.ts";
import { levelsLut, pictureGrid, sCurveLut } from "./internal/scan.ts";
import { lumaAt, sparsePage, type SparsePage, statsOfHistogram, type ToneStats } from "./internal/sparse.ts";
import { markCells, type TintedPage, tintedPage } from "./internal/tinted.ts";
import { assertImage, chromaOf, clamp, lumaOf, newImage } from "./internal/util.ts";
import { type HandwritingSegmentation, removeHandwriting } from "./handwriting.ts";
import { asPhoto, bigPrint, brightenPage, edgeSteepness, exposure, flipLuma, inkContrast, isDark, isMono, isPage, largePictures, negative, shadowFreePage, STILL } from "./looks.ts";
import { FILTER_INFO, type FilterMode, type ResolvedFilter } from "./modes.ts";
import { analyzeMoire } from "./moire.ts";
import { removeWatermark } from "./watermark.ts";

export { FILTER_INFO, FILTER_MODES, type FilterInfo, type FilterKind, type FilterMode, type FilterUse, type ResolvedFilter } from "./modes.ts";
export { estimatePaperBackground, type PaperBackground } from "./internal/background.ts";

/**
 * Divide each channel by the estimated local paper color → even white paper, no shadows or
 * color cast; ink keeps its hue. Photos, fills and dark blocks are protected (their background
 * is interpolated from the surrounding paper).
 */
export function removeShadows(img: RgbaImage, opts: { whitePoint?: number } = {}): RgbaImage {
  assertImage(img, "removeShadows");
  const paper = paperOf(img);
  const white = opts.whitePoint ?? 0.94;
  return native()?.even(img, white) ?? normalizeToPaper(img, photoModel(paper), white);
}

export interface AutoFilterAnalysis {
  mode: ResolvedFilter;
  /** Fraction of the page in solid colour (photos, logos, coloured fills). */
  colorFraction: number;
  /** Fraction of the page in solid mid-gray areas (photos, gray fills). */
  midtoneFraction: number;
  /** Fraction of the page covered by thin coloured ink (stamps, seals, signatures, coloured pens). */
  colorInkFraction: number;
  /** Fraction covered by dark (text) ink. */
  inkFraction: number;
  /**
   * Fine texture on blank paper (RMS grey levels, relative to the paper; ≈ 2–7 on camera photos of
   * paper, 8–17 on photos of screens). 0 on pages that are mostly picture (not measured).
   */
  paperTexture: number;
  /** Which rule picked `mode` (stable ids, for logs / UI hints). */
  reason: "photo_page" | "color_content" | "color_ink" | "gray_content" | "text" | "moire";
}

export interface AutoFilterOptions {
  /**
   * Moiré score of the page this image was made from, e.g. `autoFix(…).analysis.moire.score`
   * (≥ 0.5: a photo of a screen). Such a page no longer shows its pattern, but where a lamp was
   * reflected its text stays pale, and more contrast would tear the thin strokes there.
   */
  moire?: number;
  /**
   * Whether it is a photograph: nothing on it counts as paper then but a blank border. Left out, the picture
   * tells by itself, and in doubt it is a page. For what the user says, and to give all sizes of a picture the
   * same answer (`isPhotograph`).
   */
  photo?: boolean;
}

/**
 * Is it a photograph (true) or a page (false) to the looks and fixes? Undefined: it has no paper to speak of,
 * which makes no difference to them. Sizes of a picture can differ in a close case: take the answer on the one
 * that is shown and hand it to all of them (`photo`).
 */
export function isPhotograph(img: RgbaImage): boolean | undefined {
  assertImage(img, "isPhotograph");
  const { photo, paperFraction } = paperOf(img);
  return photo ? true : paperFraction >= PAGE_PAPER ? false : undefined;
}

/**
 * Decide the best concrete mode for `auto` (deterministic, 640 px analysis copy):
 *  1. A photograph (see internal/photograph.ts), or ≥ 35 % of the page is picture (solid colour + solid
 *     mid-gray), and there is hardly any print on the paper around it (below 0.3 % of the page; a
 *     caption) → `enhance` (natural photo).
 *  2. A photographed screen gets no more contrast than it needs: `grayscale` (its rainbow bands
 *     read worse than gray), `color` when it has solid colour ≥ 0.3 %. That is a page whose blank
 *     paper carries a fine pattern (paper texture ≥ 10, or ≥ 8 with `analyzeMoire` score ≥ 0.5;
 *     camera photos of paper stay below 8, so they never pay for the moiré analysis) — or one that
 *     had a pattern (`opts.moire` ≥ 0.5) and came out of the repair with a good part of it left, or
 *     with nothing but pale print. On calm paper a repaired screen is a page like any other.
 *  3. Everything else → `clear`: small print stays smooth, faint print and print under glare comes
 *     up, logos, seals and signatures keep their colour, gray photos their tones — and all pages of
 *     a document look alike. Never black and white by itself: a 1-bit page of small print looks
 *     like a fax, and text recognition makes four to ten times the mistakes on it.
 */
export function analyzeFilter(img: RgbaImage, opts: AutoFilterOptions = {}): AutoFilterAnalysis {
  assertImage(img, "analyzeFilter");
  const page = withoutGrain(img, opts);
  return analyzePage(page, paperOf(page), opts);
}

function analyzePage(page: RgbaImage, paper: PaperModel, opts: AutoFilterOptions): AutoFilterAnalysis {
  return native()?.analyze(page, opts, () => hasPattern(page)) ?? analyzeWithModel(photoModel(paper, opts.photo), page, opts.moire);
}

const hasPattern = (img: RgbaImage): boolean => analyzeMoire(img).score >= 0.5;

/** What the looks work on: a page without grain that would show (`autoFix` has seen to that already, if it ran before); a photograph, and a page that had a screen's pattern, as it is. */
const withoutGrain = (img: RgbaImage, opts: AutoFilterOptions): RgbaImage => calmPage(img, photoModel(paperOf(img), opts.photo), (opts.moire ?? 0) >= 0.5 || undefined);

/**
 * Fine texture on blank paper: RMS of green − its 5×5 mean (relative to the local paper level) on
 * every 8th row, at pixels whose neighbourhood is bright paper (no ink, paper cells of the model).
 * Camera noise, JPEG and paper grain give ≈ 2–7; the pixel grid / moiré of a photographed screen
 * 8–17. O(pixels / 8 · 5) reads.
 */
function paperTexture(img: RgbaImage, model: PaperModel): number {
  const w = img.width;
  const h = img.height;
  const d = img.data;
  const { gw, gh } = model;
  const sx = gw / w;
  const sy = gh / h;
  const cs = new Int32Array(w);
  let s2 = 0;
  let c = 0;
  for (let y = 4; y < h - 3; y += 8) {
    for (let x = 0, p = ((y - 2) * w) * 4 + 1; x < w; x++, p += 4) {
      cs[x] = d[p] + d[p + 4 * w] + d[p + 8 * w] + d[p + 12 * w] + d[p + 16 * w];
    }
    const row = Math.min(gh - 1, (y * sy) | 0) * gw;
    let run = cs[0] + cs[1] + cs[2] + cs[3] + cs[4];
    for (let x = 2; x < w - 3; x++) {
      if (x > 2) run += cs[x + 2] - cs[x - 3];
      if (x & 1) continue;
      const cell = row + Math.min(gw - 1, (x * sx) | 0);
      if (!model.paper[cell]) continue;
      const pg = model.g[cell];
      const g = d[(y * w + x) * 4 + 1];
      const m = run / 25;
      if (g < 0.85 * pg || m < 0.85 * pg) continue;
      const r = ((g - m) * 255) / pg;
      s2 += r * r;
      c++;
    }
  }
  return c >= 500 ? Math.sqrt(s2 / c) : 0;
}

/**
 * Is there more between paper and print than belongs there? True when 28 % of the places on the paper (8 × 8 cells, about
 * a word) have as their darkest pixel one of 160 … 200: what a repair has left of a screen's pattern, or a page of pale
 * print, which more contrast would not serve either. Of 62 photographed screens 1 … 23 % where the repair left calm paper.
 */
function halfway({ model, darkest }: SparsePage): boolean {
  const { gw, gh, paper } = model;
  let places = 0;
  let between = 0;
  for (let y = 0; y + 8 <= gh; y += 8) {
    for (let x = 0; x + 8 <= gw; x += 8) {
      let low = 255;
      let blank = 0;
      for (let j = 0; j < 8; j++) {
        for (let k = (y + j) * gw + x, e = k + 8; k < e; k++) {
          if (!paper[k]) continue;
          blank++;
          if (darkest[k] < low) low = darkest[k];
        }
      }
      if (blank < 32) continue;
      places++;
      if (low >= 160 && low < 200) between++;
    }
  }
  return between >= 0.28 * places;
}

/** `analyzeFilter` on the paper model's 640 px working copy (shared with the filter itself). */
function analyzeWithModel(model: PaperModel, img: RgbaImage, moireHint = 0): AutoFilterAnalysis {
  const page = sparsePage(img, model);
  const { mean, luma } = page;
  const w = model.gw;
  const h = model.gh;
  const n = w * h;
  const tint = chromaMagnitude(mean, luma, w, h);
  const colored = new Uint8Array(n);
  const mid = new Uint8Array(n);
  const hist = new Int32Array(256);
  let colorInk = 0;
  for (let i = 0; i < n; i++) {
    const p = mean[i];
    const y = luma[i];
    hist[y]++;
    const r = p & 255;
    const g = (p >>> 8) & 255;
    const b = (p >>> 16) & 255;
    const cb = -0.168736 * r - 0.331264 * g + 0.5 * b;
    const cr = 0.5 * r - 0.418688 * g - 0.081312 * b;
    if (cb * cb + cr * cr >= 22 * 22 && y < 248) colored[i] = 1;
    else if (y >= 60 && y <= 205) mid[i] = 1;
    if (tint[i] >= 34 && y <= 225) colorInk++;
  }
  // Solid areas only: text anti-aliasing produces isolated midtones / colour fringes.
  const midSolid = maxRect(mid, w, h, 2, 2, true);
  const colSolid = maxRect(colored, w, h, 1, 1, true);
  let c = 0;
  let m = 0;
  let print = 0;
  for (let i = 0; i < n; i++) {
    c += colSolid[i];
    m += midSolid[i];
    if (model.paper[i] && luma[i] < 190) print++;
  }
  const colorFraction = c / n;
  const midtoneFraction = m / n;
  const colorInkFraction = colorInk / n;
  let mode: ResolvedFilter = "clear";
  let reason: AutoFilterAnalysis["reason"] =
    model.photo || (colorFraction + midtoneFraction >= 0.35 && print < 0.003 * n)
      ? "photo_page"
      : colorFraction >= 0.003
        ? "color_content"
        : colorInkFraction >= 0.0004
          ? "color_ink"
          : midtoneFraction >= 0.02
            ? "gray_content"
            : "text";
  let paperTex = 0;
  if (reason === "photo_page") mode = "enhance";
  else {
    paperTex = paperTexture(img, model);
    if (paperTex >= 10 || (moireHint >= 0.5 ? halfway(page) : paperTex >= 8 && hasPattern(img))) {
      mode = reason === "color_content" ? "color" : "grayscale";
      reason = "moire";
    }
  }
  return {
    mode,
    colorFraction,
    midtoneFraction,
    colorInkFraction,
    inkFraction: statsOfHistogram(hist).inkFraction,
    paperTexture: paperTex,
    reason,
  };
}

/** Resolve "auto" to a concrete filter (`opts.moire`: see `AutoFilterOptions`). */
export function chooseAutoFilter(img: RgbaImage, opts: AutoFilterOptions = {}): ResolvedFilter {
  return analyzeFilter(img, opts).mode;
}

export interface BinarizeOptions {
  /** Sauvola window in px (default ≈ page size / 40). */
  window?: number;
  /** Sauvola k (default 0.25). */
  k?: number;
}

/** Black & white: shadow removal + stroke-preserving adaptive threshold + speck cleanup. */
export function binarize(img: RgbaImage, opts: BinarizeOptions = {}): RgbaImage {
  assertImage(img, "binarize");
  const page = calmPage(img);
  const paper = paperOf(page);
  return native()?.look(page, "bw", { window: opts.window, k: opts.k }) ?? bwPage(sparsePage(page, paper), opts);
}

/**
 * Options for `applyFilter`: B&W threshold tuning (other modes ignore it); `moire` for `auto`; `photo`;
 * `segmentation` (what a network found, see `cleanExamPaper`) for `no_handwriting`.
 */
export type FilterOptions = BinarizeOptions & AutoFilterOptions & { segmentation?: HandwritingSegmentation };

/** Apply a filter mode; "auto" picks the mode by content (see `analyzeFilter`). */
export function applyFilter(photo: RgbaImage, mode: FilterMode, opts: FilterOptions = {}): RgbaImage {
  assertImage(photo, "applyFilter");
  if (mode === "original") return { width: photo.width, height: photo.height, data: new Uint8ClampedArray(photo.data) };
  if (!(mode in FILTER_INFO)) throw new RangeError(`@freedomscan/imaging: applyFilter: unknown mode ${String(mode)}`);
  const img = withoutGrain(photo, opts);
  const page = paperOf(img);
  const resolved: ResolvedFilter = mode === "auto" ? analyzePage(img, page, opts).mode : mode;
  if (resolved === "original") return { width: img.width, height: img.height, data: new Uint8ClampedArray(img.data) };
  const done = native()?.look(img, resolved, opts);
  if (done) return done;
  const model = photoModel(page, opts.photo);
  // (one bit per pixel has no tones to lose: whatever is light may be paper)
  const p = sparsePage(img, resolved === "bw" || resolved === "bw_stamp" || resolved === "eco" ? page : model);
  const tones = isPage(p) ? null : PHOTO_LOOKS[resolved];
  if (tones) return photoPage(p, ...tones);
  switch (resolved) {
    case "clear":
      return clearPage(p);
    case "brighten":
      return brightenPage(p);
    case "sharpen_strong":
      return tonePage(p, { ink: [0.95, 95], white: 0.9, gamma: 1.25, knee: 8, saturation: 1.35, vivid: 0.6, clarity: 0.35, sharpen: 2, overshoot: 10 });
    case "no_shadow":
      return shadowFreePage(p);
    case "whiteboard":
      return clearPage(p, { white: 0.86, gamma: 1.3, saturation: 1.5, vivid: 0.95 });
    case "no_handwriting":
      return opts.segmentation || Math.max(img.width, img.height) >= (FILTER_INFO.no_handwriting.minSide ?? 0) ? withoutHandwriting(p, opts.segmentation) : applyFilter(img, "color");
    case "no_watermark": {
      const { image } = removeWatermark(img);
      return applyFilter(image, "color");
    }
    case "invert":
      return invertPage(p);
    case "lighten":
      return lightenPage(p);
    case "enhance":
      return tonePage(p, { ink: [0.55, 45], white: 0.95, gamma: 1.08, knee: 10, saturation: 1.08, vivid: 0.7, clarity: 0.25, sharpen: 0.9 });
    case "color":
      return tonePage(p, { ink: [0.8, 75], white: 0.92, gamma: 1.2, knee: 8, saturation: 1.4, vivid: 0.9, sharpen: 0.6 });
    case "grayscale":
      return tonePage(p, { ink: [0.6, 60], white: 0.94, gamma: 1.08, knee: 8, saturation: 0, sharpen: 0.5, overshoot: 1 });
    case "bw":
      return bwPage(p, opts);
    case "bw_stamp":
      return bwStampPage(p, opts);
    case "eco":
      return ecoPage(p, opts);
    case "photocopy":
      return photocopyPage(isPage(p) ? p : asPhoto(p));
    default:
      throw new RangeError(`@freedomscan/imaging: applyFilter: unknown mode ${String(mode)}`);
  }
}

// ---------------------------------------------------------------------------------------------
// Mode implementations (all start from the paper-normalized page)
// ---------------------------------------------------------------------------------------------

/** USM σ for the page resolution: ≈ 0.95 px at 1600 px, ≈ 1.4 px at 3508 px. */
function sharpSigma(w: number, h: number): number {
  return clamp(0.55 + 0.25 * (Math.max(w, h) / 1000), 0.8, 1.6);
}

/** Black point from the page's ink level (fraction of it, capped); small when there is no ink. */
function inkBlack(s: ToneStats, frac: number, cap: number): number {
  if (Number.isNaN(s.ink)) return Math.min(cap * 0.4, s.dark);
  return clamp(s.ink * frac, 0, cap);
}

/** From this level on a tone curve prints (nearly) pure white. */
function whiteFrom(lut: Uint8Array): number {
  let v = 255;
  while (v > 0 && lut[v - 1] >= 250) v--;
  return v;
}

function lightenPage(p: SparsePage): RgbaImage {
  const { dark, paper } = p.stats;
  const lut = levelsLut(Math.min(18, dark * 0.5), 0.975 * paper, 0.92, 16);
  return renderLevels(p, lut, whiteFrom(lut));
}

/** Where a page is picture (weights of the model's cells), and where it only seems so: letters of a headline have too little paper in them. */
function picturesOf(p: SparsePage, tinted: TintedPage | null): { print: Uint8Array; pictures: Uint8Array } {
  const print = bigPrint(p);
  if (tinted) for (let i = 0; i < print.length; i++) if (tinted.solid[i]) print[i] = 0;
  return { print, pictures: pictureGrid({ ...p.model, paper: p.model.paper.map((v, i) => v | print[i]) }) };
}

/**
 * Smart HD (智能高清): white paper, every text region at full contrast whatever its ink (see
 * `inkContrast`), edges as crisp as the focus allows; pictures keep natural tones.
 */
function clearPage(photo: SparsePage, o = { white: 0.92, gamma: 1.12, saturation: 1.3, vivid: 0.75 }): RgbaImage {
  const tinted = tintedPage(photo);
  const p = tinted?.page ?? photo;
  const { paper } = p.stats;
  // (in a thumbnail text is grey because it is small, not because it is faint or soft)
  const size = clamp((Math.max(p.img.width, p.img.height) - 300) / 700, 0, 1);
  const steep = edgeSteepness(p);
  const soft = Number.isNaN(steep) ? 0 : clamp((0.55 - steep) / 0.25, 0, 1) * size;
  const { print, pictures } = picturesOf(p, tinted);
  const contrast = inkContrast(p, pictures, print);
  // (nor is the pixel pattern of a photographed screen ink)
  const boost = (0.2 + 0.8 * size) * (1 - clamp((paperTexture(photo.img, photo.model) - 7) / 3, 0, 1));
  if (boost < 1) for (let i = 0; i < contrast.length; i++) contrast[i] *= boost;
  const tone = levelsLut(44, o.white * paper, o.gamma, 10);
  const sigma = clamp(sharpSigma(p.img.width, p.img.height) * (1.05 + 0.45 * soft), 0.8, 1.6);
  const natural = { tone: naturalTone(paper, p.stats.dark), saturation: 1.08 };
  const out = renderLook(p, {
    tone,
    saturation: o.saturation,
    vivid: o.vivid,
    gate: [6, 16],
    contrast: { cells: contrast, still: STILL },
    clarity: 0.2,
    bars: tinted && barsOf(tinted.fills),
    sharpen: { amount: 1.1 + 1.3 * soft, sigma, threshold: 3, overshoot: 4 },
    white: whiteFrom(tone),
    pictures: { weights: pictures, ...natural, sharpen: 0.6 },
  });
  return tinted?.print(out, (rgb) => printed(rgb, natural)) ?? out;
}

/** Pictures on an inverted page are a little darker, bars at least this light: a black one would not be seen on black. */
const IN_THE_DARK = 0.92;
const BAR_IN_THE_DARK = 62;
/** An inverted tint is no lighter than this: white letters stand on it. */
const TINT_IN_THE_DARK = 112;

/**
 * Inverted (反色): white on black for reading in the dark; coloured ink keeps its hue, pictures and
 * bars stay as they are, tints become dark ones. A dark page (blackboard, blueprint, a screen in dark
 * mode) becomes dark on white. A photo without paper turns into its negative.
 */
function invertPage(photo: SparsePage): RgbaImage {
  if (isDark(photo)) {
    const flipped = flipLuma(photo.img);
    const page = sparsePage(flipped, estimatePaper(flipped));
    if (page.model.paperFraction >= 0.6) return tonePage(page, { ink: [0.8, 80], white: 0.9, gamma: 1.15, knee: 8, saturation: 1.3, sharpen: 0.7 });
  }
  if (!isPage(photo)) return negative(photo.img);
  const tinted = tintedPage(photo);
  const p = tinted?.page ?? photo;
  const { width: W, height: H } = p.img;
  const { paper } = p.stats;
  const tone = levelsLut(inkBlack(p.stats, 0.85, 90), 0.93 * paper, 1.15, 8);
  const sharpen = { amount: 0.5, sigma: sharpSigma(W, H), threshold: 3, overshoot: 1 };
  const inverted = renderLook(p, { tone: tone.map((v) => 255 - v), saturation: 1.15, gate: [6, 16], clarity: 0, sharpen, white: whiteFrom(tone) });
  const out = !tinted?.fills.tints.length
    ? inverted
    : negative(
        tinted.print(negative(inverted), (rgb) => {
          const y = lumaOf(packed(rgb));
          const dark = Math.min(TINT_IN_THE_DARK, 255 * (1 - y / 255) ** 0.8);
          return rgb.map((v) => 255 - clamp(dark + v - y, 0, 255)) as Rgb;
        }),
      );
  // Bars pixel by pixel (a cell with an edge in it is neither bar nor paper), pictures by their cells. (What is as light as paper is a shadow.)
  const cells = photo.model.paper.slice();
  if (tinted) {
    markCells(cells, p.model, tinted.fills, (kind) => kind === TINT || kind === REVERSED || kind === PLAIN, 1);
    markCells(cells, p.model, tinted.fills, (kind, ground) => kind === SOLID_AREA && lumaOf(ground) < 200, 0);
  }
  const pictures = largePictures({ ...p, model: { ...p.model, paper: cells } });
  const areas = tinted && areasOf(tinted.fills, "bars");
  if (!areas && !pictures.includes(255)) return out;
  const px = packedPixels(out.data);
  const natural = Uint8Array.from({ length: 256 }, (_, v) => IN_THE_DARK * v);
  const same = packedPixels(renderLook(photo, { tone: natural, saturation: 1.05, gate: [6, 16], clarity: 0, sharpen, white: 250 }).data);
  const luma = lumaAt(photo);
  if (tinted && areas) {
    const colours = tinted.fills.bars;
    const half = Array.from(colours, (c) => (lumaOf(c) + paper) / 2);
    const lift = Array.from(colours, (c) => Math.max(0, BAR_IN_THE_DARK - IN_THE_DARK * lumaOf(c)) / 255);
    const at = pixelsOf(areas, tinted.fills, W, H, (_, x, y, k) => luma(x, y) < half[k - 1]);
    for (let i = 0; i < at.length; i++) if (at[i]) px[i] = mixed(same[i], WHITE, lift[at[i] - 1]);
  }
  const rows = new Upsampler(pictures, p.model.gw, p.model.gh, W, H);
  const weight = new Uint8Array(W);
  for (let y = 0, o = 0; y < H; y++, o += W) {
    if (!rows.row(y, 0, W, weight)) continue;
    // (light pixels at the rim are the page's: no bright seam)
    for (let x = 0; x < W; x++) if (weight[x] && (weight[x] === 255 || luma(x, y) < 0.9 * paper)) px[o + x] = mixed(px[o + x], same[o + x], weight[x] / 255);
  }
  return asImage(p, px);
}

/** Packed colour a with a share of b in it. */
function mixed(a: number, b: number, share: number): number {
  if (!share) return a;
  let c = a & 0xff000000;
  for (let k = 0; k < 24; k += 8) {
    const v = (a >>> k) & 255;
    c |= Math.round(v + (((b >>> k) & 255) - v) * share) << k;
  }
  return c;
}

/**
 * Photographs, posters, covers: dividing by a "paper" colour would bleach them. They get exposure, local
 * contrast and sharpening instead: [saturation, clarity, sharpening].
 */
const PHOTO_LOOKS: Partial<Record<ResolvedFilter, readonly [number, number, number]>> = {
  clear: [1.12, 0.3, 1.2],
  brighten: [1.1, 0, 0],
  no_shadow: [1, 0, 0],
  sharpen_strong: [1.3, 0.5, 2.4],
  color: [1.4, 0.25, 0.6],
  whiteboard: [1.4, 0.25, 0.6],
  enhance: [1.12, 0.4, 0.9],
  lighten: [1, 0, 0],
  grayscale: [0, 0.2, 0.5],
  no_handwriting: [1.12, 0.3, 0.9],
  no_watermark: [1.12, 0.3, 0.9],
};

function photoPage(page: SparsePage, saturation: number, clarity: number, sharpen: number): RgbaImage {
  const p = asPhoto(page);
  const { tone, gain } = exposure(p);
  // (what is left of the brown of an old black-and-white print, once its border is white, is a cast)
  const colour = p.model.photo?.light && isMono(p) ? 0.3 : 1;
  return renderLook(p, {
    tone,
    // (colour differences grow with the light)
    saturation: saturation * gain * colour,
    gate: [0, 3],
    clarity,
    sharpen: sharpen ? { amount: sharpen, sigma: sharpSigma(p.img.width, p.img.height), threshold: 4, overshoot: 4 } : null,
    // (only a blank border can be blank)
    white: 244,
  });
}

/** Handwriting off, then `clear`; photos and filled boxes of the page stay (they are not pen strokes). */
function withoutHandwriting(p: SparsePage, segmentation?: HandwritingSegmentation): RgbaImage {
  const image = applyFilter(removeHandwriting(p.img, { mode: "all", segmentation }).image, "clear");
  const pictures = largePictures(p);
  if (!pictures.includes(255)) return image;
  const { width: W, height: H } = image;
  const tones = packedPixels(applyFilter(p.img, "clear").data);
  const out = packedPixels(image.data);
  const rows = new Upsampler(pictures, p.model.gw, p.model.gh, W, H);
  const weight = new Uint8Array(W);
  for (let y = 0; y < H; y++) if (rows.row(y, 0, W, weight)) for (let x = 0; x < W; x++) if (weight[x] >= 128) out[y * W + x] = tones[y * W + x];
  return { width: W, height: H, data: unpackedPixels(out) };
}

/** Parameters of the tone looks: a curve on the paper-normalized luma, sharpening, colour. */
interface ToneLook {
  /** Black point: this fraction of the ink level, at most this level. */
  ink: readonly [fraction: number, cap: number];
  /** White point as a fraction of the paper level; the last `knee` levels blend into white. */
  white: number;
  gamma: number;
  knee: number;
  /** 0 = grey. */
  saturation: number;
  /** Share of its own lightness that coloured ink keeps (default 0): the black point meant for text would turn a dark green logo black. */
  vivid?: number;
  /** Large-radius local contrast (default none): lifts photos and faint regions. */
  clarity?: number;
  sharpen: number;
  /** Sharpening may leave the local range by this much (default 2). */
  overshoot?: number;
}

/**
 * The paper turns white, printed tints and pictures do not: their light tones keep their distance to
 * it, on one curve for both (the sky of a photo is even enough to be a tint).
 */
function tonePage(photo: SparsePage, o: ToneLook): RgbaImage {
  const tinted = tintedPage(photo);
  const p = tinted?.page ?? photo;
  const { paper, dark } = p.stats;
  const tone = levelsLut(inkBlack(p.stats, ...o.ink), o.white * paper, o.gamma, o.knee);
  const natural = naturalTone(paper, dark);
  const soft = tone.map((v, i) => Math.min(v, natural[i]));
  const out = renderLook(p, {
    tone,
    saturation: o.saturation,
    ...(o.vivid ? { vivid: o.vivid } : {}),
    gate: [6, 16],
    clarity: o.clarity ?? 0,
    bars: o.clarity && tinted ? barsOf(tinted.fills) : null,
    sharpen: { amount: o.sharpen, sigma: sharpSigma(p.img.width, p.img.height), threshold: 3, overshoot: o.overshoot ?? 2 },
    white: whiteFrom(tone),
    pictures: { weights: pictureGrid(p.model), tone: soft, sharpen: 1 },
  });
  return tinted?.print(out, (rgb) => printed(rgb, { ...o, tone: soft })) ?? out;
}

/** Tones of a picture on a page: nearly as they are. */
const naturalTone = (paper: number, dark: number): Uint8Array => levelsLut(Math.min(16, dark), 0.985 * paper, 0.98, 12);

/**
 * B&W: areas darker than this fraction of the paper are black however large — a local threshold
 * alone hollows wide marks (seals, emblems, bars, filled shapes) out to a speckled outline. Half the
 * paper brightness is the photocopier's own limit; lighter areas stay with the local threshold.
 */
const SOLID_INK = 0.5;

const asImage = (p: SparsePage, px: Int32Array): RgbaImage => ({ width: p.img.width, height: p.img.height, data: unpackedPixels(px) });

/** Black-and-white print of a prepared page, and its ink mask. */
function printPage(page: InkPage, opts: BinarizeOptions): { px: Int32Array; mask: Uint8Array } {
  const mask = inkMask(page, { window: opts.window, k: opts.k, solidBelow: SOLID_INK * page.page.stats.paper });
  return { px: printMask(mask, page), mask };
}

const BLACK = 0xff000000 | 0;
const WHITE = -1;

/** Tints that are more than a shade: what they mark (the bars of a chart, the head of a table) keeps an outline in black and white. */
const isStrong = (colour: number): boolean => lumaOf(colour) < 205 || chromaOf(colour) >= 100;

/** Bars are black with white letters (and a gap where two of them meet), tints are paper with an outline. */
function bwPage(photo: SparsePage, opts: BinarizeOptions): RgbaImage {
  const tinted = tintedPage(photo);
  const p = tinted?.page ?? photo;
  const { px } = printPage(inkPage(p, { bars: tinted && barsOf(tinted.fills) }), opts);
  if (tinted) drawEdges(px, photo, tinted.fills, () => true);
  return asImage(p, px);
}

/** In black and white: a gap between bars that meet, and a line around strong tints; those of the colours that are `wanted`. */
function drawEdges(px: Int32Array, photo: SparsePage, fills: Fills, wanted: (colour: number) => boolean): void {
  const { width: W, height: H } = photo.img;
  const bars = areasOf(fills, "bars", wanted);
  if (bars) outline(px, W, H, pixelsOf(bars, fills, W, H, () => true), WHITE, true);
  const tints = areasOf(fills, "tints", (c) => isStrong(c) && wanted(c));
  if (!tints) return;
  const half = Array.from(fills.tints, (c) => (lumaOf(c) + photo.stats.paper) / 2);
  const luma = lumaAt(photo);
  outline(px, W, H, pixelsOf(tints, fills, W, H, (_, x, y, k) => luma(x, y) < half[k - 1]), BLACK);
}

/**
 * B&W keeping stamps: coloured ink (smoothed, fringe-free chroma) is kept in vivid colour on white;
 * everything achromatic is binarized. Coloured pixels are black only when they are dark in every
 * channel (black text printed under a red seal), so a seal never turns into a speckled black ring.
 */
function bwStampPage(photo: SparsePage, opts: BinarizeOptions): RgbaImage {
  const tinted = tintedPage(photo);
  const p = tinted?.page ?? photo;
  const { width: w, height: h } = p.img;
  const { paper } = p.stats;
  const dark = 0.42 * paper;
  const colour = colourInk(p);
  // (gray and dull bars and tints are black and white, the others have a colour as even as they are)
  const isColour = (c: number): boolean => chromaOf(c) >= 40 && Math.max(c & 255, (c >>> 8) & 255, (c >>> 16) & 255) >= 1.15 * dark;
  const bars = tinted && barsOf(tinted.fills, (c) => !isColour(c));
  if (colour && bars) withoutColour(colour, bars, w, h);
  const page = inkPage(p, { colour, bars });
  const { px, mask } = printPage(page, opts);
  if (colour) paintColourInk(px, mask, page, colour, 0.95 * paper, dark);
  if (!tinted) return asImage(p, px);
  drawEdges(px, photo, tinted.fills, (c) => !isColour(c));
  return tinted.print(asImage(p, px), (rgb) => (isStrong(packed(rgb)) && isColour(packed(rgb)) ? vividInk(rgb, 0.95 * paper) : [255, 255, 255]));
}

const packed = ([r, g, b]: Rgb): number => 0xff000000 | (Math.round(b) << 16) | (Math.round(g) << 8) | Math.round(r);

/**
 * Eco (省墨): white paper, text stays solid black, and picture areas — photos, fills, black bars
 * (non-paper regions of the paper model and anything thicker than text) — keep ≈ 30 % of their
 * ink; thin dark strokes inside them (captions, text on highlights) stay black, so do the letters
 * on bars, whatever their colour was, and solid dark shapes get a crisp outline so they remain recognisable.
 */
function ecoPage(photo: SparsePage, opts: BinarizeOptions): RgbaImage {
  const tinted = tintedPage(photo);
  const p = tinted?.page ?? photo;
  const { width: w, height: h } = p.img;
  const { gw, gh, cells } = p.model;
  const bars = tinted && barsOf(tinted.fills);
  const page = inkPage(p, { bars });
  const { Y, active } = page;
  const mask = inkMask(page, { window: opts.window, k: opts.k });
  const px = printMask(mask, page);
  const { pictures } = picturesOf(p, tinted);
  const solids = solidGrid(page, 175);
  // (the dense middle of a bold character is no area)
  for (let y = 0, i = 0; y < solids.sh; y++) {
    const row = Math.min(gh - 1, Math.floor(((y + 0.5) * solids.f * gh) / h)) * gw;
    for (let x = 0; x < solids.sw; x++, i++) if (solids.grid[i] && !pictures[row + Math.min(gw - 1, Math.floor(((x + 0.5) * solids.f * gw) / w))]) solids.grid[i] = 0;
  }
  const solidRows = new Upsampler(solids.grid, solids.sw, solids.sh, w, h, 1 / solids.f, 1 / solids.f);
  const pictureRows = new Upsampler(pictures, gw, gh, w, h);
  const solid = new Uint8Array(w);
  const picture = new Uint8Array(w);
  const lut = levelsLut(inkBlack(p.stats, 0.6, 60), 0.94 * p.stats.paper, 1, 8);
  for (let v = 0; v < 256; v++) lut[v] = 255 - (255 - lut[v]) * 0.3;
  for (let cy = 0, y = 0; cy < gh; cy++) {
    for (; y < cells.rowEnd[cy]; y++) {
      for (let k = active.start[cy]; k < active.start[cy + 1]; k++) {
        const a = active.from[k];
        const b = active.to[k];
        const anySolid = solidRows.row(y, a, b, solid);
        if (!pictureRows.row(y, a, b, picture) && !anySolid) continue;
        for (let x = a, i = y * w + a; x < b; x++, i++) {
          const s = Math.max(solid[x], picture[x]);
          if (!s) continue;
          const ink = mask[i] !== 0;
          let v: number;
          // outline of solid shapes: the inner half of the mask's soft edge (≈ 1.5–3 px), where inked
          if (ink && solid[x] >= 128 && solid[x] < 250) v = 0;
          else {
            const light = ink && !solid[x] ? 0 : lut[Y[i]]; // thin dark strokes inside pictures stay black
            v = ((ink ? 0 : 255) * (255 - s) + light * s) / 255;
          }
          px[i] = 0xff000000 | Math.imul(v, 0x010101);
        }
      }
    }
  }
  if (!tinted) return asImage(p, px);
  const areas = areasOf(tinted.fills, "bars");
  if (bars && areas) {
    const at = pixelsOf(areas, tinted.fills, w, h, (i) => mask[i] !== 0);
    paleBars(px, mask, Y, w, h, at, bars, tinted.fills, lut);
    outline(px, w, h, at, BLACK);
  }
  return tinted.print(asImage(p, px), (rgb) => printed(rgb, { tone: lut, saturation: 0 }));
}

/**
 * Photocopy (复印件): grayscale; paper and light tints (security patterns, card backgrounds) lifted
 * to pure white, text deep black on a steep curve; picture areas (non-paper regions: ID photos,
 * portraits) and darker tints use a gentler curve so faces stay recognisable; toner-crisp edges.
 */
function photocopyPage(photo: SparsePage): RgbaImage {
  const tinted = tintedPage(photo);
  const p = tinted?.page ?? photo;
  const { paper, ink } = p.stats;
  const black = clamp(Number.isNaN(ink) ? 40 : ink * 0.9, 30, 100);
  const tone = sCurveLut(black, 0.88 * paper, 4.5, 0.55, 1);
  const soft = levelsLut(black * 0.4, 0.96 * paper, 1.15, 10);
  const out = renderLook(p, {
    tone,
    saturation: 0,
    gate: [6, 16],
    clarity: 0,
    sharpen: { amount: 1, sigma: sharpSigma(p.img.width, p.img.height) * 1.15, threshold: 2, overshoot: 3 },
    white: whiteFrom(tone),
    // pictures: gentler curve and only a third of the sharpening (no grain on faces)
    pictures: { weights: pictureGrid(p.model), tone: soft, sharpen: 0.33 },
  });
  const shade = soft.map((v, i) => {
    const t = clamp((i / paper - 0.75) / 0.13, 0, 1);
    return v + (255 - v) * t * t * (3 - 2 * t);
  });
  return tinted?.print(out, (rgb) => printed(rgb, { tone: shade, saturation: 0 })) ?? out;
}

/** Whiteboard: remove glare, deepen marker colors. */
export function enhanceWhiteboard(img: RgbaImage, opts: { gain?: number } = {}): RgbaImage {
  assertImage(img, "enhanceWhiteboard");
  const gain = opts.gain ?? 2;
  const bg = estimatePaperBackground(img, { floor: 0.3 });
  const out = newImage(img.width, img.height);
  const s = img.data;
  const o = out.data;
  const W = img.width;
  const t0 = 0.08;
  forEachBackgroundRow(bg, (y, R, G, B) => {
    let p = y * W * 4;
    for (let x = 0; x < W; x++, p += 4) {
      const ir = 1 - Math.min(1, s[p] / Math.max(1, R[x]));
      const ig = 1 - Math.min(1, s[p + 1] / Math.max(1, G[x]));
      const ib = 1 - Math.min(1, s[p + 2] / Math.max(1, B[x]));
      const m = ir > ig ? (ir > ib ? ir : ib) : ig > ib ? ig : ib;
      // board texture / ghosting / glare → pure white; strokes → deeper, more saturated
      const f = m <= t0 ? 0 : m >= t0 + 0.1 ? gain : (gain * (m - t0)) / 0.1;
      o[p] = 255 * (1 - Math.min(1, ir * f));
      o[p + 1] = 255 * (1 - Math.min(1, ig * f));
      o[p + 2] = 255 * (1 - Math.min(1, ib * f));
      o[p + 3] = s[p + 3];
    }
  });
  return out;
}

/** Mark runs of 1s with length ≥ minLen along rows (horizontal) of a mask. */
function longRuns(mask: Uint8Array, w: number, h: number, minLen: number): Uint8Array {
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    const row = y * w;
    let x = 0;
    while (x < w) {
      if (!mask[row + x]) {
        x++;
        continue;
      }
      let e = x;
      while (e < w && mask[row + e]) e++;
      if (e - x >= minLen) out.fill(1, row + x, row + e);
      x = e;
    }
  }
  return out;
}

function transpose(src: Uint8Array, w: number, h: number): Uint8Array {
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) out[x * h + y] = src[y * w + x];
  return out;
}

export interface RuledLineOptions {
  /** 0..1, how much of each ruled line to remove (default 0.85 — faded, not erased). */
  strength?: number;
  /** Also fade vertical lines (margins, grid paper). Default true. */
  vertical?: boolean;
}

/**
 * Handwritten notes: fade ruled lines. Lines = long thin horizontal (and vertical) ink runs that
 * are lighter than handwriting; pixels where darker ink crosses a line are kept.
 */
export function fadeRuledLines(img: RgbaImage, opts: RuledLineOptions = {}): RgbaImage {
  assertImage(img, "fadeRuledLines");
  const strength = clamp(opts.strength ?? 0.85, 0, 1);
  const vertical = opts.vertical ?? true;
  const done = native()?.withoutRules(img, strength, vertical);
  if (done) return done;
  const w = img.width;
  const h = img.height;
  const n = w * h;
  const bg = estimatePaperBackground(img);
  const s = img.data;
  const dark = new Uint8Array(n); // darkness relative to local paper, 0..255
  forEachBackgroundRow(bg, (y, R, G, B) => {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const p = i * 4;
      const l = 0.299 * s[p] + 0.587 * s[p + 1] + 0.114 * s[p + 2];
      const lb = 0.299 * R[x] + 0.587 * G[x] + 0.114 * B[x];
      dark[i] = clamp(255 * (1 - l / Math.max(1, lb)), 0, 255);
    }
  });
  const ink = new Uint8Array(n);
  for (let i = 0; i < n; i++) ink[i] = dark[i] > 22 ? 1 : 0;

  // Horizontal: tolerate ±1 px tilt and 2 px gaps, then keep only long runs.
  const minH = Math.max(40, Math.round(0.12 * w));
  const hBand = maxFilter(ink, w, h, 2, 1);
  const hLines = longRuns(hBand, w, h, minH);
  const line = new Uint8Array(n);
  for (let i = 0; i < n; i++) line[i] = hLines[i] & ink[i];
  if (vertical) {
    const t = transpose(ink, w, h);
    const minV = Math.max(40, Math.round(0.12 * h));
    const vBand = maxFilter(t, h, w, 2, 1);
    const vLines = transpose(longRuns(vBand, h, w, minV), h, w);
    for (let i = 0; i < n; i++) line[i] |= vLines[i] & ink[i];
  }
  let count = 0;
  for (let i = 0; i < n; i++) count += line[i];
  if (count === 0) return { width: w, height: h, data: new Uint8ClampedArray(s) };
  // Typical line darkness; much darker ink crossing a line is handwriting → keep.
  const hist = histogram256(dark, line);
  const typical = histPercentile(hist, 0.5);
  const keepAbove = Math.min(250, typical * 1.6 + 20);
  // include the anti-aliased fringe (1 px) around line pixels
  const fringe = maxFilter(line, w, h, 0, 1);
  const out = new Uint8ClampedArray(s);
  const keep = 1 - strength;
  forEachBackgroundRow(bg, (y, R, G, B) => {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (!fringe[i] || dark[i] > keepAbove) continue;
      if (!line[i] && dark[i] < 4) continue;
      const p = i * 4;
      out[p] = R[x] + (s[p] - R[x]) * keep;
      out[p + 1] = G[x] + (s[p + 1] - G[x]) * keep;
      out[p + 2] = B[x] + (s[p + 2] - B[x]) * keep;
    }
  });
  return { width: w, height: h, data: out };
}
