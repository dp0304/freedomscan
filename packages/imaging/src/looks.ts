/**
 * Looks beyond "ink on white paper": brighter or free of shadows while the paper keeps its colour,
 * smart HD (every text region brought to full contrast, pictures natural), inverted pages. Used by
 * `applyFilter` (filters.ts); all of them start from the page's paper model.
 */
import { connectedRuns } from "./internal/components.ts";
import { maxRect, opening } from "./internal/morph.ts";
import { gaussFromBoxes, PAGE_PAPER, paperDivider, type PaperGain } from "./internal/paper.ts";
import { photoModel } from "./internal/photograph.ts";
import { packedPixels, unpackedPixels } from "./internal/resample.ts";
import { findRules, ruleAt, ruleStrip } from "./internal/rules.ts";
import { type SparsePage, sparsePage } from "./internal/sparse.ts";
import { clamp, imin, smoothstep } from "./internal/util.ts";
import type { Rgb, RgbaImage } from "./types.ts";

export const isPage = (p: SparsePage): boolean => !p.model.photo && p.model.paperFraction >= PAGE_PAPER;

const lumaOf = (r: number, g: number, b: number): number => 0.299 * r + 0.587 * g + 0.114 * b;

/**
 * The paper's own colour relative to its luma. White paper takes the tint of the lamp (all channels
 * within ≈ 10 %, along the warm–cool axis): that is light and goes. Coloured paper — yellow slips,
 * pink copies — is further out or off that axis, and stays as it is.
 */
export function paperTint(level: Rgb): Rgb {
  const y = Math.max(1, lumaOf(...level));
  const [r, g, b] = level.map((v) => v / y);
  const cast = Math.max(Math.abs(r - 1), Math.abs(g - 1), Math.abs(b - 1));
  const offAxis = Math.abs(r - 1 + 0.5 * (b - 1));
  const own = Math.max(smoothstep(0.11, 0.2, cast), smoothstep(0.04, 0.08, offAxis));
  return [1 + (r - 1) * own, 1 + (g - 1) * own, 1 + (b - 1) * own];
}

/**
 * The page under even light: paper of colour `tint` and luma `level`; `even` = share of the shading
 * that goes (0 … 1). Then luma is taken through `curve` at constant hue, and `saturation` applied.
 */
function relit(p: SparsePage, o: { level: number; tint: Rgb; even: number; curve: Uint8Array; saturation: number }): RgbaImage {
  const { img, model } = p;
  const { width: W, height: H } = img;
  const n = model.gw * model.gh;
  const base = Math.max(1, lumaOf(...model.level));
  const gain: PaperGain = { gw: model.gw, gh: model.gh, r: new Float32Array(n), g: new Float32Array(n), b: new Float32Array(n) };
  for (let i = 0; i < n; i++) {
    const { r, g, b } = model;
    const light = Math.max(1, lumaOf(r[i], g[i], b[i]));
    const target = 4096 * o.level * Math.pow(light / base, 1 - o.even);
    gain.r[i] = (target * o.tint[0]) / Math.max(1, r[i]);
    gain.g[i] = (target * o.tint[1]) / Math.max(1, g[i]);
    gain.b[i] = (target * o.tint[2]) / Math.max(1, b[i]);
  }
  const divider = paperDivider(img, gain);
  const out = new Int32Array(W * H);
  const Y = new Uint8Array(W);
  for (let y = 0; y < H; y++) {
    if (y % divider.group === 0) divider.prepare(y, 0, W);
    divider.row(y, 0, W, out, y * W, Y, 0);
    curveRow(out, y * W, Y, W, o.curve, o.saturation);
  }
  return { width: W, height: H, data: unpackedPixels(out) };
}

