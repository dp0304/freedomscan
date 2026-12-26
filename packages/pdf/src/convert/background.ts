/**
 * Page pictures without their text, for slides: the text is set again in text boxes on top. Plain
 * paper needs no picture at all, just its colour; anything with lines, shades or photos keeps one.
 */
import { type Bounds, columnsAcross, cropBlock, type DocPage, type Rgb, type RgbaImage } from "@freedomscan/ocr";
import { resize } from "../image/raster.ts";
import type { RasterImage } from "../types.ts";

export interface Background {
  /** Plain paper of this colour. */
  color?: Rgb;
  /** Picture with the text wiped out; figures and stamps are still in it. */
  image?: RasterImage;
}

/** Replaces the text in these boxes (px of the picture) by its surroundings. */
export type ClearText = (image: RasterImage, boxes: Bounds[]) => RasterImage | Promise<RasterImage>;

const MAX_SIDE = 1600;

/** `image` is the upright page. */
export async function pageBackground(image: RasterImage, page: DocPage, clear: ClearText = clearText): Promise<Background> {
  const s = Math.min(1, MAX_SIDE / Math.max(image.width, image.height));
  const img = s < 1 ? resize(image, image.width * s, image.height * s) : { ...image, data: new Uint8ClampedArray(image.data) };
  const kx = img.width / page.width;
  const ky = img.height / page.height;
  const box = ([x0, y0, x1, y1]: Bounds, pad: number): Bounds => [
    Math.max(0, Math.floor(x0 * kx - pad)),
    Math.max(0, Math.floor(y0 * ky - pad)),
    Math.min(img.width, Math.ceil(x1 * kx + pad)),
    Math.min(img.height, Math.ceil(y1 * ky + pad)),
  ];
  const figures = page.blocks.filter((b) => b.type === "figure").map((b) => box(b.box, 2));
  const stamps = page.blocks.filter((b) => b.type === "stamp");
  const inside = (b: Bounds, list: Bounds[]) => list.some((f) => (b[0] + b[2]) / 2 > f[0] && (b[0] + b[2]) / 2 < f[2] && (b[1] + b[3]) / 2 > f[1] && (b[1] + b[3]) / 2 < f[3]);
  // Tables are set again with their lines, so all of them goes. The colour around them is taken from
  // outside their outer lines, which are a few pixels thick and blurred.
  const tables = page.blocks
    .filter((b) => b.type === "table")
    .map((t) => {
      const across = columnsAcross(page, t);
      return box([Math.min(...across), t.rowEdges[0]!, Math.max(...across), t.rowEdges[t.rows]!], Math.max(6, img.width / 200));
    });
  const text = page.lines.map((l) => box(l.bounds, 0.16 * Math.min(l.bounds[3] - l.bounds[1], l.bounds[2] - l.bounds[0]) * ky)).filter((b) => !inside(b, figures) && !inside(b, tables));
  const wipe = [...tables, ...text];
  const color = plainPaper(img, [...wipe, ...figures, ...stamps.map((b) => box(b.box, 2))]);
  if (color) return { color };
  // Wiping the text under a stamp would cut the stamp: it is lifted off first and put back afterwards.
  const over = stamps.map((b) => ({ block: b, at: box(b.box, 0) })).filter(({ at }) => wipe.some((b) => b[0] < at[2] && b[2] > at[0] && b[1] < at[3] && b[3] > at[1]));
  const lifted = over.map(({ block }) => cropBlock(img as RgbaImage, { width: page.width, height: page.height, rotation: 0 }, block));
  const cleared = await clear(img, [...wipe, ...over.map(({ block }) => box(block.box, 2))]);
  over.forEach(({ at }, i) => lay(cleared, lifted[i]!, at[0], at[1]));
  return { image: cleared };
}

/** Lays a picture with transparency over another one. */
function lay(img: RasterImage, top: RasterImage, x0: number, y0: number): void {
  for (let y = 0; y < top.height; y++) for (let x = 0, p = y * top.width * 4, o = ((y0 + y) * img.width + x0) * 4; x < top.width; x++, p += 4, o += 4) {
    const a = top.data[p + 3]! / 255;
    if (a > 0) for (let c = 0; c < 3; c++) img.data[o + c] = img.data[o + c]! * (1 - a) + top.data[p + c]! * a;
  }
}

