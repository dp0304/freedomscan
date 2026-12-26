/**
 * The pictures of one formula as the network wants them: cut to the ink with a little paper around,
 * stretched to a square, grey levels as they are (white paper and black ink made it read worse).
 *
 * There are two, cut a little differently. A formula that is easy to read is read the same way in
 * both; where the readings differ one of them is wrong, and `read.ts` says so.
 */
import { type RgbaImage, toLuma } from "@freedomscan/imaging";

/** Side of the square, px. */
export const FORMULA_SIDE = 384;
/** Paper around the ink, in heights of the formula. */
const MARGINS = [0.12, 0.3] as const;

export interface Grey {
  width: number;
  height: number;
  /** 0 = ink … 255 = paper. */
  data: Uint8Array;
}

/** Null: there is nothing on the paper. */
export function formulaSquares(img: RgbaImage): [Grey, Grey] | null {
  const page: Grey = { width: img.width, height: img.height, data: toLuma(img) };
  const even = evened(page);
  const box = even && inkBox(even.page);
  if (!even || !box) return null;
  // The network knows dark writing on light paper only.
  if (even.turned) for (let i = 0; i < page.data.length; i++) page.data[i] = 255 - page.data[i]!;
  const [tight, loose] = MARGINS.map((share) => {
    const m = Math.max(2, Math.round(share * Math.min(box[3] - box[1], box[2] - box[0])));
    return resample(piece(page, box[0] - m, box[1] - m, box[2] + m, box[3] + m), FORMULA_SIDE, FORMULA_SIDE);
  });
  return [tight!, loose!];
}

/** A part of the page; beyond its edge the paper goes on. */
function piece(page: Grey, x0: number, y0: number, x1: number, y1: number): Grey {
  const [width, height] = [x1 - x0, y1 - y0];
  const data = new Uint8Array(width * height).fill(paperAtEdge(page));
  const [from, to] = [Math.max(0, x0), Math.min(page.width, x1)];
  for (let y = Math.max(0, y0); y < Math.min(page.height, y1); y++) data.set(page.data.subarray(y * page.width + from, y * page.width + to), (y - y0) * width + from - x0);
  return { width, height, data };
}

/** The usual brightness along the edge: writing that touches it does not count. */
function paperAtEdge({ width: w, height: h, data }: Grey): number {
  const hist = new Uint32Array(256);
  for (let x = 0; x < w; x++) for (const y of [0, h - 1]) hist[data[y * w + x]!]!++;
  for (let y = 0; y < h; y++) for (const x of [0, w - 1]) hist[data[y * w + x]!]!++;
  return level(hist, 0, 255, 0.6);
}

// ---------------------------------------------------------------------------------------------
// Paper and ink
// ---------------------------------------------------------------------------------------------

/** Dark writing on white, whatever the light was. `turned`: it was light on dark. Null: no writing. */
function evened(img: Grey): { page: Grey; turned: boolean } | null {
  const { width: w, height: h } = img;
  const n = w * h;
  if (n === 0) return null;
  let src = img.data;
  // Chalk on a board, a slide or a screen in dark mode: more of it is dark than light.
  const hist = histogram(src);
  const cut = split(hist);
  let dark = 0;
  for (let v = 0; v <= cut; v++) dark += hist[v]!;
  const turned = dark > 0.6 * n;
  if (turned) {
    src = src.slice();
    for (let i = 0; i < n; i++) src[i] = 255 - src[i]!;
  }

  const light = paperLight(src, w, h);
  const flat = new Uint8Array(n);
  for (let y = 0, i = 0; y < h; y++) {
    const row = light.row(y);
    for (let x = 0; x < w; x++, i++) flat[i] = Math.min(255, (255 * src[i]!) / Math.max(24, row[x]!) + 0.5);
  }

  const even = histogram(flat);
  const mid = split(even);
  // Paper: its usual brightness and how much that varies. Ink: the darker half of what is dark.
  const paper = level(even, mid + 1, 255, 0.5);
  const low = level(even, mid + 1, 255, 0.1);
  const ink = level(even, 0, mid, 0.4);
  if (paper - ink < 28) return null;
  const white = Math.max(ink + 0.62 * (paper - ink), Math.min(paper - 2, low - 0.6 * (paper - low)));
  const map = new Uint8Array(256);
  for (let v = 0; v < 256; v++) map[v] = Math.max(0, Math.min(255, Math.round((255 * (v - ink)) / (white - ink))));
  for (let i = 0; i < n; i++) flat[i] = map[flat[i]!]!;
  return { page: { width: w, height: h, data: flat }, turned };
}