/** Luma through `curve`, colour differences scaled with it and by `saturation`: hue stays. */
function curveRow(px: Int32Array, at: number, Y: Uint8Array, w: number, curve: Uint8Array, saturation: number): void {
  const s = Math.round(256 * saturation);
  for (let x = 0, i = at; x < w; x++, i++) {
    const p = px[i];
    const y = Y[x];
    const t = curve[y];
    const k = Math.imul(s, GAIN[y] * t + 128) >> 16; // saturation · t / y, 8 fractional bits
    const r = clamp8(t + (Math.imul((p & 255) - y, k) >> 8));
    const g = clamp8(t + (Math.imul(((p >>> 8) & 255) - y, k) >> 8));
    const b = clamp8(t + (Math.imul(((p >>> 16) & 255) - y, k) >> 8));
    px[i] = (p & 0xff000000) | (b << 16) | (g << 8) | r;
  }
}

/** 65536 / y, at most 3 · 65536 / 255 above the slope of a black pixel (dark noise stays calm). */
const GAIN = Int32Array.from({ length: 256 }, (_, y) => Math.round(65536 / Math.max(24, y)));
const clamp8 = (v: number): number => {
  const w = v & ~(v >> 31);
  return imin(w, 255);
};

/** Curve through points (x, y), linear in between, lightly smoothed. */
function curveThrough(...points: [number, number][]): Uint8Array {
  const lut = new Float32Array(256);
  for (let v = 0, k = 0; v < 256; v++) {
    while (k < points.length - 2 && v > points[k + 1][0]) k++;
    const [x0, y0] = points[k];
    const [x1, y1] = points[k + 1];
    lut[v] = clamp(y0 + ((y1 - y0) * (v - x0)) / (x1 - x0), 0, 255);
  }
  return Uint8Array.from(lut, (_, v) => {
    let s = 0;
    for (let d = -12; d <= 12; d++) s += lut[clamp(v + d, 0, 255)];
    return v === 0 ? lut[0] : v === 255 ? lut[255] : s / 25 + 0.5;
  });
}

/**
 * Brighter (增亮): the light is evened out for the most part and lifted until the paper glows, mid
 * tones come along, blacks stay. Nothing is bleached: the paper keeps its tint.
 */
export function brightenPage(p: SparsePage): RgbaImage {
  const { level } = p.model;
  const y = Math.max(1, lumaOf(...level));
  // a quarter of the lamp's tint stays: warm, not yellow
  const tint = paperTint(level).map((v, c) => 0.75 * v + (0.25 * level[c]) / y) as Rgb;
  const curve = curveThrough([0, 0], [70, 72], [150, 178], [225, 247], [255, 255]);
  return relit(p, { level: Math.min(248, 251 / Math.max(...tint)), tint, even: 0.85, curve, saturation: 1.08 });
}

/**
 * Exposure curve of a photo (see `asPhoto`): its bright areas become white, faded blacks black again, and
 * the darker it is the more the shadows are lifted; less so when its border tells how light it was printed.
 * `gain` = how much brighter its mid tones get.
 */
export function exposure(p: SparsePage): { tone: Uint8Array; gain: number } {
  const { luma, model } = p;
  const hist = new Uint32Array(256);
  let n = 0;
  for (let i = 0; i < luma.length; i++) if (!model.paper[i]) hist[luma[i]]++, n++;
  const at = (q: number): number => {
    let v = 0;
    for (let acc = hist[0]; acc < q * n && v < 255; ) acc += hist[++v];
    return v;
  };
  const known = !!model.photo?.light;
  const white = clamp(at(0.985), known ? 205 : 90, 250);
  const black = clamp(0.9 * (at(0.005) - 5), 0, Math.min(48, 0.3 * white));
  const mid = clamp(at(0.5), black + 8, Math.max(black + 8, Math.min(200, white - 4)));
  const gamma = clamp(Math.log(0.5) / Math.log((mid - black) / (white - black)), known ? 0.85 : 0.62, known ? 1 : 0.92);
  const tone = Uint8Array.from({ length: 256 }, (_, v) => {
    const top = v > white ? (5 * (v - white)) / (256 - white) : 0;
    return clamp(250 * Math.pow(clamp((v - black) / (white - black), 0, 1), gamma) + top, 0, 255) + 0.5;
  });
  const m = Math.max(30, mid);
  return { tone, gain: clamp(Math.max(tone[Math.floor(m)] / m, black ? 230 / (white - black) : 0), 1, 2.2) };
}

