/**
 * Pages to be printed: pictures in the size they have in reality, captions, lines to cut along, and a text all over that says
 * what a copy is for. A page is described step by step and drawn in one go.
 */
import type { Rect, Rgb, RgbaImage } from "../types.ts";
import { fillRgba } from "../basics.ts";
import { native } from "./native.ts";
import { resampleRect } from "./resample.ts";
import { clamp } from "./util.ts";

export interface TextOver {
  opacity: number;
  color: Rgb;
  /** Direction of the text, degrees (y down). */
  angle: number;
  /** Room between two of them, in multiples of the text's height. */
  spacing: number;
}

export type Step =
  /** `part` of a picture (it may reach beyond it) in the frame `at`, with round corners of `radius` px. */
  | { draw: "picture"; image: RgbaImage; part: Rect; at: Rect; radius: number }
  /** Black letters in the middle of a frame, made smaller if they don't fit. */
  | { draw: "caption"; text: RgbaImage; at: Rect }
  /** A line `width` px wide just outside a frame. */
  | { draw: "outline"; at: Rect; color: Rgb; width: number }
  /** Lines of the same text all over a rectangle. */
  | ({ draw: "text"; text: RgbaImage; over: Rect } & TextOver);

export function drawPage(width: number, height: number, background: Rgb, steps: readonly Step[]): RgbaImage {
  const done = native()?.printed(width, height, background, steps);
  if (done) return done;
  const page: RgbaImage = { width, height, data: new Uint8ClampedArray(width * height * 4) };
  fillRgba(page.data, [background[0], background[1], background[2], 255]);
  for (const s of steps) {
    if (s.draw === "picture") place(page, s.image, s.part, s.at, s.radius);
    else if (s.draw === "caption") caption(page, s.text, s.at);
    else if (s.draw === "outline") outline(page, s.at, s.color, s.width);
    else textOver(page, s.over, s.text, s);
  }
  return page;
}

function place(page: RgbaImage, img: RgbaImage, part: Rect, at: Rect, radius: number): void {
  const own = resampleRect(img, part.x, part.y, part.width, part.height, at.width, at.height);
  const pd = page.data;
  const sd = own.data;
  for (let y = 0; y < at.height; y++) {
    const py = at.y + y;
    if (py < 0 || py >= page.height) continue;
    const cy = radius > 0 ? (y + 0.5 < radius ? radius : y + 0.5 > at.height - radius ? at.height - radius : -1) : -1;
    for (let x = 0; x < at.width; x++) {
      const px = at.x + x;
      if (px < 0 || px >= page.width) continue;
      const p = (py * page.width + px) * 4;
      const q = (y * at.width + x) * 4;
      let a = sd[q + 3] / 255;
      if (cy >= 0) {
        const cx = x + 0.5 < radius ? radius : x + 0.5 > at.width - radius ? at.width - radius : -1;
        // in the square of a corner: how much of the pixel is inside the arc
        if (cx >= 0) a *= clamp(radius - Math.hypot(x + 0.5 - cx, y + 0.5 - cy) + 0.5, 0, 1);
      }
      pd[p] = sd[q] * a + pd[p] * (1 - a);
      pd[p + 1] = sd[q + 1] * a + pd[p + 1] * (1 - a);
      pd[p + 2] = sd[q + 2] * a + pd[p + 2] * (1 - a);
    }
  }
}

/** How much of each pixel the letters of a drawn text cover (0..1): its alpha, or how dark it is if all of it is opaque. */
function coverage(img: RgbaImage): Float32Array {
  const n = img.width * img.height;
  const d = img.data;
  let opaque = true;
  for (let i = 0; i < n && opaque; i++) opaque = d[i * 4 + 3] === 255;
  const cov = new Float32Array(n);
  for (let i = 0, p = 0; i < n; i++, p += 4) cov[i] = opaque ? 1 - (0.299 * d[p] + 0.587 * d[p + 1] + 0.114 * d[p + 2]) / 255 : d[p + 3] / 255;
  return cov;
}

