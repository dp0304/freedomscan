/**
 * Signs that a picture of a document was changed after it was taken (PS 檢測). Editing leaves
 * traces that the eye doesn't see, and several kinds are looked for, each with its own reason:
 *
 *  - "compression": a JPEG rounds every 8×8 block in the same way; what was pasted or drawn later
 *    doesn't fit in (internal/lattice.ts), lacks the ripples it leaves around print, or was rounded
 *    once while everything else was rounded twice (internal/twice.ts). The strongest sign.
 *  - "copied": the same grain or the very same print at two places (internal/copies.ts). Only in
 *    photos: a computer draws the same digit in exactly the same way every time.
 *  - "painted": an area without any grain in a picture that has it everywhere else.
 *  - "text": writing that is blacker and sharper than all other print on the page: typed in later.
 *    Only in photos too: around a photo on a screen all writing is sharper than in it.
 *
 * These are hints and no proof, and finding nothing proves nothing: saving a picture once more with
 * stronger compression, taking a photo of a print or resizing it wipes most traces out.
 */
import { detectDocument } from "./detect.ts";
import { detectLines, type LineDetection } from "./dewarp.ts";
import { labelComponents } from "./internal/components.ts";
import { type CopiedPiece, findCopiedPrint, findCopies } from "./internal/copies.ts";
import { type Grain, grainOf } from "./internal/dct.ts";
import { type FileTraces, readTraces } from "./internal/filetraces.ts";
import { agreement, exactLuma, findLattice, type Lattice, placeOf } from "./internal/lattice.ts";
import { native } from "./internal/native.ts";
import { luma8, normalizeToPaper, paperOf } from "./internal/paper.ts";
import { fastDownscale } from "./internal/resample.ts";
import { CUT, CUT_COLOUR, largestSum, LEFT_OUT, OPEN, savedTwice } from "./internal/twice.ts";
import { assertImage, clamp, imax, imin } from "./internal/util.ts";
import { detectMoire } from "./moire.ts";
import type { Rect, RgbaImage } from "./types.ts";
import { warpPerspective } from "./warp.ts";

export type TamperReason = "compression" | "copied" | "painted" | "text";

export interface TamperRegion {
  box: Rect;
  reasons: TamperReason[];
  /** How strong the signs are, 0…1. */
  score: number;
  /** For "copied": the place with the same content. Which of the two came first is not known. */
  twin?: Rect;
}

export type TamperNote =
  /** The file names a program for editing pictures (`detail`). Cropping leaves this too. */
  | { code: "editor"; detail: string }
  /** The file was changed some time after the photo was taken (`detail`: when). */
  | { code: "changed_later"; detail: string }
  /** The picture was saved more than once. Every chat app does this. */
  | { code: "resaved" }
  /** So strongly compressed that changes made before would hardly show. */
  | { code: "traces_lost" };

export interface TamperReport {
  /** "none": no signs; "look_closer": something is unusual; "likely_edited": strong signs. */
  level: "none" | "look_closer" | "likely_edited";
  /** Places to look at, strongest first. */
  regions: TamperRegion[];
  notes: TamperNote[];
  /** Strength of the signs over the picture (0…255), one value per 8×8 pixels, for an overlay. */
  map: { width: number; height: number; data: Uint8Array };
}

export interface TamperOptions {
  /** The file as it came (JPEG or PNG), for what it says about itself. */
  fileBytes?: Uint8Array;
}

const EDITORS =
  /photoshop|lightroom|illustrator|indesign|gimp|affinity|pixelmator|paint\.net|corel|krita|inkscape|snapseed|picsart|photopea|pixlr|canva|figma|fotor|facetune|vsco|meitu|美图|美圖|xingtu|醒图|醒圖|beautycam|美颜|photoroom|remini|lightx|polarr|acorn|photoscape|acrobat|foxit|photodirector|befunky/i;

