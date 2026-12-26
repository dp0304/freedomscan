/**
 * Off with printed words, and nothing else: what `clearText` leaves of them goes too, what lies over them
 * (a stamp, a pen) comes back, and their style is measured without the lines and stamps around them.
 */
import { textStyle, type Quad, type RgbaImage, type TextStyle } from "@freedomscan/imaging";
import { across, along, inkOf, type Frame } from "./frame.ts";

/**
 * A stamp or a coloured pen across the words stays on the paper, and goes on where a letter covered it.
 * `print` knows the pieces that are letters themselves: a label may have a colour of its own.
 */
export function keepOthers(bare: RgbaImage, px: RgbaImage, style: TextStyle, print?: (part: readonly number[]) => boolean): void {
  // Under a stamp one looks closer: a red one may lie on a brown title.
  const ink = inkOf(style, print ? 0.5 : 0.3);
  const { width: w, height: h } = px;
  const { paper } = style;
  const strong = (q: number): boolean => Math.max(Math.abs(paper[0] - px.data[q]!), Math.abs(paper[1] - px.data[q + 1]!), Math.abs(paper[2] - px.data[q + 2]!)) > 48;
  // Coloured edges of black letters in a photo are thin; what counts is an area.
  const other = new Uint8Array(w * h);
  for (let i = 0; i < other.length; i++) if (strong(4 * i) && ink(px.data, 4 * i) === 0) other[i] = 1;
  const least = 0.08 * style.size * style.size;
  const stack: number[] = [];
  for (let i = 0; i < other.length; i++) {
    if (other[i] !== 1) continue;
    const part = [i];
    other[i] = 2;
    stack.push(i);
    while (stack.length > 0) {
      const j = stack.pop()!;
      const x = j % w, y = (j - x) / w;
      for (let Y = Math.max(0, y - 1); Y <= Math.min(h - 1, y + 1); Y++) {
        for (let X = Math.max(0, x - 1); X <= Math.min(w - 1, x + 1); X++) {
          const n = Y * w + X;
          if (other[n] === 1) other[n] = 2, stack.push(n), part.push(n);
        }
      }
    }
    if (part.length < least || print?.(part)) for (const j of part) other[j] = 0;
  }
  let gone: number[] = [];
  for (let i = 0; i < other.length; i++) {
    const q = 4 * i;
    if (px.data[q] === bare.data[q] && px.data[q + 1] === bare.data[q + 1] && px.data[q + 2] === bare.data[q + 2]) continue;
    if (other[i]) bare.data.set(px.data.subarray(q, q + 3), q);
    else if (strong(q)) gone.push(i);
  }
  for (let n = Math.ceil(0.06 * style.size); n > 0 && gone.length > 0; n--) {
    const left: number[] = [];
    const fill: [number, number, number, number][] = [];
    for (const i of gone) {
      const x = i % w, y = (i - x) / w;
      let c = 0, r = 0, g = 0, b = 0;
      for (let Y = Math.max(0, y - 1); Y <= Math.min(h - 1, y + 1); Y++) {
        for (let X = Math.max(0, x - 1); X <= Math.min(w - 1, x + 1); X++) {
          const m = Y * w + X;
          if (other[m]) c++, r += bare.data[4 * m]!, g += bare.data[4 * m + 1]!, b += bare.data[4 * m + 2]!;
        }
      }
      if (c >= 3) fill.push([i, r / c, g / c, b / c]);
      else left.push(i);
    }
    for (const [i, r, g, b] of fill) bare.data.set([r, g, b], 4 * i), other[i] = 1;
    gone = left;
  }
}

/**
 * Strokes of letters that lie in one row look like a ruled line to the eraser, which leaves those: what
 * is left of them goes as well, down to their shadow. Longer lines and borders are not letters and stay.
 */
