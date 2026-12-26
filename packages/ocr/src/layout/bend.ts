/**
 * Paper is seldom quite flat. When the corners of a photo are pulled straight, its rows still rise and
 * fall by a few pixels. The eye does not mind, but a table line that wanders by more than its own
 * thickness falls to pieces, and a label and its value no longer stand at one height. The rows show the
 * curl themselves: strips of the page next to each other carry the same rows, a little higher or lower.
 */

/** How far the rows are from straight ones, px of the picture it was measured in: positive where the print stands too low. */
export interface Bend {
  at(x: number, y: number): number;
  /** The same for a whole row of the picture. */
  row(y: number, out: Float32Array): void;
}

/** Strips of the page, px. */
const STRIP = 40;
/** Rows of the page that share one curve, px. */
const BAND = 320;
/** The steepest rise that is still curl, px per px. */
const STEEP = 0.05;
/** Below this nothing is gained by bending back. */
const LEAST = 0.9;

export function bendOf(gray: Uint8Array, w: number, h: number, paperAt: (x: number, y: number) => number): Bend | null {
  const strips = Math.floor(w / STRIP);
  if (strips < 6 || h < 200) return null;
  const width = w / strips;
  const profiles = Array.from({ length: strips }, (_, s) => profileOf(gray, w, h, Math.round(s * width), Math.round((s + 1) * width), paperAt));
  const bands = Math.min(6, Math.max(1, Math.round(h / BAND)));
  const height = h / bands;
  const links = Array.from({ length: bands }, (_, b) => linksOf(profiles, Math.max(0, (b - 0.5) * height), Math.min(h, (b + 1.5) * height), width));
  if (links.every((l) => l.length < 4)) return null;
  const z = solve(links, bands, strips);
  let most = 0;
  for (const l of links) for (const { b, s, t } of l) most = Math.max(most, Math.abs(z[b * strips + s]!), Math.abs(z[b * strips + t]!));
  if (most < LEAST || most > 0.02 * Math.max(w, h)) return null;

  /** Bands above and below a height, and how much of the lower one counts. */
  const between = (y: number): [number, number, number] => {
    const v = Math.min(bands - 1, Math.max(0, y / height - 0.5));
    const b = Math.min(Math.max(0, bands - 2), v | 0);
    return [b, Math.min(bands - 1, b + 1), v - b];
  };
  const curve = (b: number, x: number): number => {
    const u = Math.min(strips - 1, Math.max(0, x / width - 0.5));
    const s = Math.min(strips - 2, u | 0);
    return z[b * strips + s]! * (1 - u + s) + z[b * strips + s + 1]! * (u - s);
  };
  const curves = Array.from({ length: bands }, (_, b) => Float32Array.from({ length: w }, (_, x) => curve(b, x + 0.5)));
  const bend: Bend = {
    at(x, y) {
      const [a, b, t] = between(y);
      return curve(a, x) * (1 - t) + curve(b, x) * t;
    },
    row(y, out) {
      const [a, b, t] = between(y);
      const [p, q] = [curves[a]!, curves[b]!];
      for (let x = 0; x < w; x++) out[x] = p[x]! * (1 - t) + q[x]! * t;
    },
  };
  return sharper(gray, w, h, paperAt, bend) ? bend : null;
}

/** Ink per row between two columns, against the rows around it: tall strokes and pictures cancel out. */
function profileOf(gray: Uint8Array, w: number, h: number, x0: number, x1: number, paperAt: (x: number, y: number) => number): Float32Array {
  const ink = new Float32Array(h);
  const middle = (x0 + x1) / 2;
  for (let y = 0; y < h; y++) {
    const limit = 0.72 * paperAt(middle, y);
    let n = 0;
    for (let x = x0, o = y * w + x0; x < x1; x++, o++) if (gray[o]! < limit) n++;
    ink[y] = n;
  }
  const out = new Float32Array(h);
  const R = 12;
  let sum = 0;
  for (let y = -R; y < h; y++) {
    if (y + R < h) sum += ink[y + R]!;
    if (y - R - 1 >= 0) sum -= ink[y - R - 1]!;
    if (y >= 0) out[y] = ink[y]! - sum / (Math.min(h - 1, y + R) - Math.max(0, y - R) + 1);
  }
  return out;
}

/** The rows of strip `t` stand `by` px lower than those of strip `s`. */
interface Link {
  b: number;
  s: number;
  t: number;
  by: number;
  weight: number;
}

