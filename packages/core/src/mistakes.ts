/**
 * Mistakes (§8.6): a question that went wrong comes back after 1, 3, 7, 14, 30 days. It is a document of type
 * "mistake": its page is the question, everything else stands in its fields, the same ones wherever it was framed.
 */
import { MISTAKE_REVIEW_INTERVAL_DAYS, type Field, type Locale, type Mistake, type MistakeCause } from "@freedomscan/schema";
import { subjectName } from "./subjects.ts";
import type { ReviewOutcome } from "./types.ts";
import { addDays, isIsoDate, localIsoDate } from "./util/dates.ts";

type Schedule = Pick<Mistake, "status" | "step" | "nextReviewDate">;

function todayOf(now?: Date | string): string {
  if (typeof now === "string" && isIsoDate(now.slice(0, 10))) return now.slice(0, 10);
  return localIsoDate(now instanceof Date ? now : new Date());
}

/** Schedule for a newly captured mistake: first review tomorrow. */
export function newMistakeSchedule(now?: Date | string): Schedule {
  return { status: "new", step: 0, nextReviewDate: addDays(todayOf(now), MISTAKE_REVIEW_INTERVAL_DAYS[0]) };
}

/**
 * "again" → back to the first interval; "good" → next interval (mastered after the last one);
 * "mastered" → done (no further reviews).
 */
export function scheduleReview(m: Schedule, outcome: ReviewOutcome, now?: Date | string): Schedule {
  const intervals = MISTAKE_REVIEW_INTERVAL_DAYS;
  const today = todayOf(now);
  if (outcome === "mastered") return { status: "mastered", step: intervals.length, nextReviewDate: null };
  if (outcome === "again") return { status: "reviewing", step: 0, nextReviewDate: addDays(today, intervals[0]) };
  const step = Math.max(0, Math.floor(m.step ?? 0)) + 1;
  if (m.status === "mastered" || step >= intervals.length) return { status: "mastered", step: intervals.length, nextReviewDate: null };
  return { status: "reviewing", step, nextReviewDate: addDays(today, intervals[step]!) };
}

/** Mistakes due on or before `today` (YYYY-MM-DD), oldest first. */
export function dueMistakes<T extends Pick<Mistake, "status" | "nextReviewDate">>(mistakes: T[], today: string): T[] {
  return mistakes
    .map((m, i) => ({ m, i }))
    .filter(({ m }) => m.status !== "mastered" && typeof m.nextReviewDate === "string" && m.nextReviewDate <= today)
    .sort((a, b) => (a.m.nextReviewDate! < b.m.nextReviewDate! ? -1 : a.m.nextReviewDate! > b.m.nextReviewDate! ? 1 : a.i - b.i))
    .map(({ m }) => m);
}

/** What is known about a question when it goes into the book. */
export interface MistakeDraft {
  /** Subject id of `SUBJECTS`, or the user's own word. */
  subject?: string;
  points?: readonly string[];
  cause?: MistakeCause;
  question?: string;
  answer?: string;
  explanation?: string;
  /** "Mid-term maths, p. 2". */
  source?: string;
}

const known = (key: string, value: Field["value"]): Field => ({ key, value, confidence: 1, confirmed: true });
const subjectWord = (m: MistakeDraft, locale: Locale) => (m.subject ? (subjectName(m.subject, locale) ?? m.subject) : "");

/** The fields of a new question: its first review is tomorrow, and `nextReviewDate` is what the reminder comes from. */
export function mistakeFields(m: MistakeDraft, locale: Locale, now: Date): Field[] {
  const text = (key: string, v: string | undefined) => (v?.trim() ? [known(key, v.trim())] : []);
  const points = (m.points ?? []).map((p) => p.trim()).filter(Boolean);
  const first = newMistakeSchedule(now);
  return [
    ...text("subject", subjectWord(m, locale)),
    ...text("knowledgePoint", points.join(", ")),
    ...text("cause", m.cause),
    known("reviewStatus", first.status),
    known("reviewStep", first.step),
    known("nextReviewDate", first.nextReviewDate),
    ...text("question", m.question),
    ...text("answer", m.answer),
    ...text("explanation", m.explanation),
    ...text("source", m.source),
  ];
}

/** A name for the document: subject and topic, else the first words of the question. `fallback`: "Mistake", when nothing is known. */
export function mistakeTitle(m: MistakeDraft, locale: Locale, fallback: string): string {
  const point = (m.points?.[0] ?? "").trim();
  // A question may carry formulas: "$\frac{1}{2}$" is no name.
  const words = (m.question ?? "").replace(/\$+|\\[a-zA-Z]+|[{}\\]/g, " ").replace(/\s+/g, " ").trim();
  const about = point || Array.from(words).slice(0, 18).join("").trim();
  return [subjectWord(m, locale), about].filter(Boolean).join(" ") || fallback;
}
