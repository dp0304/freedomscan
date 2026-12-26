/**
 * Tone looks (lighten, enhance, colour, grey, photocopy …) rendered row by row, and only where the
 * page has something on it: blank cells (see sparse.ts) are printed as plain white, everything
 * expensive — dividing by the paper, sharpening, colour — runs on the spans of the others. A dozen
 * rows in a ring buffer hold all intermediate results: nothing but the output is allocated at full
 * size, and the work stays in the cache, which matters more on a phone than the arithmetic.
 */
import type { Rgb, RgbaImage } from "../types.ts";
import type { Bars } from "./bars.ts";
import { Chroma, chromaRamp } from "./chroma.ts";
import { boxDown8, gaussFromBoxes, paperDivider, Upsampler } from "./paper.ts";
import { unpackedPixels } from "./resample.ts";
import { along5, along7, along9, CLAMPED, columns5, columns7, columns9, PAD, range3, range5 } from "./rows.ts";
import { findWork, type SparsePage } from "./sparse.ts";
import { clamp, imax, imin } from "./util.ts";

export interface Look {
  /** Output luma for each luma of the (sharpened) paper-normalized page. */
  tone: Uint8Array;
  /** Saturation of real colours; 0 = grey output. */
  saturation: number;
  /** Chroma |R − Y| + |B − Y| that fades out (paper tint, noise, fringes) … is fully kept. */
  gate: readonly [number, number];
  /** Share of their own luma that strongly coloured pixels keep (0 … 1, default 0: all follow the curve). */
  vivid?: number;
  /** Extra contrast to the paper per model cell: darkness beyond `still[value]` × (1 + value / 32), before everything else. */
  contrast?: { cells: Uint8Array; still: Uint8Array };
  /** "Clarity": large-radius local contrast (σ ≈ 1.5 % of the page), 0 = none. */
  clarity: number;
  /** Bars of one colour: clarity leaves them as even as they are. */
  bars?: Bars | null;
  /** Unsharp mask on luma, clamped to the local range ± `overshoot` (no halos). */
  sharpen: { amount: number; sigma: number; threshold: number; overshoot: number } | null;
  /** Cells no darker than this and without tint are blank paper, printed as `tone[255]`. */
  white: number;
  /** Pictures (weight per model cell) get a tone curve of their own and only a share of the sharpening. */
  pictures?: {
    weights: Uint8Array;
    tone: Uint8Array;
    sharpen: number;
    /** Saturation of their own (default: the page's), so that faces keep their colour. */
    saturation?: number;
  };
}

/** Chroma from which a colour begins to keep its own luma … and has all of its share of it (`Look.vivid`). */
const VIVID = [24, 80] as const;

/** What a look makes of an even colour. */
export function printed(rgb: Rgb, { tone, saturation, vivid = 0 }: Pick<Look, "tone" | "saturation" | "vivid">): Rgb {
  const y = 0.299 * rgb[0] + 0.587 * rgb[1] + 0.114 * rgb[2];
  const red = Math.abs(rgb[0] - y);
  const blue = rgb[2] - y;
  // (as in `Chroma.paint`)
  const own = (chromaRamp(VIVID, 256 * vivid)[Math.round(red + Math.abs(blue))] / 256) * (1 + Math.max(0, -blue - red / 2) / 128);
  const t = tone[Math.round(y)];
  const light = t + (y - t) * Math.min(1, own);
  return rgb.map((v) => clamp(light + (v - y) * saturation, 0, 255)) as Rgb;
}

/** A look that is just a curve per channel (natural colours, no sharpening). */
export function renderLevels(p: SparsePage, lut: Uint8Array, white: number): RgbaImage {
  const { width: W, height: H } = p.img;
  const { gh, cells } = p.model;
  const { active } = findWork(p, white, 0);
  const divider = paperDivider(p.img, p.gain);
  const out = new Int32Array(W * H).fill(0xff000000 | (lut[255] * 0x010101));
  for (let cy = 0, y = 0; cy < gh; cy++) {
    for (let first = true; y < cells.rowEnd[cy]; y++, first = false) {
      const o = y * W;
      for (let k = active.start[cy]; k < active.start[cy + 1]; k++) {
        const a = active.from[k];
        const b = active.to[k];
        if (first || y % divider.group === 0) divider.prepare(y, a, b);
        divider.row(y, a, b, out, o + a, null, 0);
        for (let i = o + a, e = o + b; i < e; i++) {
          const v = out[i];
          out[i] = (v & 0xff000000) | (lut[(v >>> 16) & 255] << 16) | (lut[(v >>> 8) & 255] << 8) | lut[v & 255];
        }
      }
    }
  }
  return { width: W, height: H, data: unpackedPixels(out) };
}