/** Colour of the paper when nothing but text, tables and pictures is on it; null otherwise. */
function plainPaper(img: RasterImage, boxes: readonly Bounds[]): Rgb | null {
  const { width: w, height: h, data: d } = img;
  const covered = new Uint8Array(w * h);
  for (const [x0, y0, x1, y1] of boxes) for (let y = y0; y < y1; y++) covered.fill(1, y * w + x0, y * w + x1);
  const hist = [new Uint32Array(256), new Uint32Array(256), new Uint32Array(256)];
  let n = 0;
  // The rim often shows a sliver of table behind the page.
  const mx = Math.round(w * 0.012);
  const my = Math.round(h * 0.012);
  for (let y = my; y < h - my; y += 2) for (let x = mx; x < w - mx; x += 2) {
    const i = y * w + x;
    if (covered[i]) continue;
    for (let c = 0; c < 3; c++) hist[c]![d[i * 4 + c]!]!++;
    n++;
  }
  if (n < 400) return null;
  const mid = hist.map((t) => {
    let k = 0;
    for (let v = 0; v < 256; v++) if ((k += t[v]!) * 2 >= n) return v;
    return 255;
  }) as Rgb;
  let off = 0;
  for (let y = my; y < h - my; y += 2) for (let x = mx; x < w - mx; x += 2) {
    const i = y * w + x;
    if (covered[i]) continue;
    const p = i * 4;
    if (Math.max(Math.abs(d[p]! - mid[0]), Math.abs(d[p + 1]! - mid[1]), Math.abs(d[p + 2]! - mid[2])) > 26) off++;
  }
  if (off > n * 0.0006) return null;
  // Scans of white paper are a little grey; nobody wants grey slides.
  return Math.min(...mid) > 225 ? [255, 255, 255] : mid;
}

/**
 * Fills each box from its rim: every pixel is the mean of the four rim colours in its row and
 * column, weighted by nearness. Only pixels that differ from that are changed, so paper grain and
 * soft shades stay. Good for text on paper and flat colours; over photographs a real inpainting
 * (`ClearText` of the app) looks better.
 */
export function clearText(img: RasterImage, boxes: Bounds[]): RasterImage {
  const { width: w, height: h, data: d } = img;
  for (const [x0, y0, x1, y1] of boxes) {
    const bw = x1 - x0;
    const bh = y1 - y0;
    if (bw < 2 || bh < 2) continue;
    const reach = Math.max(4, Math.round(Math.min(bw, bh) * 0.6));
    const ground = groundOf(img, x0, y0, bw, bh);
    const top = rim(img, x0, y0 - 3, bw, 3, true, reach, ground);
    const bottom = rim(img, x0, y1, bw, 3, true, reach, ground);
    const left = rim(img, x0 - 3, y0, 3, bh, false, reach, ground);
    const right = rim(img, x1, y0, 3, bh, false, reach, ground);
    const has = [top, bottom, left, right].map((r) => (r ? 1 : 0));
    if (!has.some(Boolean)) continue;
    const fill = new Float32Array(bw * bh * 3);
    const mask = new Uint8Array(bw * bh);
    for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) {
      const wt = has[0]! / (y + 1);
      const wb = has[1]! / (bh - y);
      const wl = has[2]! / (x + 1);
      const wr = has[3]! / (bw - x);
      const sum = wt + wb + wl + wr;
      const o = (y * bw + x) * 3;
      const p = ((y0 + y) * w + x0 + x) * 4;
      let far = 0;
      for (let c = 0; c < 3; c++) {
        const v = ((top ? wt * top[x * 3 + c]! : 0) + (bottom ? wb * bottom[x * 3 + c]! : 0) + (left ? wl * left[y * 3 + c]! : 0) + (right ? wr * right[y * 3 + c]! : 0)) / sum;
        fill[o + c] = v;
        far = Math.max(far, Math.abs(d[p + c]! - v));
      }
      if (far > 14) mask[y * bw + x] = 1;
    }
    // Two pixels around the ink are its blur.
    const grown = dilate(mask, bw, bh, Math.max(1, Math.round(bh * 0.06)));
    for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) {
      if (!grown[y * bw + x] || y0 + y >= h) continue;
      const p = ((y0 + y) * w + x0 + x) * 4;
      const o = (y * bw + x) * 3;
      for (let c = 0; c < 3; c++) d[p + c] = fill[o + c]!;
    }
  }
  return img;
}