export function finish(bare: RgbaImage, px: RgbaImage, f: Frame, u0: number, u1: number, v0: number, v1: number, style: TextStyle): void {
  const ink = inkOf(style);
  const { width: w, height: h } = bare;
  const inside = (x: number, y: number): boolean => {
    const u = along(f, x, y), v = across(f, x, y);
    return u >= u0 && u <= u1 && v >= v0 && v <= v1;
  };
  const left = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (inside(x, y) && ink(bare.data, 4 * (y * w + x)) > 0) left[y * w + x] = 1;
  /**
   * A ruled line goes on from end to end on the paper, strokes of letters have blanks between them. Where the feet of
   * letters touch each other ("TERM", 300.00) they have none, but strokes that rise from them.
   */
  const ruled = (part: readonly number[], a0: number, a1: number): boolean => {
    const there = new Uint8Array(Math.ceil(a1 - a0) + 2);
    const risen = new Uint8Array(there.length);
    for (const i of part) {
      const x = i % w, y = (i - x) / w;
      const u = Math.round(along(f, x, y) - a0);
      const beside = [i - w, i + w].filter((n) => n >= 0 && n < w * h && ink(px.data, 4 * n) > 0);
      if (beside.length || ink(px.data, 4 * i) > 0) there[u] = 1;
      if (beside.some((n) => !left[n])) risen[u] = 1;
    }
    const wide = Math.round(a1 - a0) + 1;
    let blank = 0, longest = 0;
    for (const t of there.subarray(0, wide)) longest = Math.max(longest, (blank = t ? 0 : blank + 1));
    return longest <= Math.max(1, 0.05 * style.size) && risen.reduce((n, r) => n + r, 0) < 0.15 * wide;
  };
  const go: number[] = [];
  for (let i = 0; i < left.length; i++) {
    if (left[i] !== 1) continue;
    const part = [i];
    left[i] = 2;
    let a0 = Infinity, a1 = -Infinity, c0 = Infinity, c1 = -Infinity;
    for (let n = 0; n < part.length; n++) {
      const j = part[n]!, x = j % w, y = (j - x) / w;
      const u = along(f, x, y), v = across(f, x, y);
      a0 = Math.min(a0, u), a1 = Math.max(a1, u), c0 = Math.min(c0, v), c1 = Math.max(c1, v);
      for (let Y = Math.max(0, y - 1); Y <= Math.min(h - 1, y + 1); Y++) {
        for (let X = Math.max(0, x - 1); X <= Math.min(w - 1, x + 1); X++) if (left[Y * w + X] === 1) (left[Y * w + X] = 2), part.push(Y * w + X);
      }
    }
    if (c1 - c0 < 0.9 * (v1 - v0) && (a1 - a0 < 1.6 * style.size || !ruled(part, a0, a1))) for (const j of part) go.push(j);
  }
  const off = new Set<number>();
  for (const i of go) {
    const x = i % w, y = (i - x) / w;
    for (let Y = Math.max(0, y - 1); Y <= Math.min(h - 1, y + 1); Y++) for (let X = Math.max(0, x - 1); X <= Math.min(w - 1, x + 1); X++) off.add(Y * w + X);
  }
  const level = (d: ArrayLike<number>, q: number): number => d[q]! + d[q + 1]! + d[q + 2]!;
  const plain = plainPaper(px, inside, ink);
  if (plain) {
    // Nothing to match on paper of one colour: every trace around the letters goes.
    const reach = Math.max(2, Math.round(0.1 * style.size));
    const near = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        if (!inside(x, y) || ink(px.data, 4 * (y * w + x)) === 0) continue;
        for (let Y = Math.max(0, y - reach); Y <= Math.min(h - 1, y + reach); Y++) near.fill(1, Y * w + Math.max(0, x - reach), Y * w + Math.min(w, x + reach + 1));
      }
    }
    // (`left` that is not `off`: a printed line, which stays)
    for (let i = 0; i < near.length; i++) if (near[i] && (!left[i] || off.has(i)) && inside(i % w, (i - (i % w)) / w)) bare.data.set(plain, 4 * i);
    return;
  }
  const clean = style.paper[0] + style.paper[1] + style.paper[2] - 0.055 * 765;
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      if (left[i] || level(bare.data, 4 * i) > clean || !inside(x, y)) continue;
      // Only where a letter stood: the paper has dark places of its own.
      if (level(px.data, 4 * i) < clean - 60 || [i - 1, i + 1, i - w, i + w].some((n) => ink(px.data, 4 * n) > 0 && !left[n])) off.add(i);
    }
  }
  for (const i of off) {
    // Paper from right above or below, with its shade and its grain, and without the last trace of a letter.
    let any: number | undefined;
    for (let d = 1; d < h; d++) {
      const free = [i - d * w, i + d * w].filter((n) => n >= 0 && n < w * h && !off.has(n) && ink(bare.data, 4 * n) === 0);
      any ??= free[0];
      const j = free.find((n) => level(bare.data, 4 * n) > clean) ?? (d > style.size ? any : undefined);
      if (j === undefined) continue;
      bare.data.copyWithin(4 * i, 4 * j, 4 * j + 3);
      break;
    }
  }
}

