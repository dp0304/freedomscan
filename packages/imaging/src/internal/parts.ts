/**
 * Things on a page that have an outline of their own: a photograph, a framed block, a picture that
 * fills one end of the page. Their outline can be stronger than that of the page itself (a white
 * page on a white table), and then the detector has found a part of the page. Two ways to tell:
 *
 *  - two opposite sides go on beyond the third one, in line (`grownQuads`): a picture that runs to
 *    the edges of the page cuts its outline in two;
 *  - a larger outline holds the one that was found and lies the same way round, and between the two
 *    there is print on paper.
 */
import type { Point, Quad } from "../types.ts";
import { estimateQuadSize } from "../warp.ts";
import { applyHomography, computeHomography, dist, invert3, pointInConvex, polygonArea } from "./geometry.ts";
import { type Print, printOutside } from "./wholepage.ts";

/** What is needed of an edge map: the edge pixels and their gradients. */
export interface EdgeMap {
  w: number;
  h: number;
  edge: Uint8Array;
  mag: Float32Array;
  gx: Float32Array;
  gy: Float32Array;
}

const UNIT: readonly Point[] = [
  { x: 0, y: 0 },
  { x: 1, y: 0 },
  { x: 1, y: 1 },
  { x: 0, y: 1 },
];

/** Beyond every side: the two lines that meet it, `t` sides further on (in the plane of the page). */
const BEYOND: readonly ((t: number) => [Point, Point])[] = [
  (t) => [{ x: 0, y: -t }, { x: 1, y: -t }],
  (t) => [{ x: 1 + t, y: 0 }, { x: 1 + t, y: 1 }],
  (t) => [{ x: 1, y: 1 + t }, { x: 0, y: 1 + t }],
  (t) => [{ x: -t, y: 1 }, { x: -t, y: 0 }],
];

/** The share of a line that has to show an edge for the page to go on along it. */
const GOES_ON = 0.85;

/** Is there an edge along (nx, ny) within `reach` pixels of `p`? */
function edgeAt(E: EdgeMap, p: Point, nx: number, ny: number, reach: number): boolean {
  for (let o = 0; o <= 2 * reach; o++) {
    const off = o & 1 ? (o + 1) >> 1 : -(o >> 1);
    const x = Math.round(p.x + nx * off);
    const y = Math.round(p.y + ny * off);
    if (x < 0 || y < 0 || x >= E.w || y >= E.h) continue;
    const i = y * E.w + x;
    if (E.edge[i] && Math.abs(E.gx[i] * nx + E.gy[i] * ny) >= 0.8 * E.mag[i]) return true;
  }
  return false;
}

/** The outlines one gets by following two opposite sides of `q` beyond a third one, as far as there is an edge under both. */
export function grownQuads(q: Quad, E: EdgeMap): Quad[] {
  const H = computeHomography(UNIT, q);
  if (!H) return [];
  const out: Quad[] = [];
  for (let side = 0; side < 4; side++) {
    // The two lines run a → b and c → d, and cross the side at b and d.
    const [a, b, d, c] = [q[(side + 3) % 4], q[side], q[(side + 1) % 4], q[(side + 2) % 4]];
    const [l1, l2] = [dist(a, b), dist(c, d)];
    const least = Math.max(10, 0.06 * Math.min(l1, l2));
    const step = 1 / Math.max(1, Math.min(l1, l2));
    const [n1x, n1y, n2x, n2y] = [-(b.y - a.y) / l1, (b.x - a.x) / l1, -(d.y - c.y) / l2, (d.x - c.x) / l2];
    let [hit1, hit2, end] = [0, 0, 0];
    let [last1, last2] = [b, d];
    for (let k = 1; k * step <= 4; k++) {
      const [p1, p2] = BEYOND[side](k * step).map((p) => applyHomography(H, p)) as [Point, Point];
      const seen = (p: Point) => p.x >= 1 && p.y >= 1 && p.x <= E.w - 2 && p.y <= E.h - 2;
      // Out of the picture, or past the horizon.
      if (!seen(p1) || !seen(p2) || dist(p1, last1) > 12 || dist(p2, last2) > 12) break;
      [last1, last2] = [p1, p2];
      const [s1, s2] = [dist(p1, b), dist(p2, d)];
      const on1 = edgeAt(E, p1, n1x, n1y, Math.min(4, 2 + Math.floor(0.01 * s1)));
      const on2 = edgeAt(E, p2, n2x, n2y, Math.min(4, 2 + Math.floor(0.01 * s2)));
      if (on1) hit1++;
      if (on2) hit2++;
      if (on1 && on2 && hit1 >= GOES_ON * k && hit2 >= GOES_ON * k && Math.min(s1, s2) >= least) end = k;
      if (k > 12 && Math.min(hit1, hit2) < 0.5 * k) break;
    }
    if (!end) continue;
    const [p1, p2] = BEYOND[side](end * step).map((p) => applyHomography(H, p));
    const next = q.slice() as Quad;
    next[side] = p1;
    next[(side + 1) % 4] = p2;
    out.push(next);
  }
  return out;
}

