/**
 * Lines that run from right to left. The Arabic reader gives letters as they stand on the paper, from left to right,
 * and loses most of what is not Arabic between them: numbers, Latin words, full stops, brackets. Their ink shows where
 * they are; they are read again by themselves, and then the line is put in the order it is read in.
 */
import { dist, sliceQuad } from "../geometry.ts";
import type { Decoded, Pyramid } from "../recognize.ts";
import type { TextQuad } from "../types.ts";
import { HEIGHT, strip, type Strip } from "./guess.ts";
import { OWN } from "./letters-of.ts";

/** Something between Arabic letters, by its ink: a part of the line, fractions of its length from the left. */
export interface Stranger {
  from: number;
  to: number;
  /** Known by its shape: a full stop needs no reader. */
  mark?: string;
}

const LETTER = OWN.arab;
/** What the Arabic reader reads well between its letters. */
const OWN_MARK = /[،؛؟«»]/;
const known = (c: string): boolean => LETTER.test(c) || OWN_MARK.test(c);
const EASTERN = /[\u0660-\u0669\u06f0-\u06f9]/;
const DIGIT = /[0-9\u0660-\u0669\u06f0-\u06f9]/;
const LATIN = /[A-Za-z\u00c0-\u024f]/;

/** Darker than this is ink. */
const INK = 0.4;
/** Blank between two words, in heights of the line; between two letters it is less. */
const BLANK = 0.12;

/** Never cut lower than this share of the line: a dash alone would fill the whole strip. */
const LEAST = 0.5;

/**
 * Lines cut down to the height of their ink, for the Arabic reader. It has one place for a letter in every sixth part
 * of a line's height, and some words have more letters than that ("الثلاثاء" in a table was read as "الااء"). Without the
 * paper above and below, the letters come out larger and none is lost. `scale`: from the lines to the picture.
 */
export function cutClose(page: Pyramid, lines: readonly TextQuad[], scale: number): TextQuad[] {
  return lines.map((q) => {
    const { data, width, used } = strip(page, q.map((p) => ({ x: p.x * scale, y: p.y * scale })) as TextQuad, Infinity);
    const rows = Array.from({ length: HEIGHT }, (_, y) => y).filter((y) => data.subarray(y * width, y * width + used).some((v) => v > INK));
    if (!rows.length) return q;
    const [top, bottom] = [rows[0]! / HEIGHT, (rows[rows.length - 1]! + 1) / HEIGHT];
    const high = Math.max(LEAST, bottom - top);
    const from = Math.max(0, Math.min(1 - high, (top + bottom - high) / 2));
    return sliceQuad(q, from, from + high, true);
  });
}

interface Blob {
  /** First and last column, first and last row, px of the strip. */
  x0: number;
  x1: number;
  y0: number;
  y1: number;
  /** Rows with ink come in so many pieces, the highest of them this high. */
  parts: number;
  most: number;
  letter: boolean;
}

/** Ink without a blank column in it. */
function blobsIn({ data, width, used }: Strip): Blob[] {
  const dark = (x: number, y: number): boolean => data[y * width + x]! > INK;
  const out: Blob[] = [];
  let from = -1;
  for (let x = 0; x <= used; x++) {
    let ink = false;
    if (x < used) for (let y = 1; y < HEIGHT - 1 && !ink; y++) ink = dark(x, y);
    if (ink && from < 0) from = x;
    if (ink || from < 0) continue;
    const rows: number[] = [];
    let points = 0;
    for (let y = 1; y < HEIGHT - 1; y++) {
      let n = 0;
      for (let c = from; c < x; c++) if (dark(c, y)) n++;
      if (n) rows.push(y);
      points += n;
    }
    if (points >= 4) {
      const cuts = rows.flatMap((y, i) => (i && y - rows[i - 1]! > 2 ? [i] : []));
      const parts = [0, ...cuts].map((a, k) => rows[(cuts[k] ?? rows.length) - 1]! - rows[a]! + 1);
      out.push({ x0: from, x1: x - 1, y0: rows[0]!, y1: rows[rows.length - 1]!, parts: parts.length, most: Math.max(...parts), letter: false });
    }
    from = -1;
  }
  return out;
}