/** The colour of paper that has no shade and no grain: a page from a file, or one the look has made white. */
function plainPaper(px: RgbaImage, inside: (x: number, y: number) => boolean, ink: ReturnType<typeof inkOf>): [number, number, number] | null {
  const tally = new Map<number, number>();
  const seen: number[] = [];
  const row = 4 * px.width;
  for (let y = 1; y < px.height - 1; y++) {
    for (let x = 1; x < px.width - 1; x++) {
      const q = 4 * (y * px.width + x);
      // The soft edges of the letters are no paper.
      if (!inside(x, y) || [q, q - 4, q + 4, q - row, q + row].some((n) => ink(px.data, n) > 0)) continue;
      const c = (px.data[q]! << 16) | (px.data[q + 1]! << 8) | px.data[q + 2]!;
      tally.set(c, (tally.get(c) ?? 0) + 1);
      seen.push(c);
    }
  }
  const [most] = [...tally].sort((a, b) => b[1] - a[1]);
  if (!most) return null;
  const rgb = (c: number): [number, number, number] => [c >> 16, (c >> 8) & 255, c & 255];
  const paper = rgb(most[0]);
  const same = seen.filter((c) => rgb(c).every((v, k) => Math.abs(v - paper[k]!) <= 3)).length;
  return most[1] > 0.4 * seen.length && same > 0.75 * seen.length ? paper : null;
}

/**
 * The borders of a table cell run close to its words, often in a colour of their own: a copy without them, or
 * null where there are none. A line is long, thin, and has nothing to do with the letters.
 */
function withoutRules(px: RgbaImage, area: Quad): RgbaImage | null {
  const xs = area.map((p) => p.x), ys = area.map((p) => p.y);
  const tall = Math.hypot(area[3].x - area[0].x, area[3].y - area[0].y);
  // Lines beside the words count too: whoever measures letters looks a little beyond them.
  const beyond = 0.7 * tall;
  const x0 = Math.max(0, Math.floor(Math.min(...xs) - beyond)), x1 = Math.min(px.width, Math.ceil(Math.max(...xs) + beyond));
  const y0 = Math.max(0, Math.floor(Math.min(...ys) - beyond)), y1 = Math.min(px.height, Math.ceil(Math.max(...ys) + beyond));
  const w = x1 - x0, h = y1 - y0;
  if (w < 8 || h < 8) return null;
  const light = new Uint8Array(w * h);
  const tally = new Uint32Array(256);
  for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i++) {
    const q = 4 * ((y + y0) * px.width + x + x0);
    tally[(light[i] = Math.round(0.3 * px.data[q]! + 0.59 * px.data[q + 1]! + 0.11 * px.data[q + 2]!))]!++;
  }
  const share = (part: number): number => {
    let v = 0;
    for (let n = 0; v < 255 && (n += tally[v]!) < part * w * h; ) v++;
    return v;
  };
  const paper = share(0.75), dark = paper - Math.max(20, 0.3 * (paper - share(0.02)));
  // Straight for longer than any stroke of a letter, along the row or down the column.
  const rules: number[] = [];
  const walk = (lines: number, length: number, least: number, at: (line: number, i: number) => number): void => {
    for (let line = 0; line < lines; line++) {
      for (let i = 0, from = -1; i <= length; i++) {
        if (i < length && light[at(line, i)]! < dark) from = from < 0 ? i : from;
        else if (from >= 0) {
          if (i - from >= least) for (let n = from; n < i; n++) rules.push(at(line, n));
          from = -1;
        }
      }
    }
  };
  walk(h, w, 1.6 * tall, (y, x) => y * w + x);
  walk(w, h, 1.35 * tall, (x, y) => y * w + x);
  if (rules.length === 0) return null;
  const colour = [0, 1, 2].map((k) => {
    const list: number[] = [];
    for (let i = 0; i < light.length; i += 3) if (Math.abs(light[i]! - paper) < 6) list.push(px.data[4 * ((((i - (i % w)) / w) + y0) * px.width + (i % w) + x0) + k]!);
    return list.sort((p, q) => p - q)[list.length >> 1] ?? paper;
  });
  const out: RgbaImage = { width: px.width, height: px.height, data: px.data.slice() };
  for (const j of rules) {
    const x = j % w, y = (j - x) / w;
    // With the soft edge of the line.
    for (let Y = Math.max(0, y - 2); Y <= Math.min(h - 1, y + 2); Y++) for (let X = Math.max(0, x - 2); X <= Math.min(w - 1, x + 2); X++) out.data.set(colour, 4 * ((Y + y0) * px.width + X + x0));
  }
  return out;
}

