/**
 * Everything in a photo that looks like one given thing.
 *
 * Three witnesses are heard at every place: the rings around it (`ringfield.ts`), a small picture of
 * the thing laid on it (`stencil.ts`), and its outline (`outline.ts`). At first they only know the
 * example, which is also special in some ways: the light on it, what lies beside it. The surest finds
 * then serve as further examples, twice, so that what all have in common decides in the end. What is
 * usual in size is learned too, as something that changes evenly over the photo.
 */
import { lineIn, type Outline, raysFrom, strongOf } from "./outline.ts";
import type { Thing } from "./piece.ts";
import { answer, describe, DIMS, type Field, type Judge, judge, type Kind, kindOf, type Peak, peaksOf, SIZES, solve, type Stats, statsOf, strangeness } from "./ringfield.ts";
import { dot, type Lay, layOn, lift, placesOf, type Stencil } from "./stencil.ts";
import { cos, sin } from "./trig.ts";
import type { Point } from "../types.ts";
import { clamp, imax, imin, median, smoothstep } from "./util.ts";

/** An ellipse, in cells. */
interface Shape {
  x: number;
  y: number;
  long: number;
  across: number;
  angle: number;
}

/** A find. */
export interface Pose extends Lay, Shape {
  /** How much its outline is like that of the example, up to 1. */
  rim: number;
  /** All witnesses together: about 1 for a thing like the others, less for anything else. */
  score: number;
}

export interface Found {
  sure: Pose[];
  unsure: Pose[];
  /** How clearly the things stand out from everything else, 0…1. */
  clear: number;
}

/** What is known about the things: from the example alone at first, then from the surest finds. */
interface Idea {
  judge: Judge;
  kind: Kind;
  stencil: Stencil;
  /** Their usual size at each place, and what it costs to differ from it. */
  usual: (x: number, y: number) => number;
  strict: number;
  /** Which of the `SIZES` are looked at. */
  sizes: [number, number];
}

/** Sizes looked at at first: 0.7 to 1.4 times the example. */
const COMMON: [number, number] = [2, 6];
/** Most places where things are looked for by their outline alone. */
const GRID = 12000;

/** Most places that are looked at closely: at first the best ones will do, in the end all that may be a find. */
const FEW = 600;
const MANY = 2500;

const NOTHING: Found = { sure: [], unsure: [], clear: 0 };

