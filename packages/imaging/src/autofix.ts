/**
 * One-tap fixes ("Omnifix"): each problem is measured, and only what the page needs is fixed, in
 * this order:
 *
 *  0. `moire` — screen / halftone patterns notched, flattened or descreened (`reduceMoire`). It
 *     is measured on the input at a fixed page scale (a preview and the full photo of a page get
 *     the same answer) and removed first: the paper model of the next step would turn a screen's
 *     rainbow bands into patchy colour casts.
 *  0. `grain` — what the camera added in a weak light, where white paper would show it
 *     (`reduceGrain`): also before anything else is measured, because specks look like print that
 *     shows through and make every edge soft. Not on a photographed screen, whose pattern looks
 *     like grain. A small copy has less of it than the full photo: when the decisions of a preview
 *     are repeated (`replay`), the photo still decides about this one.
 *  1. `shadows` / `lighting` — uneven light, cast shadows and paper stains: the paper model
 *     (per-channel closing, paper cells grown from blank seeds, gaps filled) is divided out, so
 *     the paper becomes one even level (≈ 245); a dim page is brought up to that level.
 *  2. `color_cast` — paper tint (warm lamp, yellowed paper) neutralized.
 *  3. `show_through` — faint, blurred marks from the back lifted to the paper (`removeShowThrough`);
 *     not on a photographed screen, which has no back: what is faint there is print under a
 *     reflection.
 *  4. (`moire` and `grain` are listed here in `AUTO_FIXES` and `applied`, but run first — see 0.)
 *  5. `sharpen` — only if the text is soft (its edges shallow for their depth: motion or focus
 *     blur), gentle halo-free luma sharpening; not on moiré pages, nor where a screen's colour
 *     texture is visible below the moiré threshold (it would bring the pattern back).
 *  6. `specks` — opt-in: isolated dark dots on blank paper (dust, toner) removed; punctuation,
 *     dots near text and dotted lines are kept.
 *
 * A photograph is no page: of one with a blank border only the light and tint on this border are
 * taken off (steps 1 and 2), one without a border keeps its light, and neither has a back that could
 * show through or text to sharpen (steps 3 and 5). It keeps its grain (`photoHd` takes it off).
 *
 * Any step can be replaced by an external implementation (e.g. an on-device ML model) through
 * `steps`; `autoFixAsync` accepts asynchronous steps.
 */
import type { RgbaImage } from "./types.ts";
import { calmPage, noteCalm, type PaperGrain, paperGrain } from "./grain.ts";
import { labelComponents } from "./internal/components.ts";
import { native } from "./internal/native.ts";
import { dilate8, estimatePaper, luma8, normalizeToPaper, PAGE_PAPER, type PaperModel, paperOf, rememberPaper } from "./internal/paper.ts";
import { fastDownscale } from "./internal/resample.ts";
import { assertImage, clamp } from "./internal/util.ts";
import { photoModel } from "./internal/photograph.ts";
import { type MoireAnalysis, measuringCopy, moireAnalysis, reduceMoireWith, SCREEN_TEXTURE } from "./moire.ts";
import { sharpen } from "./sharpen.ts";
import { ghostsOn, type ShowThroughAnalysis } from "./showthrough.ts";

export type AutoFixId = "shadows" | "lighting" | "color_cast" | "show_through" | "moire" | "grain" | "sharpen" | "specks";

/** All fixes, in the order they are listed in `applied` (applied in this order, `moire` and `grain` first). */
export const AUTO_FIXES: readonly AutoFixId[] = ["shadows", "lighting", "color_cast", "show_through", "moire", "grain", "sharpen", "specks"];

export interface AutoFixAnalysis {
  /**
   * Fraction of the page that is paper. Below 0.15, or with paper darker than 60, the page is not
   * treated as a document and the lighting fixes are skipped.
   */
  paperFraction: number;
  /** Uneven lighting: 1 − p5 / p95 of the paper brightness (0 = even; ≥ 0.1 is fixed). */
  shading: number;
  /** Paper brightness 0 … 255 (its 95th percentile; < 215 is brightened). */
  paperLevel: number;
  /** Paper tint: max |channel ÷ luma − 1| of the paper colour (0.05 … 0.5 is neutralized). */
  colorCast: number;
  /** Show-through measurement (null when skipped). */
  showThrough: ShowThroughAnalysis | null;
  /** Moiré measurement of the input (null when skipped). */
  moire: MoireAnalysis | null;
  /** Grain that would show on white paper (null: none, or skipped). */
  grain: PaperGrain | null;
  /**
   * Text softness 0 (crisp) … 1 (very soft), from the edge steepness of its dark marks
   * (`showThrough.textSharpness` ≤ 0.69 → ≥ 0.25: gentle sharpening). 0 when skipped or with too
   * little text to judge.
   */
  softness: number;
  /** Specks removed (0 unless `specks: true`). */
  specks: number;
}

