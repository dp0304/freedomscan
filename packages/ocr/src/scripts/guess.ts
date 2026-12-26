/**
 * Which script a line is written in that no reader here knows, so that the app can say what is missing instead of
 * showing nothing or rubbish. A small net (19 000 weights, a few milliseconds a line) looks at the picture of the line.
 * It was trained on 48 000 drawn lines: names of countries, languages and currencies (Unicode CLDR) in 60 languages and
 * 150 typefaces, blurred, tilted, unevenly lit; scripts that nobody reads here and lines in known ones are kinds of their own.
 */
import type { RgbaImage } from "@freedomscan/imaging";
import { dist } from "../geometry.ts";
import { type Pyramid, pyramidOf } from "../recognize.ts";
import type { TextQuad } from "../types.ts";
import { WEIGHTS } from "./guess-net.ts";
import { isScriptId, type ScriptId } from "./models.ts";
import { type LayerShape, loadNet, type Net, type Plane, run } from "./net.ts";

/** What the net tells apart, in the order of its outputs. */
const KINDS = ["kore", "cyrl", "thai", "arab", "grek", "deva", "other", "known"] as const satisfies readonly (ScriptId | "other" | "known")[];
type Kind = (typeof KINDS)[number];

export const HEIGHT = 32;
/** The first ten heights of a line say enough. */
const MOST = 10 * HEIGHT;
/** Net pixels per step of the result. */
const STEP = 8;

const SHAPES: readonly LayerShape[] = [
  { from: 1, to: 12, size: [5, 5], stride: 2, pad: [2, 2] },
  { from: 12, to: 20, size: [3, 3], stride: 2, pad: [1, 1] },
  { from: 20, to: 28, size: [3, 3], stride: 2, pad: [1, 1] },
  { from: 28, to: 32, size: [4, 3], stride: 1, pad: [0, 1] },
  { from: 32, to: KINDS.length, size: [1, 1], stride: 1, pad: [0, 0] },
];

let net: Net | null = null;

/** A line of the page 32 px high: `used` of its columns. */
export type Strip = Plane & { used: number };

/** The line 32 px high, paper 0 and ink 1, whichever of the two is darker. `most`: longest strip, px. */
export function strip(page: Pyramid, q: TextQuad, most = MOST): Strip {
  const thick = Math.max(1, dist(q[0], q[3]));
  const used = Math.max(HEIGHT / 2, Math.min(most, Math.round((HEIGHT * dist(q[0], q[1])) / thick)));
  const width = Math.ceil(used / STEP) * STEP;
  const { img, scale } = page.forStep(thick / HEIGHT);
  const { width: W, height: H, data: d } = img;
  const along = scale * (thick / HEIGHT) / Math.max(1e-6, dist(q[0], q[1]));
  const [ux, uy] = [(q[1].x - q[0].x) * along, (q[1].y - q[0].y) * along];
  const [vx, vy] = [((q[3].x - q[0].x) * scale) / HEIGHT, ((q[3].y - q[0].y) * scale) / HEIGHT];
  const gray = new Uint8Array(HEIGHT * used);
  const shades = new Uint32Array(256);
  for (let y = 0; y < HEIGHT; y++) for (let x = 0; x < used; x++) {
    const fx = Math.max(0, Math.min(W - 1, q[0].x * scale - 0.5 + ux * (x + 0.5) + vx * (y + 0.5)));
    const fy = Math.max(0, Math.min(H - 1, q[0].y * scale - 0.5 + uy * (x + 0.5) + vy * (y + 0.5)));
    const [x0, y0] = [fx | 0, fy | 0];
    const [ax, ay] = [fx - x0, fy - y0];
    const p = (y0 * W + x0) * 4;
    const dx = x0 + 1 < W ? 4 : 0;
    const dy = y0 + 1 < H ? W * 4 : 0;
    const at = (o: number): number => 0.3 * d[o]! + 0.59 * d[o + 1]! + 0.11 * d[o + 2]!;
    const v = Math.round((at(p) * (1 - ax) + at(p + dx) * ax) * (1 - ay) + (at(p + dy) * (1 - ax) + at(p + dy + dx) * ax) * ay);
    gray[y * used + x] = v;
    shades[v]!++;
  }
  const nth = (n: number): number => {
    let v = 0;
    for (let sum = shades[0]!; sum <= n && v < 255; sum += shades[++v]!);
    return v;
  };
  const [lo, mid, hi] = [nth(Math.floor(0.03 * gray.length)), nth(gray.length >> 1), nth(Math.floor(0.97 * gray.length))];
  const dark = mid - lo >= hi - mid;
  const span = Math.max(24, dark ? mid - lo : hi - mid);
  const data = new Float32Array(HEIGHT * width);
  for (let y = 0; y < HEIGHT; y++) for (let x = 0; x < used; x++) {
    const v = gray[y * used + x]!;
    data[y * width + x] = Math.max(-0.5, Math.min(1.5, (dark ? mid - v : v - mid) / span));
  }
  return { data, channels: 1, height: HEIGHT, width, used };
}

