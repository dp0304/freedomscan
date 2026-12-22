/**
 * Document classification (§8.3 step 4): multilingual keyword scoring over the 23 types of App. A,
 * structural signals (MRZ, line items, numbered questions, contact blocks, valid national ID
 * numbers) and the capture mode as a prior (§8.2.2 MODE_DEFAULT_TYPE). Scores are turned into a
 * calibrated probability with a softmax that keeps some mass for "unknown", so weak evidence gives
 * medium/low confidence and the item lands in "To review".
 */
import { MODE_DEFAULT_TYPE, type CaptureMode, type DocumentType, type Locale } from "@freedomscan/schema";
import type { Classification, OcrPage } from "./types.ts";
import { CLASSIFY_LEXICON } from "./lexicon.ts";
import { findMrz } from "./mrz.ts";
import { toDocLines } from "./util/ocr.ts";
import { escapeRegExp, fold1to1, hasCjk } from "./util/text.ts";
import { findMoney } from "./util/money.ts";
import { isValidCnResidentId, isValidTwNationalId } from "./pii.ts";

interface CompiledKeyword {
  type: DocumentType;
  keyword: string;
  weight: number;
  re: RegExp | null;
  needle: string;
}

let COMPILED: CompiledKeyword[] | null = null;

function compile(): CompiledKeyword[] {
  if (COMPILED) return COMPILED;
  const out: CompiledKeyword[] = [];
  for (const [type, list] of Object.entries(CLASSIFY_LEXICON) as [DocumentType, [string, number][]][]) {
    for (const [kw, weight] of list) {
      const needle = fold1to1(kw);
      out.push({
        type,
        keyword: kw,
        weight,
        needle,
        re: hasCjk(needle) ? null : new RegExp(`(?:^|[^a-z0-9])${escapeRegExp(needle)}(?![a-z0-9])`, "g"),
      });
    }
  }
  COMPILED = out;
  return out;
}

/** Occurrences of a compiled keyword in folded text (max 3) and the first offset. */
function occurrences(k: CompiledKeyword, text: string): { count: number; first: number } {
  let count = 0;
  let first = -1;
  if (k.re) {
    k.re.lastIndex = 0;
    let m: RegExpExecArray | null;
    while (count < 3 && (m = k.re.exec(text))) {
      if (first < 0) first = m.index;
      count++;
    }
  } else {
    let i = text.indexOf(k.needle);
    while (i >= 0 && count < 3) {
      if (first < 0) first = i;
      count++;
      i = text.indexOf(k.needle, i + k.needle.length);
    }
  }
  return { count, first };
}

/** Weight of the capture mode's default type; strong enough to win when the text is silent. */
const MODE_PRIOR = 5.5;
const OTHER_BASELINE = 1;
const TEMPERATURE = 1.5;
/** Pseudo-score of "something we do not know about" in the softmax denominator. */
const UNKNOWN_SCORE = 2;

const QUESTION_RE = /^\s*(?:\d{1,2}\s*[.、)．]|\(\d{1,2}\)|（\d{1,2}）|第\s*[\d一二三四五六七八九十]+\s*[題题問问]|問\s*\d+|Q\s*\d+[.:)]|문\s*\d+)/;
const OPTION_RE = /(?:^|\s)(?:\(?[A-Da-d]\)|（[A-D]）|[A-D][.．、])\s*\S/g;

