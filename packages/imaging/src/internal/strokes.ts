/**
 * From the opinion of a network about every pixel to a decision about every stroke.
 *
 * The network gives two probabilities per pixel, writing and print. Cutting along their 50 % line
 * would leave crumbs of strokes and bite into letters, and one letter alone is often hard to tell.
 * So the page is taken apart into regions of ink with one opinion and one colour; every region says
 * how likely it is writing (`evidence`), and the evidence is pooled along words and lines, because
 * what stands together comes from the same hand or the same press. Only at the seams, where a pen
 * crosses print, the opinion about the single pixel decides.
 */
import { boxBlur } from "./channel.ts";
import { clamp } from "./util.ts";

/** What the network says, at the size of the page. */
export interface Opinion {
  width: number;
  height: number;
  /** Darkness relative to the paper, 0..255. */
  dark: Uint8Array;
  /** Probabilities 0..255. */
  hand: Uint8Array;
  print: Uint8Array;
}

/** The colour of the ink, per pixel. */
export interface InkColour {
  /** Inks that cannot come from one pen have different numbers (PLATE, SEAL: not from a pen at all), 0 = no colour. */
  kind: Uint8Array;
  /** Colour relative to the paper and the darkness that belongs to it: of every pixel, for the edges of strokes too. */
  cb: Int8Array;
  cr: Int8Array;
  dark: Uint8Array;
  /** What the gray of ink without a colour says: added to writing − print, −255..255. */
  lean: Int16Array;
}

/** `InkColour.kind` of what the ink analysis takes for the colour of a form or a letterhead … */
export const PLATE = 3;
/** … and of a stamp, which it knows by its frame. */
export const SEAL = 4;
/** What that says for print, unless the network finds the ink to be writing nearly everywhere … */
const PRESSED = 180;
/** … and where the ink itself is gray: black letters in a frame of that colour, but pencil on such lines, too. */
const ON_PLATE = 60;

/** What a pixel is, after the vote. */
export const STROKE = { paper: 0, hand: 1, print: 2 } as const;

/** Both probabilities above this: a crossing. The ink there belongs to the print, or the line would get a gap. */
export const BOTH = 128;
/** Fewer pixels than this (on a page 1600 pixels long) are no letter, and too few for an opinion. */
const CRUMB = 14;
/** A stroke gets fainter towards its ends than ink has to be to count: there the network has to be sure. */
export const FAINT = 7;
/** Where both probabilities together stay below this the network sees no stroke: a shaded cell of a table, a photo. */
const NOTHING = 12;

/**
 * The numbers of the vote, found by search on pages with fonts and hands that the network never saw
 * (packages/vision/train/handwriting). Lengths are for a page 1600 pixels long.
 */
export const VOTE = {
  /** What the network says of writing where it means none (0..255). */
  floor: 16,
  /** Share of writing from which a spot starts a region of its own. */
  cut: 0.45,
  /** log(writing ÷ print) at which both are equally likely: the network has been taught to spare print. */
  zero: -1.8,
  slope: 0.94,
  /** Most that one region says for itself, and to its neighbours. */
  most: 4.4,
  /** Regions smaller than this say less. */
  full: 75,
  /** Print this sure stays, whoever stands next to it. */
  sure: -1.8,
  /** The same for ink in a colour, unless most ink of its hue is writing. */
  sureColour: -3,
  /** How much of its neighbours' evidence a region takes over. */
  share: 0.24,
  touching: 4.9,
  /** Distance at which two letters have a third of the say in each other, in letter heights. */
  gap: 0.65,
  /** Weight of how dark sure writing and sure print are on this page (pencil is paler), and the most it says. */
  tone: 1,
  toneMost: 4.9,
  /** Steps of darkness (of 32) by which two strokes in one place have a third of the say in each other. */
  unlike: 14,
  /** Evidence it takes to remove something: print lost is worse than a trace of a pen. For a page with 5 % writing … */
  cost: 1.84,
  /** … and how much more where there is less of it: a page that is all print gives nothing away. */
  rare: 0.13,
  /** The same for ink in a colour, which is a pen more often than not (`inkLeans` has its say in the evidence). */
  coloured: -1.5,
  /** How far print reaches into a pen that crosses it. */
  seam: 5,
  /** Print from which a patch inside a stroke stays: under the stroke, and where the network sees no writing at all. */
  under: 130,
  alone: 190,
  /** The least of such a patch: a few pixels are the network's doubt, a minus sign is ten. */
  patch: 10,
};

