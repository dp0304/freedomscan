/** What the screens and both libraries know about reminders alike. */
import type { LeadTime, ListedReminder, Mistake, Reminder } from "@freedomscan/schema";
import type { DataSource } from "../data/types.ts";
import type { I18nValue } from "../i18n/index.tsx";

/** Somebody made it: no date on the paper calls for it. */
export const isOwnReminder = (r: Pick<Reminder, "kind" | "fieldKey">): boolean => r.kind === "custom" || !r.fieldKey;

export const leadKey = (l: LeadTime): string => `${l.months ?? 0}m${l.days ?? 0}d`;
/** The earliest notice first: a month counts more than its days. */
export const sortLeads = (leads: readonly LeadTime[]): LeadTime[] => [...leads].sort((a, b) => (b.months ?? 0) * 31 + (b.days ?? 0) - ((a.months ?? 0) * 31 + (a.days ?? 0)));

const DAYS = [0, 1, 3, 7, 14, 30, 60];
/** Papers that take months to renew. */
const LONG: ReadonlySet<string> = new Set(["passport_expiry", "id_expiry"]);
/** What one can choose from, the shortest first; what a reminder has already is among them. */
export function leadChoices(kind: Reminder["kind"], has: readonly LeadTime[]): LeadTime[] {
  const all: LeadTime[] = [...DAYS.map((days) => ({ days })), ...(LONG.has(kind) ? [3, 6, 9].map((months) => ({ months })) : [])];
  for (const l of has) if (!all.some((x) => leadKey(x) === leadKey(l))) all.push(l);
  return sortLeads(all).reverse();
}

/** "9 and 6 months before", "1 day before, on the day": numbers of one kind together. */
export function leadText(leads: readonly LeadTime[], { t, fmt }: Pick<I18nValue, "t" | "fmt">): string {
  const sorted = sortLeads(leads);
  const numbers = (all: number[]): string => (all.length < 2 ? all.join("") : t("rem.leadAnd", { list: fmt.list(all.slice(0, -1).map(String)), last: all.at(-1)! }));
  const months = sorted.flatMap((l) => (l.months ? [l.months] : []));
  const days = sorted.flatMap((l) => (l.days ? [l.days] : []));
  return fmt.list([
    ...(months.length ? [t("rem.leadMonths", { count: months.at(-1)!, list: numbers(months) })] : []),
    ...(days.length ? [t("rem.leadDays", { count: days.at(-1)!, list: numbers(days) })] : []),
    ...(sorted.some((l) => !l.months && !l.days) ? [t("rem.onDay")] : []),
  ]);
}

/** A line in a list of days: a reminder, or all questions of the mistake book that wait on that day (`r` is null then). */
export interface DayLine {
  id: string;
  day: string;
  r: ListedReminder | null;
  questions: number;
}

export const lineOf = (r: ListedReminder): DayLine => ({ id: r.id, day: r.dueDate, r, questions: 0 });

/**
 * Twelve questions on one morning are one thing to do, wherever each of them is kept: a document has a reminder, a note
 * on a page (`notes`) doesn't. One that was missed waits still, so it counts for today.
 */
export function dayLines(reminders: readonly ListedReminder[], notes: readonly Pick<Mistake, "status" | "nextReviewDate">[], today: string): DayLine[] {
  const waiting = [
    ...reminders.filter((r) => r.kind === "mistake_review").map((r) => r.dueDate),
    ...notes.flatMap((m) => (m.nextReviewDate && m.status !== "mastered" ? [m.nextReviewDate] : [])),
  ];
  const questions = new Map<string, number>();
  for (const day of waiting.map((d) => (d < today ? today : d))) questions.set(day, (questions.get(day) ?? 0) + 1);
  return [...reminders.filter((r) => r.kind !== "mistake_review").map(lineOf), ...[...questions].map(([day, count]) => ({ id: `mistakes-${day}`, day, r: null, questions: count }))].sort(
    (a, b) => a.day.localeCompare(b.day) || (a.r?.title ?? "").localeCompare(b.r?.title ?? ""),
  );
}

/** The days of a library, all or those of the next days. A question whose reminder is off stands in the book and not here (without a server there is nothing to switch). */
export async function readDays(ds: Pick<DataSource, "listReminders" | "listMistakes" | "calendarFeed">, today: string, withinDays?: number): Promise<DayLine[]> {
  const [reminders, notes] = await Promise.all([ds.listReminders(withinDays), ds.listMistakes()]);
  return dayLines(reminders.filter((r) => r.enabled || r.kind !== "mistake_review" || !ds.calendarFeed), notes, today);
}

export type ReminderWhen = "soon" | "later" | "passed";
/** In parts of a list: the next days, what comes after, and what is over (the latest first). */
export const byWhen = (lines: readonly DayLine[], today: string, soon: string): Record<ReminderWhen, DayLine[]> => ({
  soon: lines.filter((l) => l.day >= today && l.day <= soon),
  later: lines.filter((l) => l.day > soon),
  passed: lines.filter((l) => l.day < today).reverse(),
});
