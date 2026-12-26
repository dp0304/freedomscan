/**
 * Result shapes of homework grading (批改). The rules in this folder and the AI task `grade` in
 * `@freedomscan/ai` return the same shapes, so a screen can show either one, or both merged.
 */
import type { Box } from "@freedomscan/schema";

export type GradeVerdict = "right" | "wrong" | "unsure";

/** Who judged an item: exact arithmetic on the device, or a model. */
export type GradeSource = "rules" | "ai";

/** What kind of exercise the rules recognised. */
export type GradeKind =
  /** 横式: 36 + 47 = 83 */
  | "expression"
  /** 竖式: column addition, subtraction, multiplication, long division */
  | "column"
  /** 3/4 > 2/3, 0.5 ○ 1/2 */
  | "comparison"
  /** x + 5 = 12, x = 7 */
  | "equation"
  /** 8 + ( ) = 15 */
  | "blank"
  /** 3 m 20 cm = 320 cm */
  | "conversion"
  /** 17 ÷ 5 = 3 …… 2 */
  | "remainder";

export interface GradeItem {
  /** Unique within one result, e.g. "p1-4". */
  id: string;
  /** 1-based. */
  page: number;
  /** The whole item on the page (fractions of the page, see `Box`). Missing when the text had no boxes. */
  box?: Box;
  /** Only what the pupil wrote. */
  answerBox?: Box;
  /** The printed number, e.g. "3" or "(2)". */
  number?: string;
  /** The question as text: "36 ÷ 5 =". Maths from a model may contain LaTeX between `$…$`. */
  question: string;
  /** What the pupil wrote; null when the answer was left blank. */
  answer: string | null;
  /** Blank answers are "unsure" with `answer: null` and are counted as `blank` in the summary. */
  verdict: GradeVerdict;
  /** The right answer, written the way the pupil would ("7……1"). Missing when nobody knows it. */
  correct?: string;
  /** One or two sentences in the language of the app. */
  explanation?: string;
  source: GradeSource;
  /** 0..1: how sure the verdict is (not how good the pupil is). */
  confidence: number;
  /** Subject id from `SUBJECTS` ("math", "english"…). */
  subject?: string;
  kind?: GradeKind;
}

export interface GradeSummary {
  /** right + wrong + unsure + blank */
  total: number;
  right: number;
  wrong: number;
  unsure: number;
  blank: number;
  /** right / (right + wrong + blank), 0..1; null when nothing could be judged. */
  score: number | null;
}

export interface GradeResult {
  items: GradeItem[];
  summary: GradeSummary;
}
