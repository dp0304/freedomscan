import { useLayoutEffect, useMemo, useRef } from "react";
import { Link, useNavigate } from "react-router";
import { ownWords, USE_CASE_SHORTCUTS, type DocumentSummary, type Shortcut } from "@freedomscan/schema";
import { Badge, DocumentCard, Icon, ListRow, useToast } from "@freedomscan/ui";
import { paths, SHORTCUT_TARGETS, tk, toolInfo, toolPath, type ToolId } from "../../app/paths.ts";
import { useServices } from "../../app/services.tsx";
import { ArtIcon, Scene, type IconArt } from "../../components/Art.tsx";
import { dayLabel, DocFacts, nameBeside } from "../../components/docFacts.tsx";
import { DocThumb } from "../../components/DocThumb.tsx";
import { displayPath, FolderCard } from "../../components/folders.tsx";
import { SectionHeader } from "../../components/PageHeader.tsx";
import { useData } from "../../data/hooks.ts";
import { daysBetween, parseDate, useI18n } from "../../i18n/index.tsx";
import { isoDate } from "../../lib/dates.ts";
import { readDays } from "../../lib/reminders.ts";
import { useTouchDevice } from "../../lib/useMediaQuery.ts";
import { useScanAction, useShell } from "../../shell/ShellContext.tsx";
import { MoveHere } from "../settings/MoveHere.tsx";
import "./home.css";

const GENERIC_SHORTCUTS: Shortcut[] = ["scan", "sign", "id_front_back", "compress_to_size"];

export function homeShortcuts(uses: readonly string[], custom: Shortcut[] | null): { main: Shortcut[]; more: Shortcut[] } {
  if (custom?.length) return { main: custom.slice(0, 4), more: custom.slice(4) };
  const all: Shortcut[] = [];
  for (const u of uses) for (const s of USE_CASE_SHORTCUTS[u as keyof typeof USE_CASE_SHORTCUTS] ?? []) if (!all.includes(s)) all.push(s);
  if (!all.length) return { main: GENERIC_SHORTCUTS, more: [] };
  return { main: all.slice(0, 4), more: all.slice(4) };
}

/** Tools that fill the card up when the person's own shortcuts are fewer than eight. */
const POPULAR: readonly ToolId[] = ["pdf-to-word", "merge", "sign", "extract-text", "id-card", "compress", "translate-photo", "exam-clean", "pdf-to-excel", "watermark"];
const TOOL_SLOTS = 8;

interface HomeTool {
  key: string;
  art: IconArt;
  label: string;
  /** Where it leads; without it, it scans. */
  to?: string;
}

/** Before the first paper: the place where it will lie, and the way to put it there. */
function FirstPaper({ onUpload }: { onUpload: () => void }) {
  const { t } = useI18n();
  return (
    <div className="home-first">
      <button type="button" className="home-first__add" onClick={onUpload}>
        <Icon name="plus" size={22} />
        {t("home.firstPaper")}
      </button>
      {[1, 2, 3, 4, 5].map((n) => (
        <span key={n} aria-hidden="true" />
      ))}
    </div>
  );
}

