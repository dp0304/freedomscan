/**
 * Synthetic scan pages for the filters-v2 / fixes tests: glyph-like text, stamp, signature,
 * photo and portrait patches, solid block, shading, show-through ghosts, screen moiré, halftone
 * and specks. Deterministic, independent of the library under test.
 */
import type { RgbaImage } from "../src/index.ts";
import { blurImage, drawSegment, fillEllipse, fillRectRgb, type RGB, rng, solid } from "./helpers.ts";

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

export type Pt = [number, number];

/**
 * One CJK-like glyph of `size` px at (x, y): 3–5 straight strokes (horizontals, verticals, a
 * diagonal) inside the em box. Returns stroke-centre sample points.
 */
export function glyph(img: RgbaImage, x: number, y: number, size: number, width: number, rgb: RGB, rand: () => number): Pt[] {
  const pts: Pt[] = [];
  const m = size * 0.12;
  const seg = (ax: number, ay: number, bx: number, by: number) => {
    drawSegment(img, { x: ax, y: ay }, { x: bx, y: by }, width, rgb);
    pts.push([Math.round((ax + bx) / 2 - 0.5), Math.round((ay + by) / 2 - 0.5)]);
  };
  const n = 3 + Math.floor(rand() * 3);
  for (let k = 0; k < n; k++) {
    const t = rand();
    if (t < 0.45) {
      const yy = y + m + rand() * (size - 2 * m);
      const x0 = x + m + rand() * size * 0.3;
      seg(x0, yy, x0 + size * (0.35 + rand() * 0.4), yy);
    } else if (t < 0.85) {
      const xx = x + m + rand() * (size - 2 * m);
      const y0 = y + m + rand() * size * 0.3;
      seg(xx, y0, xx, y0 + size * (0.35 + rand() * 0.4));
    } else {
      seg(x + m, y + size - m, x + size * 0.6, y + m + size * 0.3);
    }
  }
  return pts;
}

/** Rows of glyphs; returns their stroke-centre points. */
export function textBlock(
  img: RgbaImage,
  box: Box,
  opts: { size: number; width: number; rgb: RGB; seed: number; gap?: number; lineGap?: number },
): Pt[] {
  const rand = rng(opts.seed);
  const pts: Pt[] = [];
  const pitch = opts.size + (opts.gap ?? Math.round(opts.size * 0.15));
  const line = opts.size + (opts.lineGap ?? Math.round(opts.size * 0.7));
  for (let y = box.y; y + opts.size <= box.y + box.h; y += line) {
    for (let x = box.x; x + opts.size <= box.x + box.w; x += pitch) {
      if (rand() < 0.08) continue; // a space
      pts.push(...glyph(img, x, y, opts.size, opts.width, opts.rgb, rand));
    }
  }
  return pts;
}

export interface ScanPage {
  img: RgbaImage;
  /** Stroke centres of the black text. */
  ink: Pt[];
  /** Blank paper sample points (between lines / margins). */
  paper: Pt[];
  stamp?: Pt[];
  signature?: Pt[];
  photo?: Box;
  portrait?: Box;
  block?: Box;
}

export interface ScanPageOptions {
  w?: number;
  h?: number;
  paper?: RGB;
  /** Multiplicative falloff + soft cast shadow in the lower right. */
  shade?: boolean;
  stamp?: boolean;
  signature?: boolean;
  /** Grey gradient photo. */
  photo?: boolean;
  /** Smooth "face" patch (portrait) — tests mid-tone handling. */
  portrait?: boolean;
  /** Solid black block (eco mode). */
  block?: boolean;
  seed?: number;
}

