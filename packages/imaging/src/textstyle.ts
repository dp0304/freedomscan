/**
 * Text in a scan, for an editor that changes words: what a line looks like (kind of typeface, size,
 * weight, slant, colour, baseline, focus, grain), the page without it, and new text — drawn by the
 * app with a system font — set into the page with the same softness, grain and ink.
 *
 * All of it is measured on a strip cut out along the line, as ink coverage relative to the paper. A
 * stroke in a photo is a bar of some width and darkness, blurred: thin strokes never get as dark as
 * their ink. So the mean profile across many strokes is fitted with such a bar, which gives width,
 * softness and true darkness together.
 */
import { crop } from "./basics.ts";
import { erase } from "./erase.ts";
import { native } from "./internal/native.ts";
import { packedPixels } from "./internal/resample.ts";
import { type Box, type Sheet, sheetOf } from "./internal/sheet.ts";
import { assertImage, clamp, fail, median } from "./internal/util.ts";
import type { Point, Quad, Rect, Rgb, RgbaImage } from "./types.ts";

export type TypefaceClass = "sans" | "serif" | "mono" | "handwriting";

export interface TextStyle {
  family: TypefaceClass;
  /** Chinese / Japanese / Korean glyphs, or letters and digits only. */
  script: "latin" | "cjk";
  /**
   * Font size in image pixels for the usual system faces (Roboto, Noto Sans / Serif and their CJK
   * versions). For another face: scale it until a capital H is `capHeight` tall.
   */
  size: number;
  /** Height of capitals and digits. */
  capHeight: number;
  /** CSS font weight, 100 … 900. */
  weight: number;
  /** Width of the main strokes in pixels. */
  stroke: number;
  /** Lean of the letters in degrees, positive to the right; `italic` from 5° on. */
  slant: number;
  italic: boolean;
  /** Left end of the baseline in image pixels, and its direction in degrees (clockwise, as `ctx.rotate`). */
  baseline: Point;
  angle: number;
  /**
   * Length from the first to the last ink along the baseline. Where the old text is known, the
   * letter spacing is (width − its width in the new font) / (number of letters − 1).
   */
  width: number;
  /** Colour of the ink where it is solid, and of the paper around it, as they are in the image. */
  color: Rgb;
  paper: Rgb;
  /** Softness of the edges (σ in pixels), and grain of the paper (RMS in levels). */
  blur: number;
  noise: number;
  /** The page is black and white only: text goes in with hard edges. */
  bilevel: boolean;
}

export interface TextStyleOptions {
  /** The text that stands there, if OCR has read it: settles script and letter heights. */
  text?: string;
}

/** An upright rectangle or, for tilted lines, the four corners of the line. */
export type TextArea = Rect | Quad;

const isQuad = (a: TextArea): a is Quad => Array.isArray(a);

/** Where a line is. */
export interface TextFrame {
  cx: number;
  cy: number;
  w: number;
  h: number;
  /** Direction of the line in radians, and as cosine and sine. */
  angle: number;
  cos: number;
  sin: number;
}
type Frame = TextFrame;

function frameOf(area: TextArea): Frame {
  if (!isQuad(area)) return { cx: area.x + area.width / 2, cy: area.y + area.height / 2, w: area.width, h: area.height, angle: 0, cos: 1, sin: 0 };
  const [tl, tr, br, bl] = area;
  const dx = (tr.x + br.x - tl.x - bl.x) / 2;
  const dy = (tr.y + br.y - tl.y - bl.y) / 2;
  const ex = (bl.x + br.x - tl.x - tr.x) / 2;
  const ey = (bl.y + br.y - tl.y - tr.y) / 2;
  const w = Math.hypot(dx, dy);
  return { cx: (tl.x + tr.x + br.x + bl.x) / 4, cy: (tl.y + tr.y + br.y + bl.y) / 4, w, h: Math.hypot(ex, ey), angle: Math.atan2(dy, dx), cos: w ? dx / w : 1, sin: w ? dy / w : 0 };
}

/** Pixel bounds of a frame with `pad` pixels around it, within the image. */
function boundsOf(f: Frame, pad: number, img: RgbaImage): Box {
  const c = Math.abs(f.cos);
  const s = Math.abs(f.sin);
  const rx = (f.w * c + f.h * s) / 2 + pad;
  const ry = (f.w * s + f.h * c) / 2 + pad;
  return {
    x0: clamp(Math.floor(f.cx - rx), 0, img.width - 1),
    y0: clamp(Math.floor(f.cy - ry), 0, img.height - 1),
    x1: clamp(Math.ceil(f.cx + rx), 1, img.width),
    y1: clamp(Math.ceil(f.cy + ry), 1, img.height),
  };
}

/** A strip cut out along the text: ink coverage, 0 = paper, 1 = the darkness ink reaches. */
interface Strip {
  w: number;
  h: number;
  ink: Float32Array;
  /** Rows that belong to the line; above and below may be its neighbours. */
  y0: number;
  y1: number;
  frame: Frame;
  /** Strip pixels per image pixel. */
  scale: number;
}

/** Cubic (Catmull-Rom) weights: unlike linear interpolation they don't soften the strokes. */
function cubic(f: number, out: Float32Array): void {
  const f2 = f * f;
  const f3 = f2 * f;
  out[0] = -0.5 * f3 + f2 - 0.5 * f;
  out[1] = 1.5 * f3 - 2.5 * f2 + 1;
  out[2] = -1.5 * f3 + 2 * f2 + 0.5 * f;
  out[3] = 0.5 * f3 - 0.5 * f2;
}

function cut(s: Sheet, frame: Frame, scale: number, level: number): Strip {
  const pad = 0.4 * frame.h;
  const c = frame.cos / scale;
  const n = frame.sin / scale;
  const w = Math.max(8, Math.round((frame.w + 2 * pad) * scale));
  const h = Math.max(8, Math.round((frame.h + 2 * pad) * scale));
  const ink = new Float32Array(w * h);
  const { dark, base } = s;
  const k = 1 / Math.max(1, level - base);
  const wx = new Float32Array(4);
  const wy = new Float32Array(4);
  for (let y = 0, i = 0; y < h; y++) {
    for (let x = 0; x < w; x++, i++) {
      const u = x - (w - 1) / 2;
      const v = y - (h - 1) / 2;
      const X = frame.cx + u * c - v * n - s.box.x0 - 0.5;
      const Y = frame.cy + u * n + v * c - s.box.y0 - 0.5;
      const x0 = Math.floor(X);
      const y0 = Math.floor(Y);
      if (x0 < 1 || y0 < 1 || x0 + 2 >= s.w || y0 + 2 >= s.h) continue;
      cubic(X - x0, wx);
      cubic(Y - y0, wy);
      let sum = 0;
      for (let b = 0, p = (y0 - 1) * s.w + x0 - 1; b < 4; b++, p += s.w) sum += wy[b] * (wx[0] * dark[p] + wx[1] * dark[p + 1] + wx[2] * dark[p + 2] + wx[3] * dark[p + 3]);
      ink[i] = clamp((sum - base) * k, 0, 2);
    }
  }
  const margin = Math.round(0.6 * pad * scale);
  const strip: Strip = { w, h, ink, y0: margin, y1: h - margin, frame, scale };
  withoutLines(strip);
  return strip;
}