/** The product in one picture: a crooked photo on a desk becomes a clean page. Files can be dropped anywhere in the app; here it says so. */
function DeskHero({ onUpload }: { onUpload: () => void }) {
  const { t } = useI18n();
  const scan = useScanAction();
  const touch = useTouchDevice();
  const buttons = [
    { icon: "upload" as const, label: t("home.hero.upload"), onClick: onUpload },
    { icon: scan.icon, label: scan.label, onClick: scan.onClick },
  ];
  // On a phone the camera comes first, at a computer the files that are there already.
  if (touch) buttons.reverse();
  return (
    <section className="desk-hero" aria-labelledby="home-hero">
      <Scene name="desk" className="desk-hero__wood" />
      <div className="desk-hero__pages" aria-hidden="true">
        <span className="desk-hero__raw">
          <Scene name="page_raw" />
          <i />
          <i />
          <i />
          <i />
        </span>
        <span className="desk-hero__clean">
          <Scene name="page_clean" />
        </span>
        <span className="desk-hero__arrow">
          <Icon name="arrowRight" size={18} strokeWidth={2.4} />
        </span>
      </div>
      <div className="desk-hero__text">
        <h2 id="home-hero" className="desk-hero__title">
          {t("home.hero.title")}
        </h2>
        <p className="desk-hero__body">{t(touch ? "home.hero.body" : "home.hero.drop")}</p>
        <div className="desk-hero__actions">
          {buttons.map((b, i) => (
            <button key={b.label} type="button" className={`desk-hero__btn${i ? "" : " desk-hero__btn--solid"}`} onClick={b.onClick}>
              <Icon name={b.icon} size={18} strokeWidth={2} />
              {b.label}
            </button>
          ))}
        </div>
      </div>
    </section>
  );
}