/** `inside` says where (in cells) things are looked for; what lies elsewhere isn't learned from either. */
export function alike(f: Field, example: Thing, inside: (p: Point) => boolean = () => true): Found {
  // what this picture is like: places all over
  const spread = (step: number, where: typeof inside): number[] => {
    const out: number[] = [];
    for (let y = step / 2; y < f.h; y += step) for (let x = step / 2; x < f.w; x += step) if (where({ x, y })) out.push(x, y);
    return out;
  };
  const step = Math.max(1, Math.sqrt((f.w * f.h) / 4000));
  let places = spread(step, inside);
  if (places.length < 4000) places = spread(Math.max(1, step * Math.sqrt(places.length / 8000)), inside);
  if (places.length < 800) places = spread(step, () => true);
  const seen = describe(f, 1, places);
  const rest = statsOf(seen);

  const own = ownLook(f, example);
  let idea: Idea = { judge: judge(own.rings, rest.mean, rest.cov, 0.05), kind: kindOf(own.rings, rest.cov), stencil: own.stencil, usual: () => 1, strict: 0.8, sizes: COMMON };
  const rim = rimOf(f, example, places);
  // a spot on a bare table or wall: no outline there that any other place wouldn't have too, or just
  // the edge of something beside it
  if (example.clear < 0.6 && (rim.trust < 0.08 || rim.even < 0.22)) return NOTHING;
  const flat = example.narrow > 0.6; // round, or round and seen from the side
  // things with a clear outline are also found by it alone
  const outlined = flat && rim.trust > 0.2 ? byOutline(f, example, rim).filter(inside) : [];
  const gap = 0.6 * Math.max(0.5, example.narrow);
  const look = (least: number, most: number): { finds: Pose[]; lined: boolean } => {
    const peaks = [...peaksOf(f, idea.judge, least, gap, idea.sizes).filter(inside).slice(0, most), ...outlined.map((p) => ({ ...p, score: answer(f, idea.judge, p) }))];
    return weighed(f, example, idea, rim, peaks, own.anyWay, smoothstep(3, 10, outlined.length));
  };

  // the ground close to a thing has an outline only where that thing begins, and so has all that is like it
  const bare = (some: readonly Pose[]): boolean => example.clear < 0.5 && median(some.filter((_, k) => k % Math.ceil(some.length / 80) === 0).map((p) => rim.at(p).even)) < 0.42;

  let { finds, lined } = look(0.3, FEW);
  for (const most of [FEW, MANY]) {
    const good = pick(finds, lined);
    if (good.length < 3) break;
    if (bare(good)) return NOTHING;
    idea = learned(f, own, good, places, rest, flat);
    ({ finds, lined } = look(0.2, most));
  }
  finds = finds.filter(inside); // (they may have moved a little)
  const cut = cutOf(finds);
  // without a clean cut better a few too few, which are shown as unsure, than many that have to be taken away
  const limit = cut.limit + 0.25 * (cut.bulk - cut.limit) * smoothstep(0.02, 0.4, cut.blur);
  const sure = finds.filter((p) => p.score >= limit);
  // an unevenness of a bare surface, and thousands of others like it: for the rings they are hardly
  // different from the rest, and neither do they all have the same picture inside the same outline
  if (example.clear < 0.5 && apart(f, idea.judge, sure, seen) < 3.5 && !(rim.trust > 0.4 && median(sure.map((p) => p.fit)) > 0.7)) return NOTHING;
  if (bare(sure)) return NOTHING;
  return { sure, unsure: finds.filter((p) => p.score < limit && p.score > limit - 0.25).slice(0, imax(40, sure.length >> 3)), clear: clamp(1 - cut.blur, 0, 1) };
}

/** How far the finds are from the rest of the picture for the rings, in units of how much the rest differs. */
function apart(f: Field, g: Judge, finds: readonly Pose[], seen: Float32Array): number {
  const rest: number[] = [];
  for (let j = 0; j < seen.length; j += DIMS) {
    let v = -g.offset;
    for (let k = 0; k < DIMS; k++) v += g.weights[k] * seen[j + k];
    rest.push(v);
  }
  const usual = median(rest);
  const differs = 1.48 * median(rest.map((v) => Math.abs(v - usual)));
  return (median(finds.slice(0, 200).map((p) => answer(f, g, p))) - usual) / (differs + 1e-6);
}

/** The example as the rings see it, and a picture of it. */
interface OwnLook {
  rings: Float64Array;
  stencil: Stencil;
  /** It looks the same however it is turned. */
  anyWay: boolean;
}

function ownLook(f: Field, example: Thing): OwnLook {
  const x = example.x * f.scale - 0.5;
  const y = example.y * f.scale - 0.5;
  // also a little beside, larger and smaller, so that not every cell counts
  const near: number[] = [];
  for (let v = -1; v <= 1; v++) for (let u = -1; u <= 1; u++) near.push(x + u, y + v);
  const rings = new Float64Array(DIMS);
  for (const s of [0.93, 1, 1.07]) describe(f, s, near).forEach((v, j) => (rings[j % DIMS] += v / 27));
  const places = placesOf(f.radius / example.narrow, f.radius * example.narrow, f.radius);
  const values = new Float32Array((places.length / 2) * 3);
  lift(f, places, x, y, 1, example.angle, values);
  const other = new Float32Array(values.length);
  let anyWay = true;
  for (let k = 1; k < 12 && anyWay; k++) {
    lift(f, places, x, y, 1, example.angle + (k * Math.PI) / 6, other);
    anyWay = dot(other, values) > 0.72;
  }
  return { rings, stencil: { places, values }, anyWay };
}

