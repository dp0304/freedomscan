/** Every day somebody is to be reminded of, whichever document it belongs to: what comes soon, what comes later, what is over. The questions of the mistake book are one line a day. */
import { useState } from "react";
import { Link } from "react-router";
import { ownWords } from "@freedomscan/schema";
import { Button, cx, Dialog, EmptyState, LinkButton, ListRow, TextField, useToast } from "@freedomscan/ui";
import { paths } from "../../app/paths.ts";
import { useServices } from "../../app/services.tsx";
import { ArtIcon } from "../../components/Art.tsx";
import { dayLabel, nameBeside } from "../../components/docFacts.tsx";
import { DocThumb } from "../../components/DocThumb.tsx";
import { displayPath } from "../../components/folders.tsx";
import { PageHeader, SectionHeader } from "../../components/PageHeader.tsx";
import { CalendarButton, DayLeaf, ReminderAction } from "../../components/reminders.tsx";
import { ErrorState, Loading } from "../../components/states.tsx";
import { useData } from "../../data/hooks.ts";
import { useI18n } from "../../i18n/index.tsx";
import { saveToCalendar } from "../../lib/calendar.ts";
import { copyText } from "../../lib/copy.ts";
import { addDays, isoDate } from "../../lib/dates.ts";
import { byWhen, leadText, readDays, type DayLine, type ReminderWhen } from "../../lib/reminders.ts";
import "./reminders.css";

/** Of what is over, the latest: more only when somebody asks for it. */
const PASSED_FIRST = 5;

export default function RemindersScreen() {
  const { t } = useI18n();
  const list = useData((ds) => readDays(ds, isoDate(new Date())), []);
  /** A reminder needs a document to belong to. */
  const some = useData(async (ds) => (await ds.listDocuments({ limit: 1 })).items.length > 0, []);
  const [adding, setAdding] = useState(false);
  const [allPassed, setAllPassed] = useState(false);
  const now = new Date();
  const parts = byWhen(list.data ?? [], isoDate(now), isoDate(addDays(now, 30)));
  const ahead = [...parts.soon, ...parts.later];

  return (
    <div className="page page--narrow">
      <PageHeader title={t("rem.title")} actions={some.data && list.data?.length ? [{ id: "add", label: t("rem.add"), icon: "plus", variant: "secondary", onSelect: () => setAdding(true) }] : []} />
      {list.loading && !list.data ? <Loading /> : null}
      {list.error ? <ErrorState error={list.error} onRetry={list.reload} /> : null}
      {list.data && !list.data.length ? (
        <EmptyState
          art={<ArtIcon name="remind" size={96} />}
          title={t("rem.empty.title")}
          description={t("rem.empty.body")}
          {...(some.data ? { action: { label: t("rem.add"), icon: "plus" as const, onClick: () => setAdding(true) } } : {})}
        />
      ) : null}
      {ahead.length ? <CalendarCard list={ahead} /> : null}
      {(["soon", "later", "passed"] as const).map((when) => {
        const all = parts[when];
        const shown = when === "passed" && !allPassed ? all.slice(0, PASSED_FIRST) : all;
        return all.length ? (
          <section key={when} className="rem-part" aria-labelledby={`rem-${when}`}>
            <SectionHeader id={`rem-${when}`} title={t(`rem.${when}`)} count={all.length} />
            <ul className="row-list row-list--card rem-list">
              {shown.map((line) => (
                <li key={line.id}>
                  <DayItem line={line} when={when} />
                </li>
              ))}
            </ul>
            {shown.length < all.length ? (
              <Button variant="text" size="sm" onClick={() => setAllPassed(true)}>
                {t("nav.showAll", { count: all.length })}
              </Button>
            ) : null}
          </section>
        ) : null;
      })}
      {adding ? <PickDocument onClose={() => setAdding(false)} /> : null}
    </div>
  );
}