/**
 * How far points go on beyond an end of a line, as a fraction of its length. The text finder overlooks noughts in a row
 * ("٥٠٠٠٠٠٠٠" ends after the first), and in eastern digits they are no more than that.
 */
export function pointsBeyond(page: Pyramid, q: TextQuad, scale: number, right: boolean): number {
  const high = dist(q[0], q[3]) / Math.max(1, dist(q[0], q[1]));
  let end = 0;
  for (let more = true; more && end < 8 * HEIGHT; ) {
    more = false;
    // One height of what is known already, and two of what comes.
    const [from, to] = [(end / HEIGHT - 1) * high, (end / HEIGHT + 2) * high];
    const part = right ? sliceQuad(q, 1 + from, 1 + to) : sliceQuad(q, -to, -from);
    const line = strip(page, part.map((p) => ({ x: p.x * scale, y: p.y * scale })) as TextQuad, Infinity);
    const blobs = blobsIn(line);
    let reached = 0;
    for (const b of right ? blobs : blobs.reverse()) {
      const [near, far] = right ? [b.x0, b.x1 + 1] : [line.used - 1 - b.x1, line.used - b.x0];
      if (near >= HEIGHT) {
        if (near - reached > 0.7 * HEIGHT || far - near > 0.3 * HEIGHT || b.y1 - b.y0 > 0.35 * HEIGHT) break;
        more = true;
      }
      reached = far;
    }
    end += Math.max(0, reached - HEIGHT);
  }
  return end ? (end / HEIGHT + 0.1) * high : 0;
}

/** Marks that no reader knows without a word beside them. */
function markOf(b: Blob): string | undefined {
  const [w, h, middle] = [b.x1 - b.x0 + 1, b.y1 - b.y0 + 1, (b.y0 + b.y1) / 2 / HEIGHT];
  if (b.parts === 1 && w <= 0.2 * HEIGHT && h <= 0.22 * HEIGHT && middle > 0.52) return ".";
  if (b.parts === 2 && w <= 0.2 * HEIGHT && h <= 0.6 * HEIGHT && b.most <= 0.2 * HEIGHT) return ":";
  if (b.parts === 1 && h <= 0.12 * HEIGHT && w >= 2 * h && w <= 0.6 * HEIGHT) return "-";
  if (b.parts === 1 && w <= 0.4 * HEIGHT && Math.abs(w - h) <= 2 && middle > 0.3) return "•";
  return undefined;
}

const middles = (r: Decoded, columns: number): number[] => Array.from(r.text, (_, i) => ((r.spans[2 * i]! + r.spans[2 * i + 1]!) / 2) * columns);

