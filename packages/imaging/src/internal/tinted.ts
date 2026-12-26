/**
 * Printed tints in the looks: the shaded head of a table, every other row, a coloured box. To a tone
 * curve that turns paper white a tint is either faint ink, and goes, here more and there less, or a
 * picture, and the text on it stays as pale as in the photo. Here a tint is what it is, coloured
 * paper: the page is divided by it, what stands on it comes out as it does on white, and then it is
 * printed again, in one even colour from edge to edge.
 */
import type { Rgb, RgbaImage } from "../types.ts";
import { type Fills, fillsOf, SOLID_AREA, TINT } from "./fills.ts";
import { dilatePacked } from "./morph.ts";
import type { PaperModel } from "./paper.ts";
import { downscaleWithCells, packedPixels, unpackedPixels } from "./resample.ts";
import { type SparsePage, sparsePage } from "./sparse.ts";
import { lumaOf } from "./util.ts";

export interface TintedPage {
  /** What is printed as an area. */
  fills: Fills;
  /** The page as if its tints were white paper; coloured bars and pictures are no paper at all. */
  page: SparsePage;
  /** Cells of its model in such bars and pictures: no letters of a headline, however light their gaps are. */
  solid: Uint8Array;
  /** Prints the tints on `out`, what a look has made of `page` (in place); `tone` = the look of a colour. */
  print(out: RgbaImage, tone: (rgb: Rgb) => Rgb): RgbaImage;
}

/** Lighter than the tint by this much is no grain: white lines and boxes on it stay white. */
const LIGHTER = 14;
/** Blur of an edge in pixels of the planes: the paper beside a tint has a little of its colour. */
const EDGE = 2;
/** A tint reflects less than this of a colour (of 255): what a photo still has of it is noise, and the ink goes by the other two. */
const WEAK = 64;
/** Solid areas darker than this may be black print as well. */
const BLACK = 80;

/** (Held weakly: a page has as many pixels as the photo.) */
const known = new WeakMap<PaperModel, WeakRef<TintedPage> | null>();

/** Null when nothing on the page is printed as an area. */
export function tintedPage(p: SparsePage): TintedPage | null {
  const before = known.get(p.model);
  const kept = before === null ? null : before?.deref();
  if (kept !== undefined) return kept;
  const fills = fillsOf(p.img);
  const t = fills || p.model.tints ? overTints(p, fills ?? NONE) : null;
  known.set(p.model, t && new WeakRef(t));
  return t;
}

const NONE: Fills = { w: 0, h: 0, ground: new Int32Array(0), least: new Int32Array(0), coloured: [], kind: new Uint8Array(0), tints: new Int32Array(0), bars: new Int32Array(0), tint: new Uint8Array(0) };

/** Sets the cells of a model (gw × gh) that have a pixel of the wanted kind to `value`. */
export function markCells(cells: Uint8Array, { gw, gh }: { gw: number; gh: number }, { w, h, kind, ground }: Fills, wanted: (kind: number, ground: number) => boolean, value: number): void {
  const xs = Int32Array.from({ length: w }, (_, x) => Math.min(gw - 1, Math.floor(((x + 0.5) * gw) / w)));
  for (let y = 0, i = 0; y < h; y++) {
    const row = Math.min(gh - 1, Math.floor(((y + 0.5) * gh) / h)) * gw;
    for (let x = 0; x < w; x++, i++) if (wanted(kind[i], ground[i])) cells[row + xs[x]] = value;
  }
}

function overTints(p: SparsePage, fills: Fills): TintedPage {
  const { gw, gh, tints } = p.model;
  // (what the model of the paper took for a tint may have been the pattern of a banknote around a word)
  const paper = tints ? p.model.paper.map((v, i) => v | tints[i]) : p.model.paper.slice();
  const solid = new Uint8Array(gw * gh);
  // (a cell with a bit of both is no paper)
  markCells(paper, p.model, fills, (kind) => kind === TINT, 1);
  markCells(paper, p.model, fills, (kind) => kind >= SOLID_AREA, 0);
  markCells(solid, p.model, fills, (kind, ground) => kind >= SOLID_AREA && lumaOf(ground) >= BLACK, 1);
  const img = withoutTints(p.img, fills);
  const { image: small, cells } = img === p.img ? { image: p.model.small, cells: p.model.cells } : downscaleWithCells(img, Math.max(gw, gh));
  return { fills, page: sparsePage(img, { ...p.model, paper, small, cells }), solid, print: (out, tone) => printTints(p, fills, out, tone) };
}

/** The photo divided by its tints. */
function withoutTints(img: RgbaImage, { w, h, kind, tint, tints }: Fills): RgbaImage {
  if (!tints.length) return img;
  // Up to the end of the blur of their edges: what is divided too much is white, what is not would be a line.
  const colour = new Int32Array(w * h).fill(-1);
  for (let i = 0; i < colour.length; i++) if (kind[i] === TINT) colour[i] = tints[tint[i]];
  const wide = dilatePacked(colour, w, h, EDGE, true);
  for (let i = 0; i < colour.length; i++) if (kind[i] === 0) colour[i] = wide[i];
  const { width: W, height: H } = img;
  const out = packedPixels(img.data).slice();
  const at = Int32Array.from({ length: w + 1 }, (_, x) => Math.ceil((x * W) / w - 0.5));
  const lut = new Uint8Array(768);
  const say = new Int32Array(3);
  let now = -1;
  let all = 0;
  for (let y = 0; y < H; y++) {
    const row = Math.min(h - 1, Math.floor(((y + 0.5) * h) / H)) * w;
    for (let x = 0; x < w; ) {
      const c = colour[row + x];
      let e = x + 1;
      while (e < w && colour[row + e] === c) e++;
      if (c !== -1) {
        if (c !== now) {
          now = c;
          all = 0;
          for (let k = 0; k < 3; k++) {
            const own = (c >>> (8 * k)) & 255;
            const over = 255 / Math.max(1, own);
            for (let v = 0; v < 256; v++) lut[256 * k + v] = Math.min(255, v * over + 0.5);
            all += say[k] = Math.min(256, own * (256 / WEAK));
          }
        }
        for (let i = y * W + at[x], end = y * W + at[e]; i < end; i++) {
          const q = out[i];
          let r = lut[q & 255];
          let g = lut[256 + ((q >>> 8) & 255)];
          let b = lut[512 + ((q >>> 16) & 255)];
          if (all < 768) {
            const m = Math.round((r * say[0] + g * say[1] + b * say[2]) / all);
            r = m + (((r - m) * say[0]) >> 8);
            g = m + (((g - m) * say[1]) >> 8);
            b = m + (((b - m) * say[2]) >> 8);
          }
          out[i] = (q & 0xff000000) | (b << 16) | (g << 8) | r;
        }
      }
      x = e;
    }
  }
  return { width: W, height: H, data: unpackedPixels(out) };
}

