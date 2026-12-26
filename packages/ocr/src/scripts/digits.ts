/**
 * Numbers in the digits of Arabic (٠-٩) and Persian (۰-۹). The base reader does not know them ("۴۵۰٬۰۰۰" is "FO.," to it), and
 * the Arabic one gets fewer than half of the numbers right even from a clean page: of all digits it saw few such ones.
 * A small net (31 000 weights) reads nothing else. It was trained on 140 000 drawn strips (amounts, days, times, telephones)
 * in 48 typefaces, blurred, tilted, unevenly lit; western digits and Latin letters are kinds of their own, so it says when
 * a number is not one for it.
 */
import type { RgbaImage } from "@freedomscan/imaging";
import { dist, sliceQuad } from "../geometry.ts";
import { type Decoded, pyramidOf } from "../recognize.ts";
import type { TextQuad } from "../types.ts";
import { cutClose, pointsBeyond } from "./arabic.ts";
import { WEIGHTS } from "./digits-net.ts";
import { strip, type Strip } from "./guess.ts";
import { type LayerShape, loadNet, type Net, run } from "./net.ts";

const SHAPES: readonly LayerShape[] = [
  { from: 1, to: 10, size: [5, 5], stride: 2, pad: [2, 2] },
  { from: 10, to: 20, size: [3, 3], stride: 2, pad: [1, 1] },
  { from: 20, to: 30, size: [3, 3], stride: [2, 1], pad: [1, 1] },
  { from: 30, to: 44, size: [4, 3], stride: 1, pad: [0, 1] },
  { from: 44, to: 44, size: [1, 3], stride: 1, pad: [0, 1] },
  { from: 44, to: 33, size: [1, 1], stride: 1, pad: [0, 0] },
];
/** Net pixels per step of the result. */
const STEP = 4;
/** What the net tells apart; the first is the blank between two signs, the last any letter. */
const SIGNS = ["", ..."٠١٢٣٤٥٦٧٨٩", ..."0123456789", " ", "/", ",", "٬", ".", ":", "-", "٪", "(", ")", "+", "?"];

const isDigit = (k: number): boolean => k > 0 && k <= 20;

let net: Net | null = null;

export interface Digits extends Decoded {
  /** The middle of each sign, as a fraction of the strip. */
  at: number[];
}

/** What stands in each `quad` (px of `pixels` times `scale`), from left to right. Letters are "?". */
export function readDigits(pixels: RgbaImage, quads: readonly TextQuad[], scale = 1): Digits[] {
  const page = pyramidOf(pixels);
  return quads.map((q) => digitsIn(strip(page, scale === 1 ? q : (q.map((p) => ({ x: p.x * scale, y: p.y * scale })) as TextQuad), Infinity)));
}

/** The same for one line that is 32 px high already. */
export function digitsIn(line: Strip): Digits {
  net ??= loadNet(SHAPES, WEIGHTS);
  const { data, width } = run(net, line);
  const steps = Math.min(width, Math.ceil(line.used / STEP));
  // How likely each sign is at each step.
  const likely = Array.from({ length: steps }, (_, i) => {
    const all = SIGNS.map((_, k) => data[k * width + i]!);
    const top = Math.max(...all);
    const e = all.map((v) => Math.exp(v - top));
    const total = e.reduce((a, b) => a + b, 0);
    return e.map((v) => v / total);
  });
  const signs: { k: number; score: number; first: number; last: number }[] = [];
  let before = 0;
  likely.forEach((of, i) => {
    const score = Math.max(...of);
    const k = of.indexOf(score);
    const last = signs[signs.length - 1];
    if (k && k === before) {
      last!.score = Math.max(last!.score, score);
      last!.last = i;
    } else if (k && before && last!.first === i - 1 && isDigit(before) && isDigit(k)) {
      // No digit is as narrow as one step: here are two opinions about the same one.
      if (score > last!.score) signs[signs.length - 1] = { k, score, first: i - 1, last: i };
    } else if (k) signs.push({ k, score, first: i, last: i });
    before = k;
  });
  const at = signs.map(({ k, first, last }) => {
    let [sum, all] = [0, 0];
    for (let i = Math.max(0, first - 1); i <= Math.min(steps - 1, last + 1); i++) {
      sum += likely[i]![k]! * (i + 0.5);
      all += likely[i]![k]!;
    }
    return Math.min(1, ((sum / all) * STEP) / line.used);
  });
  return {
    text: signs.map((s) => SIGNS[s.k]).join(""),
    confidence: signs.length ? signs.reduce((n, s) => n + s.score, 0) / signs.length : 0,
    scores: signs.map((s) => s.score),
    at,
    // The net says where a sign is, not how wide it is: it reaches to the middle between it and the next one, and the outer ones to the edge.
    spans: at.flatMap((m, i) => [i ? (at[i - 1]! + m) / 2 : 0, i < at.length - 1 ? (m + at[i + 1]!) / 2 : 1]),
  };
}

