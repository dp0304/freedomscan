/**
 * Rules: the long thin straight lines of forms, tables and ruled paper. Unlike "long runs of ink"
 * they are traced: strip by strip, each with its own position (a scan is never perfectly square, a
 * photographed page is slightly curved), through noise, through text that touches them, and — where
 * something covers the page — across the gap to where they come out again.
 */
import { clamp } from "./util.ts";

export interface Rule {
  /** Runs along x (else along y). "Along" and "across" below are x and y, or y and x. */
  horizontal: boolean;
  /** First and last pixel along the line. */
  from: number;
  to: number;
  /** Centre across the line, at the middle of strip k: along = first + k · step. */
  first: number;
  step: number;
  centre: Float32Array;
  /** Thickness in pixels (median). */
  thick: number;
  /** Darkness at its centre, where nothing touches it (median). */
  dark: number;
}

/** Centre of a rule (across) at position t along it. */
export function ruleAt(r: Rule, t: number): number {
  const u = clamp((t - r.first) / r.step, 0, r.centre.length - 1);
  const k = Math.min(r.centre.length - 1, Math.floor(u));
  const next = Math.min(r.centre.length - 1, k + 1);
  if (r.centre.length < 2) return r.centre[0];
  // beyond the ends: straight on
  if (t < r.first) return r.centre[0] + ((r.centre[1] - r.centre[0]) * (t - r.first)) / r.step;
  const last = r.first + (r.centre.length - 1) * r.step;
  if (t > last) return r.centre[r.centre.length - 1] + ((r.centre[r.centre.length - 1] - r.centre[r.centre.length - 2]) * (t - last)) / r.step;
  return r.centre[k] + (r.centre[next] - r.centre[k]) * (u - k);
}

export interface RuleOptions {
  /** Darkness from which a pixel counts as ink. */
  level: number;
  /** Length of the strips the lines are traced in (see `ruleStrip`). */
  strip: number;
  /** Thickest line. */
  maxThick: number;
  /** 1 where something may cover the page: a line may be hidden there … */
  veil?: Uint8Array;
  /** … and what is seen there says nothing about the page itself (a hole, not ink on paper). */
  blind?: boolean;
  /** Look only for those that run this way. */
  only?: "horizontal" | "vertical";
}

/** Strip length for a page of this size: ≈ 3.5 mm on A4, so three strips are no stroke of a letter. */
export const ruleStrip = (pageSide: number): number => clamp(Math.round(pageSide / 85), 12, 48);

/** Rows and columns swapped, block by block (kind to the cache). */
export function transposed(src: Uint8Array, w: number, h: number): Uint8Array {
  const out = new Uint8Array(w * h);
  const B = 32;
  for (let y0 = 0; y0 < h; y0 += B) {
    const y1 = Math.min(h, y0 + B);
    for (let x0 = 0; x0 < w; x0 += B) {
      const x1 = Math.min(w, x0 + B);
      for (let y = y0; y < y1; y++) for (let x = x0, i = y * w + x0, o = x0 * h + y; x < x1; x++, i++, o += h) out[o] = src[i];
    }
  }
  return out;
}

/** All rules of a darkness plane (0 = paper), horizontal and vertical ones. */
export function findRules(dark: Uint8Array, w: number, h: number, o: RuleOptions): Rule[] {
  const across = o.only === "vertical" ? [] : trace(dark, w, h, o, true);
  if (o.only === "horizontal") return across;
  return across.concat(trace(transposed(dark, w, h), h, w, { ...o, veil: o.veil && transposed(o.veil, w, h) }, false));
}

/**
 * Short dividers: straight strokes that run exactly from one rule to the next, like the cell borders
 * within one row of a form. Too short to be told from a letter by themselves, but no letter fills
 * the row from line to line.
 */