/** Regions of touching pixels with the same number (0: none), 1 … count. */
function regionsOf(kind: Uint8Array, W: number, H: number): { at: Int32Array; count: number } {
  const at = new Int32Array(W * H);
  let parent = new Int32Array(4096);
  let n = 0;
  const root = (x: number): number => {
    while (parent[x] !== x) x = parent[x] = parent[parent[x]];
    return x;
  };
  for (let y = 0, i = 0; y < H; y++) {
    for (let x = 0; x < W; x++, i++) {
      const v = kind[i];
      if (!v) continue;
      let l = x > 0 && kind[i - 1] === v ? at[i - 1] : 0;
      if (y > 0) {
        for (let d = -1; d <= 1; d++) {
          if (x + d < 0 || x + d >= W || kind[i - W + d] !== v) continue;
          const m = at[i - W + d];
          if (!l) l = m;
          else if (m !== l) {
            const p = root(l);
            const q = root(m);
            if (p < q) parent[q] = p;
            else parent[p] = q;
          }
        }
      }
      if (!l) {
        l = ++n;
        if (n === parent.length) {
          const more = new Int32Array(2 * n);
          more.set(parent);
          parent = more;
        }
        parent[n] = n;
      }
      at[i] = l;
    }
  }
  const name = new Int32Array(n + 1);
  let count = 0;
  for (let l = 1; l <= n; l++) name[l] = parent[l] === l ? ++count : name[root(l)];
  for (let i = 0; i < at.length; i++) if (at[i]) at[i] = name[at[i]];
  return { at, count };
}

/** The ink of the page in regions of one opinion and one colour, with what is known about each. */
interface Regions {
  count: number;
  /** Region of every pixel, 0 = paper. */
  at: Int32Array;
  area: Float64Array;
  /** Sums over the pixels. */
  hand: Float64Array;
  print: Float64Array;
  lean: Float64Array;
  kind: Uint8Array;
  /**
   * Colour of the ink: its Cb and Cr in relation to what it takes away from the paper. However thin
   * and blurred a stroke is, the sums over it have this relation, and print and pen have their own.
   */
  cb: Float32Array;
  cr: Float32Array;
  /** Where the network is sure, writing − print times the darkness, summed for each side. */
  forHand: Float64Array;
  forPrint: Float64Array;
  /** Darkness of the darkest sixth, in 32 steps. */
  tone: Uint8Array;
  x0: Int32Array;
  y0: Int32Array;
  x1: Int32Array;
  y1: Int32Array;
  /** A ruled line, a box, a table, a large figure: has nothing to do with what stands beside it, in it or on it. */
  large: Uint8Array;
}

const TONES = 32;
/** Ink with less colour than this has none (`Regions.cb`, `cr`; a blue pen has 0.3). */
const GRAY = 0.06;

/** Two inks that JPEG does not make alike (`Regions.cb`, `cr`): the red of a tick, the blue of the line it crosses. */
const OTHER = 0.4;

/**
 * The edge of a coloured stroke is too pale to show a colour, and JPEG blurs what there is. It
 * belongs to the stroke beside it: ink without a colour takes that of clearly darker ink next to it,
 * unless it has quite another one after all.
 */
function withEdges(colour: InkColour, dark: Uint8Array, W: number, H: number, reach: number): InkColour {
  const kind = colour.kind.slice();
  const n = W * H;
  const { cb, cr } = colour;
  const taken = (i: number): number => Math.max(6, colour.dark[i] - 0.476 * cb[i] - 0.2293 * cr[i]);
  let front: number[] = [];
  for (let i = 0; i < n; i++) if (kind[i]) front.push(i);
  for (; reach > 0 && front.length; reach--) {
    const next: number[] = [];
    for (const i of front) {
      const x = i % W;
      for (const j of [x > 0 ? i - 1 : -1, x + 1 < W ? i + 1 : -1, i - W, i + W]) {
        if (j < 0 || j >= n || kind[j] || dark[j] < FAINT || dark[j] > 0.8 * dark[i]) continue;
        if (Math.hypot(cb[i] / taken(i) - cb[j] / taken(j), cr[i] / taken(i) - cr[j] / taken(j)) > OTHER) continue;
        kind[j] = kind[i];
        next.push(j);
      }
    }
    front = next;
  }
  return { ...colour, kind };
}