/** A sign at a place, in pixels, before they are put together. */
interface Sign {
  box: Rect;
  reason: TamperReason;
  score: number;
  twin?: Rect;
}

export function inspectTampering(img: RgbaImage, opts: TamperOptions = {}): TamperReport {
  assertImage(img, "inspectTampering");
  const file = opts.fileBytes ? readTraces(opts.fileBytes) : null;
  const first = file?.steps ?? null;
  const { regions, map, twice, steps } = native()?.traces(img, first) ?? tracesIn(img, first);
  const notes = file ? fileNotes(file) : [];
  if (twice || (steps && first && [1, 8, 9].some((k, i) => steps[i] > first[k] + 1))) notes.push({ code: "resaved" });
  if (steps && steps[0] + steps[1] >= 12) notes.push({ code: "traces_lost" });
  const best = regions[0]?.score ?? 0;
  const level = best >= 0.8 ? "likely_edited" : best > 0 || notes.some((n) => n.code === "editor") ? "look_closer" : "none";
  return { level, regions, notes, map };
}

/** @internal What the pixels tell. */
export interface Traces {
  regions: TamperRegion[];
  map: TamperReport["map"];
  /** Saved as a JPEG twice. */
  twice: boolean;
  /** The steps of coefficients 1, 8 and 9 seen in the pixels (0: too fine to tell); null if none are. */
  steps: readonly number[] | null;
}

/** `first`: the steps in the file, if it is a JPEG. */
function tracesIn(img: RgbaImage, first: readonly number[] | null): Traces {
  const w = img.width;
  const h = img.height;
  const cols = Math.ceil(w / 8);
  const rows = Math.ceil(h / 8);
  const map = { width: cols, height: rows, data: new Uint8Array(cols * rows) };
  const Y = exactLuma(img.data, w * h);
  const grain = grainOf(luma8(img.data, w * h), w, h);
  const signs: Sign[] = [];

  const lattice = findLattice(Y, w, h);
  if (lattice) signs.push(...strangers(Y, img, lattice, map));
  const last = first ? placeOf(Y, w, h, first) : null;
  const between = last ? changedBetween(Y, img, last, map) : null;
  if (between) signs.push(...between.signs);
  const lines = detectLines(fastDownscale(img, 1000).image, 1000);
  signs.push(...tooClean(Y, w, h, lines, map));
  if (!isDrawn(img)) {
    const byGrain = grain.level >= 0.8 ? painted(Y, w, h, grain) : [];
    const copies: CopiedPiece[] = findCopiedPrint(Y, w, h);
    if (grain.level >= 0.8) copies.push(...findCopies(Y, w, h, grain));
    for (const c of copies) {
      const score = clamp(0.5 + c.blocks / 80, 0, 0.92);
      byGrain.push({ box: c.a, reason: "copied", score, twin: c.b }, { box: c.b, reason: "copied", score, twin: c.a });
    }
    const written = addedText(img, lines);
    for (const s of byGrain.length && !ofScreen(img) ? [...byGrain, ...written] : written) {
      signs.push(s);
      mark(map, s.box, 255 * s.score);
    }
  }
  return { regions: joined(signs), map, twice: between?.twice ?? false, steps: lattice && [1, 8, 9].map((k) => lattice.steps[k]) };
}

/**
 * A photo of a screen: its pixels make a pattern that repeats itself and hides the real grain. Only
 * the page is asked, because the wood of a table is a pattern too.
 */
function ofScreen(img: RgbaImage): boolean {
  const page = detectDocument(img, { whole: true });
  return detectMoire(page && !page.whole ? warpPerspective(img, page.quad) : img) >= 0.5;
}

function mark(map: TamperReport["map"], b: Rect, v: number): void {
  for (let y = imax(0, b.y >> 3); y < imin(map.height, Math.ceil((b.y + b.height) / 8)); y++) {
    for (let x = imax(0, b.x >> 3); x < imin(map.width, Math.ceil((b.x + b.width) / 8)); x++) {
      const i = y * map.width + x;
      if (map.data[i] < v) map.data[i] = v;
    }
  }
}