export function findDividers(dark: Uint8Array, w: number, h: number, rules: readonly Rule[], o: RuleOptions): Rule[] {
  const out: Rule[] = [];
  for (const horizontal of [false, true]) {
    const between = rules.filter((r) => r.horizontal !== horizontal);
    if (between.length < 2) continue;
    const breadth = horizontal ? h : w;
    const along = horizontal ? 1 : w;
    const across = horizontal ? w : 1;
    const known = rules.filter((r) => r.horizontal === horizontal);
    /** Ink at (c ± 1, t)? */
    const on = (c: number, t: number): boolean => {
      const i = c * across + t * along;
      return dark[i] >= o.level || dark[i - across] >= o.level || dark[i + across] >= o.level;
    };
    interface Open {
      a: number;
      b: number;
      from: number;
      to: number;
      /** Half the thickness of the rules at its ends. */
      end: number;
    }
    let open: Open[] = [];
    const close = (g: Open): void => {
      const thick = g.to - g.from - 1; // (columns next to it count, too)
      const mid = (g.from + g.to) / 2;
      if (thick < 1 || thick > o.maxThick || known.some((r) => Math.abs(ruleAt(r, (g.a + g.b) / 2) - mid) < o.maxThick && g.a >= r.from - o.strip && g.b <= r.to + o.strip)) return;
      // its centre near both ends, and how dark it is
      const third = Math.max(1, Math.round((g.b - g.a) / 3));
      const hist = new Uint32Array(256);
      const centre = [0, 1].map((k) => {
        let sum = 0;
        let n = 0;
        for (let t = k ? g.b - third : g.a; t < (k ? g.b : g.a + third); t++) {
          let most = 0;
          for (let c = Math.max(0, g.from - 1); c <= Math.min(breadth - 1, g.to + 1); c++) {
            const d = dark[c * across + t * along];
            if (d > most) most = d;
            if (d < o.level) continue;
            sum += d * c;
            n += d;
          }
          hist[most]++;
        }
        return n ? sum / n : mid;
      });
      let tone = 0;
      for (let acc = hist[0]; acc < third && tone < 255; ) acc += hist[++tone];
      // (on to the middle of the rules it hangs between, so that no gap is left)
      out.push({ horizontal, from: g.a - g.end, to: g.b - 1 + g.end, first: g.a + third / 2, step: g.b - g.a - third, centre: Float32Array.from(centre), thick, dark: tone });
    };
    for (let c = 1; c < breadth - 1; c++) {
      const crossed = between.filter((r) => c >= r.from - 2 && c <= r.to + 2).map((r) => ({ at: ruleAt(r, c), half: r.thick / 2 + 1 })).sort((p, q) => p.at - q.at);
      const next: Open[] = [];
      for (let k = 0; k + 1 < crossed.length; k++) {
        const a = Math.ceil(crossed[k].at + crossed[k].half);
        const b = Math.floor(crossed[k + 1].at - crossed[k + 1].half);
        const gap = b - a;
        if (gap < 12 || a < 0 || b > (horizontal ? w : h)) continue;
        // a few looks first: nearly every column fails here
        if (!on(c, a + (gap >> 1)) || !on(c, a + (gap >> 2)) || !on(c, b - (gap >> 2)) || !on(c, a + 1) || !on(c, b - 2)) continue;
        let n = 0;
        for (let t = a; t < b; t++) if (on(c, t)) n++;
        if (n < 0.95 * gap) continue;
        const g = open.find((q) => q.to === c - 1 && Math.abs(q.a - a) <= 2 && Math.abs(q.b - b) <= 2);
        if (g) {
          g.to = c;
          next.push(g);
        } else next.push({ a, b, from: c, to: c, end: Math.ceil(Math.min(crossed[k].half, crossed[k + 1].half)) });
      }
      for (const g of open) if (!next.includes(g)) close(g);
      open = next;
    }
    open.forEach(close);
  }
  return out;
}

interface Piece {
  strip: number;
  y: number;
  thick: number;
}

