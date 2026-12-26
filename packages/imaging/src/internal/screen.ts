/**
 * What the pattern of a photographed screen adds to a page, found window by window.
 *
 * The pixels of a screen beat with those of the camera. Seen over a whole page the pattern is curved, over 64 px it is
 * a handful of plane waves: three to six sharp peaks in the spectrum. Which peaks are the pattern's shows in the colour:
 * the red, green and blue strips of a screen beat with different phases. (Where a camera has already smoothed the colour
 * away, or the pattern is that of the pixel rows, which have none: sharp peaks of the luma.)
 *
 * Print has a rhythm as well, that of its letters and lines, and coloured print has it in the colour too. So the pattern
 * is looked for on the bare ground alone: in every window the pixels near its commonest brightness count, all others
 * are left out, and what the waves lose by the gaps is made up for. Then the pattern is taken off everything, print
 * included, in proportion to its light: black letters send none, and so carry none of the pattern.
 *
 * Overlapping windows (√Hann, half a window apart: together they add up to the page again), a Fourier transform of
 * each, two planes in one; what the bins of the pattern and their neighbours have more than the bins around them, back.
 * Periods above ≈ 18 px are too few waves to a window: those are looked for on a small copy of the ground.
 */

const N = 64;
const HOP = N / 2;
/** Bins u = 0 … 32 of the half plane; the rest follows from the symmetry of a real picture's spectrum. */
const U = N / 2 + 1;
const BINS = N * U;

const COS = new Float64Array(N);
const SIN = new Float64Array(N);
for (let k = 0; k < N; k++) {
  COS[k] = Math.cos((2 * Math.PI * k) / N);
  SIN[k] = -Math.sin((2 * Math.PI * k) / N);
}
/** Row in which `forward` leaves frequency k, and from which `backward` takes it (base 4, digits reversed). */
const ROW = new Int32Array(N);
for (let a = 0; a < 4; a++) for (let b = 0; b < 4; b++) for (let c = 0; c < 4; c++) ROW[a + 4 * b + 16 * c] = 16 * a + 4 * b + c;
/** Places of a bin of the half plane and of its mirror in the transformed tile. */
const AT = new Int32Array(BINS);
const MIRROR = new Int32Array(BINS);
/** Distance of a bin from zero. */
const RADIUS = new Float32Array(BINS);
for (let v = 0; v < N; v++) {
  for (let u = 0; u < U; u++) {
    const k = v * U + u;
    AT[k] = ROW[v] * N + ROW[u];
    MIRROR[k] = ROW[(N - v) & (N - 1)] * N + ROW[(N - u) & (N - 1)];
    RADIUS[k] = Math.hypot(u, v > N / 2 ? v - N : v);
  }
}
const WINDOW = new Float64Array(N);
for (let i = 0; i < N; i++) WINDOW[i] = Math.sin((Math.PI * (i + 0.5)) / N);
/** One over the sum of a window; and from |bin|² to the square of a wave's amplitude, in levels². */
const OPEN = 1 / WINDOW.reduce((s, w) => s + w, 0) ** 2;
const LEVELS = (2 * OPEN) ** 2;

/** Fourier transform down the columns: every butterfly combines four whole rows. */
function forward(re: Float64Array, im: Float64Array): void {
  for (let q = N / 4; q >= 1; q >>= 2) {
    const step = N / (4 * q);
    for (let g = 0; g < N; g += 4 * q) {
      for (let n = 0; n < q; n++) {
        const k = n * step;
        const c1 = COS[k];
        const s1 = SIN[k];
        const c2 = COS[2 * k];
        const s2 = SIN[2 * k];
        const c3 = COS[3 * k];
        const s3 = SIN[3 * k];
        const d = q * N;
        for (let i = (g + n) * N, e = i + N; i < e; i++) {
          const j = i + d;
          const l = j + d;
          const m = l + d;
          const p0 = re[i] + re[l];
          const q0 = im[i] + im[l];
          const p1 = re[i] - re[l];
          const q1 = im[i] - im[l];
          const p2 = re[j] + re[m];
          const q2 = im[j] + im[m];
          const p3 = im[j] - im[m];
          const q3 = re[m] - re[j];
          re[i] = p0 + p2;
          im[i] = q0 + q2;
          let r = p1 + p3;
          let s = q1 + q3;
          re[j] = r * c1 - s * s1;
          im[j] = r * s1 + s * c1;
          r = p0 - p2;
          s = q0 - q2;
          re[l] = r * c2 - s * s2;
          im[l] = r * s2 + s * c2;
          r = p1 - p3;
          s = q1 - q3;
          re[m] = r * c3 - s * s3;
          im[m] = r * s3 + s * c3;
        }
      }
    }
  }
}

