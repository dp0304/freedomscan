/**
 * Page or photograph? What is light and smooth passes for paper (internal/paper.ts), and a photo has
 * that too: a sky, an egg, a white dress. Whoever divides by that "paper" bleaches it. So the paper
 * model says when it is a photograph:
 *
 *  - A print with a blank border, or a poster: the rim lies under one even light, and most of what it
 *    frames is something else, and no rows of print. That light falls on all of it, and can be taken off.
 *  - A picture that goes to the edge: hardly anything is printed on blank ground, and what passed for
 *    paper does not lie under one light. What is light and what is picture nobody can tell. (A creased
 *    receipt with pale print, and a page with a lamp on one corner, are like that, too: there the rows
 *    of print tell.)
 *
 * In doubt it is a page.
 */
import type { PaperModel } from "./paper.ts";
import { packedPixels } from "./resample.ts";

/**
 * Light that changes evenly across a picture: the logarithm of red, green and blue (six coefficients
 * each) over 1, x, y, xy, x², y², with x and y from −½ to ½.
 */
export type Light = Float64Array;

/** Places in a picture and the logarithm of the colour there. */
interface Samples {
  n: number;
  x: Float64Array;
  y: Float64Array;
  /** Red, green, blue. */
  log: [Float64Array, Float64Array, Float64Array];
}

const LOG = Float64Array.from({ length: 256 }, (_, v) => Math.log(Math.max(1, v)));
const samples = (n: number): Samples => ({ n: 0, x: new Float64Array(n), y: new Float64Array(n), log: [new Float64Array(n), new Float64Array(n), new Float64Array(n)] });

function add(s: Samples, x: number, y: number, r: number, g: number, b: number): void {
  s.x[s.n] = x;
  s.y[s.n] = y;
  s.log[0][s.n] = r;
  s.log[1][s.n] = g;
  s.log[2][s.n++] = b;
}

const at = (k: Light, c: number, x: number, y: number): number => k[6 * c] + k[6 * c + 1] * x + k[6 * c + 2] * y + k[6 * c + 3] * x * y + k[6 * c + 4] * x * x + k[6 * c + 5] * y * y;

/** Least squares over the samples in use; the curved terms are held back a little, where only a part of the rim tells them. */
function fit(s: Samples, use: Uint8Array): Light | null {
  const m = new Float64Array(6 * 9);
  const f = new Float64Array(6);
  let count = 0;
  for (let i = 0; i < s.n; i++) {
    if (!use[i]) continue;
    const x = s.x[i];
    const y = s.y[i];
    f[0] = 1;
    f[1] = x;
    f[2] = y;
    f[3] = x * y;
    f[4] = x * x;
    f[5] = y * y;
    for (let a = 0, o = 0; a < 6; a++, o += 9) {
      const v = f[a];
      for (let b = a; b < 6; b++) m[o + b] += v * f[b];
      m[o + 6] += v * s.log[0][i];
      m[o + 7] += v * s.log[1][i];
      m[o + 8] += v * s.log[2][i];
    }
    count++;
  }
  if (count < 24) return null;
  for (let a = 0; a < 6; a++) {
    for (let b = 0; b < a; b++) m[9 * a + b] = m[9 * b + a];
    m[10 * a] += count * (a < 3 ? 1e-6 : 3e-4);
  }
  // Gauss and Jordan (the matrix is positive definite: no pivots needed)
  for (let a = 0; a < 6; a++) {
    const d = m[10 * a];
    if (d < 1e-12) return null;
    for (let b = a; b < 9; b++) m[9 * a + b] /= d;
    for (let c = 0; c < 6; c++) {
      const k = m[9 * c + a];
      if (c !== a && k) for (let b = a; b < 9; b++) m[9 * c + b] -= k * m[9 * a + b];
    }
  }
  return Float64Array.from({ length: 18 }, (_, i) => m[9 * (i % 6) + 6 + Math.floor(i / 6)]);
}