const EASTERN = /[\u0660-\u0669]/;
/** Digits that look like nothing in the other kind: a western 0 is an eastern five, 1 and 9 are the same in both. */
const TELLING = [/[٠٢٣٤٦٧٨]/g, /[2-8]/g] as const;
const ALIKE: Record<string, string> = { "0": "٥", "1": "١", "9": "٩" };
/** Mean score of a number to be believed. */
const BELIEVED = 0.7;

/** Has a page numbers in eastern digits at all? (Few papers have both kinds.) */
export function inEasternDigits(reads: readonly Decoded[]): boolean {
  const [east, west] = TELLING.map((re) => reads.reduce((n, r) => n + (r.confidence >= BELIEVED ? (r.text.match(re)?.length ?? 0) : 0), 0)) as [number, number];
  return east > west;
}

/** A number in a strip: what it says, and the part of the strip it takes. */
export interface NumberIn extends Decoded {
  from: number;
  to: number;
}

interface Sign {
  c: string;
  from: number;
  to: number;
  /** Its middle. */
  at: number;
  score: number;
}

/** The net sees blanks between noughts, which are narrow: one is there where two digits are further apart than most. */
function withoutWideBlanks(signs: readonly Sign[]): Sign[] {
  const apart = signs.flatMap((s, i) => {
    const next = signs[i + 1]?.c === " " ? signs[i + 2] : signs[i + 1];
    return EASTERN.test(s.c) && next && EASTERN.test(next.c) ? [next.at - s.at] : [];
  });
  if (apart.length < 2) return signs.slice();
  const usual = apart.sort((a, b) => a - b)[(apart.length - 1) >> 1]!;
  return signs.filter((s, i) => s.c !== " " || signs[i + 1]!.at - signs[i - 1]!.at > 1.2 * usual);
}

/** The numbers in a reading of `readDigits`: usually one or none, but letters may stand beside it or between two ("?" to the net). `eastern`: the page has such digits. */
export function numbersIn(read: Digits, eastern: boolean): NumberIn[] {
  const chars: Sign[] = Array.from(read.text).map((c, i) => ({ c, at: read.at[i]!, from: read.spans[2 * i]!, to: read.spans[2 * i + 1]!, score: read.scores[i]! }));
  const out: NumberIn[] = [];
  for (let i = 0; i < chars.length; i++) {
    if (chars[i]!.c === "?") continue;
    let end = i;
    while (end + 1 < chars.length && chars[end + 1]!.c !== "?") end++;
    // One western sign among eastern ones is a slip of the net; "0000" by itself is a western number on an eastern page, as telephones often are.
    const run = chars.slice(i, end + 1);
    if (eastern && (run.some((x) => EASTERN.test(x.c)) || !run.some((x) => /[02-8]/.test(x.c)))) for (const x of run) x.c = ALIKE[x.c] ?? x.c;
    // Full stops and colons at its ends belong to the sentence, brackets around it, a plus and a percent sign to the number.
    let [a, b] = [i, end];
    while (a <= b && !EASTERN.test(chars[a]!.c)) a++;
    while (b > a && !EASTERN.test(chars[b]!.c)) b--;
    const own = withoutWideBlanks(chars.slice(a, b + 1));
    const touches = (a === i && i > 0) || (b === end && end + 1 < chars.length);
    i = end;
    if (!own.length) continue;
    if (/[+٪]/.test(chars[a - 1]?.c ?? "")) own.unshift(chars[--a]!);
    if (/[+٪]/.test(chars[b + 1]?.c ?? "")) own.push(chars[++b]!);
    if (chars[a - 1]?.c === "(" && chars[b + 1]?.c === ")") {
      own.unshift(chars[--a]!);
      own.push(chars[++b]!);
    }
    // A nought is a point in the middle of the line: a day has none at its foot.
    const signs = own.map((x, k) => (x.c === "." && /[/-]/.test(own[k - 1]?.c ?? "") ? "٠" : x.c));
    const text = signs.join("");
    // (A stroke that touches a letter is an alef, a point a full stop.)
    if (/[0-9]/.test(text) || (touches && /^[٠١]$/.test(text)) || (!eastern && (text.match(TELLING[0])?.length ?? 0) < 2)) continue;
    const confidence = own.reduce((n, x) => n + x.score, 0) / own.length;
    if (confidence < BELIEVED) continue;
    const [from, to] = [own[0]!.from, own[own.length - 1]!.to];
    out.push({ text, confidence, scores: own.map((x) => x.score), spans: own.flatMap((x) => [(x.from - from) / (to - from), (x.to - from) / (to - from)]), from, to });
  }
  return out;
}