/** Black and white, or sepia: whatever is equally bright has the same colour. */
export function isMono({ mean, luma, model }: SparsePage): boolean {
  // per step of brightness: how many, red and blue without the luma, their squares
  const sum = Array.from({ length: 16 }, () => new Float64Array(5));
  let n = 0;
  for (let i = 0; i < luma.length; i++) {
    if (model.paper[i]) continue;
    const r = (mean[i] & 255) - luma[i];
    const b = ((mean[i] >>> 16) & 255) - luma[i];
    const s = sum[luma[i] >> 4];
    s[0]++;
    s[1] += r;
    s[2] += b;
    s[3] += r * r;
    s[4] += b * b;
    n++;
  }
  let own = 0;
  for (const [k, r, b, rr, bb] of sum) if (k) own += rr - (r * r) / k + bb - (b * b) / k;
  return own < 7 * 7 * n;
}

/** The image as a photograph: the light on its border is taken off if it has one, else nothing, and no cell in it is blank. */
export const asPhoto = (p: SparsePage): SparsePage => (p.model.photo ? p : sparsePage(p.img, photoModel(p.model, true)));

/**
 * Pictures worth keeping apart from the page (photos, filled boxes, title bars), as weights
 * 0 … 255 on the model grid: areas without paper at least 4 % of the page high and wide and mostly
 * filled — not thick strokes, tables or seals.
 */
export function largePictures(p: SparsePage): Uint8Array {
  const { gw, gh, paper } = p.model;
  const n = gw * gh;
  const mask = new Uint8Array(n);
  for (let i = 0; i < n; i++) mask[i] = paper[i] ? 0 : 1;
  const runs = connectedRuns(opening(mask, gw, gh, 2), gw, gh, false);
  const area = new Int32Array(runs.count + 1);
  const box = Array.from({ length: runs.count + 1 }, () => [gw, gh, 0, 0]);
  for (let y = 0; y < gh; y++) {
    for (let k = runs.start[y]; k < runs.start[y + 1]; k++) {
      const c = runs.component[k];
      const b = box[c];
      area[c] += runs.to[k] - runs.from[k];
      b[0] = Math.min(b[0], runs.from[k]);
      b[1] = Math.min(b[1], y);
      b[2] = Math.max(b[2], runs.to[k]);
      b[3] = Math.max(b[3], y + 1);
    }
  }
  const min = 0.04 * Math.max(gw, gh);
  const keep = box.map(([x0, y0, x1, y1], c) => x1 - x0 >= min && y1 - y0 >= min && area[c] >= 0.45 * (x1 - x0) * (y1 - y0));
  const out = new Uint8Array(n);
  for (let y = 0; y < gh; y++) {
    for (let k = runs.start[y]; k < runs.start[y + 1]; k++) if (keep[runs.component[k]]) out.fill(255, y * gw + runs.from[k], y * gw + runs.to[k]);
  }
  // holes (bright parts of a photo that passed for paper) belong to it: whatever is not connected
  // to the edge of the page
  const closed = maxRect(maxRect(out, gw, gh, 2, 2), gw, gh, 2, 2, true);
  const rest = connectedRuns(closed.map((v) => (v ? 0 : 1)), gw, gh, false);
  const open = new Uint8Array(rest.count + 1);
  for (let y = 0; y < gh; y++) {
    for (let k = rest.start[y]; k < rest.start[y + 1]; k++) if (y === 0 || y === gh - 1 || rest.from[k] === 0 || rest.to[k] === gw) open[rest.component[k]] = 1;
  }
  for (let y = 0; y < gh; y++) {
    for (let k = rest.start[y]; k < rest.start[y + 1]; k++) if (!open[rest.component[k]]) closed.fill(255, y * gw + rest.from[k], y * gw + rest.to[k]);
  }
  return closed;
}