/** Underlines and table lines across the whole strip are not text. */
function withoutLines({ w, h, ink }: Strip): void {
  if (w < 3 * h) return;
  for (let y = 0; y < h; y++) {
    let n = 0;
    for (let x = 0, i = y * w; x < w; x++, i++) if (ink[i] > 0.3) n++;
    if (n < 0.8 * w) continue;
    for (let v = Math.max(0, y - 1); v <= Math.min(h - 1, y + 1); v++) ink.fill(0, v * w, (v + 1) * w);
    y++;
  }
}

/** Darkness that the ink within a frame reaches: the upper part of its histogram. */
function inkLevel(s: Sheet, f: Frame): number {
  const { cos: c, sin: n } = f;
  const hist = new Uint32Array(256);
  for (let y = 0, i = 0; y < s.h; y++) {
    for (let x = 0; x < s.w; x++, i++) {
      const dx = x + s.box.x0 + 0.5 - f.cx;
      const dy = y + s.box.y0 + 0.5 - f.cy;
      if (Math.abs(dx * c + dy * n) <= f.w / 2 && Math.abs(dy * c - dx * n) <= f.h / 2) hist[s.dark[i]]++;
    }
  }
  const top = (share: number, from: number): number => {
    let total = 0;
    for (let v = from; v < 256; v++) total += hist[v];
    let acc = 0;
    for (let v = 255; v > from; v--) if ((acc += hist[v]) >= share * total) return v;
    return from;
  };
  return top(0.2, Math.max(Math.ceil(s.level), Math.round(0.45 * top(0.005, 0))));
}

/** Sharpness of the profile along the rows (or columns) when the ink is sheared by `k`. */
function sharpness({ w, ink, y0, y1 }: Strip, k: number, rows: boolean): number {
  const mid = rows ? w / 2 : (y0 + y1) / 2;
  const n = rows ? y1 - y0 : w;
  const room = Math.ceil(Math.abs(k) * (rows ? w / 2 : (y1 - y0) / 2)) + 2;
  const profile = new Float64Array(n + 2 * room);
  for (let y = y0; y < y1; y++) {
    for (let x = 0, i = y * w; x < w; x++, i++) {
      const v = ink[i];
      if (v < 0.2) continue;
      const q = (rows ? y - y0 - (x - mid) * k : x + (y - mid) * k) + room;
      const a = Math.floor(q);
      profile[a] += v * (1 - q + a);
      profile[a + 1] += v * (q - a);
    }
  }
  let e = 0;
  for (let i = 1; i < profile.length; i++) e += (profile[i] - profile[i - 1]) ** 2;
  return e;
}

/** The shear with the highest score; 0 unless another one is clearly better. */
function bestShear(score: (k: number) => number, from: number, to: number, step: number, prior: number): number {
  const n0 = Math.round(from / step);
  const e: number[] = [];
  for (let k = n0; k <= Math.round(to / step); k++) e.push(score(k * step) * (k ? 1 : prior));
  let best = 0;
  for (let i = 1; i < e.length; i++) if (e[i] > e[best]) best = i;
  if (best + n0 === 0) return 0;
  // (between the steps: a parabola through the neighbours)
  const a = e[Math.max(0, best - 1)];
  const b = e[best];
  const c = e[Math.min(e.length - 1, best + 1)];
  const d = a - 2 * b + c;
  return (best + n0 + (d < 0 ? clamp((0.5 * (a - c)) / d, -0.5, 0.5) : 0)) * step;
}

/**
 * Slope of a line of ideographs, at most `most`. (Rows of ink over the whole line, as for Latin, match
 * by chance here: there are level strokes at all heights.) In long lines the upper and lower ends of
 * the glyphs tell, in short ones their level strokes; and most text on a flattened page is level.
 */
function tiltOfGlyphs(strip: Strip, glyphs: readonly Glyph[], tall: number, most: number): number {
  const squares = glyphs.filter((g) => isSquare(g, tall));
  let slope = 0;
  let certain = 1 / 0.02 ** 2;
  const add = (k: number, sigma: number): void => {
    slope += k / sigma ** 2;
    certain += 1 / sigma ** 2;
  };
  if (squares.length > 1) {
    const n = squares.length;
    const xs = squares.map((g) => (g.x0 + g.x1) / 2);
    const mx = xs.reduce((a, b) => a + b, 0) / n;
    const vx = xs.reduce((a, x) => a + (x - mx) ** 2, 0);
    for (const ys of [squares.map((g) => g.top), squares.map((g) => g.bottom)]) {
      const k = xs.reduce((a, x, i) => a + (x - mx) * ys[i], 0) / vx;
      if (Math.abs(k) < 0.12) add(k, (0.04 * tall) / Math.sqrt(vx));
    }
  }
  // (without one whole glyph `tall` may be that of a table line; and strokes that rise more than the line
  // can are the typeface's: Kai, and handwriting)
  const strokes = squares.length ? tiltOfStrokes(strip, tall) : null;
  if (strokes !== null && Math.abs(strokes) < most) add(strokes, 0.007);
  const k = slope / certain;
  return Math.abs(k) < 1.2 / Math.sqrt(certain) ? 0 : k;
}

/** An ideograph as a whole: about as wide as high. */
const isSquare = (g: Glyph, tall: number): boolean => g.bottom - g.top > 0.8 * tall && g.x1 - g.x0 > 0.7 * tall && g.x1 - g.x0 < 1.3 * tall;

/**
 * Slope of the level strokes: each is followed along its lower edge (which is straight in all faces;
 * in Song type the upper one ends in a triangle), across the upright strokes that cut it, and fitted
 * with a straight line. What is longer than a glyph has run on into the next one, whose strokes stand
 * a little higher or lower. null where no three agree, or most don't, as in handwriting.
 */
