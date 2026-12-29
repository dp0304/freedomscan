/**
 * The table that shows at the edges of a page cut out of a photo (去除桌面邊). An outline has four
 * straight sides, but paper curls, bows and gets torn: beside it wedges of table stay, and they are
 * the first thing one sees on a white scan. `pageEdges` finds them, `coverEdges` carries the paper on
 * over them.
 *
 * Something dark at the edge of a page may as well be printed there: the band of colour across a
 * letterhead, a picture that runs off the page. So the photo is asked. It is table only if it looks
 * like what lies outside the outline, all along, and if it ends at paper.
 */
import { applyHomography, computeHomography } from "./internal/geometry.ts";
import { native } from "./internal/native.ts";
import { downscaledSize, fastDownscale } from "./internal/resample.ts";
import { assertImage, clamp } from "./internal/util.ts";
import type { Quad, RgbaImage } from "./types.ts";

/**
 * How deep the table reaches into the page, side by side: top, right, bottom, left. Each side has
 * its depths at points evenly spread along it (from the left, or from the top), in thousandths of the
 * page's size across the side; null where no table shows.
 */
export type PageEdges = [number[] | null, number[] | null, number[] | null, number[] | null];

/** Longer side of the copy that is looked at, px. */
const VIEW = 800;
/** The deepest wedge, as a share of the shorter side of the page. */
const REACH = 0.1;
/** Points along a side in the result. */
const POINTS = 160;
/** Along a side it is looked every so many pixels of the copy. */
const STEP = 2;
/** What one pixel up or down from one point to the next costs, and how many it may be. */
const TURN = 0.4;
const STEEP = 3;
/** What it costs to say that there is table at all, per point. */
const ANY = 0.6;
/** What an edge is worth there, per point: paper ends at once, a shadow on it does not. */
const SHARP = 2.5;

/** Points along a side of the copy that is so long. */
const pointsAlong = (long: number): number => Math.max(1, Math.floor(long / STEP));

/** One side of the page as rows of pixels going in from the edge. */
interface Strip {
  /** Points along the side, and pixels across. */
  n: number;
  deep: number;
  /** Size of the page across the side, px of the copy. */
  across: number;
  /** r, g, b of the point i at depth j: 3 · (i · deep + j). */
  rgb: Float32Array;
}

function stripOf(img: RgbaImage, side: number, deep: number): Strip {
  const { width: w, height: h, data } = img;
  const lying = side % 2 === 0; // (top, bottom)
  const [long, across] = lying ? [w, h] : [h, w];
  const n = pointsAlong(long);
  const rgb = new Float32Array(3 * n * deep);
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < deep; j++) {
      const inwards = Math.min(across - 1, j);
      const v = side === 0 || side === 3 ? inwards : across - 1 - inwards;
      const o = 3 * (i * deep + j);
      for (let k = 0; k < STEP; k++) {
        const u = Math.min(long - 1, i * STEP + k);
        const p = 4 * (lying ? v * w + u : u * w + v);
        rgb[o] += data[p] / STEP;
        rgb[o + 1] += data[p + 1] / STEP;
        rgb[o + 2] += data[p + 2] / STEP;
      }
    }
  }
  return { n, deep, across, rgb };
}

type Colour = [number, number, number];

const luma = (c: ArrayLike<number>, o = 0): number => 0.299 * c[o] + 0.587 * c[o + 1] + 0.114 * c[o + 2];
const apart = (a: Colour, b: Colour): number => (Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2])) / 3;

/** The paper beside each point: the lighter part of what lies between two depths, evened out along the side. */
function paperBeside(s: Strip, from: (i: number) => number, rows: number, window: number): Colour[] {
  const own: { c: Colour; l: number }[] = [];
  const order: number[] = [];
  for (let i = 0; i < s.n; i++) {
    const a = Math.min(from(i), s.deep - 3);
    const b = Math.min(s.deep, a + rows);
    order.length = 0;
    for (let j = a; j < b; j++) order.push(3 * (i * s.deep + j));
    order.sort((p, q) => luma(s.rgb, p) - luma(s.rgb, q));
    // (ink lies below, and what glares above)
    const lo = Math.floor(0.55 * order.length);
    const hi = Math.max(lo + 1, Math.floor(0.92 * order.length));
    const c: Colour = [0, 0, 0];
    for (let k = lo; k < hi; k++) for (let q = 0; q < 3; q++) c[q] += s.rgb[order[k] + q] / (hi - lo);
    own.push({ c, l: luma(c) });
  }
  return own.map((_, i) => {
    const near = own.slice(Math.max(0, i - window), i + window + 1).sort((p, q) => p.l - q.l);
    return near[near.length >> 1].c;
  });
}

