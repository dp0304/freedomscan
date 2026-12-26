/**
 * Synthetic scenes for the scan-mode tests (exam papers, MRZ documents, carbon forms, cards,
 * curled pages). Deterministic (seeded PRNG) and independent of the library under test: own
 * stroke rasterizer with per-class ground truth, own camera model (lateral chromatic
 * aberration, blur, tinted uneven light, noise), own resampling. Every document is a specimen.
 */
import type { Point, RgbaImage } from "../src/index.ts";
import { rng, solid, type RGB } from "./helpers.ts";

// ---------------------------------------------------------------------------------------------
// Drawing with ground truth
// ---------------------------------------------------------------------------------------------

/** Coverage plane (0..255) per drawn class. */
export type Plane = Uint8Array;

/** Blend mode: "over" paints the colour; "multiply" tints like a highlighter / carbon. */
type Blend = "over" | "multiply";

function paint(img: RgbaImage, i: number, rgb: RGB, a: number, blend: Blend): void {
  const d = img.data;
  const p = i * 4;
  if (blend === "over") {
    d[p] = d[p] * (1 - a) + rgb[0] * a;
    d[p + 1] = d[p + 1] * (1 - a) + rgb[1] * a;
    d[p + 2] = d[p + 2] * (1 - a) + rgb[2] * a;
  } else {
    d[p] = d[p] * (1 - a + (a * rgb[0]) / 255);
    d[p + 1] = d[p + 1] * (1 - a + (a * rgb[1]) / 255);
    d[p + 2] = d[p + 2] * (1 - a + (a * rgb[2]) / 255);
  }
}

/** Anti-aliased thick segment; records coverage in `gt` (max). */
export function stroke(
  img: RgbaImage,
  gt: Plane | null,
  a: Point,
  b: Point,
  width: number,
  rgb: RGB,
  alpha = 1,
  blend: Blend = "over",
): void {
  const r = width / 2;
  const x0 = Math.max(0, Math.floor(Math.min(a.x, b.x) - r - 1));
  const x1 = Math.min(img.width - 1, Math.ceil(Math.max(a.x, b.x) + r + 1));
  const y0 = Math.max(0, Math.floor(Math.min(a.y, b.y) - r - 1));
  const y1 = Math.min(img.height - 1, Math.ceil(Math.max(a.y, b.y) + r + 1));
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy || 1;
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const px = x + 0.5;
      const py = y + 0.5;
      const t = Math.max(0, Math.min(1, ((px - a.x) * dx + (py - a.y) * dy) / len2));
      const d = Math.hypot(px - a.x - t * dx, py - a.y - t * dy);
      const cov = Math.max(0, Math.min(1, r + 0.5 - d));
      if (cov <= 0) continue;
      const i = y * img.width + x;
      if (gt && gt[i] >= cov * 255) continue; // already painted at least as strongly (joints)
      const prev = gt ? gt[i] / 255 : 0;
      // Paint only the coverage increase so polyline joints don't double up.
      const add = (cov - prev) / (1 - prev * alpha || 1);
      paint(img, i, rgb, Math.min(1, add) * alpha, blend);
      if (gt) gt[i] = Math.round(cov * 255);
    }
  }
}

export function polyline(img: RgbaImage, gt: Plane | null, pts: Point[], width: number, rgb: RGB, alpha = 1, blend: Blend = "over"): void {
  for (let i = 0; i + 1 < pts.length; i++) stroke(img, gt, pts[i], pts[i + 1], width, rgb, alpha, blend);
}

/** Filled axis-aligned rectangle (blend), recording coverage. */
export function rect(img: RgbaImage, gt: Plane | null, x: number, y: number, w: number, h: number, rgb: RGB, alpha = 1, blend: Blend = "over"): void {
  for (let yy = Math.max(0, y); yy < Math.min(img.height, y + h); yy++) {
    for (let xx = Math.max(0, x); xx < Math.min(img.width, x + w); xx++) {
      const i = yy * img.width + xx;
      paint(img, i, rgb, alpha, blend);
      if (gt) gt[i] = 255;
    }
  }
}

/**
 * Pseudo-glyph: 2–4 strokes inside a cell (cw × ch), seeded. Stands in for printed characters
 * (monospace when drawn at a fixed pitch).
 */
export function glyph(img: RgbaImage, gt: Plane | null, x: number, y: number, cw: number, ch: number, seed: number, width: number, rgb: RGB): void {
  const r = rng(seed * 7919 + 17);
  const k = 2 + Math.floor(r() * 3);
  const L = x + 0.18 * cw;
  const R = x + 0.82 * cw;
  const T = y;
  const B = y + ch;
  const M = y + ch / 2;
  const opts: [Point, Point][] = [
    [{ x: L, y: T }, { x: L, y: B }],
    [{ x: R, y: T }, { x: R, y: B }],
    [{ x: L, y: T }, { x: R, y: T }],
    [{ x: L, y: B }, { x: R, y: B }],
    [{ x: L, y: M }, { x: R, y: M }],
    [{ x: L, y: T }, { x: R, y: B }],
    [{ x: L, y: B }, { x: R, y: T }],
    [{ x: (L + R) / 2, y: T }, { x: (L + R) / 2, y: B }],
  ];
  const used = new Set<number>();
  while (used.size < k) used.add(Math.floor(r() * opts.length));
  for (const j of used) stroke(img, gt, opts[j][0], opts[j][1], width, rgb);
}

/** A cursive-like handwritten word: a chain of loops, `n` letters wide, starting at (x, y) (baseline). */
export function scribble(img: RgbaImage, gt: Plane | null, x: number, y: number, n: number, size: number, width: number, rgb: RGB, seed: number, alpha = 1): void {
  const r = rng(seed);
  const pts: Point[] = [];
  const steps = n * 10;
  let ph = r() * 6;
  for (let i = 0; i <= steps; i++) {
    const t = i / 10;
    ph += 0.55 + 0.25 * r();
    pts.push({
      x: x + t * size * 0.75 + Math.sin(ph) * size * 0.22,
      y: y - size * 0.45 - Math.cos(ph * 1.3) * size * 0.42 - Math.sin(t * 0.7) * size * 0.08,
    });
  }
  polyline(img, gt, pts, width, rgb, alpha);
}