/** How far a sample is from the light: its luma (green stands for it), and the spread of its channels. */
const lumaOff = (k: Light, s: Samples, i: number): number => Math.abs(s.log[1][i] - at(k, 1, s.x[i], s.y[i]));
function hueOff(k: Light, s: Samples, i: number): number {
  const r = s.log[0][i] - at(k, 0, s.x[i], s.y[i]);
  const g = s.log[1][i] - at(k, 1, s.x[i], s.y[i]);
  const b = s.log[2][i] - at(k, 2, s.x[i], s.y[i]);
  return Math.max(r, g, b) - Math.min(r, g, b);
}

/** The light that most of the samples agree on, starting with the light ones; `use` marks them. */
function agreed(s: Samples, start: number, fits: (k: Light, i: number) => boolean): { light: Light; share: number } | null {
  const sorted = s.log[1].slice(0, s.n).sort();
  const least = sorted[Math.min(s.n - 1, Math.floor(start * s.n))] - 0.16;
  const use = Uint8Array.from({ length: s.n }, (_, i) => (s.log[1][i] > least ? 1 : 0));
  let light: Light | null = null;
  let kept = 0;
  for (let round = 0; round < 7; round++) {
    light = fit(s, use);
    if (!light) return null;
    let same = true;
    kept = 0;
    for (let i = 0; i < s.n; i++) {
      const v = fits(light, i) ? 1 : 0;
      if (v !== use[i]) same = false;
      kept += use[i] = v;
    }
    if (same) break;
  }
  return light && { light, share: kept / s.n };
}

const RIM_SAMPLES = 160;
/** So much of the rim has to lie under one light … */
const RIM_EVEN = 0.6;
/** … so much of the picture has to be anything but the rim's paper … */
const RIM_SOLID = 0.6;
/** … and hardly any of it lighter: nothing is, on a print, but a lamp's reflection. A dark frame is no blank border. */
const RIM_LIGHTER = 0.06;
/** A page with a shadow over most of it is framed like that, too, but has rows of print in more of its blocks (a comic 17 %, receipts 21 … 30 %). */
const RIM_ROWS = 0.19;
/** Blank paper in a light: so much darker or lighter (logarithm of the luma), so far off in colour. */
const DARKER = -0.105;
const LIGHTER = 0.11;
const COLOURED = 0.08;

const middle = (v: number[]): number => v.sort((a, b) => a - b)[v.length >> 1];

/** The light on a blank border around something that is no page; null when there is none. `px`: the picture (packed), `closed`: without its fine ink. */
export function rimLight(px: Int32Array, closed: Int32Array, w: number, h: number): Light | null {
  const long = Math.max(w, h);
  const off = Math.max(1, Math.round(0.004 * long));
  const deep = Math.max(3, Math.round(0.008 * long));
  if (Math.min(w, h) < 4 * (off + deep)) return null;
  const s = samples(RIM_SAMPLES);
  const around = 2 * (w + h);
  const list = [0, 1, 2].map(() => new Array<number>(deep));
  for (let i = 0; i < RIM_SAMPLES; i++) {
    let p = ((i + 0.5) / RIM_SAMPLES) * around;
    // along the upper, right, lower, left edge, and inwards from there
    const side = p < w ? 0 : p < w + h ? 1 : p < 2 * w + h ? 2 : 3;
    p -= side === 0 ? 0 : side === 1 ? w : side === 2 ? w + h : 2 * w + h;
    const along = Math.min((side & 1 ? h : w) - 1 - off, Math.max(off, Math.floor(p)));
    for (let d = 0; d < deep; d++) {
      const q = off + d;
      const c = side === 0 ? closed[q * w + along] : side === 1 ? closed[along * w + w - 1 - q] : side === 2 ? closed[(h - 1 - q) * w + along] : closed[along * w + q];
      for (let k = 0; k < 3; k++) list[k][d] = (c >>> (8 * k)) & 255;
    }
    const q = off + deep / 2;
    const [x, y] = side === 0 ? [along, q] : side === 1 ? [w - q, along] : side === 2 ? [along, h - q] : [q, along];
    add(s, x / w - 0.5, y / h - 0.5, LOG[middle(list[0])], LOG[middle(list[1])], LOG[middle(list[2])]);
  }
  const found = agreed(s, 0.67, (k, i) => lumaOff(k, s, i) < 0.05 && hueOff(k, s, i) < 0.06);
  return found && found.share >= RIM_EVEN && framed(closed, w, h, found.light) && inRows(px, closed, w, h) < RIM_ROWS ? found.light : null;
}