/** A document photo: text, optional stamp / signature / photo / portrait / solid block / shading. */
export function scanPage(o: ScanPageOptions = {}): ScanPage {
  const W = o.w ?? 1000;
  const H = o.h ?? 1400;
  const k = W / 1000;
  const img = solid(W, H, o.paper ?? [240, 238, 232]);
  const size = Math.round(22 * k);
  const ink = textBlock(img, { x: Math.round(80 * k), y: Math.round(90 * k), w: Math.round(840 * k), h: Math.round(420 * k) }, { size, width: Math.max(2, 2.6 * k), rgb: [28, 28, 34], seed: (o.seed ?? 1) * 7 });
  ink.push(...textBlock(img, { x: Math.round(80 * k), y: Math.round(1020 * k), w: Math.round(840 * k), h: Math.round(260 * k) }, { size, width: Math.max(2, 2.6 * k), rgb: [28, 28, 34], seed: (o.seed ?? 1) * 7 + 1 }));
  const page: ScanPage = { img, ink, paper: [] };
  // paper samples: left / right margins and the gaps between text lines
  for (let y = Math.round(60 * k); y < H - 60 * k; y += Math.round(97 * k)) {
    page.paper.push([Math.round(30 * k), y], [W - Math.round(30 * k), y]);
  }
  if (o.photo) {
    const b = { x: Math.round(80 * k), y: Math.round(560 * k), w: Math.round(380 * k), h: Math.round(260 * k) };
    for (let y = b.y; y < b.y + b.h; y++) {
      for (let x = b.x; x < b.x + b.w; x++) {
        const v = 50 + ((x - b.x) / b.w) * 150 + Math.sin((y - b.y) / 14) * 18;
        img.data.set([v * 0.9, v, v * 1.1], (y * W + x) * 4);
      }
    }
    page.photo = b;
  }
  if (o.portrait) {
    // skin-tone face on a light-blue backdrop, smooth shading (mid-tones everywhere)
    const b = { x: Math.round(540 * k), y: Math.round(560 * k), w: Math.round(300 * k), h: Math.round(380 * k) };
    fillRectRgb(img, b.x, b.y, b.w, b.h, [150, 185, 215]);
    const cx = b.x + b.w / 2;
    const cy = b.y + b.h * 0.45;
    const rx = b.w * 0.3;
    const ry = b.h * 0.3;
    for (let y = b.y; y < b.y + b.h; y++) {
      for (let x = b.x; x < b.x + b.w; x++) {
        const d = ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2;
        if (d > 1) continue;
        const l = 0.65 + 0.35 * (1 - d) - 0.25 * ((x - cx) / rx);
        img.data.set([225 * l, 175 * l, 145 * l], (y * W + x) * 4);
      }
    }
    page.portrait = b;
  }
  if (o.block) {
    const b = { x: Math.round(80 * k), y: Math.round(860 * k), w: Math.round(380 * k), h: Math.round(120 * k) };
    fillRectRgb(img, b.x, b.y, b.w, b.h, [25, 25, 28]);
    page.block = b;
  }
  if (o.stamp) {
    const cx = Math.round(760 * k);
    const cy = Math.round(1150 * k);
    const r = Math.round(85 * k);
    // red ring + star-ish centre over the text
    for (let t = 0; t < 360; t += 2) {
      const a = (t * Math.PI) / 180;
      const b = ((t + 2) * Math.PI) / 180;
      drawSegment(img, { x: cx + r * Math.cos(a), y: cy + r * Math.sin(a) }, { x: cx + r * Math.cos(b), y: cy + r * Math.sin(b) }, 6 * k, [205, 45, 50]);
    }
    fillEllipse(img, cx, cy, 22 * k, 22 * k, [205, 45, 50]);
    page.stamp = [
      [cx + r, cy],
      [cx - r, cy],
      [cx, cy],
    ];
  }
  if (o.signature) {
    const pts = [
      [120, 1330],
      [170, 1300],
      [210, 1345],
      [260, 1295],
      [300, 1340],
    ].map(([x, y]) => ({ x: x * k, y: y * k }));
    for (let i = 0; i + 1 < pts.length; i++) drawSegment(img, pts[i], pts[i + 1], 4 * k, [35, 60, 170]);
    page.signature = pts.slice(0, -1).map((p, i) => [Math.round((p.x + pts[i + 1].x) / 2), Math.round((p.y + pts[i + 1].y) / 2)]);
  }
  if (o.shade) shadePage(img);
  return page;
}