// ---------------------------------------------------------------------------------------------
// Camera
// ---------------------------------------------------------------------------------------------

export interface CameraOptions {
  /** Lateral chromatic aberration: R magnified by (1 + ca), B by (1 − ca) about the centre. */
  ca?: number;
  /** Illuminant (multiplies R, G, B). */
  tint?: RGB;
  /** Light level at the brightest corner (0..1) and fall-off across the page. */
  level?: number;
  falloff?: number;
  /** Uniform noise amplitude (± levels). */
  noise?: number;
  seed?: number;
  /**
   * Soft elliptical shadow (a hand or phone over the page): centre and radii as fractions of the
   * page, light × (1 − depth) inside, a soft edge of half the radius.
   */
  shadow?: { cx: number; cy: number; rx: number; ry: number; depth: number };
}

/** Simulated phone capture of a flat page (new image). */
export function camera(src: RgbaImage, o: CameraOptions = {}): RgbaImage {
  const W = src.width;
  const H = src.height;
  const ca = o.ca ?? 0.0008;
  const tint = o.tint ?? [1, 0.97, 0.9];
  const level = o.level ?? 0.95;
  const fall = o.falloff ?? 0.18;
  const amp = o.noise ?? 3;
  const r = rng(o.seed ?? 5);
  const cx = W / 2;
  const cy = H / 2;
  const d = src.data;
  const bil = (x: number, y: number, c: number): number => {
    x = Math.min(W - 1, Math.max(0, x));
    y = Math.min(H - 1, Math.max(0, y));
    const x0 = x | 0;
    const y0 = y | 0;
    const x1 = Math.min(W - 1, x0 + 1);
    const y1 = Math.min(H - 1, y0 + 1);
    const fx = x - x0;
    const fy = y - y0;
    return (
      (d[(y0 * W + x0) * 4 + c] * (1 - fx) + d[(y0 * W + x1) * 4 + c] * fx) * (1 - fy) +
      (d[(y1 * W + x0) * 4 + c] * (1 - fx) + d[(y1 * W + x1) * 4 + c] * fx) * fy
    );
  };
  // CA, then a 3×3 binomial blur.
  const a = new Float32Array(W * H * 3);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const dx = x + 0.5 - cx;
      const dy = y + 0.5 - cy;
      const i = (y * W + x) * 3;
      a[i] = bil(cx + dx * (1 + ca) - 0.5, cy + dy * (1 + ca) - 0.5, 0);
      a[i + 1] = d[(y * W + x) * 4 + 1];
      a[i + 2] = bil(cx + dx * (1 - ca) - 0.5, cy + dy * (1 - ca) - 0.5, 2);
    }
  }
  const out = solid(W, H, [0, 0, 0]);
  const o4 = out.data;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const u = x / W;
      const v = y / H;
      let g = level * (1 - fall * (0.6 * u * v + 0.4 * (1 - u) * v)) * (1 - 0.1 * ((u - 0.5) ** 2 + (v - 0.5) ** 2));
      if (o.shadow) {
        const sh = o.shadow;
        const e = Math.hypot((u - sh.cx) / sh.rx, (v - sh.cy) / sh.ry);
        g *= 1 - sh.depth * Math.min(1, Math.max(0, (1.25 - e) / 0.5));
      }
      const n = (r() + r() + r() - 1.5) * amp;
      for (let c = 0; c < 3; c++) {
        let s = 0;
        let wsum = 0;
        for (let ky = -1; ky <= 1; ky++) {
          const yy = Math.min(H - 1, Math.max(0, y + ky));
          for (let kx = -1; kx <= 1; kx++) {
            const xx = Math.min(W - 1, Math.max(0, x + kx));
            const w = (ky === 0 ? 2 : 1) * (kx === 0 ? 2 : 1);
            s += a[(yy * W + xx) * 3 + c] * w;
            wsum += w;
          }
        }
        o4[(y * W + x) * 4 + c] = (s / wsum) * g * tint[c] + n;
      }
    }
  }
  return out;
}

