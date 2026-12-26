import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import type { DocumentSummary, Folder } from "@freedomscan/schema";
import { Button, DocumentCard, EmptyState, FilterChip, Icon, ListRow, MenuButton, SegmentedControl, useToast, type MenuItem } from "@freedomscan/ui";
import { paths } from "../../app/paths.ts";
import { useServices } from "../../app/services.tsx";
import { DocFacts, nameBeside } from "../../components/docFacts.tsx";
import { DocThumb } from "../../components/DocThumb.tsx";
import { displayPath } from "../../components/folders.tsx";
import { Place, usePlaceHeight } from "../../components/LongList.tsx";
import { SelectionBar, useMany, useSelection, useUndo } from "../../components/Many.tsx";
import { PageHeader, type PageAction } from "../../components/PageHeader.tsx";
import { DocGridSkeleton, ErrorState, useErrorText } from "../../components/states.tsx";
import { useData } from "../../data/hooks.ts";
import type { DataSource } from "../../data/types.ts";
import { useI18n } from "../../i18n/index.tsx";
import { monthKey } from "../../lib/dates.ts";
import { useReaderState } from "../../lib/read/reader.ts";
import { useMediaQuery, useTouchDevice } from "../../lib/useMediaQuery.ts";
import { useScanAction, useShell } from "../../shell/ShellContext.tsx";
import { RenameDialog } from "../document/dialogs.tsx";
import { useNoticeMove } from "../rules/useNoticeMove.ts";
import { waiting } from "../upload/waiting.ts";
import { ConfirmDialog, FolderDialog, MoveDialog, TagDialog } from "./dialogs.tsx";
import { DocumentPreviewPanel } from "./PreviewPanel.tsx";
import { ReceivedNotice } from "./ReceivedNotice.tsx";

type Sort = "document_date" | "captured_at" | "title";

interface Scope {
  folderId: string | null;
  smartId: string | null;
  tag: string | null;
  review: boolean;
  sensitive: boolean;
  expiring: boolean;
}

interface Shown {
  docs: DocumentSummary[];
  /** How many there are: more than `docs` while the rest of a long list is still on its way. */
  total: number;
  smartName?: string;
  smartQuery?: string;
  /** When each of them runs out, in the list of those that soon do. */
  due?: Map<string, string>;
}

async function loadDocs(ds: DataSource, scope: Scope, sort: Sort, show: (soFar: Shown) => void): Promise<Shown> {
  if (scope.smartId) {
    const smart = (await ds.listSmartFolders()).find((s) => s.id === scope.smartId);
    if (!smart) return { docs: [], total: 0 };
    const docs = await ds.searchAll(smart.query);
    return { docs, total: docs.length, smartName: smart.name, smartQuery: smart.query };
  }
  const q = {
    ...(scope.folderId ? { folderId: scope.folderId } : {}),
    ...(scope.tag ? { tag: scope.tag } : {}),
    ...(scope.review ? { needsReview: true } : {}),
    ...(scope.sensitive ? { sensitive: true } : {}),
    sort,
  };
  if (scope.expiring) {
    const due = new Map<string, string>();
    const [all, reminders] = await Promise.all([ds.allDocuments(q), ds.listReminders(60)]);
    // (a question of the mistake book is homework: nothing expires)
    for (const r of reminders) if (r.documentId && r.kind !== "mistake_review" && r.dueDate < (due.get(r.documentId) ?? "9")) due.set(r.documentId, r.dueDate);
    const docs = all.filter((d) => due.has(d.id)).sort((a, b) => due.get(a.id)!.localeCompare(due.get(b.id)!));
    return { docs, total: docs.length, due };
  }
  const docs = await ds.allDocuments(q, (docs, total) => show({ docs, total }));
  return { docs, total: docs.length };
}

