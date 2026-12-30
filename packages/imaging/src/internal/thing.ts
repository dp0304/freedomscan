/**
 * What was tapped: size and shape of the thing at a point, from its outline. The outline is the
 * closed line around the point along which the picture changes most evenly (`outline.ts`); things
 * whose outline shows only a part of them are looked at as a whole against a plain ground (`piece.ts`).
 */
import type { Point, Rect, RgbaImage } from "../types.ts";
import { lineIn, type Outline, type Patches, patchesOf, type Rays, raysFrom, strongOf } from "./outline.ts";
import { type Piece, pieceAt, PLAIN, type Thing, thingOf } from "./piece.ts";
import { fastDownscale } from "./resample.ts";
import { cos, sin } from "./trig.ts";
import { clamp } from "./util.ts";

/** Outlines worth less than this are looked for from beside the tap too, this many pixels away. */
const UNCLEAR = 0.35;
const BESIDE = [8, 16];
/** Change of colour (all three together) below which there is no outline, just the grain of a bare surface. */
const FAINT = 14;

export function thingAt(img: RgbaImage, at: Point | Rect): Thing | null {
  const small = fastDownscale(img, 1000).image;
  const k = small.width / img.width;
  const back = (t: Thing): Thing => ({ ...t, x: t.x / k, y: t.y / k, radius: t.radius / k });
  if ("width" in at) {
    const { x, y, width: w, height: h } = at;
    if (!(w >= 3 && h >= 3)) return null;
    // how the thing lies in the box shows if the ground around it is plain; else it fills the box
    const [bw, bh] = [w * k, h * k];
    const t = pieceAt(small, (x + w / 2) * k, (y + h / 2) * k, { rx: bw / 2 + 2, ry: bh / 2 + 2, ground: (u, v) => Math.abs(u) > 0.46 * bw || Math.abs(v) > 0.46 * bh })?.whole;
    if (t && t.radius > 0.25 * Math.sqrt(bw * bh)) return back(t);
    return { x: x + w / 2, y: y + h / 2, radius: Math.sqrt(w * h) / 2, narrow: Math.min(w, h) / Math.sqrt(w * h), angle: w >= h ? 0 : Math.PI / 2, clear: 1 };
  }
  const [x, y] = [at.x * k, at.y * k];
  const patches = patchesOf(small, 1000, false);
  const line = fromMiddle(patches, outlineAt(patches, x, y));
  const whole = line && wholeAt(small, patches, x, y, line);
  if (whole) return back(whole);
  if (line && line.clear >= UNCLEAR && line.strong >= FAINT && isOn(line, x, y)) return back(line);
  // near an edge or on a pattern: perhaps it is seen better from beside the tap
  const beside = line ? [line] : [];
  for (const d of BESIDE) {
    for (let a = 0; a < 6; a++) {
      const l = outlineAt(patches, x + d * cos((a * Math.PI) / 3), y + d * sin((a * Math.PI) / 3));
      if (l && Math.hypot(l.x - x, l.y - y) < 0.7 * l.radius) beside.push(l);
    }
  }
  const better = fromMiddle(patches, nearestGood(beside));
  if (!better) return null;
  const all = wholeAt(small, patches, x, y, better);
  return all || (better.strong >= FAINT && isOn(better, x, y)) ? back(all ?? better) : null;
}

/** The outline once more from its middle: it is seen best from there, and the same wherever the tap was. */
function fromMiddle(p: Patches, line: Line | null): Line | null {
  return line && (nearestGood(linesAt(p, line.x, line.y).filter((l) => Math.abs(Math.log(l.radius / line.radius)) < 0.4)) ?? line);
}

/**
 * An outline may enclose just a part (the thread of a screw, the cap of a bottle): what stands out
 * from a plain ground as a whole at (x, y), looked for farther and farther out.
 */