/** The ink of a line, and which of it belongs to the letters that were read, and to their marks if `own` knows those. */
function inkOf(read: Decoded, line: Strip, own: (c: string) => boolean): Blob[] {
  const blobs = blobsIn(line);
  // Full stops and colons are never part of a letter: its own dots are above or below it.
  const bodies = blobs.filter((b) => !/[.:]/.test(markOf(b) ?? ""));
  const at = middles(read, line.used);
  Array.from(read.text).forEach((c, i) => {
    if (!own(c)) return;
    const away = (b: Blob): number => Math.max(0, b.x0 - at[i]!, at[i]! - b.x1);
    const nearest = (list: readonly Blob[]): Blob | undefined => list.reduce<Blob | undefined>((a, b) => (!a || away(b) < away(a) ? b : a), undefined);
    // A comma is a small thing between two big ones, and its place is not exact: the digit beside it must not pass for it.
    const small = /[،؛]/.test(c) ? blobs.filter((b) => away(b) < 0.4 * HEIGHT && b.y1 - b.y0 < 0.36 * HEIGHT && b.x1 - b.x0 < 0.3 * HEIGHT) : [];
    const body = nearest(small) ?? nearest(bodies);
    if (body) body.letter = true;
  });
  // A letter that came apart in the picture has its other half close by. (Beside a comma stands a number of its own.)
  const whole = Array.from(read.text).flatMap((c, i) => (LETTER.test(c) ? [at[i]!] : []));
  for (const b of bodies) if (whole.some((x) => Math.abs(x - (b.x0 + b.x1) / 2) < 0.2 * HEIGHT)) b.letter = true;
  // A narrow "letter" in the middle of a Latin word is one of its own: "l" looks like an alef.
  const close = (a: Blob | undefined, b: Blob | undefined): boolean => a !== undefined && b !== undefined && b.x0 - a.x1 <= BLANK * HEIGHT;
  for (let i = 1; i < blobs.length; i++) {
    if (!blobs[i]!.letter || blobs[i - 1]!.letter) continue;
    let end = i;
    while (blobs[end + 1]?.letter && close(blobs[end], blobs[end + 1])) end++;
    const [first, last] = [blobs[i]!, blobs[end]!];
    if (last.x1 - first.x0 < 0.5 * HEIGHT && close(blobs[i - 1], first) && close(last, blobs[end + 1]) && !blobs[end + 1]!.letter) for (let k = i; k <= end; k++) blobs[k]!.letter = false;
    i = end;
  }
  return blobs;
}

/** Digits stand no further apart than this, in heights of the line. */
const TOGETHER = 0.22;

/** Where there is ink and no letter: a number, if it is one, with its commas and its noughts, which look like full stops. */
export function stretchesIn(read: Decoded, line: Strip): Stranger[] {
  const blobs = inkOf(read, line, (c) => LETTER.test(c));
  const beside = (i: number): Blob[] => [blobs[i - 1], blobs[i + 1]].filter((o) => o !== undefined && Math.max(o.x0 - blobs[i]!.x1, blobs[i]!.x0 - o.x1) <= TOGETHER * HEIGHT) as Blob[];
  // "١" in a number was taken for an alef, "٥" for a heh: a letter by itself, close to what is none.
  const alone = blobs.map((b, i) => b.letter && b.x1 - b.x0 < 0.5 * HEIGHT && beside(i).length > 0 && beside(i).every((o) => !o.letter));
  const out: Stranger[] = [];
  for (let i = 0; i < blobs.length; i++) {
    const free = (k: number): boolean => k < blobs.length && (!blobs[k]!.letter || alone[k]!);
    if (!free(i)) continue;
    let end = i;
    while (free(end + 1)) end++;
    // A full stop is no number (nor is a nought by itself), and a stroke that touches a word is an alef the reader has lost.
    const point = i === end && blobs[i]!.y1 - blobs[i]!.y0 < 0.25 * HEIGHT;
    const stroke = i === end && blobs[i]!.x1 - blobs[i]!.x0 < 0.3 * HEIGHT && beside(i).some((o) => o.letter);
    if (!point && !stroke && blobs.slice(i, end + 1).some((b) => !/[.:-]/.test(markOf(b) ?? ""))) out.push({ from: blobs[i]!.x0 / line.used, to: (blobs[end]!.x1 + 1) / line.used });
    i = end;
  }
  return out;
}