/** Is most of the picture darker or of another colour than blank paper in this light, and hardly any of it lighter? */
function framed(closed: Int32Array, w: number, h: number, k: Light): boolean {
  let solid = 0;
  let lighter = 0;
  let n = 0;
  for (let y = 1; y < h; y += 3) {
    const v = y / h - 0.5;
    for (let x = 1, i = y * w + 1; x < w; x += 3, i += 3) {
      const u = x / w - 0.5;
      const c = closed[i];
      const r = LOG[c & 255] - at(k, 0, u, v);
      const g = LOG[(c >>> 8) & 255] - at(k, 1, u, v);
      const b = LOG[(c >>> 16) & 255] - at(k, 2, u, v);
      const most = Math.max(r, g, b);
      if (most > LIGHTER) lighter++;
      if (0.3 * r + 0.59 * g + 0.11 * b < DARKER || most > LIGHTER || most - Math.min(r, g, b) > COLOURED) solid++;
      n++;
    }
  }
  return solid >= RIM_SOLID * n && lighter <= RIM_LIGHTER * n;
}

/** Sides of the squares print is looked for in, in cells. */
const SQUARE = 16;
/** A page is blank for the most part, or has print on blank ground in so many of its squares … */
const MOSTLY_BLANK = 0.86;
const PRINTED = 0.05;
/** … (in more, when not even half of its "paper" has one colour) … */
const PRINTED_MORE = 0.1;
const MOTLEY = 0.5;
/** … or so much of its paper lies under one light. */
const ONE_LIGHT = 0.9;
/**
 * With next to no print to vouch for it that is not enough: the sky over dark hills is as even. Then more of it
 * has to, and paper goes all around what is on it: it takes up so much of each edge.
 */
const BARE = 0.025;
const ONE_LIGHT_BARE = 0.95;
const EDGE = 0.3;
/** Under many lights it is a page all the same when rows of print cover so much of it (real pages 12 % and more, photographs up to 6 %). */
export const ROWS = 0.09;
/** Rows are looked for in blocks of so many cells: dark strokes in so much of a row, in none of the rows beside it, and no row higher than this. */
const BLOCK = 48;
const STROKE = 0.85;
const INKED = 0.12;
const CLEAR = 0.05;
const ROW = 16;
/** Strokes lie more unevenly from row to row than by chance, by this factor: the grain of a picture taken at dusk has dark cells anywhere. */
const UNEVEN = 2.5;

/**
 * Is what passed for paper part of a picture? `px`: the page (packed), `closed`: without its fine ink, `paper`:
 * its paper cells, `r, g, b`: the colour of the paper all over it.
 */