function takeApart({ width: W, height: H, dark, hand, print }: Opinion, ink: number, scale: number, colour?: InkColour): Regions {
  const n = W * H;
  const h = new Float32Array(n);
  const p = new Float32Array(n);
  const split = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    if (dark[i] < ink && (dark[i] < FAINT || hand[i] < BOTH)) continue;
    split[i] = 1;
    // (a crossing speaks for both sides, so for none)
    if (hand[i] >= BOTH && print[i] >= BOTH) continue;
    h[i] = Math.max(0, hand[i] - VOTE.floor);
    p[i] = print[i];
  }
  const r = Math.max(1, Math.round(2 * scale));
  const hs = boxBlur(h, W, H, r);
  const ps = boxBlur(p, W, H, r);
  for (let i = 0; i < n; i++) {
    if (!split[i]) continue;
    const nothing = hand[i] + print[i] < NOTHING && hs[i] + ps[i] < NOTHING;
    split[i] = nothing ? 0 : 1 + (hs[i] >= VOTE.cut * (hs[i] + ps[i]) ? 1 : 0) + 2 * (colour ? colour.kind[i] : 0);
  }
  const { at, count } = regionsOf(split, W, H);
  const N = count + 1;
  const out: Regions = {
    count,
    at,
    area: new Float64Array(N),
    hand: new Float64Array(N),
    print: new Float64Array(N),
    lean: new Float64Array(N),
    kind: new Uint8Array(N),
    cb: new Float32Array(N),
    cr: new Float32Array(N),
    forHand: new Float64Array(N),
    forPrint: new Float64Array(N),
    tone: new Uint8Array(N),
    x0: new Int32Array(N).fill(W),
    y0: new Int32Array(N).fill(H),
    x1: new Int32Array(N).fill(-1),
    y1: new Int32Array(N).fill(-1),
    large: new Uint8Array(N),
  };
  const hist = new Uint32Array(N * TONES);
  const taken = new Float64Array(N);
  for (let y = 0, i = 0; y < H; y++) {
    for (let x = 0; x < W; x++, i++) {
      const k = at[i];
      if (!k) continue;
      out.area[k]++;
      out.hand[k] += h[i];
      out.print[k] += p[i];
      hist[k * TONES + (dark[i] >> 3)]++;
      if (colour) {
        out.kind[k] = colour.kind[i];
        if (!colour.kind[i]) out.lean[k] += colour.lean[i];
        const b = colour.cb[i];
        const c = colour.cr[i];
        out.cb[k] += b;
        out.cr[k] += c;
        // (255 − the mean of R, G and B)
        taken[k] += colour.dark[i] - 0.476 * b - 0.2293 * c;
        const e = hand[i] - print[i];
        if (e > 32) out.forHand[k] += e * colour.dark[i];
        else if (e < -32) out.forPrint[k] -= e * colour.dark[i];
      }
      if (x < out.x0[k]) out.x0[k] = x;
      if (x > out.x1[k]) out.x1[k] = x;
      if (y < out.y0[k]) out.y0[k] = y;
      if (y > out.y1[k]) out.y1[k] = y;
    }
  }
  for (let k = 1; k < N; k++) {
    out.cb[k] /= Math.max(1, taken[k]);
    out.cr[k] /= Math.max(1, taken[k]);
    // (pencil that touches a blue line is no blue ink)
    if (!out.kind[k] || out.area[k] < CRUMB * scale * scale || Math.hypot(out.cb[k], out.cr[k]) >= GRAY) continue;
    if (out.kind[k] >= PLATE) out.lean[k] = -ON_PLATE * out.area[k];
    out.kind[k] = 0;
  }
  // Pixels in long straight runs: the sides of boxes and tables.
  const long = 40 * scale;
  const run = 0.6 * long;
  const straight = new Float64Array(N);
  const runs = (lines: number, length: number, first: number, step: number): void => {
    for (let l = 0; l < lines; l++) {
      for (let x = 0, i = l * first; x < length; ) {
        const k = at[i];
        const from = x;
        while (x < length && at[i] === k) {
          x++;
          i += step;
        }
        if (k && x - from >= run) straight[k] += x - from;
      }
    }
  };
  runs(H, W, W, 1);
  runs(W, H, 1, W);
  for (let k = 1; k < N; k++) {
    let above = 0;
    let v = TONES - 1;
    while (v > 0 && above + hist[k * TONES + v] < 0.15 * out.area[k]) above += hist[k * TONES + v--];
    out.tone[k] = v;
    const w = out.x1[k] - out.x0[k] + 1;
    const t = out.y1[k] - out.y0[k] + 1;
    // (thick digits that run into each other have long rows, too, but fill their box)
    const box = Math.max(w, t) > long && straight[k] > 0.5 * out.area[k] && out.area[k] < 0.5 * w * t;
    // (the side of one cell in the pale colour of its table: short, but no written 1 is as straight, and the network sees print)
    const piece = out.kind[k] && Math.max(w, t) >= long / 2 && Math.min(w, t) <= 1 + 0.12 * Math.max(w, t) && out.print[k] + 200 > 8 * (out.hand[k] + 200);
    if ((w > long && t < 0.08 * w) || (t > long && w < 0.08 * t) || w > 0.2 * W || t > 0.15 * H || box || piece) out.large[k] = 1;
  }
  return out;
}