/**
 * Whether a pixel belongs to the table: 1 yes, 0 rather not, −3 paper. The table is what lies outside the
 * outline, and anything still further from the paper than that (the page throws a shadow). Paper in the
 * shade lies in between, so a pixel has to be much nearer to the table than to the paper. And paper weighs
 * most: behind a margin, however narrow, dark things are printed.
 */
function tableness(c: Float32Array, o: number, paper: Colour, table: Colour, between: number): number {
  let toPaper = 0;
  let toTable = 0;
  for (let q = 0; q < 3; q++) {
    toPaper += Math.abs(c[o + q] - paper[q]) / 3;
    toTable += Math.abs(c[o + q] - table[q]) / 3;
  }
  return clamp(2 * ((toPaper - toTable) / between - 0.5), -3, 1);
}

/** How sharply the table ends at depth d of one point: 4 at once … 0 not at all. */
function stepAt(cost: Float32Array, row: number, d: number, deep: number): number {
  const c = (j: number): number => (j < deep ? cost[row + j] : -3);
  return (d > 1 ? (c(d - 1) + c(d - 2)) / 2 : c(0)) - (c(d + 1) + c(d + 2)) / 2;
}

/** The depth at each point down to which the side is table: the best line that turns slowly and runs along an edge. */
function depths(cost: Float32Array, n: number, deep: number): Int32Array {
  const width = deep + 1;
  const best = new Float64Array(n * width);
  const came = new Int8Array(n * width);
  for (let i = 0; i < n; i++) {
    let sum = 0;
    for (let d = 0; d <= deep; d++) {
      if (d > 0) sum += cost[i * deep + d - 1];
      let before = 0;
      if (i > 0) {
        before = -Infinity;
        for (let k = -STEEP; k <= STEEP; k++) {
          const e = d + k;
          if (e < 0 || e > deep) continue;
          const v = best[(i - 1) * width + e] - TURN * Math.abs(k);
          if (v > before) {
            before = v;
            came[i * width + d] = k;
          }
        }
      }
      best[i * width + d] = before + (d > 0 ? sum - ANY + SHARP * (clamp(stepAt(cost, i * deep, d, deep) / 2, 0, 2) - 1) : 0);
    }
  }
  const out = new Int32Array(n);
  let d = 0;
  const last = (n - 1) * width;
  for (let k = 1; k <= deep; k++) if (best[last + k] > best[last + d]) d = k;
  for (let i = n - 1; i >= 0; i--) {
    out[i] = d;
    d += came[i * width + d];
  }
  return out;
}

/** What lies outside the outline beside each point: its colour, and how much it changes across; null where the photo ends. */
export type Outside = { c: Colour; rough: number } | null;

function outside(photo: RgbaImage, H: readonly number[], side: number, n: number, across: number, long: number): Outside[] {
  const own: Outside[] = [];
  for (let i = 0; i < n; i++) {
    const t = (i + 0.5) / n;
    const c: Colour = [0, 0, 0];
    let [seen, sum, sq] = [0, 0, 0];
    for (let k = 0; k < 8; k++) {
      const o = ((0.006 + 0.0026 * k) * long) / across;
      const p = applyHomography(H, side === 0 ? { x: t, y: -o } : side === 1 ? { x: 1 + o, y: t } : side === 2 ? { x: t, y: 1 + o } : { x: -o, y: t });
      const [x, y] = [Math.round(p.x), Math.round(p.y)];
      if (!(x >= 0 && y >= 0 && x < photo.width && y < photo.height)) continue;
      const at = 4 * (y * photo.width + x);
      for (let q = 0; q < 3; q++) c[q] += photo.data[at + q];
      const l = luma(photo.data, at);
      seen++;
      sum += l;
      sq += l * l;
    }
    own.push(seen >= 4 ? { c: [c[0] / seen, c[1] / seen, c[2] / seen], rough: Math.sqrt(Math.max(0, sq / seen - (sum / seen) ** 2)) } : null);
  }
  // (over a few points: a table has grain)
  return own.map((here, i) => {
    if (!here) return null;
    const near = own.slice(Math.max(0, i - 6), i + 7).filter((o) => o !== null);
    const mean = (of: (o: { c: Colour; rough: number }) => number): number => near.reduce((sum, o) => sum + of(o), 0) / near.length;
    return { c: [mean((o) => o.c[0]), mean((o) => o.c[1]), mean((o) => o.c[2])], rough: mean((o) => o.rough) };
  });
}

/** Whether a place has the colour of the table: that very colour, or it in the shadow of the page. */
function isLike(c: Colour, table: Colour, between: number): boolean {
  if (apart(c, table) <= 0.35 * between) return true;
  const shade = (c[0] * table[0] + c[1] * table[1] + c[2] * table[2]) / Math.max(1, table[0] ** 2 + table[1] ** 2 + table[2] ** 2);
  return shade > 0.7 && shade < 1 && apart(c, table.map((v) => shade * v) as Colour) <= 0.12 * between;
}