/** The way back, not divided by N. */
function backward(re: Float64Array, im: Float64Array): void {
  for (let q = 1; q < N; q <<= 2) {
    const step = N / (4 * q);
    for (let g = 0; g < N; g += 4 * q) {
      for (let n = 0; n < q; n++) {
        const k = n * step;
        const c1 = COS[k];
        const s1 = -SIN[k];
        const c2 = COS[2 * k];
        const s2 = -SIN[2 * k];
        const c3 = COS[3 * k];
        const s3 = -SIN[3 * k];
        const d = q * N;
        for (let i = (g + n) * N, e = i + N; i < e; i++) {
          const j = i + d;
          const l = j + d;
          const m = l + d;
          const r0 = re[i];
          const i0 = im[i];
          const r1 = re[j] * c1 - im[j] * s1;
          const i1 = re[j] * s1 + im[j] * c1;
          const r2 = re[l] * c2 - im[l] * s2;
          const i2 = re[l] * s2 + im[l] * c2;
          const r3 = re[m] * c3 - im[m] * s3;
          const i3 = re[m] * s3 + im[m] * c3;
          const p0 = r0 + r2;
          const q0 = i0 + i2;
          const p2 = r0 - r2;
          const q2 = i0 - i2;
          const p1 = r1 + r3;
          const q1 = i1 + i3;
          const p3 = r1 - r3;
          const q3 = i1 - i3;
          re[i] = p0 + p1;
          im[i] = q0 + q1;
          re[l] = p0 - p1;
          im[l] = q0 - q1;
          re[j] = p2 - q3;
          im[j] = q2 + p3;
          re[m] = p2 + q3;
          im[m] = q2 - p3;
        }
      }
    }
  }
}

function transpose(m: Float64Array): void {
  for (let by = 0; by < N; by += 8) {
    for (let bx = by; bx < N; bx += 8) {
      for (let y = by; y < by + 8; y++) {
        for (let x = bx === by ? y + 1 : bx; x < bx + 8; x++) {
          const t = m[y * N + x];
          m[y * N + x] = m[x * N + y];
          m[x * N + y] = t;
        }
      }
    }
  }
}

/** Outer and inner half width of the frame of bins that tells how strong a bin would be without the pattern. */
const OUTER = 6;
const INNER = 3;
const EXT = U + 2 * OUTER;
const FRAME = 1 / ((2 * OUTER + 1) ** 2 - (2 * INNER + 1) ** 2);

/**
 * For every bin of a half plane of powers: the mean of the logarithms (base 2) in the frame around it. The exponent of
 * a float with its mantissa behind it is a logarithm, exact to a tenth: good enough for a level.
 */
class Around {
  private readonly bits = new Int32Array(BINS);
  private readonly value = new Float32Array(this.bits.buffer);
  private readonly ext = new Float32Array(N * EXT);
  private readonly wide = new Float32Array(BINS);
  private readonly slim = new Float32Array(BINS);
  readonly level = new Float32Array(BINS);

