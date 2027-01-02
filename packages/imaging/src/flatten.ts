/**
 * One curved page laid flat (彎曲矯正): a book page that dives into the spine, a receipt that rolls up,
 * a letter that still has its folds, a sheet bent both ways.
 *
 * Paper bends in one direction at a time, and each direction leaves its own trace. Curved from left to
 * right, the text lines bow: that is `dewarpPage`. Curved from top to bottom, the lines stay straight,
 * but what comes closer to the camera gets wider: text margins, the sides of the page and upright
 * table lines bow, and the rows are squeezed where the paper turns away. It is the same model seen
 * from the side, so the same solver takes it, on what stands upright instead of on text lines.
 * Both corrections are put together and the page is resampled once, from the original pixels.
 *
 * It runs on every photographed page, before anybody knows which way is up, and most pages are flat.
 * So the page may lie on its side, and what both directions need (even light, text lines) is found
 * once, on a small copy.
 */
import { type CurlFrame, type DewarpOptions, edgesIn, type LineDetection, type LineObs, linesIn, type PageCurl, type PagePart, planCurl, trimmed } from "./dewarp.ts";
import { native } from "./internal/native.ts";
import { estimatePaper, normalizeToPaper } from "./internal/paper.ts";
import { fastDownscale, packedPixels } from "./internal/resample.ts";
import { findRules, ruleStrip, transposed } from "./internal/rules.ts";
import { assertImage, clamp } from "./internal/util.ts";
import type { RgbaImage } from "./types.ts";

export interface FlattenOptions extends Pick<DewarpOptions, "focalLength"> {
  /** Cut off what is not the page: desk that shows beside a narrower part. Default true. */
  cropToEdges?: boolean;
  /** Bends smaller than this stay, in input pixels. Default 0.15 % of the longer side, at least 2. */
  minBow?: number;
  /**
   * The same page, pixel for pixel, as it is to be drawn. The bend is told from the page as it was
   * photographed, where the sides of the paper stand out against the table; once `coverEdges` has carried
   * the paper on over the table, they can't be seen any more.
   */
  pixels?: RgbaImage;
  /**
   * How the page is bent, if it was laid flat before, at whatever size: it is laid flat in the same way, and
   * nothing is measured. Measured twice, a bend comes out a little different each time, and what was found on
   * one flat page does not lie in the same place on the other.
   */
  bend?: PageBend;
}

/** What made a bent page flat. Free of its size, and plain data: it can be kept with the page. */
export interface PageBend {
  /** The lines ran from top to bottom: x and y change places in all that follows. */
  lying?: boolean;
  /** Bent from left to right, and (after that is put right) from top to bottom. */
  across?: BendWay;
  sides?: BendWay;
  /** What was left of the flat page (see `cropToEdges`). */
  part?: PagePart;
}

/** One way in which a page was bent. What lies at p along the flat page comes from `at`, and what lies at q across it from a + b · q; all are shares of the page, told for `NODES` places p from one end to the other. */
export interface BendWay {
  /** How far lines were bent at most, as a share of the longer side. */
  bow: number;
  /** The flat page, along and across, as shares of the bent one. */
  long: number;
  wide: number;
  at: number[];
  a: number[];
  b: number[];
}

export interface FlattenResult {
  /** The flat page; the given image (or `pixels`) itself if it is flat already. */
  image: RgbaImage;
  flat: boolean;
  /** How far lines were bent at most (input pixels): text lines, and margins and page sides. */
  bow: number;
  sideBow: number;
  /** How it was bent; null if it was flat. */
  bend: PageBend | null;
}

/** Size of the analysis copy. */
const VIEW = 1000;

/** The page as the checks see it: small, evenly lit, paper at 255. */
interface Sheet {
  w: number;
  h: number;
  luma: Uint8Array;
  /** The same as darkness: paper at 0. */
  dark: Uint8Array;
  text: LineDetection;
  /** Size of the page itself in pixels. */
  W: number;
  H: number;
}