/** What stands in a line besides Arabic letters, and besides what is `taken` already. */
export function strangersIn(read: Decoded, line: Strip, taken: readonly Stranger[] = []): Stranger[] {
  const blobs = inkOf(read, line, known);
  for (const b of blobs) if (taken.some((t) => (b.x0 + b.x1) / 2 >= t.from * line.used && (b.x0 + b.x1) / 2 <= t.to * line.used)) b.letter = true;
  const out: Stranger[] = [];
  for (let i = 0; i < blobs.length; i++) {
    if (blobs[i]!.letter) continue;
    let end = i;
    while (end + 1 < blobs.length && !blobs[end + 1]!.letter) end++;
    const own = blobs.slice(i, end + 1);
    const put = (list: readonly Blob[], mark?: string): void => {
      if (list.length) out.push({ from: list[0]!.x0 / line.used, to: (list[list.length - 1]!.x1 + 1) / line.used, ...(mark ? { mark } : {}) });
    };
    // Full stops and colons at its ends belong to the sentence. (On a bent line a full stop stands higher; a bullet is the first thing on its line.)
    const marks = own.map((b) => {
      const mark = markOf(b);
      return mark === "•" && b !== blobs[blobs.length - 1] && b.y1 - b.y0 < 0.22 * HEIGHT ? "." : mark;
    });
    let a = 0;
    let b = own.length;
    while (a < b && marks[a]) put([own[a]!], marks[a++]);
    const behind: [Blob, string][] = [];
    while (b > a && marks[b - 1]) behind.unshift([own[--b]!, marks[b]!]);
    put(own.slice(a, b));
    for (const [blob, mark] of behind) put([blob], mark);
    i = end;
  }
  return out;
}

/** What two readers make of the same stranger: the base one knows Latin letters and numbers, the Arabic one the eastern digits. */
export function better(base: Decoded, arabic: Decoded): Decoded | null {
  const eastern = Array.from(arabic.text).filter((c) => EASTERN.test(c)).length;
  const plain = /^[\x20-\x7e]+$/.test(base.text) && base.confidence >= 0.9;
  if (arabic.confidence >= 0.6 && (eastern > 1 || (eastern && !plain))) return arabic;
  if (base.text && base.confidence >= 0.55) return base;
  return arabic.text && arabic.confidence >= 0.7 ? arabic : null;
}

/** The line with its strangers, still from left to right. */
export function withStrangers(read: Decoded, line: Strip, strangers: readonly (Stranger & { read?: Decoded | null })[]): Decoded {
  if (!strangers.length) return read;
  const at = middles(read, 1);
  const chars: { c: string; from: number; to: number; score: number }[] = [];
  const slack = (0.1 * HEIGHT) / line.used;
  const blobs = blobsIn(line);
  const low = strangers.find((s) => s.mark && s.from * line.used <= blobs[0]!.x0 + 0.5)?.to ?? 0;
  const high = strangers.find((s) => s.mark && s.to * line.used >= blobs[blobs.length - 1]!.x1 + 0.5)?.from ?? 1;
  Array.from(read.text).forEach((c, i) => {
    // (What the Arabic reader made of a stranger is worse than its second reading. Its places are not exact: a letter goes only when it is well inside.)
    if (strangers.some((s) => (s.mark || s.read) && at[i]! > s.from - (known(c) ? -1.5 : 1) * slack && at[i]! < s.to + (known(c) ? -1.5 : 1) * slack)) return;
    // The points of a colon pass for a noon beside it: "موجرن:".
    if (c === "ن" && read.scores[i]! < 0.7 && strangers.some((s) => s.mark === ":" && Math.abs(at[i]! - (s.from + s.to) / 2) * line.used < 0.2 * HEIGHT)) return;
    // Nor does a letter stand beyond the first or last ink of the line, where a full stop is.
    chars.push({ c, from: Math.min(high, Math.max(low, read.spans[2 * i]!)), to: Math.min(high, Math.max(low, read.spans[2 * i + 1]!)), score: read.scores[i]! });
  });
  for (const s of strangers) {
    const got: Pick<Decoded, "text" | "spans" | "scores"> | undefined = s.mark ? { text: s.mark, spans: [0, 1], scores: [0.9] } : (s.read ?? undefined);
    Array.from(got?.text ?? "").forEach((c, i) => chars.push({ c, from: s.from + got!.spans[2 * i]! * (s.to - s.from), to: s.from + got!.spans[2 * i + 1]! * (s.to - s.from), score: got!.scores[i]! }));
  }
  chars.sort((a, b) => a.from + a.to - b.from - b.to);
  // Blanks beside a stranger are there when the paper shows them.
  const blankAt = (x: number): boolean => {
    const left = Math.max(-1, ...blobs.filter((b) => b.x1 < x * line.used + 1).map((b) => b.x1));
    const right = Math.min(line.used, ...blobs.filter((b) => b.x0 > left).map((b) => b.x0));
    return right - left - 1 >= BLANK * HEIGHT;
  };
  const edges = strangers.flatMap((s) => (s.mark || s.read ? [{ x: s.from - 1 / line.used, before: s.from }, { x: s.to, before: s.to }] : []));
  let out = chars.filter((c, i) => c.c !== " " || !edges.some((e) => (chars[i - 1]?.to ?? 0) <= e.before + slack && (chars[i + 1]?.from ?? 1) >= e.before - slack));
  for (const e of edges) {
    const k = out.findIndex((c) => (c.from + c.to) / 2 > e.before);
    if (k <= 0 || !blankAt(e.x) || out[k]!.c === " " || out[k - 1]!.c === " ") continue;
    out = [...out.slice(0, k), { c: " ", from: Math.min(out[k - 1]!.to, out[k]!.from), to: Math.max(out[k - 1]!.to, out[k]!.from), score: 1 }, ...out.slice(k)];
  }
  const solid = out.filter((c) => c.c !== " ");
  return { text: out.map((c) => c.c).join(""), spans: out.flatMap((c) => [c.from, c.to]), scores: out.map((c) => c.score), confidence: solid.length ? solid.reduce((n, c) => n + c.score, 0) / solid.length : 0 };
}