/** Smooth light falloff (≈ 40 % to the lower right) + a soft-edged cast shadow. In place. */
export function shadePage(img: RgbaImage): void {
  const { width: W, height: H, data } = img;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const sx = Math.min(1, Math.max(0, (x - 0.62 * W) / (0.07 * W)));
      const sy = Math.min(1, Math.max(0, (y - 0.55 * H) / (0.05 * H)));
      const f = 1 - 0.35 * (x / W) * (y / H) - 0.2 * sx * sy;
      const p = (y * W + x) * 4;
      // the shadow is a little blue (sky light), the lamp warm
      data[p] *= f * (1 - 0.04 * sx * sy);
      data[p + 1] *= f;
      data[p + 2] *= f * (1 + 0.03 * sx * sy);
    }
  }
}

/** Mean luma at points. */
export function meanLuma(img: RgbaImage, pts: readonly Pt[]): number {
  let s = 0;
  for (const [x, y] of pts) {
    const p = (y * img.width + x) * 4;
    s += 0.299 * img.data[p] + 0.587 * img.data[p + 1] + 0.114 * img.data[p + 2];
  }
  return s / Math.max(1, pts.length);
}

/** Mean RGB over a box. */
export function meanRgb(img: RgbaImage, b: Box): RGB {
  const s = [0, 0, 0];
  let n = 0;
  for (let y = b.y; y < b.y + b.h; y++) {
    for (let x = b.x; x < b.x + b.w; x++) {
      const p = (y * img.width + x) * 4;
      s[0] += img.data[p];
      s[1] += img.data[p + 1];
      s[2] += img.data[p + 2];
      n++;
    }
  }
  return [s[0] / n, s[1] / n, s[2] / n];
}

/**
 * Show-through page: front text (sharp), faint pencil (sharp, light), and the mirrored text of
 * the back side, blurred by the paper (σ ≈ 2.5 px) and light. Returns sample points of each; `beside`
 * are points of the back's text within a few pixels of the front's.
 */
export function showThroughPage(seed = 3): { img: RgbaImage; ink: Pt[]; pencil: Pt[]; ghost: Pt[]; beside: Pt[]; paper: Pt[] } {
  const W = 1000;
  const H = 1400;
  const paper: RGB = [242, 240, 234];
  // back side: text on white, mirrored, blurred
  const back = solid(W, H, [255, 255, 255]);
  textBlock(back, { x: 60, y: 60, w: 880, h: 1280 }, { size: 26, width: 3, rgb: [20, 20, 20], seed: seed * 11, lineGap: 22 });
  const mirrored = solid(W, H, [255, 255, 255]);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) mirrored.data.set(back.data.subarray((y * W + (W - 1 - x)) * 4, (y * W + (W - 1 - x)) * 4 + 3), (y * W + x) * 4);
  const ghostLayer = blurImage(mirrored, 2, 2);
  const img = solid(W, H, paper);
  const d = img.data;
  for (let p = 0; p < d.length; p += 4) {
    const g = 1 - 0.22 * (1 - ghostLayer.data[p] / 255); // ≈ 30–45 levels at full ink
    d[p] *= g;
    d[p + 1] *= g;
    d[p + 2] *= g;
  }
  // front: text in the upper half, pencil notes in the lower half (sharp)
  const ink = textBlock(img, { x: 80, y: 90, w: 840, h: 520 }, { size: 24, width: 2.8, rgb: [25, 25, 30], seed: seed * 5 });
  const pencil = textBlock(img, { x: 80, y: 760, w: 840, h: 260 }, { size: 28, width: 1.8, rgb: [150, 150, 158], seed: seed * 5 + 2, lineGap: 30 });
  // ghost samples: dark points of the ghost layer far from any front mark
  const front = solid(W, H, [255, 255, 255]);
  textBlock(front, { x: 80, y: 90, w: 840, h: 520 }, { size: 24, width: 2.8, rgb: [0, 0, 0], seed: seed * 5 });
  textBlock(front, { x: 80, y: 760, w: 840, h: 260 }, { size: 28, width: 1.8, rgb: [0, 0, 0], seed: seed * 5 + 2, lineGap: 30 });
  const frontNear = blurImage(front, 6, 1);
  const frontClose = blurImage(front, 4, 1);
  const ghost: Pt[] = [];
  const beside: Pt[] = [];
  const paperPts: Pt[] = [];
  for (let y = 20; y < H - 20; y += 3) {
    for (let x = 20; x < W - 20; x += 3) {
      const p = (y * W + x) * 4;
      if (frontNear.data[p] < 254) {
        if (frontClose.data[p] >= 254 && ghostLayer.data[p] < 120) beside.push([x, y]);
        continue;
      }
      if (ghostLayer.data[p] < 120) ghost.push([x, y]);
      else if (ghostLayer.data[p] > 253) paperPts.push([x, y]);
    }
  }
  return { img, ink, pencil, ghost, beside, paper: paperPts };
}