/**
 * A replacement for one built-in step. It receives the page as fixed so far and must return an
 * image of the same size (the input must not be modified).
 */
export type AutoFixStep = (img: RgbaImage, analysis: AutoFixAnalysis) => RgbaImage | Promise<RgbaImage>;

export interface AutoFixOptions {
  /** Fixes never to apply (their measurement is skipped too where possible). */
  skip?: readonly AutoFixId[];
  /** Fixes to apply even if not detected (`specks` also enables the speck pass). */
  force?: readonly AutoFixId[];
  /**
   * Repeat what was decided on a smaller copy of this page (its `applied`): these fixes are applied and no
   * others are looked for. Only about `grain` the picture decides for itself, for a small copy has hardly any.
   */
  replay?: readonly AutoFixId[];
  /** Remove isolated specks (default false: on unusual pages a real dot could go). */
  specks?: boolean;
  /**
   * The page goes through a look next (`applyFilter`, any mode but `original`). Every look evens out
   * the paper itself and has to see the light as photographed for it: that is how it tells print
   * washed out by a lamp from a pale pattern. So `shadows`, `lighting` and `color_cast` are measured
   * and listed in `applied`, but left to the look (not on a page that is mostly picture: looks leave
   * its light alone, so it is fixed here).
   */
  beforeLook?: boolean;
  /** Whether it is a photograph; left out, the picture tells (see `AutoFilterOptions.photo`). */
  photo?: boolean;
  /** Measure only: `image` is a copy of the input, `applied` lists what would be fixed. */
  dryRun?: boolean;
  /** Replace built-in steps, e.g. `{ moire: (img) => myDemoireNet(img) }`. */
  steps?: Partial<Record<AutoFixId, AutoFixStep>>;
}

export interface AutoFixResult {
  image: RgbaImage;
  /** The fixes applied, in `AUTO_FIXES` order. */
  applied: AutoFixId[];
  analysis: AutoFixAnalysis;
}

// Detection thresholds
const MIN_PAPER = 0.15;
const MIN_LEVEL = 60;
const SHADING = 0.1;
const DIM_PAPER = 215;
const CAST_MIN = 0.05;
const CAST_MAX = 0.5;
const SHOW_THROUGH = 0.5;
const MOIRE = 0.5;
const SOFT = 0.25;
/** Text edge steepness (`textSharpness`) at which softness starts, and its range to 1. */
const CRISP_TEXT = 0.74;
const SOFT_RANGE = 0.2;
/** A screen's colour texture (`MoireAnalysis.texture`) that sharpening would amplify. */
const SCREEN_HINT = 2;
/** Target paper brightness of the lighting fixes. */
const PAPER_TARGET = 245;

const luma = (r: number, g: number, b: number) => 0.299 * r + 0.587 * g + 0.114 * b;

interface PaperStats {
  shading: number;
  level: number;
  cast: number;
  tint: [number, number, number];
}

function paperStats(model: PaperModel): PaperStats {
  const n = model.gw * model.gh;
  // paper-luma percentiles from a 1/16-level histogram (O(n), no sort)
  const hist = new Uint32Array(256 * 16);
  let m = 0;
  for (let i = 0; i < n; i++) {
    if (!model.paper[i]) continue;
    hist[Math.min(4095, (16 * luma(model.r[i], model.g[i], model.b[i])) | 0)]++;
    m++;
  }
  if (m < 16) {
    hist.fill(0);
    for (let i = 0; i < n; i++) hist[Math.min(4095, (16 * luma(model.r[i], model.g[i], model.b[i])) | 0)]++;
    m = n;
  }
  const pct = (q: number): number => {
    const rank = Math.floor(q * (m - 1));
    let acc = 0;
    for (let k = 0; k < 4096; k++) {
      acc += hist[k];
      if (acc > rank) return (k + 0.5) / 16;
    }
    return 255;
  };
  const p5 = pct(0.05);
  const p95 = pct(0.95);
  const [lr, lg, lb] = model.level;
  const level = Math.max(1, luma(lr, lg, lb));
  const tint: [number, number, number] = [lr / level, lg / level, lb / level];
  return {
    shading: p95 > 0 ? clamp(1 - p5 / p95, 0, 1) : 0,
    level,
    cast: Math.max(Math.abs(tint[0] - 1), Math.abs(tint[1] - 1), Math.abs(tint[2] - 1)),
    tint,
  };
}

