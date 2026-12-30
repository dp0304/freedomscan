/**
 * Counting equal things in one photo (拍照計數): bars, pipes, logs, coins, pills, screws, boxes,
 * bottles, animals. The user taps one of them and the others are found.
 *
 *  1. The outline of the tapped thing gives its size and shape (`internal/thing.ts`), unless a box
 *     was drawn.
 *  2. The photo is brought to a scale at which that thing has a radius of a few cells, and every place
 *     is described by the rings around it (`internal/ringfield.ts`).
 *  3. What looks alike is found, and serves as further examples (`internal/alike.ts`). The gap
 *     between sure finds and everything else decides where to stop; what is just below it is given
 *     back as `unsure`.
 */
import { alike, type Found, type Pose } from "./internal/alike.ts";
import { boxBlur } from "./internal/channel.ts";
import { native } from "./internal/native.ts";
import { patchesOf } from "./internal/outline.ts";
import type { Thing } from "./internal/piece.ts";
import { fastDownscale } from "./internal/resample.ts";
import { type Field, fieldOf } from "./internal/ringfield.ts";
import { outlineAt, thingAt } from "./internal/thing.ts";
import { assertImage, clamp, imax, imin } from "./internal/util.ts";
import type { Point, Rect, RgbaImage } from "./types.ts";

export interface CountedObject {
  /** Centre and mean radius in pixels. */
  x: number;
  y: number;
  radius: number;
  /** Half its length, half its width and the direction of the length (radians), for things that are not round. */
  long: number;
  across: number;
  angle: number;
  /** How sure, 0…1. */
  score: number;
}

export interface CountOptions {
  /** One of the things: a point on it (near the middle) or a box around it. */
  example?: Point | Rect;
  /** Count only things whose centre lies in here: a box, or the corners of any other shape. */
  region?: Rect | readonly Point[];
}

export interface CountResult {
  objects: CountedObject[];
  /** Places that may be one too, surest first: show them so that a tap adds them. */
  unsure: CountedObject[];
  /**
   * 0…1: how clearly the things stand out from everything else in the photo. Close to 1 the count
   * can be trusted; below about 0.9 other things look much the same, and a box around one of them or
   * a marked region helps.
   */
  clear: number;
  /** The example as it was understood; null if there is nothing at the tapped spot, or nothing was found to start from. */
  example: { x: number; y: number; radius: number } | null;
}

export function countObjects(img: RgbaImage, opts: CountOptions = {}): CountResult {
  assertImage(img, "countObjects");
  const done = native()?.counted(img, opts);
  if (done) return done;
  const inside = opts.region ? within(opts.region) : () => true;
  let example: Thing | null = null;
  let field: Field | null = null;
  let found: Found | null = null;
  // without an example the repeated round things that explain most are taken
  for (const t of opts.example ? [thingAt(img, opts.example)] : guesses(img)) {
    if (!t) continue;
    const f: Field = fieldOf(img, t.radius);
    const q = alike(f, t, (p) => inside({ x: (p.x + 0.5) / f.scale, y: (p.y + 0.5) / f.scale }));
    if (!found || worth(q, f) > worth(found, field!)) [example, field, found] = [t, f, q];
  }
  if (!example || !field || !found?.sure.length) return { objects: [], unsure: [], clear: 0, example: null };
  const { scale, radius } = field;
  const back = (p: Pose): CountedObject => ({ x: (p.x + 0.5) / scale, y: (p.y + 0.5) / scale, radius: (p.size * radius) / scale, long: p.long / scale, across: p.across / scale, angle: p.angle, score: clamp(p.score, 0, 1) });
  return {
    objects: found.sure.map(back),
    unsure: found.unsure.map(back),
    clear: found.clear,
    example: { x: example.x, y: example.y, radius: example.radius },
  };
}

function within(region: Rect | readonly Point[]): (p: Point) => boolean {
  if (!Array.isArray(region)) {
    const r = region as Rect;
    return (p) => p.x >= r.x && p.y >= r.y && p.x < r.x + r.width && p.y < r.y + r.height;
  }
  const poly = region as readonly Point[];
  return (p) => {
    let odd = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const [a, b] = [poly[i], poly[j]];
      if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) odd = !odd;
    }
    return odd;
  };
}

