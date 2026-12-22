/**
 * Exam papers (§8.6 試卷去手寫): separate handwriting from print, produce the "blank" version,
 * and let the user erase/restore with a brush.
 *
 * Heuristic v1 (honest limits in README):
 *  - Ink is classified by color in the paper-normalized image (YCbCr hue/chroma, smoothed by a
 *    darkness-weighted 3×3 window so camera color fringes on black text don't count):
 *    blue / purple / green / other colored pen → handwriting; red / pink / orange → grading marks
 *    (removed in "all", kept in "answers_only").
 *  - Achromatic (black/gray) strokes are print unless connected-component features say
 *    otherwise: clearly lighter than the print (pencil, gray pen), or large irregular strokes
 *    lighter than the print. Black pen handwriting is NOT reliably separated in v1.
 *  - Removed pixels are inpainted with the locally estimated paper color.
 */
import type { Point, Rgb, RgbaImage } from "./types.ts";
import { estimatePaperBackground, forEachBackgroundRow, sampleBackground } from "./internal/background.ts";
import { maxFilter } from "./internal/channel.ts";
import { labelComponents } from "./internal/components.ts";
import { assertImage, fail, median } from "./internal/util.ts";

export interface HandwritingOptions {
  mode: "all" | "answers_only";
  /** Achromatic strokes: "auto" removes pencil-like strokes (default), "keep" never touches them. */
  darkStrokes?: "auto" | "keep";
}

/** Per-pixel ink classes (exported for UI overlays / debugging). */
export const INK_CLASS = { paper: 0, dark: 1, pen: 2, red: 3 } as const;

export interface HandwritingAnalysis {
  /** INK_CLASS per pixel. */
  classes: Uint8Array;
  /** Darkness relative to the local paper, 0..255. */
  darkness: Uint8Array;
}

/** Classify every pixel as paper / dark (achromatic) ink / colored pen / red grading ink. */
export function classifyInk(img: RgbaImage): HandwritingAnalysis {
  assertImage(img, "classifyInk");
  const W = img.width;
  const H = img.height;
  const n = W * H;
  const s = img.data;
  const bg = estimatePaperBackground(img);
  const dark = new Uint8Array(n);
  const cbP = new Int8Array(n);
  const crP = new Int8Array(n);
  forEachBackgroundRow(bg, (y, R, G, B) => {
    let i = y * W;
    let p = i * 4;
    for (let x = 0; x < W; x++, i++, p += 4) {
      const r = Math.min(255, (s[p] * 255) / Math.max(1, R[x]));
      const g = Math.min(255, (s[p + 1] * 255) / Math.max(1, G[x]));
      const b = Math.min(255, (s[p + 2] * 255) / Math.max(1, B[x]));
      const l = 0.299 * r + 0.587 * g + 0.114 * b;
      dark[i] = 255 - l;
      const cb = -0.168736 * r - 0.331264 * g + 0.5 * b;
      const cr = 0.5 * r - 0.418688 * g - 0.081312 * b;
      cbP[i] = cb < -127 ? -127 : cb > 127 ? 127 : cb;
      crP[i] = cr < -127 ? -127 : cr > 127 ? 127 : cr;
    }
  });
  const classes = new Uint8Array(n);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      const d0 = dark[i];
      const c0 = Math.abs(cbP[i]) + Math.abs(crP[i]);
      if (d0 < 40 && c0 < 30) continue; // paper
      // darkness-weighted 3×3 chroma average
      let sw = 0;
      let scb = 0;
      let scr = 0;
      for (let dy = -1; dy <= 1; dy++) {
        const yy = y + dy;
        if (yy < 0 || yy >= H) continue;
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx;
          if (xx < 0 || xx >= W) continue;
          const j = yy * W + xx;
          const wv = dark[j] + 8;
          sw += wv;
          scb += wv * cbP[j];
          scr += wv * crP[j];
        }
      }
      const cb = scb / sw;
      const cr = scr / sw;
      const chroma = Math.sqrt(cb * cb + cr * cr);
      if (chroma >= 16 && chroma >= 0.1 * d0) {
        const hue = (Math.atan2(cr, cb) * 180) / Math.PI;
        classes[i] = hue >= 60 && hue <= 165 ? INK_CLASS.red : INK_CLASS.pen;
      } else if (d0 >= 40) {
        classes[i] = INK_CLASS.dark;
      }
    }
  }
  return { classes, darkness: dark };
}