/** Groups of cells: at least `least` of them, close together. Boxes in cells. */
function groups(hot: Uint8Array, cols: number, rows: number, least: number): { x: number; y: number; w: number; h: number; n: number }[] {
  // cells with company, joined over gaps of one
  const near = new Uint8Array(cols * rows);
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) {
      if (!hot[y * cols + x]) continue;
      let n = 0;
      for (let v = imax(0, y - 1); v <= imin(rows - 1, y + 1); v++) for (let u = imax(0, x - 1); u <= imin(cols - 1, x + 1); u++) n += hot[v * cols + u];
      if (n < 3) continue;
      for (let v = imax(0, y - 1); v <= imin(rows - 1, y + 1); v++) for (let u = imax(0, x - 1); u <= imin(cols - 1, x + 1); u++) near[v * cols + u] = 1;
    }
  }
  const parts = labelComponents(near, cols, rows, true);
  const count = new Int32Array(parts.count + 1);
  const box = Array.from({ length: parts.count + 1 }, () => [cols, rows, -1, -1]);
  for (let y = 0, i = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++, i++) {
      const l = parts.labels[i];
      if (!l || !hot[i]) continue;
      count[l]++;
      const b = box[l];
      b[0] = imin(b[0], x);
      b[1] = imin(b[1], y);
      b[2] = imax(b[2], x);
      b[3] = imax(b[3], y);
    }
  }
  const out = [];
  for (let l = 1; l <= parts.count; l++) {
    const [x, y, u, v] = box[l];
    if (count[l] >= least && count[l] >= 0.25 * (u - x + 1) * (v - y + 1)) out.push({ x, y, w: u - x + 1, h: v - y + 1, n: count[l] });
  }
  return out;
}

/**
 * Made by a computer (a screenshot, a rendered page), or cleaned to white: a good part of the blocks
 * is exactly one of two colours. In photos next to none are, whatever they show.
 */
function isDrawn(img: RgbaImage): boolean {
  const { width: w, height: h } = img;
  const px = new Int32Array(img.data.buffer, img.data.byteOffset, w * h);
  const often = new Map<number, number>();
  const cols = w >> 3;
  const rows = h >> 3;
  for (let r = 0; r < rows; r++) {
    next: for (let c = 0; c < cols; c++) {
      const from = 8 * (r * w + c);
      const v = px[from];
      for (let i = from, y = 0; y < 8; y++, i += w) for (let x = 0; x < 8; x++) if (px[i + x] !== v) continue next;
      often.set(v, (often.get(v) ?? 0) + 1);
    }
  }
  const [a = 0, b = 0] = [...often.values()].sort((p, q) => q - p);
  return a + b > 0.13 * cols * rows;
}

/**
 * Places that were rounded only once in a picture that was saved as a JPEG twice: changed in
 * between, as when a photo is opened in an editor and saved again. This shows if the second saving
 * was about as fine as the first or finer; a coarser one wipes it out.
 */