/** From this level on a channel of the photo counts as clipped. */
const CLIPPED = 248;

/**
 * The colour a lamp's reflection gives to black ink. It adds light to paper and ink alike; where that
 * overflows a channel of the paper (red first, under a warm lamp), dividing by the paper leaves
 * too much of this channel in the ink, and the extra contrast of smart HD would turn the text
 * golden. What the channel would have been follows from the others and the colour of the paper
 * elsewhere; where they all overflow nobody can tell, and the ink is printed grey. Null when nothing
 * is clipped where the contrast is raised.
 */
class GlareCast {
  readonly red: Uint8Array;
  readonly blue: Uint8Array;
  private readonly upRed: Upsampler;
  private readonly upBlue: Upsampler;
  private readonly upLost: Upsampler;
  private readonly rows: Uint8Array;
  private readonly sy: number;

  static find(p: SparsePage, contrast: Uint8Array): GlareCast | null {
    const { gw, gh, r, g, b, paper } = p.model;
    const clipped = (i: number): boolean => r[i] >= CLIPPED || g[i] >= CLIPPED || b[i] >= CLIPPED;
    if (!contrast.some((v, i) => v > 0 && clipped(i))) return null;
    // the colour of the paper where the photo shows it whole
    let level: readonly number[] = p.model.level;
    let [sr, sg, sb, n] = [0, 0, 0, 0];
    for (let i = 0; i < paper.length; i++) if (paper[i] && !clipped(i)) (sr += r[i]), (sg += g[i]), (sb += b[i]), n++;
    if (n > 0.02 * paper.length) level = [sr / n, sg / n, sb / n];
    // (white light overflows all channels at once: no cast, and what colour is left is the ink's)
    const tinted = clamp((1 - Math.min(...level) / Math.max(...level) - 0.03) / 0.04, 0, 1);
    const red = new Uint8Array(gw * gh).fill(128);
    const blue = new Uint8Array(gw * gh).fill(128);
    const lost = new Uint8Array(gw * gh);
    const rows = new Uint8Array(gh);
    let any = false;
    const cut = (v: number, whole: number): number => (v < CLIPPED ? 1 : Math.max(1, whole / v));
    for (let y = 0, i = 0; y < gh; y++) {
      for (let x = 0; x < gw; x++, i++) {
        if (!contrast[i] || !clipped(i)) continue;
        const f = Math.max(r[i] / level[0], g[i] / level[1], b[i] / level[2]);
        const R = cut(r[i], f * level[0]);
        const G = cut(g[i], f * level[1]);
        const B = cut(b[i], f * level[2]);
        const all = 0.299 * R + 0.587 * G + 0.114 * B;
        const k = contrast[i] / 32;
        red[i] = 128 + Math.round(clamp(128 * k * (R - all), -127, 127));
        blue[i] = 128 + Math.round(clamp(128 * k * (B - all), -127, 127));
        // (paper that is bright all over the page is no reflection, and ink that is still dark keeps its colour)
        const best = f === r[i] / level[0] ? r[i] : f === g[i] / level[1] ? g[i] : b[i];
        lost[i] = 255 * tinted * clamp((best - 246) / 8, 0, 1) * clamp((f - 1.02) / 0.06, 0, 1) * clamp((k - 0.8) / 1.5, 0, 1);
        if (red[i] !== 128 || blue[i] !== 128 || lost[i]) any = !!(rows[y] = 1);
      }
    }
    return any ? new GlareCast(p, red, blue, lost, rows) : null;
  }

  private constructor(p: SparsePage, red: Uint8Array, blue: Uint8Array, lost: Uint8Array, rows: Uint8Array) {
    const { width: W, height: H } = p.img;
    const { gw, gh } = p.model;
    this.upRed = new Upsampler(red, gw, gh, W, H);
    this.upBlue = new Upsampler(blue, gw, gh, W, H);
    this.upLost = new Upsampler(lost, gw, gh, W, H);
    this.red = new Uint8Array(W + 2 * PAD);
    this.blue = new Uint8Array(W + 2 * PAD);
    this.rows = rows;
    this.sy = gh / H;
  }

  private in(y: number): boolean {
    const j = Math.max(0, Math.floor((y + 0.5) * this.sy - 0.5));
    return !!(this.rows[j] || this.rows[Math.min(this.rows.length - 1, j + 1)]);
  }