function tiltOfStrokes({ w, ink, y0, y1 }: Strip, tall: number): number | null {
  const thick = Math.max(3, 0.24 * tall);
  const bridge = Math.max(3, 0.2 * tall);
  const found: { slope: number; m: number }[] = [];
  interface Trace {
    y: number;
    x: number;
    xs: number[];
    ys: number[];
  }
  const finish = ({ xs, ys }: Trace): void => {
    const cut = Math.round(0.1 * xs.length);
    const n = xs.length - 2 * cut;
    if (n < 0.32 * tall || n < 6 || n > tall) return;
    let sx = 0;
    let sy = 0;
    let sxx = 0;
    let sxy = 0;
    let syy = 0;
    for (let k = cut; k < cut + n; k++) {
      const x = xs[k] - xs[0];
      const y = ys[k] - ys[0];
      sx += x;
      sy += y;
      sxx += x * x;
      sxy += x * y;
      syy += y * y;
    }
    const vx = sxx - (sx * sx) / n;
    const slope = (sxy - (sx * sy) / n) / vx;
    const off = Math.sqrt(Math.max(0, syy - (sy * sy) / n - slope * slope * vx) / n);
    if (Math.abs(slope) < 0.12 && off < 0.3 + 0.006 * n) found.push({ slope, m: vx });
  };
  let open: Trace[] = [];
  for (let x = 0; x < w; x++) {
    for (let y = y0; y < y1; y++) {
      if (ink[y * w + x] < 0.2) continue;
      let peak = 0;
      const from = y;
      for (; y < y1 && ink[y * w + x] >= 0.2; y++) peak = Math.max(peak, ink[y * w + x]);
      if (y - from > thick || peak < 0.3) continue;
      const v = ink[(y - 1) * w + x];
      const edge = y - 1 + (v - 0.2) / Math.max(0.01, v - ink[y * w + x]);
      let t = open.find((o) => o.x < x && Math.abs(o.y - edge) < (o.x === x - 1 ? 0.8 : 1.3));
      if (!t) open.push((t = { y: edge, x, xs: [], ys: [] }));
      t.y = edge;
      t.x = x;
      t.xs.push(x);
      t.ys.push(edge);
    }
    open = open.filter((o) => x - o.x <= bridge || void finish(o));
  }
  open.forEach(finish);
  if (found.length < 3) return null;
  found.sort((a, b) => a.slope - b.slope);
  const total = found.reduce((a, c) => a + c.m, 0);
  let acc = 0;
  const mid = found.find((c) => (acc += c.m) >= total / 2)?.slope ?? 0;
  const near = found.filter((c) => Math.abs(c.slope - mid) < 0.013);
  const m = near.reduce((a, c) => a + c.m, 0);
  return near.length > 2 && m > 0.5 * total ? near.reduce((a, c) => a + c.m * c.slope, 0) / m : null;
}

interface Glyph {
  x0: number;
  x1: number;
  top: number;
  bottom: number;
}

/** Connected ink, parts above each other put together (i, é, 二). */
function glyphsOf({ w, ink, y0, y1, h }: Strip): Glyph[] {
  const seen = new Uint8Array(w * h);
  const found: (Glyph & { area: number })[] = [];
  const stack: number[] = [];
  for (let y = y0; y < y1; y++) {
    for (let x = 0; x < w; x++) {
      const s = y * w + x;
      if (seen[s] || ink[s] < 0.5) continue;
      const g = { x0: x, x1: x + 1, top: y, bottom: y + 1, area: 0 };
      seen[s] = 1;
      stack.push(s);
      while (stack.length) {
        const i = stack.pop() as number;
        const px = i % w;
        const py = (i - px) / w;
        g.area++;
        g.x0 = Math.min(g.x0, px);
        g.x1 = Math.max(g.x1, px + 1);
        g.top = Math.min(g.top, py);
        g.bottom = Math.max(g.bottom, py + 1);
        for (let v = Math.max(0, py - 1); v <= Math.min(h - 1, py + 1); v++) {
          for (let u = Math.max(0, px - 1); u <= Math.min(w - 1, px + 1); u++) {
            const j = v * w + u;
            if (seen[j] || ink[j] < 0.5) continue;
            seen[j] = 1;
            stack.push(j);
          }
        }
      }
      // what reaches in from the lines above and below
      if (g.top < 1 || g.bottom > h - 1 || g.bottom - y0 < 2 || y1 - g.top < 2) continue;
      if (Math.max(0, y0 - g.top) + Math.max(0, g.bottom - y1) > 0.3 * (g.bottom - g.top)) continue;
      found.push(g);
    }
  }
  const speck = (0.06 * (y1 - y0)) ** 2;
  const out: Glyph[] = [];
  for (const g of found.filter((p) => p.area > speck).sort((a, b) => a.x0 - b.x0)) {
    const last = out[out.length - 1];
    if (last && Math.min(last.x1, g.x1) - Math.max(last.x0, g.x0) > 0.45 * Math.min(last.x1 - last.x0, g.x1 - g.x0)) {
      last.x1 = Math.max(last.x1, g.x1);
      last.top = Math.min(last.top, g.top);
      last.bottom = Math.max(last.bottom, g.bottom);
    } else out.push({ x0: g.x0, x1: g.x1, top: g.top, bottom: g.bottom });
  }
  // thin tops and feet of round letters are faint: up to where they end
  const inked = (g: Glyph, y: number): boolean => {
    for (let x = g.x0, i = y * w + g.x0; x < g.x1; x++, i++) if (ink[i] >= 0.35) return true;
    return false;
  };
  const most = Math.ceil(0.08 * (y1 - y0));
  for (const g of out) {
    for (let k = 0; k < most && g.top > 0 && inked(g, g.top - 1); k++) g.top--;
    for (let k = 0; k < most && g.bottom < h && inked(g, g.bottom); k++) g.bottom++;
  }
  return out;
}

/** The value around which most of the weight lies within ± r. */
function crowd(values: readonly { v: number; m: number }[], r: number): number {
  let best = 0;
  let at = 0;
  for (const c of values) {
    let m = 0;
    let s = 0;
    for (const o of values) {
      if (Math.abs(o.v - c.v) > r) continue;
      m += o.m;
      s += o.m * o.v;
    }
    if (m > best) {
      best = m;
      at = s / m;
    }
  }
  return at;
}

/** A cut across a stroke: the pixels from `from` to `to` (steps from its peak at `at`), their sum and centre. */
interface Cut {
  at: number;
  from: number;
  to: number;
  sum: number;
  centre: number;
}

/**
 * Cuts across the upright (or level) strokes, wherever a stroke goes on for `reach` pixels to both
 * sides of the cut.
 */
