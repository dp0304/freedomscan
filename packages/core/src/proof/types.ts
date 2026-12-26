/**
 * Shapes for checking and changing text (糾錯, 協改). The rules in this folder and the AI tasks
 * `proofread` and `coedit` in `@freedomscan/ai` return the same shapes, so a screen can merge them
 * and one function (`applyEdits`) applies them.
 */
import type { Box, Locale, RegionCode } from "@freedomscan/schema";
import type { OcrLine } from "../types.ts";

/** Text to work on. Every `OcrPage` is one; typed text is a page without `lines`. */
export interface TextPage {
  /** 1-based. */
  page: number;
  text: string;
  /** With lines, results also carry a `box` for highlighting. */
  lines?: OcrLine[];
}

/** A place in the text: UTF-16 offsets into `TextPage.text` of that page. */
export interface TextSpan {
  page: number;
  start: number;
  end: number;
  text: string;
  box?: Box;
}

/** One exact replacement. */
export interface TextEdit {
  /** Unique within one result. */
  id: string;
  page: number;
  /** UTF-16 offsets into the text of that page: `text.slice(start, end) === before`. */
  start: number;
  end: number;
  before: string;
  /** What to put there; null = something is wrong here but only the user can know what is right. */
  after: string | null;
  box?: Box;
  /** Why, in the language of the app. */
  reason?: string;
  source: "rules" | "ai";
  /** 0..1 */
  confidence: number;
}

export type ProofKind =
  /** Misspelt word. */
  | "typo"
  /** 錯別字: a wrong character that looks or sounds alike. */
  | "wrong_char"
  | "grammar"
  | "punctuation"
  /** Doubled words: "the the", 「的的」. */
  | "repeated"
  /** Brackets and quotes that never open or close. */
  | "bracket"
  /** Full-width and half-width characters mixed. */
  | "width"
  /** Simplified characters in a Traditional text, or the other way round. */
  | "script"
  /** Amount in words and in digits differ, or a total does not add up. */
  | "amount"
  /** A number whose check digit is wrong (ID, IBAN, card, ISBN…). */
  | "checksum"
  /** Impossible date, wrong weekday, end before start. */
  | "date"
  /** The same name or number written in two ways. */
  | "inconsistent"
  | "style";

export type ProofSeverity = "error" | "warning" | "hint";

export interface ProofEdit extends TextEdit {
  kind: ProofKind;
  severity: ProofSeverity;
  reason: string;
  /** Other likely replacements, best first (without `after`). */
  options?: string[];
  /** The other places this is about, e.g. where the name is spelt differently. */
  related?: TextSpan[];
}

export interface ProofResult {
  /** In reading order. */
  edits: ProofEdit[];
}

export interface ProofOptions {
  /** Language of the reasons (en, zh-Hant and zh-Hans have their own text, others get English). */
  locale?: Locale;
  region?: RegionCode;
  /** Only these kinds. */
  kinds?: ProofKind[];
  now?: Date;
}

// ---------------------------------------------------------------------------------------------
// Find all (協改)
// ---------------------------------------------------------------------------------------------

export type FindQuery =
  /** Every date, or only those that mean `value` (YYYY-MM-DD), in whatever format they are written. */
  | { kind: "date"; value?: string }
  /** Every amount of money, or only those equal to `value`, in digits and in words. */
  | { kind: "amount"; value?: number; currency?: string }
  /** A name: also with other spacing, case, width, and Simplified or Traditional characters. */
  | { kind: "name"; value: string }
  /** Exact text (case-insensitive unless `matchCase`). */
  | { kind: "text"; value: string; matchCase?: boolean };

export interface FoundText extends TextSpan {
  kind: FindQuery["kind"];
  /** What it means: "2026-03-14" for dates, "1234.5" for amounts, the canonical spelling for names. */
  value: string;
  currency?: string;
  /** How it is written, so that a replacement can be written the same way ("roc_cjk", "dmy_slash", "zh_capital"…). */
  format?: string;
}

export interface CoeditCommand {
  find: FindQuery;
  /** The new date (YYYY-MM-DD), amount or text. */
  replace: string;
}

export interface CoeditResult {
  edits: TextEdit[];
  /** One sentence for the user, e.g. why nothing was changed. */
  note?: string;
}

// ---------------------------------------------------------------------------------------------
// Differences
// ---------------------------------------------------------------------------------------------

/** `text` of all "same" and "del" parts is the old text; of all "same" and "ins" parts the new one. */
export interface DiffPart {
  op: "same" | "del" | "ins";
  text: string;
}