/**
 * Print that the paper model took for pictures, as a mask of model cells: the big letters of a small
 * card or a headline, whose gaps are too narrow to pass for paper, and dense spots within small
 * characters. Letters are at most 7 % of the page high, do not fill their box and have gaps nearly as
 * bright as the paper; photos are larger, filled bars and logos have no gaps. And no picture is
 * smaller than a line of text.
 */
export function bigPrint(p: SparsePage): Uint8Array {
  const { gw, gh, paper } = p.model;
  const out = new Uint8Array(gw * gh);
  const runs = connectedRuns(paper.map((v) => (v ? 0 : 1)), gw, gh);
  if (!runs.count) return out;
  const area = new Int32Array(runs.count + 1);
  const light = new Int32Array(runs.count + 1);
  const box = Array.from({ length: runs.count + 1 }, () => [gw, gh, 0, 0]);
  const each = (fn: (c: number, y: number, from: number, to: number) => void): void => {
    for (let y = 0; y < gh; y++) for (let k = runs.start[y]; k < runs.start[y + 1]; k++) fn(runs.component[k], y, runs.from[k], runs.to[k]);
  };
  each((c, y, from, to) => {
    const b = box[c];
    b[0] = Math.min(b[0], from);
    b[1] = Math.min(b[1], y);
    b[2] = Math.max(b[2], to);
    b[3] = Math.max(b[3], y + 1);
    area[c] += to - from;
    for (let i = y * gw + from; i < y * gw + to; i++) if (p.luma[i] >= 225) light[c]++;
  });
  const high = 0.07 * Math.max(gw, gh);
  const tiny = 0.025 * Math.max(gw, gh);
  const print = box.map(([x0, y0, x1, y1], c) => {
    const [w, h] = [x1 - x0, y1 - y0];
    return Math.max(w, h) <= tiny || (Math.min(w, h) <= high && light[c] >= 0.1 * area[c] && area[c] <= 0.93 * w * h);
  });
  each((c, y, from, to) => print[c] && out.fill(1, y * gw + from, y * gw + to));
  return out;
}

function photoLuma(p: SparsePage): Uint8Array {
  const px = packedPixels(p.model.small.data);
  return Uint8Array.from(px, (c) => lumaOf(c & 255, (c >>> 8) & 255, (c >>> 16) & 255) + 0.5);
}

/** No shadows (去陰影): shading, shadows and the lamp's tint gone, everything else as photographed. */
export function shadowFreePage(p: SparsePage): RgbaImage {
  const tint = paperTint(p.model.level);
  const identity = Uint8Array.from({ length: 256 }, (_, v) => v);
  return relit(p, { level: Math.min(246, 252 / Math.max(...tint)), tint, even: 1, curve: identity, saturation: 1 });
}

/** From this level on nothing on the page counts as ink (paper noise and texture stay below it). */
const FAINTEST = 212;
/**
 * … where a lamp all but washes the paper out, noise and texture go with it, and so does the print:
 * what is left of it is much fainter, but can still be told. (Weight 0 … 1 by the light on the paper.)
 */
const FAINTEST_WASHED = 240;
const washed = (light: number): number => clamp((light - 226) / 18, 0, 1);
/** Ink of this darkness speaks for itself, coloured ink (pens, stamps, carbon copies) a little sooner. */
const PLAIN_INK = 90;
const PLAIN_COLOUR = 77;
/** Tint (see `SparsePage`) from which a cell's ink is coloured. */
const COLOURED = 14;
/** Side of the blocks (in cells) ink is looked at in. */
const BLOCK = 4;
/** Largest contrast (value as in `inkContrast`: × 6.5), except on paper that is all but washed out: × 9. */
const MOST = 176;
/** Darkness that stays as it is, by contrast value: paper noise, less where the paper is washed out. */
export const STILL = Uint8Array.from({ length: 256 }, (_, b) => Math.round(20 - 13 * clamp((b - MOST) / (255 - MOST), 0, 1)));
/** Contrast value that takes ink of this darkness to that of good print (as far as it goes). */
const RAISE = Uint8Array.from({ length: 256 }, (_, d) => {
  let b = 0;
  while (b < 255 && STILL[b] + ((d - STILL[b]) * (32 + b)) / 32 < 255 - 42) b++;
  return b;
});