// ---------------------------------------------------------------------------
// From the order on the paper to the order it is read in
// ---------------------------------------------------------------------------

const MIRROR: Record<string, string> = { "(": ")", ")": "(", "[": "]", "]": "[", "{": "}", "}": "{", "<": ">", ">": "<", "«": "»", "»": "«", "‹": "›", "›": "‹" };
const western = (s: string): string => s.replace(/[\u0660-\u0669\u06f0-\u06f9]/g, (c) => String(c.charCodeAt(0) & 15)).replace(/[٫٬]/g, ".");

/** Of numbers side by side the right one may be the first: "5678-011" on the paper is dialled 011-5678, and "108-101" are the pages from 101 on. */
function fromTheRight(text: string): boolean {
  const groups = western(text).replace(/ ،(?=\d{3})/g, "،").split(/[\s–—-]+/);
  // (Three digits by three digits are one number; a date that starts with its year means the same either way; an Egyptian
  // identity card shows century, birthday, province, serial and check digit in the order they are read.)
  if (groups.length < 2 || /^\d{1,3}(?: \d{3})+$|^\d{4}[–-]\d{1,2}[–-]\d{1,2}$|^[23] \d{6} \d\d \d{4} \d$/.test(western(text))) return false;
  const [first, last] = [groups[0]!, groups[groups.length - 1]!];
  if (last.endsWith("+")) return true;
  // ("09:41 2026" is a time behind a year and "09/08/1988 1408/12/26" one day in two calendars, no telephone numbers.)
  if (/^[+0]\d*$/.test(first)) return false;
  if (/^0\d/.test(last)) return true;
  if (!/[–—-]/.test(text)) return true;
  const value = (s: string): number => Number.parseFloat(s.replace(":", "."));
  return groups.length === 2 && value(first) > value(last);
}