/** Whether the part of a side from point a up to b, exclusive, is table indeed: it looks like it as a whole, and it ends at paper. */
function isTable(s: Strip, d: Int32Array, cost: Float32Array, paper: Colour[], ring: Outside[], a: number, b: number): boolean {
  let [weight, same] = [0, 0];
  let [inside, solid, beyond, clean, full] = [0, 0, 0, 0, 0];
  let [points, sharp, border, rough] = [0, 0, 0, 0];
  for (let i = a; i < b; i++) {
    const table = ring[i];
    if (!d[i] || !table) continue;
    const here: Colour = [0, 0, 0];
    let hn = 0;
    for (let k = Math.max(a, i - 4); k <= Math.min(b - 1, i + 4); k++) {
      for (let j = 0; j < d[k] - 1 || (d[k] && !j); j++, hn++) for (let q = 0; q < 3; q++) here[q] += s.rgb[3 * (k * s.deep + j) + q];
    }
    weight += d[i];
    if (hn && isLike(here.map((v) => v / hn) as Colour, table.c, apart(paper[i], table.c))) same += d[i];
    rough += table.rough;
    points++;
    if (stepAt(cost, i * s.deep, d[i], s.deep) > 1.4) sharp++;
    if (cost[i * s.deep] > 0) border++;
    for (let j = 0; j < d[i] - 1; j++) {
      inside++;
      if (cost[i * s.deep + j] > -0.2) solid++;
    }
    for (let j = d[i] + 2; j < Math.min(s.deep, d[i] + 9); j++) {
      beyond++;
      if (cost[i * s.deep + j] < 0) clean++;
    }
    if (d[i] >= s.deep - 1) full++;
  }
  if (!weight || same < 0.7 * weight || sharp < 0.65 * points || border < 0.65 * points) return false;
  if (solid < 0.8 * inside || clean < 0.6 * beyond || full > 0.1 * (b - a)) return false;
  // An even band as deep everywhere, from corner to corner, on a table as even: rather print of the same colour.
  if (b - a > 0.85 * s.n) {
    const sorted = Array.from(d.subarray(a, b)).sort((p, q) => p - q);
    const [low, mid, high] = [0.1, 0.5, 0.9].map((q) => sorted[Math.floor(q * (sorted.length - 1))]);
    if (mid > 0.015 * s.across && high - low <= Math.max(1.5, 0.2 * mid) && rough < 5 * (b - a)) return false;
  }
  return true;
}

/**
 * Finds the table at the edges of a page. `page` is what was cut out of `photo` along `quad` (any
 * size, straightened, nothing else done to it but for fingers taken off). null: none shows.
 */
