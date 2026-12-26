/** Reminders as a file that the calendar of a phone or a computer takes in: there they ring, a closed browser doesn't. */
import { ownWords, type ListedReminder } from "@freedomscan/schema";
import { paths } from "../app/paths.ts";
import type { I18nValue } from "../i18n/index.tsx";
import { downloadBytes, safeFileName } from "./download.ts";
import type { DayLine } from "./reminders.ts";

type Say = Pick<I18nValue, "t" | "labels">;

/** What a reminder is about, in one line: somebody's own words, or what ends and on which paper. */
export function reminderLine(r: ListedReminder, { t, labels }: Say): string {
  return ownWords(r, r.documentTitle) ?? (r.documentTitle ? t("rem.about", { what: labels.reminder(r.kind), title: r.documentTitle }) : labels.reminder(r.kind));
}

/** The questions of a day, in the words of the list they stand in. */
export const questionsLine = (count: number, { t, labels }: Say): string => t("rem.about", { what: labels.reminder("mistake_review"), title: t("rem.questions", { count }) });

const wordsOf = (l: DayLine, say: Say): string => (l.r ? reminderLine(l.r, say) : questionsLine(l.questions, say));

export async function calendarText(list: readonly DayLine[], say: Say, now = new Date()): Promise<string> {
  const { calendarFile } = await import("@freedomscan/core");
  return calendarFile(
    list.map((l) => {
      const { r } = l;
      const title = wordsOf(l, say);
      if (!r) return { id: l.id, day: l.day, title, url: `${location.origin}${paths.tool("mistake-book")}`, leadTimes: [{ days: 0 }] };
      return {
        id: l.id,
        day: l.day,
        title,
        ...(r.documentTitle && ownWords(r, r.documentTitle) ? { note: say.t("rem.calendarNote", { title: r.documentTitle }) } : {}),
        ...(r.documentId ? { url: `${location.origin}${paths.doc(r.documentId)}` } : {}),
        leadTimes: r.leadTimes,
      };
    }),
    { now, host: location.hostname || "freedomscan" },
  );
}

export async function saveToCalendar(list: readonly DayLine[], say: Say): Promise<void> {
  const name = list.length === 1 ? wordsOf(list[0]!, say) : say.t("rem.title");
  downloadBytes(new TextEncoder().encode(await calendarText(list, say)), safeFileName(name, "ics"), "text/calendar;charset=utf-8");
}