function histogram(d: Uint8Array): Uint32Array {
  const out = new Uint32Array(256);
  for (let i = 0; i < d.length; i++) out[d[i]!]!++;
  return out;
}

/** Otsu: the brightness that separates two groups best; the upper one starts behind it. */
function split(hist: Uint32Array): number {
  let all = 0;
  let sum = 0;
  for (let v = 0; v < 256; v++) {
    all += hist[v]!;
    sum += v * hist[v]!;
  }
  let [below, part, best, at] = [0, 0, -1, 127];
  for (let v = 0; v < 255; v++) {
    below += hist[v]!;
    part += v * hist[v]!;
    if (below === 0 || below === all) continue;
    const d = part / below - (sum - part) / (all - below);
    const score = below * (all - below) * d * d;
    if (score > best) {
      best = score;
      at = v;
    }
  }
  return at;
}

/** The brightness below which `share` of the pixels between `from` and `to` lie. */
function level(hist: Uint32Array, from: number, to: number, share: number): number {
  let n = 0;
  for (let v = from; v <= to; v++) n += hist[v]!;
  let left = n * share;
  for (let v = from; v <= to; v++) {
    left -= hist[v]!;
    if (left <= 0) return v;
  }
  return to;
}

/** Brightness of the paper everywhere: the light part of each field of a grid, joined smoothly. */
function paperLight(d: Uint8Array, w: number, h: number): { row(y: number): Float32Array } {
  // Fields have to be larger than a letter, or a bold sign counts as paper.
  const side = Math.max(16, Math.round(Math.min(Math.max(w, h) / 6, Math.min(w, h) / 1.5)));
  const nx = Math.max(1, Math.round(w / side));
  const ny = Math.max(1, Math.round(h / side));
  const grid = new Float32Array(nx * ny);
  const hist = new Uint32Array(256);
  for (let j = 0; j < ny; j++) {
    const [y0, y1] = [Math.floor((j * h) / ny), Math.floor(((j + 1) * h) / ny)];
    for (let i = 0; i < nx; i++) {
      const [x0, x1] = [Math.floor((i * w) / nx), Math.floor(((i + 1) * w) / nx)];
      hist.fill(0);
      for (let y = y0; y < y1; y++) for (let x = x0, p = y * w + x0; x < x1; x++, p++) hist[d[p]!]!++;
      grid[j * nx + i] = level(hist, 0, 255, 0.8);
    }
  }
  // A field full of ink takes the light of its neighbours.
  const smooth = grid.map((v, at) => {
    const [i, j] = [at % nx, (at / nx) | 0];
    let most = v;
    for (let b = Math.max(0, j - 1); b <= Math.min(ny - 1, j + 1); b++) for (let a = Math.max(0, i - 1); a <= Math.min(nx - 1, i + 1); a++) most = Math.max(most, grid[b * nx + a]!);
    return v < 0.7 * most ? most : v;
  });
  const line = new Float32Array(w);
  return {
    row(y) {
      const v = Math.min(ny - 1, Math.max(0, ((y + 0.5) * ny) / h - 0.5));
      const j = Math.floor(v);
      const below = Math.min(ny - 1, j + 1);
      const fy = v - j;
      for (let x = 0; x < w; x++) {
        const u = Math.min(nx - 1, Math.max(0, ((x + 0.5) * nx) / w - 0.5));
        const i = Math.floor(u);
        const next = Math.min(nx - 1, i + 1);
        const fx = u - i;
        line[x] = (smooth[j * nx + i]! * (1 - fx) + smooth[j * nx + next]! * fx) * (1 - fy) + (smooth[below * nx + i]! * (1 - fx) + smooth[below * nx + next]! * fx) * fy;
      }
      return line;
    },
  };
}

