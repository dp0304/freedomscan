import { useMemo, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import type { DocumentSummary, Folder } from "@freedomscan/schema";
import { Badge, Button, DocumentCard, EmptyState, FilterChip, Icon, ListRow, MenuButton, SegmentedControl, SelectField, useToast } from "@freedomscan/ui";
import { paths } from "../../app/paths.ts";
import { useServices } from "../../app/services.tsx";
import { DocThumb } from "../../components/DocThumb.tsx";
import { displayPath } from "../../components/folders.tsx";
import { PageHeader } from "../../components/PageHeader.tsx";
import { ErrorState, Loading, useErrorText } from "../../components/states.tsx";
import { useData } from "../../data/hooks.ts";
import type { DataSource } from "../../data/types.ts";
import { useI18n } from "../../i18n/index.tsx";
import { monthKey } from "../../lib/dates.ts";
import { useShell } from "../../shell/ShellContext.tsx";
import { ConfirmDialog, MoveDialog, NewFolderDialog, TagDialog } from "./dialogs.tsx";
import { DocumentPreviewPanel } from "./PreviewPanel.tsx";

type Sort = "document_date" | "captured_at" | "title";

interface Scope {
  folderId: string | null;
  smartId: string | null;
  tag: string | null;
  review: boolean;
  sensitive: boolean;
  expiring: boolean;
}

async function loadDocs(ds: DataSource, scope: Scope, sort: Sort): Promise<{ docs: DocumentSummary[]; smartName?: string; smartQuery?: string }> {
  if (scope.smartId) {
    const smart = (await ds.listSmartFolders()).find((s) => s.id === scope.smartId);
    if (!smart) return { docs: [] };
    const res = await ds.search({ q: smart.query, limit: 500 });
    return { docs: res.hits.map((h) => h.document), smartName: smart.name, smartQuery: smart.query };
  }
  const page = await ds.listDocuments({
    ...(scope.folderId ? { folderId: scope.folderId } : {}),
    ...(scope.tag ? { tag: scope.tag } : {}),
    ...(scope.review ? { needsReview: true } : {}),
    sort,
    limit: 1000,
  });
  let docs = page.items;
  if (scope.sensitive) docs = docs.filter((d) => d.sensitivity === "sensitive");
  if (scope.expiring) {
    const ids = new Set((await ds.listReminders(60)).map((r) => r.documentId));
    docs = docs.filter((d) => ids.has(d.id));
  }
  return { docs };
}

/** Documents (§8.8.1): folders, smart folders, tags, list/grid, sort, month groups, filters, batch actions. */
export default function DocumentsScreen() {
  const { t, labels, fmt, locale } = useI18n();
  const { data, prefs, updatePrefs } = useServices();
  const shell = useShell();
  const toast = useToast();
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
  const result = useData((ds) => loadDocs(ds, scope, sort), [scope.folderId, scope.smartId, scope.tag, scope.review, scope.sensitive, scope.expiring, sort]);
  const folders = useData((ds) => ds.listFolders(), []);
  const tags = useData((ds) => ds.listTags(), []);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [activeId, setActiveId] = useState<string | null>(null);
  const [dialog, setDialog] = useState<null | "move" | "tag" | "folder" | "trash" | "deleteSmart">(null);

  const folder: Folder | undefined = folders.data?.find((f) => f.id === scope.folderId);
  const docs = result.data?.docs ?? [];
  const sep = t("misc.pathSep");

  const title = result.data?.smartName ?? (folder ? folder.name : scope.expiring ? t("docs.expiringTitle") : scope.tag ? `#${scope.tag}` : t("nav.allDocuments"));

  const setParam = (key: string, value: string | null) => {
    const next = new URLSearchParams(params);
    if (value === null) next.delete(key);
    else next.set(key, value);
    setParams(next);
    setSelected(new Set());
  };

  const groups = useMemo(() => {
    if (sort === "title") return [{ key: "all", label: null as string | null, docs }];
    const out: { key: string; label: string | null; docs: DocumentSummary[] }[] = [];
    for (const d of docs) {
      const date = sort === "captured_at" ? d.capturedAt : d.documentDate;
      const key = date ? monthKey(date) : "none";
      let g = out.find((x) => x.key === key);
      if (!g) {
        const label = key === "none" ? t("docs.noDate") : new Intl.DateTimeFormat(locale, { year: "numeric", month: "long" }).format(new Date(`${key}-15T12:00:00`));
        g = { key, label, docs: [] };
        out.push(g);
      }
      g.docs.push(d);
    }
    return out;
  }, [docs, sort, locale, t]);

  const toggle = (id: string, on: boolean) => {
    setSelected((s) => {
      const next = new Set(s);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  };
  const ids = [...selected];
  const selecting = selected.size > 0;

  const moveTo = async (folderId: string) => {
    const before = docs.filter((d) => selected.has(d.id)).map((d) => ({ id: d.id, folderId: d.folderId }));
    try {
      await data.batch({ ids, action: "move", folderId });
      const dest = folders.data?.find((f) => f.id === folderId);
      setDialog(null);
      setSelected(new Set());
      toast.show({
        message: t("saved.movedTo", { count: before.length, path: dest ? displayPath(dest.path, sep) : "" }),
        tone: "success",
        action: {
          label: t("act.undo"),
          onClick: () => {
            void Promise.all(before.map((b) => data.updateDocument(b.id, { folderId: b.folderId })));
          },
        },
      });
    } catch (e) {
      toast.show({ message: errorText(e), tone: "error" });
    }
  };

  const tagWith = async (tag: string) => {
    try {
      await data.batch({ ids, action: "tag", addTags: [tag] });
      const count = ids.length;
      const undoIds = ids;
      setDialog(null);
      setSelected(new Set());
      toast.show({
        message: t("saved.tagged", { count, tag }),
        tone: "success",
        action: { label: t("act.undo"), onClick: () => void data.batch({ ids: undoIds, action: "tag", removeTags: [tag] }) },
      });
    } catch (e) {
      toast.show({ message: errorText(e), tone: "error" });
    }
  };

  const trash = async () => {
    const undoIds = ids;
    try {
      await data.batch({ ids, action: "delete" });
      setDialog(null);
      setSelected(new Set());
      if (activeId && undoIds.includes(activeId)) setActiveId(null);
      toast.show({
        message: t("saved.trashed", { count: undoIds.length }),
        tone: "success",
        action: { label: t("act.undo"), onClick: () => void Promise.all(undoIds.map((id) => data.restoreDocument(id))) },
      });
    } catch (e) {
      toast.show({ message: errorText(e), tone: "error" });
    }
  };

  const active = docs.find((d) => d.id === activeId) ?? null;

  const badgesFor = (d: DocumentSummary) => (
    <>
      {d.needsReview ? (
        <Badge tone="warning" icon="warning">
          {t("docs.badge.review")}
        </Badge>
      ) : null}
      {d.sensitivity === "sensitive" ? (
        <Badge tone="neutral" icon="lock">
          {t("docs.badge.sensitive")}
        </Badge>
      ) : null}
    </>
  );
  const metaFor = (d: DocumentSummary) =>
    t("docs.meta", {
      date: d.documentDate ? fmt.date(d.documentDate) : fmt.date(d.capturedAt),
      folder: scope.folderId ? labels.docType(d.type) : displayPath(d.folderPath, sep),
    });

  return (
    <div className={`page page--docs${active ? " page--with-info" : ""}`}>
      <div className="docs-main">
        <PageHeader
          title={title}
          subtitle={result.data ? `${t("docs.count", { count: docs.length })}${result.data.smartQuery ? ` · ${result.data.smartQuery}` : ""}` : undefined}
          actions={
            <>
              <Button variant="secondary" icon="plus" onClick={() => setDialog("folder")}>
                {t("act.newFolder")}
              </Button>
              {scope.smartId ? (
                <Button variant="text" icon="trash" onClick={() => setDialog("deleteSmart")}>
                  {t("docs.deleteSmartFolder")}
                </Button>
              ) : null}
            </>
          }
        />

        <div className="docs-toolbar" role="toolbar" aria-label={t("docs.filters")}>
          <div className="docs-toolbar__chips">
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
          <div className="docs-toolbar__view">
            <SelectField
              label={t("docs.sort")}
              hideLabel
              value={sort}
              onChange={(e) => updatePrefs({ docsSort: e.currentTarget.value as Sort })}
              options={[
                { value: "document_date", label: `${t("docs.sort")}: ${t("docs.sortDocumentDate")}` },
                { value: "captured_at", label: `${t("docs.sort")}: ${t("docs.sortCapturedAt")}` },
                { value: "title", label: `${t("docs.sort")}: ${t("docs.sortTitle")}` },
              ]}
            />
            <SegmentedControl
              label={t("docs.view")}
              size="sm"
              value={view}
              onChange={(v) => updatePrefs({ docsView: v })}
              options={[
                { value: "list", label: t("docs.viewList"), icon: "list", iconOnly: true },
                { value: "grid", label: t("docs.viewGrid"), icon: "grid", iconOnly: true },
              ]}
            />
          </div>
        </div>

        {selecting ? (
          <div className="batch-bar" role="region" aria-label={t("docs.batchActions")}>
            <span className="batch-bar__count" aria-live="polite">
              {t("docs.selected", { count: selected.size })}
            </span>
            <Button size="sm" variant="secondary" icon="folder" onClick={() => setDialog("move")}>
              {t("act.moveTo")}
            </Button>
            <Button size="sm" variant="secondary" icon="tag" onClick={() => setDialog("tag")}>
              {t("act.tag")}
            </Button>
            <Button size="sm" variant="secondary" icon="trash" onClick={() => void trash()}>
              {t("act.delete")}
            </Button>
            <Button size="sm" variant="text" onClick={() => setSelected(new Set(docs.map((d) => d.id)))}>
              {t("act.selectAll")}
            </Button>
            <Button size="sm" variant="text" onClick={() => setSelected(new Set())}>
              {t("act.clearSelection")}
            </Button>
          </div>
        ) : null}

        {result.loading && !result.data ? <Loading /> : null}
        {result.error ? <ErrorState error={result.error} onRetry={result.reload} /> : null}
        {result.data && docs.length === 0 ? (
          scope.review || scope.sensitive || scope.expiring || scope.tag ? (
            <EmptyState illustration="search" title={t("docs.emptyFilterTitle")} action={{ label: t("docs.clearFilters"), onClick: () => setParams(scope.folderId ? { folder: scope.folderId } : {}) }} />
          ) : folder ? (
            <EmptyState
              illustration="documents"
              title={t("docs.emptyFolderTitle")}
              description={t("docs.emptyFolderBody")}
              action={{ label: t("shell.upload"), icon: "upload", onClick: () => shell.openUpload({ folderId: folder.id }) }}
            />
          ) : (
            <EmptyState
              illustration="documents"
              title={t("docs.emptyTitle")}
              description={t("docs.emptyBody")}
              action={{ label: t("shell.scanWithPhone"), icon: "qr", onClick: () => shell.openHandoff() }}
              secondaryActions={[
                { label: t("shell.upload"), icon: "upload", onClick: () => shell.openUpload() },
                { label: t("docs.import"), icon: "download", onClick: () => navigate(paths.settings("storage")) },
              ]}
            />
          )
        ) : null}

        {groups.map((g) =>
          g.docs.length ? (
            <section key={g.key} className="doc-group" aria-label={g.label ?? title}>
              {g.label ? <h2 className="doc-group__title">{g.label}</h2> : null}
              {view === "grid" ? (
                <ul className="doc-grid">
                  {g.docs.map((d) => (
                    <li key={d.id} onDoubleClick={() => navigate(paths.doc(d.id))}>
                      <DocumentCard
                        title={d.title}
                        meta={metaFor(d)}
                        thumbnail={<DocThumb doc={d} />}
                        badges={badgesFor(d)}
                        selectable={selecting}
                        selected={selected.has(d.id)}
                        onSelectedChange={(on) => toggle(d.id, on)}
                        selectLabel={t("docs.selectDoc", { title: d.title })}
                        active={activeId === d.id}
                        onOpen={() => setActiveId(d.id)}
                      />
                    </li>
                  ))}
                </ul>
              ) : (
                <ul className="row-list row-list--docs">
                  {g.docs.map((d) => (
                    <li key={d.id} onDoubleClick={() => navigate(paths.doc(d.id))}>
                      <ListRow
                        title={d.title}
                        meta={metaFor(d)}
                        thumbnail={<DocThumb doc={d} size="row" />}
                        badges={badgesFor(d)}
                        selectable
                        selected={selected.has(d.id)}
                        onSelectedChange={(on) => toggle(d.id, on)}
                        selectLabel={t("docs.selectDoc", { title: d.title })}
                        active={activeId === d.id}
                        onOpen={() => setActiveId(d.id)}
                        trailing={
                          <MenuButton
                            label={`${t("act.more")}: ${d.title}`}
                            size="sm"
                            items={[
                              { id: "open", label: t("act.open"), icon: "external", onSelect: () => navigate(paths.doc(d.id)) },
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
                                onSelect: () => {
                                  setSelected(new Set([d.id]));
                                  setDialog("trash");
                                },
                              },
                            ]}
                          />
                        }
                      />
                    </li>
                  ))}
                </ul>
              )}
            </section>
          ) : null,
        )}
        {folder ? (
          <p className="docs-footer">
            <Icon name="folder" size={16} /> {displayPath(folder.path, sep)} ·{" "}
            <Link to={paths.documents} className="text-link">
              {t("nav.allDocuments")}
            </Link>
          </p>
        ) : null}
      </div>

      {active ? <DocumentPreviewPanel doc={active} onClose={() => setActiveId(null)} /> : null}

      {dialog === "move" && folders.data ? <MoveDialog open count={selected.size} folders={folders.data} initial={scope.folderId ?? undefined} onClose={() => setDialog(null)} onMove={moveTo} /> : null}
      {dialog === "tag" ? <TagDialog open count={selected.size} suggestions={(tags.data ?? []).map((x) => x.name)} onClose={() => setDialog(null)} onTag={tagWith} /> : null}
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
        <NewFolderDialog
          open
          folders={folders.data}
          parentId={scope.folderId}
          onClose={() => setDialog(null)}
          onCreate={async (input) => {
            const f = await data.createFolder(input);
            setDialog(null);
            toast.show({ message: t("saved.folderCreated", { path: displayPath(f.path, sep) }), tone: "success" });
            navigate(paths.folder(f.id));
          }}
        />
      ) : null}
    </div>
  );
}