function trace(dark: Uint8Array, w: number, h: number, o: RuleOptions, horizontal: boolean): Rule[] {
  const S = o.strip;
  const strips = Math.floor(w / S);
  if (strips < 3 || h < 5) return [];
  const { level, veil } = o;
  // per row and strip: columns with ink in this row, with ink in this row or a neighbour, veiled
  const ink = new Uint8Array(w * h);
  for (let i = 0; i < ink.length; i++) ink[i] = (level - 1 - dark[i]) >>> 31;
  const here = new Uint8Array(strips * h);
  const near = new Uint8Array(strips * h);
  const hidden = veil ? new Uint8Array(strips * h) : null;
  for (let y = 0; y < h; y++) {
    const c = y * w;
    const u = y > 0 ? c - w : c;
    const d = y + 1 < h ? c + w : c;
    for (let s = 0, x = 0; s < strips; s++) {
      let a = 0;
      let b = 0;
      let v = 0;
      for (const e = x + S; x < e; x++) {
        a += ink[c + x];
        b += ink[u + x] | ink[c + x] | ink[d + x];
      }
      if (veil && hidden) {
        for (let k = x - S; k < x; k++) v += veil[c + k] ? 1 : 0;
        hidden[y * strips + s] = v;
      }
      here[y * strips + s] = a;
      near[y * strips + s] = b;
    }
  }
  // pieces: thin bands of rows with ink in nearly every column of a strip, and lighter around
  const FULL = 0.88;
  const blind = hidden !== null && o.blind === true;
  const isFull = (k: number): boolean => {
    const seen = blind ? S - hidden![k] : S; // (columns in a hole do not count)
    return seen >= 0.4 * S && near[k] >= FULL * seen;
  };
  const pieces: Piece[][] = Array.from({ length: strips }, () => []);
  for (let s = 0; s < strips; s++) {
    for (let y = 0; y < h; y++) {
      if (!isFull(y * strips + s)) continue;
      const a = y;
      while (y + 1 < h && isFull((y + 1) * strips + s)) y++;
      const thick = y - a - 1; // (the neighbours' rows count, too)
      if (thick > o.maxThick) continue;
      const above = a >= 2 ? near[(a - 2) * strips + s] : 0;
      const below = y + 2 < h ? near[(y + 2) * strips + s] : 0;
      if (Math.min(above, below) > 0.7 * S) continue;
      let sum = 0;
      let m = 0;
      for (let j = a; j <= y; j++) {
        const c = here[j * strips + s];
        sum += c * j;
        m += c;
      }
      if (m > 0) pieces[s].push({ strip: s, y: sum / m, thick: Math.max(1, m / (blind ? S - hidden![a * strips + s] : S)) });
    }
  }
  // how much of strip s shows paper where a line should be (row y ± 1)
  const bare = (s: number, y: number): number => {
    const r = Math.round(y);
    if (r < 0 || r >= h) return 1;
    return 1 - near[r * strips + s] / S;
  };
  const veiled = (s: number, y: number): boolean => hidden !== null && hidden[clamp(Math.round(y), 0, h - 1) * strips + s] >= 0.1 * S;

  const used = new Set<Piece>();
  const rules: Rule[] = [];
  for (let s0 = 0; s0 < strips; s0++) {
    for (const start of pieces[s0]) {
      if (used.has(start)) continue;
      const chain = [start];
      let slope = 0;
      for (let s = s0 + 1; s < strips; s++) {
        const last = chain[chain.length - 1];
        const gap = s - last.strip;
        const y = last.y + slope * gap;
        const reach = 1.1 + 0.03 * S * Math.min(3, gap) * (chain.length > 2 ? 0.5 : 1);
        let best: Piece | null = null;
        for (const p of pieces[s]) {
          if (used.has(p) || Math.abs(p.y - y) > reach) continue;
          if (Math.abs(p.thick - last.thick) > Math.max(1.6, 0.7 * last.thick)) continue;
          if (!best || Math.abs(p.y - y) < Math.abs(best.y - y)) best = p;
        }
        if (best) {
          chain.push(best);
          // slope over the last (up to) six strips
          const from = chain[Math.max(0, chain.length - 7)];
          slope = clamp((best.y - from.y) / (best.strip - from.strip), -0.05 * S, 0.05 * S);
          continue;
        }
        // a strip without the line: one may fail (noise), a hidden stretch may be long
        if (veiled(s, y) && (o.blind || bare(s, y) < 0.3)) continue;
        if (gap > 1 && !veiled(s - 1, y)) break;
        if (gap > 1 || bare(s, y) > 0.5) break;
      }
      if (chain.length < 3) continue;
      const rule = toRule(chain, S, w, ink, h, horizontal, o.blind ? veil : undefined);
      if (!isBare(rule, dark, ink, w, h)) continue;
      for (const p of chain) used.add(p);
      rules.push(rule);
    }
  }
  return rules;
}