function changedBetween(Y: Float32Array, img: RgbaImage, last: { x: number; y: number; steps: Float64Array }, map: TamperReport["map"]): { signs: Sign[]; twice: boolean } {
  const { width: w, height: h, data } = img;
  const cols = (w - last.x) >> 3;
  const rows = (h - last.y) >> 3;
  const kind = new Uint8Array(cols * rows);
  for (let i = 0, r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++, i++) {
      const from = 4 * ((last.y + 8 * r) * w + last.x + 8 * c);
      let cut = false;
      for (let y = 0; y < 8 && !cut; y++) {
        for (let p = from + 4 * y * w, e = p + 32; p < e; p += 4) {
          if (data[p] > 252 || data[p] < 3 || data[p + 1] > 252 || data[p + 1] < 3 || data[p + 2] > 252 || data[p + 2] < 3) {
            cut = true;
            break;
          }
        }
      }
      if (!cut) {
        kind[i] = OPEN;
        continue;
      }
      let lost = false;
      let colour = 0;
      for (let y = 0; y < 8; y++) {
        for (let p = from + 4 * y * w, e = p + 32; p < e; p += 4) {
          const hi = Math.max(data[p], data[p + 1], data[p + 2]);
          const lo = Math.min(data[p], data[p + 1], data[p + 2]);
          if (hi - lo > colour) colour = hi - lo;
          // white and black only lose their ripples; what a cut off colour was before is not known
          if (hi > 252 ? lo < 200 : lo < 3 && hi > 60) lost = true;
        }
      }
      kind[i] = lost ? LEFT_OUT : colour > 24 ? CUT_COLOUR : CUT;
    }
  }
  // (colour is stored at half the resolution and runs over into the blocks around)
  const lost = kind.slice();
  for (let i = 0, r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++, i++) {
      if (lost[i] < CUT) continue;
      for (let v = imax(0, r - 2); v <= imin(rows - 1, r + 2); v++) for (let u = imax(0, c - 2); u <= imin(cols - 1, c + 2); u++) if (!lost[v * cols + u]) kind[i] = LEFT_OUT;
    }
  }
  const { score, once } = savedTwice(Y, w, h, last.x, last.y, last.steps, kind);
  const odd = new Float32Array(score.length);
  let telling = 0;
  let all = 0;
  for (let i = 0; i < odd.length; i++) {
    // (every block has its price, so that a patch keeps to where the signs are)
    odd[i] = once[i] < 0 ? -score[i] - 0.4 : -0.02;
    if (once[i] >= 0) continue;
    telling++;
    all += score[i];
  }
  const signs: Sign[] = [];
  for (let turn = 0; turn < 6 && telling >= 150; turn++) {
    const p = largestSum(odd, cols, rows, 40);
    if (p.sum < 40) break;
    let n = 0;
    let sum = 0;
    let usual = 0;
    for (let y = p.y; y < p.y + p.h; y++) {
      for (let i = y * cols + p.x, e = i + p.w; i < e; i++) {
        if (once[i] < 0) {
          n++;
          sum += score[i];
          usual += once[i];
        }
        odd[i] = -1;
      }
    }
    // chance adds up over large areas, but not to what blocks rounded once are really like
    if (p.h < 2 || n < 8 || usual > -0.4 * n || sum < 3.2 * usual || sum > (p.sum > 1000 ? 0.6 : 0.8) * usual) continue;
    const box = { x: last.x + 8 * p.x, y: last.y + 8 * p.y, width: 8 * p.w, height: 8 * p.h };
    signs.push({ box, reason: "compression", score: clamp(0.5 + p.sum / 400, 0, 0.95) });
  }
  if (!signs.length) return { signs, twice: telling >= 300 && all > telling };
  // In a picture that was only saved twice the rule holds everywhere alike. Where it comes and goes,
  // the picture was worked on as a whole (shadows evened out, say), and no single place stands out
  const SIDE = 12;
  const tiles: number[] = [];
  for (let r = 0; r < rows; r += SIDE) {
    for (let c = 0; c < cols; c += SIDE) {
      let n = 0;
      let sum = 0;
      let usual = 0;
      for (let y = r; y < imin(rows, r + SIDE); y++) {
        for (let i = y * cols + c, e = y * cols + imin(cols, c + SIDE); i < e; i++) {
          if (once[i] >= 0 || odd[i] === -1) continue;
          n++;
          sum += score[i];
          usual -= once[i];
        }
      }
      if (n >= 40) tiles.push(sum / usual);
    }
  }
  tiles.sort((a, b) => a - b);
  if (tiles.length >= 40 && tiles[Math.floor(tiles.length / 20)] < 0.42 * tiles[tiles.length >> 1]) return { signs: [], twice: false };
  for (const s of signs) mark(map, s.box, 255 * s.score);
  return { signs, twice: telling >= 300 && all > telling };
}