/** The folder's parents, outermost first (for the breadcrumb). */
function ancestors(folder: Folder, all: Folder[]): Folder[] {
  const byId = new Map(all.map((f) => [f.id, f]));
  const out: Folder[] = [];
  let p = folder.parentId ? byId.get(folder.parentId) : undefined;
  while (p) {
    out.unshift(p);
    p = p.parentId ? byId.get(p.parentId) : undefined;
  }
  return out;
}

/** The more was changed with one press, the longer it takes to see that it was the wrong one. */
const UNDO_MS = 10_000;

/** Months with less than this share a row with the ones before them: a heading for a single document leaves most of the page empty. */
const FEW = 4;

/** `until`: the oldest month in the group. */
export function fullRows<D>(months: readonly { key: string; docs: D[] }[]): { key: string; until: string; docs: D[] }[] {
  const out: { key: string; until: string; docs: D[] }[] = [];
  for (const { key, docs } of months) {
    const last = out.at(-1);
    if (last && last.docs.length < FEW && key !== "none" && last.key !== "none") [last.docs, last.until] = [[...last.docs, ...docs], key];
    else out.push({ key, until: key, docs: [...docs] });
  }
  // A short last one goes up as well.
  const [before, end] = out.slice(-2);
  if (before && end && end.docs.length < FEW && end.key !== "none" && before.key !== "none" && before.until !== before.key) {
    [before.docs, before.until] = [[...before.docs, ...end.docs], end.until];
    out.pop();
  }
  return out;
}

