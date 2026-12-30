/**
 * The round corners of plastic cards (ISO/IEC 7810: 3.18 mm). A card cut out along its four sides
 * shows a small triangle of the table in every corner: dark specks on a white page, coloured ones in
 * print. `cardCorners` looks for the arc in each corner and carries the card on over the table.
 */
import type { RgbaImage } from "./types.ts";
import { native } from "./internal/native.ts";
import { assertImage, clamp } from "./internal/util.ts";

export interface CardCornersOptions {
  /** Longer side of the card, mm (default 85.6, a card in ISO/IEC 7810 ID-1 size). */
  longSideMm?: number;
}

export interface CardCornersResult {
  /** The input itself when there was nothing to do. */
  image: RgbaImage;
  /** Corners painted, 0 … 4. */
  corners: number;
}

/** Radii looked for, mm. (An outline a little inside the card cuts part of the arc off.) */
const FROM = 1.2;
const TO = 4.4;
/** What is looked at around a corner goes up to this radius, mm. */
const REACH = 5.6;
/** Width of the rings the corner is measured in, mm. */
const RING = 0.1;
/** This close to the sides (mm) an outline that is not quite straight shows the table, too. */
const SIDE = 0.35;
/** Steps in colour (levels) that are the edge of the card for certain, and in good company. */
const SURE = 26;
const LIKELY = 12;
/** The share of the differences around the corner that the arc has to explain. */
const EXPLAINS = 0.55;

interface Arc {
  /** Radius, px. */
  r: number;
  /** Difference between table and card, levels, and how much of what is seen there it explains. */
  step: number;
  explains: number;
  /** The card beside the arc. */
  card: [number, number, number];
}

/** Radius of the arc touching both sides that runs through (u, v), measured from the corner. */
const radiusAt = (u: number, v: number): number => u + v + Math.sqrt(2 * u * v);

/** The best arc between two colours in one corner. */
function findArc(img: RgbaImage, right: boolean, bottom: boolean, px: number): Arc | null {
  const { width: W, height: H, data } = img;
  const n = Math.floor(REACH / RING);
  // per ring: pixels, sum of each channel, sum of their squares
  const count = new Float64Array(n);
  const sum = new Float64Array(3 * n);
  const sq = new Float64Array(n);
  const side = Math.min(Math.ceil(REACH * px), W >> 1, H >> 1);
  for (let y = 0; y < side; y++) {
    const v = (y + 0.5) / px;
    if (v < SIDE) continue;
    const row = (bottom ? H - 1 - y : y) * W;
    for (let x = 0; x < side; x++) {
      const u = (x + 0.5) / px;
      if (u < SIDE) continue;
      const k = Math.floor(radiusAt(u, v) / RING);
      if (k >= n) break;
      const p = (row + (right ? W - 1 - x : x)) * 4;
      const [r, g, b] = [data[p], data[p + 1], data[p + 2]];
      count[k]++;
      sum[3 * k] += r;
      sum[3 * k + 1] += g;
      sum[3 * k + 2] += b;
      sq[k] += r * r + g * g + b * b;
    }
  }
  const total = [0, 0, 0, 0, 0]; // pixels, r, g, b, squares
  for (let k = 0; k < n; k++) {
    total[0] += count[k];
    for (let c = 0; c < 3; c++) total[1 + c] += sum[3 * k + c];
    total[4] += sq[k];
  }
  if (total[0] < 60) return null;
  const spread = total[4] - (total[1] ** 2 + total[2] ** 2 + total[3] ** 2) / total[0];
  let best: Arc | null = null;
  const out = [0, 0, 0, 0];
  for (let k = 0; k < n; k++) {
    const r = k * RING;
    if (r >= FROM && r <= TO && out[0] >= 12) {
      const rest = total[0] - out[0];
      let d2 = 0;
      for (let c = 1; c <= 3; c++) d2 += (out[c] / out[0] - (total[c] - out[c]) / rest) ** 2;
      const explains = (d2 * out[0] * rest) / total[0] / Math.max(1, spread);
      if (!best || explains > best.explains) best = { r: r * px, step: Math.sqrt(d2 / 3), explains, card: [0, 0, 0] };
    }
    out[0] += count[k];
    for (let c = 0; c < 3; c++) out[1 + c] += sum[3 * k + c];
  }
  if (!best) return null;
  // the card's colour just inside the arc
  const seen = [0, 0, 0, 0];
  for (let k = Math.ceil((best.r / px + 0.4) / RING); k < Math.min(n, Math.ceil((best.r / px + 1.4) / RING)); k++) {
    seen[0] += count[k];
    for (let c = 0; c < 3; c++) seen[1 + c] += sum[3 * k + c];
  }
  if (!seen[0]) return null;
  best.card = [seen[1] / seen[0], seen[2] / seen[0], seen[3] / seen[0]];
  return best;
}

/**
 * Paints over the table that shows outside the round corners of a card cut out along its sides (a
 * page in the shape of the card, any size and turn). Cards with square corners, or on a table of
 * their own colour, come back as they are.
 */
export function cardCorners(img: RgbaImage, opts: CardCornersOptions = {}): CardCornersResult {
  assertImage(img, "cardCorners");
  const { width: W, height: H } = img;
  const px = Math.max(W, H) / (opts.longSideMm ?? 85.6);
  if (px * FROM < 4 || Math.min(W, H) < 2 * REACH * px) return { image: img, corners: 0 };
  const done = native()?.cardCorners(img, opts.longSideMm ?? 85.6);
  if (done) return done;
  const found = [0, 1, 2, 3].map((i) => {
    const [right, bottom] = [(i & 1) === 1, i > 1];
    return { right, bottom, arc: findArc(img, right, bottom, px) };
  });
  const sure = found.filter(({ arc }) => arc && arc.step >= SURE && arc.explains >= EXPLAINS).length;
  // One corner alone may be print: a card is round all over.
  const round = found.filter(({ arc }) => arc && arc.explains >= EXPLAINS && arc.step >= (sure >= 2 ? LIKELY : Infinity));
  if (round.length < 2) return { image: img, corners: 0 };
  const data = new Uint8ClampedArray(img.data);
  for (const { right, bottom, arc } of round) {
    const { r, card } = arc as Arc;
    const side = Math.min(Math.ceil(r), W, H);
    for (let y = 0; y < side; y++) {
      const row = (bottom ? H - 1 - y : y) * W;
      for (let x = 0; x < side; x++) {
        // (the edge of the card itself, shaded or bright, goes with the table)
        const a = clamp(Math.hypot(r - x - 0.5, r - y - 0.5) - r + 0.12 * px + 0.5, 0, 1);
        if (a <= 0) continue;
        const p = (row + (right ? W - 1 - x : x)) * 4;
        for (let c = 0; c < 3; c++) data[p + c] += a * (card[c] - data[p + c]);
      }
    }
  }
  return { image: { width: W, height: H, data }, corners: round.length };
}