/** So many stretches tell whether a page has eastern digits; most Arabic papers of the Gulf and the Maghreb have none. */
const PROBES = 8;
/** A number between letters with a sign less sure than this is looked at once more, by itself. */
const DOUBT = 0.8;
/** All that may follow a number beyond the end of its line. */
const NOUGHTS = /^[٠٬,. ]+$/;

/** A part of a line that may be a number, and whether the line begins or ends there. */
export interface Stretch {
  quad: TextQuad;
  left: boolean;
  right: boolean;
}

/** The numbers in eastern digits in these stretches of a page. One may reach beyond its stretch (`from` < 0, `to` > 1) when the line was cut off there. */
export function easternNumbers(pixels: RgbaImage, stretches: readonly Stretch[], scale = 1): NumberIn[][] {
  const page = pyramidOf(pixels);
  const look = (quads: readonly TextQuad[]): Digits[] => readDigits(pixels, cutClose(page, quads, scale), scale);
  const step = Math.max(1, Math.floor(stretches.length / PROBES));
  const some = stretches.flatMap((_, i) => (i % step === 0 ? [i] : []));
  const reads = new Map(look(some.map((i) => stretches[i]!.quad)).map((r, k) => [some[k]!, r]));
  if (![...reads.values()].some((r) => EASTERN.test(r.text))) return stretches.map(() => []);
  const rest = stretches.flatMap((_, i) => (reads.has(i) ? [] : [i]));
  look(rest.map((i) => stretches[i]!.quad)).forEach((r, k) => reads.set(rest[k]!, r));
  const eastern = inEasternDigits([...reads.values()]);
  return stretches.map(({ quad, left, right }, i) => {
    const again = (from: number, to: number): NumberIn | undefined => {
      const list = numbersIn(look([sliceQuad(quad, from, to)])[0]!, eastern);
      return list.length === 1 ? { ...list[0]!, from, to } : undefined;
    };
    const found = numbersIn(reads.get(i)!, eastern).map((n) => {
      const second = n.to - n.from < 0.9 && Math.min(...n.scores) < DOUBT ? again(n.from, n.to) : undefined;
      return second && second.confidence > n.confidence ? second : n;
    });
    const near = (0.6 * dist(quad[0], quad[3])) / Math.max(1, dist(quad[0], quad[1]));
    const last = found[found.length - 1];
    if (last && right && last.to > 1 - near) {
      const beyond = pointsBeyond(page, quad, scale, true);
      const whole = beyond ? again(last.from, 1 + beyond) : undefined;
      if (whole?.text.startsWith(last.text) && NOUGHTS.test(whole.text.slice(last.text.length))) found[found.length - 1] = whole;
    }
    const first = found[0];
    if (first && left && first.from < near) {
      const beyond = pointsBeyond(page, quad, scale, false);
      const whole = beyond ? again(-beyond, first.to) : undefined;
      if (whole?.text.endsWith(first.text) && NOUGHTS.test(whole.text.slice(0, -first.text.length))) found[0] = whole;
    }
    return found;
  });
}