/** What the surest finds have in common, together with the example. */
function learned(f: Field, own: OwnLook, good: readonly Pose[], places: readonly number[], rest: Stats, flat: boolean): Idea {
  const n = good.length;
  const v = new Float32Array(n * DIMS);
  good.forEach((p, j) => v.set(describe(f, p.size, [p.x, p.y]), j * DIMS));
  const things = statsOf(v);
  // the rest: what is not near any of them
  const away: number[] = [];
  for (let j = 0; j < places.length; j += 2) if (!good.some((p) => Math.hypot(p.x - places[j], p.y - places[j + 1]) < 0.35 * f.radius * p.size)) away.push(places[j], places[j + 1]);
  const other = away.length > 400 ? statsOf(describe(f, 1, away)) : rest;
  // (few examples say little about how much things differ: that is taken from the rest then)
  const share = (0.5 * n) / (n + 12);
  const cov = other.cov.map((c, k) => c * (1 - share) + things.cov[k] * share);
  const mean = things.mean.map((m, k) => (m * n + own.rings[k] * 2) / (n + 2));
  const inside = 0.9 - 6 / (n + 12);
  const kind = kindOf(things.mean, things.cov.map((c, k) => inside * c + (1 - inside) * other.cov[k]));

  const { places: frame, values } = own.stencil;
  const sum = values.map((q) => 2 * q);
  const one = new Float32Array(sum.length);
  for (const p of good) {
    lift(f, frame, p.x, p.y, p.size, p.angle, one);
    for (let i = 0; i < sum.length; i++) sum[i] += one[i];
  }
  const k = 1 / Math.sqrt(dot(sum, sum) || 1);

  const { at: usual, spread } = sizesOf(f, good);
  const corners = [usual(0, 0), usual(f.w, 0), usual(0, f.h), usual(f.w, f.h)];
  const more = Math.exp(1.2 * Math.sqrt(spread));
  const [least, most] = [Math.min(...corners) / more, Math.max(...corners) * more];
  const sizes: [number, number] = [least < 0.8 && flat ? 0 : COMMON[0], most > 1.25 && flat ? SIZES.length - 1 : COMMON[1]];
  return { judge: judge(mean, other.mean, cov, 0.03), kind, stencil: { places: frame, values: sum.map((q) => q * k) }, usual, strict: 0.05 / (spread + 0.06), sizes };
}

/** The peaks as finds, each thing once, with what all witnesses say about them. */
function weighed(f: Field, example: Thing, idea: Idea, rim: Rim, peaks: readonly Peak[], anyWay: boolean, outlined: number): { finds: Pose[]; lined: boolean } {
  const { usual, strict } = idea;
  const poses = peaks.map((p): Pose => {
    const q = layOn(f, idea.stencil, p, anyWay ? example.angle : undefined);
    return { ...q, long: (f.radius / example.narrow) * q.size, across: f.radius * example.narrow * q.size, rim: 0, score: p.score };
  });
  const half = imax(1, poses.length >> 1);
  const fit = Math.max(0.5, median(poses.slice(0, half).map((p) => p.fit)));
  const strange = poses.map((p) => strangeness(idea.kind, describe(f, p.size, [p.x, p.y])));
  const common = Math.max(0.1, median(strange.slice(0, half)));
  const looks = poses.map((p, j) => 0.25 * clamp(p.score, 0, 1.1) + 0.25 * clamp(p.fit / fit, 0, 1.1) + 0.5 * clamp(1 - 0.35 * Math.log(strange[j] / common), 0, 1.1));
  const bySize = (p: { x: number; y: number; size: number }): number => strict * Math.log(p.size / usual(p.x, p.y)) ** 2;
  const plain = onceEach(f, poses.map((p, j) => ({ ...p, score: looks[j] - bySize(p) })));
  if (!rim.trust || plain.length < 3) return { finds: plain, lined: false };

  // Has what looks most like the example also an outline like it? Then others need one too.
  const top = plain.slice(0, clamp(Math.ceil(plain.length / 3), 5, 60));
  const share = Math.max(0.65 * outlined, top.reduce((q, p) => q + smoothstep(0.2, 0.7, rim.at(p).alike) / top.length, 0));
  const weight = rim.trust * smoothstep(0.3, 0.8, share);
  if (weight < 0.05) return { finds: plain, lined: false };
  const mixed = poses.map((p, j): Pose => {
    const o = rim.at(p);
    const good = smoothstep(0.2, 0.7, o.alike);
    // (round things may look oval from the side: the outline knows)
    const size = Math.sqrt(o.long * o.across) / f.radius;
    const moved = Math.hypot(o.x - p.x, o.y - p.y) / (f.radius * p.size);
    const at = example.narrow > 0.6 && o.alike > 0.6 && moved < 0.4 && Math.abs(Math.log(size / p.size)) < 0.35 ? { x: o.x, y: o.y, size, long: o.long, across: o.across, angle: o.angle } : p;
    return { ...p, ...at, rim: o.alike, score: looks[j] + weight * (good * Math.max(0, 1 - looks[j]) + good - 1) - bySize(at) };
  });
  return { finds: onceEach(f, mixed), lined: weight > 0.2 };
}

