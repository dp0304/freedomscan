import { useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router";
import { USE_CASE_SHORTCUTS, type Shortcut } from "@freedomscan/schema";
import { Badge, Banner, Button, Icon, ListRow, useToast } from "@freedomscan/ui";
import { paths, SHORTCUT_TARGETS } from "../../app/paths.ts";
import { useServices } from "../../app/services.tsx";
import { DocThumb } from "../../components/DocThumb.tsx";
import { displayPath } from "../../components/folders.tsx";
import { SectionHeader } from "../../components/PageHeader.tsx";
import { useData } from "../../data/hooks.ts";
import { daysBetween, parseDate, useI18n } from "../../i18n/index.tsx";
import { useShell } from "../../shell/ShellContext.tsx";

const GENERIC_SHORTCUTS: Shortcut[] = ["scan", "sign", "id_front_back", "compress_to_size"];

export function homeShortcuts(uses: readonly string[], custom: Shortcut[] | null): { main: Shortcut[]; more: Shortcut[] } {
  if (custom?.length) return { main: custom.slice(0, 4), more: custom.slice(4) };
  const all: Shortcut[] = [];
  for (const u of uses) for (const s of USE_CASE_SHORTCUTS[u as keyof typeof USE_CASE_SHORTCUTS] ?? []) if (!all.includes(s)) all.push(s);
  if (!all.length) return { main: GENERIC_SHORTCUTS, more: [] };
  return { main: all.slice(0, 4), more: all.slice(4) };
}

/** Home (§7.4, §13.3): search, four shortcuts for what you use it for, to review, expiring, recent. */
export default function HomeScreen() {
  const { t, labels, fmt } = useI18n();
  const { prefs, local } = useServices();
  const shell = useShell();
  const toast = useToast();
  const navigate = useNavigate();
  const [q, setQ] = useState("");
  const [showMore, setShowMore] = useState(false);
  const recent = useData(async (ds) => (await ds.listDocuments({ sort: "captured_at", limit: 6 })).items, []);
  const review = useData(async (ds) => (await ds.listDocuments({ needsReview: true, limit: 50 })).items, []);
  const reminders = useData((ds) => ds.listReminders(60), []);
  const docsById = useData(async (ds) => new Map((await ds.listDocuments({ limit: 1000 })).items.map((d) => [d.id, d])), []);
  const packets = useData((ds) => ds.listPackets(), []);
  const hasSamples = useData(async () => (local ? local.hasSamples() : false), [local]);

  const { main, more } = homeShortcuts(prefs.uses, prefs.homeShortcuts);
  const now = new Date();

  const onSearch = (e: FormEvent) => {
    e.preventDefault();
    navigate(paths.search(q.trim()));
  };

  const runShortcut = (s: Shortcut) => {
    const target = SHORTCUT_TARGETS[s];
    if (target.action === "handoff") shell.openHandoff();
    else if (target.action === "upload") shell.openUpload();
    else if (target.href) navigate(target.href);
  };

  const removeSamples = async () => {
    if (!local) return;
    await local.trashSamples();
    toast.show({ message: t("home.samplesRemoved"), tone: "success", action: { label: t("nav.trash"), onClick: () => navigate(paths.trash) } });
  };

  return (
    <div className="page page--home">
      <h1 className="fs-visually-hidden" tabIndex={-1} data-page-title="">
        {t("home.title")}
      </h1>
      {local && hasSamples.data ? (
        <Banner tone="info" action={{ label: t("home.removeSamples"), onClick: () => void removeSamples() }}>
          {t("home.welcomeLocal")}
        </Banner>
      ) : null}

      <form role="search" className="home-search" onSubmit={onSearch}>
        <label htmlFor="home-search" className="fs-visually-hidden">
          {t("home.searchLabel")}
        </label>
        <Icon name="search" size={22} />
        <input id="home-search" type="search" value={q} onChange={(e) => setQ(e.currentTarget.value)} placeholder={t("shell.searchPlaceholder")} enterKeyHint="search" />
      </form>

      <section aria-labelledby="home-shortcuts" className="home-section">
        <SectionHeader
          id="home-shortcuts"
          title={t("home.shortcuts")}
          action={
            <Link to={paths.settings("home")} className="text-link">
              {t("home.customize")}
            </Link>
          }
        />
        <ul className="shortcut-grid">
          {[...main, ...(showMore ? more : [])].map((s) => (
            <li key={s}>
              <button type="button" className="shortcut" onClick={() => runShortcut(s)}>
                <span className="shortcut__icon" aria-hidden="true">
                  <Icon name={SHORTCUT_TARGETS[s].icon} size={24} />
                </span>
                <span className="shortcut__label">{labels.shortcut(s)}</span>
              </button>
            </li>
          ))}
        </ul>
        {more.length ? (
          <Button variant="text" size="sm" iconEnd={showMore ? "chevronUp" : "chevronDown"} aria-expanded={showMore} onClick={() => setShowMore((v) => !v)}>
            {t("home.moreShortcuts")}
          </Button>
        ) : null}
      </section>

      <div className="home-columns">
        <section aria-labelledby="home-review" className="home-section">
          <SectionHeader
            id="home-review"
            title={t("home.toReviewCount", { count: review.data?.length ?? 0 })}
            action={
              review.data?.length ? (
                <Link to={paths.review} className="text-link">
                  {t("home.seeAll")}
                </Link>
              ) : null
            }
          />
          {review.data && review.data.length === 0 ? <p className="muted">{t("home.nothingToReview")}</p> : null}
          <ul className="row-list">
            {(review.data ?? []).slice(0, 4).map((d) => (
              <li key={d.id}>
                <ListRow
                  title={d.title}
                  meta={`${labels.docType(d.type)} · ${displayPath(d.folderPath, t("misc.pathSep"))}`}
                  thumbnail={<DocThumb doc={d} size="row" />}
                  badges={<Badge tone="warning" icon="warning">{t("docs.badge.review")}</Badge>}
                  renderLink={(p) => <Link to={paths.doc(d.id)} {...p} />}
                />
              </li>
            ))}
          </ul>
        </section>

        <section aria-labelledby="home-expiring" className="home-section">
          <SectionHeader
            id="home-expiring"
            title={t("home.expiring")}
            action={
              <Link to={paths.expiring} className="text-link">
                {t("home.seeAll")}
              </Link>
            }
          />
          {reminders.data && reminders.data.length === 0 ? <p className="muted">{t("home.nothingExpiring")}</p> : null}
          <ul className="row-list">
            {(reminders.data ?? []).slice(0, 5).map((r) => {
              const days = daysBetween(now, parseDate(r.dueDate));
              const doc = r.documentId ? docsById.data?.get(r.documentId) : undefined;
              return (
                <li key={r.id}>
                  <ListRow
                    title={doc?.title ?? r.title}
                    leadingIcon={r.kind === "passport_expiry" || r.kind === "id_expiry" ? "passport" : "clock"}
                    meta={`${labels.reminder(r.kind)} · ${fmt.date(r.dueDate)}`}
                    trailing={<Badge tone={days <= 30 ? "warning" : "neutral"}>{t("home.daysLeft", { count: days })}</Badge>}
                    {...(r.documentId ? { renderLink: (p) => <Link to={paths.doc(r.documentId!)} {...p} /> } : {})}
                  />
                </li>
              );
            })}
          </ul>
        </section>
      </div>

      {packets.data?.length ? (
        <section aria-labelledby="home-packets" className="home-section">
          <SectionHeader id="home-packets" title={t("home.packetsInProgress")} />
          <ul className="row-list">
            {packets.data.slice(0, 3).map((p) => {
              const found = p.items.filter((i) => i.status === "found").length;
              return (
                <li key={p.id}>
                  <ListRow title={p.title} leadingIcon="packet" meta={`${found}/${p.items.length}`} renderLink={(props) => <Link to={paths.packet(p.id)} {...props} />} />
                </li>
              );
            })}
          </ul>
        </section>
      ) : null}

      <section aria-labelledby="home-recent" className="home-section">
        <SectionHeader
          id="home-recent"
          title={t("home.recent")}
          action={
            <Link to={paths.documents} className="text-link">
              {t("home.seeAll")}
            </Link>
          }
        />
        {recent.data && recent.data.length === 0 ? <p className="muted">{t("home.noRecent")}</p> : null}
        <ul className="row-list">
          {(recent.data ?? []).map((d) => (
            <li key={d.id}>
              <ListRow
                title={d.title}
                meta={`${d.documentDate ? fmt.date(d.documentDate) : fmt.date(d.capturedAt)} · ${displayPath(d.folderPath, t("misc.pathSep"))}`}
                thumbnail={<DocThumb doc={d} size="row" />}
                renderLink={(p) => <Link to={paths.doc(d.id)} {...p} />}
              />
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