/**
 * A screen photographed: text + UI blocks, with a luma stripe pattern (period 7 px, 30°) and a
 * colour stripe pattern (period 12 px, −25°) over everything.
 */
export function moirePage(): { img: RgbaImage; ink: Pt[]; flat: Box; luma: [number, number]; chroma: [number, number] } {
  const W = 1000;
  const H = 700;
  const img = solid(W, H, [235, 238, 242]);
  const ink = textBlock(img, { x: 60, y: 60, w: 880, h: 200 }, { size: 22, width: 2.6, rgb: [30, 32, 38], seed: 21 });
  fillRectRgb(img, 60, 330, 160, 50, [40, 140, 80]);
  fillRectRgb(img, 260, 330, 160, 50, [210, 120, 40]);
  const ang1 = (30 * Math.PI) / 180;
  const f1: [number, number] = [Math.cos(ang1) / 7, Math.sin(ang1) / 7];
  const ang2 = (-25 * Math.PI) / 180;
  const f2: [number, number] = [Math.cos(ang2) / 12, Math.sin(ang2) / 12];
  const d = img.data;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const p = (y * W + x) * 4;
      const s1 = Math.sin(2 * Math.PI * (f1[0] * x + f1[1] * y));
      const s2 = Math.sin(2 * Math.PI * (f2[0] * x + f2[1] * y));
      const g = 1 + 0.1 * s1;
      d[p] = d[p] * g + 16 * s2;
      d[p + 1] = d[p + 1] * g - 8 * s2;
      d[p + 2] = d[p + 2] * g - 16 * s2;
    }
  }
  return { img, ink, flat: { x: 500, y: 420, w: 400, h: 220 }, luma: f1, chroma: f2 };
}

/** The parts of `screenPage`: what is printed where. */
export interface ScreenPage {
  img: RgbaImage;
  /** The same page without the screen's pattern. */
  clean: RgbaImage;
  ink: Pt[];
  link: Pt[];
  pale: Pt[];
  blank: Box;
  /** Coloured areas, in place of the blank one (`areas`). */
  areas: { box: Box; rgb: [number, number, number] }[];
}

/**
 * A page on a monitor, as a camera sees it: the red, green and blue strips of the pixels beat with the camera's own at
 * slowly changing periods (≈ 5 … 9 px and ≈ 30 px, curved, a third of a turn apart). Dark text, a blue link,
 * (`pale`) lines washed out by a reflection, and (`areas`) a bar, a bubble and a button as on a web page.
 */
export function screenPage(opts: { pale?: number; areas?: boolean; seed?: number } = {}): ScreenPage {
  const W = 1000;
  const H = 1400;
  const clean = solid(W, H, [226, 229, 234]);
  const ink = textBlock(clean, { x: 70, y: 70, w: 860, h: 420 }, { size: 22, width: 2.6, rgb: [34, 36, 42], seed: 41 });
  const link = textBlock(clean, { x: 70, y: 540, w: 500, h: 70 }, { size: 22, width: 2.8, rgb: [36, 84, 196], seed: 43 });
  const grey = opts.pale ?? 0;
  const pale = grey ? textBlock(clean, { x: 70, y: 660, w: 860, h: 420 }, { size: 22, width: 2.6, rgb: [grey, grey + 2, grey + 6], seed: 47 }) : [];
  const areas: ScreenPage["areas"] = opts.areas
    ? [
        { box: { x: 70, y: 1120, w: 860, h: 56 }, rgb: [44, 104, 208] },
        { box: { x: 70, y: 1214, w: 420, h: 130 }, rgb: [140, 214, 98] },
        { box: { x: 560, y: 1226, w: 260, h: 90 }, rgb: [232, 112, 10] },
      ]
    : [];
  for (const { box, rgb } of areas) fillRectRgb(clean, box.x, box.y, box.w, box.h, rgb);
  const img: RgbaImage = { width: W, height: H, data: new Uint8ClampedArray(clean.data) };
  const rand = rng(opts.seed ?? 5);
  const d = img.data;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const p = (y * W + x) * 4;
      const fine = 2 * Math.PI * (x / 9 + y / 14 + (x * x) / 24000 + (x * y) / 40000);
      const slow = 2 * Math.PI * (y / 30 - x / 70 + (y * y) / 90000);
      for (let c = 0; c < 3; c++) {
        const turn = (2 * Math.PI * c) / 3;
        d[p + c] = d[p + c] * (1 + 0.11 * Math.sin(fine + turn) + 0.05 * Math.sin(slow - turn)) + 5 * (rand() - 0.5);
      }
    }
  }
  return { img, clean, ink, link, pale, blank: { x: 70, y: 1120, w: 860, h: 240 }, areas };
}

