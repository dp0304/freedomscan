/** What a reminder looks like wherever it is listed: the day as a leaf of a calendar, and how it makes itself heard. */
import { useEffect, useState } from "react";
import type { ListedReminder } from "@freedomscan/schema";
import { Button, cx, Switch, useToast } from "@freedomscan/ui";
import { useServices } from "../app/services.tsx";
import { parseDate, useI18n } from "../i18n/index.tsx";
import { saveToCalendar } from "../lib/calendar.ts";
import { lineOf, type DayLine } from "../lib/reminders.ts";
import { useErrorText } from "./states.tsx";
import "./reminders.css";

/** A leaf of a wall calendar: the month on its head, the day large below. */
export function DayLeaf({ day, tone = "plain", small = false }: { day: string; /** Soon, over, or neither. */ tone?: "soon" | "plain" | "passed"; small?: boolean }) {
  const { locale } = useI18n();
  const d = parseDate(day);
  return (
    <span className={cx("day-leaf", `day-leaf--${tone}`, small && "day-leaf--small")} aria-hidden="true">
      <span className="day-leaf__month">{new Intl.DateTimeFormat(locale, { month: "short" }).format(d)}</span>
      <span className="day-leaf__day">{d.getDate()}</span>
    </span>
  );
}

/** One day as a file for the calendar of this device. */
export function CalendarButton({ line, words }: { line: DayLine; words: string }) {
  const i18n = useI18n();
  const { t } = i18n;
  return <Button variant="ghost" size="sm" icon="calendar" iconOnly title={t("rem.calendar")} aria-label={`${t("rem.calendar")}: ${words}`} onClick={() => void saveToCalendar([line], i18n)} />;
}

/** With a server a reminder is switched on and off. Without one nothing rings here: then it goes into a calendar that does. */
export function ReminderAction({ r, words }: { r: ListedReminder; words: string }) {
  const { fmt } = useI18n();
  const { data } = useServices();
  const toast = useToast();
  const errorText = useErrorText();
  /** What was asked for, until the library has it. */
  const [wanted, setWanted] = useState<boolean | null>(null);
  useEffect(() => setWanted(null), [r.enabled]);

  if (!data.calendarFeed) return <CalendarButton line={lineOf(r)} words={words} />;
  const set = (enabled: boolean) => {
    if (wanted !== null) return;
    setWanted(enabled);
    data.updateReminder(r.id, { enabled }).catch((e: unknown) => {
      setWanted(null);
      toast.show({ message: errorText(e), tone: "error" });
    });
  };
  return <Switch className="rem-switch" checked={wanted ?? r.enabled} onChange={set} label={`${words} · ${fmt.date(r.dueDate)}`} />;
}