/**
 * Local contrast for smart HD, per model cell: faint text (pencil, carbon copies, soft focus, thin
 * print, print under the glare of a lamp) is stretched until its darkest strokes are as dark as good
 * print. Value b: darkness beyond `STILL[b]` × (1 + b / 32).
 *
 * Not everything faint is text to be saved. Print shining through from the back, the pattern of a
 * certificate, watermarks, creases and the pale rules of notebooks are meant to be faint. Glare
 * gives itself away: it adds light, so the paper gets brighter while the step from paper to ink — in
 * the photo, before the page is evened out — stays what it is in the print around it.
 *
 * `pictures`: weight per cell of photos and filled areas; nothing happens there. `print`: cells of
 * big letters (`bigPrint`).
 */
export function inkContrast(p: SparsePage, pictures: Uint8Array, print: Uint8Array): Uint8Array {
  const { gw, gh, g, paper, cells } = p.model;
  const n = gw * gh;
  const boost = new Uint8Array(n);
  const ink = new Uint8Array(n).fill(255);
  for (let i = 0; i < n; i++) {
    if (!paper[i] && !print[i]) continue;
    const v = paper[i] ? p.darkest[i] : Math.min(255, (cells.darkest[i] * p.gain.g[i]) / 4096);
    if (v < FAINTEST + (FAINTEST_WASHED - FAINTEST) * washed(g[i])) ink[i] = v;
  }
  withoutRules(p, ink);
  const bw = Math.ceil(gw / BLOCK);
  const text = textBlocks(p, ink, bw, Math.ceil(gh / BLOCK));
  if (!text) return boost;
  const size = Math.max(gw, gh) / 90;
  const local = darkestNear(ink, text, bw, gw, gh, Math.max(2, Math.round(size * 0.6)));
  let any = false;
  // Smoothed as the share of the contrast that is left (1 / factor): faint ink beside good print
  // must not make the print bolder. Blank paper has no say.
  const left = new Float32Array(n);
  const say = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const raise = Math.min(RAISE[local[i] >> 8], MOST + (255 - MOST) * washed(g[i])) * (local[i] & 255);
    const share = local[i] ? 32 / (32 + raise / 255) : 1;
    if (share < 1) any = true;
    say[i] = local[i] ? 1 : 0.05;
    left[i] = say[i] * share;
  }
  if (!any) return boost;
  const sum = gaussFromBoxes(left, gw, gh, size * 0.5);
  const of = gaussFromBoxes(say, gw, gh, size * 0.5);
  for (let i = 0; i < n; i++) boost[i] = (32 * (of[i] / sum[i] - 1) * (255 - pictures[i])) / 255 + 0.5;
  return boost;
}

/** The darkest ink within `r` cells and how sure it is that it is text: darkness << 8 | weight of its block; 0 = none. */
function darkestNear(ink: Uint8Array, text: Uint8Array, bw: number, gw: number, gh: number, r: number): Uint16Array {
  const across = new Uint16Array(gw * gh);
  const out = new Uint16Array(gw * gh);
  for (let y = 0; y < gh; y++) {
    const o = Math.floor(y / BLOCK) * bw;
    for (let x = 0, i = y * gw; x < gw; x++, i++) {
      if (ink[i] === 255) continue;
      const v = ((255 - ink[i]) << 8) | text[o + ((x / BLOCK) | 0)];
      for (let j = i - Math.min(r, x), end = i + Math.min(r, gw - 1 - x); j <= end; j++) if (v > across[j]) across[j] = v;
    }
  }
  for (let y = 0; y < gh; y++) {
    for (let v = Math.max(0, y - r), end = Math.min(gh - 1, y + r); v <= end; v++) {
      for (let i = y * gw, j = v * gw, stop = i + gw; i < stop; i++, j++) if (across[i] > out[j]) out[j] = across[i];
    }
  }
  return out;
}