  of(p: Float32Array, from: number): Float32Array {
    const { bits, value, ext, wide, slim, level } = this;
    for (let k = 0; k < BINS; k++) value[k] = p[from + k] + 1e-4;
    for (let v = 0; v < N; v++) {
      const row = v * EXT + OUTER;
      const own = v * U;
      const mirror = ((N - v) & (N - 1)) * U;
      for (let u = 0; u < U; u++) ext[row + u] = bits[own + u];
      for (let u = 1; u <= OUTER; u++) {
        ext[row - u] = bits[mirror + u];
        ext[row + U - 1 + u] = bits[mirror + U - 1 - u];
      }
      let a = 0;
      let b = 0;
      for (let u = -OUTER; u <= OUTER; u++) a += ext[row + u];
      for (let u = -INNER; u <= INNER; u++) b += ext[row + u];
      for (let u = 0; u < U; u++) {
        wide[own + u] = a;
        slim[own + u] = b;
        a += ext[row + u + OUTER + 1] - ext[row + u - OUTER];
        b += ext[row + u + INNER + 1] - ext[row + u - INNER];
      }
    }
    const K = FRAME / (1 << 23);
    for (let u = 0; u < U; u++) {
      let a = 0;
      let b = 0;
      for (let v = -OUTER; v <= OUTER; v++) a += wide[(v & (N - 1)) * U + u];
      for (let v = -INNER; v <= INNER; v++) b += slim[(v & (N - 1)) * U + u];
      for (let v = 0; v < N; v++) {
        level[v * U + u] = (a - b) * K - 127;
        a += wide[((v + OUTER + 1) & (N - 1)) * U + u] - wide[((v - OUTER) & (N - 1)) * U + u];
        b += slim[((v + INNER + 1) & (N - 1)) * U + u] - slim[((v - INNER) & (N - 1)) * U + u];
      }
    }
    return level;
  }
}

/** Place of bin (v, u) in the half plane, whichever half it lies in. */
const bin = (v: number, u: number): number => (u < 0 || u >= U ? ((N - v) & (N - 1)) * U + ((N - u) & (N - 1)) : (v & (N - 1)) * U + u);

/** Smallest amplitude of a pattern, in levels: of its colour, and of a pattern without one. */
const COLOUR = 1.5;
const PLAIN = 1.2;
/** Smallest share of bare ground in a window from which its waves are worked out in full. */
const BARE = 0.3;

/** The ground of a window: the pixels whose brightness and colour differ from these by no more than `dy` and `dc`. */
interface Ground {
  y: number;
  dy: number;
  c: number;
  dc: number;
}

const HIST = new Int32Array(256);

/**
 * The commonest brightness of a window (`y`, luma), how far the pattern swings around it — a narrow dark line in it
 * swings further to one side than to the other: the larger one counts — and the same for its colour (`c`).
 */
function groundOf(y: Float64Array, c: Float64Array): Ground {
  HIST.fill(0);
  for (let k = 0; k < y.length; k++) HIST[y[k] <= 0 ? 0 : y[k] >= 255 ? 255 : (y[k] + 0.5) | 0]++;
  // the 33 levels with most pixels …
  let sum = 0;
  for (let v = 0; v <= 16; v++) sum += HIST[v];
  let most = sum;
  let mode = 0;
  for (let v = 1; v < 256; v++) {
    if (v + 16 < 256) sum += HIST[v + 16];
    if (v - 17 >= 0) sum -= HIST[v - 17];
    if (sum > most) {
      most = sum;
      mode = v;
    }
  }
  // … and how those that are nearly as light are spread
  const lo = Math.max(0, Math.round(0.68 * mode) - 4);
  const hi = Math.min(255, Math.round(1.32 * mode) + 4);
  let n = 0;
  for (let v = lo; v <= hi; v++) n += HIST[v];
  const at = (share: number): number => {
    let v = lo;
    for (let t = HIST[v]; t < share * n && v < hi; t += HIST[++v]);
    return v;
  };
  const mid = at(0.5);
  let dy = Math.min(0.42 * mid + 4, 2 * Math.max(at(0.85) - mid, mid - at(0.15)) + 6);
  // (next to nothing beyond: the troughs of the pattern itself, or too little print to mislead)
  let beyond = 0;
  for (let v = 0; v < 256; v++) if (Math.abs(v - mid) > dy) beyond += HIST[v];
  if (beyond < 0.03 * y.length) dy = 256;
  let m = 0;
  let k0 = 0;
  for (let k = 0; k < y.length; k++) {
    if (Math.abs(y[k] - mid) > dy) continue;
    m += c[k];
    k0++;
  }
  m /= Math.max(1, k0);
  let d = 0;
  for (let k = 0; k < y.length; k++) if (Math.abs(y[k] - mid) <= dy) d += Math.abs(c[k] - m);
  return { y: mid, dy, c: m, dc: (3 * d) / Math.max(1, k0) + 6 };
}