/**
 * Divide out the lighting the fixes ask for. Per model cell with paper colour p (luma Lp), the
 * paper's target brightness is T (even light), Lp · T / level (dim page, brightened) or Lp; its
 * target tint is neutral (cast fixed), the page's global tint (local tints — coloured shadows,
 * stains — go with the shading) or its own. The model is rescaled so `normalizeToPaper` maps p
 * to exactly that colour; ink and pictures follow with the same per-channel gain.
 */
function relight(img: RgbaImage, model: PaperModel, st: PaperStats, shading: boolean, lighting: boolean, cast: boolean): RgbaImage {
  const n = model.gw * model.gh;
  const T = Math.max(st.level, PAPER_TARGET);
  const r = new Float32Array(n);
  const g = new Float32Array(n);
  const b = new Float32Array(n);
  // tint of the result: neutral, the page's, or (NaN) the cell's own
  const [tr, tg, tb] = cast ? [1, 1, 1] : shading ? st.tint : [NaN, NaN, NaN];
  const own = Number.isNaN(tr);
  for (let i = 0; i < n; i++) {
    const pr = model.r[i];
    const pg = model.g[i];
    const pb = model.b[i];
    const Lp = Math.max(1, luma(pr, pg, pb));
    const L = shading ? T : lighting ? (Lp * T) / st.level : Lp;
    r[i] = (255 * pr) / Math.max(1, own ? (L * pr) / Lp : L * tr);
    g[i] = (255 * pg) / Math.max(1, own ? (L * pg) / Lp : L * tg);
    b[i] = (255 * pb) / Math.max(1, own ? (L * pb) / Lp : L * tb);
  }
  return normalizeToPaper(img, { gw: model.gw, gh: model.gh, r, g, b, fullW: img.width, fullH: img.height, level: model.level }, 1);
}

/**
 * Isolated specks: small dark components (≤ ≈ 0.8 mm on an A4 page) on blank paper, with no other
 * ink within ≈ 5 mm and no other small dot nearby (colons, dotted lines, stipple). They are
 * painted over with the paper colour sampled from a ring around them. Returns the image (a copy)
 * and the count.
 */