function cutsAcross({ w, h, ink, y0, y1 }: Strip, upright: boolean, reach: number, most: number, lean: number): Cut[] {
  const out: Cut[] = [];
  const at = (x: number, y: number): number => (x < 0 || y < 0 || x >= w || y >= h ? 0 : ink[y * w + x]);
  const ax = upright ? 1 : 0;
  const ay = 1 - ax;
  const rx = upright ? Math.round(-reach * lean) : reach; // (upright strokes of slanted letters lean)
  const ry = upright ? reach : 0;
  for (let y = y0; y < y1; y++) {
    for (let x = 0; x < w; x++) {
      const peak = ink[y * w + x];
      if (peak < 0.35 || at(x - ax, y - ay) > peak || at(x + ax, y + ay) >= peak) continue;
      if (Math.min(at(x - rx, y - ry), at(x + rx, y + ry)) < 0.6 * peak) continue;
      let sum = peak;
      let moment = 0;
      let ok = true;
      const ends = [0, 0];
      for (let d = -1; ok && d <= 1; d += 2) {
        let last = peak;
        for (let k = 1; ; k++) {
          const t = at(x + d * k * ax, y + d * k * ay);
          if (t > last + 0.08) {
            ok = last < 0.4; // the next stroke begins before this one has faded
            break;
          }
          last = t;
          if (t < 0.05) break;
          ends[(d + 1) / 2] = d * k;
          sum += t;
          moment += d * k * t;
          if (sum > most) {
            ok = false;
            break;
          }
        }
      }
      if (ok) out.push({ at: y * w + x, from: ends[0], to: ends[1], sum, centre: moment / sum });
    }
  }
  return out;
}

/** Error function (Abramowitz & Stegun 7.1.26). */
function erf(x: number): number {
  const t = 1 / (1 + 0.3275911 * Math.abs(x));
  const y = 1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x);
  return x < 0 ? -y : y;
}

/** Width, softness (σ) and full darkness (at most `black`) of the bar that explains the cuts across upright strokes. */
function barOf({ ink }: Strip, cuts: readonly Cut[], black: number): { width: number; sigma: number; full: number } | null {
  if (cuts.length < 6) return null;
  const by = [...cuts].sort((a, b) => a.sum - b.sum).slice(Math.floor(0.35 * cuts.length), Math.ceil(0.65 * cuts.length));
  // the mean profile, in quarter pixels from the centre: free of noise, both sides folded together
  const Q = 4;
  const total = new Float64Array(Q * 40);
  const square = new Float64Array(Q * 40);
  const count = new Float64Array(Q * 40);
  let sum = 0;
  for (const c of by) {
    sum += c.sum / by.length;
    for (let k = c.from - 1; k <= c.to + 1; k++) {
      const q = Math.round(Q * Math.abs(k - c.centre));
      if (q >= total.length || ((k < c.from || k > c.to) && ink[c.at + k] >= 0.05)) continue;
      total[q] += ink[c.at + k];
      square[q] += ink[c.at + k] ** 2;
      count[q]++;
    }
  }
  const spots: [x: number, v: number, m: number][] = [];
  for (let q = 0; q < total.length; q++) if (count[q] >= 0.08 * by.length) spots.push([q / Q, total[q] / count[q], count[q]]);
  if (spots.length < 5) return null;
  // how far the means may be off: the model never fits exactly, and few cuts or pale ink leave noise
  const doubt = 0.012 ** 2 + spots.reduce((a, [x, v, m]) => a + Math.max(0, square[x * Q] / m - v * v) / m, 0) / spots.length;
  // the sum is width × darkness however soft it is: that leaves two unknowns to search
  let best = { width: Math.max(1, sum), sigma: 0.5, e: Infinity };
  const all = spots.reduce((a, c) => a + c[2], 0);
  const test = (width: number, sigma: number): void => {
    if (sum > black * width) return;
    const k = 1 / (Math.SQRT2 * sigma);
    let e = 0;
    for (const [x, v, m] of spots) e += m * ((sum / (2 * width)) * (erf((x + width / 2) * k) - erf((x - width / 2) * k)) - v) ** 2;
    // very soft strokes look the same whether thin and black or broad and grey: then, what is usual
    e = (8 * e) / (all * doubt) + (Math.log(width / (3.5 * sigma)) / 0.5) ** 2;
    if (e < best.e) best = { width, sigma, e };
  };
  for (let a = 0.45 * sum; a <= 1.35 * sum; a *= 1.12) for (let b = 0.25; b < 0.75 * sum + 0.5; b *= 1.2) test(a, b);
  for (let step = 0.06; step > 0.004; step /= 2) {
    for (let n = 0; n < 8; n++) {
      const { width, sigma, e } = best;
      for (const u of [-1, 0, 1]) for (const v of [-1, 0, 1]) if (u || v) test(width * (1 + u * step), Math.max(0.2, sigma * (1 + v * step)));
      if (best.e === e) break;
    }
  }
  return { width: best.width, sigma: best.sigma, full: sum / best.width };
}

/** How far the letters are off a constant pitch, at best: RMS distance over pitch. */
function pitchOf(glyphs: readonly Glyph[], cap: number): number {
  const c = glyphs.filter((g) => g.x1 - g.x0 < 1.15 * cap).map((g) => (g.x0 + g.x1) / 2);
  let best = 1;
  if (c.length < 6) return best;
  for (let p = 0.72 * cap; p <= 1.2 * cap; p += 0.004 * cap) {
    // circular mean of the positions within the pitch
    let a = 0;
    let b = 0;
    for (const x of c) {
      a += Math.cos((2 * Math.PI * x) / p);
      b += Math.sin((2 * Math.PI * x) / p);
    }
    const off = Math.sqrt(Math.max(0, -2 * Math.log(Math.max(1e-6, Math.hypot(a, b) / c.length)))) / (2 * Math.PI);
    best = Math.min(best, off);
  }
  return best;
}

/** What the style is decided from; lengths in strip pixels. */
interface Measures {
  strip: Strip;
  glyphs: Glyph[];
  cjk: boolean;
  stem: number;
  hair: number;
  sigma: number;
  /** Darkness of solid ink over the darkness that the ink reaches. */
  full: number;
  /** Share of the edges that run along or across the line. */
  axis: number;
  lean: number;
  base: number;
  /** In a line of ideographs: where its digits and capitals stand, if there are any. */
  digits: number | null;
  /** Heights over the baseline: capitals and digits, small letters (0: none found). */
  cap: number;
  small: number;
  /** Letters hang below the baseline. */
  below: boolean;
  /** Full height of the glyphs. */
  tall: number;
  mono: boolean;
}

