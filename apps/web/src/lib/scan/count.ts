/**
 * Counting things that look alike (拍照計數). `countObjects` finds them; here its finds get the form the
 * tool works with. Its limit between sure and unsure lies elsewhere in every photo, on the screen it is
 * always the middle of the slider, and both ends of the slider do something. The phone app counts by the
 * same rules (`src/lib/pictures/count.ts` there).
 *
 * All places and sizes are in widths of the photo, so a distance is the same in both directions.
 */
import type { countObjects, CountResult, Point, Rect, RgbaImage } from "@freedomscan/imaging";

export interface Place {
  x: number;
  y: number;
}
export interface Mark extends Place {
  r: number;
}
export interface Find extends Mark {
  score: number;
}
/** One of the things: a place on it, with its size if somebody set that, or a box around it. */
export type Example = (Place & { r?: number }) | { x0: number; y0: number; x1: number; y1: number };
export interface Finds {
  /** The example as it was understood. */
  example: Mark;
  /** Everything that could be one, best first. */
  found: Find[];
  /** 0…1: how clearly they stand out from everything else in the photo. */
  clear: number;
}

/** Finds from here up probably are one. */
export const CUT = 0.5;
/** The least sure find has this score. */
export const LEAST = 0.04;
/** A bare table or wall looks the same everywhere: more finds than this are none. */
const MOST = 3000;

export const middleOf = (e: Example): Place & { r?: number } => ("x0" in e ? { x: (e.x0 + e.x1) / 2, y: (e.y0 + e.y1) / 2, r: Math.sqrt(Math.abs((e.x1 - e.x0) * (e.y1 - e.y0))) / 2 } : e);

export function findAlike(count: typeof countObjects, img: RgbaImage, at: Example): Finds {
  const w = img.width;
  const { x, y, r } = middleOf(at);
  const box = (x0: number, y0: number, x1: number, y1: number): Rect => ({ x: x0 * w, y: y0 * w, width: (x1 - x0) * w, height: (y1 - y0) * w });
  const example: Point | Rect = "x0" in at ? box(at.x0, at.y0, at.x1, at.y1) : r ? box(x - r, y - r, x + r, y + r) : { x: x * w, y: y * w };
  let result: CountResult = count(img, { example });
  if (result.objects.length > MOST) result = { objects: [], unsure: [], clear: 0, example: null };
  const own = result.example;
  // Nothing stands out there: that place alone counts, and its size can be set by hand.
  const spot: Mark = own ? { x: own.x / w, y: own.y / w, r: own.radius / w } : { x, y, r: r ?? 0.025 };
  const fraction = (o: CountResult["objects"][number]) => ({ x: o.x / w, y: o.y / w, r: o.radius / w, score: o.score });
  return { example: spot, found: ranked(result.objects.map(fraction), result.unsure.map(fraction), spot), clear: result.clear };
}

const far = (a: Place, b: Place): number => Math.hypot(a.x - b.x, a.y - b.y);

/** All finds, best first, with the limit between sure and unsure at `CUT`. What was picked is one of them in any case. */
export function ranked(sure: readonly Find[], unsure: readonly Find[], example: Mark): Find[] {
  const scores = (list: readonly Find[]) => list.map((o) => o.score);
  const [top, low] = [Math.max(...scores(sure), 0), Math.min(...scores(unsure), 1)];
  const [worst, next] = [Math.min(...scores(sure), 1), Math.max(...scores(unsure), 0)];
  const limit = unsure.length ? (worst + next) / 2 : worst;
  const share = (v: number, from: number, to: number) => (to > from ? Math.min(1, Math.max(0, (v - from) / (to - from))) : 1);
  const found: Find[] = [
    ...sure.map((o) => ({ ...o, score: CUT + (1 - CUT) * share(o.score, limit, top) })),
    // (never quite the limit itself)
    ...unsure.map((o) => ({ ...o, score: LEAST + (CUT - 0.01 - LEAST) * share(o.score, low, limit) })),
  ];
  const own = [...found].sort((a, b) => far(a, example) - far(b, example))[0];
  if (own && far(own, example) < 0.7 * Math.max(own.r, example.r)) own.score = 1;
  else found.push({ ...example, score: 1 });
  return found.sort((a, b) => b.score - a.score);
}