function removeSpecks(img: RgbaImage, apply: boolean): { image: RgbaImage; count: number } {
  const W = img.width;
  const H = img.height;
  const { image: small } = fastDownscale(img, 2000);
  const w = small.width;
  const h = small.height;
  const n = w * h;
  const side = Math.max(w, h);
  const Y = luma8(small.data, n);
  // local paper level: closing (radius ≈ 1 % of the page) fills text and specks
  const rc = Math.max(3, Math.round(side / 100));
  const bgY = dilate8(dilate8(Y, w, h, rc), w, h, rc, true);
  const M = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const t = bgY[i] - Y[i];
    M[i] = t >= 40 && t * 10 >= bgY[i] * 3 ? 1 : 0;
  }
  const cc = labelComponents(M, w, h, true);
  const k = side / 2000;
  const maxArea = Math.max(3, Math.round(24 * k * k));
  const maxBox = Math.max(2, Math.round(6 * k));
  const cand = new Uint8Array(cc.count + 1);
  for (let c = 1; c <= cc.count; c++) {
    if (cc.area[c] <= maxArea && cc.maxX[c] - cc.minX[c] < maxBox && cc.maxY[c] - cc.minY[c] < maxBox) cand[c] = 1;
  }
  // near other ink (punctuation, dots of i / j, diacritics, parts of characters) → keep
  const R = Math.max(4, Math.round(side / 60));
  const big = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const l = cc.labels[i];
    if (l && !cand[l]) big[i] = 255;
  }
  const near = dilate8(big, w, h, R);
  const keep = new Uint8Array(cc.count + 1);
  for (let i = 0; i < n; i++) {
    const l = cc.labels[i];
    if (l && cand[l] && near[i]) keep[l] = 1;
  }
  // another small dot nearby (a colon, dotted lines, stipple) → keep
  const gw = Math.ceil(w / R);
  const gh = Math.ceil(h / R);
  const grid = new Uint16Array(gw * gh);
  const cell = (c: number) => Math.floor((cc.minY[c] + cc.maxY[c]) / 2 / R) * gw + Math.floor((cc.minX[c] + cc.maxX[c]) / 2 / R);
  for (let c = 1; c <= cc.count; c++) if (cand[c]) grid[cell(c)]++;
  const out = new Uint8ClampedArray(img.data);
  let count = 0;
  const sx = W / w;
  const sy = H / h;
  const src = img.data;
  for (let c = 1; c <= cc.count; c++) {
    if (!cand[c] || keep[c]) continue;
    const gx = Math.floor((cc.minX[c] + cc.maxX[c]) / 2 / R);
    const gy = Math.floor((cc.minY[c] + cc.maxY[c]) / 2 / R);
    let around = 0;
    for (let j = Math.max(0, gy - 1); j <= Math.min(gh - 1, gy + 1); j++) for (let i = Math.max(0, gx - 1); i <= Math.min(gw - 1, gx + 1); i++) around += grid[j * gw + i];
    if (around > 1) continue;
    // full-resolution box around the speck (+ rim), and a ring outside it for the paper colour
    const x0 = Math.max(0, Math.floor(cc.minX[c] * sx) - 2);
    const x1 = Math.min(W - 1, Math.ceil((cc.maxX[c] + 1) * sx) + 1);
    const y0 = Math.max(0, Math.floor(cc.minY[c] * sy) - 2);
    const y1 = Math.min(H - 1, Math.ceil((cc.maxY[c] + 1) * sy) + 1);
    let pr = 0;
    let pg = 0;
    let pb = 0;
    let pn = 0;
    let sY = 0;
    let sYY = 0;
    for (let y = Math.max(0, y0 - 2); y <= Math.min(H - 1, y1 + 2); y++) {
      for (let x = Math.max(0, x0 - 2); x <= Math.min(W - 1, x1 + 2); x++) {
        if (x >= x0 && x <= x1 && y >= y0 && y <= y1) continue;
        const p = (y * W + x) * 4;
        pr += src[p];
        pg += src[p + 1];
        pb += src[p + 2];
        const v = luma(src[p], src[p + 1], src[p + 2]);
        sY += v;
        sYY += v * v;
        pn++;
      }
    }
    if (!pn) continue;
    // blank paper around it (not a detail of a picture or a fill)
    const mY = sY / pn;
    if (sYY / pn - mY * mY > 64) continue;
    count++;
    if (!apply) continue;
    pr /= pn;
    pg /= pn;
    pb /= pn;
    const pY = mY;
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const p = (y * W + x) * 4;
        const depth = pY - luma(src[p], src[p + 1], src[p + 2]);
        if (depth <= 4) continue;
        // full replacement from 16 levels below the paper, soft below that (anti-aliased rim)
        const a = depth >= 16 ? 1 : (depth - 4) / 12;
        out[p] = src[p] + (pr - src[p]) * a;
        out[p + 1] = src[p + 1] + (pg - src[p + 1]) * a;
        out[p + 2] = src[p + 2] + (pb - src[p + 2]) * a;
      }
    }
  }
  return { image: { width: W, height: H, data: out }, count };
}

interface StepRequest {
  step: AutoFixStep;
  img: RgbaImage;
  analysis: AutoFixAnalysis;
  id: AutoFixId;
}

/** What is never done, and what is done in any case. */
function wishes({ skip = [], force = [], replay }: AutoFixOptions): { skip: Set<AutoFixId>; force: Set<AutoFixId> } {
  const others = replay ? AUTO_FIXES.filter((id) => id !== "grain" && !replay.includes(id)) : [];
  return { skip: new Set([...skip, ...others]), force: new Set([...force, ...(replay ?? [])]) };
}