/** Dense glyphs: many strokes above each other. */
function looksCjk({ w, ink, y0, y1 }: Strip, glyphs: readonly Glyph[], tall: number): boolean {
  let columns = 0;
  let runs = 0;
  let dense = 0;
  for (let x = 0; x < w; x++) {
    let n = 0;
    for (let y = y0; y < y1; y++) if (ink[y * w + x] >= 0.5 && ink[(y - 1) * w + x] < 0.5) n++;
    if (n) columns++;
    if (n > 3) dense++;
    runs += n;
  }
  let square = 0;
  let all = 0;
  for (const g of glyphs) {
    const b = g.x1 - g.x0;
    all += b;
    if (g.bottom - g.top > 0.75 * tall && b > 0.72 * tall && b < 1.3 * tall) square += b;
  }
  // (Latin capitals are square, too, and E or S have three strokes: only ideographs have four and more)
  return dense > 0.06 * columns || (dense > 0.012 * columns && (runs > 2.05 * columns || square > 0.4 * all));
}

/** What the text that stands there says about its look. */
export interface TextHints {
  /** Whether ideographs are among its letters; undefined: there are no letters. */
  cjk: boolean | undefined;
  /** More than one capital or digit. */
  digits: boolean;
  /** Small letters only, none of them as high as a capital; and whether a t is among them. */
  low: boolean;
  withT: boolean;
}

/** (The dot of an i and accents are as high as a capital, a t nearly.) */
const hintsOf = (text: string): TextHints => ({
  cjk: /\S/.test(text) ? CJK.test(text) : undefined,
  digits: (text.match(/[A-Z0-9]/g)?.length ?? 0) > 1,
  low: /[a-z]/.test(text) && !/[A-Z0-9bdfhikl\u0300-\u036f]/.test(text.normalize("NFD")),
  withT: text.includes("t"),
});

const CJK = /[\u2e80-\u303f\u3040-\u30ff\u3100-\u312f\u3400-\u9fff\uac00-\ud7af\uf900-\ufaff]/;

function measureLine(s: Sheet, f: Frame, level: number, box: boolean, text: TextHints | null): Measures | null {
  const scale = clamp(60 / f.h, 1, 3); // small text is measured enlarged
  let strip = cut(s, f, scale, level);
  let glyphs = glyphsOf(strip);
  if (!glyphs.length) return null;
  const heightOf = (list: readonly Glyph[], q: number): number => list.map((g) => g.bottom - g.top).sort((a, b) => a - b)[Math.floor(q * (list.length - 1))];
  let tallest = heightOf(glyphs, 1);
  const cjk = text?.cjk ?? looksCjk(strip, glyphs, tallest);
  const most = Math.min(box ? 0.08 : 0.03, (1.2 * f.h) / f.w);
  // (Latin letters stand on one baseline: where it is level, the rows are sharpest)
  let k = 0;
  if (cjk) k = tiltOfGlyphs(strip, glyphs, tallest, most);
  else if (f.w > 2.2 * f.h) k = bestShear((v) => sharpness(strip, v, true), -most, most, 0.7 / strip.w, 1.01);
  if (Math.abs(k) > most) k = 0;
  if (Math.abs(k) * f.w > 0.02 * f.h) {
    // (a level box around a tilted line is higher than the line)
    const lift = box ? Math.abs(k) * f.w : 0;
    const length = Math.sqrt(1 + k * k);
    strip = cut(s, { ...f, angle: f.angle + Math.atan(k), cos: (f.cos - f.sin * k) / length, sin: (f.sin + f.cos * k) / length, h: Math.max(0.5 * f.h, f.h - lift) }, scale, level);
    glyphs = glyphsOf(strip);
    if (!glyphs.length) return null;
    tallest = heightOf(glyphs, 1);
  }
  const { w, ink, y0, y1 } = strip;
  const lean = bestShear((v) => sharpness(strip, v, false), Math.tan(-0.2), Math.tan(0.42), 0.0175, 1.08);
  const bar = barOf(strip, cutsAcross(strip, true, Math.max(2, Math.round(0.1 * tallest)), 0.4 * tallest, lean), (250 - s.base) / Math.max(1, level - s.base));
  const level2 = cutsAcross(strip, false, Math.max(1, Math.round(0.05 * tallest)), 0.4 * tallest, 0)
    .map((c) => c.sum)
    .sort((a, b) => a - b);
  const full = Math.max(1, bar?.full ?? 1);
  let along = 0;
  let all = 0;
  for (let y = y0 + 1; y < y1 - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      const gx = ink[i + 1] - ink[i - 1];
      const gy = ink[i + w] - ink[i - w] - gx * lean; // letters set upright
      const m = Math.hypot(gx, gy);
      if (m < 0.2) continue;
      all += m;
      if (Math.min(Math.abs(gx), Math.abs(gy)) < 0.13 * m) along += m;
    }
  }
  // (in a line of both, ideographs are what counts: digits are lower and stand higher)
  let whole = cjk ? glyphs.filter((g) => isSquare(g, tallest)) : glyphs;
  if (!whole.length) whole = glyphs.filter((g) => g.bottom - g.top > 0.85 * tallest); // (月 may have come apart)
  const base = crowd(
    whole.map((g) => ({ v: g.bottom, m: g.x1 - g.x0 })),
    0.05 * tallest,
  );
  const tall = heightOf(whole, cjk ? 0.6 : 0.85);
  const digits = cjk && text?.digits ? glyphs.filter((g) => {
    const high = (g.bottom - g.top) / tall;
    return high > 0.6 && high < 0.88 && g.x1 - g.x0 < 0.7 * tall && g.bottom < base + 0.03 * tall && g.bottom > base - 0.22 * tall;
  }) : [];
  const standing = glyphs.filter((g) => Math.abs(g.bottom - base) < 0.09 * tallest).map((g) => base - g.top);
  const top = Math.max(...standing);
  const low = standing.filter((v) => v > 0.5 * top && v < 0.83 * top);
  const cap = median(standing.filter((v) => v > 0.87 * top));
  const upright = Math.cos(Math.atan(lean));
  return {
    strip,
    glyphs,
    cjk,
    stem: bar ? bar.width * upright : NaN,
    hair: level2.length > 5 ? level2[Math.floor((cjk ? 0.3 : 0.1) * level2.length)] / full : NaN,
    sigma: bar ? bar.sigma * upright : NaN,
    full,
    axis: along / Math.max(1e-6, all),
    lean,
    base,
    digits: digits.length > 1 ? median(digits.map((g) => g.bottom)) : null,
    cap,
    small: low.length ? median(low) : 0,
    below: glyphs.some((g) => g.bottom > base + 0.12 * tallest && g.bottom - g.top > 0.6 * tallest),
    tall,
    mono: !cjk && pitchOf(glyphs, cap) < 0.055,
  };
}