/** The share of the way from a to b that has an edge along it. */
function edgeAlong(E: EdgeMap, a: Point, b: Point): number {
  const len = dist(a, b);
  const n = Math.max(1, Math.round(len));
  let hit = 0;
  for (let i = 0; i < n; i++) {
    const t = (i + 0.5) / n;
    if (edgeAt(E, { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }, -(b.y - a.y) / len, (b.x - a.x) / len, 2)) hit++;
  }
  return hit / n;
}

/** Do the two share three sides, and does `page` go on beyond the fourth one of `part`, with an edge under both of its lines? */
function goesOn(part: Quad, page: Quad, E: EdgeMap): boolean {
  const near = Math.max(4, 0.01 * Math.max(E.w, E.h));
  // The corners are named by where they lie on the screen: those of a part may start at another one.
  for (let turn = 0; turn < 4; turn++) {
    const at = (i: number) => page[(i + turn) % 4];
    for (let side = 0; side < 4; side++) {
      const [i, j, k, l] = [side, (side + 1) % 4, (side + 2) % 4, (side + 3) % 4];
      if (dist(part[k], at(k)) > near || dist(part[l], at(l)) > near) continue;
      const beyond = (corner: Point, end: Point, start: Point) => {
        const len = dist(start, end);
        const [ux, uy] = [(end.x - start.x) / len, (end.y - start.y) / len];
        const [rx, ry] = [corner.x - start.x, corner.y - start.y];
        return Math.abs(rx * uy - ry * ux) <= near / 2 && len - (rx * ux + ry * uy) >= 10 && edgeAlong(E, corner, end) >= 0.6;
      };
      if (beyond(part[i], at(i), at(l)) && beyond(part[j], at(j), at(k))) return true;
    }
  }
  return false;
}

/** Sheets of paper have few shapes: ISO (and JIS), Letter, Legal. */
const SHAPES = [Math.SQRT2, 11 / 8.5, 14 / 8.5];

/** Has the outline the shape of a whole sheet of paper? */
export function isSheet(q: Quad, w: number, h: number): boolean {
  const { aspect } = estimateQuadSize(q, w, h);
  return SHAPES.some((s) => Math.abs(Math.log((aspect >= 1 ? aspect : 1 / aspect) / s)) < 0.03);
}

/** Does `inner` lie the same way round as `outer`, seen in the plane of the page? What is printed on a page does; what somebody put down on it rarely does. */
function liesStraight(inner: Quad, outer: Quad, w: number, h: number): boolean {
  const { aspect } = estimateQuadSize(outer, w, h);
  const H = computeHomography(UNIT, outer);
  const back = H && invert3(H);
  if (!back) return false;
  const p = inner.map((c) => applyHomography(back, c)).map((c) => ({ x: c.x * aspect, y: c.y }));
  const most = Math.tan((2 * Math.PI) / 180);
  return p.every((a, i) => {
    const b = p[(i + 1) % 4];
    const [dx, dy] = [Math.abs(b.x - a.x), Math.abs(b.y - a.y)];
    return Math.min(dx, dy) <= most * Math.max(dx, dy);
  });
}

/** So many letters outside the outline, and it is a part of the page. A desk has none, a pen or a stamp is one or two. */
export const PRINT = 24;

/** The page that `part` belongs to, of the outlines `all` (best first), or null. */
export function pageAround<T extends { quad: Quad; confidence: number; support: readonly number[] }>(part: Quad, all: readonly T[], print: Print, E: EdgeMap): T | null {
  const { w, h } = E;
  const area = polygonArea(part);
  for (const c of all) {
    if (c.confidence < 0.6 || Math.min(...c.support) < 0.5 || polygonArea(c.quad) < 1.06 * area) continue;
    if (!part.every((p) => pointInConvex(p, c.quad, -0.01 * Math.max(w, h)))) continue;
    if (goesOn(part, c.quad, E) || (printOutside(print, part, c.quad) >= PRINT && liesStraight(part, c.quad, w, h))) return c;
  }
  return null;
}