/** All of it in one go, with the built-in steps; null: step by step. */
function atOnce(img: RgbaImage, { steps, ...opts }: AutoFixOptions): AutoFixResult | null {
  if (steps && Object.values(steps).some(Boolean)) return null;
  const { skip, force } = wishes(opts);
  const done = native()?.fixed(img, { ...opts, skip: [...skip], force: [...force] });
  if (!done) return null;
  const { image, calm, ...told } = done;
  if (image && calm) noteCalm(image);
  return { image: image ?? { width: img.width, height: img.height, data: new Uint8ClampedArray(img.data) }, ...told };
}

/** The pipeline; yields the injected steps to the (sync / async) driver. */
function* pipeline(img: RgbaImage, opts: AutoFixOptions): Generator<StepRequest, AutoFixResult, RgbaImage> {
  const { skip, force } = wishes(opts);
  const steps = opts.steps ?? {};
  const dry = opts.dryRun === true;
  const wants = (id: AutoFixId, detected: boolean) => !skip.has(id) && (force.has(id) || detected);
  const applied: AutoFixId[] = [];
  const analysis: AutoFixAnalysis = {
    paperFraction: 0,
    shading: 0,
    paperLevel: 0,
    colorCast: 0,
    showThrough: null,
    moire: null,
    grain: null,
    softness: 0,
    specks: 0,
  };
  let cur = img;
  // run one step: an injected implementation (checked) or the built-in one
  function* run(id: AutoFixId, builtin: () => RgbaImage): Generator<StepRequest, void, RgbaImage> {
    applied.push(id);
    if (dry) return;
    const ext = steps[id];
    if (!ext) {
      cur = builtin();
      return;
    }
    const out = yield { step: ext, img: cur, analysis, id };
    assertImage(out, `autoFix(${id})`);
    if (out.width !== img.width || out.height !== img.height) {
      throw new RangeError(`autoFix: step "${id}" changed the size ${img.width}×${img.height} → ${out.width}×${out.height}`);
    }
    cur = out;
  }

  // 0. moiré first: measured on the input at a fixed page scale (the same answer for a preview
  //    and for the full photo), removed before the paper is modelled — the per-channel paper
  //    model would turn a screen's rainbow bands into patchy colour casts
  let moire = false;
  let screen = false;
  let screenHint = false;
  if (!skip.has("moire")) {
    let page: RgbaImage | undefined;
    const copy = (): RgbaImage => (page ??= measuringCopy(img)); // shared by the analysis and the reduction
    const ma = moireAnalysis(img, 8, false, opts.photo, copy);
    analysis.moire = ma;
    moire = ma.score >= MOIRE;
    screen = ma.texture >= SCREEN_TEXTURE;
    screenHint = ma.texture >= SCREEN_HINT;
    if (wants("moire", moire)) yield* run("moire", () => reduceMoireWith(img, { known: !!opts.replay }, ma, copy));
  }

  // … and grain, unless what looks like it is a screen's pattern
  const paper0 = paperOf(img);
  const model0 = photoModel(paper0, opts.photo);
  const photo = model0.photo;
  if (!skip.has("grain") && !photo && cur === img && !(moire || screen)) {
    const told = skip.has("moire") ? undefined : false;
    analysis.grain = paperGrain(img, model0, told);
    if (wants("grain", analysis.grain !== null)) yield* run("grain", () => calmPage(img, model0, told));
  }

  // 1–2. lighting and colour cast (one division by the rescaled paper model): decided on the
  //      input's paper (a dry run decides the same), divided by the paper of the calm page
  const st0 = paperStats(model0);
  analysis.paperFraction = model0.paperFraction;
  analysis.shading = st0.shading;
  analysis.paperLevel = st0.level;
  analysis.colorCast = st0.cast;
  // a document: enough paper, and paper that is light (not a blackboard / a dark photo); on a photograph only its border tells
  const doc = photo ? !!photo.light : model0.paperFraction >= MIN_PAPER && st0.level >= MIN_LEVEL;
  const fixShading = wants("shadows", doc && st0.shading >= SHADING);
  const fixLighting = wants("lighting", doc && st0.level < DIM_PAPER);
  const fixCast = wants("color_cast", doc && st0.cast >= CAST_MIN && st0.cast <= CAST_MAX);
  const mine = !(opts.beforeLook && (photo || model0.paperFraction >= PAGE_PAPER));
  const builtinLight = { shadows: mine && fixShading && !steps.shadows, lighting: mine && fixLighting && !steps.lighting, cast: mine && fixCast && !steps.color_cast };
  const model = cur === img || photo ? model0 : estimatePaper(cur);
  const st = cur === img ? st0 : paperStats(model);
  if (!dry && (builtinLight.shadows || builtinLight.lighting || builtinLight.cast)) {
    cur = relight(cur, model, st, builtinLight.shadows, builtinLight.lighting, builtinLight.cast);
  }
  if (fixShading) yield* run("shadows", () => cur);
  if (fixLighting) yield* run("lighting", () => cur);
  if (fixCast) yield* run("color_cast", () => cur);

  // 3. show-through (pictures located with the input's paper model: same geometry); a screen has no back
  let text: ShowThroughAnalysis | null = null;
  if (!skip.has("show_through") && (!(screen || photo) || force.has("show_through"))) {
    const ghosts = ghostsOn(cur, 0.75, model);
    analysis.showThrough = text = ghosts.analysis;
    if (wants("show_through", text.score >= SHOW_THROUGH)) yield* run("show_through", () => ghosts.lifted());
  }

  // softness of the text: the steepness of its edges for their depth, which does not depend on
  // the resolution (on a moiré page it only informs: sharpening would bring the pattern back)
  let soft = 0;
  if (!skip.has("sharpen") && !photo) {
    text ??= ghostsOn(cur, 0.75, model).analysis;
    if (text.textMarks >= 50) soft = clamp((CRISP_TEXT - text.textSharpness) / SOFT_RANGE, 0, 1);
  }
  analysis.softness = soft;

  // 5. gentle sharpening of soft pages (not over a moiré pattern)
  if (wants("sharpen", soft >= SOFT && !moire && !screenHint)) {
    const s = clamp((soft - SOFT) / 0.5, 0, 1);
    const at = cur;
    yield* run("sharpen", () => sharpen(at, { amount: 0.4 + 0.6 * s, radius: 0.9 + 1.1 * s, threshold: 3, overshoot: 2 }));
  }

  // 6. specks (opt-in)
  if ((opts.specks || force.has("specks")) && !skip.has("specks")) {
    const sp = removeSpecks(cur, !dry && !steps.specks);
    analysis.specks = sp.count;
    if (sp.count > 0 || force.has("specks")) yield* run("specks", () => sp.image);
  }

  let image = cur;
  if (cur === img) {
    image = { width: img.width, height: img.height, data: new Uint8ClampedArray(img.data) };
    rememberPaper(image, paper0); // (a filter usually follows)
  }
  applied.sort((x, y) => AUTO_FIXES.indexOf(x) - AUTO_FIXES.indexOf(y));
  return { image, applied, analysis };
}