/** Weight from stroke width over letter height, by the faces that phones have. */
const WEIGHTS: Record<"sans" | "serif" | "mono" | "cjkSans" | "cjkSerif", readonly (readonly [ratio: number, weight: number])[]> = {
  sans: [[0.05, 100], [0.092, 300], [0.127, 400], [0.153, 500], [0.175, 600], [0.2, 700], [0.255, 900]],
  serif: [[0.06, 100], [0.09, 300], [0.125, 400], [0.16, 500], [0.185, 600], [0.21, 700], [0.27, 900]],
  mono: [[0.05, 100], [0.07, 300], [0.09, 400], [0.135, 400], [0.145, 600], [0.165, 700], [0.26, 900]],
  cjkSans: [[0.03, 100], [0.053, 300], [0.07, 400], [0.088, 500], [0.108, 600], [0.128, 700], [0.16, 900]],
  cjkSerif: [[0.03, 200], [0.045, 300], [0.066, 400], [0.08, 500], [0.09, 600], [0.1, 700], [0.14, 900]],
};

function weightOf(ratio: number, table: readonly (readonly [number, number])[]): number {
  if (!Number.isFinite(ratio)) return 400;
  let k = 1;
  while (k < table.length - 1 && ratio > table[k][0]) k++;
  const [a, u] = table[k - 1];
  const [b, v] = table[k];
  return clamp(100 * Math.round((u + ((ratio - a) / (b - a)) * (v - u)) / 100), 100, 900);
}

/** Capital height over font size in the usual system faces; ink height of an ideograph over size. */
const CAP = 0.714;
const IDEOGRAPH = 0.905;

/**
 * What the text in an area looks like; null when there is no text there. Give a word or a line, not a
 * paragraph; a box from OCR is fine as it is.
 */
export function textStyle(img: RgbaImage, area: TextArea, opts: TextStyleOptions = {}): TextStyle | null {
  assertImage(img, "textStyle");
  const f = frameOf(area);
  if (!(f.w >= 2 && f.h >= 5)) fail("textStyle", "the area is too small");
  const text = opts.text ? hintsOf(opts.text) : null;
  const done = native()?.textStyle(img, f, !isQuad(area), text);
  if (done) return done.found;
  const light = lightText(img, f);
  if (!light) return styleOf(img, f, !isQuad(area), text);
  // light letters on a dark ground: the same on the negative
  const { box, negative } = light;
  const s = styleOf(negative, { ...f, cx: f.cx - box.x0, cy: f.cy - box.y0 }, !isQuad(area), text);
  const positive = (c: Rgb): Rgb => [255 - c[0], 255 - c[1], 255 - c[2]];
  return s && { ...s, baseline: { x: s.baseline.x + box.x0, y: s.baseline.y + box.y0 }, color: positive(s.color), paper: positive(s.paper) };
}

/** The surroundings of light text on a dark ground as a negative; null for dark text. */
function lightText(img: RgbaImage, f: Frame): { box: Box; negative: RgbaImage } | null {
  const inner = boundsOf(f, 0, img);
  const hist = new Uint32Array(256);
  for (let y = inner.y0; y < inner.y1; y++) for (let x = inner.x0, p = 4 * (y * img.width + x); x < inner.x1; x++, p += 4) hist[img.data[p + 1]]++;
  const total = (inner.x1 - inner.x0) * (inner.y1 - inner.y0);
  let mid = 0;
  for (let acc = 0; mid < 255 && acc + hist[mid] < total / 2; mid++) acc += hist[mid];
  let above = 0;
  let below = 0;
  for (let v = 0; v < 256; v++) {
    if (v > mid + 50) above += hist[v];
    if (v < mid - 50) below += hist[v];
  }
  if (mid > 170 || above < 0.04 * total || above < 3 * below) return null;
  const box = boundsOf(f, 1.5 * f.h + 8, img);
  const w = box.x1 - box.x0;
  const h = box.y1 - box.y0;
  const data = new Uint8ClampedArray(4 * w * h);
  for (let y = 0; y < h; y++) {
    let p = 4 * ((y + box.y0) * img.width + box.x0);
    for (let q = 4 * y * w, e = q + 4 * w; q < e; q += 4, p += 4) {
      for (let k = 0; k < 3; k++) data[q + k] = 255 - img.data[p + k];
      data[q + 3] = 255;
    }
  }
  return { box, negative: { width: w, height: h, data } };
}

function styleOf(img: RgbaImage, f: Frame, box: boolean, text: TextHints | null): TextStyle | null {
  const s = sheetOf(img, boundsOf(f, 0.6 * f.h + 4, img));
  const level = inkLevel(s, f);
  if (level < s.level + 8) return null;
  const m = measureLine(s, f, level, box, text);
  if (!m) return null;
  const { strip, cjk } = m;
  const px = 1 / strip.scale;
  // (the glyph boxes reach out to 35 % ink, which is a little outside; and round letters are taller)
  const rim = 0.385 * (Number.isFinite(m.sigma) ? m.sigma : 1);
  let cap = 0.985 * (m.cap - 2 * rim);
  const tall = 0.985 * (m.tall - 2 * rim);
  if (cjk) cap = (tall * CAP) / IDEOGRAPH;
  else if (text?.low || (!text && !m.small && m.below)) cap /= text?.withT ? 0.9 : 0.73; // small letters only: x-height
  const contrast = m.stem / m.hair;
  const family: TypefaceClass = m.mono ? "mono" : m.axis < (cjk ? 0.24 : 0.265) ? "handwriting" : contrast > (cjk ? 2 : 1.63) ? "serif" : "sans";
  const size = cap / CAP;
  const table = cjk ? (family === "serif" ? WEIGHTS.cjkSerif : WEIGHTS.cjkSans) : family === "handwriting" ? WEIGHTS.sans : WEIGHTS[family];
  const slant = (Math.atan(m.lean) * 180) / Math.PI;
  // from strip to image coordinates
  const { cos: c, sin: n } = strip.frame;
  const x0 = Math.min(...m.glyphs.map((g) => g.x0));
  const x1 = Math.max(...m.glyphs.map((g) => g.x1));
  const u = (x0 - strip.w / 2) * px;
  // ideographs reach a little below the baseline of their font; digits stand on it
  const v = ((m.digits ?? m.base - (cjk ? 0.075 * tall : 0)) - rim - strip.h / 2) * px;
  const tones = tonesOf(s, strip.frame, s.base + (level - s.base) * m.full);
  return {
    family,
    script: cjk ? "cjk" : "latin",
    size: size * px,
    capHeight: cap * px,
    weight: weightOf(m.stem / (cjk ? size : cap), table),
    stroke: (Number.isFinite(m.stem) ? m.stem : 0.13 * cap) * px,
    slant,
    italic: slant >= 5 && family !== "handwriting",
    baseline: { x: strip.frame.cx + u * c - v * n, y: strip.frame.cy + u * n + v * c },
    angle: (strip.frame.angle * 180) / Math.PI,
    width: (x1 - x0) * px,
    ...tones,
    blur: tones.bilevel ? 0 : Math.sqrt(Math.max(0, ((Number.isFinite(m.sigma) ? m.sigma : 0.6) * px) ** 2 - 1 / 12)), // (without the pixel's own width)
  };
}