export function flattenPage(img: RgbaImage, opts: FlattenOptions = {}): FlattenResult {
  assertImage(img, "flattenPage");
  const drawn = opts.pixels ?? img;
  if (drawn.width !== img.width || drawn.height !== img.height) throw new RangeError(`@freedomscan/imaging: flattenPage: pixels are ${drawn.width}×${drawn.height}, the page ${img.width}×${img.height}`);
  const asItIs: FlattenResult = { image: drawn, flat: true, bow: 0, sideBow: 0, bend: null };
  const done = native()?.flattened(img, opts);
  if (done) return done.found ?? asItIs;
  const long = Math.max(img.width, img.height);
  if (opts.bend) return laidFlat(drawn, opts.bend, long);
  const least = opts.minBow ?? Math.max(2, 0.0015 * long);
  const model: DewarpOptions = { minCurlPx: least, cropToEdges: opts.cropToEdges ?? true, ...(opts.focalLength ? { focalLength: opts.focalLength } : {}) };
  // judged on an evenly lit copy: the edge of a shadow is not the side of the page
  const copy = fastDownscale(img, VIEW).image;
  const paper = estimatePaper(copy);
  if (paper.paperFraction < 0.15) return asItIs; // (a picture, no page)
  const luma = new Uint8Array(copy.width * copy.height);
  normalizeToPaper(copy, paper, 1, luma);
  // A page may lie on its side (nobody has said yet which way is up), and Chinese and Japanese may run
  // from top to bottom. Then x and y change places, here and when the page is resampled.
  const lying = linesRunDown(luma, copy.width, copy.height);
  const page = lying ? sheetOf(transposed(luma, copy.width, copy.height), copy.height, copy.width, img.height, img.width) : sheetOf(luma, copy.width, copy.height, img.width, img.height);
  const across = rowCurl(page, model);
  const sides = sideCurl(across ? straightened(page, across) : page, model);
  if (!across && !sides) return asItIs;
  let image = resampled(drawn, across && mapOf(across), sides && mapOf(sides), lying);
  const bend: PageBend = {};
  if (lying) bend.lying = true;
  const along = lying ? img.height : img.width;
  const down = lying ? img.width : img.height;
  if (across) bend.across = wayOf(across, along, down, long);
  if (sides) bend.sides = wayOf(sides, across ? across.height : down, across ? across.width : along, long);
  if (model.cropToEdges) {
    const r = trimmed(image);
    image = r.image;
    bend.part = r.part.map(short) as PagePart;
  }
  return { image, flat: false, bow: across?.maxBow ?? 0, sideBow: sides?.maxBow ?? 0, bend };
}

/** Places at which a bend is told. Paper bends softly: a line from one to the next is off by less than a tenth of a pixel. */
export const NODES = 65;

const short = (v: number): number => Math.round(v * 1e5) / 1e5 + 0; // (no -0)

/** A curl of a page `long` × `wide` pixels (along and across), as shares of it. */
function wayOf({ maxBow, width, height, map }: PageCurl, long: number, wide: number, side: number): BendWay {
  const at: number[] = [];
  const a: number[] = [];
  const b: number[] = [];
  for (let k = 0; k < NODES; k++) {
    // (between two columns, and half a column on beyond the first and the last)
    const q = (k / (NODES - 1)) * width - 0.5;
    const i = clamp(Math.floor(q), 0, Math.max(0, width - 2));
    const j = Math.min(width - 1, i + 1);
    const f = q - i;
    const there = (v: Float32Array): number => v[i] + (v[j] - v[i]) * f;
    at.push(short(there(map.srcX) / long));
    a.push(short(there(map.rowA) / wide));
    b.push(short((there(map.rowB) * height) / wide));
  }
  return { bow: short(maxBow / side), long: short(width / long), wide: short(height / wide), at, a, b };
}

