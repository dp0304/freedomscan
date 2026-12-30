/**
 * Smart eraser (擦除): the user brushes over something, draws a box or taps, and it is gone — the ink
 * itself, not a patch of the page. Table lines and rules that run through stay, neighbouring print
 * is not nibbled at, and what comes to light is the page's own paper (light, shadow, grain) or, in a
 * photo, more of the photo (see inpaint.ts).
 */
import { connectedRuns, type Runs } from "./internal/components.ts";
import { maxRect } from "./internal/morph.ts";
import { native } from "./internal/native.ts";
import { packedPixels } from "./internal/resample.ts";
import { findDividers, findRules, type Rule, ruleAt, ruleStrip } from "./internal/rules.ts";
import { type Box, type Sheet, sheetOf } from "./internal/sheet.ts";
import { assertImage, clamp, fail } from "./internal/util.ts";
import { fillHole } from "./inpaint.ts";
import type { Point, Rect, RgbaImage } from "./types.ts";

/** What to erase; give one or several of these (coordinates in image pixels). */
export interface EraseTarget {
  /** Brush strokes. */
  strokes?: readonly { points: readonly Point[]; radius: number }[];
  /** Boxes: everything inside goes. */
  boxes?: readonly Rect[];
  /** A brush mask of the image's size, painted by the app (≥ 128 = brushed). */
  mask?: Uint8Array | Uint8ClampedArray;
  /** A tap: the word, stamp, line or drawing under the finger. */
  tap?: Point;
}

export interface EraseOptions {
  /**
   * true (default): the brush means the ink under it. false: exactly the brushed area is filled,
   * whatever it shows (lines still run on).
   */
  snap?: boolean;
  /**
   * What goes is a line of text (default false). In a small cut-out of a page the borders of a cell can
   * look like a picture; where most of the line stands on paper, all of it does.
   */
  text?: boolean;
}

export interface EraseResult {
  image: RgbaImage;
  /** What was taken away: 255 = replaced (image size). Empty when there was nothing to erase. */
  mask: Uint8Array;
  /** Bounds of the mask, or null when nothing was erased. */
  bounds: Rect | null;
}

/** Erase what the target means and fill in what is behind it. */
export function erase(img: RgbaImage, target: EraseTarget, opts: EraseOptions = {}): EraseResult {
  assertImage(img, "erase");
  checkTarget(img, target, "erase");
  const done = native()?.erased(img, target, opts, true);
  if (done) return { ...done, image: done.image ?? { ...img, data: img.data.slice() } };
  const out = new Int32Array(packedPixels(img.data));
  const mask = new Uint8Array(img.width * img.height);
  const plan = select(img, target, opts);
  if (plan) {
    fillHole(plan.sheet, plan.hole, plan.rules, plan.photo, out);
    copyBack(plan, mask, img.width);
  }
  return { image: { width: img.width, height: img.height, data: new Uint8ClampedArray(out.buffer) }, mask, bounds: plan ? boundsOf(plan) : null };
}

/** Only the selection, e.g. to show it before erasing (255 = would go). */
export function eraseMask(img: RgbaImage, target: EraseTarget, opts: EraseOptions = {}): Uint8Array {
  assertImage(img, "eraseMask");
  checkTarget(img, target, "eraseMask");
  const done = native()?.erased(img, target, opts, false);
  if (done) return done.mask;
  const mask = new Uint8Array(img.width * img.height);
  const plan = select(img, target, opts);
  if (plan) copyBack(plan, mask, img.width);
  return mask;
}

interface Plan {
  sheet: Sheet;
  hole: Uint8Array;
  /** Rules that stay and are drawn through the hole. */
  rules: Rule[];
  /** 1 where the hole lies in a picture. */
  photo: Uint8Array | null;
}

function copyBack({ sheet: { box, w, h }, hole }: Plan, mask: Uint8Array, W: number): void {
  for (let y = 0; y < h; y++) mask.set(hole.subarray(y * w, (y + 1) * w), (y + box.y0) * W + box.x0);
}

function boundsOf({ sheet: { box, w, h }, hole }: Plan): Rect | null {
  let x0 = w;
  let y0 = h;
  let x1 = -1;
  let y1 = -1;
  for (let y = 0, i = 0; y < h; y++) {
    for (let x = 0; x < w; x++, i++) {
      if (!hole[i]) continue;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      y1 = y;
    }
  }
  return x1 < 0 ? null : { x: box.x0 + x0, y: box.y0 + y0, width: x1 - x0 + 1, height: y1 - y0 + 1 };
}

