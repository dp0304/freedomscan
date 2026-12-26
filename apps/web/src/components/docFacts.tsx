/** What stands below the picture of a document: its name, its day, and what somebody still has to do with it. */
import type { DocumentSummary } from "@freedomscan/schema";
import { Icon } from "@freedomscan/ui";
import { useBeingRead } from "../features/upload/waiting.ts";
import { parseDate, useI18n } from "../i18n/index.tsx";

/** Names begin with a day or month ("2026-12-21 Math test"), so that files sort by themselves in any folder. */
const DAY = /^(\d{4}(?:-\d{2}){0,2})\s+(?=\S)/;

/** The name without the day it begins with, when that day stands next to it anyway. */
export function nameBeside(title: string, shown: string | null | undefined): string {
  const day = DAY.exec(title);
  return day && shown?.startsWith(day[1]!) ? title.slice(day[0].length) : title;
}

/** "Dec 21"; with the year when it is another one. */
export function dayLabel(date: string, locale: string, now = new Date()): string {
  const d = parseDate(date);
  return new Intl.DateTimeFormat(locale, { month: "short", day: "numeric", ...(d.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }) }).format(d);
}

/** The day, how many pages when there are several, and what is still open: quiet words in one line instead of a pill each. */
export function DocFacts({ doc, date, due, review = true }: { doc: DocumentSummary; date: string; /** The day it runs out, instead of its own. */ due?: string | undefined; /** Say that somebody still has to look at it; beside the point where a paper is only picked. */ review?: boolean }) {
  const { t, locale } = useI18n();
  // In place of the day: until it is read there is only the one it came on, and the line stays one line.
  if (useBeingRead(doc.id)) {
    return (
      <span className="doc-facts">
        <span className="doc-facts__state doc-facts__state--reading">{t("read.reading")}</span>
      </span>
    );
  }
  return (
    <span className="doc-facts">
      <span className="doc-facts__day">{due ? t("docs.due", { date: dayLabel(due, locale) }) : dayLabel(date, locale)}</span>
      {doc.pages > 1 ? <span className="doc-facts__pages">{t("docs.pages", { count: doc.pages })}</span> : null}
      {doc.sensitivity === "sensitive" ? (
        <span className="doc-facts__state" title={t("docs.badge.sensitive")}>
          <Icon name="lock" size={12} strokeWidth={2} />
          <span className="fs-visually-hidden">{t("docs.badge.sensitive")}</span>
        </span>
      ) : null}
      {review && doc.needsReview ? <span className="doc-facts__state doc-facts__state--review">{t("docs.badge.review")}</span> : null}
    </span>
  );
}