/** Achromatic components that look like pencil / gray-pen handwriting rather than print. */
function handwrittenDarkComponents(a: HandwritingAnalysis, W: number, H: number): Uint8Array {
  const n = W * H;
  const darkMask = new Uint8Array(n);
  for (let i = 0; i < n; i++) darkMask[i] = a.classes[i] === INK_CLASS.dark ? 1 : 0;
  const comps = labelComponents(darkMask, W, H, true);
  const sum = new Float64Array(comps.count + 1);
  for (let i = 0; i < n; i++) {
    const l = comps.labels[i];
    if (l) sum[l] += a.darkness[i];
  }
  const charLo = Math.max(3, 0.004 * Math.max(W, H));
  const charHi = 0.05 * Math.max(W, H);
  const charDark: number[] = [];
  const charH: number[] = [];
  for (let l = 1; l <= comps.count; l++) {
    const hh = comps.maxY[l] - comps.minY[l] + 1;
    if (hh >= charLo && hh <= charHi && comps.area[l] >= 6) {
      charDark.push(sum[l] / comps.area[l]);
      charH.push(hh);
    }
  }
  const out = new Uint8Array(comps.count + 1);
  if (charDark.length < 5) return expand(out, comps.labels);
  // print = the darkest common level among character-sized components
  const sortedDark = charDark.slice().sort((x, y) => x - y);
  const printDark = sortedDark[Math.floor(sortedDark.length * 0.75)];
  const textH = median(charH);
  for (let l = 1; l <= comps.count; l++) {
    const area = comps.area[l];
    if (area < 12) continue;
    const meanDark = sum[l] / area;
    const bw = comps.maxX[l] - comps.minX[l] + 1;
    const bh = comps.maxY[l] - comps.minY[l] + 1;
    const fill = area / (bw * bh);
    const lineLike = bw > 12 * bh || bh > 12 * bw;
    const pencil = meanDark < 0.55 * printDark;
    const bigLight = bh > 3 * textH && fill < 0.25 && !lineLike && meanDark < 0.8 * printDark;
    if (pencil || bigLight) out[l] = 1;
  }
  return expand(out, comps.labels);
}

function expand(sel: Uint8Array, labels: Int32Array): Uint8Array {
  const m = new Uint8Array(labels.length);
  for (let i = 0; i < labels.length; i++) if (labels[i] && sel[labels[i]]) m[i] = 1;
  return m;
}

/** Separate handwriting from print. "answers_only" keeps red-pen grading marks. */
export function removeHandwriting(
  img: RgbaImage,
  opts: HandwritingOptions,
): { image: RgbaImage; mask: Uint8Array } {
  assertImage(img, "removeHandwriting");
  if (opts?.mode !== "all" && opts?.mode !== "answers_only") fail("removeHandwriting", 'mode must be "all" or "answers_only"');
  const W = img.width;
  const H = img.height;
  const n = W * H;
  const a = classifyInk(img);
  const remove = new Uint8Array(n);
  const removeRed = opts.mode === "all";
  for (let i = 0; i < n; i++) {
    const c = a.classes[i];
    if (c === INK_CLASS.pen || (removeRed && c === INK_CLASS.red)) remove[i] = 1;
  }
  if ((opts.darkStrokes ?? "auto") === "auto") {
    const hw = handwrittenDarkComponents(a, W, H);
    for (let i = 0; i < n; i++) remove[i] |= hw[i];
  }
  // Grow over anti-aliased stroke edges, never into print (or kept red marks).
  const r = Math.max(1, Math.round(Math.min(W, H) / 800));
  const grown = maxFilter(remove, W, H, r);
  const mask = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    if (!grown[i]) continue;
    if (remove[i]) {
      mask[i] = 255;
      continue;
    }
    const c = a.classes[i];
    if (c === INK_CLASS.dark || (!removeRed && c === INK_CLASS.red)) continue;
    if (a.darkness[i] > 6 || c !== INK_CLASS.paper) mask[i] = 255;
  }
  const out = new Uint8ClampedArray(img.data);
  const bg = estimatePaperBackground(img);
  forEachBackgroundRow(bg, (y, R, G, B) => {
    let i = y * W;
    for (let x = 0; x < W; x++, i++) {
      if (!mask[i]) continue;
      const p = i * 4;
      out[p] = R[x];
      out[p + 1] = G[x];
      out[p + 2] = B[x];
    }
  });
  return { image: { width: W, height: H, data: out }, mask };
}

export interface BrushStroke {
  points: Point[];
  radius: number;
  /** erase = force-clean these pixels; restore = bring the original back. */
  action: "erase" | "restore";
}

/**
 * Apply manual brush strokes (補擦 / 還原) on top of the cleaned page. Erase paints the local
 * paper color (estimated from the original), restore copies original pixels back. Brush edges
 * are anti-aliased. Pass `opts.mask` (from removeHandwriting) to keep it in sync (in place).
 */