/** The usual colour in a box: what its text is printed on. */
function groundOf(img: RasterImage, x0: number, y0: number, bw: number, bh: number): Rgb {
  const { width: w, data: d } = img;
  const bins = new Uint32Array(4096);
  const step = Math.max(1, Math.round(Math.sqrt((bw * bh) / 3000)));
  for (let y = y0; y < y0 + bh; y += step) for (let x = x0; x < x0 + bw; x += step) {
    const p = (y * w + x) * 4;
    bins[((d[p]! >> 4) << 8) | ((d[p + 1]! >> 4) << 4) | (d[p + 2]! >> 4)]!++;
  }
  const best = bins.indexOf(Math.max(...bins));
  return [((best >> 8) << 4) + 8, (((best >> 4) & 15) << 4) + 8, ((best & 15) << 4) + 8];
}

/**
 * Colours along one side of a box, smoothed by a running median so that text crossing the rim does
 * not leak in. A printed line can run along the whole side: what is far from the ground colour of
 * the box does not count. Null when the side lies outside the picture.
 */
function rim(img: RasterImage, x: number, y: number, bw: number, bh: number, horizontal: boolean, reach: number, ground: Rgb): Float32Array | null {
  const { width: w, height: h, data: d } = img;
  const X0 = Math.max(0, x);
  const Y0 = Math.max(0, y);
  const X1 = Math.min(w, x + bw);
  const Y1 = Math.min(h, y + bh);
  if (X1 - X0 < 1 || Y1 - Y0 < 1) return null;
  const n = horizontal ? bw : bh;
  const raw = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    let k = 0;
    for (let j = 0; j < (horizontal ? Y1 - Y0 : X1 - X0); j++) {
      const px = horizontal ? Math.min(X1 - 1, Math.max(X0, x + i)) : X0 + j;
      const py = horizontal ? Y0 + j : Math.min(Y1 - 1, Math.max(Y0, y + i));
      const p = (py * w + px) * 4;
      for (let c = 0; c < 3; c++) raw[i * 3 + c] = raw[i * 3 + c]! + d[p + c]!;
      k++;
    }
    for (let c = 0; c < 3; c++) raw[i * 3 + c] = raw[i * 3 + c]! / k;
    if (Math.max(...ground.map((g, c) => Math.abs(raw[i * 3 + c]! - g))) > 44) raw[i * 3] = NaN;
  }
  const out = new Float32Array(n * 3);
  const step = Math.max(1, Math.round(reach / 3));
  const knots: { at: number; v: number[] }[] = [];
  for (let i = 0; ; i += step) {
    const at = Math.min(n - 1, i);
    const v = [0, 1, 2].map((c) => {
      const s: number[] = [];
      for (let j = Math.max(0, at - reach); j <= Math.min(n - 1, at + reach); j++) if (raw[j * 3] === raw[j * 3]) s.push(raw[j * 3 + c]!);
      s.sort((a, b) => a - b);
      return s.length ? s[s.length >> 1]! : ground[c]!;
    });
    knots.push({ at, v });
    if (at === n - 1) break;
  }
  for (let i = 0, k = 0; i < n; i++) {
    while (k + 1 < knots.length - 1 && knots[k + 1]!.at < i) k++;
    const a = knots[k]!;
    const b = knots[Math.min(knots.length - 1, k + 1)]!;
    const t = b.at > a.at ? Math.min(1, Math.max(0, (i - a.at) / (b.at - a.at))) : 0;
    for (let c = 0; c < 3; c++) out[i * 3 + c] = a.v[c]! + (b.v[c]! - a.v[c]!) * t;
  }
  return out;
}

function dilate(mask: Uint8Array, w: number, h: number, r: number): Uint8Array {
  const pass = (src: Uint8Array, n: number, m: number, at: (i: number, j: number) => number): Uint8Array => {
    const out = new Uint8Array(src.length);
    for (let j = 0; j < m; j++) {
      let last = -Infinity;
      for (let i = 0; i < n; i++) {
        if (src[at(i, j)]) last = i;
        if (i - last <= r) out[at(i, j)] = 1;
      }
      last = Infinity;
      for (let i = n - 1; i >= 0; i--) {
        if (src[at(i, j)]) last = i;
        if (last - i <= r) out[at(i, j)] = 1;
      }
    }
    return out;
  };
  return pass(pass(mask, w, h, (i, j) => j * w + i), h, w, (i, j) => i * w + j);
}