function checkTarget({ width, height }: RgbaImage, { strokes, mask }: EraseTarget, fn: string): void {
  if (strokes?.some(({ radius }) => !(radius > 0))) fail(fn, "a stroke needs a radius > 0");
  if (mask && mask.length !== width * height) fail(fn, "the mask must have one byte per pixel of the image");
}

/** Bounds of the target in whole pixels; null when it is empty or outside the image. */
function reachOf(img: RgbaImage, t: EraseTarget): Box | null {
  const { width: W, height: H } = img;
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  const add = (a: number, b: number, c: number, d: number): void => {
    x0 = Math.min(x0, a);
    y0 = Math.min(y0, b);
    x1 = Math.max(x1, c);
    y1 = Math.max(y1, d);
  };
  for (const { points, radius } of t.strokes ?? []) {
    for (const p of points) add(p.x - radius, p.y - radius, p.x + radius, p.y + radius);
  }
  for (const b of t.boxes ?? []) add(b.x, b.y, b.x + b.width, b.y + b.height);
  if (t.mask) {
    for (let y = 0, i = 0; y < H; y++) {
      for (let x = 0; x < W; x++, i++) {
        if (t.mask[i] < 128) continue;
        if (x < x0) x0 = x;
        if (x + 1 > x1) x1 = x + 1;
        if (y < y0) y0 = y;
        if (y + 1 > y1) y1 = y + 1;
      }
    }
  }
  const box = { x0: Math.max(0, Math.floor(x0)), y0: Math.max(0, Math.floor(y0)), x1: Math.min(W, Math.ceil(x1)), y1: Math.min(H, Math.ceil(y1)) };
  return box.x1 > box.x0 && box.y1 > box.y0 ? box : null;
}

const grown = (b: Box, m: number, W: number, H: number): Box => ({
  x0: Math.max(0, b.x0 - m),
  y0: Math.max(0, b.y0 - m),
  x1: Math.min(W, b.x1 + m),
  y1: Math.min(H, b.y1 + m),
});

/** The target painted into a mask of the box (1 = brushed, 2 = boxed). */
function paintTarget(img: RgbaImage, box: Box, t: EraseTarget): Uint8Array {
  const w = box.x1 - box.x0;
  const h = box.y1 - box.y0;
  const area = new Uint8Array(w * h);
  for (const { points, radius } of t.strokes ?? []) {
    for (let k = 0; k < points.length; k++) {
      const a = points[Math.max(0, k - 1)];
      const b = points[k];
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const len2 = dx * dx + dy * dy;
      const r2 = radius * radius;
      const X0 = Math.max(0, Math.floor(Math.min(a.x, b.x) - radius) - box.x0);
      const X1 = Math.min(w - 1, Math.ceil(Math.max(a.x, b.x) + radius) - box.x0);
      const Y0 = Math.max(0, Math.floor(Math.min(a.y, b.y) - radius) - box.y0);
      const Y1 = Math.min(h - 1, Math.ceil(Math.max(a.y, b.y) + radius) - box.y0);
      for (let y = Y0; y <= Y1; y++) {
        const py = y + box.y0 + 0.5 - a.y;
        for (let x = X0; x <= X1; x++) {
          const px = x + box.x0 + 0.5 - a.x;
          const u = len2 > 0 ? clamp((px * dx + py * dy) / len2, 0, 1) : 0;
          const ex = px - u * dx;
          const ey = py - u * dy;
          if (ex * ex + ey * ey <= r2) area[y * w + x] = 1;
        }
      }
    }
  }
  for (const b of t.boxes ?? []) {
    const X0 = clamp(Math.round(b.x) - box.x0, 0, w);
    const X1 = clamp(Math.round(b.x + b.width) - box.x0, 0, w);
    for (let y = clamp(Math.round(b.y) - box.y0, 0, h); y < clamp(Math.round(b.y + b.height) - box.y0, 0, h); y++) area.fill(2, y * w + X0, y * w + X1);
  }
  if (t.mask) {
    for (let y = 0; y < h; y++) {
      const o = (y + box.y0) * img.width + box.x0;
      for (let x = 0; x < w; x++) if (t.mask[o + x] >= 128) area[y * w + x] = 1;
    }
  }
  return area;
}