/** Lean of coloured ink nobody knows more about. */
const PEN = 70;
/** Most that a colour says. */
const PENS = 120;
/** Lean of a colour that is a pen's: to the network three fifths of its ink are writing. */
const MOSTLY = 100;
/** Colours nearer than this are one ink; strokes of a few pixels cannot tell so exactly. */
const INK = 0.035;
const INK_OF_FEW = 0.06;
/** The same for two strokes that stand together. */
const NEXT = 0.1;

/**
 * What the colour of coloured ink says about it (`lean` of its regions). All ink of one colour comes
 * from the same pen or the same printing plate, so the network's opinions about it are pooled over
 * the page: a blue that is mostly writing is a pen, also where it is set as neatly as print; a brown
 * that is hardly ever writing is the ink of the form, and so is the other blue, of the headings. A
 * colour with only a few characters on the page is a pen until the network is sure of the contrary.
 */
function inkLeans(r: Regions, scale: number): void {
  const BIN = 0.025;
  const LEAST = -1.6;
  const SIDE = 112;
  const cell = (v: number): number => clamp((v - LEAST) / BIN, 0, SIDE - 1.001);
  const sides = [r.forHand, r.forPrint].map((says) => {
    const map = new Float32Array(SIDE * SIDE);
    for (let k = 1; k <= r.count; k++) if (r.kind[k]) map[Math.round(cell(r.cr[k])) * SIDE + Math.round(cell(r.cb[k]))] += says[k];
    return [INK, INK_OF_FEW].map((s) => gathered(map, SIDE, s / BIN));
  });
  const at = (map: Float32Array, k: number): number => {
    const x = cell(r.cb[k]);
    const y = cell(r.cr[k]);
    const i = Math.floor(y) * SIDE + Math.floor(x);
    const u = x - Math.floor(x);
    const v = y - Math.floor(y);
    return (map[i] * (1 - u) + map[i + 1] * u) * (1 - v) + (map[i + SIDE] * (1 - u) + map[i + SIDE + 1] * u) * v;
  };
  /** Less ink than a few characters proves little. */
  const enough = 255 * 100 * 500 * scale * scale;
  // The colour of the form and that of its stamps.
  const own = [PLATE, SEAL].map((kind) => {
    const sum = [0, 0, 0];
    for (let k = 1; k <= r.count; k++) if (r.kind[k] === kind) (sum[0] += r.area[k]), (sum[1] += r.area[k] * r.cb[k]), (sum[2] += r.area[k] * r.cr[k]);
    return Math.atan2(sum[2], sum[1]);
  });
  for (let k = 1; k <= r.count; k++) {
    if (!r.kind[k]) continue;
    const exact = Math.min(1, r.area[k] / (150 * scale * scale));
    const [h, p] = sides.map(([one, few]) => exact * at(one, k) + (1 - exact) * at(few, k));
    // the odds that this ink is writing (the same doubt about the network as in `evidence`)
    const share = h / Math.max(1, h + p);
    const say = clamp(48 * (Math.log((share + 0.02) / (1.02 - share)) - VOTE.zero), -PENS, PENS);
    const known = Math.min(1, (h + p) / enough);
    const lean = say * known + PEN * (1 - known);
    // (what the ink analysis takes for a printing colour)
    r.lean[k] = r.area[k] * lean;
    if (r.kind[k] < PLATE) continue;
    // (a blue pen across a red stamp has the hue of neither)
    const alike = clamp((Math.cos(Math.atan2(r.cr[k], r.cb[k]) - own[r.kind[k] - PLATE]) - 0.7) / 0.2, 0, 1) * clamp((0.97 - share) / 0.08, 0, 1);
    r.lean[k] = r.area[k] * (lean + alike * (Math.min(lean, 0) - PRESSED - lean));
  }
}

