/** Cutting pictures and stamps out of the page for exports. */
import { rotate, type RgbaImage } from "@freedomscan/imaging";
import type { DocBlock, DocPage } from "./types.ts";

/**
 * The picture of a block. `image` is the page as it was read (not turned); it may have another
 * resolution than the page. Stamps come back with a transparent background: only the coloured ink,
 * so they can lie over text.
 */
export function cropBlock(image: RgbaImage, page: Pick<DocPage, "width" | "height" | "rotation">, block: Pick<DocBlock, "box" | "type">): RgbaImage {
  const img = page.rotation ? rotate(image, page.rotation) : image;
  const kx = img.width / page.width;
  const ky = img.height / page.height;
  const x0 = Math.max(0, Math.floor(block.box[0] * kx));
  const y0 = Math.max(0, Math.floor(block.box[1] * ky));
  const w = Math.max(1, Math.min(img.width, Math.ceil(block.box[2] * kx)) - x0);
  const h = Math.max(1, Math.min(img.height, Math.ceil(block.box[3] * ky)) - y0);
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    const o = ((y0 + y) * img.width + x0) * 4;
    data.set(img.data.subarray(o, o + w * 4), y * w * 4);
  }
  const out: RgbaImage = { width: w, height: h, data };
  if (block.type === "stamp") keepInk(out);
  return out;
}

/** Print is at least this much darker than the ink of the stamp above it. */
const PRINT = 0.8;
const DIRECTIONS = [[1, 0], [0, 1], [1, 1], [1, -1]] as const;
const OUTSIDE = -1;
const FAR = -2;

/**
 * Leaves only the ink of a stamp: the distance from the grey axis becomes opacity, the hue stays.
 * Print under the stamp goes, dark red print as well: exports write it as text again, and it would
 * show twice. The strokes of the stamp are closed where the print crosses them.
 */
function keepInk(img: RgbaImage): void {
  const { width: w, height: h, data: d } = img;
  const n = w * h;
  const { light, alpha, clean, own, paper, color } = measure(img);
  // Print has a blurred edge, not dark enough to be seen as print.
  const edge = Math.min(w, h) > 160 ? 2 : 1;
  const reach = Math.max(8, Math.round(Math.min(w, h) / 10));
  const dark = light.map((v) => (v < PRINT * own ? 1 : 0));
  let print = grown(dark, w, h, edge);
  /** Where the dark stroke at `i` ends in this direction; FAR: further than any letter's stroke is wide. */
  const end = (i: number, dx: number, dy: number): number => {
    for (let k = 1, x = (i % w) + dx, y = Math.floor(i / w) + dy; k <= reach; k++, x += dx, y += dy) {
      if (x < 0 || y < 0 || x >= w || y >= h) return OUTSIDE;
      if (!print[y * w + x]) return y * w + x;
    }
    return FAR;
  };

  // In a shadow the stamp's own ink is as dark as print, but not against the paper right next to it.
  const paperAt = (i: number) => (alpha[i]! > 127 ? (light[i]! * paper) / own : (light[i] ?? 0));
  /** Brightness of the paper from `i` on; the first pixels may still be blurred. */
  const paperFrom = (i: number, step: number) => (i < 0 ? 0 : Math.max(paperAt(i), paperAt(i + step), paperAt(i + 2 * step)));
  for (let i = 0; i < n; i++) if (dark[i]) {
    let around = 0;
    for (const [dx, dy] of DIRECTIONS) {
      const step = dy * w + dx;
      const a = end(i, -dx, -dy);
      const b = a === FAR ? FAR : end(i, dx, dy);
      if (b !== FAR) around = Math.min(around || 255, Math.max(paperFrom(a, -step), paperFrom(b, step)) || paper);
    }
    if (light[i]! * paper >= PRINT * own * around) dark[i] = 0;
  }
  print = grown(dark, w, h, edge);
  for (let i = 0; i < n; i++) if (clean[i]) print[i] = 0;

  const closed = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    if (!print[i]) closed[i] = alpha[i]!;
    else for (const [dx, dy] of DIRECTIONS) {
      const a = end(i, -dx, -dy);
      const b = a < 0 ? FAR : end(i, dx, dy);
      if (b >= 0) closed[i] = Math.max(closed[i]!, Math.min(alpha[a]!, alpha[b]!));
    }
  }

  for (let i = 0, p = 0; i < n; i++, p += 4) {
    let a = closed[i]! / 255;
    if (print[i]) {
      // Lines thinner than a stroke are left over from the closing, not ink.
      const x = i % w;
      const y = Math.floor(i / w);
      let sum = 0;
      for (let v = Math.max(0, y - 2); v <= Math.min(h - 1, y + 2); v++) for (let u = Math.max(0, x - 2); u <= Math.min(w - 1, x + 2); u++) sum += closed[v * w + u]!;
      a = Math.min(1, Math.max(0, (sum / 255 / 25 - 0.4) * 5));
      for (let c = 0; c < 3; c++) d[p + c] = color[c]!;
    } else if (a > 0) {
      // Undo the mix with white paper, so the ink does not get lighter when laid over paper again.
      for (let c = 0; c < 3; c++) d[p + c] = (d[p + c]! - 255 * (1 - a)) / a;
    }
    d[p + 3] = a * 255;
  }
}