/** The style of printed words. Where a stamp or a pen lies over or beside black print, only the black is looked at. */
export function styleOf(page: RgbaImage, area: Quad, text: string): TextStyle | null {
  const xs = area.map((p) => p.x), ys = area.map((p) => p.y);
  const px = withoutRules(page, area) ?? page;
  const x0 = Math.max(0, Math.floor(Math.min(...xs))), x1 = Math.min(px.width, Math.ceil(Math.max(...xs)));
  const y0 = Math.max(0, Math.floor(Math.min(...ys))), y1 = Math.min(px.height, Math.ceil(Math.max(...ys)));
  const each = (visit: (q: number, top: number) => void): void => {
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) {
        const q = (y * px.width + x) * 4;
        visit(q, Math.max(px.data[q]!, px.data[q + 1]!, px.data[q + 2]!));
      }
    }
  };
  const sum = [0, 0, 0], black = [0, 0, 0];
  let dark = 0, neutral = 0;
  const light: number[][] = [[], [], []];
  each((q, top) => {
    const low = Math.min(px.data[q]!, px.data[q + 1]!, px.data[q + 2]!);
    if (top < 105) {
      const grey = top - low < 26;
      dark++;
      if (grey) neutral++;
      for (let k = 0; k < 3; k++) (sum[k]! += px.data[q + k]!), (black[k]! += grey ? px.data[q + k]! : 0);
    } else if (top - low < 40 && low > 150) for (let k = 0; k < 3; k++) light[k]!.push(px.data[q + k]!);
  });
  const plain = () => textStyle(px, area, { text });
  if (dark === 0 || light[0]!.length === 0) return plain();
  const paper = light.map((l) => l.sort((a, b) => a - b)[l.length >> 1]!) as [number, number, number];
  const color = (neutral > 0.4 * dark ? black.map((v) => v / neutral) : sum.map((v) => v / dark)) as [number, number, number];
  const ink = inkOf({ paper, color });
  const other = (q: number): boolean => Math.max(paper[0] - px.data[q]!, paper[1] - px.data[q + 1]!, paper[2] - px.data[q + 2]!) > 48 && ink(px.data, q) === 0;
  let colour = 0;
  each((q) => (colour += other(q) ? 1 : 0));
  if (colour < 0.1 * dark || dark < 0.12 * colour) return plain();
  const plainInk: RgbaImage = { width: px.width, height: px.height, data: px.data.slice() };
  for (let q = 0; q < plainInk.data.length; q += 4) if (other(q)) plainInk.data.set(paper, q);
  const style = textStyle(plainInk, area, { text });
  return style && neutral > 0.4 * dark ? { ...style, color } : style;
}