/** Blocks that were not there when the picture was saved as a JPEG. */
function strangers(Y: Float32Array, img: RgbaImage, lattice: Lattice, map: TamperReport["map"]): Sign[] {
  const { cols, rows, score } = agreement(Y, img.data, img.width, img.height, lattice);
  const hot = new Uint8Array(cols * rows);
  let n = 0;
  for (let i = 0; i < hot.length; i++) if (score[i] < -2) n += hot[i] = 1;
  if (n > 0.4 * hot.length) return []; // (put together from several pictures: no "rest" to compare with)
  const out: Sign[] = [];
  for (const g of groups(hot, cols, rows, 7)) {
    // among chance hits all over the picture a group has to be larger to mean something
    const usual = (n - g.n) / hot.length;
    const strength = clamp((g.n - 5) / 14, 0.1, 0.95) * clamp(1.2 - 40 * usual, 0.3, 1);
    const box = { x: lattice.x + 8 * g.x, y: lattice.y + 8 * g.y, width: 8 * g.w, height: 8 * g.h };
    out.push({ box, reason: "compression", score: strength });
    for (let y = g.y; y < g.y + g.h; y++) for (let x = g.x; x < g.x + g.w; x++) if (hot[y * cols + x]) mark(map, { x: lattice.x + 8 * x, y: lattice.y + 8 * y, width: 8, height: 8 }, 255 * strength);
  }
  return out;
}

/**
 * Print on white paper without the ripples that saving as JPEG leaves around all the other print.
 * (On pure white the values are cut off at 255, so the lattice above can't be used there.) Judged
 * on short stretches of the text lines; straight edges of tables and codes have few ripples anyway.
 */
function tooClean(Y: Float32Array, w: number, h: number, lines: LineDetection, map: TamperReport["map"]): Sign[] {
  const cols = w >> 3;
  const rows = h >> 3;
  const ripple = new Float32Array(cols * rows).fill(-1);
  const print = new Uint8Array(cols * rows);
  const some: number[] = [];
  for (let r = 1; r < rows - 1; r++) {
    for (let c = 1; c < cols - 1; c++) {
      let edge = 0;
      let white = 0;
      let sum = 0;
      for (let y = 8 * r; y < 8 * r + 8; y++) {
        for (let i = y * w + 8 * c, e = i + 8; i < e; i++) {
          const m = Y[i];
          const l = Y[i - 1];
          const q = Y[i + 1];
          const u = Y[i - w];
          const d = Y[i + w];
          if (q - l > 60 || l - q > 60 || d - u > 60 || u - d > 60) {
            edge++;
            continue;
          }
          const lo = Math.min(m, l, q, u, d);
          if (lo < 215) continue;
          white++;
          sum += Math.max(m, l, q, u, d) - lo;
        }
      }
      if (edge >= 4) print[r * cols + c] = 1;
      if (edge >= 10 && white >= 8) some.push((ripple[r * cols + c] = sum / white));
    }
  }
  if (some.length < 400) return [];
  some.sort((a, b) => a - b);
  const low = some[Math.floor(some.length / 10)];
  const usual = some[some.length >> 1];
  if (low < 1) return []; // (never saved as a JPEG, or hardly compressed)
  const half = (0.75 * lines.charH * h) / lines.h / 8;
  const span = imax(10, Math.round(5 * half));
  const out: Sign[] = [];
  for (const o of lines.words) {
    const from = imax(0, Math.floor((o.left * w) / lines.w / 8));
    const to = imin(cols, Math.ceil((o.right * w) / lines.w / 8));
    const mid = (o.y * h) / lines.h / 8;
    const top = imax(1, Math.floor(mid - half));
    const end = imin(rows - 1, Math.ceil(mid + half));
    for (let a = from; a === from || a + span <= to + 1; a += 3) {
      const b = imin(to, a + span);
      let n = 0;
      let few = 0;
      let sum = 0;
      let above = 0;
      let below = 0;
      for (let c = a; c < b; c++) {
        above += print[(top - 1) * cols + c];
        below += print[end * cols + c];
        for (let r = top; r < end; r++) {
          const v = ripple[r * cols + c];
          if (v < 0) continue;
          n++;
          sum += v;
          if (v < low) few++;
        }
      }
      // (print above and below without a gap: no line of text but a code or a picture)
      if (n < 22 || few < 0.62 * n || sum > 0.57 * usual * n || (above > 0.4 * (b - a) && below > 0.4 * (b - a))) continue;
      if (b - a < span && (few < 0.85 * n || sum > 0.35 * usual * n)) continue; // (short: a symbol of straight lines has few as well)
      const box = { x: 8 * a, y: 8 * top, width: 8 * (b - a), height: 8 * (end - top) };
      const score = clamp(0.45 + 0.7 * (few / n - 0.62) + 0.6 * (0.57 - sum / n / usual), 0, 0.85);
      out.push({ box, reason: "compression", score });
      mark(map, box, 255 * score);
    }
  }
  return out;
}