/** The same bend on a page `long` × `wide` pixels. */
function curlOf(way: BendWay, long: number, wide: number): FlatMap {
  const width = Math.max(1, Math.round(way.long * long));
  const height = Math.max(1, Math.round(way.wide * wide));
  const out: FlatMap = { width, height, srcX: new Float32Array(width), rowA: new Float32Array(width), rowB: new Float32Array(width) };
  for (let i = 0; i < width; i++) {
    const q = ((i + 0.5) / width) * (NODES - 1);
    const k = Math.min(NODES - 2, Math.floor(q));
    const f = q - k;
    const there = (v: readonly number[]): number => v[k] + (v[k + 1] - v[k]) * f;
    out.srcX[i] = there(way.at) * long;
    out.rowA[i] = there(way.a) * wide;
    out.rowB[i] = (there(way.b) * wide) / height;
  }
  return out;
}

/** A page whose bend is known. */
function laidFlat(img: RgbaImage, bend: PageBend, side: number): FlattenResult {
  const lying = bend.lying ?? false;
  const along = lying ? img.height : img.width;
  const down = lying ? img.width : img.height;
  const across = bend.across ? curlOf(bend.across, along, down) : null;
  const sides = bend.sides ? curlOf(bend.sides, across ? across.height : down, across ? across.width : along) : null;
  if (!across && !sides) return { image: img, flat: true, bow: 0, sideBow: 0, bend: null };
  const image = resampled(img, across, sides, lying);
  return { image: bend.part ? trimmed(image, bend.part).image : image, flat: false, bow: (bend.across?.bow ?? 0) * side, sideBow: (bend.sides?.bow ?? 0) * side, bend };
}

/** Where each column of a flat page comes from, and its size. */
type FlatMap = PageCurl["map"] & { width: number; height: number };

const mapOf = ({ map, width, height }: PageCurl): FlatMap => ({ ...map, width, height });

function sheetOf(luma: Uint8Array, w: number, h: number, W: number, H: number): Sheet {
  const dark = new Uint8Array(w * h);
  for (let i = 0; i < dark.length; i++) dark[i] = 255 - luma[i];
  return { w, h, luma, dark, text: linesIn(dark, w, h), W, H };
}

/** Parts of the page in which the direction of the writing is judged: 4 cells of 25 pixels, one every cell. */
const CELL = 25;
const PART = 4;

/**
 * Whether lines of writing run from top to bottom. Across the lines ink and gaps take turns, along
 * them it is even: so in most parts of the page either the sums over its rows change more, or those
 * over its columns.
 */
function linesRunDown(luma: Uint8Array, w: number, h: number): boolean {
  const cols = Math.floor(w / CELL);
  const rows = Math.floor(h / CELL);
  // the ink in each row from the left up to each cell, in each column from the top, and in each cell
  const left = new Int32Array(h * (cols + 1));
  const above = new Int32Array((rows + 1) * w);
  const cells = new Int32Array(rows * cols);
  for (let y = 0; y < rows * CELL; y++) {
    const r = (y / CELL) | 0;
    const o = y * (cols + 1);
    const c = (r + 1 - y) * w;
    for (let q = 0, i = y * w; q < cols; q++) {
      let s = 0;
      for (const e = i + CELL; i < e; i++) {
        const v = luma[i] > 165 ? 255 - luma[i] : 90; // (a picture or a bar counts no more than text)
        s += v;
        above[c + i] += v;
      }
      left[o + q + 1] = left[o + q] + s;
      cells[r * cols + q] += s;
    }
  }
  for (let i = w; i < above.length; i++) above[i] += above[i - w];
  // ink is compared over the distance from a line of writing to the gap beside it
  const lag = Math.max(2, Math.round(0.008 * Math.max(w, h)));
  let votes = 0;
  let parts = 0;
  for (let r = 0; r + PART <= rows; r++) {
    for (let q = 0; q + PART <= cols; q++) {
      let ink = 0;
      for (let v = r; v < r + PART; v++) for (let u = q; u < q + PART; u++) ink += cells[v * cols + u];
      ink /= (PART * CELL) ** 2;
      if (ink < 2.5 || ink > 55) continue; // (blank, or a picture)
      const at = r * CELL * (cols + 1) + q;
      const across = changes(left, at, at + PART, cols + 1, lag);
      const down = changes(above, r * w + q * CELL, (r + PART) * w + q * CELL, 1, lag);
      votes += (across - down) / (across + down + 1);
      parts++;
    }
  }
  return parts > 0 && votes < -0.05 * parts;
}