/**
 * A line, not a row of dense text: in a good part of its columns there is nothing but the line
 * (paper just above and below it). Those columns also tell how dark it is.
 */
function isBare(r: Rule, dark: Uint8Array, ink: Uint8Array, w: number, h: number): boolean {
  const d = Math.ceil(r.thick / 2 + 2);
  let bare = 0;
  let seen = 0;
  const hist = new Uint32Array(256);
  for (let t = r.from; t <= r.to; t++) {
    const y = Math.round(ruleAt(r, t));
    if (y - d - 1 < 0 || y + d + 1 >= h) continue;
    const i = y * w + t;
    if (!(ink[i] | ink[i - w] | ink[i + w])) continue; // hidden or missing here
    seen++;
    if (ink[i - d * w] | ink[i - (d + 1) * w] | ink[i + d * w] | ink[i + (d + 1) * w]) continue;
    bare++;
    hist[Math.max(dark[i], dark[i - w], dark[i + w])]++;
  }
  for (let acc = hist[0]; acc < bare / 2 && r.dark < 255; ) acc += hist[++r.dark];
  return bare >= 0.4 * seen;
}

function toRule(chain: Piece[], S: number, w: number, ink: Uint8Array, h: number, horizontal: boolean, hole: Uint8Array | undefined): Rule {
  const s0 = chain[0].strip;
  const n = chain[chain.length - 1].strip - s0 + 1;
  const centre = new Float32Array(n);
  for (let k = 0; k < chain.length; k++) {
    const p = chain[k];
    const q = chain[Math.min(chain.length - 1, k + 1)];
    for (let s = p.strip; s <= q.strip; s++) centre[s - s0] = q.strip > p.strip ? p.y + ((q.y - p.y) * (s - p.strip)) / (q.strip - p.strip) : p.y;
  }
  const thicks = chain.map((p) => p.thick).sort((a, b) => a - b);
  const rule: Rule = { horizontal, from: s0 * S, to: (s0 + n) * S - 1, first: (s0 + 0.5) * S - 0.5, step: S, centre, thick: thicks[thicks.length >> 1], dark: 0 };
  // the ends, to the pixel
  const on = (x: number): boolean => {
    const y = Math.round(ruleAt(rule, x));
    if (y < 1 || y >= h - 1) return false;
    const i = y * w + x;
    return (ink[i] | ink[i - w] | ink[i + w]) === 1 && !hole?.[i];
  };
  let miss = 0;
  for (let x = rule.from - 1; x >= 0 && miss < 3; x--) {
    if (on(x)) {
      rule.from = x;
      miss = 0;
    } else miss++;
  }
  miss = 0;
  for (let x = rule.to + 1; x < w && miss < 3; x++) {
    if (on(x)) {
      rule.to = x;
      miss = 0;
    } else miss++;
  }
  return rule;
}