/** Sums of a square map over the surroundings of every cell, weighted with a bell of breadth σ that is 1 in the middle. */
function gathered(map: Float32Array, side: number, sigma: number): Float32Array {
  const R = Math.ceil(2.5 * sigma);
  const bell = Array.from({ length: 2 * R + 1 }, (_, d) => Math.exp(-((d - R) ** 2) / (2 * sigma * sigma)));
  let from = map;
  for (const step of [1, side]) {
    const to = new Float32Array(map.length);
    for (let i = 0; i < map.length; i++) {
      if (!from[i]) continue;
      const at = step === 1 ? i % side : Math.floor(i / side);
      for (let d = Math.max(-R, -at); d <= Math.min(R, side - 1 - at); d++) to[i + d * step] += from[i] * bell[d + R];
    }
    from = to;
  }
  return from;
}

/** log(likelihood of writing ÷ of print) of every region by itself, and what it takes to remove one without a colour. */
function evidence(r: Regions, scale: number): { own: Float64Array; cost: number } {
  const own = new Float64Array(r.count + 1);
  const byTone = [new Float64Array(TONES), new Float64Array(TONES)];
  const mass = [0, 0];
  const full = VOTE.full * scale * scale;
  for (let k = 1; k <= r.count; k++) {
    const e = Math.log((r.hand[k] + 200) / (r.print[k] + 200));
    // (the lines of a notebook are often as blue as the pen on them)
    const lean = r.large[k] ? Math.min(0, r.lean[k]) : r.lean[k];
    own[k] = clamp(VOTE.slope * (e - VOTE.zero), -VOTE.most, VOTE.most) * Math.min(1, 0.3 + r.area[k] / full) + lean / r.area[k] / 32;
    // (what the page says of a gray must not teach what is known about grays)
    const alone = r.kind[k] ? own[k] : own[k] - lean / r.area[k] / 32;
    const side = alone > 3.5 ? 0 : alone < -2.5 ? 1 : -1;
    // (pale rules and boxes say nothing about how dark the letters of the press are)
    if (side < 0 || r.kind[k] || r.large[k]) continue;
    byTone[side][r.tone[k]] += r.area[k];
    mass[side] += r.area[k];
  }
  // How dark sure writing and sure print are on this page tells the others apart.
  const spread = (side: number): number[] => {
    const few = 3000 + mass[side];
    return Array.from({ length: TONES }, (_, v) => {
      let s = 0;
      for (let d = -3; d <= 3; d++) s += (byTone[side][v + d] ?? 0) * (1 - Math.abs(d) / 4);
      return (s / 4 + 0.01 * few) / (mass[side] + 0.32 * few);
    });
  };
  const writing = spread(0);
  const print = spread(1);
  const known = VOTE.tone * Math.min(1, mass[0] / (4000 * scale * scale));
  // (how dark a crumb is says nothing)
  for (let k = 1; k <= r.count; k++) {
    if (r.kind[k]) continue;
    // (and a pale rule is no pencil)
    const most = r.large[k] ? 0 : VOTE.toneMost;
    own[k] += known * Math.min(1, r.area[k] / full) * clamp(Math.log(writing[r.tone[k]] / print[r.tone[k]]), -VOTE.toneMost, most);
  }
  const part = clamp(mass[0] / Math.max(1, mass[0] + mass[1]), 0.002, 0.4);
  return { own, cost: VOTE.cost + VOTE.rare * (Math.log((1 - part) / part) - 2.9) };
}

/** Pairs of regions that belong together, and how much. */
interface Links {
  a: number[];
  b: number[];
  weight: number[];
  /** Touching pairs with the length of their seam: three numbers each. */
  seams: number[];
}

/** Whether two regions of coloured ink can come from one pen (1) or hardly (0.2). */
function oneInk(r: Regions, k: number, l: number): number {
  if (!r.kind[k] || !r.kind[l]) return 1;
  return 0.2 + 0.8 * Math.exp(-((r.cb[k] - r.cb[l]) ** 2 + (r.cr[k] - r.cr[l]) ** 2) / (2 * NEXT ** 2));
}