/** The places in a stretch without Arabic letters, in the order it is read in. It starts and ends with a letter, a digit or a sign that belongs to a number. */
function inOrder(chars: readonly string[]): number[] {
  const all = chars.map((_, i) => i);
  if (chars.some((c) => LATIN.test(c))) return all;
  if (/^[%٪]/.test(chars[0]!)) return [...inOrder(chars.slice(1)).map((i) => i + 1), 0];
  if (!fromTheRight(chars.join(""))) return all;
  const groups: number[][] = [];
  for (const i of all) {
    const apart = /[\s–—-]/.test(chars[i]!);
    if (!groups.length || apart || /[\s–—-]/.test(chars[i - 1]!)) groups.push([]);
    groups[groups.length - 1]!.push(i);
  }
  return groups.reverse().flatMap((g) => (chars[g[g.length - 1]!] === "+" ? [g[g.length - 1]!, ...g.slice(0, -1)] : g));
}

/**
 * "12،500.00": the Arabic reader knows one comma only, and the one in front of three digits parts thousands. A blank before
 * it stands in a list as well ("7 ،250" are 250 and 7), so there it takes the cents, or the money behind it.
 */
const partsThousands = (chars: readonly string[], k: number): boolean => {
  if (chars[k] !== "،") return false;
  const behind = western(chars.slice(k + 1, k + 9).join(""));
  if (DIGIT.test(chars[k - 1] ?? "")) return /^\d{3}(?!\d)/.test(behind);
  return chars[k - 1] === " " && DIGIT.test(chars[k - 2] ?? "") && (/^\d{3}(?:\.\d\d(?!\d)|،\d{3})/.test(behind) || (/^\d{3}(?!\d)/.test(behind) && MONEY.test(chars.slice(Math.max(0, k - 14), k - 1).join(""))));
};
/** "درهم 9", "ريال 9" … from left to right, as they stand on the paper. */
const MONEY = new RegExp(`(?:^|[^\\p{L}])(?:${["درهم", "درهما", "ريال", "ريالا", "ریال", "جنيه", "جنيها", "دينار", "دينارا", "تومان"].map((w) => [...w].reverse().join("")).join("|")}) *${DIGIT.source}{1,3}$`, "u");