/** How much of the picture a result explains. */
const worth = (r: Found, f: Field): number => r.sure.reduce((s, p) => s + (p.score * p.size) ** 2, 0) * (f.radius / f.scale) ** 2 * (r.sure.length > 3 ? 1 : 0.2);

/**
 * Things to start from when none was tapped. Along the slope of brightness at a round outline lies
 * its middle: places that many outline points agree on, for the sizes with most of them.
 */
function guesses(img: RgbaImage): Thing[] {
  const small = fastDownscale(img, 640).image;
  const { width: w, height: h, data } = small;
  const k = w / img.width;
  const n = w * h;
  const L = new Float32Array(n);
  for (let i = 0; i < n; i++) L[i] = 0.3 * data[4 * i] + 0.59 * data[4 * i + 1] + 0.11 * data[4 * i + 2];
  const S = boxBlur(L, w, h, 1);
  const at: number[] = [];
  const dir: number[] = [];
  const steep: number[] = [];
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1, i = y * w + 1; x < w - 1; x++, i++) {
      const [a, b] = [S[i + 1] - S[i - 1], S[i + w] - S[i - w]];
      const m = Math.hypot(a, b);
      if (m < 10) continue;
      at.push(i);
      dir.push(a / m, b / m);
      steep.push(m);
    }
  }
  if (at.length < 100) return [];
  const limit = steep.slice().sort((a, b) => a - b)[Math.floor(0.35 * steep.length)];
  const found: { value: number; things: Thing[] }[] = [];
  for (let r = 5.5; r < 0.16 * Math.min(w, h); r *= 1.24) {
    for (const side of [1, -1]) {
      const votes = new Float32Array(n);
      for (let j = 0; j < at.length; j++) {
        if (steep[j] < limit) continue;
        const i = at[j];
        const x = Math.round((i % w) + side * r * dir[2 * j]);
        const y = Math.round(((i / w) | 0) + side * r * dir[2 * j + 1]);
        if (x >= 0 && y >= 0 && x < w && y < h) votes[y * w + x]++;
      }
      // the share of a full circle that points here
      const reach = imax(1, Math.round(0.18 * r));
      const map = boxBlur(votes, w, h, reach);
      const full = (2 * Math.PI * r * 1.6) / (2 * reach + 1) ** 2;
      const peaks: { x: number; y: number; v: number }[] = [];
      const q = imax(2, Math.round(0.8 * r));
      for (let y = 0; y < h; y++) {
        next: for (let x = 0; x < w; x++) {
          const v = map[y * w + x];
          if (v < 0.4 * full) continue;
          for (let b = imax(0, y - q); b <= imin(h - 1, y + q); b++) for (let a = imax(0, x - q); a <= imin(w - 1, x + q); a++) if (map[b * w + a] > v || (map[b * w + a] === v && b * w + a < y * w + x)) continue next;
          peaks.push({ x, y, v: Math.min(1, v / full) });
        }
      }
      if (peaks.length < 3) continue;
      peaks.sort((a, b) => b.v - a.v);
      const value = peaks.reduce((s, p) => s + (p.v - 0.3) ** 2, 0) * r; // (small circles come about by chance)
      const best = peaks.slice(0, Math.ceil(peaks.length / 4)).sort((a, b) => Math.hypot(a.x - w / 2, a.y - h / 2) - Math.hypot(b.x - w / 2, b.y - h / 2))[0];
      found.push({ value, things: [{ x: best.x, y: best.y, radius: r, narrow: 1, angle: 0, clear: best.v }] });
    }
  }
  found.sort((a, b) => b.value - a.value);
  const out: Thing[] = [];
  const patches = patchesOf(small, 640, false);
  for (const { things } of found) {
    for (const t of things) {
      if (out.length > 1 || out.some((o) => Math.abs(Math.log(o.radius / t.radius)) < 0.25)) continue;
      const line = outlineAt(patches, t.x, t.y);
      const ok = line && line.radius > 0.75 * t.radius && line.radius < 1.35 * t.radius;
      out.push(ok ? line : t);
    }
  }
  return out.map((t) => ({ ...t, x: (t.x + 0.5) / k, y: (t.y + 0.5) / k, radius: t.radius / k }));
}
