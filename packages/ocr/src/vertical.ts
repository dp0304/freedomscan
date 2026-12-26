/**
 * Vertical writing. Columns are read turned by 90°, which works well for characters but loses most
 * punctuation and the small kana. Every character of vertical type fills one square, so what is
 * missing shows as a gap of one or more squares; each of them is read again, upright.
 */
import { sliceQuad } from "./geometry.ts";
import type { RgbaImage, TextQuad } from "./types.ts";

export interface Column {
  text: string;
  spans: number[];
  scores: number[];
}

export interface Gap {
  /** Index of the character in front of it; −1 above the first one. */
  after: number;
  /** Beyond the ends of what was found: only marks can be there. */
  outside: boolean;
  /** Middle and height of the square, fractions of the column. */
  middle: number;
  pitch: number;
}

const HAN_OR_KANA = /[\u3041-\u30ff\u3400-\u9fff\uf900-\ufaff]/;

/** Squares without a reading. Only for columns of Chinese or Japanese text that keep a steady pitch. */
export function gapsIn({ text, spans }: Column): Gap[] {
  const chars = Array.from(text);
  if (chars.length < 5 || chars.filter((c) => HAN_OR_KANA.test(c)).length < 0.8 * chars.length) return [];
  const at = chars.map((_, i) => (spans[2 * i]! + spans[2 * i + 1]!) / 2);
  const steps = at.slice(1).map((v, i) => v - at[i]!);
  const pitch = steps.slice().sort((a, b) => a - b)[steps.length >> 1]!;
  if (pitch <= 0) return [];
  const out: Gap[] = [{ after: -1, middle: at[0]! - pitch, pitch, outside: true }];
  chars.forEach((_, i) => {
    const last = i === chars.length - 1;
    const room = (last ? 1 + 0.5 * pitch : at[i + 1]!) - at[i]!;
    const missing = Math.min(3, Math.round(room / pitch) - 1) + (last ? 1 : 0);
    const step = last ? pitch : room / (missing + 1);
    for (let k = 1; k <= missing; k++) {
      const middle = at[i]! + k * step;
      if (middle < 1 || k === missing) out.push({ after: i, middle, pitch, outside: middle >= 1 });
    }
  });
  return out;
}

/** `reach` 0.5 is the square itself. */
export const gapQuad = (column: TextQuad, g: Gap, reach = 0.55): TextQuad => sliceQuad(column, g.middle - reach * g.pitch, g.middle + reach * g.pitch, true);

/** What is printed in a square: extent of the ink (fractions of the square) and its shape. */
export interface Ink {
  w: number;
  h: number;
  /** Share of the extent that is ink. */
  share: number;
  /** Closed around an empty middle. */
  ring: boolean;
  /** The side with more ink: where the short stroke of a corner bracket is. */
  heavy: "left" | "right";
}

const GRID = 40;
/** The picture of a square is taken with some of its neighbours, to tell their strokes from its own. */
const REACH = 0.7;

export function inkIn(img: RgbaImage, scale: number, column: TextQuad, gap: Gap): Ink | null {
  const q = gapQuad(column, gap, REACH);
  const v = new Float32Array(GRID * GRID);
  for (let r = 0; r < GRID; r++) {
    for (let c = 0; c < GRID; c++) {
      const [u, w] = [(c + 0.5) / GRID, (r + 0.5) / GRID];
      const x = ((q[0].x * (1 - u) + q[1].x * u) * (1 - w) + (q[3].x * (1 - u) + q[2].x * u) * w) * scale;
      const y = ((q[0].y * (1 - u) + q[1].y * u) * (1 - w) + (q[3].y * (1 - u) + q[2].y * u) * w) * scale;
      const at = (Math.min(img.height - 1, Math.max(0, Math.floor(y))) * img.width + Math.min(img.width - 1, Math.max(0, Math.floor(x)))) * 4;
      v[r * GRID + c] = 0.3 * img.data[at]! + 0.59 * img.data[at + 1]! + 0.11 * img.data[at + 2]!;
    }
  }
  const sorted = Float32Array.from(v).sort();
  const paper = sorted[Math.floor(0.8 * sorted.length)]!;
  const dark = sorted[Math.floor(0.004 * sorted.length)]!;
  if (paper - dark < 50) return null;
  // The thin line of a small circle is grey.
  const own = markOnly(v, paper - 0.4 * (paper - dark));
  if (own.length < 4) return null;
  const cs = own.map((k) => k % GRID);
  const rs = own.map((k) => Math.floor(k / GRID));
  const [x0, x1, y0, y1] = [Math.min(...cs), Math.max(...cs), Math.min(...rs), Math.max(...rs)];
  const inked = new Set(own);
  const [mx, my] = [(x0 + x1) >> 1, (y0 + y1) >> 1];
  const toward = (dx: number, dy: number): boolean => {
    for (let c = mx, r = my; c >= x0 && c <= x1 && r >= y0 && r <= y1; c += dx, r += dy) if (inked.has(r * GRID + c)) return true;
    return false;
  };
  const side = Math.max(1, (x1 - x0 + 1) >> 2);
  return {
    w: (x1 - x0 + 1) / GRID,
    h: ((y1 - y0 + 1) / GRID) * 2 * REACH,
    share: own.length / ((x1 - x0 + 1) * (y1 - y0 + 1)),
    ring: !inked.has(my * GRID + mx) && toward(1, 0) && toward(-1, 0) && toward(0, 1) && toward(0, -1),
    heavy: cs.filter((c) => c < x0 + side).length > cs.filter((c) => c > x1 - side).length ? "left" : "right",
  };
}