function select(img: RgbaImage, t: EraseTarget, { snap = true, text = false }: EraseOptions): Plan | null {
  const side = Math.max(img.width, img.height);
  const strip = ruleStrip(side);
  if (t.tap && !t.strokes?.length && !t.boxes?.length && !t.mask) return selectTap(img, t.tap, strip);
  const reach = reachOf(img, t);
  if (!reach) return null;
  // enough around it to follow lines out of the target and to find blank paper
  const box = grown(reach, Math.max(64, 9 * strip), img.width, img.height);
  const area = paintTarget(img, box, t);
  const s = sheetOf(img, box, area);
  if (t.tap) {
    const tapped = selectTap(img, t.tap, strip);
    if (tapped) merge(area, s, tapped);
  }
  const { w, h } = s;
  const photo = pictureUnder(s, area, text ? 0.5 : 0);
  const all = rulesOf(s, strip, area);
  const { keep, drop } = sortRules(all, area, s, strip);
  const hole = new Uint8Array(w * h);
  if (!snap) for (let i = 0; i < hole.length; i++) hole[i] = area[i] ? 255 : 0;
  else pickInk(s, area, photo, keep, drop, hole);
  return hole.includes(255) ? { sheet: s, hole, rules: keep, photo } : null;
}

function rulesOf(s: Sheet, strip: number, veil?: Uint8Array): Rule[] {
  const o = { level: ruleLevel(s), strip, maxThick: ruleThick(s.side), veil };
  const rules = findRules(s.dark, s.w, s.h, o);
  return rules.concat(findDividers(s.dark, s.w, s.h, rules, o));
}

/** Faint printed rules count from lower contrast on than other ink: their length confirms them. */
const ruleLevel = (s: Sheet): number => Math.max(s.base + 5, Math.round(0.75 * s.level));
const ruleThick = (side: number): number => clamp(Math.round(side / 260), 3, 14);

/**
 * 1 where the page has a large picture or fill that is not plain; null when the target touches none, or
 * less of it than `share` of the target.
 */
function pictureUnder(s: Sheet, area: Uint8Array, share: number): Uint8Array | null {
  const { w, h, box, dark, level, fills, model } = s;
  if (!fills.includes(255)) return null;
  const { gw, gh } = model;
  const small = packedPixels(model.small.data);
  const out = new Uint8Array(w * h);
  const m = Math.round(s.side / 40);
  const ring = maxRect(area.map((v) => (v ? 1 : 0)), w, h, m, m);
  // Is the fill plain around the target? How much of it is darker than its surroundings, and how
  // far the light parts are from a plane (a + b x + c y).
  let inside = 0;
  let whole = 0;
  let rough = 0;
  let seen = 0;
  const sum = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  for (let y = 0, i = 0; y < h; y++) {
    const row = Math.min(gh - 1, Math.floor(((y + box.y0 + 0.5) * gh) / s.img.height)) * gw;
    for (let x = 0; x < w; x++, i++) {
      if (area[i]) whole++;
      const c = row + Math.min(gw - 1, Math.floor(((x + box.x0 + 0.5) * gw) / s.img.width));
      if (!fills[c]) continue;
      out[i] = 1;
      if (area[i]) inside++;
      if (!ring[i]) continue;
      seen++;
      if (dark[i] > level + 8) {
        rough++;
        continue;
      }
      const p = small[c];
      const v = 0.3 * (p & 255) + 0.6 * ((p >>> 8) & 255) + 0.1 * ((p >>> 16) & 255);
      const a = (x - w / 2) / 100;
      const b = (y - h / 2) / 100;
      [1, a, b, a * a, a * b, b * b, v, a * v, b * v, v * v].forEach((t, k) => (sum[k] += t));
    }
  }
  if (!inside || inside < share * whole) return null;
  if (rough > 0.3 * seen) return out;
  return planeError(sum) > 0.045 ? out : null;
}

/** RMS distance from the best plane, relative to the mean; from the sums collected above. */
function planeError([n, a, b, aa, ab, bb, v, av, bv, vv]: readonly number[]): number {
  if (n < 10) return 0;
  const [ma, mb, mv] = [a / n, b / n, v / n];
  const [caa, cab, cbb] = [aa / n - ma * ma, ab / n - ma * mb, bb / n - mb * mb];
  const [cav, cbv, cvv] = [av / n - ma * mv, bv / n - mb * mv, vv / n - mv * mv];
  const det = caa * cbb - cab * cab;
  const [ka, kb] = det > 1e-9 ? [(cav * cbb - cbv * cab) / det, (cbv * caa - cav * cab) / det] : [0, 0];
  return Math.sqrt(Math.max(0, cvv - ka * cav - kb * cbv)) / Math.max(1, mv);
}