function caption(page: RgbaImage, text: RgbaImage, at: Rect): void {
  const cov = coverage(text);
  const s = Math.min(1, at.width / text.width, at.height / text.height);
  const w = Math.max(1, Math.round(text.width * s));
  const h = Math.max(1, Math.round(text.height * s));
  const ox = at.x + Math.floor((at.width - w) / 2);
  const oy = at.y + Math.floor((at.height - h) / 2);
  const d = page.data;
  for (let y = 0; y < h; y++) {
    const sy = Math.min(text.height - 1, Math.floor((y + 0.5) / s));
    const py = oy + y;
    if (py < 0 || py >= page.height) continue;
    for (let x = 0; x < w; x++) {
      const px = ox + x;
      if (px < 0 || px >= page.width) continue;
      const a = cov[sy * text.width + Math.min(text.width - 1, Math.floor((x + 0.5) / s))];
      if (a <= 0) continue;
      const p = (py * page.width + px) * 4;
      d[p] *= 1 - a;
      d[p + 1] *= 1 - a;
      d[p + 2] *= 1 - a;
    }
  }
}

function outline(page: RgbaImage, r: Rect, rgb: Rgb, width: number): void {
  const set = (x: number, y: number): void => {
    if (x < 0 || y < 0 || x >= page.width || y >= page.height) return;
    const p = (y * page.width + x) * 4;
    page.data[p] = rgb[0];
    page.data[p + 1] = rgb[1];
    page.data[p + 2] = rgb[2];
  };
  for (let k = 1; k <= width; k++) {
    for (let x = r.x - k; x < r.x + r.width + k; x++) {
      set(x, r.y - k);
      set(x, r.y + r.height + k - 1);
    }
    for (let y = r.y - k; y < r.y + r.height + k; y++) {
      set(r.x - k, y);
      set(r.x + r.width + k - 1, y);
    }
  }
}

/** Parallel lines of a text over `rect`, every second one moved by half of it (in place). */
export function textOver(img: RgbaImage, rect: Rect, text: RgbaImage, { opacity, color, angle, spacing }: TextOver): void {
  const cov = coverage(text);
  const mw = text.width;
  const mh = text.height;
  const strength = clamp(opacity, 0, 1);
  const th = (angle * Math.PI) / 180;
  const cos = Math.cos(th);
  const sin = Math.sin(th);
  const gap = spacing * mh;
  const stepU = mw + gap;
  const stepV = mh + gap;
  const cx = rect.x + rect.width / 2;
  const cy = rect.y + rect.height / 2;
  const x0 = Math.max(0, Math.floor(rect.x));
  const y0 = Math.max(0, Math.floor(rect.y));
  const x1 = Math.min(img.width, Math.ceil(rect.x + rect.width));
  const y1 = Math.min(img.height, Math.ceil(rect.y + rect.height));
  const d = img.data;
  for (let y = y0; y < y1; y++) {
    const dy = y + 0.5 - cy;
    for (let x = x0; x < x1; x++) {
      const dx = x + 0.5 - cx;
      const v = -dx * sin + dy * cos + stepV / 2;
      const row = Math.floor(v / stepV);
      let u = dx * cos + dy * sin + (row & 1 ? stepU / 2 : 0) + stepU / 2;
      u -= Math.floor(u / stepU) * stepU;
      const mv = v - row * stepV;
      if (u >= mw - 1 || mv >= mh - 1) continue;
      const ix = u | 0;
      const iy = mv | 0;
      const fx = u - ix;
      const fy = mv - iy;
      const k = iy * mw + ix;
      const c = cov[k] * (1 - fx) * (1 - fy) + cov[k + 1] * fx * (1 - fy) + cov[k + mw] * (1 - fx) * fy + cov[k + mw + 1] * fx * fy;
      if (c <= 0.002) continue;
      const a = c * strength;
      const p = (y * img.width + x) * 4;
      d[p] = d[p] * (1 - a) + color[0] * a;
      d[p + 1] = d[p + 1] * (1 - a) + color[1] * a;
      d[p + 2] = d[p + 2] * (1 - a) + color[2] * a;
    }
  }
}
