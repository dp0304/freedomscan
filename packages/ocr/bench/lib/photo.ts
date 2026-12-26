/**
 * A page as a phone would photograph it and as the app would keep it: tilted camera, curling paper,
 * shadow of a hand, warm light, a little out of focus, noise, JPEG; then straightened by its corners
 * (found a pixel or two off), fixed and given the look "auto". What the recognizer then misreads is
 * what it misreads in use.
 */
import jpeg from "jpeg-js";
import { applyFilter, autoFix, type Quad, type RgbaImage, warpPerspective } from "@freedomscan/imaging";
import { applyHomography, computeHomography } from "@freedomscan/imaging";
import { rng } from "../docs/common.ts";

export interface PhotoOptions {
  /** Long side of the page inside the photo, as a share of the rendered page. */
  scale: number;
  /** How much shorter the far edge is than the near one, 0..1. */
  tilt: number;
  /** Curl of the paper, as a share of its long side. */
  wave: number;
  /** Radius of the blur in photo pixels: focus, and the hand that moved. */
  blur: number;
  motion: number;
  noise: number;
  /** Darkness of the shadow, 0..1. */
  shadow: number;
  /** Dimming from one side to the other, 0..1. */
  falloff: number;
  quality: number;
}

const DESK = [92, 74, 60];
const LAMP = [1, 0.965, 0.89];

export function photograph(page: RgbaImage, o: PhotoOptions, seed: number): { photo: RgbaImage; corners: Quad } {
  const r = rng(seed);
  const around = (v: number) => (r() * 2 - 1) * v;
  const long = Math.max(page.width, page.height) * o.scale;
  const k = long / Math.max(page.width, page.height);
  const [w, h] = [page.width * k, page.height * k];
  const margin = 0.07 * long;
  const W = Math.round(w + 2 * margin);
  const H = Math.round(h + 2 * margin);
  const far = o.tilt * w * (0.7 + 0.6 * r());
  const lean = around(0.02) * long;
  // Far edge on top, as when leaning over a desk; everything a little turned.
  const corners: Quad = [
    { x: margin + far / 2 + lean, y: margin + around(0.012) * long + far * 0.3 },
    { x: margin + w - far / 2 + lean, y: margin + around(0.012) * long + far * 0.3 },
    { x: margin + w + around(0.012) * long, y: margin + h + around(0.012) * long },
    { x: margin + around(0.012) * long, y: margin + h + around(0.012) * long },
  ];
  const back = computeHomography(corners, [{ x: 0, y: 0 }, { x: page.width, y: 0 }, { x: page.width, y: page.height }, { x: 0, y: page.height }])!;
  const src = shrink(page, k);
  const s = src.width / page.width;
  const waves = [0, 1].map(() => ({ a: o.wave * long / k * (0.5 + 0.5 * r()), f: (1.2 + 1.3 * r()) / Math.max(page.width, page.height), p: r() * 6.28 }));
  // The shadow's edge is a soft line across the page.
  const angle = around(1.2);
  const [nx, ny] = [Math.cos(angle), Math.sin(angle)];
  const at = (0.35 + 0.5 * r()) * (W * nx + H * ny);
  const soft = 0.12 * long;
  const out = new Float32Array(W * H * 3);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const p = applyHomography(back, { x: x + 0.5, y: y + 0.5 });
      const u = p.x + waves[1]!.a * Math.sin(6.28 * waves[1]!.f * p.y + waves[1]!.p) * 0.4;
      const v = p.y + waves[0]!.a * Math.sin(6.28 * waves[0]!.f * p.x + waves[0]!.p);
      const inside = p.x >= 0 && p.y >= 0 && p.x < page.width && p.y < page.height;
      const d = (x * nx + y * ny - at) / soft;
      const shade = 1 - o.shadow / (1 + Math.exp(-6 * d));
      const light = shade * (1 - o.falloff * (0.6 * (x / W) + 0.4 * (y / H))) * 0.93;
      const t = (y * W + x) * 3;
      for (let c = 0; c < 3; c++) out[t + c] = (inside ? sample(src, u * s, v * s, c) : DESK[c]!) * light * LAMP[c]!;
    }
  }
  blur(out, W, H, o.blur, o.motion, r() < 0.5);
  const data = new Uint8ClampedArray(W * H * 4);
  const grain = Float32Array.from({ length: 65536 }, () => Math.sqrt(-2 * Math.log(1 - r())) * Math.cos(6.28 * r()) * o.noise);
  for (let i = 0; i < W * H; i++) {
    const n = grain[(Math.imul(i, 2654435761) >>> 16) & 65535]!;
    for (let c = 0; c < 3; c++) data[i * 4 + c] = out[i * 3 + c]! + n;
    data[i * 4 + 3] = 255;
  }
  return { photo: recode({ width: W, height: H, data }, o.quality), corners };
}