/** What is printed where on `wavesPage`. */
export interface WavesPage {
  img: RgbaImage;
  /** The same page without the waves. */
  clean: RgbaImage;
  ink: Pt[];
  /** Blank paper between the text and the table. */
  blank: Box;
  /** Pale tints: the heads of a table, a highlighted strip. */
  tints: { box: Box; rgb: [number, number, number] }[];
}

/**
 * A page on a monitor whose pixels nearly keep step with the camera's: hardly any fine pattern, but its red, green and
 * blue swing slowly over the page (one wave in ≈ 45 … 90 px, curved), a third of a turn apart. (`waves: 0`: the page
 * alone; `light`: in light that changes its colour across the page instead; `fading`: level bands, one in 26 px, that are
 * strong across the middle of the page and gone at its top and bottom.)
 */
export function wavesPage(opts: { waves?: number; light?: boolean; fading?: boolean; seed?: number } = {}): WavesPage {
  const { waves = 0.045, light = false, fading = false, seed = 5 } = opts;
  const { img: clean, ink } = scanPage({ paper: [214, 214, 212] });
  const { width: W, height: H } = clean;
  const tints: WavesPage["tints"] = [
    { box: { x: 80, y: 760, w: 220, h: 180 }, rgb: [214, 182, 204] },
    { box: { x: 560, y: 960, w: 330, h: 30 }, rgb: [212, 206, 140] },
  ];
  for (const { box, rgb } of tints) fillRectRgb(clean, box.x, box.y, box.w, box.h, rgb);
  for (let y = 760; y <= 940; y += 60) fillRectRgb(clean, 80, y, 840, 2, [60, 60, 64]);
  for (const x of [80, 300, 610, 918]) fillRectRgb(clean, x, 760, 2, 182, [60, 60, 64]);
  const img: RgbaImage = { width: W, height: H, data: new Uint8ClampedArray(clean.data) };
  const rand = rng(seed);
  const d = img.data;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const p = (y * W + x) * 4;
      const slow = 2 * Math.PI * (fading ? y / 26 + (x * x) / 700000 : y / 75 + x / 160 + (x * x) / 60000 + (y * y) / 200000);
      const swing = fading ? waves * Math.exp(-(((y - 0.47 * H) / (0.17 * H)) ** 2)) : waves;
      for (let c = 0; c < 3; c++) {
        const lamp = light ? 1 + 0.07 * (c - 1) * Math.sin((Math.PI * (x + y)) / 1200) : 1;
        d[p + c] = d[p + c] * lamp * (1 + swing * Math.sin(slow + (2 * Math.PI * c) / 3)) + 3 * (rand() - 0.5);
      }
    }
  }
  return { img, clean, ink, blank: { x: 80, y: 560, w: 840, h: 160 }, tints };
}

/**
 * A page on a monitor with a fine coloured pattern: bands (one in `period` px) in which red, green and blue are lightest a
 * third of a turn after each other, green swinging least. `kind: "ink"`: the same bands printed in pale green, which darkens all three
 * in the same place; `"grain"`: no bands, but noise that is stronger in red and blue, as in a photo taken in poor light.
 */