/** Colours and grain. `solid`: darkness of solid ink. */
function tonesOf(s: Sheet, f: Frame, solid: number): Pick<TextStyle, "color" | "paper" | "noise" | "bilevel"> {
  const { w, h, dark, base, level } = s;
  const src = packedPixels(s.img.data);
  const W = s.img.width;
  const { cos: c, sin: n } = f;
  const from = Math.max(level, base + 0.2 * (solid - base));
  // the paper piece by piece along the line, as the light may change
  const pieces = Math.max(1, Math.round(f.w / (1.5 * f.h)));
  const blank = Array.from({ length: pieces }, (): number[][] => [[], [], []]);
  const ink: [at: number, piece: number, core: boolean][] = [];
  let extreme = 0;
  let seen = 0;
  let rough = 0;
  let calm = 0;
  for (let y = 2; y < h - 2; y++) {
    for (let x = 2; x < w - 2; x++) {
      const dx = x + s.box.x0 + 0.5 - f.cx;
      const dy = y + s.box.y0 + 0.5 - f.cy;
      const u = (dx * c + dy * n) / (1.1 * f.w) + 0.5;
      if (u < 0 || u >= 1 || Math.abs(dy * c - dx * n) > 0.75 * f.h) continue;
      const i = y * w + x;
      const at = (y + s.box.y0) * W + x + s.box.x0;
      const g = (src[at] >>> 8) & 255;
      const piece = Math.floor(u * pieces);
      seen++;
      if (g < 6 || g > 249) extreme++;
      if (dark[i] >= from) ink.push([at, piece, dark[i] - base > 0.5 * (solid - base)]);
      else if (dark[i] < level && dark[i - 2] < level && dark[i + 2] < level && dark[i - 2 * w] < level && dark[i + 2 * w] < level) {
        for (let k = 0; k < 3; k++) blank[piece][k].push((src[at] >>> (8 * k)) & 255);
        // grain: against the mean of the pixels around
        let sum = 0;
        for (const o of [-2, 2, -2 * W, 2 * W, -1 - W, 1 - W, W - 1, W + 1]) sum += (src[at + o] >>> 8) & 255;
        rough += (g - sum / 8) ** 2 / 1.125;
        calm++;
      }
    }
  }
  const middle = (v: number[]): number => (v.length ? median(v) : 255);
  const ground = [0, 1, 2].map((k) => middle(blank.flatMap((p) => p[k]))) as Rgb;
  const local = blank.map((p) => (p[0].length > 20 ? p.map(middle) : ground));
  // The hue: how much of the light each channel loses. Over whole strokes, not only their darkest
  // pixels: JPEG spreads colour beyond the stroke. Other inks (a seal across the text) don't count.
  const loss = (at: number, piece: number): number[] => [0, 1, 2].map((k) => 1 - ((src[at] >>> (8 * k)) & 255) / Math.max(1, local[piece][k]));
  const share = (l: number[]): number[] => l.map((v) => v / Math.max(0.02, l[0], l[1], l[2]));
  const cores = ink.filter(([, , core]) => core).map(([at, piece]) => share(loss(at, piece)));
  const usual = [0, 1, 2].map((k) => (cores.length ? median(cores.map((l) => l[k])) : 1));
  const lost = [0, 0, 0];
  for (const [at, piece] of ink) {
    const l = loss(at, piece);
    if (share(l).some((v, k) => Math.abs(v - usual[k]) > 0.45)) continue;
    for (let k = 0; k < 3; k++) lost[k] += l[k];
  }
  const tone = lost[0] + lost[1] + lost[2] > 0 ? share(lost.map((v) => v / Math.max(...lost))) : [1, 1, 1];
  const color = ground.map((g, k) => Math.round(g * clamp(1 - (tone[k] * (solid - base)) / (255 - base), 0, 1))) as Rgb;
  return { color, paper: ground, noise: Math.sqrt(rough / Math.max(1, calm)), bilevel: extreme > 0.985 * seen };
}

/**
 * The page without the text in these areas: paper colour, grain and the lines that run through are
 * filled in; neighbouring text stays.
 */
export function clearText(img: RgbaImage, areas: TextArea | readonly TextArea[]): RgbaImage {
  assertImage(img, "clearText");
  // (a quad is an array, too, but of points)
  const list = (Array.isArray(areas) && !("x" in areas[0] && !("width" in areas[0])) ? areas : [areas]) as readonly TextArea[];
  let out = img;
  const boxes: Rect[] = [];
  let mask: Uint8Array | null = null;
  for (const area of list) {
    const f = frameOf(area);
    const light = lightText(img, f);
    if (light) {
      const { box, negative } = light;
      const at = { x: -box.x0, y: -box.y0 };
      const clean = erase(negative, isQuad(area) ? { mask: maskOf(area, negative.width, negative.height, at) } : { boxes: [{ ...area, x: area.x + at.x, y: area.y + at.y }] }, { text: true }).image;
      if (out === img) out = { width: img.width, height: img.height, data: img.data.slice() };
      const w = clean.width;
      for (let y = 0; y < clean.height; y++) {
        let p = 4 * ((y + box.y0) * img.width + box.x0);
        for (let q = 4 * y * w, e = q + 4 * w; q < e; q += 4, p += 4) for (let k = 0; k < 3; k++) if (clean.data[q + k] !== negative.data[q + k]) out.data[p + k] = 255 - clean.data[q + k];
      }
    } else if (isQuad(area)) mask = maskOf(area, img.width, img.height, { x: 0, y: 0 }, mask);
    else boxes.push(area);
  }
  if (!boxes.length && !mask) return out === img ? { width: img.width, height: img.height, data: img.data.slice() } : out;
  return erase(out, { ...(boxes.length ? { boxes } : {}), ...(mask ? { mask } : {}) }, { text: true }).image;
}

