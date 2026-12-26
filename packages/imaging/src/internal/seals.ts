/**
 * Seals and stamps in coloured ink (印章): a round or square frame full of print in the same colour.
 * Marks made by hand (a circle around an answer, a score in a ring) have an empty or nearly empty
 * space between the frame and the middle.
 */
import { closeMask } from "./binmorph.ts";
import { labelComponents } from "./components.ts";
import { imax, imin } from "./util.ts";

export interface Seal {
  /** Middle and half the size, in pixels. */
  x: number;
  y: number;
  rx: number;
  ry: number;
  round: boolean;
  /** Direction of its colour in the Cb–Cr plane (length 1). */
  cb: number;
  cr: number;
}

const STEPS = 72;

/** `coloured`: pixels with a clear colour; `cb`, `cr`: the colour relative to the paper. */
export function findSeals(coloured: Uint8Array, cb: Int8Array, cr: Int8Array, W: number, H: number, isRed: (cb: number, cr: number) => boolean): Seal[] {
  const unit = imax(W, H) / 2338; // (a page of A4 at 200 dpi)
  const S = imax(2, Math.round(4 * unit));
  const gw = Math.ceil(W / S);
  const gh = Math.ceil(H / S);
  const out: Seal[] = [];
  const count = new Uint8Array(2 * gw * gh);
  const sumB = new Float64Array(2 * gw * gh);
  const sumR = new Float64Array(2 * gw * gh);
  for (let y = 0; y < H; y++) {
    const row = ((y / S) | 0) * gw;
    for (let x = 0, i = y * W; x < W; x++, i++) {
      if (!coloured[i]) continue;
      const g = (isRed(cb[i], cr[i]) ? 0 : gw * gh) + row + ((x / S) | 0);
      count[g]++;
      sumB[g] += cb[i];
      sumR[g] += cr[i];
    }
  }
  for (const other of [0, 1]) {
    const from = other * gw * gh;
    const mask = new Uint8Array(gw * gh);
    let any = 0;
    for (let g = 0; g < mask.length; g++) if (count[from + g] >= 2) any += mask[g] = 1;
    if (any < 60) continue;
    // print and frame of a seal are less than 3 mm apart, and worn frames have gaps
    const parts = labelComponents(closeMask(mask, gw, gh, 3), gw, gh, true);
    for (let l = 1; l <= parts.count; l++) {
      const x0 = parts.minX[l];
      const y0 = parts.minY[l];
      const w = parts.maxX[l] - x0 + 1;
      const h = parts.maxY[l] - y0 + 1;
      const long = imax(w, h) * S;
      const short = imin(w, h) * S;
      if (short < 64 * unit || long > 620 * unit || long > 3.6 * short) continue;
      const mx = x0 + (w - 1) / 2;
      const my = y0 + (h - 1) / 2;
      const has = (x: number, y: number): boolean => x >= 0 && y >= 0 && x < gw && y < gh && mask[y * gw + x] === 1;
      let round = false;
      let ok = false;
      if (long < 1.3 * short) {
        // round: the frame closed nearly all the way, and print inside it in most directions
        let frame = 0;
        let print = 0;
        for (let k = 0; k < STEPS; k++) {
          const c = Math.cos((2 * Math.PI * k) / STEPS);
          const s = Math.sin((2 * Math.PI * k) / STEPS);
          const meets = (a: number, b: number): boolean => {
            for (let t = a; t <= b; t += 1.5 / imax(w, h)) if (has(Math.round(mx + (t * c * w) / 2), Math.round(my + (t * s * h) / 2))) return true;
            return false;
          };
          if (meets(0.88, 1.02)) frame++;
          if (meets(0.5, 0.84)) print++;
        }
        round = ok = frame >= (other ? 0.75 : 0.62) * STEPS && print >= 0.42 * STEPS;
      }
      if (!ok) {
        // square: all four sides, and print inside
        const edge = imax(1, Math.round(0.07 * imin(w, h)));
        const side = (n: number, at: (k: number, d: number) => boolean): number => {
          let hit = 0;
          for (let k = 0; k < n; k++) for (let d = 0; d <= edge; d++) if (at(k, d)) {
            hit++;
            break;
          }
          return hit / n;
        };
        const least = Math.min(
          side(w, (k, d) => has(x0 + k, y0 + d)),
          side(w, (k, d) => has(x0 + k, y0 + h - 1 - d)),
          side(h, (k, d) => has(x0 + d, y0 + k)),
          side(h, (k, d) => has(x0 + w - 1 - d, y0 + k)),
        );
        let inside = 0;
        let all = 0;
        for (let y = y0 + 2 * edge; y < y0 + h - 2 * edge; y++) {
          for (let x = x0 + 2 * edge; x < x0 + w - 2 * edge; x++) {
            all++;
            if (has(x, y)) inside++;
          }
        }
        ok = least >= 0.75 && inside >= 0.2 * all;
      }
      if (!ok) continue;
      let b = 0;
      let r = 0;
      for (let y = y0; y < y0 + h; y++) {
        for (let x = x0; x < x0 + w; x++) {
          b += sumB[from + y * gw + x];
          r += sumR[from + y * gw + x];
        }
      }
      const len = Math.hypot(b, r) || 1;
      out.push({ x: (mx + 0.5) * S, y: (my + 0.5) * S, rx: (w * S) / 2, ry: (h * S) / 2, round, cb: b / len, cr: r / len });
    }
  }
  return out;
}

/** Whether a pixel lies on a seal (with a little room around it). */
export function onSeal(s: Seal, x: number, y: number): boolean {
  const u = (x - s.x) / (1.04 * s.rx + 3);
  const v = (y - s.y) / (1.04 * s.ry + 3);
  return s.round ? u * u + v * v <= 1 : Math.abs(u) <= 1 && Math.abs(v) <= 1;
}

/**
 * The pixels of the seals' own ink: 1 (pale edges as well, or a rim of them would be left over).
 * Clearly another colour, as of a signature across a seal: 2. The rest, black print too: 0.
 */
export function sealInk(seals: readonly Seal[], dark: Uint8Array, cb: Int8Array, cr: Int8Array, W: number, H: number): Uint8Array {
  const out = new Uint8Array(W * H);
  for (const s of seals) {
    const rx = 1.04 * s.rx + 3;
    const ry = 1.04 * s.ry + 3;
    for (let y = imax(0, Math.floor(s.y - ry)); y < imin(H, Math.ceil(s.y + ry)); y++) {
      const v = (y - s.y) / ry;
      const reach = s.round ? rx * Math.sqrt(Math.max(0, 1 - v * v)) : rx;
      for (let x = imax(0, Math.floor(s.x - reach)), i = y * W + x; x < imin(W, Math.ceil(s.x + reach)); x++, i++) {
        const along = cb[i] * s.cb + cr[i] * s.cr;
        const aside = Math.abs(cb[i] * s.cr - cr[i] * s.cb);
        // (black print under a seal is tinted, but by far less than it is dark)
        if (along >= 5 && along >= 0.2 * dark[i] && aside < 0.9 * along) out[i] = 1;
        else if (aside > 12 && aside > 1.2 * along && aside >= 0.14 * dark[i]) out[i] = 2;
      }
    }
  }
  return out;
}