/** Areas as smooth as only a brush makes them, in a picture that has grain everywhere else. */
function painted(Y: Float32Array, w: number, h: number, grain: Grain): Sign[] {
  const cols = w >> 3;
  const rows = h >> 3;
  const hot = new Uint8Array(cols * rows);
  let n = 0;
  let even = 0;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      let fine = 0;
      let sum = 0;
      let most = 0;
      for (let y = 1; y < 8; y++) {
        for (let x = 1, i = (8 * r + y) * w + 8 * c + 1; x < 8; x++, i++) {
          const d = Math.abs(Y[i] - Y[i - 1] - Y[i - w] + Y[i - w - 1]);
          fine += d;
          if (d > most) most = d;
          sum += Y[i];
        }
      }
      const mean = sum / 49;
      const s = grain.level * grain.gain[imin(255, mean | 0)];
      if (mean < 8 || mean > 247 || most > 10 * s + 4) continue; // (burnt out, black, or print)
      even++;
      if (fine / 49 < 0.12 * s) n += hot[r * cols + c] = 1;
    }
  }
  if (even < 200 || n > 0.02 * even) return []; // (smooth places are nothing unusual here)
  const out: Sign[] = [];
  for (const g of groups(hot, cols, rows, 16)) {
    if (g.w < 3 || g.h < 3 || g.n < 0.55 * g.w * g.h) continue;
    out.push({ box: { x: 8 * g.x, y: 8 * g.y, width: 8 * g.w, height: 8 * g.h }, reason: "painted", score: clamp(0.35 + g.n / 120, 0, 0.75) });
  }
  return out;
}