function isPromise(v: unknown): v is Promise<unknown> {
  return !!v && typeof (v as { then?: unknown }).then === "function";
}

/**
 * Measure the page and apply the fixes it needs (see the module doc for the order). The input is
 * not modified; `applied` lists what was done, `analysis` the measurements. Injected `steps` must
 * be synchronous here — use `autoFixAsync` for asynchronous ones (ML models).
 */
export function autoFix(img: RgbaImage, opts: AutoFixOptions = {}): AutoFixResult {
  assertImage(img, "autoFix");
  const done = atOnce(img, opts);
  if (done) return done;
  const it = pipeline(img, opts);
  let r = it.next();
  while (!r.done) {
    const { step, img: at, analysis, id } = r.value;
    const out = step(at, analysis);
    if (isPromise(out)) throw new TypeError(`autoFix: step "${id}" is asynchronous — use autoFixAsync`);
    r = it.next(out);
  }
  return r.value;
}

/** `autoFix` with asynchronous `steps` (e.g. an ML model running on another thread). */
export async function autoFixAsync(img: RgbaImage, opts: AutoFixOptions = {}): Promise<AutoFixResult> {
  assertImage(img, "autoFixAsync");
  const done = atOnce(img, opts);
  if (done) return done;
  const it = pipeline(img, opts);
  let r = it.next();
  while (!r.done) {
    const { step, img: at, analysis } = r.value;
    r = it.next(await step(at, analysis));
  }
  return r.value;
}