/** One plane of a row of windows: its spectra and their powers. */
interface Side {
  re: Float32Array;
  im: Float32Array;
  power: Float32Array;
}
interface Row {
  a: Side;
  b: Side;
  /** Share of bare ground in each window. */
  bare: Float32Array;
  ground: Ground[];
}

export interface ScreenPattern {
  /** What the pattern adds to the planes, in levels, where the ground is bare. */
  a: Float32Array;
  b: Float32Array;
  /** 1 where the ground is bare, 0 on print; and how light the ground is there or around ("fine" only). */
  bare: Float32Array;
  light: Float32Array;
}

/**
 * The pattern in the plane `a`; `b`, a plane of colour, helps to find it.
 *  - "fine": the luma of a page at its full size, periods up to ≈ 18 px. Also tells where the ground is bare;
 *  - "slow": the luma of a small copy, periods from 6 px of the copy on;
 *  - "colour": both planes are colour, and the pattern of both is worked out, whatever its period.
 * On a small copy `bare` says how much of each pixel is ground.
 */
export function screenPattern(a: Float32Array, b: Float32Array, W: number, H: number, what: "fine" | "slow" | "colour", bare?: Float32Array): ScreenPattern {
  const both = what === "colour";
  const fine = what === "fine";
  const nx = Math.ceil(W / HOP) + 1;
  const ny = Math.ceil(H / HOP) + 1;
  /** Bins nearer to zero than `first` or beyond `last` are not looked at, those nearer than `keep` never changed. */
  const first = fine ? 3.5 : 1.5;
  const last = what === "slow" ? N / 6 : N;
  const keep = fine ? 2.5 : 1;
  const re = new Float64Array(N * N);
  const im = new Float64Array(N * N);
  const weight = new Float64Array(N * N);

  // ---- a row of windows, there …
  // (the page goes on beyond its edges as in a mirror)
  const place = (n: number) => {
    const p = new Int32Array(n + 3 * HOP);
    for (let i = 0; i < p.length; i++) {
      const x = (((i - HOP) % (2 * n)) + 2 * n) % (2 * n);
      p[i] = x < n ? x : 2 * n - 1 - x;
    }
    return p;
  };
  const px = place(W);
  const py = place(H);
  const side = (): Side => ({ re: new Float32Array(nx * BINS), im: new Float32Array(nx * BINS), power: new Float32Array(nx * BINS) });
  const newRow = (): Row => ({ a: side(), b: side(), bare: new Float32Array(nx), ground: [] });
  const load = (row: Row, j: number): Row => {
    const { a: A, b: B } = row;
    for (let i = 0; i < nx; i++) {
      for (let y = 0; y < N; y++) {
        const line = py[j * HOP + y] * W;
        for (let x = 0; x < N; x++) {
          const q = line + px[i * HOP + x];
          re[x * N + y] = a[q];
          im[x * N + y] = b[q];
          if (bare) weight[x * N + y] = bare[q];
        }
      }
      if (!bare) {
        const g = (row.ground[i] = groundOf(re, im));
        for (let k = 0; k < N * N; k++) weight[k] = Math.abs(re[k] - g.y) <= g.dy && Math.abs(im[k] - g.c) <= g.dc ? 1 : 0;
      }
      let ma = 0;
      let mb = 0;
      let n = 0;
      let open = 0;
      for (let x = 0, k = 0; x < N; x++) {
        for (let y = 0; y < N; y++, k++) {
          const w = weight[k];
          ma += w * re[k];
          mb += w * im[k];
          n += w;
          open += w * WINDOW[x] * WINDOW[y];
        }
      }
      ma /= n || 1;
      mb /= n || 1;
      row.bare[i] = open * OPEN;
      for (let x = 0, k = 0; x < N; x++) {
        const w = WINDOW[x];
        for (let y = 0; y < N; y++, k++) {
          const f = w * WINDOW[y] * weight[k];
          re[k] = (re[k] - ma) * f;
          im[k] = (im[k] - mb) * f;
        }
      }
      forward(re, im);
      transpose(re);
      transpose(im);
      forward(re, im);
      const o = i * BINS;
      for (let k = 0; k < BINS; k++) {
        const p = AT[k];
        const m = MIRROR[k];
        const ar = 0.5 * (re[p] + re[m]);
        const ai = 0.5 * (im[p] - im[m]);
        const br = 0.5 * (im[p] + im[m]);
        const bi = 0.5 * (re[m] - re[p]);
        const pa = LEVELS * (ar * ar + ai * ai);
        const pb = LEVELS * (br * br + bi * bi);
        A.re[o + k] = ar;
        A.im[o + k] = ai;
        B.re[o + k] = br;
        B.im[o + k] = bi;
        A.power[o + k] = both ? pa + pb : pa;
        B.power[o + k] = both ? pa + pb : pb;
      }
    }
    return row;
  };

  // ---- … what the windows around have in common …
  const column = new Float32Array(nx * BINS);
  /** The mean of every window and those next to it (3 × 3; at the edges fewer). */
  const pool = (rows: Side[], to: Float32Array): Float32Array => {
    column.set(rows[0].power);
    for (let r = 1; r < rows.length; r++) {
      const q = rows[r].power;
      for (let k = 0; k < column.length; k++) column[k] += q[k];
    }
    for (let i = 0; i < nx; i++) {
      const from = Math.max(0, i - 1);
      const last = Math.min(nx - 1, i + 1);
      const f = 1 / ((last - from + 1) * rows.length);
      for (let k = 0, o = i * BINS; k < BINS; k++) {
        let s = 0;
        for (let q = from; q <= last; q++) s += column[q * BINS + k];
        to[o + k] = s * f;
      }
    }
    return to;
  };
  const colour = new Float32Array(nx * BINS);
  const plain = new Float32Array(fine ? nx * BINS : 0);
  const around = new Around();
  const found = new Uint8Array(BINS);
  const part = new Float32Array(BINS);
  /** How much of every bin of window i is the pattern's; null: nothing. */
  const judge = (own: Side, i: number): Float32Array | null => {
    const o = i * BINS;
    let any = false;
    found.fill(0);
    let level = around.of(colour, o);
    for (let k = 0; k < BINS; k++) {
      const p = colour[o + k];
      if (p > COLOUR * COLOUR && RADIUS[k] >= first && RADIUS[k] <= last && Math.log2(p) > level[k] + 2) {
        found[k] = 1;
        any = true;
      }
    }
    if (fine) {
      level = around.of(plain, o);
      for (let v = 0; v < N; v++) {
        for (let u = 0; u < U; u++) {
          const k = v * U + u;
          const p = plain[o + k];
          if (p <= PLAIN * PLAIN || found[k] || RADIUS[k] < first || Math.log2(p) <= level[k] + 3) continue;
          // edges (of a table, of a picture) make a ridge along both axes: a pattern there is fine, and stands out from it
          const flat = Math.min(v, N - v) < 2;
          if (flat || u < 2) {
            if (RADIUS[k] < 8) continue;
            let ridge = 0;
            for (let d = 3; d <= 6; d++) ridge += flat ? plain[o + bin(v, u - d)] + plain[o + bin(v, u + d)] : plain[o + bin(v - d, u)] + plain[o + bin(v + d, u)];
            if (p <= ridge) continue; // (eight times the mean of the eight)
          }
          found[k] = 1;
          any = true;
        }
      }
    }
    if (!any) return null;
    part.fill(0);
    level = around.of(own.power, o);
    for (let v = 0; v < N; v++) {
      for (let u = 0; u < U; u++) {
        const k = v * U + u;
        if (RADIUS[k] < keep) continue;
        let hit = 0;
        for (let dv = -1; dv <= 1; dv++) for (let du = -1; du <= 1; du++) hit |= found[bin(v + dv, u + du)];
        if (!hit) continue;
        const calm = Math.sqrt(2 ** level[k] + 0.02);
        const is = Math.sqrt(own.power[o + k]);
        if (is > calm) part[k] = 1 - calm / is;
      }
    }
    return part;
  };

  // ---- … and back again: two real planes at once, one as the real and one as the imaginary part
  const put = (s: Side, i: number, g: Float32Array, second: boolean): void => {
    const o = i * BINS;
    for (let v = 0; v < N; v++) {
      for (let u = 0; u < U; u++) {
        const k = v * U + u;
        if (!g[k]) continue;
        const r = s.re[o + k] * g[k];
        const t = s.im[o + k] * g[k];
        const p = AT[k];
        re[p] += second ? -t : r;
        im[p] += second ? r : t;
        if (u === 0 || u === U - 1) continue; // (the mirror of these is in the half plane itself)
        const m = MIRROR[k];
        re[m] += second ? t : r;
        im[m] += second ? r : -t;
      }
    }
  };
  /** Adds what came back for window i of row j to a plane; the gaps in its ground had made it weaker. */
  const take = (row: Row, i: number, j: number, from: Float64Array, to: Float32Array): void => {
    const left = (i - 1) * HOP;
    const f = 1 / (N * N * Math.max(BARE, row.bare[i]));
    for (let y = 0; y < N; y++) {
      const yy = (j - 1) * HOP + y;
      if (yy < 0 || yy >= H) continue;
      for (let x = Math.max(0, -left), e = Math.min(N, W - left), q = yy * W + left + x; x < e; x++, q++) to[q] += WINDOW[y] * WINDOW[x] * f * from[x * N + y];
    }
  };

  const out: ScreenPattern = {
    a: new Float32Array(W * H),
    b: new Float32Array(both ? W * H : 0),
    bare: new Float32Array(fine ? W * H : 0),
    light: new Float32Array(fine ? W * H : 0),
  };
  /** What window i of row j takes for bare ground. */
  const tell = (row: Row, i: number, j: number): void => {
    const left = (i - 1) * HOP;
    const g = row.ground[i];
    for (let y = 0; y < N; y++) {
      const yy = (j - 1) * HOP + y;
      if (yy < 0 || yy >= H) continue;
      for (let x = Math.max(0, -left), e = Math.min(N, W - left), q = yy * W + left + x; x < e; x++, q++) {
        const w = (WINDOW[y] * WINDOW[x]) ** 2;
        out.light[q] += w * g.y;
        if (Math.abs(a[q] - g.y) <= g.dy && Math.abs(b[q] - g.c) <= g.dc) out.bare[q] += w;
      }
    }
  };
  const free = [newRow(), newRow(), newRow()];
  let before: Row | null = null;
  let row = load(free.pop()!, 0);
  for (let j = 0; j < ny; j++) {
    const next = j + 1 < ny ? load(free.pop()!, j + 1) : null;
    const rows = [before, row, next].filter((r) => r !== null);
    pool(rows.map((r) => r.b), colour);
    if (fine) pool(rows.map((r) => r.a), plain);
    for (let i = 0; i < nx; i += both ? 1 : 2) {
      re.fill(0);
      im.fill(0);
      const g = judge(row.a, i);
      if (g) put(row.a, i, g, false);
      if (g && both) put(row.b, i, g, true);
      const g2 = !both && i + 1 < nx ? judge(row.a, i + 1) : null;
      if (g2) put(row.a, i + 1, g2, true);
      if (g || g2) {
        backward(re, im);
        transpose(re);
        transpose(im);
        backward(re, im);
        if (g) take(row, i, j, re, out.a);
        if (both) take(row, i, j, im, out.b);
        else if (g2) take(row, i + 1, j, im, out.a);
      }
    }
    if (fine) for (let i = 0; i < nx; i++) tell(row, i, j);
    if (before) free.push(before);
    before = row;
    if (next) row = next;
  }
  return out;
}

