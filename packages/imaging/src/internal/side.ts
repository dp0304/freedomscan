/** The edge along one side of an outline: found point by point, because the sides of real paper bow, curl and are torn. */
import type { Point, Quad } from "../types.ts";
import { dist } from "./geometry.ts";
import { edgeBetween, type Tones } from "./tones.ts";

export interface Side {
  a: Point;
  b: Point;
  len: number;
  /** Outward, across the side. */
  ox: number;
  oy: number;
}

export interface Path {
  /** Points along the side, a → b. */
  n: number;
  /** How far outside the straight line the edge lies at each, in pixels. */
  off: Float32Array;
  /** How clear it is there, 0 … 1. */
  clear: Float32Array;
  /** The best edge within a pixel of the straight line, 0 … 1. */
  straight: Float32Array;
  /** 1 where the side has left the picture. */
  cut: Uint8Array;
}

/** What a side along the border of the picture is worth, point by point: the page goes on out there, or ends just here. */
const AT_BORDER = 0.3;
/** One step aside from one point to the next costs this: a real side turns slowly, texture zigzags. */
const TURN = 0.06;

/** The four sides of `q` (clockwise), with the direction out. */
export function sidesOf(q: Quad): Side[] {
  const [cx, cy] = [(q[0].x + q[1].x + q[2].x + q[3].x) / 4, (q[0].y + q[1].y + q[2].y + q[3].y) / 4];
  return q.map((a, i) => {
    const b = q[(i + 1) % 4];
    const len = dist(a, b) || 1;
    const [ox, oy] = [(b.y - a.y) / len, (a.x - b.x) / len];
    const out = (a.x - cx) * ox + (a.y - cy) * oy < 0 ? -1 : 1;
    return { a, b, len, ox: out * ox, oy: out * oy };
  });
}

/** The pixel at (x, y), or −1 outside the picture. */
export const pixelAt = (T: Tones, x: number, y: number): number => {
  const [px, py] = [Math.round(x), Math.round(y)];
  return px < 0 || py < 0 || px >= T.w || py >= T.h ? -1 : py * T.w + px;
};

const room = { edge: new Float32Array(0), best: new Float32Array(0), came: new Int8Array(0) };

/** The path with the clearest edge near the side, at most `reach` (a share of its length) away from it; `loose`: how many pixels from the corners it may begin and end. */
export function follow(T: Tones, s: Side, points: number, reach: number, loose = Infinity): Path {
  const n = Math.max(12, Math.min(points, Math.round(s.len / 2)));
  const far = Math.max(3, Math.min(24, Math.round(reach * s.len)));
  const across = 2 * far + 1;
  if (room.edge.length < n * across) Object.assign(room, { edge: new Float32Array(n * across), best: new Float32Array(n * across), came: new Int8Array(n * across) });
  const { edge, best, came } = room;
  const gone = new Uint8Array(n * across);
  for (let i = 0; i < n; i++) {
    const t = (i + 0.5) / n;
    const [x, y] = [s.a.x + (s.b.x - s.a.x) * t, s.a.y + (s.b.y - s.a.y) * t];
    for (let j = 0; j < across; j++) {
      const at = i * across + j;
      const d = j - far;
      const inner = pixelAt(T, x + s.ox * (d - 2), y + s.oy * (d - 2));
      const outer = pixelAt(T, x + s.ox * (d + 2), y + s.oy * (d + 2));
      gone[at] = outer < 0 ? 1 : 0;
      edge[at] = inner < 0 ? 0 : outer < 0 ? AT_BORDER : edgeBetween(T, inner, outer);
      let from = 0;
      let before = i ? best[at - across] : Math.abs(d) <= loose ? 0 : -1e9;
      if (i) {
        if (j > 0 && best[at - across - 1] - TURN > before) {
          before = best[at - across - 1] - TURN;
          from = -1;
        }
        if (j < across - 1 && best[at - across + 1] - TURN > before) {
          before = best[at - across + 1] - TURN;
          from = 1;
        }
      }
      came[at] = from;
      best[at] = before + edge[at] - 0.003 * Math.abs(d);
    }
  }
  const out: Path = { n, off: new Float32Array(n), clear: new Float32Array(n), straight: new Float32Array(n), cut: new Uint8Array(n) };
  const last = (n - 1) * across;
  let j = far;
  for (let k = 0; k < across; k++) if (Math.abs(k - far) <= loose && best[last + k] > best[last + j]) j = k;
  for (let i = n - 1; i >= 0; i--) {
    const at = i * across + j;
    const mid = i * across + far;
    // The middle of the clear spot, finer than a pixel.
    const [before, here, after] = [j > 0 ? edge[at - 1] : 0, edge[at], j < across - 1 ? edge[at + 1] : 0];
    out.off[i] = j - far + (before + here + after > 0 ? (after - before) / (before + here + after) : 0);
    out.clear[i] = here;
    out.straight[i] = Math.max(edge[mid - 1], edge[mid], edge[mid + 1]);
    out.cut[i] = gone[at];
    j += came[at];
  }
  return out;
}
