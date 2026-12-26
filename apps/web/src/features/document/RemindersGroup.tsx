/** The reminders of a document: those that come from its dates, and as many of somebody's own as they like. */
import { useEffect, useId, useLayoutEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { Link } from "react-router";
import { ownWords, reminderSpec, type DocumentDetail, type LeadTime, type Reminder, type ReminderSpec } from "@freedomscan/schema";
import { Button, cx, Icon, useToast } from "@freedomscan/ui";
import { leadTimeDate } from "@freedomscan/core";
import { paths } from "../../app/paths.ts";
import { useServices } from "../../app/services.tsx";
import { dayLabel } from "../../components/docFacts.tsx";
import { DayLeaf, ReminderAction } from "../../components/reminders.tsx";
import { useI18n } from "../../i18n/index.tsx";
import { saveToCalendar } from "../../lib/calendar.ts";
import { addDays, isoDate } from "../../lib/dates.ts";
import { isOwnReminder, leadChoices, leadKey, leadText, lineOf, sortLeads } from "../../lib/reminders.ts";
import { Group } from "./rows.tsx";
import { daysAhead, type PageText } from "./value.ts";
import { useEditing, type Corrections } from "./ValueRows.tsx";

const NEW = "new";

export function RemindersGroup({
  doc,
  start,
  save,
  pages,
  canAdd,
  onFixDay,
}: {
  doc: DocumentDetail;
  /** The one that is being written from the beginning. */
  start: string | null;
  save: Corrections["save"];
  pages: () => Promise<PageText[]>;
  canAdd: boolean;
  /** The day of a reminder that comes from a value is corrected there. */
  onFixDay: (fieldKey: string) => void;
}) {
  const i18n = useI18n();
  const { t, labels, fmt } = i18n;
  const { data } = useServices();
  const toast = useToast();
  const { home, editing, open, close } = useEditing(start);
  const today = isoDate(new Date());
  /** A server tells calendars by itself; in a browser alone nothing rings. */
  const rings = Boolean(data.calendarFeed);
  const list = [...doc.reminders].sort((a, b) => a.dueDate.localeCompare(b.dueDate));
  if (!list.length && !canAdd) return null;

  const specs = (now: DocumentDetail, but?: string) => now.reminders.filter((r) => r.id !== but).map((r) => reminderSpec(r, now.title));
  const say = (message: string, undo: () => void) => toast.show({ message, tone: "success", action: { label: t("act.undo"), onClick: undo } });
  /** The list with one of them as it is to be now; null: without it. */
  const put = async (r: Reminder | null, next: ReminderSpec | null, message: string) => {
    const done = await save((now) => ({ reminders: [...specs(now, r?.id), ...(next ? [next] : [])], reason: message }));
    if (!done) return;
    const { was } = done;
    say(message, () => void save(() => ({ reminders: specs(was), reason: t("doc.undone", { what: message }) })));
  };

  return (
    <Group
      id={`info-rem-${doc.id}`}
      title={t("doc.reminders")}
      action={
        list.length ? (
          <Link className="text-link" to={paths.reminders}>
            {t("rem.all")}
          </Link>
        ) : null
      }
    >
      <div className="info-rows" ref={home}>
        {list.map((r) => {
          const words = ownWords(r, doc.title) ?? labels.reminder(r.kind);
          if (editing === r.id) {
            return (
              <ReminderForm
                key={r.id}
                reminder={r}
                words={ownWords(r, doc.title) ?? ""}
                pages={pages}
                fieldLabel={r.fieldKey ? labels.field(r.fieldKey, doc.type) : null}
                onFixDay={() => (close(r.id, true), onFixDay(r.fieldKey!))}
                onCalendar={() => void saveToCalendar([lineOf({ ...r, documentTitle: doc.title })], i18n)}
                onSave={(next) => (close(r.id, false), void put(r, { ...reminderSpec(r, doc.title), ...next }, t("rem.changed")))}
                onDelete={isOwnReminder(r) ? () => (close(r.id, false), close(NEW, false), void put(r, null, t("rem.deleted"))) : undefined}
                onClose={() => close(r.id, false)}
              />
            );
          }
          const passed = r.dueDate < today;
          const soon = !passed && r.dueDate <= isoDate(addDays(new Date(), 30));
          return (
            <div key={r.id} className={cx("info-row info-row--live rem-row", (passed || (rings && !r.enabled)) && "rem-row--off")} data-row={r.id}>
              <button type="button" className="rem-row__main" onClick={() => open(r.id)} title={t("rem.edit")}>
                <DayLeaf day={r.dueDate} small tone={passed ? "passed" : soon ? "soon" : "plain"} />
                <span className="rem-row__text">
                  <span className="rem-row__words">{words}</span>
                  <span className="info-row__more">{[fmt.date(r.dueDate), passed ? t("rem.passed") : leadText(r.leadTimes, i18n)].filter(Boolean).join(" · ")}</span>
                </span>
              </button>
              {passed ? null : (
                <div className="info-row__action">
                  <ReminderAction r={{ ...r, documentTitle: doc.title }} words={words} />
                </div>
              )}
            </div>
          );
        })}
        {editing === NEW ? (
          <ReminderForm
            reminder={null}
            words=""
            pages={pages}
            fieldLabel={null}
            onSave={(next) => (close(NEW, false), void put(null, { kind: "custom", enabled: true, ...next }, t("rem.added")))}
            onClose={() => close(NEW, false)}
          />
        ) : canAdd ? (
          <button type="button" className="info-add info-add--whole" data-add={NEW} onClick={() => open(NEW)}>
            <Icon name="plus" size={14} strokeWidth={2} />
            {t("rem.add")}
          </button>
        ) : null}
      </div>
      {!rings && list.some((r) => r.dueDate >= today) ? <p className="info-none">{t("rem.localHint")}</p> : null}
    </Group>
  );
}

const DEFAULT_LEADS: LeadTime[] = [{ days: 1 }, { days: 0 }];

function ReminderForm({
  reminder,
  words: startWords,
  pages,
  fieldLabel,
  onFixDay,
  onCalendar,
  onSave,
  onDelete,
  onClose,
}: {
  reminder: Reminder | null;
  words: string;
  pages: () => Promise<PageText[]>;
  /** The value its day comes from; null: somebody chose the day. */
  fieldLabel: string | null;
  onFixDay?: () => void;
  onCalendar?: () => void;
  onSave: (next: Pick<ReminderSpec, "title" | "dueDate" | "leadTimes">) => void;
  onDelete?: (() => void) | undefined;
  onClose: () => void;
}) {
  const { t, fmt, locale } = useI18n();
  const { config } = useServices();
  const id = useId();
  const form = useRef<HTMLFormElement>(null);
  const [words, setWords] = useState(startWords);
  const [day, setDay] = useState(reminder?.dueDate ?? "");
  const [leads, setLeads] = useState<LeadTime[]>(() => sortLeads(reminder ? reminder.leadTimes : DEFAULT_LEADS));
  const [found, setFound] = useState<string[]>([]);
  const [wrong, setWrong] = useState<"day" | "lead" | null>(null);
  const today = isoDate(new Date());
  const own = fieldLabel === null;

  useLayoutEffect(() => {
    form.current?.querySelector<HTMLElement>("input, .value-pill")?.focus({ preventScroll: true });
  }, []);
  // (the days that were found make it higher)
  useLayoutEffect(() => {
    form.current?.scrollIntoView?.({ block: "nearest" });
  }, [found.length]);
  useEffect(() => {
    let here = true;
    if (own) void pages().then((text) => here && setFound(daysAhead(text, today, { locale, region: config.region })));
    return () => {
      here = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const over = (l: LeadTime) => Boolean(day) && leadTimeDate(day, l) < today;
  const toggle = (l: LeadTime) => {
    setWrong(null);
    setLeads(leads.some((x) => leadKey(x) === leadKey(l)) ? leads.filter((x) => leadKey(x) !== leadKey(l)) : sortLeads([...leads, l]));
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const bad = form.current?.querySelector<HTMLInputElement>('input[type="date"]')?.validity?.badInput;
    if (!day || bad || day < "1800") return setWrong("day");
    if (!leads.length) return setWrong("lead");
    const title = words.replace(/\s+/g, " ").trim().slice(0, 200);
    onSave({ ...(own ? { title: title || undefined } : {}), dueDate: day, leadTimes: leads });
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== "Escape" || e.nativeEvent.isComposing || e.keyCode === 229) return;
    e.preventDefault();
    e.stopPropagation();
    onClose();
  };

  return (
    <form ref={form} className="info-row value-edit rem-form" onSubmit={submit} onKeyDown={onKeyDown} aria-label={t(reminder ? "rem.edit" : "rem.new")} noValidate>
      <div className="value-edit__head">
        <span className="value-edit__label">{t(reminder ? "rem.edit" : "rem.new")}</span>
        <button type="button" className="info-eye" title={t("fieldRow.drop")} aria-label={t("fieldRow.drop")} onClick={onClose}>
          <Icon name="close" size={16} />
        </button>
      </div>
      {own ? (
        <>
          <label className="rem-form__label" htmlFor={`${id}w`}>
            {t("rem.what")}
          </label>
          <span className="value-edit__box">
            <input id={`${id}w`} type="text" autoComplete="off" maxLength={200} placeholder={t("rem.whatExample")} value={words} onChange={(e) => setWords(e.currentTarget.value)} />
          </span>
          <label className="rem-form__label" htmlFor={`${id}d`}>
            {t("rem.day")}
          </label>
          {found.length ? (
            <div className="value-edit__offers">
              <span className="value-edit__note">{t("fieldRow.daysFound")}</span>
              {found.map((d) => (
                <button key={d} type="button" className={cx("value-pill", d === day && "value-pill--on")} aria-pressed={d === day} onClick={() => (setDay(d), setWrong(null))}>
                  {dayLabel(d, locale)}
                </button>
              ))}
            </div>
          ) : null}
          <span className="value-edit__box">
            <input id={`${id}d`} type="date" min="1800-01-01" max="2199-12-31" aria-invalid={wrong === "day" || undefined} data-empty={!day || undefined} value={day} onChange={(e) => (setDay(e.currentTarget.value), setWrong(null))} />
          </span>
          {wrong === "day" ? (
            <p className="value-edit__wrong" role="alert">
              {t("rem.pickDay")}
            </p>
          ) : null}
        </>
      ) : (
        <p className="value-edit__note">
          {fmt.date(day)} · {t("rem.dayFrom", { label: fieldLabel })}{" "}
          <button type="button" className="text-link" onClick={onFixDay}>
            {t("rem.fixDay")}
          </button>
        </p>
      )}
      <span className="rem-form__label" id={`${id}l`}>
        {t("rem.when")}
      </span>
      <div className="value-edit__offers" role="group" aria-labelledby={`${id}l`}>
        {leadChoices(reminder?.kind ?? "custom", reminder?.leadTimes ?? []).map((l) => {
          const on = leads.some((x) => leadKey(x) === leadKey(l));
          return (
            <button key={leadKey(l)} type="button" className={cx("value-pill", on && "value-pill--on")} aria-pressed={on} disabled={!on && over(l)} onClick={() => toggle(l)}>
              {l.months ? t("doc.leadMonths", { count: l.months }) : l.days ? t("doc.leadDays", { count: l.days }) : t("reminder.onTheDay")}
            </button>
          );
        })}
      </div>
      {wrong === "lead" ? (
        <p className="value-edit__wrong" role="alert">
          {t("rem.pickLead")}
        </p>
      ) : null}
      <div className="rem-form__foot">
        {onDelete ? (
          <Button type="button" size="sm" variant="text" icon="trash" className="rem-form__delete" onClick={onDelete}>
            {t("rem.delete")}
          </Button>
        ) : null}
        {onCalendar ? (
          <Button type="button" size="sm" variant="text" icon="calendar" onClick={onCalendar}>
            {t("rem.calendar")}
          </Button>
        ) : null}
        <Button type="submit" size="sm" variant="primary">
          {t(reminder ? "act.save" : "rem.add")}
        </Button>
      </div>
    </form>
  );
}