export function pageEdges(page: RgbaImage, photo: RgbaImage, quad: Quad): PageEdges | null {
  assertImage(page, "pageEdges");
  assertImage(photo, "pageEdges");
  const H = computeHomography([{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }], quad);
  const [w, h] = downscaledSize(page.width, page.height, VIEW);
  const deep = Math.round(REACH * Math.min(w, h));
  if (!H || deep < 6) return null;
  const around = [0, 1, 2, 3].map((side) => {
    const [long, across] = side % 2 === 0 ? [w, h] : [h, w];
    return outside(photo, H, side, pointsAlong(long), across, Math.max(w, h));
  });
  const done = native()?.edges(page, around);
  if (done) return done.found;
  const small = fastDownscale(page, VIEW).image;
  let area = 0;
  const found = [0, 1, 2, 3].map((side): number[] | null => {
    const s = stripOf(small, side, 2 * deep);
    const ring = around[side];
    if (ring.filter(Boolean).length < 0.1 * s.n) return null; // (the page runs out of the picture here)
    // The paper is first looked for behind the deepest wedge, then right behind the one that was found.
    let paper = paperBeside(s, () => deep, deep, 12);
    const cost = new Float32Array(s.n * deep);
    const near: Strip = { ...s, deep, rgb: new Float32Array(3 * s.n * deep) };
    for (let i = 0; i < s.n; i++) near.rgb.set(s.rgb.subarray(3 * i * s.deep, 3 * (i * s.deep + deep)), 3 * i * deep);
    let d = new Int32Array(s.n);
    for (let round = 0; round < 2; round++) {
      if (round) {
        const last = d;
        paper = paperBeside(s, (i) => last[i] + 3, Math.max(8, deep >> 1), 8);
      }
      for (let i = 0; i < s.n; i++) {
        const table = ring[i];
        const between = table ? apart(paper[i], table.c) : 0;
        const light = luma(paper[i]);
        // No photo there, no paper, a table that can't be told from it or is lighter (then this is a
        // coloured box, and out there is the page's own margin), or not one thing out there but two:
        // the page goes on beyond the outline.
        const blind = !table || light < 50 || between < Math.max(10, 0.14 * light) || luma(table.c) > 0.98 * light || table.rough > 0.7 * between;
        for (let j = 0; j < deep; j++) cost[i * deep + j] = blind ? -3 : tableness(near.rgb, 3 * (i * deep + j), paper[i], (table as { c: Colour }).c, between);
      }
      d = new Int32Array(depths(cost, s.n, deep));
      if (!d.some((v) => v > 1)) return null;
    }
    // one stretch after the other
    const kept = new Float32Array(s.n);
    let any = false;
    for (let a = 0; a < s.n; a++) {
      if (!d[a]) continue;
      let b = a + 1;
      for (let gap = 0, k = b; k < s.n && gap <= 3; k++) {
        if (d[k]) {
          b = k + 1;
          gap = 0;
        } else gap++;
      }
      const top = Math.max(...d.subarray(a, b));
      // (a word cut off at the edge is short and shallow, too)
      if (top >= 2 && b - a >= (top > 3 ? 6 : 15) && isTable(near, d, cost, paper, ring, a, b)) {
        for (let i = a; i < b; i++) {
          // the edge itself is blurred and has a line of shadow
          let e = d[i];
          while (e > 0 && e < Math.min(deep, d[i] + 3) && cost[i * deep + e] > -1.2) e++;
          kept[i] = e;
          area += (e * STEP) / (w * h);
        }
        // where a wedge runs out, a hairline of it is left right at the edge, half a pixel wide in the end
        for (const [from, by] of [[a - 1, -1], [b, 1]]) {
          for (let i = from; i >= 0 && i < s.n && cost[i * deep] > -2.4; i += by) {
            let e = 1;
            while (e < 3 && cost[i * deep + e] > -1.2) e++;
            kept[i] = Math.max(kept[i], e);
          }
        }
        any = true;
      }
      a = b;
    }
    if (!any) return null;
    const out: number[] = [];
    for (let p = 0; p < POINTS; p++) {
      const from = Math.floor((p * s.n) / POINTS);
      const to = Math.max(from + 1, Math.ceil(((p + 1) * s.n) / POINTS));
      out.push(Math.round((10_000 * Math.max(...kept.subarray(from, to))) / s.across) / 10);
    }
    return out;
  }) as PageEdges;
  return found.some(Boolean) && area < 0.12 ? found : null;
}

/** Carries the paper on over the table at the edges of a page: `edges` as `pageEdges` found them, on the page at any size. */
export function coverEdges(page: RgbaImage, edges: PageEdges): RgbaImage {
  assertImage(page, "coverEdges");
  const done = native()?.covered(page, edges);
  if (done) return done;
  const { width: W, height: H } = page;
  const small = fastDownscale(page, VIEW).image;
  const data = new Uint8ClampedArray(page.data);
  const rim = 1 + 0.0012 * Math.max(W, H);
  edges.forEach((depth, side) => {
    if (!depth?.length) return;
    const lying = side % 2 === 0;
    const [long, across] = lying ? [W, H] : [H, W];
    const s = stripOf(small, side, Math.max(12, Math.round(1.6 * REACH * Math.min(small.width, small.height))));
    const at = (v: number, of: ArrayLike<number>): number => {
      const x = clamp(v * of.length - 0.5, 0, of.length - 1);
      const i = Math.min(of.length - 2, Math.floor(x));
      return i < 0 ? of[0] : of[i] + (of[i + 1] - of[i]) * (x - i);
    };
    const paper = paperBeside(s, (i) => Math.ceil((at((i + 0.5) / s.n, depth) / 1000) * s.across) + 2, 10, 5);
    // (evened out: from one point to the next the paper has one colour)
    const tones = [0, 1, 2].map((q) => paper.map((_, i) => {
      const near = paper.slice(Math.max(0, i - 6), i + 7);
      return near.reduce((sum, c) => sum + c[q], 0) / near.length;
    }));
    for (let u = 0; u < long; u++) {
      const t = (u + 0.5) / long;
      const table = (at(t, depth) / 1000) * across;
      if (table <= 0) continue;
      const end = Math.min(across, table + rim * Math.min(1, table / rim));
      const [r, g, b] = tones.map((v) => at(t, v));
      for (let j = 0; j < end; j++) {
        const v = side === 0 || side === 3 ? j : across - 1 - j;
        const p = 4 * (lying ? v * W + u : u * W + v);
        const a = Math.min(1, (end - j) / 2);
        data[p] += a * (r - data[p]);
        data[p + 1] += a * (g - data[p + 1]);
        data[p + 2] += a * (b - data[p + 2]);
      }
    }
  });
  return { width: W, height: H, data };
}