export function classifyDocument(input: { pages: OcrPage[]; mode?: CaptureMode; locale?: Locale; now?: Date }): Classification {
  const lines = toDocLines(input.pages ?? []);
  const nonEmpty = lines.filter((l) => l.text.trim().length > 0);
  const folded = nonEmpty.map((l) => l.folded).join("\n");
  const headEnd = nonEmpty.slice(0, 5).reduce((n, l) => n + l.folded.length + 1, 0);
  const scores = new Map<DocumentType, number>();
  const hits = new Map<DocumentType, { kw: string; w: number }[]>();
  const signals: string[] = [];
  const add = (t: DocumentType, w: number): void => {
    scores.set(t, (scores.get(t) ?? 0) + w);
  };

  // 1) Keywords.
  for (const k of compile()) {
    const { count, first } = occurrences(k, folded);
    if (count === 0) continue;
    let w = k.weight * (1 + 0.25 * (count - 1));
    if (first >= 0 && first < headEnd) w *= 1.3;
    add(k.type, w);
    const arr = hits.get(k.type) ?? [];
    arr.push({ kw: k.keyword, w });
    hits.set(k.type, arr);
  }

  // 2) Structure.
  const mrz = findMrz(input.pages ?? [], { now: input.now });
  if (mrz) {
    const t: DocumentType = mrz.format === "TD3" || mrz.documentCode.startsWith("P") || mrz.documentCode.startsWith("V") ? "passport" : "id_card";
    add(t, mrz.valid ? 10 : 6);
    signals.push(`mrz:${mrz.format}${mrz.valid ? "" : ":unverified"}`);
  }
  const text = nonEmpty.map((l) => l.text).join("\n");
  const shortDoc = nonEmpty.length <= 25;
  for (const m of text.matchAll(/\d{17}[\dXx]/g)) {
    if (isValidCnResidentId(m[0], input.now)) {
      add("id_card", shortDoc ? 4 : 1.5);
      signals.push("id:cn_resident_id");
      break;
    }
  }
  for (const m of text.matchAll(/\b[A-Z][12]\d{8}\b/g)) {
    if (isValidTwNationalId(m[0])) {
      add("id_card", shortDoc ? 3 : 1);
      signals.push("id:tw_national_id");
      break;
    }
  }
  const lineItems = nonEmpty.filter((l) => /\d[.,]\d{2}\s*[A-Z*]{0,2}\s*$/.test(l.text) && /[A-Za-z\u3040-\u9fff\uac00-\ud7af]{2,}/.test(l.text)).length;
  if (lineItems >= 3) {
    add("receipt", Math.min(3, lineItems * 0.4));
    add("invoice", Math.min(1.5, lineItems * 0.2));
    signals.push("structure:line_items");
  }
  const questions = nonEmpty.filter((l) => QUESTION_RE.test(l.text)).length;
  const options = [...text.matchAll(OPTION_RE)].length;
  if (questions >= 3 && options >= 4) {
    add("exam_paper", 3 + Math.min(2, questions * 0.2));
    signals.push("structure:questions");
  } else if (questions >= 5) {
    add("exam_paper", 1.5);
  }
  const email = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+\.[A-Za-z]{2,}/.test(text);
  const phone = /(?:\+\d{1,3}[\s.-]?)?\(?\d{2,4}\)?[\s.-]\d{3,4}[\s.-]\d{3,4}/.test(text);
  const web = /\bwww\.|https?:\/\//i.test(text);
  const amounts = findMoney(text).filter((m) => m.explicit || m.decimals === 2).length;
  if (nonEmpty.length > 0 && nonEmpty.length <= 14 && (email || phone) && amounts === 0) {
    add("business_card", 2 + (email ? 1 : 0) + (phone ? 0.5 : 0) + (web ? 0.5 : 0));
    signals.push("structure:contact_block");
  }
  const blanks = (text.match(/_{4,}|☐|□|\[\s\]/g) ?? []).length;
  if (blanks >= 3) {
    add("form", Math.min(3, 1 + blanks * 0.2));
    signals.push("structure:blanks");
  }
  if (/^\s*(dear|estimad[oa]s?|cher|chère|sehr geehrte|gentile|prezad[oa])\b/im.test(text)) add("other", 1.5);

  // 3) Capture mode prior.
  const modeType = input.mode ? MODE_DEFAULT_TYPE[input.mode] : null;
  if (modeType) {
    add(modeType, MODE_PRIOR);
    signals.unshift(`mode:${input.mode}`);
  }
  add("other", OTHER_BASELINE);

  // 4) Calibrate.
  const ranked = [...scores.entries()].sort((a, b) => b[1] - a[1] || (a[0] === "other" ? 1 : b[0] === "other" ? -1 : 0));
  let [bestType, bestScore] = ranked[0]!;
  // Require more than the "other" baseline before naming a type.
  if (bestType !== "other" && bestScore <= OTHER_BASELINE + 0.01) {
    bestType = "other";
    bestScore = scores.get("other")!;
  }
  const exp = (s: number): number => Math.exp(s / TEMPERATURE);
  const denom = ranked.reduce((n, [, s]) => n + exp(s), 0) + exp(UNKNOWN_SCORE);
  const prob = (s: number): number => Math.round(Math.min(0.99, Math.max(0.01, exp(s) / denom)) * 100) / 100;
  const confidence = prob(bestScore);
  const alternatives = ranked
    .filter(([t]) => t !== bestType)
    .map(([type, s]) => ({ type, confidence: prob(s) }))
    .filter((a) => a.confidence >= 0.02)
    .slice(0, 3);

  const top = (hits.get(bestType) ?? []).sort((a, b) => b.w - a.w).slice(0, 6);
  for (const h of top) signals.push(`keyword:${bestType}:${h.kw}`);
  if (top.length === 0 && !modeType && bestType === "other") signals.push("fallback:other");

  return { type: bestType, confidence, alternatives, signals };
}
