/**
 * Broad colour waves of a photographed screen: where the camera's pixels nearly keep step with the screen's, their beat
 * is too slow for the tiles of `moireAnalysis` (periods of 2 … 12 % of the page instead of 0.2 … 2 %). The paper is then
 * green here and pink there, all over the page.
 *
 * Measured on the paper alone, in 4 × 4 px blocks of the measuring copy: its colour against the average of the paper
 * around. Light that changes over the page, a shadow in another light and pictures swing once or twice on the way
 * across; printed stripes and boxes swing as often as a screen, but with hard edges or along one axis only. Where the
 * beat stands nearly still the waves fade, so they may cover a part of the page only: there they are asked for
 * more — many of them, even ones, and not between two colours but around in a circle, as no printed tint goes.
 *
 * The beat lies over everything that is shown, paper, print and pictures alike, so it is divided out again: the colour
 * of the paper here against its colour around gives the factors (`waveGains`), and the page keeps its own colours.
 */
import type { RgbaImage } from "../types.ts";
import { dilate8, gaussFromBoxes, paperOf } from "./paper.ts";
import { upsamplePlane } from "./resample.ts";
import { pictureGrid } from "./scan.ts";
import { clamp } from "./util.ts";

export interface Waves {
  /** Median distance (grey levels of colour, on white paper) of the paper from the average around it. */
  size: number;
  /** Share of the paper more than 1.5 levels to the one side and to the other: the smaller of the two. */
  sides: number;
  /** Changes of side on the way across a page and down a page (3.5 blocks count as 1 % of its long side): the larger and the smaller. */
  most: number;
  least: number;
  /** The colour's typical excursions to the two sides against each other (≥ 1): 1 for a wave, more for lines on paper. */
  skew: number;
  /** Steepest changes from block to block against those of a sine that swings as often: 1 … 2 for a wave, more for hard edges and noise. */
  steep: number;
  /** The smaller against the larger axis of the colour's way: 0 between two colours, 1 for a circle through red, green and blue. */
  round: number;
  /** Share of the blocks that are paper. */
  paper: number;
  /** Share of the paper these were measured on. */
  part: number;
}

/** Blocks are averages of this many pixels in each direction … */
const BLOCK = 4;
/** … on a page of this many blocks (the measuring copy); on a smaller one they are larger parts of it. */
const LONG = 350;
/** Paper: at least this share of the brightest around it (print and its blurred edges are darker). */
const LIGHT = 0.82;
/** Blocks at the page's edge don't count. */
const RIM = 6;
/** Waves smaller than this (levels) are not seen; they are not looked into any further. */
const SEEN = 1.6;
const SIDES = 0.15;

/** Changes of side per block, along lines of `n` blocks `step` apart, with a hysteresis of ± `t`; blocks without paper are passed over. */
function swings(s: Float32Array, ok: Uint8Array, lines: number, n: number, line: number, step: number, t: number): number {
  let changes = 0;
  let blocks = 0;
  for (let l = 0; l < lines; l++) {
    let side = 0;
    for (let k = 0, i = l * line; k < n; k++, i += step) {
      if (!ok[i]) continue;
      blocks++;
      const now = s[i] > t ? 1 : s[i] < -t ? -1 : 0;
      if (!now || now === side) continue;
      if (side) changes++;
      side = now;
    }
  }
  return blocks ? changes / blocks : 0;
}

/** Quantiles of a plane where `ok`, by a histogram of 1/20 levels from −51.2 to 51.2. */
function quantiles(v: Float32Array, ok: Uint8Array, count: number, ps: number[]): number[] {
  const bins = new Int32Array(2048);
  for (let i = 0; i < v.length; i++) if (ok[i]) bins[v[i] <= -51.2 ? 0 : v[i] >= 51.15 ? 2047 : ((v[i] + 51.2) * 20) | 0]++;
  return ps.map((p) => {
    let [b, sum] = [0, bins[0]];
    while (b < 2047 && sum <= p * count) sum += bins[++b];
    return (b + 0.5) / 20 - 51.2;
  });
}

/** The paper in 4 × 4 px blocks: how many of the pixels are paper, and the sums of their colours, the brightest paper around being 255. */
interface Blocks {
  w: number;
  h: number;
  count: Float32Array;
  rgb: [Float32Array, Float32Array, Float32Array];
}