/**
 * Rules that go on outside the target stay, and so do those that hang on such a rule: the dividers of
 * a table whose cells are cleared. One that is covered from end to end goes when it stands alone in a
 * box, or when the brush followed it: when there is little else under the brush.
 */
function sortRules(rules: readonly Rule[], area: Uint8Array, s: Sheet, strip: number): { keep: Rule[]; drop: Rule[] } {
  const { w, h, dark, level } = s;
  const keep: Rule[] = [];
  const drop: Rule[] = [];
  const covered: { rule: Rule; ink: number; boxed: boolean }[] = [];
  for (const r of rules) {
    let under = 0;
    let boxed = 0;
    for (let t = r.from; t <= r.to; t++) {
      const c = clamp(Math.round(ruleAt(r, t)), 0, (r.horizontal ? h : w) - 1);
      const a = area[r.horizontal ? c * w + t : t * w + c];
      if (a) under++;
      if (a === 2) boxed++;
    }
    const outside = r.to - r.from + 1 - under;
    if (under > 0 && outside < Math.max(0.5 * strip, 0.15 * under)) covered.push({ rule: r, ink: under * r.thick, boxed: boxed === under });
    else keep.push(r);
  }
  if (!covered.length) return { keep, drop };
  const band = new Uint8Array(w * h);
  markRules(rules, w, h, 1, band);
  let other = 0;
  for (let i = 0; i < band.length; i++) if (area[i] && !band[i] && dark[i] >= level) other++;
  const lines = covered.reduce((a, c) => a + c.ink, 0);
  if (other < 0.4 * lines) return { keep, drop: covered.map((c) => c.rule) };
  // the grid: from the rules that stay to those that end on them, and on
  let loose = covered;
  for (let grew = true; grew; ) {
    const rest = loose.filter((c) => !keep.some((k) => meet(c.rule, k)));
    grew = rest.length < loose.length;
    for (const c of loose) if (!rest.includes(c)) keep.push(c.rule);
    loose = rest;
  }
  for (const c of loose) (c.boxed ? drop : keep).push(c.rule);
  return { keep, drop };
}

/** Do two rules cross or touch? */
function meet(a: Rule, b: Rule): boolean {
  if (a.horizontal === b.horizontal) return false;
  const t = ruleAt(b, ruleAt(a, (a.from + a.to) / 2)); // where b is, along a
  const u = ruleAt(a, t); // and a, along b
  const slack = 4 + a.thick + b.thick;
  return t >= a.from - slack && t <= a.to + slack && u >= b.from - slack && u <= b.to + slack;
}

/** Marks the band of a rule. */
function markRules(rules: readonly Rule[], w: number, h: number, value: number, out: Uint8Array): void {
  for (const r of rules) {
    const half = r.thick / 2 + 1;
    const breadth = r.horizontal ? h : w;
    for (let t = Math.max(0, r.from); t <= Math.min((r.horizontal ? w : h) - 1, r.to); t++) {
      const c = ruleAt(r, t);
      for (let y = Math.max(0, Math.round(c - half)); y <= Math.min(breadth - 1, Math.round(c + half)); y++) out[r.horizontal ? y * w + t : t * w + y] = value;
    }
  }
}

/**
 * The ink the target means. Pieces of ink that lie mostly under the brush go entirely, those only
 * grazed stay, large ones (a drawing, a stamp, a word crossed by a pen) lose what is covered.
 */
