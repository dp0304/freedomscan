/**
 * Printed colours that pass for paper: a box, a band or every other row of a table in a pale tint is
 * as blank as paper and as bright as paper in a worse light. What gives it away is its edge. Light
 * changes gradually, or along a line that nobody has printed; a printed colour ends from one cell of
 * the grid to the next, nearly all around, and by the same step everywhere.
 */
import { connectedRuns } from "./components.ts";

/** A change over two cells (share of the paper's level, in the channel that changes most) that is no shading. */
const EDGE = 0.03;
/** With fewer cells where it changes so much nothing is printed as an area. */
const FEW = 24;
/** The smallest tint in cells, and the least length of the edge that it is judged by. */
const LEAST = 24;
const CONTACT = 8;
/** Most cells from the inside of one area to that of the next, across the edge between them. */
const REACH = 8;
/** Share of the whole change that a printed edge makes within two cells, and the share of the edge that has to be like that. */
const SHARP = 0.65;
const ALONG = 0.6;
/** What differs less from the paper is paper. */
const PALE = 0.03;
/** Most that a printed edge is off a straight line, in cells. */
const STRAIGHT = 0.8;

type Rgb = readonly [number, number, number];

interface Area {
  size: number;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  /** Places at its edge from where another area can be seen, … */
  places: number;
  /** … by that area: their number, how many edges there are sharp, sums of the logarithms of the colour ratios. */
  beside: Map<number, { n: number; sharp: number; r: number; g: number; b: number }>;
  /** Colour relative to the paper, once it is known. */
  tint: Rgb | null;
}

/**
 * Takes the printed areas out of the `paper` of a page (1 = paper; `closed` = its colours without the
 * ink on it). Returns the cells they had, null when there are none. `shadows`: cells of which it is known already
 * that they are paper in the shadow.
 */