/**
 * How strong the grain of a plane is where nothing is printed: the deviation from a plane surface (light falls off, slow
 * bands pass) in the calmer third of its 8 × 8 blocks.
 */
function grainOf(a: Float32Array, W: number, H: number): number {
  const B = 8;
  const all: number[] = [];
  for (let y0 = 0; y0 + B <= H; y0 += 3 * B) {
    for (let x0 = 0; x0 + B <= W; x0 += 3 * B) {
      let s = 0;
      let q = 0;
      let sx = 0;
      let sy = 0;
      for (let y = 0; y < B; y++) {
        for (let x = 0, i = (y0 + y) * W + x0; x < B; x++, i++) {
          const v = a[i];
          s += v;
          q += v * v;
          sx += v * (x - (B - 1) / 2);
          sy += v * (y - (B - 1) / 2);
        }
      }
      const n = B * B;
      const spread = (n * (n - 1)) / 12; // Σ (x − mean)² over the block
      all.push((q - (s * s) / n - (sx * sx + sy * sy) / spread) / (n - 3));
    }
  }
  all.sort((x, y) => x - y);
  return Math.sqrt(Math.max(0, all[Math.floor(all.length * 0.3)] ?? 0));
}

/**
 * Smooths the grain that the pattern leaves behind: every pixel becomes the mean of those around it that differ from it
 * by no more than grain does (a bilateral filter, along the rows and then down the columns), so strokes keep their
 * edges. In place.
 */