/** How sure it is, 0 … 255, that the ink of a block is text of the page (see `inkContrast`); null when there is none. */
function textBlocks(p: SparsePage, ink: Uint8Array, bw: number, bh: number): Uint8Array | null {
  const { gw, gh, g } = p.model;
  const n = bw * bh;
  const depth = new Uint8Array(n); // darkness of the darkest ink
  const bright = new Float32Array(n); // the paper there
  const tint = new Uint8Array(n);
  for (let y = 0, i = 0; y < gh; y++) {
    const o = Math.floor(y / BLOCK) * bw;
    for (let x = 0; x < gw; x++, i++) {
      if (ink[i] === 255) continue;
      const k = o + ((x / BLOCK) | 0);
      const d = 255 - ink[i];
      if (d > depth[k]) (depth[k] = d), (bright[k] = g[i]);
      if (p.tint[i] > tint[k]) tint[k] = p.tint[i];
    }
  }
  const hist = new Uint32Array(256);
  let inked = 0;
  for (const d of depth) if (d > 255 - FAINTEST) (hist[d]++, inked++);
  if (!inked) return null;
  // (on a page where hardly anything is plain ink, the darker third of it has to do)
  let plain = PLAIN_INK;
  let acc = 0;
  for (let d = PLAIN_INK; d < 256; d++) acc += hist[d];
  if (acc < 0.1 * inked) for (acc = 0, plain = 255; acc < 0.33 * inked && plain > 65; plain--) acc += hist[plain];

  // A line in grey or pencil is not equally dark everywhere: its blocks are judged by what they and
  // the ink like them make together, or part of the line would come out black and the rest grey.
  const { typical, company } = inkAround(depth, bw, bh);
  const beside = maxRect(depth, bw, bh, 6, 6);
  const sure = new Uint8Array(n);
  let some = false;
  for (let i = 0; i < n; i++) {
    if (company[i] < 4) continue; // (a crossing of two pale lines is no text)
    const enough = tint[i] >= COLOURED ? Math.min(plain, PLAIN_COLOUR) : beside[i] > 2 * depth[i] ? plain + 10 : plain;
    sure[i] = 255 * smoothstep(enough - 30, enough + 20, typical[i]) + 0.5;
    if (sure[i] >= 128) some = true;
  }
  if (!some) return null;

  // The step from paper to ink that such ink makes in the photo (where the paper is nearly as bright
  // as the photo can show, part of it is lost), carried on over the page (a little less with the
  // distance); fainter ink that still makes half of it is the same print under glare, and so is what
  // stands beside it. Where the paper is brighter than there, a camera shows bright tones closer
  // together: less will do.
  const reach = new Float32Array(n);
  const light = new Float32Array(n);
  for (let i = 0; i < n; i++) if (sure[i] >= 128) (reach[i] = typical[i] * bright[i]), (light[i] = bright[i]);
  const FAR = 0.995;
  const carry = (from: number, to: number): void => {
    if (FAR * reach[from] > reach[to]) (reach[to] = FAR * reach[from]), (light[to] = light[from]);
  };
  for (let y = 0, i = 0; y < bh; y++) for (let x = 0; x < bw; x++, i++) (x && carry(i - 1, i), y && carry(i - bw, i));
  for (let y = bh - 1, i = n - 1; y >= 0; y--) for (let x = bw - 1; x >= 0; x--, i--) (x < bw - 1 && carry(i + 1, i), y < bh - 1 && carry(i + bw, i));
  const glare = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    if (!depth[i] || sure[i] === 255) continue;
    const half = (0.5 - 0.3 * clamp((bright[i] - 235) / 15, 0, 1)) * clamp(light[i] / bright[i], 0.7, 1);
    glare[i] = 255 * smoothstep(0.85, 1.05, (typical[i] * bright[i]) / (half * reach[i])) + 0.5;
  }
  const around = maxRect(glare, bw, bh, 2, 2);
  return sure.map((v, i) => Math.max(v, around[i]));
}