function links(r: Regions, W: number, H: number, scale: number): Links {
  const out: Links = { a: [], b: [], weight: [], seams: [] };
  const link = (k: number, l: number, weight: number): void => {
    out.a.push(k);
    out.b.push(l);
    out.weight.push(weight);
  };
  // Touching: the seam between them, beside the size of the smaller one.
  const seam = new Map<number, number>();
  const N = r.count + 1;
  for (let y = 0, i = 0; y < H; y++) {
    for (let x = 0; x < W; x++, i++) {
      const k = r.at[i];
      if (!k) continue;
      const right = x + 1 < W ? r.at[i + 1] : 0;
      const below = y + 1 < H ? r.at[i + W] : 0;
      if (right && right !== k) seam.set(Math.min(k, right) * N + Math.max(k, right), (seam.get(Math.min(k, right) * N + Math.max(k, right)) ?? 0) + 1);
      if (below && below !== k) seam.set(Math.min(k, below) * N + Math.max(k, below), (seam.get(Math.min(k, below) * N + Math.max(k, below)) ?? 0) + 1);
    }
  }
  for (const [key, length] of seam) {
    const l = key % N;
    const k = (key - l) / N;
    out.seams.push(k, l, length);
    if (r.large[k] || r.large[l]) continue;
    const small = Math.min(r.area[k], r.area[l]);
    // (how dark a crumb is says nothing)
    const same = r.kind[k] !== r.kind[l] ? 0.2 : (small < VOTE.full * scale * scale ? 1 : Math.exp(-Math.abs(r.tone[k] - r.tone[l]) / VOTE.unlike)) * oneInk(r, k, l);
    link(k, l, VOTE.touching * Math.min(1, (0.8 * length) / Math.sqrt(small)) * same);
  }
  // Side by side on a line, or one part of a character above the other.
  const order: number[] = [];
  for (let k = 1; k < N; k++) if (r.area[k] >= 4 && !r.large[k]) order.push(k);
  order.sort((k, l) => r.x0[k] - r.x0[l]);
  const least = 8 * scale;
  for (let i = 0; i < order.length; i++) {
    const k = order[i];
    const hk = r.y1[k] - r.y0[k] + 1;
    const size = Math.max(hk, least);
    for (let j = i + 1; j < order.length; j++) {
      const l = order[j];
      const gap = r.x0[l] - r.x1[k];
      if (gap > 3.2 * size) break;
      if (r.kind[k] !== r.kind[l]) continue;
      const hl = r.y1[l] - r.y0[l] + 1;
      const other = Math.max(hl, least);
      const letter = Math.min(Math.max(size, other), 2 * Math.min(size, other));
      if (gap > 1.6 * letter) continue;
      const over = Math.min(r.y1[k], r.y1[l]) - Math.max(r.y0[k], r.y0[l]) + 1;
      let away = Math.max(0, gap);
      if (gap > 0) {
        if (over < 0.25 * Math.min(hk, hl)) continue;
      } else {
        // A frame and what stands in it have nothing to do with each other, nor have lines of text.
        const inside = over >= Math.min(hk, hl) && (r.x1[l] <= r.x1[k] || r.x0[l] === r.x0[k]);
        const high = Math.max(r.y1[k], r.y1[l]) - Math.min(r.y0[k], r.y0[l]) + 1;
        const wide = Math.max(r.x1[k], r.x1[l]) - r.x0[k] + 1;
        if (inside || -over > 0.25 * letter || (over < 0.25 * Math.min(hk, hl) && high > 1.5 * Math.max(wide, hk, hl))) continue;
        away = Math.max(0, -over);
      }
      const alike = (Math.exp(-Math.abs(r.tone[k] - r.tone[l]) / VOTE.unlike) * oneInk(r, k, l) * Math.min(size, other)) / Math.max(size, other);
      link(k, l, Math.exp(-away / (VOTE.gap * letter)) * (0.2 + 0.8 * alike));
    }
  }
  return out;
}

/**
 * Gray is told from the black of the press letter by letter, and small letters are too few pixels to tell. What
 * stands together was written with one pencil, or printed: every region takes the mean gray of itself and its neighbours.
 */
function evenGrays(r: Regions, { a, b, weight }: Links): void {
  for (let pass = 0; pass < 2; pass++) {
    const sum = Float64Array.from(r.lean);
    const mass = Float64Array.from(r.area);
    for (let e = 0; e < weight.length; e++) {
      const k = a[e];
      const l = b[e];
      if (r.kind[k] || r.kind[l]) continue;
      sum[k] += weight[e] * r.lean[l];
      mass[k] += weight[e] * r.area[l];
      sum[l] += weight[e] * r.lean[k];
      mass[l] += weight[e] * r.area[k];
    }
    for (let k = 1; k <= r.count; k++) if (!r.kind[k] && !r.large[k]) r.lean[k] = (r.area[k] * sum[k]) / mass[k];
  }
}