/**
 * Brightness (`light`) and opacity as ink (`alpha`) of every pixel, `clean` where the ink is pure;
 * the brightness of pure ink (`own`), its `color`, and the brightness of the paper.
 */
function measure({ width, height, data: d }: RgbaImage) {
  const n = width * height;
  const light = new Uint8Array(n);
  const chroma = new Uint8Array(n);
  const lights = new Uint32Array(256);
  const chromas = new Uint32Array(256);
  for (let i = 0, p = 0; i < n; i++, p += 4) {
    const max = Math.max(d[p]!, d[p + 1]!, d[p + 2]!);
    lights[(light[i] = max)]!++;
    chromas[(chroma[i] = max - Math.min(d[p]!, d[p + 1]!, d[p + 2]!))]!++;
  }
  // The strongest colour in the crop is full ink.
  const full = Math.max(40, highest(chromas, n / 50));
  const inks = new Uint32Array(256);
  const color = [0, 0, 0];
  let count = 0;
  for (let i = 0; i < n; i++) if (chroma[i]! >= 0.8 * full) {
    count++;
    inks[light[i]!]!++;
    for (let c = 0; c < 3; c++) color[c]! += d[4 * i + c]!;
  }
  const own = Math.max(1, highest(inks, count / 2));
  return {
    light,
    alpha: chroma.map((c) => 255 * Math.min(1, Math.max(0, (c - 24) / Math.max(24, full * 0.8 - 24)))),
    clean: chroma.map((c, i) => (c >= 0.8 * full && light[i]! > 0.92 * own ? 1 : 0)),
    own,
    paper: Math.max(own, highest(lights, n / 10)),
    color: color.map((v) => v / Math.max(1, count)),
  };
}

/** The value that `count` pixels reach or exceed. */
function highest(histogram: Uint32Array, count: number): number {
  let v = 255;
  for (let c = 0; v > 0 && (c += histogram[v]!) < count; v--);
  return v;
}

/** The mask with a margin of `r` pixels. */
function grown(mask: Uint8Array, w: number, h: number, r: number): Uint8Array {
  const wide = new Uint8Array(mask.length);
  const out = new Uint8Array(mask.length);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (mask[y * w + x]) wide.fill(1, y * w + Math.max(0, x - r), y * w + Math.min(w, x + r + 1));
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (wide[y * w + x]) for (let k = Math.max(0, y - r); k <= Math.min(h - 1, y + r); k++) out[k * w + x] = 1;
  return out;
}