/** Blocks (to each side) over which ink that is about equally dark is looked at together. */
const AROUND = 12;
/** Ink from this darkness on needs no second look: whatever it is taken together with is dark, too. */
const BLACK = 150;
/** Say of ink by the difference in darkness (64 × the difference of the logarithms). */
const ALIKE = Float32Array.from({ length: 48 }, (_, i) => Math.exp(-((i / 64 / 0.2) ** 2) / 2));
const LOG = Float32Array.from({ length: 256 }, (_, d) => 64 * Math.log(Math.max(1, d)));

/** Per block with ink: how dark ink like it is around it, and how many blocks with such ink are right beside it (with itself). */
function inkAround(depth: Uint8Array, bw: number, bh: number): { typical: Float32Array; company: Uint8Array } {
  const typical = Float32Array.from(depth);
  const company = new Uint8Array(bw * bh);
  const near = maxRect(depth, bw, bh, 2, 2);
  // the blocks that carry their line, not the rim of darker ones, row by row
  const xs: number[] = [];
  const ds: number[] = [];
  const start = new Int32Array(bh + 1);
  for (let y = 0, i = 0; y < bh; y++) {
    for (let x = 0; x < bw; x++, i++) if (depth[i] > 255 - FAINTEST && depth[i] >= 0.8 * near[i]) (xs.push(x), ds.push(depth[i]));
    start[y + 1] = xs.length;
  }
  const first = new Int32Array(bh);
  for (let y = 0, i = 0; y < bh; y++) {
    const y0 = Math.max(0, y - AROUND);
    const y1 = Math.min(bh - 1, y + AROUND);
    for (let v = y0; v <= y1; v++) first[v] = start[v];
    for (let x = 0; x < bw; x++, i++) {
      const d = depth[i];
      if (d <= 255 - FAINTEST) continue;
      for (let v = Math.max(0, y - 2); v <= Math.min(bh - 1, y + 2); v++) for (let u = Math.max(0, x - 2); u <= Math.min(bw - 1, x + 2); u++) if (depth[v * bw + u] >= 0.6 * d) company[i]++;
      if (d >= BLACK) continue;
      const own = LOG[d];
      let sum = 0;
      let of = 0;
      for (let v = y0; v <= y1; v++) {
        let k = first[v];
        while (k < start[v + 1] && xs[k] < x - AROUND) k++;
        first[v] = k;
        for (; k < start[v + 1] && xs[k] <= x + AROUND; k++) {
          const unlike = Math.abs(LOG[ds[k]] - own);
          if (unlike >= ALIKE.length) continue;
          const say = ALIKE[unlike | 0];
          sum += say * ds[k];
          of += say;
        }
      }
      if (of > 0) typical[i] = sum / of;
    }
  }
  return { typical, company };
}

/** Takes the long lines out of an ink map (255 = none): rules of notebooks, forms and tables, bars. */
function withoutRules(p: SparsePage, ink: Uint8Array): void {
  const { gw, gh } = p.model;
  const dark = ink.map((v) => (v === 255 ? 0 : Math.max(255 - v, 255 - FAINTEST)));
  for (const rule of findRules(dark, gw, gh, { level: 255 - FAINTEST, strip: ruleStrip(Math.max(gw, gh)), maxThick: 6 })) {
    const [along, across, breadth] = rule.horizontal ? [1, gw, gh] : [gw, 1, gw];
    const half = Math.ceil(rule.thick / 2);
    // On this grid a row of small or soft print looks like a line, too. But all along a line there is
    // the same amount of ink; a thin one that writing crosses is at least equally dark.
    const depth: number[] = [];
    const amount: number[] = [];
    for (let t = rule.from; t <= rule.to; t++) {
      const c = clamp(Math.round(ruleAt(rule, t)), 0, breadth - 1);
      let sum = 0;
      for (let v = Math.max(0, c - half - 1); v <= Math.min(breadth - 1, c + half + 1); v++) sum += Math.max(0, 250 - p.luma[v * across + t * along]);
      depth.push(dark[c * across + t * along]);
      amount.push(sum);
    }
    if (alike(amount, 0.3, 8) < 0.85 && (rule.thick > 2 || alike(depth, 0, 30) < 0.65)) continue;
    for (let t = rule.from; t <= rule.to; t++) {
      const c = Math.round(ruleAt(rule, t));
      for (let v = Math.max(0, c - half); v <= Math.min(breadth - 1, c + half); v++) ink[v * across + t * along] = 255;
    }
  }
}