/** Every region's own evidence plus a share of the mean of its neighbours', which have theirs from their neighbours. */
function pooled(own: Float64Array, r: Regions, { a, b, weight }: Links, scale: number): Float64Array {
  const says = Float64Array.from(r.area, (v) => Math.min(1, 0.15 + v / (60 * scale * scale)));
  const total = new Float64Array(own.length);
  for (let e = 0; e < weight.length; e++) {
    total[a[e]] += weight[e] * says[b[e]];
    total[b[e]] += weight[e] * says[a[e]];
  }
  const field = Float64Array.from(own);
  const sum = new Float64Array(own.length);
  for (let pass = 0; pass < 14; pass++) {
    sum.fill(0);
    for (let e = 0; e < weight.length; e++) {
      sum[a[e]] += weight[e] * says[b[e]] * clamp(field[b[e]], -VOTE.most, VOTE.most);
      sum[b[e]] += weight[e] * says[a[e]] * clamp(field[a[e]], -VOTE.most, VOTE.most);
    }
    for (let k = 1; k < own.length; k++) field[k] = own[k] + (VOTE.share * sum[k]) / Math.max(1, total[k]);
  }
  return field;
}

/** Decides stroke by stroke. `ink`: darkness from which a pixel is ink. Returns STROKE per pixel. */
export function voteStrokes(o: Opinion, ink: number, colour?: InkColour): Uint8Array {
  const { width: W, height: H, dark, hand, print } = o;
  // (larger than that only when the letters were too small before: `withReadableLetters`)
  const scale = Math.min(1, Math.max(W, H) / 1600);
  const r = takeApart(o, ink, scale, colour && withEdges(colour, dark, W, H, Math.round(2 * scale)));
  if (colour) inkLeans(r, scale);
  const together = links(r, W, H, scale);
  evenGrays(r, together);
  const { own, cost } = evidence(r, scale);
  const field = pooled(own, r, together, scale);
  const verdict = new Uint8Array(r.count + 1);
  for (let k = 1; k <= r.count; k++) {
    // (headings in blue stay beside a blue pen, but on a page where most of the blue is writing the
    // network may be wrong about neat letters)
    const sure = Math.log((r.hand[k] + 200) / (r.print[k] + 200)) < (r.kind[k] ? VOTE.sureColour : VOTE.sure) && r.lean[k] < MOSTLY * r.area[k];
    // (coloured lines and boxes are as likely printed as black ones, unless a pen on this page has their colour)
    const least = !r.kind[k] ? cost : !r.large[k] ? VOTE.coloured : r.lean[k] < MOSTLY * r.area[k] ? cost : 0;
    verdict[k] = !sure && field[k] > least ? STROKE.hand : STROKE.print;
  }
  // The tip of a stroke, where the network is less sure, is no print of its own: crumbs go with what they touch.
  const crumb = CRUMB * scale * scale;
  const beside = new Uint8Array(r.count + 1);
  for (let e = 0; e < together.seams.length; e += 3) {
    const k = together.seams[e];
    const l = together.seams[e + 1];
    if (r.area[k] < crumb && r.area[l] >= crumb) beside[k] |= verdict[l];
    if (r.area[l] < crumb && r.area[k] >= crumb) beside[l] |= verdict[k];
  }
  for (let k = 1; k <= r.count; k++) if (beside[k] === STROKE.hand || beside[k] === STROKE.print) verdict[k] = beside[k];
  const n = W * H;
  const out = new Uint8Array(n);
  for (let i = 0; i < n; i++) if (r.at[i]) out[i] = verdict[r.at[i]];
  // A sign that lies whole under a stroke touches no print that could take it back (below): what the network is sure of
  // stays. Not where the ink has a colour, or the gray of this page's pencil, which know better.
  const under = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const k = r.at[i];
    if (out[i] === STROKE.hand && !r.kind[k] && r.lean[k] <= 0 && print[i] >= (hand[i] >= BOTH ? VOTE.under : VOTE.alone)) under[i] = 1;
  }
  const patches = regionsOf(under, W, H);
  const size = new Uint32Array(patches.count + 1);
  for (let i = 0; i < n; i++) size[patches.at[i]]++;
  for (let i = 0; i < n; i++) if (under[i] && size[patches.at[i]] >= VOTE.patch * scale * scale) out[i] = STROKE.print;
  // Where a pen touches print, print takes back what the network calls print, a few pixels deep, and
  // all that is much darker than the rest of the stroke: black letters under a pencil. But not ink in
  // another colour than its own: a blue pen across a red stamp is darkest there, and still the pen.
  // (beyond 255 for a pen as black as print: there darkness says nothing)
  const darker = Uint16Array.from(r.tone, (t) => 8 * t + 70);
  const touches = (i: number, what: number): boolean => (i > 0 && out[i - 1] === what) || (i + 1 < n && out[i + 1] === what) || (i >= W && out[i - W] === what) || (i + W < n && out[i + W] === what);
  /** Colour of the print that a pixel fell to. */
  const taker = new Uint8Array(n);
  let front: number[] = [];
  for (let i = 0; i < n; i++) {
    if (out[i] !== STROKE.print || !touches(i, STROKE.hand)) continue;
    taker[i] = r.kind[r.at[i]];
    front.push(i);
  }
  for (let depth = Math.round(VOTE.seam * scale); front.length; depth--) {
    const next: number[] = [];
    for (const i of front) {
      for (const j of [i - 1, i + 1, i - W, i + W]) {
        if (j < 0 || j >= n || out[j] !== STROKE.hand) continue;
        const kind = r.kind[r.at[j]];
        if (kind && taker[i] && kind !== taker[i]) continue;
        if (dark[j] < darker[r.at[j]] && (depth <= 0 || (print[j] <= hand[j] && print[j] < BOTH))) continue;
        out[j] = STROKE.print;
        taker[j] = taker[i];
        next.push(j);
      }
    }
    front = next;
  }
  return out;
}