/** How much the sums between a and b (both moving on by `step`) change from one to the `lag`th next, over the width of a part. */
function changes(sums: Int32Array, a: number, b: number, step: number, lag: number): number {
  let s = 0;
  const far = lag * step;
  for (const e = a + (CELL * PART - lag) * step; a < e; a += step, b += step) {
    const d = sums[b + far] - sums[a + far] - sums[b] + sums[a];
    s += d * d;
  }
  return s;
}

/** Bend from left to right, from text lines and the upper and lower side of the page. */
function rowCurl({ w, h, luma, text, W, H }: Sheet, opts: DewarpOptions): PageCurl | null {
  if (text.lines.length < 3) return null;
  const found = edgesIn(luma, w, h, text.charH);
  const edges: [LineObs, LineObs] | null = found && [found.top, found.bottom];
  const frame: CurlFrame = { W, H, w, h, sx: w / W, sy: h / H, charH: text.charH };
  const plan = planCurl(text.lines, edges, frame, 3, opts);
  if (plan.flat || plan.confidence < 0.35) return null;
  // Handwriting wanders and a photo has edges of all kinds, and the model would follow them. On bent
  // paper neighbours bend alike: the odd lines by themselves have to tell the same bend as the even ones.
  const all = [...text.lines, ...(edges ?? [])].sort((a, b) => mean(a.ys) - mean(b.ys));
  const told = [0, 1].map((odd) => planCurl(all.filter((_, k) => k % 2 === odd), null, frame, 2, { ...opts, minCurlPx: 0 }));
  let alike = 0;
  let size = 0;
  for (const o of all) {
    const [a, b] = told.map((p) => moved(o, p, frame));
    for (let k = 0; k < a.length; k++) {
      alike += 2 * a[k] * b[k];
      size += a[k] ** 2 + b[k] ** 2;
    }
  }
  return alike > 0.72 * size ? plan : null;
}

/** The small page after the first correction. */
function straightened(page: Sheet, curl: PageCurl): Sheet {
  const sx = page.w / page.W;
  const sy = page.h / page.H;
  const k = Math.min(1, VIEW / Math.max(curl.width, curl.height));
  const w = Math.max(8, Math.round(curl.width * k));
  const h = Math.max(8, Math.round(curl.height * k));
  const out = new Uint8Array(w * h);
  const { srcX, rowA, rowB } = curl.map;
  for (let x = 0; x < w; x++) {
    const i = Math.min(curl.width - 1, Math.floor(((x + 0.5) * curl.width) / w));
    const u = clamp(Math.floor(srcX[i] * sx), 0, page.w - 1);
    for (let y = 0; y < h; y++) {
      const v = clamp(Math.floor((rowA[i] + rowB[i] * (((y + 0.5) * curl.height) / h)) * sy), 0, page.h - 1);
      out[y * w + x] = page.luma[v * page.w + u];
    }
  }
  return sheetOf(out, w, h, curl.width, curl.height);
}

/** Points one above the other, e.g. the beginnings of lines at one margin. */
interface Spot {
  x: number;
  y: number;
}

/**
 * The longest row of spots that stand above each other, as the starts of lines at a margin do; other
 * lines (indented, centred, continued after a gap) are left out. null if there is none worth it.
 */