function ToolsRow({ tools }: { tools: readonly HomeTool[] }) {
  const { t } = useI18n();
  const { scan } = useShell();
  return (
    <section className="home-section" aria-labelledby="home-shortcuts">
      <SectionHeader
        id="home-shortcuts"
        title={t("home.shortcuts")}
        action={
          <Link to={paths.settings("home")} className="text-link">
            {t("home.customize")}
          </Link>
        }
      />
      <ul className="art-grid">
        {tools.map(({ key, art, label, to }) => {
          const tile = (
            <>
              <ArtIcon name={art} size={44} />
              <span>{label}</span>
            </>
          );
          return (
            <li key={key}>
              {to ? (
                <Link to={to} className="art-tile">
                  {tile}
                </Link>
              ) : (
                <button type="button" className="art-tile" onClick={scan}>
                  {tile}
                </button>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** Home: scanning, the tools somebody uses, recent documents, what needs you, folders. */
export default function HomeScreen() {
  const { t, labels, fmt, locale } = useI18n();
  const { prefs, updatePrefs, local, session } = useServices();
  const shell = useShell();
  const toast = useToast();
  const navigate = useNavigate();
  const all = useData((ds) => ds.allDocuments(), []);
  const recent = useData(async (ds) => (await ds.listDocuments({ sort: "captured_at", limit: 6 })).items, []);
  const strip = useRef<HTMLUListElement>(null);
  const newest = recent.data?.[0]?.id;
  // A browser holds on to the card it snapped to; a new one would stay out of sight to the left of it.
  useLayoutEffect(() => {
    if (strip.current) strip.current.scrollLeft = 0;
  }, [newest]);
  const review = useData<{ docs: DocumentSummary[]; total: number }>(async (ds, show) => {
    const docs = await ds.allDocuments({ needsReview: true }, (docs, total) => show({ docs, total }));
    return { docs, total: docs.length };
  }, []);
  const coming = useData(async (ds) => {
    const day = isoDate(new Date());
    // (what somebody has switched off is no news; without a server there is nothing to switch)
    const lines = (await readDays(ds, day, 60)).filter((l) => l.day >= day && (!l.r || l.r.enabled || !ds.calendarFeed));
    // There are questions to review on nearly every day to come: only the next one is news.
    const next = lines.find((l) => !l.r);
    return lines.filter((l) => l.r || l === next);
  }, []);
  const folders = useData((ds) => ds.listFolders(), []);
  const packets = useData((ds) => ds.listPackets(), []);
  const hasSamples = useData(async () => (local ? local.hasSamples() : false), [local]);

  const { main, more } = homeShortcuts(prefs.uses, prefs.homeShortcuts);
  const now = new Date();
  const hour = now.getHours();
  const greeting = t(hour >= 5 && hour < 12 ? "home.greetingMorning" : hour >= 12 && hour < 18 ? "home.greetingAfternoon" : "home.greetingEvening");
  const today = new Intl.DateTimeFormat(locale, { weekday: "long", month: "long", day: "numeric" }).format(now);
  const docsById = useMemo(() => new Map((all.data ?? []).map((d) => [d.id, d])), [all.data]);

  // Top-level folders with documents (counting subfolders), fullest first.
  const folderCards = useMemo(() => {
    const list = folders.data ?? [];
    const byId = new Map(list.map((f) => [f.id, f]));
    const rootOf = (id: string) => {
      let f = byId.get(id);
      while (f?.parentId) f = byId.get(f.parentId);
      return f;
    };
    const grouped = new Map<string, DocumentSummary[]>();
    for (const d of all.data ?? []) {
      const root = rootOf(d.folderId);
      const docs = root && grouped.get(root.id);
      if (docs) docs.push(d);
      else if (root) grouped.set(root.id, [d]);
    }
    return [...grouped.entries()]
      .map(([id, docs]) => ({ folder: byId.get(id)!, docs }))
      .sort((a, b) => b.docs.length - a.docs.length || a.folder.name.localeCompare(b.folder.name, locale))
      .slice(0, 8);
  }, [folders.data, all.data, locale]);

  // The person's shortcuts first (scanning has its own card), then the tools most people look for.
  const toolTile = (id: ToolId): HomeTool => ({ key: id, art: toolInfo(id)!.art, label: t(tk(id, "title")), to: toolPath(id) });
  const own = [...main, ...more]
    .filter((s) => s !== "scan")
    .map((s): HomeTool => {
      const target = SHORTCUT_TARGETS[s];
      return "tool" in target ? toolTile(target.tool) : { key: s, art: target.art, label: labels.shortcut(s), ...("href" in target ? { to: target.href } : {}) };
    });
  const tools = [...own, ...POPULAR.filter((id) => !own.some((o) => o.key === id)).map(toolTile)].slice(0, TOOL_SLOTS);

  const removeSamples = async () => {
    if (!local) return;
    await local.trashSamples();
    toast.show({ message: t("home.samplesRemoved"), tone: "success", action: { label: t("nav.trash"), onClick: () => navigate(paths.trash) } });
  };

  const reviewList = review.data?.docs ?? [];
  const days = coming.data ?? [];

  return (
    <div className="page page--home">
      <h1 className="fs-visually-hidden" tabIndex={-1} data-page-title="">
        {t("home.title")}
      </h1>
      <header className="home-greeting">
        <p className="home-greeting__title">{greeting}</p>
        <p className="home-greeting__date">{today}</p>
      </header>
      {session && !prefs.keepHere ? <MoveHere onLater={() => updatePrefs({ keepHere: true })} /> : null}

      <DeskHero onUpload={() => shell.openUpload()} />
      <ToolsRow tools={tools} />

      <section aria-labelledby="home-recent" className="home-section">
        <SectionHeader
          id="home-recent"
          title={t("home.recent")}
          note={
            local && hasSamples.data ? (
              <>
                {t("home.samples")}
                <button type="button" className="text-link" onClick={() => void removeSamples()}>
                  {t("home.removeSamples")}
                </button>
              </>
            ) : null
          }
          action={
            recent.data?.length ? (
              <Link to={paths.documents} className="text-link">
                {t("home.seeAll")}
              </Link>
            ) : null
          }
        />
        {recent.data && recent.data.length === 0 ? <FirstPaper onUpload={() => shell.openUpload()} /> : null}
        <ul className="home-recent" ref={strip}>
          {(recent.data ?? []).map((d) => (
            <li key={d.id}>
              <DocumentCard
                title={d.title}
                name={nameBeside(d.title, d.documentDate ?? d.capturedAt)}
                meta={<DocFacts doc={d} date={d.documentDate ?? d.capturedAt} />}
                thumbnail={<DocThumb doc={d} />}
                renderLink={(p) => <Link to={paths.doc(d.id)} {...p} />}
              />
            </li>
          ))}
        </ul>
      </section>

      {/* What needs somebody: nothing to say, no card. */}
      {reviewList.length || days.length ? (
        <div className="home-columns">
          {reviewList.length ? (
            <section aria-labelledby="home-review" className="home-card">
              <SectionHeader
                id="home-review"
                title={t("home.toReview")}
                count={review.data!.total}
                action={
                  <Link to={paths.review} className="text-link">
                    {t("home.seeAll")}
                  </Link>
                }
              />
              <ul className="row-list row-list--card">
                {reviewList.slice(0, 4).map((d) => (
                  <li key={d.id}>
                    <ListRow
                      title={<span title={d.title}>{nameBeside(d.title, d.documentDate ?? d.capturedAt)}</span>}
                      meta={`${dayLabel(d.documentDate ?? d.capturedAt, locale)} · ${displayPath(d.folderPath, t("misc.pathSep"))}`}
                      thumbnail={<DocThumb doc={d} size="row" />}
                      renderLink={(p) => <Link to={paths.doc(d.id)} {...p} />}
                    />
                  </li>
                ))}
              </ul>
            </section>
          ) : null}

          {days.length ? (
            <section aria-labelledby="home-expiring" className="home-card">
              <SectionHeader
                id="home-expiring"
                title={t("home.coming")}
                count={days.length}
                action={
                  <Link to={paths.reminders} className="text-link">
                    {t("home.seeAll")}
                  </Link>
                }
              />
              <ul className="row-list row-list--card">
                {days.slice(0, 4).map((l) => {
                  const left = daysBetween(now, parseDate(l.day));
                  const trailing = (
                    <Badge tone={left <= 30 ? "warning" : "neutral"} icon={left <= 30 ? "clock" : null}>
                      {t("home.daysLeft", { count: left })}
                    </Badge>
                  );
                  const { r } = l;
                  if (!r) {
                    return (
                      <li key={l.id}>
                        <ListRow
                          title={labels.reminder("mistake_review")}
                          thumbnail={<ArtIcon name={toolInfo("mistake-book")!.art} size={36} />}
                          meta={`${t("rem.questions", { count: l.questions })} · ${fmt.date(l.day)}`}
                          trailing={trailing}
                          renderLink={(p) => <Link to={paths.tool("mistake-book")} {...p} />}
                        />
                      </li>
                    );
                  }
                  const doc = r.documentId ? docsById.get(r.documentId) : undefined;
                  const words = ownWords(r, r.documentTitle);
                  return (
                    <li key={l.id}>
                      <ListRow
                        title={words ?? r.documentTitle ?? r.title}
                        {...(doc ? { thumbnail: <DocThumb doc={doc} size="row" /> } : { leadingIcon: r.kind === "passport_expiry" || r.kind === "id_expiry" ? "passport" : "clock" })}
                        meta={`${words ? r.documentTitle : labels.reminder(r.kind)} · ${fmt.date(l.day)}`}
                        trailing={trailing}
                        {...(r.documentId ? { renderLink: (p) => <Link to={paths.doc(r.documentId!)} {...p} /> } : {})}
                      />
                    </li>
                  );
                })}
              </ul>
            </section>
          ) : null}
        </div>
      ) : null}

      {packets.data?.length ? (
        <section aria-labelledby="home-packets" className="home-section">
          <SectionHeader id="home-packets" title={t("home.packetsInProgress")} />
          <ul className="row-list row-list--card home-card">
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

      {folderCards.length ? (
        <section aria-labelledby="home-folders" className="home-section">
          <SectionHeader
            id="home-folders"
            title={t("nav.folders")}
            action={
              <Link to={paths.documents} className="text-link">
                {t("home.seeAll")}
              </Link>
            }
          />
          <ul className="folder-grid">
            {folderCards.map(({ folder, docs }) => (
              <FolderCard key={folder.id} folder={folder} docs={docs} count={docs.length} />
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