/** Share of the values within ± (`part` × median + `off`) of their median. */
function alike(values: readonly number[], part: number, off: number): number {
  const middle = [...values].sort((a, b) => a - b)[values.length >> 1];
  let n = 0;
  for (const v of values) if (Math.abs(v - middle) <= part * middle + off) n++;
  return n / values.length;
}

/**
 * Steepness of the page's edges: median over strong edges of (largest step between neighbours) /
 * (range over 9 pixels). ≈ 0.45–0.7 in focus, below 0.35 when soft; NaN without edges. Reads every
 * 8th row and column of cells with ink.
 */
export function edgeSteepness(p: SparsePage): number {
  const { width: W, height: H, data } = p.img;
  const { gw, gh, cells } = p.model;
  const px = packedPixels(data);
  const hist = new Uint32Array(101);
  let count = 0;
  const run = (at: number, step: number, from: number, to: number): void => {
    let lo = 255;
    let hi = 0;
    let steep = 0;
    let prev = (px[at + from * step] >>> 8) & 255;
    for (let k = from; k < to; k++) {
      const v = (px[at + k * step] >>> 8) & 255;
      if (v < lo) lo = v;
      if (v > hi) hi = v;
      const d = Math.abs(v - prev);
      if (d > steep) steep = d;
      prev = v;
    }
    if (hi - lo < 60) return;
    hist[Math.round((100 * steep) / (hi - lo))]++;
    count++;
  };
  for (let cy = 1; cy < gh - 1; cy += 2) {
    for (let cx = 1; cx < gw - 1; cx++) {
      const i = cy * gw + cx;
      if (p.darkest[i] >= 170 || p.darkest[i] === 0) continue;
      const x = (cells.colEnd[cx - 1] + cells.colEnd[cx]) >> 1;
      const y = (cells.rowEnd[cy - 1] + cells.rowEnd[cy]) >> 1;
      if (x >= 4 && x < W - 5) run(y * W, 1, x - 4, x + 5);
      if (y >= 4 && y < H - 5) run(x, W, y - 4, y + 5);
    }
  }
  if (count < 40) return NaN;
  let acc = 0;
  for (let v = 0; v <= 100; v++) if ((acc += hist[v]) >= count / 2) return v / 100;
  return NaN;
}

/** Light and dark swapped at constant hue: red stays red (packed pixels, alpha kept). */
export function flipLuma(img: RgbaImage): RgbaImage {
  const src = packedPixels(img.data);
  const out = new Int32Array(src.length);
  for (let i = 0; i < src.length; i++) {
    const p = src[i];
    const r = p & 255;
    const g = (p >>> 8) & 255;
    const b = (p >>> 16) & 255;
    const k = 255 - 2 * ((77 * r + 150 * g + 29 * b + 128) >> 8);
    out[i] = (p & 0xff000000) | (clamp8(b + k) << 16) | (clamp8(g + k) << 8) | clamp8(r + k);
  }
  return { width: img.width, height: img.height, data: unpackedPixels(out) };
}

/** A photographic negative. */
export function negative(img: RgbaImage): RgbaImage {
  const src = packedPixels(img.data);
  const out = new Int32Array(src.length);
  for (let i = 0; i < src.length; i++) out[i] = src[i] ^ 0x00ffffff;
  return { width: img.width, height: img.height, data: unpackedPixels(out) };
}

/** Mostly dark (blackboard, blueprint, a screen in dark mode)? */
export function isDark(p: SparsePage): boolean {
  const Y = photoLuma(p);
  let dark = 0;
  for (let i = 0; i < Y.length; i++) if (Y[i] < 110) dark++;
  return dark >= 0.7 * Y.length;
}