function marginOf(spots: readonly Spot[], charH: number, h: number): Spot[] | null {
  if (spots.length < 6) return null;
  const p = [...spots].sort((a, b) => a.y - b.y);
  const score = new Float64Array(p.length);
  const back = new Int32Array(p.length).fill(-1);
  let end = -1;
  for (let i = 0; i < p.length; i++) {
    score[i] = 1;
    for (let j = i - 1; j >= 0; j--) {
      const dy = p[i].y - p[j].y;
      const dx = Math.abs(p[i].x - p[j].x);
      if (dy < 0.4 * charH || dy > 0.2 * h || dx > 0.3 * charH + 0.05 * Math.min(dy, 5 * charH)) continue;
      const s = score[j] + 1 - (0.6 * dx) / charH - (0.5 * dy) / h;
      if (s > score[i]) {
        score[i] = s;
        back[i] = j;
      }
    }
    if (end < 0 || score[i] > score[end]) end = i;
  }
  const out: Spot[] = [];
  for (let i = end; i >= 0; i = back[i]) out.unshift(p[i]);
  // the ends decide about the bend: a centred last line that begins near the margin is not part of it
  for (const near of [out, null]) {
    const o = near ?? out.reverse();
    while (o.length > 5) {
      const [a, b, c, d] = [o[0], o[1], o[2], o[3]];
      const slope = ((b.x + c.x) / 2 - d.x) / ((b.y + c.y) / 2 - d.y || 1);
      if (Math.abs(a.x - b.x - clamp(slope, -0.06, 0.06) * (a.y - b.y)) < 0.35 * charH + 0.02 * Math.abs(a.y - b.y)) break;
      o.shift();
    }
  }
  out.reverse();
  const span = out[out.length - 1].y - out[0].y;
  if (out.length < 6 || span < 0.45 * h || span / (out.length - 1) > 0.07 * h) return null;
  // ragged: words that happen to begin near each other
  let rough = 0;
  for (let i = 1; i < out.length - 1; i++) rough += Math.abs(out[i].x - (out[i - 1].x + out[i + 1].x) / 2);
  return rough / (out.length - 2) < 0.14 * charH ? out : null;
}

/** An upright line as an observation for the solver, which works along x. */
const turned = (spots: readonly Spot[], weight: number): LineObs => ({ xs: spots.map((s) => s.y), ys: spots.map((s) => s.x), ws: spots.map(() => weight), kind: 0 });

/** Bend from top to bottom, as a transposed curl map; null when there is none or it can't be told. */
function sideCurl({ w, h, luma, dark, text, W, H }: Sheet, opts: DewarpOptions): PageCurl | null {
  const charH = text.charH || 10;
  const lines: LineObs[] = [];
  for (const side of ["left", "right"] as const) {
    let spots: Spot[] = text.words.map((o) => ({ x: o[side], y: o.y }));
    for (let n = 0; n < 2; n++) {
      const margin = marginOf(spots, charH, h);
      if (!margin) break;
      lines.push(turned(margin, 2)); // (few points, each worth more than one of an edge)
      spots = spots.filter((s) => !margin.includes(s));
    }
  }
  for (const r of findRules(dark, w, h, { level: 40, strip: ruleStrip(VIEW), maxThick: 6, only: "vertical" })) {
    if (r.to - r.from < 0.3 * h || r.centre.length < 6) continue;
    const at = r.centre[r.centre.length >> 1];
    if (at < 0.03 * w || at > 0.97 * w) continue; // (desk along the side of the page)
    lines.push(turned(Array.from(r.centre, (x, k) => ({ x: x + 0.5, y: r.first + k * r.step })), 1.5));
  }
  // the sides of the page against the desk
  const found = edgesIn(transposed(luma, w, h), h, w, charH);
  const edges: [LineObs, LineObs] | null = found && [found.top, found.bottom];
  const all = edges ? [...lines, ...edges] : lines;
  if (all.length < 2) return null;
  // two margins side by side say little about how the width changes
  const places = all.map((o) => mean(o.ys));
  if (Math.max(...places) - Math.min(...places) < 0.3 * w) return null;
  const frame: CurlFrame = { W: H, H: W, w: h, h: w, sx: h / H, sy: w / W, charH };
  const plan = planCurl(lines, edges, frame, 2, { ...opts, nadir: { x: H / 2, y: W / 2 } });
  if (plan.flat || plan.maxBow < (opts.minCurlPx ?? 2)) return null;
  // It has to do what it is for: take most of the bend out of these lines, and not of one alone,
  // which may simply be a ragged margin.
  let before = 0;
  let after = 0;
  let better = 0;
  for (const o of all) {
    const b = bends(o, plan, frame);
    before += b.span * b.before;
    after += b.span * b.after;
    if (b.after < 0.6 * b.before) better++;
  }
  return better > 1 && after < 0.6 * before ? plan : null;
}

