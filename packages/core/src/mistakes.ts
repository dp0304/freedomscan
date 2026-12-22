/** Spaced repetition for mistakes (§8.6): review after 1, 3, 7, 14, 30 days. */
import { MISTAKE_REVIEW_INTERVAL_DAYS, type Mistake } from "@freedomscan/schema";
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