export function dropTints(closed: Int32Array, paper: Uint8Array, w: number, h: number, level: readonly number[], shadows: readonly (readonly number[])[] = []): Uint8Array | null {
  const [kr, kg, kb] = level.map((v) => 1 / Math.max(1, v));
  // Even paper …
  const even = new Uint8Array(w * h);
  const [mr, mg, mb] = level.map((v) => Math.floor(EDGE * Math.max(1, v)));
  let edges = 0;
  for (let y = 0; y < h; y++) {
    const up = y > 0 ? -w : 0;
    const down = y + 1 < h ? w : 0;
    for (let x = 0, i = y * w; x < w; x++, i++) {
      if (!paper[i]) continue;
      const left = x > 0 ? i - 1 : i;
      const right = x + 1 < w ? i + 1 : i;
      let edge = false;
      if (paper[left] & paper[right]) {
        const p = closed[left];
        const q = closed[right];
        const r = (p & 255) - (q & 255);
        const g = ((p >>> 8) & 255) - ((q >>> 8) & 255);
        const b = ((p >>> 16) & 255) - ((q >>> 16) & 255);
        edge = r > mr || -r > mr || g > mg || -g > mg || b > mb || -b > mb;
      }
      if (!edge && paper[i + up] & paper[i + down]) {
        const p = closed[i + up];
        const q = closed[i + down];
        const r = (p & 255) - (q & 255);
        const g = ((p >>> 8) & 255) - ((q >>> 8) & 255);
        const b = ((p >>> 16) & 255) - ((q >>> 16) & 255);
        edge = r > mr || -r > mr || g > mg || -g > mg || b > mb || -b > mb;
      }
      if (edge) edges++;
      else even[i] = 1;
    }
  }
  if (edges < FEW) return null;
  // … a cell away from what is not: a gap in an edge makes no way through it.
  const core = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    const up = y > 0 ? -w : 0;
    const down = y + 1 < h ? w : 0;
    for (let x = 0, i = y * w; x < w; x++, i++) core[i] = even[i] & even[x > 0 ? i - 1 : i] & even[x + 1 < w ? i + 1 : i] & even[i + up] & even[i + down];
  }
  const { count, start, from, to, component } = connectedRuns(core, w, h, false);
  if (count < 2) return null;
  const label = new Int32Array(w * h);
  const areas = Array.from({ length: count + 1 }, (): Area => ({ size: 0, x0: w, y0: h, x1: 0, y1: 0, places: 0, beside: new Map(), tint: null }));
  for (let y = 0; y < h; y++) {
    for (let q = start[y]; q < start[y + 1]; q++) {
      const a = areas[component[q]];
      a.size += to[q] - from[q];
      a.x0 = Math.min(a.x0, from[q]);
      a.x1 = Math.max(a.x1, to[q] - 1);
      a.y0 = Math.min(a.y0, y);
      a.y1 = y;
      label.fill(component[q], y * w + from[q], y * w + to[q]);
    }
  }
  let main = 1;
  for (let k = 2; k <= count; k++) if (areas[k].size > areas[main].size) main = k;
  const step = (i: number, j: number): number => {
    const p = closed[i];
    const q = closed[j];
    const r = Math.abs((p & 255) - (q & 255)) * kr;
    const g = Math.abs(((p >>> 8) & 255) - ((q >>> 8) & 255)) * kg;
    const b = Math.abs(((p >>> 16) & 255) - ((q >>> 16) & 255)) * kb;
    return r > g ? (r > b ? r : b) : g > b ? g : b;
  };
  lookAround(closed, paper, label, areas, main, w, h, step);
  // From the paper to its neighbours, and on to theirs.
  areas[main].tint = [1, 1, 1];
  for (const cells of shadows) {
    const sizes = new Int32Array(count + 1);
    for (const i of cells) sizes[label[i]]++;
    let most = 0;
    for (let k = 1; k <= count; k++) if (sizes[k] > (most && sizes[most])) most = k;
    if (most) areas[most].tint = [1, 1, 1];
  }
  const printed = new Uint8Array(count + 1);
  for (;;) {
    let next = 0;
    let by = 0;
    let most = CONTACT - 1;
    for (let k = 1; k <= count; k++) {
      if (areas[k].tint || areas[k].size < LEAST) continue;
      for (const [m, { n }] of areas[k].beside) if (areas[m].tint && n > most) (most = n), (next = k), (by = m);
    }
    if (!next) break;
    const a = areas[next];
    const { n, sharp, r, g, b } = a.beside.get(by)!;
    const [tr, tg, tb] = areas[by].tint!;
    const t: Rgb = [tr * Math.exp(r / n), tg * Math.exp(g / n), tb * Math.exp(b / n)];
    const least = Math.min(...t);
    const top = Math.max(...t);
    // A shadow takes from all channels alike, as gray does; but it is no box that stands on the page.
    const dull = 1 - top > 0.5 * (1 - least);
    if (least < 1 - PALE && top < 1 + PALE && sharp >= ALONG * n && n >= 0.2 * a.places && (!dull || (inside(a, w, h) && straight(label, next, a, w)))) {
      a.tint = t;
      printed[next] = 1;
    } else a.tint = [1, 1, 1];
  }
  return printed.includes(1) ? drop(paper, label, printed, w, h) : null;
}

/** Looks from the edge of every area straight across to the next one. */
function lookAround(closed: Int32Array, paper: Uint8Array, label: Int32Array, areas: Area[], main: number, w: number, h: number, step: (i: number, j: number) => number): void {
  const log = Float32Array.from({ length: 256 }, (_, v) => Math.log(Math.max(1, v)));
  for (let y = 0, i = 0; y < h; y++) {
    for (let x = 0; x < w; x++, i++) {
      const k = label[i];
      if (!k || k === main || areas[k].size < LEAST) continue;
      const a = areas[k];
      for (const [d, room] of [[-1, x], [1, w - 1 - x], [-w, y], [w, h - 1 - y]]) {
        if (!room || label[i + d] === k) continue;
        let most = 0;
        for (let s = 1, j = i + d; s <= Math.min(REACH, room) && paper[j]; s++, j += d) {
          most = Math.max(most, step(j - d, s < room && paper[j + d] ? j + d : j));
          const m = label[j];
          if (!m) continue;
          if (m === k) break;
          a.places++;
          let of = a.beside.get(m);
          if (!of) a.beside.set(m, (of = { n: 0, sharp: 0, r: 0, g: 0, b: 0 }));
          const p = closed[i];
          const q = closed[j];
          of.n++;
          of.r += log[p & 255] - log[q & 255];
          of.g += log[(p >>> 8) & 255] - log[(q >>> 8) & 255];
          of.b += log[(p >>> 16) & 255] - log[(q >>> 16) & 255];
          if (most >= SHARP * step(i, j)) of.sharp++;
          break;
        }
      }
    }
  }
}