/** Pixels of `mask` in lines: at most `thin` across and at least `long` in one piece along. Where two lines cross counts too. */
export function thinLines(mask: Uint8Array, W: number, H: number, thin: number, long: number): Uint8Array {
  const out = new Uint8Array(W * H);
  /** Marks what is in long runs along x (1) and along y (2). */
  const along = new Uint8Array(W * H);
  /** Every run of pixels for which `on` holds: its first index, step and length. */
  const runs = (alongX: boolean, on: (i: number) => boolean, each: (i: number, step: number, n: number) => void): void => {
    const [lines, length, first, step] = alongX ? [H, W, W, 1] : [W, H, 1, W];
    for (let l = 0; l < lines; l++) {
      let n = 0;
      for (let x = 0, i = l * first; x <= length; x++, i += step) {
        if (x < length && on(i)) n++;
        else if (n) {
          each(i - n * step, step, n);
          n = 0;
        }
      }
    }
  };
  const inside = (i: number): boolean => mask[i] > 0;
  for (const bit of [1, 2]) {
    runs(bit === 1, inside, (i, s, n) => {
      if (n >= long) for (let k = 0; k < n; k++) along[i + k * s] |= bit;
    });
  }
  for (const bit of [1, 2]) {
    runs(bit === 2, inside, (i, s, n) => {
      if (n <= thin) for (let k = 0; k < n; k++) if (along[i + k * s] & bit) out[i + k * s] = 1;
    });
  }
  // Long both ways and thin in neither: a band, or, when there is little of it, a crossing.
  const small = new Uint8Array(W * H);
  const both = (i: number): boolean => along[i] === 3 && !out[i];
  for (const bit of [1, 2]) {
    runs(bit === 1, both, (i, s, n) => {
      if (n <= thin) for (let k = 0; k < n; k++) small[i + k * s] |= bit;
    });
  }
  for (let i = 0; i < out.length; i++) if (small[i] === 3) out[i] = 1;
  return out;
}

/** Which way the printed line under a pixel runs. */
export const RULE = { none: 0, alongX: 1, alongY: 2 } as const;

/**
 * Pixels where writing covers a printed line (a blank's underline, a table): `line` marks sure
 * print, `over` writing. A line is a straight run of print at least `minLen` long whose gaps are
 * writing, none longer than `maxGap`.
 */
export function coveredRules(line: Uint8Array, over: Uint8Array, W: number, H: number, minLen: number, maxGap: number): Uint8Array {
  const out = new Uint8Array(W * H);
  const walk = (outer: number, inner: number, first: number, step: number, value: number): void => {
    for (let o = 0; o < outer; o++) {
      const base = o * first;
      let start = -1;
      let last = -1;
      let on = 0;
      let plain = 0;
      for (let k = 0; k <= inner; k++) {
        const i = base + k * step;
        if (k < inner && line[i]) {
          if (start < 0) {
            start = k;
            on = 0;
          }
          last = k;
          plain = 0;
          on++;
          continue;
        }
        if (start < 0) continue;
        if (k < inner) {
          if (!over[i]) plain++;
          if (plain <= 1 && k - last <= maxGap) continue;
        }
        if (last - start + 1 >= minLen && on >= 0.5 * (last - start + 1)) {
          for (let t = start; t <= last; t++) if (over[base + t * step] && !line[base + t * step]) out[base + t * step] = value;
        }
        start = -1;
      }
    }
  };
  walk(W, H, 1, W, RULE.alongY);
  walk(H, W, W, 1, RULE.alongX);
  return out;
}