export function noPaper(px: Int32Array, closed: Int32Array, paper: Uint8Array, r: Float32Array, g: Float32Array, b: Float32Array, w: number, h: number): boolean {
  const n = w * h;
  // (0 = no paper)
  const luma = new Uint8Array(n);
  const hist = new Int32Array(256);
  for (let i = 0; i < n; i++) {
    if (!paper[i]) continue;
    const p = px[i];
    const y = 255 * ((0.299 * (p & 255)) / r[i] + (0.587 * ((p >>> 8) & 255)) / g[i] + (0.114 * ((p >>> 16) & 255)) / b[i]);
    const v = y < 1 ? 1 : y > 255 ? 255 : y | 0;
    luma[i] = v;
    hist[v]++;
  }
  // (most of the paper is a little darker than the model, which follows its lightest places)
  let usual = 255;
  for (let v = 255; v > 200; v--) if (hist[v] > hist[usual]) usual = v;
  let blank = 0;
  for (let v = usual - 9; v < 256; v++) blank += hist[v];
  if (blank >= MOSTLY_BLANK * n) return false;
  let printed = 0;
  let squares = 0;
  for (let y0 = 0; y0 + SQUARE <= h; y0 += SQUARE) {
    for (let x0 = 0; x0 + SQUARE <= w; x0 += SQUARE, squares++) {
      let light = 0;
      let ink = 0;
      let between = 0;
      for (let y = y0; y < y0 + SQUARE; y++) {
        for (let i = y * w + x0, e = i + SQUARE; i < e; i++) {
          const v = luma[i];
          if (!v) continue;
          if (v >= usual - 9) light++;
          else if (v < 0.8 * usual) ink++;
          else between++;
        }
      }
      if (ink >= 5 && light >= 0.3 * SQUARE * SQUARE && light + ink >= 1.6 * between) printed++;
    }
  }
  if (printed >= PRINTED_MORE * squares) return false;
  const s = samples(Math.ceil(w / 5) * Math.ceil(h / 5));
  for (let y = 2; y < h; y += 5) for (let x = 2, i = y * w + 2; x < w; x += 5, i += 5) if (paper[i]) add(s, x / w - 0.5, y / h - 0.5, Math.log(r[i]), Math.log(g[i]), Math.log(b[i]));
  const found = s.n > 60 ? agreed(s, 0.65, (k, i) => lumaOff(k, s, i) < 0.06) : null;
  if (!found) return false;
  let hue = 0;
  for (let i = 0; i < s.n; i++) if (hueOff(found.light, s, i) < 0.05) hue++;
  const one = Math.min(found.share, hue / s.n);
  if (printed >= PRINTED * squares ? hue >= MOTLEY * s.n : printed < BARE * squares ? one >= ONE_LIGHT_BARE && allAround(paper, w, h) : one >= ONE_LIGHT) return false;
  return inRows(px, closed, w, h) < ROWS;
}

/** The share of the picture in which dark strokes come in rows, with blank ones between them, across or down. */
export function inRows(px: Int32Array, closed: Int32Array, w: number, h: number): number {
  const lumaOf = (p: number): number => 0.299 * (p & 255) + 0.587 * ((p >>> 8) & 255) + 0.114 * ((p >>> 16) & 255);
  const n = w * h;
  const ink = new Uint8Array(n);
  for (let i = 0; i < n; i++) ink[i] = lumaOf(px[i]) < STROKE * lumaOf(closed[i]) ? 1 : 0;
  const count = (wide: number, high: number, along: number, down: number): number => {
    let blocks = 0;
    let rows = 0;
    for (let y0 = 0; y0 + BLOCK <= high; y0 += BLOCK / 2) {
      for (let x0 = 0; x0 + BLOCK <= wide; x0 += BLOCK / 2, blocks++) {
        let found = 0;
        let height = 0; // of the row that has begun
        let [sum, squares] = [0, 0];
        for (let y = y0; y < y0 + BLOCK && height <= ROW; y++) {
          let dark = 0;
          for (let k = 0, i = y * down + x0 * along; k < BLOCK; k++, i += along) dark += ink[i];
          sum += dark;
          squares += dark * dark;
          if (dark >= INKED * BLOCK) height++;
          else if (dark <= CLEAR * BLOCK && height) found++, (height = 0);
        }
        if (found < 2 || height > ROW) continue;
        const mean = sum / BLOCK;
        if (squares / BLOCK - mean * mean >= UNEVEN * mean * (1 - mean / BLOCK)) rows++;
      }
    }
    return blocks ? rows / blocks : 0;
  };
  return Math.max(count(w, h, 1, w), count(h, w, w, 1));
}