  /** The cast of columns a … b − 1 of row y to `red` and `blue`, from index PAD on; false when there is none in this row. */
  row(y: number, a: number, b: number, W: number): boolean {
    if (!this.in(y)) return false;
    const { red, blue } = this;
    this.upRed.row(y, a, b, red, PAD);
    this.upBlue.row(y, a, b, blue, PAD);
    if (a === 0) for (const line of [red, blue]) line[PAD - 1] = line[PAD];
    if (b === W) for (const line of [red, blue]) line[PAD + W] = line[PAD + W - 1];
    return true;
  }

  /** Share of the colour (0 … 255) that is beyond repair, to `out`; false when there is none in this row. */
  fade(y: number, a: number, b: number, out: Uint8Array): boolean {
    return this.in(y) && this.upLost.row(y, a, b, out);
  }
}

const RING = 16; // rows kept (a power of two ≥ 2 × the largest radius + 2)
const IDENTITY = Uint8Array.from({ length: 256 }, (_, i) => i);

/** Render a look (see the module comment). */
export function renderLook(p: SparsePage, look: Look): RgbaImage {
  const { width: W, height: H } = p.img;
  const { gw, gh } = p.model;
  const { rowEnd } = p.model.cells;
  const { tone, pictures } = look;
  const usm = look.sharpen ? new Sharpener(look.sharpen, pictures ? IDENTITY : tone, W) : null;
  const { active, need, coloured, colourNeed } = findWork(p, look.white, Math.max(usm?.reach ?? 0, 1));

  // ring of rows: normalized pixels, their luma, and the luma with local contrast
  const S = W + 2 * PAD;
  const px = new Int32Array(RING * S);
  const Y = new Uint8Array(RING * S);
  const contrast = look.contrast?.cells.some((v) => v > 0) ? new Upsampler(look.contrast.cells, gw, gh, W, H) : null;
  const still = look.contrast?.still ?? new Uint8Array(256);
  const boost = new Uint8Array(contrast ? W : 0);
  const more = new Uint8Array(W); // (stays 0 without extra contrast)
  const clarity = look.clarity > 0 ? new Clarity(p, look.clarity, look.bars) : null;
  const Z = clarity || contrast ? new Uint8Array(RING * S) : Y;
  const planes = Z !== Y ? [px, Y, Z] : [px, Y];
  const chroma = look.saturation > 0 ? new Chroma(RING * S) : null;
  const cast = chroma && contrast ? GlareCast.find(p, look.contrast!.cells) : null;
  // (on a photographed screen the paper itself is as colourful as its pattern: that much fades out as well)
  const { pattern } = p.model;
  const chromaGain = chromaRamp([look.gate[0] + pattern, look.gate[1] + pattern], 256 * look.saturation);
  const vivid = chromaRamp(VIVID, 256 * (look.vivid ?? 0));
  // share of the page's saturation taken back in pictures, by column
  const calm = pictures?.saturation === undefined ? 0 : Math.round(256 * clamp(1 - pictures.saturation / Math.max(0.01, look.saturation), 0, 1));
  const tame = new Uint8Array(W);
  const gone = new Uint8Array(W);
  const divider = paperDivider(p.img, p.gain);
  const slot = (y: number): number => ((y < 0 ? 0 : y >= H ? H - 1 : y) % RING) * S + PAD;
  let loaded = 0; // rows 0 … loaded − 1 are in the ring (the last RING of them)
  let cell = 0; // the row of cells of row `loaded`
  const load = (y: number): void => {
    const newCell = y === rowEnd[cell];
    if (newCell) cell++;
    const fresh = newCell || y % divider.group === 0;
    const o = slot(y);
    for (let k = need.start[cell]; k < need.start[cell + 1]; k++) {
      const a = need.from[k];
      const b = need.to[k];
      if (fresh) divider.prepare(y, a, b);
      divider.row(y, a, b, px, o + a, Y, o + a);
      if (contrast) {
        if (contrast.row(y, a, b, boost)) {
          for (let x = a; x < b; x++) {
            const s = still[boost[x]];
            const d = 255 - s - Y[o + x];
            Z[o + x] = d <= 0 ? Y[o + x] : 255 - imin(255, s + (Math.imul(d, 32 + boost[x]) >> 5));
          }
        } else Z.set(Y.subarray(o + a, o + b), o + a);
      }
      clarity?.row(y, a, b, contrast ? Z : Y, Z, o);
      if (a === 0) for (const plane of planes) plane.fill(plane[o], o - PAD, o);
      if (b === W) for (const plane of planes) plane.fill(plane[o + W - 1], o + W, o + W + PAD);
    }
    if (!chroma) return;
    for (let k = colourNeed.start[cell]; k < colourNeed.start[cell + 1]; k++) {
      const a = colourNeed.from[k];
      const b = colourNeed.to[k];
      const from = a === 0 ? -1 : a;
      const to = b === W ? W + 1 : b;
      if (cast?.row(y, a, b, W)) chroma.loadUnderGlare(px, Y, o + from, o + to, cast.red, cast.blue, PAD + from);
      else chroma.load(px, Y, o + from, o + to);
    }
  };

  const T = new Uint8Array(W); // output luma of the current row
  const upsampler = pictures ? new Upsampler(pictures.weights, gw, gh, W, H) : null;
  const weights = new Uint8Array(W);
  const out = new Int32Array(W * H).fill(0xff000000 | (tone[255] * 0x010101));
  const reach = usm?.reach ?? 1;
  for (let cy = 0, y = 0; cy < gh; cy++) {
    for (; y < rowEnd[cy]; y++) {
      if (active.start[cy] === active.start[cy + 1]) continue;
      while (loaded < H && loaded <= y + reach) load(loaded++);
      const o = y * W;
      const c = slot(y);
      for (let k = active.start[cy]; k < active.start[cy + 1]; k++) {
        const a = active.from[k];
        const b = active.to[k];
        if (usm) usm.row(Z, slot, y, a, b, T);
        else for (let x = a; x < b; x++) T[x] = tone[Z[c + x]];
        if (pictures && upsampler) {
          const any = upsampler.row(y, a, b, weights);
          if (any) pictureTone(Z, c, a, b, weights, tone, pictures.tone, pictures.sharpen, T);
          else for (let x = a; x < b; x++) T[x] = tone[T[x]];
          if (calm) for (let x = a; x < b; x++) tame[x] = Math.imul(weights[x], calm) >> 8;
        }
        for (let x = a; x < b; x++) out[o + x] = (px[c + x] & 0xff000000) | Math.imul(T[x], 0x010101);
      }
      if (chroma) {
        const up = slot(y - 1);
        const down = slot(y + 1);
        for (let k = coloured.start[cy]; k < coloured.start[cy + 1]; k++) {
          const a = coloured.from[k];
          const b = coloured.to[k];
          contrast?.row(y, a, b, more);
          const faded = cast?.fade(y, a, b, gone);
          if (faded) for (let x = a; x < b; x++) tame[x] = imax(tame[x], gone[x]);
          chroma.paint(px, up, c, down, a, b, T, Y, contrast ? Z : Y, chromaGain, vivid, more, tame, out, o);
          if (faded && !calm) tame.fill(0, a, b);
        }
      }
    }
  }
  return { width: W, height: H, data: unpackedPixels(out) };
}