/** How likely a line is of each kind. */
export type Guess = Record<Kind, number>;

/** Lines of a page (`quads` in px of `pixels` times `scale`, first edge = reading direction). */
export function guessLines(pixels: RgbaImage, quads: readonly TextQuad[], scale = 1): Guess[] {
  const page = pyramidOf(pixels);
  net ??= loadNet(SHAPES, WEIGHTS);
  return quads.map((q) => {
    const s = strip(page, scale === 1 ? q : (q.map((p) => ({ x: p.x * scale, y: p.y * scale })) as TextQuad));
    const out = run(net!, s);
    const steps = Math.ceil(s.used / STEP);
    const sums = KINDS.map((_, k) => {
      let sum = 0;
      for (let i = 0; i < steps; i++) sum += out.data[k * out.width + i]!;
      return sum / steps;
    });
    const top = Math.max(...sums);
    const e = sums.map((v) => Math.exp(v - top));
    const total = e.reduce((a, b) => a + b, 0);
    return Object.fromEntries(KINDS.map((k, i) => [k, e[i]! / total])) as Guess;
  });
}

/** A reader is worth a try when one of the lines may be in its script at all. */
const POSSIBLE = 0.05;

/** The scripts out of `there` that some lines may be written in, the likeliest first. */
export function likelyScripts(guesses: readonly Guess[], there: readonly ScriptId[]): ScriptId[] {
  const best = (id: ScriptId): number => Math.max(0, ...guesses.map((g) => g[id]));
  const mean = (id: ScriptId): number => guesses.reduce((sum, g) => sum + g[id], 0);
  return there.filter((id) => best(id) >= POSSIBLE).sort((a, b) => mean(b) - mean(a));
}

/** A line nobody here could read. `long`: its length in heights. */
export interface Unread {
  guess: Guess;
  long: number;
}

/** So sure has the net to be over all lines … */
const SURE = 0.6;
/**
 * … and so much of the page has to be written in the script (lengths of lines) …
 * Fine letters on the patterned ground of an identity card can look like another
 * script: up to 0.23 of the page on real cards. Pages that do need another reader
 * have 0.32 and more, a receipt full of figures too.
 */
export const PART = 0.28;
/** … at least one short word. */
const LEAST = 2;

/** The script most of the unread lines are in, if it is clear and matters on the page. `all`: length of all its lines, in heights. */
export function missingScript(unread: readonly Unread[], all: number): ScriptId | undefined {
  const total = unread.reduce((n, u) => n + u.long, 0);
  const sums = KINDS.map((k) => [k, unread.reduce((n, u) => n + u.long * u.guess[k], 0)] as const).sort((a, b) => b[1] - a[1]);
  const [kind, sum] = sums[0]!;
  return isScriptId(kind) && sum >= Math.max(LEAST, SURE * total, PART * all) ? kind : undefined;
}