/** What the app keeps of the photo. */
export function keep(photo: RgbaImage, corners: Quad, side: number, seed: number): RgbaImage {
  const r = rng(seed + 77);
  const off = () => (r() * 2 - 1) * 0.0012 * Math.max(photo.width, photo.height);
  const quad = corners.map((p) => ({ x: p.x + off(), y: p.y + off() })) as Quad;
  const tall = quad[3].y - quad[0].y > quad[1].x - quad[0].x;
  const page = warpPerspective(photo, quad, tall ? { height: side, trim: true } : { width: side, trim: true });
  const fixed = autoFix(page, { beforeLook: true });
  const moire = fixed.analysis.moire?.score;
  return recode(applyFilter(fixed.image, "auto", moire === undefined ? {} : { moire }), 88);
}

function recode(img: RgbaImage, quality: number): RgbaImage {
  const d = jpeg.decode(jpeg.encode({ width: img.width, height: img.height, data: img.data as never }, quality).data, { useTArray: true, formatAsRGBA: true, maxMemoryUsageInMB: 1024 });
  return { width: d.width, height: d.height, data: new Uint8ClampedArray(d.data.buffer, d.data.byteOffset, d.data.byteLength) };
}

function sample(img: { width: number; height: number; data: Uint8ClampedArray }, x: number, y: number, c: number): number {
  const fx = Math.min(img.width - 1.001, Math.max(0, x - 0.5));
  const fy = Math.min(img.height - 1.001, Math.max(0, y - 0.5));
  const x0 = Math.floor(fx);
  const y0 = Math.floor(fy);
  const p = (y0 * img.width + x0) * 4 + c;
  const a = fx - x0;
  const b = fy - y0;
  const q = p + img.width * 4;
  const d = img.data;
  return (d[p]! * (1 - a) + d[p + 4]! * a) * (1 - b) + (d[q]! * (1 - a) + d[q + 4]! * a) * b;
}

/** Halved as long as the photo shows the page much smaller, so that thin strokes grey instead of breaking up. */
function shrink(img: RgbaImage, k: number): RgbaImage {
  let out = img;
  for (let f = k; f <= 0.6; f *= 2) {
    const w = out.width >> 1;
    const h = out.height >> 1;
    const data = new Uint8ClampedArray(w * h * 4).fill(255);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) for (let c = 0; c < 3; c++) {
      const p = (2 * y * out.width + 2 * x) * 4 + c;
      const q = p + out.width * 4;
      data[(y * w + x) * 4 + c] = (out.data[p]! + out.data[p + 4]! + out.data[q]! + out.data[q + 4]!) / 4;
    }
    out = { width: w, height: h, data };
  }
  return out;
}

/** Gaussian of the given radius, then a short streak in one direction. */
function blur(px: Float32Array, w: number, h: number, sigma: number, streak: number, along: boolean): void {
  const n = Math.max(1, Math.ceil(sigma * 2.5));
  const g = Array.from({ length: 2 * n + 1 }, (_, i) => Math.exp(-((i - n) ** 2) / (2 * sigma * sigma)));
  pass(px, w, h, g, true);
  pass(px, w, h, g, false);
  if (streak >= 1) pass(px, w, h, new Array<number>(Math.round(streak) * 2 + 1).fill(1), along);
}

function pass(px: Float32Array, w: number, h: number, weights: number[], horizontal: boolean): void {
  const n = weights.length >> 1;
  const sum = weights.reduce((a, b) => a + b, 0);
  const [len, count, step, jump] = horizontal ? [w, h, 3, w * 3] : [h, w, w * 3, 3];
  const line = new Float32Array(len + 2 * n);
  for (let k = 0; k < count; k++) for (let c = 0; c < 3; c++) {
    const from = k * jump + c;
    for (let i = -n; i < len + n; i++) line[i + n] = px[from + Math.min(len - 1, Math.max(0, i)) * step]!;
    for (let i = 0; i < len; i++) {
      let v = 0;
      for (let j = 0; j < weights.length; j++) v += line[i + j]! * weights[j]!;
      px[from + i * step] = v / sum;
    }
  }
}