function linksOf(profiles: readonly Float32Array[], from: number, to: number, width: number): Omit<Link, "b">[] & Link[] {
  const out: Link[] = [];
  const [y0, y1] = [Math.ceil(from), Math.floor(to)];
  for (let s = 0; s < profiles.length; s++) {
    for (let t = s + 1; t <= Math.min(profiles.length - 1, s + 3); t++) {
      const [p, q] = [profiles[s]!, profiles[t]!];
      const reach = Math.ceil(STEEP * width * (t - s)) + 1;
      const fit = new Float64Array(2 * reach + 1);
      let [pp, qq] = [0, 0];
      for (let y = y0 + reach; y < y1 - reach; y++) {
        const v = p[y]!;
        pp += v * v;
        qq += q[y]! * q[y]!;
        if (v) for (let d = -reach; d <= reach; d++) fit[d + reach]! += v * q[y + d]!;
      }
      let best = 0;
      for (let i = 1; i < fit.length; i++) if (fit[i]! > fit[best]!) best = i;
      // At the end of the reach no top was found.
      if (best === 0 || best === fit.length - 1 || Math.min(pp, qq) < 400) continue;
      const share = fit[best]! / Math.sqrt(pp * qq);
      if (share < 0.25) continue;
      const [a, m, c] = [fit[best - 1]!, fit[best]!, fit[best + 1]!];
      out.push({ b: 0, s, t, by: best - reach + (a - c) / (2 * (a - 2 * m + c) || -1), weight: share * share * Math.min(1, Math.min(pp, qq) / 6000) });
    }
  }
  return out;
}

/** Heights per band and strip that agree with the links, smooth along the rows and alike in neighbouring bands. */
function solve(links: Link[][], bands: number, strips: number): Float64Array {
  links.forEach((l, b) => l.forEach((k) => (k.b = b)));
  const all = links.flat();
  const z = new Float64Array(bands * strips);
  const pull = new Float64Array(all.length).fill(1);
  const [SMOOTH, ALIKE] = [6, 0.6];
  for (let round = 0; round < 5; round++) {
    const own: { o: number; by: number; w: number }[][] = Array.from(z, () => []);
    all.forEach(({ b, s, t, by, weight }, i) => {
      const w = weight * pull[i]!;
      own[b * strips + t]!.push({ o: b * strips + s, by, w });
      own[b * strips + s]!.push({ o: b * strips + t, by: -by, w });
    });
    // Until nothing moves any more: the first round takes a hundred steps, the later ones a few.
    for (let step = 0, moved = 1; step < 220 && moved > 0.002; step++) {
      moved = 0;
      for (let b = 0; b < bands; b++) for (let s = 0; s < strips; s++) {
        const i = b * strips + s;
        let n = 1e-4;
        let v = 0;
        for (const { o, by, w } of own[i]!) {
          n += w;
          v += w * (z[o]! + by);
        }
        // Second differences: a sheet of paper has no steps.
        if (s > 0 && s < strips - 1) {
          n += SMOOTH;
          v += (SMOOTH * (z[i - 1]! + z[i + 1]!)) / 2;
        }
        if (s > 1) {
          n += SMOOTH / 4;
          v += (SMOOTH / 4) * (2 * z[i - 1]! - z[i - 2]!);
        }
        if (s < strips - 2) {
          n += SMOOTH / 4;
          v += (SMOOTH / 4) * (2 * z[i + 1]! - z[i + 2]!);
        }
        if (b > 0) {
          n += ALIKE;
          v += ALIKE * z[i - strips]!;
        }
        if (b < bands - 1) {
          n += ALIKE;
          v += ALIKE * z[i + strips]!;
        }
        moved = Math.max(moved, Math.abs(v / n - z[i]!));
        z[i] = v / n;
      }
    }
    // Links that contradict the rest (another column with rows of its own, a picture) lose their say.
    all.forEach(({ b, s, t, by }, i) => (pull[i] = 1 / (1 + ((z[b * strips + t]! - z[b * strips + s]! - by) / 0.6) ** 2)));
  }
  for (let b = 0; b < bands; b++) {
    const row = z.subarray(b * strips, (b + 1) * strips);
    const mean = row.reduce((a, v) => a + v, 0) / strips;
    for (let s = 0; s < strips; s++) row[s]! -= mean;
  }
  return z;
}

/** Whether the rows are clearly sharper once they are bent back. */
function sharper(gray: Uint8Array, w: number, h: number, paperAt: (x: number, y: number) => number, bend: Bend): boolean {
  const [flat, bent] = [new Float32Array(h + 2), new Float32Array(h + 2)];
  const step = Math.max(3, Math.round((w * h) / 400_000));
  const off = new Float32Array(w);
  for (let y = 0; y < h; y++) {
    bend.row(y, off);
    for (let x = (y * 7) % step; x < w; x += step) {
      if (gray[y * w + x]! >= 0.72 * paperAt(x, y)) continue;
      flat[y]!++;
      const v = Math.min(h, Math.max(0, y - off[x]!));
      const j = v | 0;
      bent[j]! += 1 - v + j;
      bent[j + 1]! += v - j;
    }
  }
  // Over three rows: a part of a pixel up or down is no difference in sharpness.
  const energy = (r: Float32Array): number => {
    let e = 0;
    for (let i = 5; i < r.length; i++) e += (r[i]! + r[i - 1]! + r[i - 2]! - r[i - 3]! - r[i - 4]! - r[i - 5]!) ** 2;
    return e;
  };
  return energy(bent) > 1.05 * energy(flat);
}