/** Runs from left to right inside a line: Latin words and numbers, with what stands between them. */
function forwardRuns(chars: readonly string[]): [from: number, to: number][] {
  const solid = (c: string | undefined): boolean => c !== undefined && (DIGIT.test(c) || LATIN.test(c));
  const out: [number, number][] = [];
  for (let i = 0; i < chars.length; i++) {
    if (!solid(chars[i])) continue;
    let end = i;
    for (let k = i + 1; k < chars.length && (!known(chars[k]!) || partsThousands(chars, k)); k++) if (solid(chars[k])) end = k;
    let from = i;
    if (/[+%٪$€£¥₪#@]/.test(chars[from - 1] ?? "")) from--;
    // ("#1,200.00#" keeps anybody from writing more in front or behind.)
    if (/[+%٪$€£¥₪]/.test(chars[end + 1] ?? "") || (chars[from] === "#" && chars[end + 1] === "#")) end++;
    out.push([from, end + 1]);
    i = end;
  }
  return out;
}

/**
 * A line as it is read. `leftward`: from right to left, and then the places of its characters count from its right end
 * (those of a number or a Latin word in it still run the other way); otherwise only the Arabic words in it run that way.
 */
export function logical(line: Decoded, leftward = true): Decoded {
  const chars = Array.from(line.text);
  const n = chars.length;
  const order: number[] = [];
  const forward = new Set<number>();
  const runs = new Map(forwardRuns(chars).map(([a, b]) => [b - 1, a]));
  if (leftward) {
    for (let i = n - 1; i >= 0; i--) {
      const a = runs.get(i);
      if (a === undefined) {
        order.push(i);
        continue;
      }
      for (const k of inOrder(chars.slice(a, i + 1))) {
        order.push(a + k);
        forward.add(a + k);
      }
      i = a;
    }
  } else {
    for (let i = 0; i < n; i++) {
      if (!LETTER.test(chars[i]!)) {
        order.push(i);
        forward.add(i);
        continue;
      }
      let end = i;
      for (let k = i + 1; k < n && !LATIN.test(chars[k]!) && !DIGIT.test(chars[k]!); k++) if (LETTER.test(chars[k]!)) end = k;
      for (let k = end; k >= i; k--) order.push(k);
      i = end;
    }
  }
  const place = (k: number): [number, number] => {
    const [from, to] = [line.spans[2 * order[k]!]!, line.spans[2 * order[k]! + 1]!];
    return leftward ? [1 - to, 1 - from] : [from, to];
  };
  const text = order.map((i) => (forward.has(i) ? chars[i]! : (MIRROR[chars[i]!] ?? chars[i]!)));
  // Some typefaces set full stops and commas far from their word.
  const kept = order.flatMap((_, k) => (text[k] === " " && k > 0 && /^[.:،؛؟!]$/.test(text[k + 1] ?? "") && (LETTER.test(text[k - 1]!) || DIGIT.test(text[k - 1]!)) ? [] : [k]));
  return { text: kept.map((k) => text[k]!).join(""), confidence: line.confidence, spans: kept.flatMap(place), scores: kept.map((k) => line.scores[order[k]!]!) };
}

/** Persian has a yeh and a kaf of its own, and other digits; the reader takes them for the Arabic ones. */
const PERSIAN: Record<string, string> = { ي: "ی", ى: "ی", ك: "ک" };
/** One gaf in two comes back as a kaf. In these words no kaf can be right: "فروشکاه", "کواهی", "خانوادکی", "انکلیسی". ("بانکی", "اندکی", "کارکرد" are words.) */
const IN_WORD = "[\\u0620-\\u064a\\u066e-\\u06d3]";
const GAF = new RegExp(
  [
    `(?<=${IN_WORD})ک(?=اه(?:ها|های|ی)?(?!${IN_WORD}))`,
    `(?<=${IN_WORD}ند|اد|ست)(?<!(?<!${IN_WORD})اند)ک(?=ی(?!${IN_WORD}))`,
    `(?<=ند|ست)ک(?=ان(?!${IN_WORD}))`,
    `(?<!${IN_WORD})ک(?=واه[یا]|یرند|روه|ارانت|مرک|ردش|ردید[هن]|سترش|وشی|وشت|فت(?![ار])|رامی|رفت|لستان)`,
    "ک(?=ذ[ارش]|زار|زین|یری(?!بات)|ردد)",
    `(?<=دی)ک(?=ر)|(?<=بزر)ک|(?<=(?<!${IN_WORD})بر)ک(?=زار|شت|رد)|(?<=بازر)ک(?=ان)|(?<=(?<!${IN_WORD})کار)ک(?=ر(?!د))|(?<=(?<!${IN_WORD})ن)ک(?=هدار|هبان|ران|ا[هر])`,
    `(?<=ان)ک(?=لیس|لستان)|(?<=[هرسجز]ن)ک|(?<=یاد|آموز)ک(?=ار)|(?<=(?<!${IN_WORD})ا)ک(?=ر(?!${IN_WORD}))|(?<=(?<!${IN_WORD})خان)ک(?=ی)|(?<=هم)ک(?=انی)|(?<=آ)ک(?=هی)|(?<=ال)ک(?=و(?!${IN_WORD}))|(?<=همو)ک(?=لوبین)|(?<=کیلو)ک(?=رم)`,
  ].join("|"),
  "g",
);
export const inPersian = (text: string): string => text.replace(/[يىك\u0660-\u0669]/g, (c) => PERSIAN[c] ?? String.fromCharCode(c.charCodeAt(0) + 0x90)).replace(GAF, "گ");

/** Letters from right to left, and all letters: which way does a text run? */
export function letterCount(text: string): { arabic: number; all: number } {
  let arabic = 0;
  let all = 0;
  for (const c of text) {
    if (LETTER.test(c)) arabic++;
    if (LETTER.test(c) || /\p{L}/u.test(c)) all++;
  }
  return { arabic, all };
}