function paperBlocks(page: RgbaImage): Blocks | null {
  const d = page.data;
  const row = 4 * page.width;
  const w = Math.floor(page.width / BLOCK);
  const h = Math.floor(page.height / BLOCK);
  const n = w * h;
  if (w < 40 || h < 40) return null;
  const top = new Uint8Array(n);
  for (let y = 0, i = 0; y < h; y++) {
    for (let x = 0; x < w; x++, i++) {
      let m = 0;
      for (let j = 0, q = (y * row + 4 * x) * BLOCK; j < BLOCK; j++, q += row) {
        for (let p = q; p < q + 4 * BLOCK; p += 4) {
          const l = 77 * d[p] + 150 * d[p + 1] + 29 * d[p + 2];
          if (l > m) m = l;
        }
      }
      top[i] = m >> 8;
    }
  }
  const light = dilate8(dilate8(top, w, h, 8), w, h, 8, true);
  const count = new Float32Array(n);
  const [sr, sg, sb] = [new Float32Array(n), new Float32Array(n), new Float32Array(n)];
  for (let y = 0, i = 0; y < h; y++) {
    for (let x = 0; x < w; x++, i++) {
      if (light[i] <= 40) continue;
      const least = LIGHT * 256 * light[i];
      let [c, r, g, b] = [0, 0, 0, 0];
      for (let j = 0, q = (y * row + 4 * x) * BLOCK; j < BLOCK; j++, q += row) {
        for (let p = q; p < q + 4 * BLOCK; p += 4) {
          if (77 * d[p] + 150 * d[p + 1] + 29 * d[p + 2] <= least) continue;
          c++;
          r += d[p];
          g += d[p + 1];
          b += d[p + 2];
        }
      }
      const k = 255 / light[i];
      count[i] = c;
      sr[i] = k * r;
      sg[i] = k * g;
      sb[i] = k * b;
    }
  }
  return { w, h, count, rgb: [sr, sg, sb] };
}

/** Colour differences (blue, red) of sums of red, green and blue. */
function colours([r, g, b]: Float32Array[]): [Float32Array, Float32Array] {
  const cb = new Float32Array(r.length);
  const cr = new Float32Array(r.length);
  for (let i = 0; i < r.length; i++) {
    const l = 0.299 * r[i] + 0.587 * g[i] + 0.114 * b[i];
    cb[i] = 0.564 * (b[i] - l);
    cr[i] = 0.713 * (r[i] - l);
  }
  return [cb, cr];
}

/** The colour of the paper against the paper around, block by block. */
interface Colours {
  w: number;
  h: number;
  /** Blocks that are paper, and how many. */
  ok: Uint8Array;
  blocks: number;
  /** How far they are more blue and more red. */
  blue: Float32Array;
  red: Float32Array;
}

function coloursOf(page: RgbaImage): Colours | null {
  const blocksOf = paperBlocks(page);
  if (!blocksOf) return null;
  const { w, h, count } = blocksOf;
  const n = w * h;
  const [sb, sr] = colours(blocksOf.rgb);
  const [n1, blue, red] = [count, sb, sr].map((v) => gaussFromBoxes(v, w, h, 1.2));
  const [n2, b2, r2] = [count, sb, sr].map((v) => gaussFromBoxes(v, w, h, 16));
  const ok = new Uint8Array(n);
  let blocks = 0;
  for (let y = RIM; y < h - RIM; y++) {
    for (let x = RIM, i = y * w + RIM; x < w - RIM; x++, i++) {
      if (count[i] < 6) continue;
      ok[i] = 1;
      blocks++;
      blue[i] = blue[i] / n1[i] - b2[i] / n2[i];
      red[i] = red[i] / n1[i] - r2[i] / n2[i];
    }
  }
  return blocks < 0.2 * n ? null : { w, h, ok, blocks, blue, red };
}

/** Colours further from the paper around than this (levels) are printed. */
const PRINTED = 12;