function pickInk(s: Sheet, area: Uint8Array, photo: Uint8Array | null, keep: readonly Rule[], drop: readonly Rule[], hole: Uint8Array): void {
  const { w, h, dark, level } = s;
  const n = w * h;
  const rule = new Uint8Array(n);
  markRules(keep, w, h, 1, rule);
  const ink = new Uint8Array(n);
  for (let i = 0; i < n; i++) ink[i] = dark[i] >= level && !rule[i] && !photo?.[i] ? 1 : 0;
  const runs = connectedRuns(ink, w, h);
  const total = new Int32Array(runs.count + 1);
  const under = new Int32Array(runs.count + 1);
  const box = componentBoxes(runs, w, h);
  eachRun(runs, h, (y, a, b, c) => {
    total[c] += b - a;
    for (let i = y * w + a, e = y * w + b; i < e; i++) if (area[i]) under[c]++;
  });
  const GRAZED = 0.25;
  const MEANT = 0.6;
  const small = s.side / 40; // a letter
  const whole = new Uint8Array(runs.count + 1); // 1 = goes, 2 = what is covered goes
  for (let c = 1; c <= runs.count; c++) {
    if (!under[c]) continue;
    const f = under[c] / total[c];
    const size = Math.max(box[4 * c + 2] - box[4 * c], box[4 * c + 3] - box[4 * c + 1]);
    if (f >= MEANT && (size <= 3 * small || f > 0.92)) whole[c] = 1;
    else if (f >= MEANT) whole[c] = 2;
    else if (f > GRAZED || size > 1.6 * small) whole[c] = 2;
  }
  // a stroke of the same letter that sticks out of the brush: small, touched, and closer to what
  // goes than letters or lines are to each other
  const heights: number[] = [];
  for (let c = 1; c <= runs.count; c++) if (whole[c] === 1 && total[c] >= 12) heights.push(box[4 * c + 3] - box[4 * c + 1]);
  if (heights.length) {
    const height = Math.min(small, heights.sort((a, b) => a - b)[Math.floor(0.75 * (heights.length - 1))]);
    const gone = new Uint8Array(n);
    eachRun(runs, h, (y, a, b, c) => {
      if (whole[c] === 1) gone.fill(1, y * w + a, y * w + b);
    });
    const r = Math.max(1, Math.round(0.12 * height));
    const near = maxRect(gone, w, h, r, r);
    eachRun(runs, h, (y, a, b, c) => {
      if (whole[c] || !under[c] || box[4 * c + 3] - box[4 * c + 1] > 0.6 * height || box[4 * c + 2] - box[4 * c] > height) return;
      for (let i = y * w + a, e = y * w + b; i < e; i++) if (near[i]) whole[c] = 1;
    });
  }
  eachRun(runs, h, (y, a, b, c) => {
    if (whole[c] === 1) hole.fill(255, y * w + a, y * w + b);
    else if (whole[c] === 2) for (let i = y * w + a, e = y * w + b; i < e; i++) if (area[i]) hole[i] = 255;
  });
  const dropped = new Uint8Array(n);
  markRules(drop, w, h, 1, dropped);
  for (let i = 0; i < n; i++) {
    if (dropped[i] && dark[i] >= s.base + 3) hole[i] = 255;
    if (photo?.[i] && area[i]) hole[i] = 255;
  }
  // ink that lies on a rule that stays: where the band is darker than the rule itself
  for (const r of keep) {
    const half = r.thick / 2 + 1;
    const over = r.dark + Math.max(14, 2 * (level - s.base));
    if (over >= 250) continue;
    const breadth = r.horizontal ? h : w;
    for (let t = Math.max(0, r.from); t <= Math.min((r.horizontal ? w : h) - 1, r.to); t++) {
      const c = ruleAt(r, t);
      for (let y = Math.max(0, Math.round(c - half)); y <= Math.min(breadth - 1, Math.round(c + half)); y++) {
        const i = r.horizontal ? y * w + t : t * w + y;
        if (area[i] && dark[i] > over) hole[i] = 255;
      }
    }
  }
  softEdge(s, hole, ink, rule);
}

/** Grows the selected ink over its soft edge, but not into other ink. */
function softEdge(s: Sheet, hole: Uint8Array, ink: Uint8Array, rule: Uint8Array): void {
  const { w, h, dark, base } = s;
  const r = clamp(Math.round(s.side / 900), 1, 4);
  const near = maxRect(hole, w, h, r + 1, r + 1);
  const core = maxRect(hole, w, h, r, r);
  for (let i = 0; i < hole.length; i++) {
    if (hole[i] || !near[i]) continue;
    if (ink[i] && !rule[i]) continue; // someone else's
    if (core[i] || dark[i] > base + 3) hole[i] = 255;
  }
}

/** Calls f(row, from, to, component) for every run. */
function eachRun(runs: Runs, h: number, f: (y: number, a: number, b: number, c: number) => void): void {
  for (let y = 0; y < h; y++) for (let k = runs.start[y]; k < runs.start[y + 1]; k++) f(y, runs.from[k], runs.to[k], runs.component[k]);
}