function printTints(p: SparsePage, { w, h, kind, tint, tints }: Fills, out: RgbaImage, tone: (rgb: Rgb) => Rgb): RgbaImage {
  if (!tints.length) return out;
  const { width: W, height: H } = out;
  const px = packedPixels(out.data);
  const src = packedPixels(p.img.data);
  const { gain } = p;
  // Per tint: its colour in the look, how light it is on the page, and what counts as white on it.
  const look = Array.from(tints, (c) => tone([c & 255, (c >>> 8) & 255, (c >>> 16) & 255]));
  const luma = Array.from(tints, lumaOf);
  // Where the tints of a row of the plane begin and end.
  const from = new Int32Array(h).fill(w);
  const to = new Int32Array(h);
  for (let y = 0, i = 0; y < h; y++) {
    for (let x = 0; x < w; x++, i++) {
      if (kind[i] !== TINT) continue;
      if (x < from[y]) from[y] = x;
      to[y] = x + 1;
    }
  }
  const x0 = new Int32Array(W);
  const fx = new Float32Array(W);
  const cx = new Int32Array(W);
  for (let x = 0; x < W; x++) {
    const u = Math.max(0, ((x + 0.5) * w) / W - 0.5);
    x0[x] = Math.min(w - 1, Math.floor(u));
    fx[x] = Math.min(1, u - x0[x]);
    cx[x] = Math.min(gain.gw - 1, Math.floor(((x + 0.5) * gain.gw) / W));
  }
  // The colours of two rows of the plane, one row in between them.
  const lines = [0, 1, 2].map(() => new Float32Array(w + 1));
  const light = new Float32Array(w + 1);
  for (let y = 0; y < H; y++) {
    const v = Math.max(0, ((y + 0.5) * h) / H - 0.5);
    const j = Math.min(h - 1, Math.floor(v));
    const k = Math.min(h - 1, j + 1);
    const f = Math.min(1, v - j);
    const a = Math.min(from[j], from[k]);
    const b = Math.max(to[j], to[k]);
    if (a >= b) continue;
    const lo = Math.max(0, a - 1);
    const hi = Math.min(w, b + 1);
    for (let u = lo; u < hi; u++) {
      const s = kind[j * w + u] === TINT ? tint[j * w + u] : -1;
      const t = kind[k * w + u] === TINT ? tint[k * w + u] : -1;
      for (let c = 0; c < 3; c++) lines[c][u] = (s < 0 ? 1 - f : ((1 - f) * look[s][c]) / 255) + (t < 0 ? f : (f * look[t][c]) / 255);
      light[u] = s < 0 && t < 0 ? 255 : Math.min(s < 0 ? 255 : luma[s], t < 0 ? 255 : luma[t]);
    }
    if (hi === w) for (const l of [...lines, light]) l[w] = l[w - 1];
    else for (const l of [...lines, light]) l[hi] = l === light ? 255 : 1;
    const row = Math.min(gain.gh - 1, Math.floor(((y + 0.5) * gain.gh) / H)) * gain.gw;
    const [R, G, B] = lines;
    for (let x = Math.max(0, Math.floor((lo * W) / w)), end = Math.min(W, Math.ceil((hi * W) / w)); x < end; x++) {
      const u = x0[x];
      if (u < lo || u >= hi) continue;
      const t = fx[x];
      let r = R[u] + (R[u + 1] - R[u]) * t;
      let g = G[u] + (G[u + 1] - G[u]) * t;
      let b = B[u] + (B[u + 1] - B[u]) * t;
      if (r + g + b >= 2.9999) continue;
      const i = y * W + x;
      const q = px[i];
      if ((q & 0xff) + ((q >>> 8) & 0xff) + ((q >>> 16) & 0xff) > 740) {
        const s = src[i];
        const c = row + cx[x];
        const own = light[u] < 255 ? light[u] : light[u + 1];
        const over = (0.299 * (s & 255) * gain.r[c] + 0.587 * ((s >>> 8) & 255) * gain.g[c] + 0.114 * ((s >>> 16) & 255) * gain.b[c]) / 4096 - own - LIGHTER;
        if (over > 0) {
          const share = Math.min(1, over / Math.max(4, 240 - own - LIGHTER));
          r += (1 - r) * share;
          g += (1 - g) * share;
          b += (1 - b) * share;
        }
      }
      px[i] = (q & 0xff000000) | (((q >>> 16) & 255) * b + 0.5) << 16 | (((q >>> 8) & 255) * g + 0.5) << 8 | ((q & 255) * r + 0.5);
    }
  }
  return out;
}