/** The part of the paper where its colour swings at least half as far as where it swings most; null where that is hardly to be seen. */
function wavyPart({ w, h, ok, blue, red }: Colours): Uint8Array | null {
  const n = w * h;
  const part = new Uint8Array(n);
  const power = new Float32Array(n);
  let blocks = 0;
  for (let i = 0; i < n; i++) {
    const p = blue[i] * blue[i] + red[i] * red[i];
    if (!ok[i] || p > PRINTED * PRINTED) continue;
    part[i] = 1;
    blocks++;
    power[i] = p;
  }
  const [sum, all] = [power, Float32Array.from(part)].map((v) => gaussFromBoxes(v, w, h, 12));
  for (let i = 0; i < n; i++) power[i] = part[i] ? Math.sqrt(sum[i] / Math.max(1e-3, all[i])) : 0;
  const [top] = quantiles(power, part, blocks, [0.95]);
  if (top < 2) return null;
  const least = Math.max(2, top / 2);
  for (let i = 0; i < n; i++) if (power[i] < least) part[i] = 0;
  return part;
}

/** The waves on a page (its `measuringCopy`); null without any that can be seen, or with hardly any paper. */
export function paperWaves(page: RgbaImage): Waves | null {
  const colour = coloursOf(page);
  return colour && wavesOn(colour, colour.ok);
}

/** The waves on some of the paper. */
function wavesOn({ w, h, blocks: paper, blue: b1, red: r1 }: Colours, ok: Uint8Array): Waves | null {
  const n = w * h;
  let [blocks, bb, rr, br] = [0, 0, 0, 0];
  for (let i = 0; i < n; i++) {
    if (!ok[i]) continue;
    blocks++;
    bb += b1[i] * b1[i];
    rr += r1[i] * r1[i];
    br += b1[i] * r1[i];
  }
  if (!blocks) return null;
  // the colour in which the paper changes most
  const angle = 0.5 * Math.atan2(2 * br, bb - rr);
  const axis = Math.hypot((bb - rr) / 2, br);
  const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
  const s = new Float32Array(n);
  const far = new Float32Array(n);
  let [plus, minus, sum] = [0, 0, 0];
  for (let i = 0; i < n; i++) {
    if (!ok[i]) continue;
    const v = (s[i] = cos * b1[i] + sin * r1[i]);
    far[i] = Math.sqrt(b1[i] * b1[i] + r1[i] * r1[i]);
    sum += v * v;
    if (v > 1.5) plus++;
    else if (v < -1.5) minus++;
  }
  const [size] = quantiles(far, ok, blocks, [0.5]);
  const sides = Math.min(plus, minus) / blocks;
  if (size < SEEN || sides < SIDES) return null;
  const t = Math.max(1, 0.5 * size);
  const across = swings(s, ok, h, w, w, 1, t);
  const down = swings(s, ok, w, h, 1, w, t);
  const most = Math.max(across, down);
  // steps from block to block in the direction in which it changes more often
  const next = across > down ? 1 : w;
  const steps = new Float32Array(n);
  const both = new Uint8Array(n);
  let pairs = 0;
  for (let i = 0; i + next < n; i++) {
    if (!ok[i] || !ok[i + next]) continue;
    both[i] = 1;
    steps[i] = Math.abs(s[i + next] - s[i]);
    pairs++;
  }
  const [step] = quantiles(steps, both, pairs, [0.95]);
  const sine = 2 * Math.SQRT2 * Math.sin((Math.PI / 2) * most) * Math.sqrt(sum / blocks);
  const [low, high] = quantiles(s, ok, blocks, [0.1, 0.9]).map(Math.abs);
  const page100 = (100 * Math.max(w, h)) / LONG;
  return { size, sides, most: page100 * most, least: page100 * Math.min(across, down), skew: Math.max(low, high) / Math.max(0.1, Math.min(low, high)), steep: sine > 0 ? step / sine : 0, round: Math.sqrt(Math.max(0, (bb + rr) / 2 - axis) / ((bb + rr) / 2 + axis)), paper: paper / n, part: blocks / paper };
}