/** Rotate by a small angle about the centre onto a larger canvas filled with `fill`. */
export function rotateSmall(src: RgbaImage, deg: number, fill: RGB = [110, 100, 90]): RgbaImage {
  const t = (deg * Math.PI) / 180;
  const c = Math.cos(t);
  const s = Math.sin(t);
  const W = src.width;
  const H = src.height;
  const OW = Math.ceil(W * Math.abs(c) + H * Math.abs(s)) + 20;
  const OH = Math.ceil(W * Math.abs(s) + H * Math.abs(c)) + 20;
  const out = solid(OW, OH, fill);
  const d = src.data;
  for (let y = 0; y < OH; y++) {
    for (let x = 0; x < OW; x++) {
      const dx = x + 0.5 - OW / 2;
      const dy = y + 0.5 - OH / 2;
      const sx = c * dx + s * dy + W / 2 - 0.5;
      const sy = -s * dx + c * dy + H / 2 - 0.5;
      if (sx < 0 || sy < 0 || sx > W - 1 || sy > H - 1) continue;
      const x0 = sx | 0;
      const y0 = sy | 0;
      const x1 = Math.min(W - 1, x0 + 1);
      const y1 = Math.min(H - 1, y0 + 1);
      const fx = sx - x0;
      const fy = sy - y0;
      const p = (y * OW + x) * 4;
      for (let k = 0; k < 3; k++) {
        out.data[p + k] =
          (d[(y0 * W + x0) * 4 + k] * (1 - fx) + d[(y0 * W + x1) * 4 + k] * fx) * (1 - fy) +
          (d[(y1 * W + x0) * 4 + k] * (1 - fx) + d[(y1 * W + x1) * 4 + k] * fx) * fy;
      }
    }
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Exam paper
// ---------------------------------------------------------------------------------------------

export const INK = {
  print: [28, 28, 32] as RGB,
  blue: [32, 62, 175] as RGB,
  blueBlack: [40, 46, 84] as RGB,
  black: [26, 26, 30] as RGB,
  pencil: [96, 96, 102] as RGB,
  red: [205, 32, 42] as RGB,
  highlighter: [255, 236, 64] as RGB,
};

export interface ExamScene {
  img: RgbaImage;
  /** Coverage per class (0..255). */
  gt: Record<"print" | "blue" | "blueBlack" | "black" | "pencil" | "red" | "highlighter", Plane>;
}

/**
 * Worksheet 1240 × 1754 (A4 at 150 dpi): printed questions (pseudo-glyph text), answer blanks
 * (underlines), a table with handwritten numbers, blue / blue-black / black pen answers, pencil
 * working in the margin, red grading (✓, circle, score) and a highlighted printed line.
 */
export function examScene(seed = 1): ExamScene {
  const W = 1240;
  const H = 1754;
  const img = solid(W, H, [247, 244, 236]);
  const n = W * H;
  const gt = {
    print: new Uint8Array(n),
    blue: new Uint8Array(n),
    blueBlack: new Uint8Array(n),
    black: new Uint8Array(n),
    pencil: new Uint8Array(n),
    red: new Uint8Array(n),
    highlighter: new Uint8Array(n),
  };
  const r = rng(seed);
  const textLine = (x: number, y: number, chars: number, size = 16): number => {
    let cx = x;
    for (let k = 0; k < chars; k++) {
      if (r() < 0.12) {
        cx += size * 0.6;
        continue;
      }
      glyph(img, gt.print, cx, y, size * 0.85, size, Math.floor(r() * 1e6), 2, INK.print);
      cx += size * 0.95;
    }
    return cx;
  };
  // Title and questions.
  textLine(380, 70, 22, 26);
  const blanks: { x: number; y: number; w: number }[] = [];
  for (let q = 0; q < 12; q++) {
    const y = 160 + q * 62;
    const end = textLine(110, y, 24 + Math.floor(r() * 10));
    const bx = Math.min(end + 20, 900);
    stroke(img, gt.print, { x: bx, y: y + 20 }, { x: bx + 200, y: y + 20 }, 1.6, INK.print);
    blanks.push({ x: bx, y: y + 20, w: 200 });
  }
  // Answers on the blanks: blue ×6, blue-black ×3, black ×2, one blank left empty.
  const inks: ("blue" | "blueBlack" | "black")[] = ["blue", "blue", "blueBlack", "blue", "black", "blue", "blueBlack", "blue", "blue", "blueBlack", "black"];
  inks.forEach((ink, k) => {
    const b = blanks[k];
    scribble(img, gt[ink], b.x + 20, b.y - 3, 4 + (k % 3), 26, 2.4, INK[ink], 100 + k);
  });
  // Table 4 × 3 with handwritten numbers touching the rules.
  const tx = 110;
  const ty = 980;
  const cw = 250;
  const chh = 70;
  for (let i = 0; i <= 4; i++) stroke(img, gt.print, { x: tx + i * cw, y: ty }, { x: tx + i * cw, y: ty + 3 * chh }, 2, INK.print);
  for (let j = 0; j <= 3; j++) stroke(img, gt.print, { x: tx, y: ty + j * chh }, { x: tx + 4 * cw, y: ty + j * chh }, 2, INK.print);
  for (let i = 0; i < 4; i++) textLine(tx + i * cw + 12, ty + 12, 4, 14);
  for (let i = 0; i < 4; i++) {
    for (let j = 1; j < 3; j++) {
      const ink = (i + j) % 3 === 0 ? "blueBlack" : "blue";
      scribble(img, gt[ink], tx + i * cw + 30, ty + j * chh + chh - 8, 3, 30, 2.4, INK[ink], 300 + i * 7 + j);
    }
  }
  // Highlighted printed line.
  const hy = 1290;
  textLine(110, hy, 30);
  rect(img, gt.highlighter, 100, hy - 6, 560, 30, INK.highlighter, 0.55, "multiply");
  // Pencil working in the right margin and below the table.
  for (let k = 0; k < 4; k++) scribble(img, gt.pencil, 1000, 220 + k * 70, 3, 30, 3, INK.pencil, 500 + k, 0.75);
  scribble(img, gt.pencil, 140, 1420, 7, 32, 3, INK.pencil, 520, 0.75);
  // Red grading: ticks next to answers, a circled score, a cross.
  for (let k = 0; k < 8; k++) {
    const b = blanks[k];
    polyline(img, gt.red, [{ x: b.x + 215, y: b.y - 14 }, { x: b.x + 226, y: b.y - 2 }, { x: b.x + 250, y: b.y - 34 }], 3, INK.red);
  }
  const circle: Point[] = [];
  for (let k = 0; k <= 40; k++) circle.push({ x: 1080 + 60 * Math.cos((k / 40) * 2 * Math.PI), y: 90 + 42 * Math.sin((k / 40) * 2 * Math.PI) });
  polyline(img, gt.red, circle, 3, INK.red);
  scribble(img, gt.red, 1050, 108, 2, 40, 3.2, INK.red, 777);
  polyline(img, gt.red, [{ x: 700, y: 1500 }, { x: 760, y: 1560 }], 3, INK.red);
  polyline(img, gt.red, [{ x: 760, y: 1500 }, { x: 700, y: 1560 }], 3, INK.red);
  return { img, gt };
}

/**
 * A handwritten character in black pen: a pseudo-glyph (3–4 strokes) written with a forward
 * slant (x shifts by `slant` × height towards the top), a small rotation and size jitter, the
 * baseline at `y`.
 */
export function handGlyph(img: RgbaImage, gt: Plane | null, x: number, y: number, size: number, seed: number, width: number, rgb: RGB): void {
  const r = rng(seed * 104729 + 3);
  const h = size * (0.9 + 0.2 * r());
  const w = h * (0.7 + 0.2 * r());
  const slant = 0.18 + 0.12 * r();
  const rot = (r() - 0.5) * 0.12;
  const by = y + (r() - 0.5) * 0.12 * size;
  const map = (u: number, v: number): Point => {
    // u, v in 0..1 (v = 0 at the top); slant, then rotate about the glyph centre.
    const px = u * w + slant * (1 - v) * h - w / 2;
    const py = v * h - h / 2;
    return { x: x + w / 2 + px * Math.cos(rot) - py * Math.sin(rot), y: by - h / 2 + px * Math.sin(rot) + py * Math.cos(rot) };
  };
  const opts: [number, number, number, number][] = [
    [0.15, 0.05, 0.15, 0.95],
    [0.85, 0.1, 0.85, 0.9],
    [0.1, 0.12, 0.9, 0.02],
    [0.12, 0.92, 0.95, 0.85],
    [0.1, 0.52, 0.9, 0.45],
    [0.2, 0.1, 0.85, 0.95],
    [0.1, 0.9, 0.85, 0.15],
    [0.5, 0.0, 0.48, 1.0],
  ];
  const k = 3 + Math.floor(r() * 2);
  const used = new Set<number>();
  while (used.size < k) used.add(Math.floor(r() * opts.length));
  for (const j of used) {
    const [u0, v0, u1, v1] = opts[j];
    const j0 = (r() - 0.5) * 0.08;
    const j1 = (r() - 0.5) * 0.08;
    stroke(img, gt, map(u0 + j0, v0 + j1), map(u1 - j1, v1 + j0), width, rgb);
  }
}

export interface BlackExamScene {
  img: RgbaImage;
  /** Coverage planes: all print, its bold part (title, heading, table header), black handwriting. */
  gt: Record<"print" | "bold" | "hand", Plane>;
  /** Handwriting by place: in choice parentheses, on blanks, in a table cell, answer area, scratch. */
  where: Record<"paren" | "blank" | "cell" | "area" | "scratch", Plane>;
}

/**
 * Worksheet 1240 × 1754 (A4 at 150 dpi) answered in black pen only: a bold title centred on the
 * page, a bold section heading, choice questions with "（ ）" answer slots, fill-in blanks, a
 * table (bold header, printed and handwritten scores), a free answer area and scratch work in
 * the margin. Print: upright pseudo-glyphs; handwriting: bigger, slanted, jittered glyphs with a
 * heavier pen. Specimen content only.
 */
export function blackExamScene(seed = 1): BlackExamScene {
  const W = 1240;
  const H = 1754;
  const img = solid(W, H, [247, 244, 236]);
  const n = W * H;
  const gt = { print: new Uint8Array(n), bold: new Uint8Array(n), hand: new Uint8Array(n) };
  const where = {
    paren: new Uint8Array(n),
    blank: new Uint8Array(n),
    cell: new Uint8Array(n),
    area: new Uint8Array(n),
    scratch: new Uint8Array(n),
  };
  const r = rng(seed + 900);
  const PS = 20; // body print size (px)
  const textLine = (x: number, y: number, chars: number, size = PS, width = 2): number => {
    let cx = x;
    for (let k = 0; k < chars; k++) {
      if (r() < 0.1) {
        cx += size * 0.6;
        continue;
      }
      glyph(img, gt.print, cx, y, size * 0.9, size, Math.floor(r() * 1e6), width, INK.print);
      cx += size * 1.05;
    }
    return cx;
  };
  const boldBox = (x0: number, y0: number, x1: number, y1: number) => {
    for (let y = Math.max(0, y0); y < Math.min(H, y1); y++) for (let x = Math.max(0, x0); x < Math.min(W, x1); x++) gt.bold[y * W + x] = gt.print[y * W + x];
  };
  // Handwriting into its place plane (gt.hand is their union).
  const hand = (place: keyof typeof where, x: number, baseline: number, chars: number, size = 1.35 * PS, gap = 0.95): number => {
    let cx = x;
    for (let k = 0; k < chars; k++) {
      const sz = size * (0.92 + 0.16 * r());
      handGlyph(img, where[place], cx, baseline + (r() - 0.5) * 0.1 * size, sz, Math.floor(r() * 1e6), 2.6, INK.black);
      cx += sz * gap * (0.95 + 0.15 * r());
    }
    return cx;
  };
  // Title (bold, centred) and a subtitle line.
  const titleChars = 16;
  const tSize = 32;
  const tx = Math.round(W / 2 - (titleChars * tSize * 1.05) / 2);
  textLine(tx, 60, titleChars, tSize, 4.5);
  boldBox(tx - 4, 56, tx + titleChars * tSize * 1.05 + 4, 60 + tSize + 4);
  textLine(Math.round(W / 2 - 14 * PS * 0.55), 112, 14, Math.round(PS * 0.8));
  // Section heading (bold).
  textLine(90, 170, 9, 22, 3.8);
  boldBox(86, 166, 90 + 9 * 22 * 1.05 + 4, 170 + 22 + 4);
  // Choice questions: text, then an answer slot "（      ）" ending the line.
  const paren = (x: number, y: number, open: boolean) => {
    const pts: Point[] = [];
    for (let k = 0; k <= 12; k++) {
      const t = k / 12;
      const bulge = Math.sin(Math.PI * t) * 0.35 * PS;
      pts.push({ x: open ? x + 0.4 * PS - bulge : x + bulge, y: y - 0.15 * PS + t * 1.3 * PS });
    }
    polyline(img, gt.print, pts, 2, INK.print);
  };
  let y = 230;
  for (let q = 0; q < 4; q++, y += 2 * 46) {
    const end = textLine(90, y, 18 + Math.floor(r() * 6));
    paren(end + 8, y, true);
    paren(end + 8 + 4 * PS, y, false);
    if (q < 3) hand("paren", end + 8 + 1.4 * PS, y + PS + 2, 1);
    // Options line.
    textLine(130, y + 46, 3);
    textLine(330, y + 46, 3);
    textLine(530, y + 46, 3);
  }
  // Section heading 2 (bold) and fill-in blanks.
  textLine(90, y + 10, 9, 22, 3.8);
  boldBox(86, y + 6, 90 + 9 * 22 * 1.05 + 4, y + 10 + 22 + 4);
  y += 70;
  for (let q = 0; q < 4; q++, y += 54) {
    const end = textLine(90, y, 12 + Math.floor(r() * 6));
    const bx = end + 10;
    const bw = 11 * PS;
    stroke(img, gt.print, { x: bx, y: y + PS + 3 }, { x: bx + bw, y: y + PS + 3 }, 1.8, INK.print);
    hand("blank", bx + 1.5 * PS, y + PS, 2 + (q % 2));
    if (q % 2 === 0) textLine(bx + bw + 12, y, 4); // the sentence goes on after the blank
  }
  // Table: bold header row, a row of printed scores and one handwritten score.
  y += 20;
  const tx0 = 90;
  const cw = 200;
  const chh = 52;
  for (let i = 0; i <= 4; i++) stroke(img, gt.print, { x: tx0 + i * cw, y }, { x: tx0 + i * cw, y: y + 2 * chh }, 2, INK.print);
  for (let j = 0; j <= 2; j++) stroke(img, gt.print, { x: tx0, y: y + j * chh }, { x: tx0 + 4 * cw, y: y + j * chh }, 2, INK.print);
  for (let i = 0; i < 4; i++) {
    const cx = tx0 + i * cw + cw / 2 - PS;
    textLine(cx, y + 15, 2, PS, 3.6);
    boldBox(cx - 4, y + 11, cx + 2 * PS * 1.05 + 4, y + 15 + PS + 4);
    if (i < 3) textLine(cx + 4, y + chh + 17, 2, Math.round(PS * 0.8));
    else hand("cell", cx, y + chh + 38, 2);
  }
  y += 2 * chh + 40;
  // Free answer area: a question line, then lines of handwriting.
  textLine(90, y, 26);
  y += 60;
  for (let k = 0; k < 4; k++, y += 52) hand("area", 110 + (k % 2) * 30, y, 9 + Math.floor(r() * 6));
  // More print below (body text statistics), then scratch work in the right margin.
  y += 20;
  for (let k = 0; k < 5; k++, y += 40) textLine(90, y, 28 + Math.floor(r() * 6));
  hand("scratch", 1000, 300, 5, 1.2 * PS);
  hand("scratch", 1010, 350, 4, 1.2 * PS);
  for (const pl of Object.values(where)) for (let i = 0; i < n; i++) if (pl[i] > gt.hand[i]) gt.hand[i] = pl[i];
  return { img, gt, where };
}

// ---------------------------------------------------------------------------------------------
// MRZ documents
// ---------------------------------------------------------------------------------------------

export type MrzKind = "TD1" | "TD2" | "TD3";
const MRZ_SHAPE: Record<MrzKind, { lines: number; chars: number; w: number; h: number }> = {
  TD1: { lines: 3, chars: 30, w: 1012, h: 638 },
  TD2: { lines: 2, chars: 36, w: 1240, h: 874 },
  TD3: { lines: 2, chars: 44, w: 1476, h: 1040 },
};

/** Specimen MRZ-like content: pseudo-glyph characters and '<' fillers, lines padded on the right. */
function mrzLines(kind: MrzKind, seed: number): string[] {
  const { lines, chars } = MRZ_SHAPE[kind];
  const r = rng(seed);
  const out: string[] = [];
  for (let l = 0; l < lines; l++) {
    let s = l === 0 ? "P<" : "";
    const fill = 6 + Math.floor(r() * 10);
    while (s.length < chars - fill) s += r() < 0.08 ? "<" : String.fromCharCode(65 + Math.floor(r() * 26));
    while (s.length < chars - 1) s += "<";
    s += String(Math.floor(r() * 10));
    out.push(s);
  }
  return out;
}

export interface MrzScene {
  img: RgbaImage;
  /** Ground-truth box of the MRZ characters. */
  box: { x: number; y: number; width: number; height: number };
}

/**
 * Specimen ID document with an MRZ at the bottom (pitch ≈ 2.54 mm, OCR-B-like proportions),
 * a photo block and printed fields above (proportional pseudo text with spaces).
 */
export function mrzScene(kind: MrzKind, seed = 1): MrzScene {
  const { w, h } = MRZ_SHAPE[kind];
  const img = solid(w, h, [236, 238, 244]);
  const r = rng(seed + 50);
  const pitch = 30;
  const ch = 36;
  const lines = mrzLines(kind, seed);
  const lineGap = 58;
  const x0 = Math.round((w - lines[0].length * pitch) / 2);
  const y0 = h - 40 - lines.length * lineGap;
  // Photo block and printed fields (specimen).
  rect(img, null, 40, 60, Math.round(w * 0.24), Math.round(h * 0.45), [205, 198, 190]);
  for (let k = 0; k < 6; k++) {
    let x = Math.round(w * 0.32);
    const y = 70 + k * 46;
    while (x < w - 120) {
      const word = 3 + Math.floor(r() * 6);
      for (let c = 0; c < word; c++) glyph(img, null, x + c * 15, y, 13, 18, Math.floor(r() * 1e6), 2, [50, 50, 60]);
      x += word * 15 + 18;
    }
  }
  lines.forEach((line, l) => {
    for (let c = 0; c < line.length; c++) {
      const x = x0 + c * pitch;
      const y = y0 + l * lineGap;
      if (line[c] === "<") {
        // Chevron: apex on the left, arms opening to the right.
        polyline(img, null, [{ x: x + 0.78 * pitch, y: y + 0.18 * ch }, { x: x + 0.2 * pitch, y: y + 0.5 * ch }, { x: x + 0.78 * pitch, y: y + 0.82 * ch }], 3, [20, 20, 24]);
      } else {
        glyph(img, null, x + 0.1 * pitch, y, 0.8 * pitch, ch, line.charCodeAt(c) * 31 + c, 3.2, [20, 20, 24]);
        // Second stroke set so letters are clearly heavier than '<'.
        glyph(img, null, x + 0.1 * pitch, y, 0.8 * pitch, ch, line.charCodeAt(c) * 131 + 7, 3.2, [20, 20, 24]);
      }
    }
  });
  return { img, box: { x: x0, y: y0, width: lines[0].length * pitch, height: (lines.length - 1) * lineGap + ch } };
}

/** Homography taking the unit square's corners (0,0) (1,0) (1,1) (0,1) to `q` (row-major 3×3). */
function squareToQuad(q: Point[]): number[] {
  const [p0, p1, p2, p3] = q;
  const dx1 = p1.x - p2.x;
  const dx2 = p3.x - p2.x;
  const dx3 = p0.x - p1.x + p2.x - p3.x;
  const dy1 = p1.y - p2.y;
  const dy2 = p3.y - p2.y;
  const dy3 = p0.y - p1.y + p2.y - p3.y;
  const den = dx1 * dy2 - dx2 * dy1;
  const g = (dx3 * dy2 - dx2 * dy3) / den;
  const h = (dx1 * dy3 - dx3 * dy1) / den;
  return [p1.x - p0.x + g * p1.x, p3.x - p0.x + h * p3.x, p0.x, p1.y - p0.y + g * p1.y, p3.y - p0.y + h * p3.y, p0.y, g, h, 1];
}

function invert3(m: number[]): number[] {
  const [a, b, c, d, e, f, g, h, i] = m;
  const A = e * i - f * h;
  const B = -(d * i - f * g);
  const C = d * h - e * g;
  const det = a * A + b * B + c * C;
  return [A / det, -(b * i - c * h) / det, (b * f - c * e) / det, B / det, (a * i - c * g) / det, -(a * f - c * d) / det, C / det, -(a * h - b * g) / det, (a * e - b * d) / det];
}

const applyH = (m: number[], x: number, y: number): Point => {
  const w = m[6] * x + m[7] * y + m[8];
  return { x: (m[0] * x + m[1] * y + m[2]) / w, y: (m[3] * x + m[4] * y + m[5]) / w };
};

export interface BookletScene {
  img: RgbaImage;
  /** Data page corners in the image, document order (TL, TR, BR, BL of the upright page). */
  page: Point[];
}

/**
 * Open TD3 passport booklet (specimen) on a desk: blank upper page, fold, data page (125 × 88 mm)
 * with photo block, printed fields, faint guilloche and a 2 × 44 MRZ at the ICAO 9303-4 print
 * position (first character 6.0 mm from the left edge, line centres 15.75 / 9.40 mm above the
 * bottom edge, pitch 2.54 mm), and a 3.5 mm cover border around both pages. `corners`: where the
 * booklet's outer corners (TL, TR, BR, BL of the upright booklet) land in the image.
 */
export function passportBookletScene(o: { width: number; height: number; corners: Point[]; seed?: number }): BookletScene {
  const PX = 8; // raster px per mm
  const border = 3.5;
  const BW = 125 + 2 * border;
  const BH = 2 * 88 + 2 * border;
  const page = solid(125 * PX, 88 * PX, [244, 239, 228]);
  const r = rng((o.seed ?? 1) + 70);
  // Guilloche, photo block, printed fields.
  for (let k = 0; k < 6; k++) {
    const pts: Point[] = [];
    for (let x = 0; x <= 125 * PX; x += 8) pts.push({ x, y: (12 + k * 9) * PX + Math.sin(x / 37 + k) * 3 * PX });
    polyline(page, null, pts, 1.2, [222, 205, 214]);
  }
  rect(page, null, 6 * PX, 14 * PX, 32 * PX, 40 * PX, [198, 192, 186]);
  for (let k = 0; k < 7; k++) {
    let x = 45 * PX;
    const y = (9 + k * 7.5) * PX;
    while (x < 118 * PX) {
      const word = 2 + Math.floor(r() * 6);
      for (let c = 0; c < word; c++) glyph(page, null, x + c * 15, y, 13, 18, Math.floor(r() * 1e6), 2, [60, 58, 70]);
      x += word * 15 + 20;
    }
  }
  const pitch = 2.54 * PX;
  const ch = 2.4 * PX;
  mrzLines("TD3", (o.seed ?? 1) + 3).forEach((line, l) => {
    const yc = (88 - (l === 0 ? 15.75 : 9.4)) * PX;
    for (let c = 0; c < line.length; c++) {
      const x = 6 * PX - 0.14 * pitch + c * pitch;
      const y = yc - ch / 2;
      if (line[c] === "<") {
        polyline(page, null, [{ x: x + 0.78 * pitch, y: y + 0.18 * ch }, { x: x + 0.2 * pitch, y: y + 0.5 * ch }, { x: x + 0.78 * pitch, y: y + 0.82 * ch }], 2.2, [20, 20, 24]);
      } else {
        glyph(page, null, x + 0.1 * pitch, y, 0.8 * pitch, ch, line.charCodeAt(c) * 31 + c, 2.4, [20, 20, 24]);
        glyph(page, null, x + 0.1 * pitch, y, 0.8 * pitch, ch, line.charCodeAt(c) * 131 + 7, 2.4, [20, 20, 24]);
      }
    }
  });
  // Booklet raster: cover border, blank upper page, fold shadow, data page.
  const book = solid(Math.round(BW * PX), Math.round(BH * PX), [176, 172, 166]);
  const bw = book.width;
  for (let y = 0; y < 88 * PX; y++) {
    for (let x = 0; x < 125 * PX; x++) {
      const up = ((Math.round(border * PX) + y) * bw + Math.round(border * PX) + x) * 4;
      const fold = Math.exp(-(((88 * PX - y) / (1.2 * PX)) ** 2));
      for (let c = 0; c < 3; c++) book.data[up + c] = [234, 232, 226][c] * (1 - 0.35 * fold);
      const dn = ((Math.round((border + 88) * PX) + y) * bw + Math.round(border * PX) + x) * 4;
      const s = (y * 125 * PX + x) * 4;
      const fold2 = Math.exp(-((y / (0.8 * PX)) ** 2));
      for (let c = 0; c < 3; c++) book.data[dn + c] = page.data[s + c] * (1 - 0.3 * fold2);
    }
  }
  // Perspective placement (2 × 2 supersampled) on a wood-like desk.
  const Hm = squareToQuad(o.corners);
  const inv = invert3(Hm);
  const img = solid(o.width, o.height, [0, 0, 0]);
  const bd = book.data;
  const bh = book.height;
  for (let y = 0; y < o.height; y++) {
    for (let x = 0; x < o.width; x++) {
      const p = (y * o.width + x) * 4;
      const acc = [0, 0, 0];
      for (let sy = 0; sy < 2; sy++) {
        for (let sx = 0; sx < 2; sx++) {
          const uv = applyH(inv, x + 0.25 + 0.5 * sx, y + 0.25 + 0.5 * sy);
          const bx = uv.x * bw - 0.5;
          const by = uv.y * bh - 0.5;
          if (bx < 0 || by < 0 || bx > bw - 1 || by > bh - 1) {
            const grain = 6 * Math.sin((x + 0.3 * y) / 9) + 3 * Math.sin(y / 3.1 + x / 40);
            acc[0] += 118 + grain;
            acc[1] += 84 + 0.8 * grain;
            acc[2] += 60 + 0.6 * grain;
            continue;
          }
          const x0 = Math.floor(bx);
          const y0 = Math.floor(by);
          const fx = bx - x0;
          const fy = by - y0;
          const x1 = Math.min(bw - 1, x0 + 1);
          const y1 = Math.min(bh - 1, y0 + 1);
          for (let c = 0; c < 3; c++) {
            acc[c] +=
              (bd[(y0 * bw + x0) * 4 + c] * (1 - fx) + bd[(y0 * bw + x1) * 4 + c] * fx) * (1 - fy) +
              (bd[(y1 * bw + x0) * 4 + c] * (1 - fx) + bd[(y1 * bw + x1) * 4 + c] * fx) * fy;
          }
        }
      }
      img.data[p] = acc[0] / 4;
      img.data[p + 1] = acc[1] / 4;
      img.data[p + 2] = acc[2] / 4;
    }
  }
  const pageMm = [
    { x: border, y: border + 88 },
    { x: border + 125, y: border + 88 },
    { x: border + 125, y: BH - border },
    { x: border, y: BH - border },
  ];
  return { img, page: pageMm.map((p) => applyH(Hm, p.x / BW, p.y / BH)) };
}

// ---------------------------------------------------------------------------------------------
// Carbon copy form
// ---------------------------------------------------------------------------------------------

export interface CarbonScene {
  img: RgbaImage;
  gt: { print: Plane; carbon: Plane; stamp: Plane };
}

/**
 * Pink third copy of a declaration-like form (specimen): black table rules and labels, faint
 * grainy blue-violet carbon writing in the cells, a red round seal.
 */
export function carbonScene(seed = 1): CarbonScene {
  const W = 1240;
  const H = 1754;
  const paper: RGB = [245, 211, 218];
  const img = solid(W, H, paper);
  const n = W * H;
  const gt = { print: new Uint8Array(n), carbon: new Uint8Array(n), stamp: new Uint8Array(n) };
  const r = rng(seed);
  // Paper grain.
  for (let i = 0; i < n; i++) {
    const g = (r() - 0.5) * 6;
    img.data[i * 4] += g;
    img.data[i * 4 + 1] += g;
    img.data[i * 4 + 2] += g;
  }
  const labels = (x: number, y: number, chars: number, size = 16) => {
    for (let k = 0; k < chars; k++) glyph(img, gt.print, x + k * size, y, size * 0.85, size, Math.floor(r() * 1e6), 1.8, [30, 30, 34]);
  };
  labels(420, 70, 16, 26);
  const tx = 70;
  const ty = 190;
  const cw = 275;
  const rh = 90;
  for (let j = 0; j <= 9; j++) stroke(img, gt.print, { x: tx, y: ty + j * rh }, { x: tx + 4 * cw, y: ty + j * rh }, 2, [30, 30, 34]);
  for (let i = 0; i <= 4; i++) stroke(img, gt.print, { x: tx + i * cw, y: ty }, { x: tx + i * cw, y: ty + 9 * rh }, 2, [30, 30, 34]);
  const carbon: RGB = [72, 62, 158];
  for (let j = 0; j < 9; j++) {
    for (let i = 0; i < 4; i++) {
      if (i % 2 === 0) {
        labels(tx + i * cw + 10, ty + j * rh + 10, 6, 15);
        continue;
      }
      // Faint, grainy carbon writing (partly touching the cell's right rule).
      const reach = j % 3 === 0 ? 7 : 5;
      scribble(img, gt.carbon, tx + i * cw + 20, ty + j * rh + 66, reach, 34, 3, carbon, 900 + j * 10 + i, 0.34);
    }
  }
  // Carbon grain: knock out random pixels of the carbon strokes back towards the paper.
  for (let i = 0; i < n; i++) {
    if (!gt.carbon[i] || r() > 0.3) continue;
    const p = i * 4;
    const k = 0.5;
    img.data[p] = img.data[p] * (1 - k) + paper[0] * k;
    img.data[p + 1] = img.data[p + 1] * (1 - k) + paper[1] * k;
    img.data[p + 2] = img.data[p + 2] * (1 - k) + paper[2] * k;
  }
  // Red seal: ring, star-ish centre, text arc of short strokes.
  const red: RGB = [208, 34, 46];
  const cx = 930;
  const cy = 1450;
  const ring: Point[] = [];
  for (let k = 0; k <= 72; k++) ring.push({ x: cx + 118 * Math.cos((k / 72) * 2 * Math.PI), y: cy + 118 * Math.sin((k / 72) * 2 * Math.PI) });
  polyline(img, gt.stamp, ring, 8, red, 0.85);
  for (let k = 0; k < 5; k++) {
    const a1 = -Math.PI / 2 + (k * 4 * Math.PI) / 5;
    const a2 = -Math.PI / 2 + ((k + 1) * 4 * Math.PI) / 5;
    stroke(img, gt.stamp, { x: cx + 34 * Math.cos(a1), y: cy + 34 * Math.sin(a1) }, { x: cx + 34 * Math.cos(a2), y: cy + 34 * Math.sin(a2) }, 6, red, 0.85);
  }
  for (let k = 0; k < 9; k++) {
    const a = Math.PI * (1.15 + (k / 8) * 0.7);
    glyph(img, gt.stamp, cx + 82 * Math.cos(a) - 9, cy + 82 * Math.sin(a) - 10, 18, 20, 4000 + k, 3, red);
  }
  // Printed footer under the seal area.
  labels(70, 1450, 20);
  labels(70, 1500, 26);
  return { img, gt };
}

// ---------------------------------------------------------------------------------------------
// ID card sides
// ---------------------------------------------------------------------------------------------

/** Specimen ID-1 card, 1012 × 638 px: "front" = portrait photo + fields, "back" = emblem + few lines. */
export function cardScene(side: "front" | "back", seed = 1): RgbaImage {
  const W = 1012;
  const H = 638;
  const img = solid(W, H, [232, 236, 240]);
  const r = rng(seed);
  // Light guilloche-like background.
  for (let y = 0; y < H; y += 2) {
    for (let x = 0; x < W; x++) {
      const v = Math.sin(x * 0.05 + Math.sin(y * 0.03) * 2) * 6;
      const p = (y * W + x) * 4;
      img.data[p] += v;
      img.data[p + 1] += v;
    }
  }
  const text = (x: number, y: number, chars: number, size = 22) => {
    for (let k = 0; k < chars; k++) {
      if (r() < 0.1) continue;
      glyph(img, null, x + k * size, y, size * 0.85, size, Math.floor(r() * 1e6), 2.2, [35, 35, 40]);
    }
  };
  if (side === "front") {
    // Portrait: background, shoulders, face, hair.
    const px = 650;
    const py = 120;
    rect(img, null, px, py, 280, 360, [214, 222, 236]);
    const ell = (cx: number, cy: number, rx: number, ry: number, rgb: RGB) => {
      for (let y = Math.floor(cy - ry); y <= cy + ry; y++) {
        for (let x = Math.floor(cx - rx); x <= cx + rx; x++) {
          if (((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 <= 1 && x >= px && x < px + 280 && y >= py && y < py + 360) {
            const p = (y * W + x) * 4;
            img.data[p] = rgb[0];
            img.data[p + 1] = rgb[1];
            img.data[p + 2] = rgb[2];
          }
        }
      }
    };
    ell(px + 140, py + 400, 150, 110, [70, 80, 100]);
    ell(px + 140, py + 165, 78, 100, [222, 178, 150]);
    ell(px + 140, py + 85, 88, 52, [60, 44, 34]);
    for (let k = 0; k < 6; k++) text(60, 120 + k * 62, 8 + Math.floor(r() * 12));
    text(60, 520, 18, 26);
  } else {
    // Emblem: red disc with a gold star and gold ring.
    const cx = 170;
    const cy = 190;
    for (let y = cy - 110; y <= cy + 110; y++) {
      for (let x = cx - 110; x <= cx + 110; x++) {
        const d = Math.hypot(x - cx, y - cy);
        if (d > 110) continue;
        const p = (y * W + x) * 4;
        const gold = d > 96 || (d < 40 && Math.abs(Math.atan2(y - cy, x - cx)) % 1.26 < 0.5);
        img.data[p] = gold ? 232 : 210;
        img.data[p + 1] = gold ? 182 : 30;
        img.data[p + 2] = gold ? 40 : 36;
      }
    }
    text(340, 130, 14, 34);
    text(340, 200, 10, 30);
    text(120, 470, 16);
    text(120, 530, 20);
  }
  return img;
}

// ---------------------------------------------------------------------------------------------
// Curled page
// ---------------------------------------------------------------------------------------------

export interface CurlScene {
  flat: RgbaImage;
  curled: RgbaImage;
  /** Flat baselines (y) of the text lines. */
  lineYs: number[];
}

/**
 * Text page 1000 × 1300 (solid "words" on lines) and the same page curled like the left page of
 * an open book: y = a(x) + b(x)·Y with the spine on the right (magnification and shift growing
 * towards it).
 */
export function curlScene(strength = 1, seed = 1): CurlScene {
  const W = 1000;
  const H = 1300;
  const flat = solid(W, H, [246, 243, 236]);
  const r = rng(seed);
  const lineYs: number[] = [];
  for (let y = 120; y < H - 120; y += 44) {
    lineYs.push(y);
    let x = 80;
    while (x < W - 100) {
      const word = 2 + Math.floor(r() * 7);
      for (let c = 0; c < word && x < W - 100; c++, x += 16) glyph(flat, null, x, y - 18, 14, 18, Math.floor(r() * 1e6), 2.2, [40, 40, 44]);
      x += 9;
    }
  }
  const curled = solid(W, H, [246, 243, 236]);
  const fd = flat.data;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const t = Math.max(0, (x - 0.35 * W) / (0.65 * W));
      const b = 1 + 0.07 * strength * t * t;
      const a = -0.035 * strength * H * t * t;
      const Y = (y + 0.5 - a - (H / 2) * (1 - b)) / b - 0.5;
      if (Y < 0 || Y > H - 1) continue;
      const y0 = Math.floor(Y);
      const y1 = Math.min(H - 1, y0 + 1);
      const f = Y - y0;
      const p = (y * W + x) * 4;
      for (let c = 0; c < 3; c++) curled.data[p + c] = fd[(y0 * W + x) * 4 + c] * (1 - f) + fd[(y1 * W + x) * 4 + c] * f;
    }
  }
  return { flat, curled, lineYs };
}