/** Whether an area keeps clear of the edges of the page, unlike a shadow that falls on it or a part of a folded sheet. */
const inside = ({ x0, y0, x1, y1 }: Area, w: number, h: number): boolean => {
  const rim = Math.ceil(0.01 * Math.max(w, h));
  return x0 > rim && y0 > rim && x1 < w - 1 - rim && y1 < h - 1 - rim;
};

/** Whether the two long sides of an area are straight lines (at any slope). */
function straight(label: Int32Array, k: number, { x0, y0, x1, y1 }: Area, w: number): boolean {
  const lying = x1 - x0 >= y1 - y0;
  const n = lying ? x1 - x0 + 1 : y1 - y0 + 1;
  const across = lying ? y1 - y0 + 1 : x1 - x0 + 1;
  const [du, dv] = lying ? [1, w] : [w, 1];
  const first = new Float32Array(n).fill(-1);
  const last = new Float32Array(n).fill(-1);
  for (let u = 0; u < n; u++) {
    for (let v = 0, i = y0 * w + x0 + u * du; v < across; v++, i += dv) {
      if (label[i] !== k) continue;
      if (first[u] < 0) first[u] = v;
      last[u] = v;
    }
  }
  const lag = Math.max(2, Math.floor(n / 4));
  const off: number[] = [];
  for (const e of [first, last]) for (let u = lag; u + lag < n; u++) if (e[u - lag] >= 0 && e[u] >= 0 && e[u + lag] >= 0) off.push(Math.abs(e[u] - (e[u - lag] + e[u + lag]) / 2));
  if (off.length < 4) return false;
  off.sort((a, b) => a - b);
  return off[Math.floor(0.7 * off.length)] <= STRAIGHT;
}

/** Takes the printed areas out of the paper, up to the middle of their edges and a cell more, and what they enclose. */
function drop(paper: Uint8Array, label: Int32Array, printed: Uint8Array, w: number, h: number): Uint8Array {
  const n = w * h;
  const queue = new Int32Array(n);
  let end = 0;
  const beside = (i: number, x: number, free: (j: number) => void): void => {
    if (x > 0) free(i - 1);
    if (x + 1 < w) free(i + 1);
    if (i >= w) free(i - w);
    if (i + w < n) free(i + w);
  };
  // (from the rims of all areas, step by step into the paper between them)
  for (let y = 0, i = 0; y < h; y++) {
    for (let x = 0; x < w; x++, i++) {
      if (!paper[i] || label[i]) continue;
      let by = 0;
      if (x > 0 && label[i - 1] > 0) by = label[i - 1];
      else if (x + 1 < w && label[i + 1] > 0) by = label[i + 1];
      else if (y > 0 && label[i - w] > 0) by = label[i - w];
      else if (y + 1 < h && label[i + w] > 0) by = label[i + w];
      if (by) (label[i] = -by), (queue[end++] = i);
    }
  }
  for (let s = 1, at = 0; s < REACH / 2; s++) {
    for (const stop = end; at < stop; at++) {
      const i = queue[at];
      beside(i, i % w, (j) => {
        if (!paper[j] || label[j]) return;
        label[j] = label[i];
        queue[end++] = j;
      });
    }
  }
  const gone = new Uint8Array(n);
  for (let y = 0, i = 0; y < h; y++) {
    for (let x = 0; x < w; x++, i++) {
      if (!printed[Math.abs(label[i])]) continue;
      gone[i] = 1;
      beside(i, x, (j) => (gone[j] = 1));
    }
  }
  // Bits of paper that are left between letters on a tint are no paper.
  const rest = new Uint8Array(n);
  for (let i = 0; i < n; i++) rest[i] = paper[i] & (gone[i] ^ 1);
  const bits = connectedRuns(rest, w, h, false);
  const size = new Int32Array(bits.count + 1);
  const walled = new Uint8Array(bits.count + 1);
  for (const pass of [0, 1]) {
    for (let y = 0; y < h; y++) {
      for (let q = bits.start[y]; q < bits.start[y + 1]; q++) {
        const k = bits.component[q];
        const a = y * w + bits.from[q];
        const b = y * w + bits.to[q];
        if (pass) {
          if (size[k] < 2 * LEAST && walled[k]) gone.fill(1, a, b);
          continue;
        }
        size[k] += b - a;
        if ((bits.from[q] > 0 && gone[a - 1]) || (bits.to[q] < w && gone[b])) walled[k] = 1;
      }
    }
  }
  for (let i = 0; i < n; i++) {
    gone[i] &= paper[i];
    paper[i] ^= gone[i];
  }
  return gone;
}