/** Blend the page's and the pictures' tone by the picture weights; T holds the sharpened luma. */
function pictureTone(
  Z: Uint8Array,
  c: number,
  a: number,
  b: number,
  weights: Uint8Array,
  page: Uint8Array,
  picture: Uint8Array,
  sharpen: number,
  T: Uint8Array,
): void {
  const soft = Math.round(256 * (1 - sharpen));
  for (let x = a; x < b; x++) {
    const k = Math.imul(weights[x], 257); // 0 … 65535
    // the share of the unsharpened luma follows the weight, too
    const v = T[x] + ((Math.imul(Z[c + x] - T[x], Math.imul(k, soft) >> 8) + 32768) >> 16);
    T[x] = page[v] + ((Math.imul(picture[v] - page[v], k) + 32768) >> 16);
  }
}

/**
 * Local contrast: Y + amount · (Y − low-pass Y), the low-pass made from the cells' mean luma on a
 * ≈ 320 px grid and interpolated linearly over 16 px (it is far smoother than that).
 */
class Clarity {
  private readonly low: Float32Array;
  private readonly lw: number;
  private readonly lh: number;
  private readonly amount: number;
  private readonly sx: number;
  private readonly sy: number;

  constructor(p: SparsePage, amount: number, bars?: Bars | null) {
    const { gw, gh } = p.model;
    const f = Math.max(1, Math.round(Math.max(gw, gh) / 320));
    const { data, sw, sh } = boxDown8(p.luma, gw, gh, f);
    this.low = gaussFromBoxes(data, sw, sh, 0.015 * Math.max(sw, sh));
    if (bars) {
      // (otherwise the light page around a bar would make its rim darker than its middle)
      const { w, h, level } = bars;
      const ground = new Uint8Array(sw * sh);
      for (let y = 0, i = 0; y < h; y++) {
        const row = Math.floor(((y + 0.5) * sh) / h) * sw;
        for (let x = 0; x < w; x++, i++) if (level[i]) ground[row + Math.floor(((x + 0.5) * sw) / w)] = level[i];
      }
      for (let i = 0; i < ground.length; i++) if (ground[i]) this.low[i] = ground[i];
    }
    this.lw = sw;
    this.lh = sh;
    this.sx = gw / p.img.width / f;
    this.sy = gh / p.img.height / f;
    this.amount = Math.round(amount * 256);
  }