/** Dark points of the square itself: what runs out of the picture or lies beside the square is a neighbour's. */
function markOnly(v: Float32Array, limit: number): number[] {
  const seen = new Uint8Array(v.length);
  const parts: number[][] = [];
  const beside = GRID * (0.5 - 0.5 / (2 * REACH));
  for (let k = 0; k < v.length; k++) {
    if (seen[k] || v[k]! >= limit) continue;
    const points = [k];
    seen[k] = 1;
    let cut = false;
    let rows = 0;
    for (let n = 0; n < points.length; n++) {
      const [r, c] = [Math.floor(points[n]! / GRID), points[n]! % GRID];
      rows += r;
      if (r === 0 || r === GRID - 1) cut = true;
      for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) {
        const [y, x] = [r + dr, c + dc];
        const m = y * GRID + x;
        if (y < 0 || x < 0 || y >= GRID || x >= GRID || seen[m] || v[m]! >= limit) continue;
        seen[m] = 1;
        points.push(m);
      }
    }
    const middle = rows / points.length;
    if (!cut && middle >= beside && middle <= GRID - beside) parts.push(points);
  }
  const most = Math.max(0, ...parts.map((p) => p.length));
  return parts.filter((p) => p.length >= Math.max(3, 0.15 * most)).flat();
}

const SMALL: Record<string, string> = { つ: "っ", う: "っ", や: "ゃ", ゆ: "ゅ", よ: "ょ", ツ: "ッ", ヤ: "ャ", ユ: "ュ", ヨ: "ョ" };
const SMALL_KANA = /^[っゃゅょッャュョ]$/;
const PLAIN: Record<string, string> = { "？": "？", "?": "？", "！": "！", "!": "！", "…": "…", "⋯": "…", "—": "—", "|": "—", "｜": "—" };

const CORNER = /^[」「『』7¬\]\[LTl┐└ㄱㄴ﹁﹂]$/;

/** The character of a square from its upright reading and its shape; empty when nothing is printed there. */
export function gapCharacter(read: { text: string; confidence: number }, ink: Ink | null, gap: Pick<Gap, "after" | "outside">, japanese: boolean): string {
  if (!ink) return "";
  const t = read.text.trim();
  const { w, h } = ink;
  if (!gap.outside && (SMALL_KANA.test(t) || SMALL[t]) && w < 0.8 && h < 0.8) return SMALL[t] ?? t;
  // ﹁ ends in a short stroke down at the right, ﹂ starts with one at the left.
  const corner = !ink.ring && ((ink.share < 0.4 && Math.max(w, h) > 0.4 && (!t || CORNER.test(t))) || (ink.share < 0.5 && w > 0.42 && w < 0.85 && w > 1.2 * h && h > 0.15));
  if (gap.outside && gap.after < 0) return corner || (CORNER.test(t) && read.confidence > 0.5) ? "「" : "";
  if (corner) return gap.outside || ink.heavy === "left" ? "」" : "「";
  // Two dots, one above the other or side by side.
  if (!gap.outside && /^[:：]$/.test(t) && Math.max(w / h, h / w) > 1.8) return "：";
  if (w < 0.55 && h < 0.55) {
    if (/[。oO0°Q○]/.test(t) || (ink.ring && w / h > 0.65 && w / h < 1.5)) return "。";
    if (t === "、" || t === "，") return t;
    return japanese ? "、" : "，";
  }
  if (PLAIN[t]) return PLAIN[t]!;
  return !gap.outside && /^.$/u.test(t) && read.confidence > 0.6 && HAN_OR_KANA.test(t) ? t : "";
}

/** The column with characters put into its gaps. */
export function fillColumn<C extends Column>(c: C, gaps: readonly Gap[], found: readonly { char: string; score: number }[]): C {
  const chars = Array.from(c.text);
  const text: string[] = [];
  const spans: number[] = [];
  const scores: number[] = [];
  const insert = (after: number) =>
    gaps.forEach((g, k) => {
      const f = found[k]!;
      if (g.after !== after || !f.char) return;
      text.push(f.char);
      spans.push(g.middle - 0.5 * g.pitch, g.middle + 0.5 * g.pitch);
      scores.push(f.score);
    });
  insert(-1);
  chars.forEach((ch, i) => {
    text.push(ch);
    spans.push(c.spans[2 * i]!, c.spans[2 * i + 1]!);
    scores.push(c.scores[i]!);
    insert(i);
  });
  return { ...c, text: text.join(""), spans, scores };
}