function allAround(paper: Uint8Array, w: number, h: number): boolean {
  const along = (from: number, step: number, n: number): boolean => {
    let found = 0;
    for (let k = 0, i = from; k < n; k++, i += step) found += paper[i];
    return found >= EDGE * n;
  };
  return along(2 * w, 1, w) && along((h - 3) * w, 1, w) && along(2, w, h) && along(w - 3, w, h);
}

const photos = new WeakMap<PaperModel, PaperModel>();
const pages = new WeakMap<PaperModel, PaperModel>();

/**
 * The model of a photograph to work with: the light on its border is the light on all of it, and only that
 * border is paper; without one nothing is divided out and nothing is paper. A page stays what it is.
 * `known`: somebody has decided already whether it is a photograph.
 */
export function photoModel(page: PaperModel, known?: boolean): PaperModel {
  const photo = known ?? !!page.photo;
  if (!photo && !page.photo) return page;
  const cache = photo ? photos : pages;
  let model = cache.get(page);
  if (!model) cache.set(page, (model = photo ? lit(page, page.photo?.light ?? null) : { ...page, photo: null }));
  return model;
}

function lit(page: PaperModel, light: Light | null): PaperModel {
  const { gw: w, gh: h } = page;
  const n = w * h;
  const paper = new Uint8Array(n);
  if (!light) {
    const white = new Float32Array(n).fill(255);
    return { ...page, r: white, g: white, b: white, level: [255, 255, 255], paper, tints: null, paperFraction: 0, photo: { light }, pattern: 0 };
  }
  const planes = [0, 1, 2].map((c) => {
    const plane = new Float32Array(n);
    // e^(a + bx + cx²) along a row: from one cell to the next times a factor that grows by a factor itself
    const curve = light[6 * c + 4];
    const more = Math.exp((2 * curve) / (w * w));
    for (let y = 0, i = 0; y < h; y++) {
      const v = (y + 0.5) / h - 0.5;
      const u = 0.5 / w - 0.5;
      let value = Math.exp(at(light, c, u, v));
      let step = Math.exp((light[6 * c + 1] + light[6 * c + 3] * v + curve * (2 * u + 1 / w)) / w);
      for (let x = 0; x < w; x++, i++, value *= step, step *= more) plane[i] = value < 1 ? 1 : value;
    }
    return plane;
  });
  const [r, g, b] = planes;
  // blank and connected with the rim: white places in the picture belong to it
  const px = packedPixels(page.small.data);
  const blank = (i: number): boolean => {
    const p = px[i];
    const [lr, lg, lb] = [LOG[p & 255] - Math.log(r[i]), LOG[(p >>> 8) & 255] - Math.log(g[i]), LOG[(p >>> 16) & 255] - Math.log(b[i])];
    return 0.3 * lr + 0.59 * lg + 0.11 * lb >= DARKER && Math.max(lr, lg, lb) - Math.min(lr, lg, lb) <= COLOURED;
  };
  const queue: number[] = [];
  const visit = (i: number): void => {
    if (!paper[i] && blank(i)) queue.push(i), (paper[i] = 1);
  };
  for (let x = 0; x < w; x++) visit(x), visit(n - w + x);
  for (let y = 0; y < h; y++) visit(y * w), visit(y * w + w - 1);
  let count = 0;
  for (; count < queue.length; count++) {
    const i = queue[count];
    const x = i % w;
    if (x) visit(i - 1);
    if (x < w - 1) visit(i + 1);
    if (i >= w) visit(i - w);
    if (i < n - w) visit(i + w);
  }
  return { ...page, r, g, b, level: [Math.exp(light[0]), Math.exp(light[6]), Math.exp(light[12])], paper, tints: null, paperFraction: count / n, photo: { light }, pattern: 0 };
}