export function bandsPage(opts: { kind?: "screen" | "ink" | "grain"; swing?: number; period?: number; seed?: number } = {}): { img: RgbaImage; ink: Pt[]; blank: Box } {
  const { kind = "screen", swing = 1, period = 14, seed = 9 } = opts;
  const { img, ink } = scanPage({ paper: [204, 200, 196] });
  const { width: W, height: H, data: d } = img;
  const rand = rng(seed);
  const size = [0.055 * swing, 0.02 * swing, 0.04 * swing];
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const p = (y * W + x) * 4;
      const at = 2 * Math.PI * ((x + y / 4) / period + (x * y) / 900000);
      for (let c = 0; c < 3; c++) {
        const band = kind === "ink" ? Math.sin(at) - 1 : kind === "screen" ? Math.sin(at + (2 * Math.PI * c) / 3) : 0;
        d[p + c] = d[p + c] * (1 + size[c] * band) + (kind === "grain" ? 700 * size[c] : 3) * (rand() - 0.5);
      }
    }
  }
  return { img, ink, blank: { x: 80, y: 560, w: 840, h: 160 } };
}

/**
 * Magazine page: text, and a halftone picture (round dots, 5 px screen at 45°, smooth tones,
 * slightly blurred by the camera). Returns the picture box and text points.
 */
export function halftonePage(): { img: RgbaImage; ink: Pt[]; picture: Box; text: Box } {
  const W = 1000;
  const H = 1300;
  const img = solid(W, H, [244, 242, 236]);
  const text = { x: 80, y: 760, w: 840, h: 460 };
  const ink = textBlock(img, text, { size: 22, width: 2.6, rgb: [25, 25, 30], seed: 31 });
  const picture = { x: 100, y: 80, w: 800, h: 600 };
  const period = 5;
  const c = Math.SQRT1_2;
  for (let y = picture.y; y < picture.y + picture.h; y++) {
    for (let x = picture.x; x < picture.x + picture.w; x++) {
      // tone: a soft landscape (sky gradient, a dark hill)
      const u = (x - picture.x) / picture.w;
      const v = (y - picture.y) / picture.h;
      const hill = v > 0.55 + 0.15 * Math.sin(u * 6) ? 0.75 : 0.25 + 0.3 * v;
      // screen coordinates in cells (45°)
      const su = ((x * c + y * c) / period) % 1;
      const sv = ((x * c - y * c) / period + 1000) % 1;
      const dist = Math.hypot(su - 0.5, sv - 0.5);
      // round dot whose area ∝ tone
      const r = Math.sqrt(hill / Math.PI);
      const a = Math.max(0, Math.min(1, (r - dist) * period + 0.5));
      const p = (y * W + x) * 4;
      img.data[p] = 244 - a * 200;
      img.data[p + 1] = 242 - a * 180;
      img.data[p + 2] = 236 - a * 150;
    }
  }
  const blurred = blurImage(img, 1, 1);
  return { img: blurred, ink, picture, text };
}

/**
 * The same thin page in dim light, with a lamp's reflection over its lower part: the paper there is
 * nearly white, the back hardly shows, and what is printed in front is as pale and soft as a ghost.
 */
export function lampOnThinPage(seed = 3): { img: RgbaImage; ink: Pt[]; ghost: Pt[]; washed: Pt[]; around: Pt[] } {
  const { img, ink, ghost } = showThroughPage(seed);
  const { width: W, height: H, data: d } = img;
  const top = 1090;
  const layer = solid(W, H, [255, 255, 255]);
  const washed = textBlock(layer, { x: 200, y: top + 50, w: 600, h: 180 }, { size: 24, width: 2.8, rgb: [0, 0, 0], seed: seed * 7 });
  const soft = blurImage(layer, 1, 3);
  for (let y = 0; y < H; y++) {
    const lamp = 0.9 * Math.min(1, Math.max(0, (y - top) / 40));
    for (let x = 0, p = y * W * 4; x < W; x++, p += 4) {
      const print = 1 - 0.22 * (1 - soft.data[p] / 255);
      for (let c = 0; c < 3; c++) {
        const v = 0.78 * d[p + c];
        d[p + c] = (v + (250 - v) * lamp) * print;
      }
    }
  }
  const around: Pt[] = [];
  for (let y = top + 60; y < top + 220; y += 3) for (let x = 200; x < 800; x += 3) if (soft.data[(y * W + x) * 4] === 255) around.push([x, y]);
  return { img, ink, ghost: ghost.filter(([, y]) => y < top - 10), washed, around };
}