  row(y: number, a: number, b: number, Y: Uint8Array, Z: Uint8Array, o: number): void {
    const { low, lw, lh, sx, amount } = this;
    const v = clamp((y + 0.5) * this.sy - 0.5, 0, lh - 1);
    const j0 = Math.floor(v);
    const top = j0 * lw;
    const bot = Math.min(lh - 1, j0 + 1) * lw;
    const f = v - j0;
    const at = (x: number): number => {
      const u = clamp((x + 0.5) * sx - 0.5, 0, lw - 1);
      const i = Math.floor(u);
      const j = Math.min(lw - 1, i + 1);
      const p = low[top + i] + (low[bot + i] - low[top + i]) * f;
      const q = low[top + j] + (low[bot + j] - low[top + j]) * f;
      return 256 * (p + (q - p) * (u - i)); // 8 fractional bits
    };
    let l = at(a);
    for (let x0 = a; x0 < b; x0 += 16) {
      const next = at(x0 + 16);
      const d = ((next - l) / 16) | 0;
      let acc = l | 0;
      for (let i = o + x0, e = o + Math.min(b, x0 + 16); i < e; i++) {
        const v = Y[i];
        Z[i] = CLAMPED[512 + v + ((Math.imul(amount, (v << 8) - acc) + 32768) >> 16)];
        acc += d;
      }
      l = next;
    }
  }
}

/**
 * Unsharp mask with soft coring (noise below the threshold is left alone) and a clamp to the local
 * min / max ± overshoot, followed by the tone curve. The blur (5, 7 or 9 taps, the closest to σ)
 * runs down the columns, then along the row.
 */
class Sharpener {
  /** Rows / columns looked at on each side. */
  readonly reach: 2 | 3 | 4;
  /** Radius of the min / max window. */
  private readonly win: 1 | 2;
  private readonly kernel: Int32Array;
  private readonly core: Int32Array;
  private readonly finish: Uint8Array;
  private readonly overshoot: number;
  private readonly sum: Int32Array;
  private readonly lo: Int32Array;
  private readonly hi: Int32Array;

  constructor(o: { amount: number; sigma: number; threshold: number; overshoot: number }, tone: Uint8Array, W: number) {
    this.win = o.sigma <= 1 ? 1 : 2;
    const { reach, weights } = KERNELS.find((k) => o.sigma < k.below) ?? KERNELS[3];
    this.reach = reach;
    this.kernel = weights;
    this.overshoot = Math.round(o.overshoot);
    this.core = coring(o.amount, o.threshold);
    // the tone curve for −64 … 320: clamping included
    this.finish = Uint8Array.from({ length: 384 }, (_, i) => tone[clamp(i - 64, 0, 255)]);
    this.sum = new Int32Array(W + 2 * PAD);
    this.lo = new Int32Array(W + 2 * PAD);
    this.hi = new Int32Array(W + 2 * PAD);
  }

  row(Z: Uint8Array, slot: (y: number) => number, y: number, a: number, b: number, T: Uint8Array): void {
    const { sum, lo, hi, core, finish, kernel, reach: r, overshoot: os } = this;
    const c = slot(y);
    const u1 = slot(y - 1);
    const u2 = slot(y - 2);
    const d1 = slot(y + 1);
    const d2 = slot(y + 2);
    // all column buffers are shifted by PAD (columns −r … exist)
    if (r === 2) columns5(Z, kernel, u2, u1, c, d1, d2, a - r, b + r, sum);
    else if (r === 3) columns7(Z, kernel, slot(y - 3), u2, u1, c, d1, d2, slot(y + 3), a - r, b + r, sum);
    else columns9(Z, kernel, slot(y - 4), slot(y - 3), u2, u1, c, d1, d2, slot(y + 3), slot(y + 4), a - r, b + r, sum);
    if (this.win === 1) range3(Z, Z, u1, c, d1, a - 1, b + 1, lo, hi);
    else range5(Z, Z, u2, u1, c, d1, d2, a - 2, b + 2, lo, hi);
    if (r === 2) along5(sum, kernel, a, b);
    else if (r === 3) along7(sum, kernel, a, b);
    else along9(sum, kernel, a, b);
    if (this.win === 1) sharpen3(Z, c, sum, lo, hi, a, b, core, finish, os, T);
    else sharpen5(Z, c, sum, lo, hi, a, b, core, finish, os, T);
  }
}