// ---------------------------------------------------------------------------------------------
// Outlines
// ---------------------------------------------------------------------------------------------

/** What the outline at a place says: how much it is like that of the example, and where it lies. */
interface Rim {
  /** Most that a missing outline costs: the more, the better it tells the example from other places. */
  trust: number;
  /** How even the outline of the example is (see `Outline`). */
  even: number;
  at: (p: Shape, finely?: Finely) => Shape & { alike: number; even: number };
}

/** Number of rays, and of distances on them. */
interface Finely {
  turns: number;
  grow: number;
  count: number;
}
const FINE: Finely = { turns: 40, grow: 1.055, count: 20 };
const ROUGH: Finely = { turns: 20, grow: 1.08, count: 14 };

function rimOf(f: Field, example: Thing, places: readonly number[]): Rim {
  const k = f.patches.scale / f.scale;
  let strong = 0;
  let toward: number[] | undefined;
  const look = (p: Shape, { turns, grow, count }: Finely = FINE): Outline | null => {
    const at = { x: (p.x + 0.5) * k - 0.5, y: (p.y + 0.5) * k - 0.5, long: p.long * k, across: p.across * k, angle: p.angle };
    if (!(at.x >= 0 && at.y >= 0 && at.x < f.patches.w && at.y < f.patches.h)) return null;
    const rays = raysFrom(f.patches, at, turns, 0.58, grow, count);
    return lineIn(rays, { strong: strong || strongOf(rays), reach: 4, cost: (d) => 0.1 * (d / (count / 2) - 1) ** 2, toward, least: strong ? 0.25 : 0 });
  };
  const shape = { long: f.radius / example.narrow, across: f.radius * example.narrow, angle: example.angle };
  const here = { x: example.x * f.scale - 0.5, y: example.y * f.scale - 0.5, ...shape };
  let own = look(here);
  if (!own) return { trust: 0, even: 0, at: (p) => ({ ...p, alike: 0, even: 0 }) };
  // if the colour changes the same way all around, only such lines count: the wall of a pipe has two sides
  const size = Math.hypot(...own.change);
  if (size > 0.4 * own.strong) toward = own.change.map((v) => v / size);
  strong = 0.7 * own.strong;
  own = look(here) ?? own;
  const { off, change } = own;
  const all = change[0] ** 2 + change[1] ** 2 + change[2] ** 2 + 1;
  // closed, as even as that of the example, and with the same change of colour from inside to outside
  const at: Rim["at"] = (p, finely) => {
    const o = look(p, finely);
    if (!o) return { ...p, alike: 0, even: 0 };
    const same = (change[0] * o.change[0] + change[1] * o.change[1] + change[2] * o.change[2]) / all;
    const alike = o.closed * Math.exp(-Math.max(0, o.off - off) / 0.08) * clamp(1.5 * same, 0, 1);
    return { alike, even: o.even, x: (o.x + 0.5) / k - 0.5, y: (o.y + 0.5) / k - 0.5, long: o.long / k, across: o.across / k, angle: o.angle };
  };
  // (some of the places lie on further things: the lower part says what the rest is like)
  const any: number[] = [];
  for (let j = 0; j < places.length; j += 2 * Math.ceil(places.length / 400)) any.push(at({ x: places[j], y: places[j + 1], ...shape }).alike);
  any.sort((a, b) => a - b).splice(Math.ceil(0.7 * any.length));
  const mean = any.reduce((s, v) => s + v, 0) / any.length;
  const sd = Math.sqrt(any.reduce((s, v) => s + (v - mean) ** 2, 0) / any.length);
  return { trust: 0.5 * smoothstep(1.5, 5, (at(here).alike - mean) / (sd + 0.05)), even: own.even, at };
}