const mean = (v: readonly number[]): number => v.reduce((a, b) => a + b, 0) / v.length;

/** How bent a line is before and after the correction. */
function bends(o: LineObs, plan: PageCurl, { sx, sy }: CurlFrame): { span: number; before: number; after: number } {
  const flat = o.xs.map((x, k) => flatPlace(plan, x / sx, o.ys[k] / sy));
  const after = straightRest(flat.map((p) => p.at * sx), flat.map((p) => p.across * sy));
  return { span: o.xs[o.xs.length - 1] - o.xs[0], before: rms(straightRest(o.xs, o.ys)), after: rms(after) };
}

/** What the correction does to each point of a line, but for moving and turning it as a whole. */
const moved = (o: LineObs, plan: PageCurl, { sx, sy }: CurlFrame): number[] => straightRest(o.xs, o.xs.map((x, k) => flatPlace(plan, x / sx, o.ys[k] / sy).across * sy - o.ys[k]));

const rms = (v: readonly number[]): number => Math.sqrt(v.reduce((s, q) => s + q * q, 0) / v.length);

/** Distances of points from the straight line through them. */
function straightRest(xs: readonly number[], ys: readonly number[]): number[] {
  const mx = mean(xs);
  const my = mean(ys);
  let xx = 0;
  let xy = 0;
  for (let k = 0; k < xs.length; k++) {
    xx += (xs[k] - mx) ** 2;
    xy += (xs[k] - mx) * (ys[k] - my);
  }
  const slope = xx > 0 ? xy / xx : 0;
  return ys.map((y, k) => y - my - slope * (xs[k] - mx));
}

/** Where a point of the bent page comes to lie: along the map and across it. */
function flatPlace(c: PageCurl, at: number, across: number): { at: number; across: number } {
  const { srcX, rowA, rowB } = c.map;
  let lo = 0;
  let hi = srcX.length - 1;
  while (hi - lo > 1) {
    const m = (lo + hi) >> 1;
    if (srcX[m] <= at) lo = m;
    else hi = m;
  }
  const t = clamp((at - srcX[lo]) / Math.max(1e-6, srcX[hi] - srcX[lo]), 0, 1);
  const a = rowA[lo] + (rowA[hi] - rowA[lo]) * t;
  const b = rowB[lo] + (rowB[hi] - rowB[lo]) * t;
  return { at: lo + t + 0.5, across: (across - a) / b };
}

/** Cubic (Catmull-Rom) weights for 64 positions between two pixels: text stays as sharp as it was. */
const CUBIC = ((): Float32Array => {
  const out = new Float32Array(65 * 4);
  for (let k = 0; k <= 64; k++) {
    const f = k / 64;
    out[4 * k] = -0.5 * f ** 3 + f * f - 0.5 * f;
    out[4 * k + 1] = 1.5 * f ** 3 - 2.5 * f * f + 1;
    out[4 * k + 2] = -1.5 * f ** 3 + 2 * f * f + 0.5 * f;
    out[4 * k + 3] = 0.5 * f ** 3 - 0.5 * f * f;
  }
  return out;
})();