/** Weights for offsets 0, ±1, … (both sides together 256): σ = 0.8, then binomials: 1, 1.22, 1.41. */
const KERNELS: readonly { below: number; reach: 2 | 3 | 4; weights: Int32Array }[] = [
  { below: 0.85, reach: 2, weights: Int32Array.of(128, 58, 6) },
  { below: 1.11, reach: 2, weights: Int32Array.of(96, 64, 16) },
  { below: 1.32, reach: 3, weights: Int32Array.of(80, 60, 24, 4) },
  { below: Infinity, reach: 4, weights: Int32Array.of(70, 56, 28, 8, 1) },
];

/** round(d · smoothstep(t, 2t, |d|) · amount) for d = −255 … 255. */
function coring(amount: number, t: number): Int32Array {
  const core = new Int32Array(511);
  for (let d = -255; d <= 255; d++) {
    const s = t > 0 ? clamp((Math.abs(d) - t) / t, 0, 1) : 1;
    core[d + 255] = Math.round(d * s * s * (3 - 2 * s) * amount);
  }
  return core;
}

/** Sharpened luma through the tone curve; local range over 3 columns of `lo` / `hi`. */
function sharpen3(
  Z: Uint8Array,
  c: number,
  blur: Int32Array,
  lo: Int32Array,
  hi: Int32Array,
  a: number,
  b: number,
  core: Int32Array,
  finish: Uint8Array,
  os: number,
  T: Uint8Array,
): void {
  let l0 = lo[a - 1 + PAD];
  let l1 = lo[a + PAD];
  let h0 = hi[a - 1 + PAD];
  let h1 = hi[a + PAD];
  for (let x = a; x < b; x++) {
    const l2 = lo[x + 1 + PAD];
    const h2 = hi[x + 1 + PAD];
    const v = Z[c + x];
    const l = imin(imin(l0, l1), l2) - os;
    const u = imax(imax(h0, h1), h2) + os;
    T[x] = finish[imin(u, imax(l, v + core[v - blur[x + PAD] + 255])) + 64];
    l0 = l1;
    l1 = l2;
    h0 = h1;
    h1 = h2;
  }
}

/** `sharpen3` with the local range over 5 columns. */
function sharpen5(
  Z: Uint8Array,
  c: number,
  blur: Int32Array,
  lo: Int32Array,
  hi: Int32Array,
  a: number,
  b: number,
  core: Int32Array,
  finish: Uint8Array,
  os: number,
  T: Uint8Array,
): void {
  // running pairs: the window x − 2 … x + 2 = pair(x − 2) ∪ pair(x) ∪ {x + 2}
  let l1 = lo[a + PAD];
  let l2 = lo[a + 1 + PAD];
  let h1 = hi[a + PAD];
  let h2 = hi[a + 1 + PAD];
  let lp0 = imin(lo[a - 2 + PAD], lo[a - 1 + PAD]);
  let lp1 = imin(lo[a - 1 + PAD], l1);
  let hp0 = imax(hi[a - 2 + PAD], hi[a - 1 + PAD]);
  let hp1 = imax(hi[a - 1 + PAD], h1);
  for (let x = a; x < b; x++) {
    const l3 = lo[x + 2 + PAD];
    const h3 = hi[x + 2 + PAD];
    const lp2 = imin(l1, l2);
    const hp2 = imax(h1, h2);
    const v = Z[c + x];
    const l = imin(imin(lp0, lp2), l3) - os;
    const u = imax(imax(hp0, hp2), h3) + os;
    T[x] = finish[imin(u, imax(l, v + core[v - blur[x + PAD] + 255])) + 64];
    lp0 = lp1;
    lp1 = lp2;
    l1 = l2;
    l2 = l3;
    hp0 = hp1;
    hp1 = hp2;
    h1 = h2;
    h2 = h3;
  }
}