/** Words that are blacker and sharper than the camera made any other print on the page. */
function addedText(img: RgbaImage, view: LineDetection): Sign[] {
  const w = img.width;
  const h = img.height;
  const model = paperOf(img);
  if (model.paperFraction < 0.3) return [];
  const L = luma8(normalizeToPaper(img, model).data, w * h);
  const kx = w / view.w;
  const ky = h / view.h;
  const half = 0.75 * view.charH * ky;
  const words: { box: Rect; tone: number; edge: number }[] = [];
  const dark = new Uint32Array(256);
  const steep = new Uint32Array(256);
  for (const o of view.words) {
    const x0 = imax(1, Math.round(o.left * kx));
    const x1 = imin(w - 2, Math.round(o.right * kx));
    const y0 = imax(1, Math.round(o.y * ky - half));
    const y1 = imin(h - 2, Math.round(o.y * ky + half));
    dark.fill(0);
    steep.fill(0);
    let n = 0;
    for (let y = y0; y < y1; y++) {
      for (let x = x0, i = y * w + x0; x < x1; x++, i++) {
        const d = 255 - L[i];
        if (d < 50) continue;
        dark[d]++;
        steep[imax(Math.abs(L[i + 1] - L[i - 1]), Math.abs(L[i + w] - L[i - w]))]++;
        n++;
      }
    }
    if (n < 80) continue;
    const top = (hist: Uint32Array): number => {
      let v = 255;
      for (let left = 0.1 * n; v > 0 && (left -= hist[v]) > 0; ) v--;
      return v;
    };
    const tone = top(dark);
    words.push({ box: { x: x0, y: y0, width: x1 - x0, height: y1 - y0 }, tone, edge: top(steep) / 2 / tone });
  }
  if (words.length < 12) return [];
  const at = (v: readonly number[], q: number): number => [...v].sort((a, b) => a - b)[Math.floor(q * (v.length - 1))];
  const out: Sign[] = [];
  let other = 0;
  for (const o of words) {
    const rest = words.filter((q) => q !== o);
    const tones = rest.map((q) => q.tone);
    const edges = rest.map((q) => q.edge);
    const high = at(edges, 0.95);
    const more = (o.edge - high) / (high - at(edges, 0.5) + 0.012);
    if (o.edge < 0.46 || more < 0.45 || o.tone < at(tones, 0.97)) continue;
    const darker = (o.tone - at(tones, 0.95)) / (at(tones, 0.95) - at(tones, 0.5) + 8);
    other++;
    const score = Math.min(0.7, 0.25 + 0.2 * more + 0.2 * darker);
    if (score >= 0.45) out.push({ box: o.box, reason: "text", score }); // (print of one page differs that much by itself)
  }
  return other > 0.15 * words.length ? [] : out; // (two kinds of print, as in a form filled in by machine)
}

function fileNotes(t: FileTraces): TamperNote[] {
  const out: TamperNote[] = [];
  const editor = t.software.find((s) => EDITORS.test(s));
  if (editor) out.push({ code: "editor", detail: editor.slice(0, 80) });
  if (t.taken && t.changed && t.changed > t.taken) {
    const time = (s: string): number => {
      const m = /^(\d{4}):(\d\d):(\d\d) (\d\d):(\d\d):(\d\d)/.exec(s);
      return m ? Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]) : Number.NaN;
    };
    if (time(t.changed) - time(t.taken) > 120_000) out.push({ code: "changed_later", detail: t.changed });
  }
  return out;
}

/** Signs at the same place support each other. */
function joined(signs: readonly Sign[]): TamperRegion[] {
  const out: TamperRegion[] = [];
  for (const s of [...signs].sort((a, b) => b.score - a.score)) {
    const hit = out.find((r) => r.box.x < s.box.x + s.box.width + 8 && s.box.x < r.box.x + r.box.width + 8 && r.box.y < s.box.y + s.box.height + 8 && s.box.y < r.box.y + r.box.height + 8);
    if (!hit) {
      out.push({ box: { ...s.box }, reasons: [s.reason], score: s.score, ...(s.twin ? { twin: s.twin } : {}) });
      continue;
    }
    const x = Math.min(hit.box.x, s.box.x);
    const y = Math.min(hit.box.y, s.box.y);
    hit.box = { x, y, width: Math.max(hit.box.x + hit.box.width, s.box.x + s.box.width) - x, height: Math.max(hit.box.y + hit.box.height, s.box.y + s.box.height) - y };
    if (!hit.reasons.includes(s.reason)) {
      hit.reasons.push(s.reason);
      hit.score = 1 - (1 - hit.score) * (1 - 0.7 * s.score);
    }
    if (s.twin && !hit.twin) hit.twin = s.twin;
  }
  return out.sort((a, b) => b.score - a.score);
}