function DayItem({ line, when }: { line: DayLine; when: ReminderWhen }) {
  const i18n = useI18n();
  const { t, labels, fmt, locale } = i18n;
  const { data } = useServices();
  const { r } = line;
  const words = r ? (ownWords(r, r.documentTitle) ?? labels.reminder(r.kind)) : labels.reminder("mistake_review");
  const about = r ? r.documentTitle : t("rem.questions", { count: line.questions });
  const off = when === "passed" || (r && data.calendarFeed && !r.enabled);
  const lead = r && when !== "passed" ? leadText(r.leadTimes, i18n) : "";
  const day = when === "later" ? dayLabel(line.day, locale) : fmt.relativeDays(line.day);
  const to = r ? r.documentId && paths.doc(r.documentId, { reminder: r.id }) : paths.tool("mistake-book");
  return (
    <ListRow
      className={cx("rem-item", off && "rem-item--off")}
      title={words}
      thumbnail={<DayLeaf day={line.day} tone={when === "soon" ? "soon" : when === "passed" ? "passed" : "plain"} />}
      meta={
        <>
          <span className="fs-visually-hidden">{fmt.date(line.day)} · </span>
          {about ? <span className="rem-item__about">{about}</span> : null}
          {about && lead ? <span className="rem-item__sep"> · </span> : null}
          <span className="rem-item__lead">
            {/* (on a narrow screen: the end of the line has no room for it) */}
            <span className="rem-item__near" aria-hidden="true">
              {[day, lead].filter(Boolean).join(" · ")}
            </span>
            <span className="rem-item__far">{lead}</span>
          </span>
        </>
      }
      badges={<span className="rem-item__when">{day}</span>}
      // (what is over neither rings nor belongs into a calendar; for the questions of the book there is no switch but at each of them)
      trailing={when === "passed" ? undefined : r ? <ReminderAction r={r} words={words} /> : data.calendarFeed ? undefined : <CalendarButton line={line} words={words} />}
      {...(to ? { renderLink: (p) => <Link to={to} {...p} /> } : {})}
    />
  );
}

/** The calendar of a phone or a computer rings, a closed browser doesn't: a server feeds it by itself, without one the days go there as a file. */
function CalendarCard({ list }: { list: readonly DayLine[] }) {
  const i18n = useI18n();
  const { t } = i18n;
  const { data } = useServices();
  const toast = useToast();
  const feed = useData(async (ds) => (await ds.calendarFeed?.()) ?? null, []);
  const alone = !data.calendarFeed;
  const url = feed.data;
  if (!alone && !url) return null;
  return (
    <section className="rem-calendar" aria-labelledby="rem-calendar">
      <ArtIcon name="remind" size={56} />
      <div className="rem-calendar__text">
        <h2 id="rem-calendar" className="rem-calendar__title">
          {t(alone ? "rem.local.title" : "rem.feed.title")}
        </h2>
        <p>{t(alone ? "rem.local.body" : "rem.feed.body")}</p>
        {alone ? null : <p className="rem-calendar__note">{t("rem.feed.secret")}</p>}
      </div>
      <div className="rem-calendar__actions">
        {url ? (
          <>
            <LinkButton icon="calendar" href={url.replace(/^https?:/, "webcal:")}>
              {t("rem.feed.subscribe")}
            </LinkButton>
            <Button variant="ghost" icon="copy" onClick={() => void copyText(url).then(() => toast.show({ message: t("rem.feed.copied"), tone: "success" }), () => undefined)}>
              {t("rem.feed.copy")}
            </Button>
          </>
        ) : (
          <Button variant="secondary" icon="calendar" onClick={() => void saveToCalendar(list, i18n)}>
            {t("rem.local.all")}
          </Button>
        )}
      </div>
    </section>
  );
}

/** Which document is it about? The rest is asked there, beside its pages and the dates on them. */
function PickDocument({ onClose }: { onClose: () => void }) {
  const { t, locale } = useI18n();
  const docs = useData((ds) => ds.allDocuments({ sort: "captured_at" }), []);
  const [filter, setFilter] = useState("");
  const wanted = filter.trim().toLowerCase();
  const found = (docs.data ?? []).filter((d) => !wanted || `${d.title} ${d.folderPath} ${d.tags.join(" ")}`.toLowerCase().includes(wanted));
  return (
    <Dialog open onClose={onClose} title={t("rem.pick.title")} closeLabel={t("shell.close")}>
      <TextField label={t("rem.pick.find")} hideLabel icon="search" type="search" placeholder={t("rem.pick.find")} value={filter} onChange={(e) => setFilter(e.currentTarget.value)} autoComplete="off" data-autofocus="" />
      <ul className="row-list rem-pick">
        {found.slice(0, 40).map((d) => (
          <li key={d.id}>
            <ListRow
              title={<span title={d.title}>{nameBeside(d.title, d.documentDate ?? d.capturedAt)}</span>}
              meta={`${dayLabel(d.documentDate ?? d.capturedAt, locale)} · ${displayPath(d.folderPath, t("misc.pathSep"))}`}
              thumbnail={<DocThumb doc={d} size="row" />}
              renderLink={(p) => <Link to={paths.doc(d.id, { reminder: "new" })} {...p} />}
            />
          </li>
        ))}
      </ul>
      {docs.data && !found.length ? <p className="muted">{t("rem.pick.none")}</p> : null}
    </Dialog>
  );
}