/** x0, y0, x1, y1 of every component (index 4 · c; right / bottom exclusive). */
function componentBoxes(runs: Runs, w: number, h: number): Int32Array {
  const box = new Int32Array(4 * (runs.count + 1));
  for (let c = 0; c <= runs.count; c++) {
    box[4 * c] = w;
    box[4 * c + 1] = h;
  }
  eachRun(runs, h, (y, a, b, c) => {
    if (a < box[4 * c]) box[4 * c] = a;
    if (y < box[4 * c + 1]) box[4 * c + 1] = y;
    if (b > box[4 * c + 2]) box[4 * c + 2] = b;
    box[4 * c + 3] = y + 1;
  });
  return box;
}

/** Adds a tapped selection to the area of another sheet. */
function merge(area: Uint8Array, s: Sheet, plan: Plan): void {
  const { box, w } = plan.sheet;
  for (let y = 0; y < plan.sheet.h; y++) {
    const Y = y + box.y0 - s.box.y0;
    if (Y < 0 || Y >= s.h) continue;
    for (let x = 0; x < w; x++) {
      const X = x + box.x0 - s.box.x0;
      if (plan.hole[y * w + x] && X >= 0 && X < s.w) area[Y * s.w + X] = 1;
    }
  }
}

/** Colour of ink relative to the paper: red − luma and blue − luma at full darkness. */
interface InkTone {
  r: number;
  b: number;
  chroma: number;
}
/** Chroma from which ink counts as coloured. */
const TINTED = 45;

/** Tone of the ink closest to (tx, ty), from the pixels around the closest one. */
function inkTone(s: Sheet, ink: Uint8Array, tx: number, ty: number, finger: number): InkTone | null {
  const { w, h, rel, dark } = s;
  const R = Math.ceil(finger);
  let best = Infinity;
  let bx = -1;
  let by = -1;
  for (let y = Math.max(0, ty - R); y <= Math.min(h - 1, ty + R); y++) {
    for (let x = Math.max(0, tx - R); x <= Math.min(w - 1, tx + R); x++) {
      const d = (x - tx) ** 2 + (y - ty) ** 2;
      if (d < best && ink[y * w + x]) {
        best = d;
        bx = x;
        by = y;
      }
    }
  }
  if (bx < 0) return null;
  let r = 0;
  let b = 0;
  let n = 0;
  const q = Math.max(2, Math.round(finger / 4));
  for (let y = Math.max(0, by - q); y <= Math.min(h - 1, by + q); y++) {
    for (let x = Math.max(0, bx - q); x <= Math.min(w - 1, bx + q); x++) {
      const i = y * w + x;
      if (!ink[i]) continue;
      const p = rel[i];
      const Y = 0.299 * (p & 255) + 0.587 * ((p >>> 8) & 255) + 0.114 * ((p >>> 16) & 255);
      r += (p & 255) - Y;
      b += ((p >>> 16) & 255) - Y;
      n += dark[i];
    }
  }
  r = (255 * r) / n;
  b = (255 * b) / n;
  return { r, b, chroma: Math.hypot(r, b) };
}

/** The ink pixels of the same colour (coloured ink: the same hue; black and grey: no colour). */
function sameInk(s: Sheet, ink: Uint8Array, tone: InkTone): Uint8Array {
  const { rel, dark } = s;
  const out = new Uint8Array(ink.length);
  const coloured = tone.chroma > TINTED;
  for (let i = 0; i < ink.length; i++) {
    if (!ink[i]) continue;
    const p = rel[i];
    const Y = 0.299 * (p & 255) + 0.587 * ((p >>> 8) & 255) + 0.114 * ((p >>> 16) & 255);
    const k = 255 / dark[i];
    const r = k * ((p & 255) - Y);
    const b = k * (((p >>> 16) & 255) - Y);
    const c = Math.hypot(r, b);
    out[i] = coloured ? (c > 0.4 * tone.chroma && (r * tone.r + b * tone.b) / (c * tone.chroma) > 0.8 ? 1 : 0) : c < 1.6 * TINTED ? 1 : 0;
  }
  return out;
}

/**
 * What lies under a tap: the piece of ink next to the finger and everything that belongs to it —
 * letters of the word, parts of the stamp, strokes of the drawing — by distance and colour. A tap on
 * a rule takes the rule.
 */