export function withoutGrain(a: Float32Array, W: number, H: number): void {
  const grain = grainOf(a, W, H);
  const r = Math.max(1, Math.min(4, Math.round(Math.max(W, H) / 800)));
  const reach = 2 * Math.max(1, grain);
  // weights by difference, in quarters of a level
  const byLevel = new Float32Array(1024);
  for (let d = 0; d < 1024; d++) byLevel[d] = Math.exp(-0.5 * (d / 4 / reach) ** 2);
  const byPlace = new Float32Array(r + 1);
  for (let d = 0; d <= r; d++) byPlace[d] = Math.exp(-0.5 * (d / (0.7 * r)) ** 2);
  const pass = (from: Float32Array, to: Float32Array, step: number, inside: (y: number, x: number, d: number) => boolean): void => {
    for (let y = 0, i = 0; y < H; y++) {
      for (let x = 0; x < W; x++, i++) {
        const c = from[i];
        let s = c;
        let n = 1;
        for (let d = 1; d <= r; d++) {
          const w = byPlace[d];
          if (inside(y, x, -d)) {
            const v = from[i - d * step];
            const k = w * byLevel[Math.min(1023, Math.abs(v - c) * 4) | 0];
            s += k * v;
            n += k;
          }
          if (inside(y, x, d)) {
            const v = from[i + d * step];
            const k = w * byLevel[Math.min(1023, Math.abs(v - c) * 4) | 0];
            s += k * v;
            n += k;
          }
        }
        to[i] = s / n;
      }
    }
  };
  const t = new Float32Array(W * H);
  pass(a, t, 1, (_y, x, d) => x + d >= 0 && x + d < W);
  pass(t, a, W, (y, _x, d) => y + d >= 0 && y + d < H);
}