/**
 * Round things found by their outline alone, in photos of a few large ones: there the rings have
 * little to learn from, and the outline tells most. (In photos of many small ones it is the other way
 * round, and there would be too many places to try.)
 */
function byOutline(f: Field, example: Thing, rim: Rim): Pick<Peak, "x" | "y" | "size">[] {
  const step = 0.45 * f.radius;
  const sizes = [0.5, 0.71, 1, 1.41, 2];
  if ((f.w * f.h * sizes.length) / step ** 2 > GRID) return [];
  const all: { x: number; y: number; size: number; alike: number }[] = [];
  for (const s of sizes) {
    for (let y = step / 2; y < f.h; y += step * s) {
      for (let x = step / 2; x < f.w; x += step * s) {
        let o = rim.at({ x, y, long: (s * f.radius) / example.narrow, across: s * f.radius * example.narrow, angle: example.angle }, ROUGH);
        if (o.alike < 0.4) continue;
        o = rim.at(o); // (once more, from its middle)
        if (o.alike > 0.6) all.push({ x: o.x, y: o.y, size: Math.sqrt(o.long * o.across) / f.radius, alike: o.alike });
      }
    }
  }
  all.sort((a, b) => b.alike - a.alike);
  const out: typeof all = [];
  for (const p of all) if (!out.some((o) => Math.hypot(o.x - p.x, o.y - p.y) < 0.5 * f.radius * Math.min(o.size, p.size) && Math.abs(Math.log(o.size / p.size)) < 0.3)) out.push(p);
  return out;
}

// ---------------------------------------------------------------------------------------------
// Choosing
// ---------------------------------------------------------------------------------------------

/**
 * The surest finds first, each with ground of its own: what shares much of it with a surer one is
 * the same thing seen again, and what shares a little is less sure.
 */
function onceEach(f: Field, poses: Pose[]): Pose[] {
  poses.sort((a, b) => b.score - a.score);
  const owner = new Int32Array(f.w * f.h);
  const size: number[] = [0];
  const under = new Int32Array(f.w * f.h);
  const out: Pose[] = [];
  for (const p of poses) {
    const [c, s] = [cos(p.angle), sin(p.angle)];
    const [a, b] = [0.95 * p.long, 0.95 * p.across];
    const ry = Math.sqrt((a * s) ** 2 + (b * c) ** 2);
    const rx = Math.sqrt((a * c) ** 2 + (b * s) ** 2);
    const shared = new Map<number, number>();
    let n = 0;
    let used = 0;
    for (let y = imax(0, Math.ceil(p.y - ry)); y <= imin(f.h - 1, Math.floor(p.y + ry)); y++) {
      for (let x = imax(0, Math.ceil(p.x - rx)); x <= imin(f.w - 1, Math.floor(p.x + rx)); x++) {
        const [u, v] = [x - p.x, y - p.y];
        if (((u * c + v * s) / a) ** 2 + ((v * c - u * s) / b) ** 2 > 1) continue;
        const o = owner[y * f.w + x];
        if (o) {
          used++;
          shared.set(o, (shared.get(o) ?? 0) + 1);
        } else under[n++] = y * f.w + x;
      }
    }
    const all = n + used;
    if (!all || used > 0.45 * all) continue;
    let same = false;
    for (const [o, k] of shared) if (k > 0.35 * Math.min(all, size[o])) same = true;
    if (same) continue;
    for (let k = 0; k < n; k++) owner[under[k]] = size.length;
    size.push(all);
    p.score *= 1 - 1.5 * Math.max(0, used / all - 0.05);
    out.push(p);
  }
  return out.sort((a, b) => b.score - a.score);
}