/** Documents (§8.8.1): folders, smart folders, tags, grid/list, sort, month groups, filters, batch actions. */
export default function DocumentsScreen() {
  const { t, labels, locale } = useI18n();
  const { data, prefs, updatePrefs, session } = useServices();
  const shell = useShell();
  const scan = useScanAction();
  const touch = useTouchDevice();
  /** No room for a preview beside the list: a document opens at once. */
  const narrow = useMediaQuery("(max-width: 899px)");
  const toast = useToast();
  const noticeMove = useNoticeMove();
  const errorText = useErrorText();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const scope: Scope = {
    folderId: params.get("folder"),
    smartId: params.get("smart"),
    tag: params.get("tag"),
    review: params.get("review") === "1",
    sensitive: params.get("sensitive") === "1",
    expiring: params.get("expiring") === "1",
  };
  const sort = prefs.docsSort;
  const view = prefs.docsView;
  const result = useData<Shown>((ds, show) => loadDocs(ds, scope, sort, show), [scope.folderId, scope.smartId, scope.tag, scope.review, scope.sensitive, scope.expiring, sort]);
  const folders = useData((ds) => ds.listFolders(), []);
  const tags = useData((ds) => ds.listTags(), []);
  const { selected, selecting, setSelected, toggle } = useSelection();
  const { far, change } = useMany();
  const undo = useUndo();
  const [activeId, setActiveId] = useState<string | null>(null);
  const [dialog, setDialog] = useState<null | "move" | "tag" | "folder" | "editFolder" | "deleteFolder" | "trash" | "deleteSmart">(null);
  const [renaming, setRenaming] = useState<DocumentSummary | null>(null);

  const folder: Folder | undefined = folders.data?.find((f) => f.id === scope.folderId);
  const docs = result.data?.docs ?? [];
  const total = result.data?.total ?? 0;
  /** The beginning of a long list: the rest comes in a moment. */
  const partly = docs.length < total;
  const due = result.data?.due;
  /** Papers that came as pictures: a browser that could read them offers it above the list. */
  const mayRead = Boolean(session) && prefs.readText !== false;
  const unread = useMemo(() => (mayRead ? waiting(docs, folders.data ?? []).length : 0), [mayRead, docs, folders.data]);
  const reader = useReaderState();
  /** Whether it does is known a moment after the papers. They wait for it: it would push them down. */
  const held = unread > 0 && (!reader || !(folders.data || folders.error));
  const list = usePlaceHeight(`${view} ${docs.length > 0 && !held}`);
  const sep = t("misc.pathSep");

  const title =
    result.data?.smartName ??
    (folder ? folder.name : scope.expiring ? t("docs.expiringTitle") : scope.tag ? `#${scope.tag}` : scope.review ? t("home.toReview") : t("nav.allDocuments"));

  const setParam = (key: string, value: string | null) => {
    const next = new URLSearchParams(params);
    if (value === null) next.delete(key);
    else next.set(key, value);
    setParams(next);
    setSelected(new Set());
  };

  const groups = useMemo(() => {
    if (sort === "title" || due) return [{ key: "all", label: null as string | null, docs, from: 0 }];
    const out: { key: string; docs: DocumentSummary[] }[] = [];
    for (const d of docs) {
      // Undated documents (fresh scans) sit with the month they were scanned, as they are sorted.
      const date = sort === "captured_at" ? d.capturedAt : (d.documentDate ?? d.capturedAt);
      const key = date ? monthKey(date) : "none";
      let g = out.find((x) => x.key === key);
      if (!g) out.push((g = { key, docs: [] }));
      g.docs.push(d);
    }
    const middle = (key: string) => new Date(`${key}-15T12:00:00`);
    const label = new Intl.DateTimeFormat(locale, { year: "numeric", month: "long" });
    let from = 0;
    return fullRows(out).map((g) => ({ ...g, from: (from += g.docs.length) - g.docs.length, label: g.key === "none" ? t("docs.noDate") : [...new Set([g.until, g.key])].map((k) => label.format(middle(k))).join(" – ") }));
  }, [docs, due, sort, locale, t]);

  const ids = [...selected];

  // On a phone the row of filters scrolls: the one the list is filtered by stands in sight.
  const chips = useRef<HTMLDivElement>(null);
  const filteredBy = [scope.review, scope.sensitive, scope.expiring, scope.tag].join();
  useLayoutEffect(() => {
    const row = chips.current;
    const chip = row?.querySelector<HTMLElement>(".fs-chip--selected");
    if (!row || !chip) return;
    const [r, c] = [row.getBoundingClientRect(), chip.getBoundingClientRect()];
    if (c.left < r.left || c.right > r.right - 32) row.scrollLeft += c.left - r.left - 8;
  }, [filteredBy, selecting]);

  // A folder that was deleted meanwhile, or an old bookmark: neither an empty folder nor the whole library.
  const gone = dialog === null && (scope.folderId ? folders.data !== undefined && !folder : scope.smartId !== null && result.data !== undefined && result.data.smartName === undefined);
  if (gone) {
    return (
      <div className="page page--narrow">
        <EmptyState headingLevel={1} illustration="search" title={t("docs.goneFolder")} action={{ label: t("nav.allDocuments"), onClick: () => navigate(paths.documents) }} />
      </div>
    );
  }

  /** What was done is said, with the way back; what could not be done stays selected. */
  const batchDone = (failed: string[], message: (count: number) => string, back: (done: string[], tell: (count: number) => void) => Promise<unknown>) => {
    const not = new Set(failed);
    const done = ids.filter((id) => !not.has(id));
    setDialog(null);
    setSelected(not);
    if (done.length) toast.show({ message: message(done.length), tone: "success", ...(done.length > 1 ? { durationMs: UNDO_MS } : {}), action: undo(done.length, (tell) => back(done, tell)) });
    if (failed.length) toast.show({ message: t("err.someFailed", { count: failed.length }), tone: "error" });
    return done;
  };

  const moveTo = async (folderId: string) => {
    const from = new Map(docs.map((d) => [d.id, d.folderId]));
    const { failed } = (await change({ ids, action: "move", folderId })) ?? {};
    if (!failed) return;
    const dest = folders.data?.find((f) => f.id === folderId);
    let forget = async () => {};
    const done = batchDone(
      failed,
      (count) => t("saved.movedTo", { count, path: dest ? displayPath(dest.path, sep) : "" }),
      async (done, tell) => {
        // First of all: what it asks about has not happened.
        await forget();
        let behind = 0;
        for (const folderId of new Set(done.map((id) => from.get(id)!))) {
          const ids = done.filter((id) => from.get(id) === folderId);
          await data.batch({ ids, action: "move", folderId }, (n) => tell(behind + n));
          behind += ids.length;
        }
      },
    );
    // The third one of the same sort: a filing rule could do it.
    forget = noticeMove(docs.filter((d) => done.includes(d.id) && d.folderId !== folderId), folderId);
  };

  const tagWith = async (tag: string) => {
    const { failed } = (await change({ ids, action: "tag", addTags: [tag] })) ?? {};
    if (!failed) return;
    batchDone(
      failed,
      (count) => t("saved.tagged", { count, tag }),
      (done, tell) => data.batch({ ids: done, action: "tag", removeTags: [tag] }, tell),
    );
  };

  const trash = async () => {
    const { failed } = (await change({ ids, action: "delete" })) ?? {};
    if (!failed) return;
    const done = batchDone(
      failed,
      (count) => t("saved.trashed", { count }),
      (gone, tell) => data.batch({ ids: gone, action: "restore" }, tell),
    );
    if (activeId && done.includes(activeId)) setActiveId(null);
  };

  const active = docs.find((d) => d.id === activeId) ?? null;

  /** The day documents are in order by. */
  const dayOf = (d: DocumentSummary) => (sort === "captured_at" ? d.capturedAt : (d.documentDate ?? d.capturedAt));
  /** The day a document runs out is the one that counts in that list; its name keeps its own then. */
  const nameOf = (d: DocumentSummary) => nameBeside(d.title, due ? null : dayOf(d));
  const factsOf = (d: DocumentSummary) => <DocFacts doc={d} date={dayOf(d)} due={due?.get(d.id)} />;
  const placeOf = (d: DocumentSummary) => (scope.folderId ? labels.docType(d.type) : displayPath(d.folderPath, sep));
  const itemMenu = (d: DocumentSummary): MenuItem[] => [
    { id: "open", label: t("act.open"), icon: "external", onSelect: () => navigate(paths.doc(d.id)) },
    { id: "rename", label: t("act.rename"), icon: "pen", onSelect: () => setRenaming(d) },
    {
      id: "move",
      label: t("act.moveTo"),
      icon: "folder",
      onSelect: () => {
        setSelected(new Set([d.id]));
        setDialog("move");
      },
    },
    {
      id: "trash",
      label: t("act.delete"),
      icon: "trash",
      danger: true,
      separator: true,
      onSelect: () => {
        setSelected(new Set([d.id]));
        setDialog("trash");
      },
    },
  ];

  const actions: PageAction[] = [
    { id: "folder", label: t("act.newFolder"), icon: "plus", onSelect: () => setDialog("folder") },
    ...(folder && !folder.readOnly ? [{ id: "editFolder", label: t("docs.editFolder"), icon: "pen" as const, inMenu: true, onSelect: () => setDialog("editFolder") }] : []),
    // Documents are filed into the app's own folders by themselves, so those stay, like on the phone.
    ...(folder && !folder.readOnly && !folders.data!.some((f) => f.systemKey && (f.id === folder.id || f.path.startsWith(`${folder.path}/`)))
      ? [{ id: "deleteFolder", label: t("docs.deleteFolder"), icon: "trash" as const, variant: "danger" as const, inMenu: true, onSelect: () => setDialog("deleteFolder") }]
      : []),
    ...(scope.smartId ? [{ id: "deleteSmart", label: t("docs.deleteSmartFolder"), icon: "trash" as const, variant: "ghost" as const, onSelect: () => setDialog("deleteSmart") }] : []),
  ];
  const sortLabels: Record<Sort, string> = {
    document_date: t("docs.sortDocumentDate"),
    captured_at: t("docs.sortCapturedAt"),
    title: t("docs.sortTitle"),
  };
  const crumbs = folder ? ancestors(folder, folders.data ?? []) : [];
  const filtered = scope.review || scope.sensitive || scope.expiring || Boolean(scope.tag);
  /** An empty library: nothing to filter, sort or look at in another way. */
  const nothing = result.data !== undefined && docs.length === 0 && !filtered && !scope.folderId && !scope.smartId;

  return (
    <div className={`page page--docs${active ? " page--with-info" : ""}`}>
      <div className="docs-main">
        <PageHeader
          title={title}
          meta={result.data && !nothing ? `${t("docs.count", { count: total })}${result.data.smartQuery ? ` · ${result.data.smartQuery}` : ""}` : undefined}
          actions={actions}
        />

        {selecting ? (
          <div className="docs-bar docs-bar--selection">
            <SelectionBar count={selected.size} busy={far !== null} far={dialog ? null : far} onClear={() => setSelected(new Set())}>
              <Button size="sm" variant="tonal" icon="folder" disabled={far !== null} onClick={() => setDialog("move")}>
                {t("act.moveTo")}
              </Button>
              <Button size="sm" variant="tonal" icon="tag" disabled={far !== null} onClick={() => setDialog("tag")}>
                {t("act.tag")}
              </Button>
              <Button size="sm" variant="tonal" icon="trash" disabled={far !== null} onClick={() => void trash().catch((e: unknown) => toast.show({ message: errorText(e), tone: "error" }))}>
                {t("act.delete")}
              </Button>
              <Button size="sm" variant="ghost" disabled={partly || far !== null} onClick={() => setSelected(new Set(docs.map((d) => d.id)))}>
                {t("act.selectAll")}
              </Button>
            </SelectionBar>
          </div>
        ) : nothing ? null : (
          <div className="docs-bar" role="toolbar" aria-label={t("docs.filters")}>
            {crumbs.length ? (
              <nav className="breadcrumb" aria-label={t("nav.folders")}>
                <Link to={paths.documents}>{t("nav.allDocuments")}</Link>
                {crumbs.map((f) => (
                  <span key={f.id} className="breadcrumb__item">
                    <Icon name="chevronRight" size={12} strokeWidth={2} />
                    <Link to={paths.folder(f.id)}>{f.name}</Link>
                  </span>
                ))}
              </nav>
            ) : null}
            <div className="docs-bar__chips" ref={chips}>
              <FilterChip selected={scope.review} onChange={(on) => setParam("review", on ? "1" : null)} icon="warning">
                {t("docs.filterReview")}
              </FilterChip>
              <FilterChip selected={scope.sensitive} onChange={(on) => setParam("sensitive", on ? "1" : null)} icon="lock">
                {t("docs.filterSensitive")}
              </FilterChip>
              <FilterChip selected={scope.expiring} onChange={(on) => setParam("expiring", on ? "1" : null)} icon="clock">
                {t("docs.filterExpiring")}
              </FilterChip>
              {scope.tag ? (
                <FilterChip selected onRemove={() => setParam("tag", null)} removeLabel={t("act.remove")}>
                  {`#${scope.tag}`}
                </FilterChip>
              ) : (
                (tags.data ?? []).slice(0, 4).map((tg) => (
                  <FilterChip key={tg.name} selected={false} onChange={() => setParam("tag", tg.name)} icon="tag" count={tg.count}>
                    {tg.name}
                  </FilterChip>
                ))
              )}
            </div>
            <div className="docs-bar__view">
              {/* What runs out soon stands in the order it does. */}
              {scope.expiring ? null : (
                <MenuButton
                  label={`${t("docs.sort")}: ${sortLabels[sort]}`}
                  text={sortLabels[sort]}
                  icon="sort"
                  iconOnly={false}
                  caret
                  size="sm"
                  items={(Object.keys(sortLabels) as Sort[]).map((key) => ({
                    id: key,
                    label: sortLabels[key],
                    checked: key === sort,
                    onSelect: () => updatePrefs({ docsSort: key }),
                  }))}
                />
              )}
              <SegmentedControl
                label={t("docs.view")}
                size="sm"
                value={view}
                onChange={(v) => updatePrefs({ docsView: v })}
                options={[
                  { value: "grid", label: t("docs.viewGrid"), icon: "grid", iconOnly: true },
                  { value: "list", label: t("docs.viewList"), icon: "list", iconOnly: true },
                ]}
              />
            </div>
          </div>
        )}

        <div className="docs-content" ref={list}>
          {held ? null : <ReceivedNotice count={unread} />}
          {held || (result.loading && !result.data) ? <DocGridSkeleton view={view} /> : null}
          {result.error ? <ErrorState error={result.error} onRetry={result.reload} /> : null}
          {result.data && docs.length === 0 ? (
            filtered ? (
              <EmptyState illustration="search" title={t("docs.emptyFilterTitle")} action={{ label: t("docs.clearFilters"), onClick: () => setParams(scope.folderId ? { folder: scope.folderId } : {}) }} />
            ) : folder ? (
              <EmptyState
                illustration="documents"
                title={t("docs.emptyFolderTitle")}
                {...(touch || folder.readOnly ? {} : { description: t("docs.emptyFolderBody") })}
                action={folder.readOnly ? undefined : { label: t("shell.upload"), icon: "upload", onClick: () => shell.openUpload({ folderId: folder.id }) }}
              />
            ) : (
              <EmptyState
                illustration="documents"
                title={t("docs.emptyTitle")}
                description={t("docs.emptyBody")}
                action={scan}
                secondaryActions={[
                  { label: t("shell.upload"), icon: "upload", onClick: () => shell.openUpload() },
                  { label: t("docs.import"), icon: "download", onClick: () => navigate(paths.settings("storage")) },
                ]}
              />
            )
          ) : null}

          {(held ? [] : groups).map((g, n) =>
            g.docs.length ? (
              <section key={g.key} className="doc-group" aria-label={g.label ?? title}>
                {g.label ? (
                  <h2 className="doc-group__title">
                    {g.label}
                    {/* (the last month of a list that goes on may have more) */}
                    {partly && n === groups.length - 1 ? null : <span className="doc-group__count">{g.docs.length}</span>}
                  </h2>
                ) : null}
                {view === "grid" ? (
                  <ul className="doc-grid">
                    {g.docs.map((d, i) => (
                      <Place key={d.id} at={g.from + i} onDoubleClick={() => navigate(paths.doc(d.id))}>
                        {() => (
                          <DocumentCard
                            title={d.title}
                            name={nameOf(d)}
                            meta={factsOf(d)}
                            thumbnail={<DocThumb doc={d} />}
                            actions={<MenuButton label={`${t("act.more")}: ${d.title}`} size="sm" items={itemMenu(d)} />}
                            selectable={selecting}
                            selected={selected.has(d.id)}
                            onSelectedChange={(on) => toggle(d.id, on)}
                            selectLabel={t("docs.selectDoc", { title: d.title })}
                            active={activeId === d.id}
                            onOpen={() => (narrow ? navigate(paths.doc(d.id)) : setActiveId(d.id))}
                          />
                        )}
                      </Place>
                    ))}
                  </ul>
                ) : (
                  <ul className={`row-list row-list--docs${selecting ? " row-list--selecting" : ""}`}>
                    {g.docs.map((d, i) => (
                      <Place key={d.id} at={g.from + i} onDoubleClick={() => navigate(paths.doc(d.id))}>
                        {() => (
                          <ListRow
                            title={<span title={d.title}>{nameOf(d)}</span>}
                            meta={
                              <>
                                <span className="doc-row__place">{placeOf(d)}</span>
                                {factsOf(d)}
                              </>
                            }
                            thumbnail={<DocThumb doc={d} size="row" />}
                            badges={factsOf(d)}
                            selectable
                            selected={selected.has(d.id)}
                            onSelectedChange={(on) => toggle(d.id, on)}
                            selectLabel={t("docs.selectDoc", { title: d.title })}
                            active={activeId === d.id}
                            onOpen={() => (narrow ? navigate(paths.doc(d.id)) : setActiveId(d.id))}
                            trailing={<MenuButton label={`${t("act.more")}: ${d.title}`} size="sm" items={itemMenu(d)} />}
                          />
                        )}
                      </Place>
                    ))}
                  </ul>
                )}
              </section>
            ) : null,
          )}
          {partly ? (
            <div className="doc-group">
              <DocGridSkeleton view={view} />
            </div>
          ) : null}
        </div>
      </div>

      {active ? <DocumentPreviewPanel doc={active} onClose={() => setActiveId(null)} /> : null}

      {dialog === "move" && folders.data ? <MoveDialog open count={selected.size} folders={folders.data} initial={scope.folderId ?? undefined} far={far} onClose={() => setDialog(null)} onMove={moveTo} /> : null}
      {renaming ? (
        <RenameDialog
          open
          title={renaming.title}
          onClose={() => setRenaming(null)}
          onRename={async (title) => {
            await data.updateDocument(renaming.id, { title });
            setRenaming(null);
            toast.show({ message: t("saved.renamed"), tone: "success" });
          }}
        />
      ) : null}
      {dialog === "tag" ? <TagDialog open count={selected.size} suggestions={(tags.data ?? []).map((x) => x.name)} far={far} onClose={() => setDialog(null)} onTag={tagWith} /> : null}
      {dialog === "trash" ? (
        <ConfirmDialog
          open
          title={t("act.delete")}
          body={t("doc.moveToTrashConfirm", { title: docs.find((d) => selected.has(d.id))?.title ?? "" })}
          confirmLabel={t("act.delete")}
          danger
          onClose={() => setDialog(null)}
          onConfirm={trash}
        />
      ) : null}
      {dialog === "deleteSmart" && scope.smartId ? (
        <ConfirmDialog
          open
          title={t("docs.deleteSmartFolder")}
          confirmLabel={t("act.remove")}
          danger
          onClose={() => setDialog(null)}
          onConfirm={async () => {
            await data.deleteSmartFolder(scope.smartId!);
            setDialog(null);
            navigate(paths.documents);
          }}
        />
      ) : null}
      {dialog === "folder" && folders.data ? (
        <FolderDialog
          open
          folders={folders.data}
          parentId={folder?.readOnly ? null : scope.folderId}
          onClose={() => setDialog(null)}
          onSave={async (input) => {
            const f = await data.createFolder(input);
            setDialog(null);
            toast.show({ message: t("saved.folderCreated", { path: displayPath(f.path, sep) }), tone: "success" });
            navigate(paths.folder(f.id));
          }}
        />
      ) : null}
      {dialog === "editFolder" && folder ? (
        <FolderDialog
          open
          folders={folders.data!}
          folder={folder}
          parentId={folder.parentId}
          onClose={() => setDialog(null)}
          onSave={async (input) => {
            const f = await data.updateFolder(folder.id, input);
            setDialog(null);
            toast.show({ message: t("saved.folder", { path: displayPath(f.path, sep) }), tone: "success" });
          }}
        />
      ) : null}
      {dialog === "deleteFolder" && folder ? (
        <ConfirmDialog
          open
          title={t("docs.deleteFolderTitle", { name: folder.name })}
          body={t("docs.deleteFolderBody", { to: labels.folderKey("inbox") })}
          confirmLabel={t("docs.deleteFolder")}
          danger
          onClose={() => setDialog(null)}
          onConfirm={async () => {
            const { moved } = await data.deleteFolder(folder.id);
            setDialog(null);
            toast.show({ message: t(moved ? "saved.folderDeletedMoved" : "saved.folderDeleted", { name: folder.name, count: moved, to: labels.folderKey("inbox") }), tone: "success" });
            navigate(folder.parentId ? paths.folder(folder.parentId) : paths.documents);
          }}
        />
      ) : null}
    </div>
  );
}