/** A quad as a mask of 0 and 255, moved by `at`, added to `mask` if there is one. */
function maskOf(q: Quad, w: number, h: number, at: Point, mask: Uint8Array | null = null): Uint8Array {
  const out = mask ?? new Uint8Array(w * h);
  const p = q.map((c) => ({ x: c.x + at.x, y: c.y + at.y }));
  const y0 = clamp(Math.floor(Math.min(...p.map((c) => c.y))), 0, h);
  const y1 = clamp(Math.ceil(Math.max(...p.map((c) => c.y))), 0, h);
  for (let y = y0; y < y1; y++) {
    let from = w;
    let to = 0;
    for (let i = 0; i < 4; i++) {
      const a = p[i];
      const b = p[(i + 1) & 3];
      if (a.y > y + 0.5 === b.y > y + 0.5) continue;
      const x = a.x + ((y + 0.5 - a.y) / (b.y - a.y)) * (b.x - a.x);
      from = Math.min(from, x);
      to = Math.max(to, x);
    }
    if (to > from) out.fill(255, y * w + clamp(Math.round(from), 0, w), y * w + clamp(Math.round(to), 0, w));
  }
  return out;
}

/** How new text goes into the page. */
export type TextBlend = Pick<TextStyle, "blur" | "paper" | "bilevel">;

/**
 * Sets new text into the page. `layer` is what the app has drawn on a transparent canvas — with
 * `style.color`, `size`, `weight` … or whatever the user chose — with its upper left corner at `at`.
 * The letters become as soft as the ones around them, take the light of the paper they stand on,
 * and their ink gets the grain of the scan.
 */
export function blendText(img: RgbaImage, layer: RgbaImage, style: TextBlend, at: Point = { x: 0, y: 0 }): RgbaImage {
  assertImage(img, "blendText");
  assertImage(layer, "blendText");
  const W = img.width;
  const out: RgbaImage = { width: W, height: img.height, data: img.data.slice() };
  const ox = Math.round(at.x);
  const oy = Math.round(at.y);
  // the drawn part of the layer that lies on the page, with room for the blur
  let x0 = layer.width;
  let x1 = 0;
  let y0 = layer.height;
  let y1 = 0;
  for (let y = 0, p = 3; y < layer.height; y++) {
    for (let x = 0; x < layer.width; x++, p += 4) {
      if (!layer.data[p]) continue;
      if (x < x0) x0 = x;
      if (x >= x1) x1 = x + 1;
      if (y < y0) y0 = y;
      y1 = y + 1;
    }
  }
  if (x1 <= x0) return out;
  const drawn: Rect = { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
  const sigma = style.bilevel ? 0 : style.blur;
  const r = sigma > 0.15 ? Math.ceil(3 * sigma) : 0;
  x0 = Math.max(x0 - r, -ox);
  y0 = Math.max(y0 - r, -oy);
  x1 = Math.min(x1 + r, W - ox);
  y1 = Math.min(y1 + r, img.height - oy);
  const w = x1 - x0;
  const h = y1 - y0;
  if (w <= 0 || h <= 0) return out;
  if (blendNative(out, img, crop(layer, drawn), style, { x: ox + drawn.x, y: oy + drawn.y }, { x: ox + x0, y: oy + y0, width: w, height: h })) return out;
  // what the ink takes from the paper, by channel: a share of it, so that shadows go on under the text
  const taken = [0, 1, 2].map(() => new Float32Array(w * h));
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const u = x + x0;
      const v = y + y0;
      if (u < 0 || v < 0 || u >= layer.width || v >= layer.height) continue;
      const p = 4 * (v * layer.width + u);
      let a = layer.data[p + 3] / 255;
      if (style.bilevel) a = a >= 0.5 ? 1 : 0;
      if (a) for (let k = 0; k < 3; k++) taken[k][y * w + x] = a * (1 - layer.data[p + k] / Math.max(1, style.paper[k]));
    }
  }
  if (r) for (const plane of taken) gauss(plane, w, h, sigma);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (!taken[0][i] && !taken[1][i] && !taken[2][i]) continue;
      const X = x + x0 + ox;
      const Y = y + y0 + oy;
      const p = 4 * (Y * W + X);
      for (let k = 0; k < 3; k++) {
        const t = taken[k][i];
        const v = img.data[p + k];
        if (t < 0) {
          out.data[p + k] = v - t * style.paper[k]; // lighter than the ground
          continue;
        }
        // dark ink would hide the grain of the paper: photographed ink has grain of its own
        let sum = 0;
        let n = 0;
        for (let b = Math.max(0, Y - 1); b <= Math.min(img.height - 1, Y + 1); b++) {
          for (let a = Math.max(0, X - 1); a <= Math.min(W - 1, X + 1); a++, n++) sum += img.data[4 * (b * W + a) + k];
        }
        out.data[p + k] = v * (1 - t) + (style.bilevel ? 0 : 0.8 * t * (v - sum / n));
      }
    }
  }
  return out;
}

/** The same in Rust, for the part of the page that changes (and what is around it). False when it did not happen. */
function blendNative(out: RgbaImage, img: RgbaImage, layer: RgbaImage, style: TextBlend, at: Point, { x, y, width, height }: Rect): boolean {
  const X0 = Math.max(0, x - 1);
  const Y0 = Math.max(0, y - 1);
  const w = Math.min(img.width, x + width + 1) - X0;
  const h = Math.min(img.height, y + height + 1) - Y0;
  const done = native()?.blended(crop(img, { x: X0, y: Y0, width: w, height: h }), layer, style, { x: at.x - X0, y: at.y - Y0 });
  if (!done) return false;
  for (let v = 0; v < h; v++) out.data.set(done.data.subarray(4 * v * w, 4 * (v + 1) * w), 4 * ((v + Y0) * img.width + X0));
  return true;
}

/** Gaussian blur of a plane in place. */
function gauss(p: Float32Array, w: number, h: number, sigma: number): void {
  const r = Math.ceil(3 * sigma);
  const g = Array.from({ length: r + 1 }, (_, k) => Math.exp((-k * k) / (2 * sigma * sigma)));
  const sum = g.reduce((a, b) => a + b, 0) * 2 - 1;
  for (let k = 0; k <= r; k++) g[k] /= sum;
  const line = new Float32Array(Math.max(w, h) + 2 * r);
  const pass = (at: number, step: number, n: number): void => {
    line.fill(0);
    for (let i = 0; i < n; i++) line[i + r] = p[at + i * step];
    for (let i = 0; i < n; i++) {
      let v = g[0] * line[i + r];
      for (let k = 1; k <= r; k++) v += g[k] * (line[i + r - k] + line[i + r + k]);
      p[at + i * step] = v;
    }
  };
  for (let y = 0; y < h; y++) pass(y * w, 1, w);
  for (let x = 0; x < w; x++) pass(x, w, h);
}