/**
 * The size that is usual at each place, and how much things differ from it (variance of the
 * logarithm). Seen at an angle they get smaller evenly in one direction: a plane through the
 * logarithms of their sizes, fitted so that a few wrong finds don't count.
 */
function sizesOf(f: Field, finds: readonly Pose[]): { at: (x: number, y: number) => number; spread: number } {
  const v = finds.map((p) => Math.log(p.size));
  const n = v.length;
  const xs = finds.map((p) => p.x / f.w - 0.5);
  const ys = finds.map((p) => p.y / f.h - 0.5);
  let plane = [median(v), 0, 0];
  const off = (j: number): number => v[j] - plane[0] - plane[1] * xs[j] - plane[2] * ys[j];
  for (let turn = 0; turn < 8 && n >= 8; turn++) {
    const rest = v.map((_, j) => Math.abs(off(j)));
    const s = Math.max(0.04, 2.5 * median(rest));
    // (a small pull to "all alike", so that few finds don't bend it)
    const A = Float64Array.from([1e-6, 0, 0, 0, 0.3, 0, 0, 0, 0.3]);
    const b = new Float64Array(3);
    for (let j = 0; j < n; j++) {
      const w = 1 / (1 + (rest[j] / s) ** 2);
      const row = [1, xs[j], ys[j]];
      for (let r = 0; r < 3; r++) {
        b[r] += w * row[r] * v[j];
        for (let c = 0; c < 3; c++) A[3 * r + c] += w * row[r] * row[c];
      }
    }
    plane = [...solve(A, b)];
  }
  let spread = 0;
  for (let j = 0; j < n; j++) spread += off(j) ** 2 / n;
  return { at: (x, y) => Math.exp(clamp(plane[0] + plane[1] * (x / f.w - 0.5) + plane[2] * (y / f.h - 0.5), -0.9, 0.9)), spread };
}

/**
 * Finds to learn from: the better part of those above the limit, with an outline if that counts. When
 * there is no clean cut, only the very best: a few wrong ones among them would bring in more of their
 * kind in the next round.
 */
function pick(finds: readonly Pose[], lined: boolean): Pose[] {
  const cut = cutOf(finds);
  const above = finds.filter((p) => p.score >= Math.max(cut.limit, 0.5) && (!lined || p.rim > 0.5));
  const part = 0.7 - 0.35 * smoothstep(0.02, 0.3, cut.blur);
  return above.slice(0, imax(imin(above.length, 12), imin(cut.blur > 0.15 ? 30 : 400, Math.ceil(above.length * part))));
}

/**
 * Where to stop: at the emptiest place below the bulk of the finds, not far from where it usually is.
 * `blur` says how empty that place is compared with the bulk: 0 is a clean cut, near 1 none at all.
 */
function cutOf(finds: readonly Pose[]): { limit: number; bulk: number; blur: number } {
  const all = finds.filter((p) => p.score > 0.25).map((p) => p.score);
  const near = (t: number): number => {
    let s = 0;
    for (const v of all) s += Math.exp(-(((v - t) / 0.045) ** 2));
    return s;
  };
  let bulk = 0.5;
  for (let t = 0.5, most = 0; t < 1.1; t += 0.02) {
    const v = near(t) * t * t;
    if (v > most) [most, bulk] = [v, t];
  }
  let limit = 0.5;
  for (let t = 0.34, least = Infinity; t <= bulk - 0.06; t += 0.01) {
    const cost = (near(t) + 0.3) * (1 + ((t - 0.58) / 0.18) ** 2);
    if (cost < least) [least, limit] = [cost, t];
  }
  return { limit, bulk, blur: near(limit) / Math.max(1, near(bulk)) };
}