/** Size of the waves a screen's beat leaves on the paper of a page (its `measuringCopy`); 0 when there are none, or something else makes them. */
export function screenWaves(page: RgbaImage): number {
  const colour = coloursOf(page);
  if (!colour || colour.blocks < 0.6 * colour.w * colour.h) return 0;
  const v = wavesOn(colour, colour.ok);
  if (v && v.most >= 5.5 && v.least >= 1.8 && v.skew <= 1.6 && v.steep <= 1.9) return v.size;
  const part = wavyPart(colour);
  const p = part && wavesOn(colour, part);
  return p && p.part >= 0.2 && p.sides >= 0.3 && p.most >= 9 && p.skew <= 1.25 && p.steep <= 1.65 && p.round >= 0.25 ? p.size : 0;
}

/** Around a block, in blocks: what its colour is measured on, and what it is compared with. */
const HERE = 1;
const AROUND = 16;

/**
 * What to multiply red, green and blue with to take waves of the given size (`screenWaves`) off a page: planes of
 * `w` × `h` factors over the whole page (its `measuringCopy`). The paper's brightness stays. Printed tints and pictures
 * tell nothing about the waves; there the factors are those of the paper next to them, and 1 further away.
 */
export function waveGains(page: RgbaImage, size: number): { w: number; h: number; gains: Float32Array[] } | null {
  const blocks = paperBlocks(page);
  if (!blocks) return null;
  const { w, h, count, rgb } = blocks;
  const n = w * h;
  const model = paperOf(page);
  const pictures = upsamplePlane(Float32Array.from(pictureGrid(model)), model.gw, model.gh, w, h);
  const share = new Float32Array(n);
  for (let i = 0; i < n; i++) share[i] = 1 - pictures[i] / 255;
  const [cb, cr] = colours(rgb);
  const weighted = (v: Float32Array): Float32Array => v.map((q, i) => q * share[i]);
  // printed tints: further from the paper around than the waves swing
  const limit = Math.max(9, 3.5 * size);
  for (let round = 0; round < 2; round++) {
    const [aw, ab, ar] = [count, cb, cr].map((v) => gaussFromBoxes(weighted(v), w, h, AROUND));
    for (let i = 0; i < n; i++) {
      if (!count[i] || aw[i] < 1e-3) continue;
      const far = Math.hypot(cb[i] / count[i] - ab[i] / aw[i], cr[i] / count[i] - ar[i] / aw[i]);
      const t = clamp((1.25 * limit - far) / (0.5 * limit), 0, 1);
      share[i] = (1 - pictures[i] / 255) * t * t * (3 - 2 * t);
    }
  }
  const weight = weighted(count);
  const sums = rgb.map(weighted);
  const gains = rgb.map(() => new Float32Array(n).fill(1));
  const here = gaussFromBoxes(weight, w, h, HERE);
  const around = gaussFromBoxes(weight, w, h, AROUND);
  const sure = new Float32Array(n);
  for (let i = 0; i < n; i++) sure[i] = Math.min(1, here[i] / 3);
  const near = gaussFromBoxes(sure, w, h, 3);
  // (twice: averages over a block and its neighbours miss some of the shortest waves)
  for (let round = 0; round < 2; round++) {
    const f = sums.map((v) => gaussFromBoxes(v, w, h, HERE));
    const a = sums.map((v) => gaussFromBoxes(v, w, h, AROUND));
    const step = rgb.map(() => new Float32Array(n).fill(1));
    for (let i = 0; i < n; i++) {
      if (here[i] < 1e-3 || around[i] < 1e-3) continue;
      const lf = 0.299 * f[0][i] + 0.587 * f[1][i] + 0.114 * f[2][i];
      const la = 0.299 * a[0][i] + 0.587 * a[1][i] + 0.114 * a[2][i];
      for (let c = 0; c < 3; c++) step[c][i] = clamp((a[c][i] * lf) / Math.max(1e-3, f[c][i] * la), 0.75, 1.33);
    }
    for (let c = 0; c < 3; c++) {
      const beside = gaussFromBoxes(step[c].map((g, i) => (g - 1) * sure[i]), w, h, 3);
      for (let i = 0; i < n; i++) {
        const g = 1 + sure[i] * (step[c][i] - 1) + (1 - sure[i]) * (beside[i] / Math.max(0.15, near[i]));
        gains[c][i] *= g;
        sums[c][i] *= g;
      }
    }
  }
  return { w, h, gains };
}