/**
 * Beside the narrow part of a rolled page there is nothing: its paper is carried on from just inside. The
 * outermost pixel is no good for that, it is half table, and would be drawn out into a line.
 */
const within = (v: number, last: number): number => (v < 0 ? Math.min(BESIDE, last) : v > last ? Math.max(0, last - BESIDE) : v);
const BESIDE = 3;

/** The page through both maps: rows first (`sides`), then columns (`across`). `lying`: the maps have x and y changed. */
function resampled(img: RgbaImage, across: FlatMap | null, sides: FlatMap | null, lying: boolean): RgbaImage {
  const W = img.width;
  const H = img.height;
  const outW = sides ? sides.height : (across as FlatMap).width;
  const outH = sides ? sides.width : (across as FlatMap).height;
  const src = packedPixels(img.data);
  const out = new Uint8ClampedArray(4 * outW * outH);
  const next = lying ? 4 * outH : 4;
  for (let v = 0; v < outH; v++) {
    const yb = sides ? sides.srcX[v] : v + 0.5;
    const a = sides ? sides.rowA[v] : 0;
    const b = sides ? sides.rowB[v] : 1;
    for (let u = 0, o = lying ? 4 * v : 4 * v * outW; u < outW; u++, o += next) {
      let x = a + b * (u + 0.5);
      let y = yb;
      if (across) {
        const { srcX, rowA, rowB } = across;
        const q = clamp(x - 0.5, 0, across.width - 1.001);
        const i = q | 0;
        const j = Math.min(across.width - 1, i + 1);
        const f = q - i;
        x = srcX[i] + (srcX[j] - srcX[i]) * f;
        y = rowA[i] + (rowA[j] - rowA[i]) * f + (rowB[i] + (rowB[j] - rowB[i]) * f) * yb;
      }
      if (lying) {
        const t = x;
        x = y;
        y = t;
      }
      x = within(x - 0.5, W - 1);
      y = within(y - 0.5, H - 1);
      const x0 = x | 0;
      const y0 = y | 0;
      const fx = 4 * Math.round((x - x0) * 64);
      const fy = 4 * Math.round((y - y0) * 64);
      const xa = x0 > 0 ? x0 - 1 : 0;
      const xc = x0 + 1 < W ? x0 + 1 : W - 1;
      const xd = x0 + 2 < W ? x0 + 2 : W - 1;
      const w0 = CUBIC[fx];
      const w1 = CUBIC[fx + 1];
      const w2 = CUBIC[fx + 2];
      const w3 = CUBIC[fx + 3];
      let r = 0;
      let g = 0;
      let bl = 0;
      for (let k = 0; k < 4; k++) {
        const row = y0 + k - 1;
        const at = (row < 0 ? 0 : row >= H ? H - 1 : row) * W;
        const wy = CUBIC[fy + k];
        const p0 = src[at + xa];
        const p1 = src[at + x0];
        const p2 = src[at + xc];
        const p3 = src[at + xd];
        r += wy * (w0 * (p0 & 255) + w1 * (p1 & 255) + w2 * (p2 & 255) + w3 * (p3 & 255));
        g += wy * (w0 * ((p0 >>> 8) & 255) + w1 * ((p1 >>> 8) & 255) + w2 * ((p2 >>> 8) & 255) + w3 * ((p3 >>> 8) & 255));
        bl += wy * (w0 * ((p0 >>> 16) & 255) + w1 * ((p1 >>> 16) & 255) + w2 * ((p2 >>> 16) & 255) + w3 * ((p3 >>> 16) & 255));
      }
      out[o] = r;
      out[o + 1] = g;
      out[o + 2] = bl;
      out[o + 3] = 255;
    }
  }
  return lying ? { width: outH, height: outW, data: out } : { width: outW, height: outH, data: out };
}