export function applyBrush(
  original: RgbaImage,
  cleaned: RgbaImage,
  strokes: BrushStroke[],
  opts: { mask?: Uint8Array; paperColor?: Rgb } = {},
): RgbaImage {
  assertImage(original, "applyBrush(original)");
  assertImage(cleaned, "applyBrush(cleaned)");
  if (original.width !== cleaned.width || original.height !== cleaned.height) {
    fail("applyBrush", "original and cleaned must have the same size");
  }
  const W = original.width;
  const H = original.height;
  const out = new Uint8ClampedArray(cleaned.data);
  const so = original.data;
  const needBg = !opts.paperColor && strokes.some((s) => s.action === "erase");
  const bg = needBg ? estimatePaperBackground(original) : null;
  const tmp = new Float32Array(3);
  for (const stroke of strokes) {
    const pts = stroke.points;
    if (!pts.length || !(stroke.radius > 0)) continue;
    const rad = stroke.radius;
    let x0 = Infinity;
    let y0 = Infinity;
    let x1 = -Infinity;
    let y1 = -Infinity;
    for (const p of pts) {
      x0 = Math.min(x0, p.x);
      y0 = Math.min(y0, p.y);
      x1 = Math.max(x1, p.x);
      y1 = Math.max(y1, p.y);
    }
    const bx0 = Math.max(0, Math.floor(x0 - rad - 1));
    const by0 = Math.max(0, Math.floor(y0 - rad - 1));
    const bx1 = Math.min(W, Math.ceil(x1 + rad + 1));
    const by1 = Math.min(H, Math.ceil(y1 + rad + 1));
    if (bx1 <= bx0 || by1 <= by0) continue;
    const bw = bx1 - bx0;
    const cov = new Float32Array(bw * (by1 - by0));
    const segs = pts.length === 1 ? [[pts[0], pts[0]]] : pts.slice(1).map((p, k) => [pts[k], p]);
    for (const [a, b] of segs) {
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const len2 = dx * dx + dy * dy;
      const sx0 = Math.max(bx0, Math.floor(Math.min(a.x, b.x) - rad - 1));
      const sx1 = Math.min(bx1, Math.ceil(Math.max(a.x, b.x) + rad + 1));
      const sy0 = Math.max(by0, Math.floor(Math.min(a.y, b.y) - rad - 1));
      const sy1 = Math.min(by1, Math.ceil(Math.max(a.y, b.y) + rad + 1));
      for (let y = sy0; y < sy1; y++) {
        for (let x = sx0; x < sx1; x++) {
          const px = x + 0.5;
          const py = y + 0.5;
          let t = len2 > 0 ? ((px - a.x) * dx + (py - a.y) * dy) / len2 : 0;
          t = t < 0 ? 0 : t > 1 ? 1 : t;
          const dist = Math.hypot(px - a.x - t * dx, py - a.y - t * dy);
          const c = rad + 0.5 - dist;
          if (c <= 0) continue;
          const k = (y - by0) * bw + (x - bx0);
          const v = c >= 1 ? 1 : c;
          if (v > cov[k]) cov[k] = v;
        }
      }
    }
    for (let y = by0; y < by1; y++) {
      for (let x = bx0; x < bx1; x++) {
        const c = cov[(y - by0) * bw + (x - bx0)];
        if (c <= 0) continue;
        const i = y * W + x;
        const p = i * 4;
        if (stroke.action === "restore") {
          out[p] = out[p] + (so[p] - out[p]) * c;
          out[p + 1] = out[p + 1] + (so[p + 1] - out[p + 1]) * c;
          out[p + 2] = out[p + 2] + (so[p + 2] - out[p + 2]) * c;
          out[p + 3] = out[p + 3] + (so[p + 3] - out[p + 3]) * c;
          if (opts.mask && c >= 0.5) opts.mask[i] = 0;
        } else {
          if (opts.paperColor) {
            tmp[0] = opts.paperColor[0];
            tmp[1] = opts.paperColor[1];
            tmp[2] = opts.paperColor[2];
          } else if (bg) sampleBackground(bg, x, y, tmp);
          out[p] = out[p] + (tmp[0] - out[p]) * c;
          out[p + 1] = out[p + 1] + (tmp[1] - out[p + 1]) * c;
          out[p + 2] = out[p + 2] + (tmp[2] - out[p + 2]) * c;
          if (opts.mask && c >= 0.5) opts.mask[i] = 255;
        }
      }
    }
  }
  return { width: W, height: H, data: out };
}