function wholeAt(img: RgbaImage, p: Patches, x: number, y: number, part: Line): Thing | null {
  const most = 0.3 * Math.min(img.width, img.height);
  for (let r = part.radius, far = 0; far < most && r <= 4 * part.radius; r *= 2) {
    far = Math.min(most, 12 * r);
    const piece = pieceAt(img, x, y, { rx: far, ry: far, ground: (u, v) => u * u + v * v > 6 * r * r && u * u + v * v < 30 * r * r });
    if (!piece || piece.area < 2 * part.radius ** 2) continue;
    // it is not a part if there is ground on most sides of it: at the most it touches others
    if (stands(piece, img, part)) return { ...part, clear: Math.max(part.clear, piece.clear) };
    if (piece.alone) return piece.alone;
    if (!piece.whole) continue;
    if (piece.full > PLAIN) return piece.whole;
    // not quite as full as a plain shape: it may be several that touch. Is one of them outlined, or alone somewhere else?
    const least = piece.whole.radius;
    const one = nearestGood([...linesAt(p, x, y), ...linesAt(p, part.x, part.y)].filter((l) => l.clear > UNCLEAR && l.radius > part.radius && l.radius < 0.85 * least && stands(piece, img, l)));
    if (one) return { ...one, clear: Math.max(one.clear, piece.clear) };
    return pieceAt(img, x, y, { rx: img.width, ry: img.height, ground: () => true })?.alone ?? piece.whole;
  }
  return null;
}

/** Whether there is ground on most sides of an outline, just outside of it. */
function stands(piece: Piece, img: RgbaImage, t: Thing): boolean {
  let free = 0;
  let seen = 0;
  for (let k = 0; k < 24; k++) {
    const [u, v] = onRim(t, 1.15, (k * Math.PI) / 12);
    if (u < 0 || v < 0 || u >= img.width || v >= img.height) continue;
    seen++;
    if (!piece.covers(u, v)) free++;
  }
  return free > 0.6 * Math.max(seen, 14);
}

/** Whether the point lies on the thing, or it is clear enough to be what was meant all the same. */
function isOn(t: Thing, x: number, y: number): boolean {
  const [c, s] = [cos(t.angle), sin(t.angle)];
  const along = ((x - t.x) * c + (y - t.y) * s) * (t.narrow / t.radius);
  const across = ((y - t.y) * c - (x - t.x) * s) / (t.radius * t.narrow);
  return t.clear >= 0.5 || Math.hypot(along, across) < 1.05;
}

/** A point on the ellipse of a thing, or `times` as far out. */
function onRim(t: Thing, times: number, turn: number): [number, number] {
  const u = ((times * t.radius) / t.narrow) * cos(turn);
  const v = times * t.radius * t.narrow * sin(turn);
  return [t.x + u * cos(t.angle) - v * sin(t.angle), t.y + u * sin(t.angle) + v * cos(t.angle)];
}

/** Distances from the tapped point: 3 pixels, and by this factor more each time. */
const GROW = 1.075;

/** The picture along rays from a tapped point, up to a third of its size away; null if it is too small for that. */
function raysAt(p: Patches, x: number, y: number): Rays | null {
  const count = Math.floor(Math.log((0.32 * Math.min(p.w, p.h)) / 3) / Math.log(GROW));
  return count > 0 ? raysFrom(p, { x, y, long: 3, across: 3, angle: 0 }, 64, 1, GROW, count) : null;
}

/** A closed line around a point: the thing it makes, and how much the colour changes there. */
interface Line extends Thing {
  strong: number;
}

/**
 * Closed lines of strong change around (x, y) at all distances. Good ones run evenly, and the
 * colour changes the same way all around: from the thing to what is beside it. Along a pattern on
 * the thing (the head on a coin) it goes to and fro, along a group of things too.
 */
function linesAt(p: Patches, x: number, y: number): Line[] {
  const rays = x >= 0 && y >= 0 && x < p.w && y < p.h ? raysAt(p, x, y) : null;
  if (!rays) return [];
  const strong = strongOf(rays);
  const lines: Line[] = [];
  const add = (o: Outline | null): void => {
    if (!o) return;
    const same = clamp(Math.hypot(...o.change) / Math.max(1, o.strong), 0, 1);
    lines.push({ ...thingOf(o, o.closed * Math.exp(-o.off / 0.15) * same), strong: o.strong });
  };
  for (let k = 0; k + 14 <= rays.count; k += 4) add(lineIn(rays, { strong, reach: 6, cost: () => 0, only: [k, k + 14] }));
  // (long thin things: the distance grows quickly towards their ends)
  for (const small of [0.02, 0.006]) add(lineIn(rays, { strong, reach: 10, cost: (k) => small * k }));
  return lines;
}

/** The nearest of the good lines: what lies farther out may go around several things. */
function nearestGood(lines: readonly Line[]): Line | null {
  const best = Math.max(0, ...lines.map((l) => l.clear));
  let out: Line | null = null;
  for (const l of lines) if (l.clear >= 0.85 * best && (!out || l.radius < out.radius)) out = l;
  return out;
}

/** The outline of the thing at (x, y). */
export const outlineAt = (p: Patches, x: number, y: number): Line | null => nearestGood(linesAt(p, x, y));