/** Where the writing is: `[x0, y0, x1, y1]`. Specks at the edge don't count, or the formula would be drawn smaller for them. */
function inkBox({ width: w, height: h, data }: Grey): [number, number, number, number] | null {
  const LIMIT = 150;
  const seen = new Uint8Array(w * h);
  const stack: number[] = [];
  const pieces: { box: [number, number, number, number]; n: number }[] = [];
  let most = 0;
  for (let start = 0; start < data.length; start++) {
    if (seen[start] || data[start]! >= LIMIT) continue;
    const box: [number, number, number, number] = [w, h, 0, 0];
    let n = 0;
    seen[start] = 1;
    stack.push(start);
    while (stack.length > 0) {
      const p = stack.pop()!;
      const x = p % w;
      const y = (p - x) / w;
      n++;
      if (x < box[0]) box[0] = x;
      if (y < box[1]) box[1] = y;
      if (x >= box[2]) box[2] = x + 1;
      if (y >= box[3]) box[3] = y + 1;
      for (let b = Math.max(0, y - 1); b <= Math.min(h - 1, y + 1); b++) {
        for (let a = Math.max(0, x - 1), q = b * w + a; a <= Math.min(w - 1, x + 1); a++, q++) {
          if (seen[q] || data[q]! >= LIMIT) continue;
          seen[q] = 1;
          stack.push(q);
        }
      }
    }
    pieces.push({ box, n });
    most = Math.max(most, n);
  }
  if (pieces.length === 0) return null;
  // The dot of an "i" has about a fifteenth of the ink of its stem; dust has less.
  const least = Math.max(2, 0.012 * most);
  const real = pieces.filter((p) => p.n >= least);
  return real.reduce<[number, number, number, number]>((a, { box: b }) => [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])], [w, h, 0, 0]);
}

// ---------------------------------------------------------------------------------------------
// Size
// ---------------------------------------------------------------------------------------------

/** Bicubic, with a filter that grows when the picture shrinks (as Pillow does it, which made the training pictures). */
function resample(img: Grey, tw: number, th: number): Grey {
  const across = weights(img.width, tw);
  const down = weights(img.height, th);
  const mid = new Float32Array(tw * img.height);
  for (let y = 0; y < img.height; y++) {
    const from = y * img.width;
    for (let x = 0; x < tw; x++) {
      const { start, k } = across[x]!;
      let v = 0;
      for (let i = 0; i < k.length; i++) v += k[i]! * img.data[from + start + i]!;
      mid[y * tw + x] = v;
    }
  }
  const data = new Uint8Array(tw * th);
  for (let y = 0; y < th; y++) {
    const { start, k } = down[y]!;
    for (let x = 0; x < tw; x++) {
      let v = 0;
      for (let i = 0; i < k.length; i++) v += k[i]! * mid[(start + i) * tw + x]!;
      data[y * tw + x] = Math.max(0, Math.min(255, Math.round(v)));
    }
  }
  return { width: tw, height: th, data };
}

const cubic = (x: number): number => (x < 1 ? (1.5 * x - 2.5) * x * x + 1 : x < 2 ? ((-0.5 * x + 2.5) * x - 4) * x + 2 : 0);

function weights(from: number, to: number): { start: number; k: Float32Array }[] {
  const scale = from / to;
  const wide = Math.max(1, scale);
  return Array.from({ length: to }, (_, i) => {
    const c = (i + 0.5) * scale;
    const start = Math.max(0, Math.round(c - 2 * wide));
    const end = Math.max(start + 1, Math.min(from, Math.round(c + 2 * wide)));
    const k = Float32Array.from({ length: end - start }, (_, j) => cubic(Math.abs((start + j + 0.5 - c) / wide)));
    const sum = k.reduce((a, v) => a + v, 0) || 1;
    return { start, k: k.map((v) => v / sum) };
  });
}