function selectTap(img: RgbaImage, tap: Point, strip: number): Plan | null {
  const { width: W, height: H } = img;
  const side = Math.max(W, H);
  if (!(tap.x >= 0 && tap.y >= 0 && tap.x < W && tap.y < H)) return null;
  const m = Math.round(side / 5);
  const s = sheetOf(img, grown({ x0: Math.floor(tap.x), y0: Math.floor(tap.y), x1: Math.floor(tap.x) + 1, y1: Math.floor(tap.y) + 1 }, m, W, H));
  const { w, h, dark, level } = s;
  const rules = rulesOf(s, strip);
  const n = w * h;
  const rule = new Uint8Array(n);
  markRules(rules, w, h, 1, rule);
  const ink = new Uint8Array(n);
  for (let i = 0; i < n; i++) ink[i] = dark[i] >= level && !rule[i] ? 1 : 0;
  const tx = Math.floor(tap.x) - s.box.x0;
  const ty = Math.floor(tap.y) - s.box.y0;
  const finger = side / 90;
  const tone = inkTone(s, ink, tx, ty, finger);
  // only ink of that kind: a seal and the text under it, a signature on a line of print are one
  // connected thing otherwise
  const alike = tone ? sameInk(s, ink, tone) : ink;
  const runs = connectedRuns(alike, w, h);
  const count = runs.count;
  const box = componentBoxes(runs, w, h);
  const area = new Int32Array(count + 1);
  const gap = new Float64Array(count + 1).fill(Infinity);
  eachRun(runs, h, (y, a, b, c) => {
    const dx = tx < a ? a - tx : tx >= b ? tx - b + 1 : 0;
    const dy = Math.abs(y - ty);
    gap[c] = Math.min(gap[c], dx * dx + dy * dy);
    area[c] += b - a;
  });
  let first = 0;
  for (let c = 1; c <= count; c++) if (area[c] >= 4 && (!first || gap[c] < gap[first])) first = c;
  // a rule, when it is closer than any ink
  let onRule: Rule | null = null;
  let ruleGap = Infinity;
  for (const r of rules) {
    const t = r.horizontal ? tx : ty;
    if (t < r.from || t > r.to) continue;
    const d = Math.abs((r.horizontal ? ty : tx) - ruleAt(r, t));
    if (d < ruleGap) {
      ruleGap = d;
      onRule = r;
    }
  }
  const hole = new Uint8Array(n);
  const photo = null;
  if (onRule && ruleGap <= finger && (!first || ruleGap * ruleGap < gap[first])) {
    const keep = rules.filter((r) => r !== onRule);
    markRules([onRule], w, h, 255, hole);
    softEdge(s, hole, ink, rule);
    return { sheet: s, hole, rules: keep, photo };
  }
  if (!first || gap[first] > finger * finger) return null;
  // grow the group: near enough for its size
  const inGroup = new Uint8Array(count + 1);
  const queue = [first];
  inGroup[first] = 1;
  const sizeOf = (c: number): number => Math.max(box[4 * c + 3] - box[4 * c + 1], box[4 * c + 2] - box[4 * c]);
  const tinted = tone !== null && tone.chroma > TINTED;
  // a stamp's parts lie within its ring, letters of a word within half a letter
  let size = sizeOf(first);
  while (queue.length) {
    const q = queue.pop() as number;
    for (let c = 1; c <= count; c++) {
      if (inGroup[c]) continue;
      const dx = Math.max(0, box[4 * c] - box[4 * q + 2], box[4 * q] - box[4 * c + 2]);
      const dy = Math.max(0, box[4 * c + 1] - box[4 * q + 3], box[4 * q + 1] - box[4 * c + 3]);
      const scale = Math.min(size, side / 12);
      const near = tinted ? dx <= 0.45 * scale && dy <= 0.45 * scale : dx <= 0.32 * scale && dy <= 0.22 * scale;
      if (!near) continue;
      inGroup[c] = 1;
      size = Math.max(size, Math.min(sizeOf(c), tinted ? Infinity : 1.6 * size));
      queue.push(c);
    }
  }
  eachRun(runs, h, (y, a, b, c) => {
    if (inGroup[c]) hole.fill(255, y * w + a, y * w + b);
  });
  softEdge(s, hole, ink, rule);
  return { sheet: s, hole, rules, photo };
}
