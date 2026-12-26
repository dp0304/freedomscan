import { useMemo, useState, type CSSProperties, type ReactNode } from "react";
import { Link, useLocation, useSearchParams } from "react-router";
import type { DefaultFolderKey, DocumentSummary, Folder, SmartFolder } from "@freedomscan/schema";
import { Button, Icon, type IconName } from "@freedomscan/ui";
import { folderHue } from "@freedomscan/ui/hues";
import { paths } from "../app/paths.ts";
import { useServices } from "../app/services.tsx";
import { BrandTile } from "../components/Brand.tsx";
import { folderTree } from "../components/folders.tsx";
import { useData } from "../data/hooks.ts";
import { useI18n } from "../i18n/index.tsx";
import { useWaitingRequests } from "../features/requests/waiting.ts";
import { useScanAction, useShell } from "./ShellContext.tsx";

/** Top-level folders shown before "Show all (n)": so few that everything below them stands in a window 800 high. */
const FOLDER_LIMIT = 5;

const book = paths.tool("mistake-book");

const FOLDER_ICON: Partial<Record<DefaultFolderKey, IconName>> = {
  inbox: "inbox",
  ids: "idCard",
  id_photos: "portrait",
  finance: "receipt",
  finance_receipts: "receipt",
  finance_bills: "mail",
  finance_bank_statements: "table",
  home: "key",
  insurance: "shield",
  study: "book",
  notes: "pen",
  handouts: "pages",
  mistakes: "book",
  tax: "form",
  tax_year: "calendar",
  warranties: "stamp",
  work_contracts: "pen",
  work_invoices: "receipt",
  work_expense_receipts: "receipt",
  archive: "layers",
  family_shared: "users",
  packets: "packet",
};

export function folderIcon(f: Pick<Folder, "systemKey" | "shared">): IconName {
  if (f.shared) return "users";
  return (f.systemKey && FOLDER_ICON[f.systemKey]) || "folder";
}

function Count({ value }: { value: number | undefined }) {
  const { fmt } = useI18n();
  return value ? <span className="nav-count">{fmt.number(value)}</span> : null;
}

function NavItem({ to, icon, label, active, trailing, onNavigate }: { to: string; icon: IconName; label: string; active: boolean; trailing?: ReactNode; onNavigate?: () => void }) {
  return (
    <li>
      <Link to={to} className="nav-item" aria-current={active ? "page" : undefined} onClick={onNavigate}>
        <Icon name={icon} size={20} className="nav-item__icon" />
        <span className="nav-item__label">{label}</span>
        {trailing}
      </Link>
    </li>
  );
}

/** `bell`: what the server has to tell, at the end of the first line. */
export function Sidebar({ onNavigate, bell }: { onNavigate?: () => void; bell?: ReactNode }) {
  const { t, fmt } = useI18n();
  const { prefs, updatePrefs, session, account, local, persistent } = useServices();
  const shell = useShell();
  const scan = useScanAction();
  const location = useLocation();
  const [params] = useSearchParams();
  const folders = useData((ds) => ds.listFolders(), []);
  const smart = useData((ds) => ds.listSmartFolders(), []);
  // The same list as the Documents page has, so the numbers match what it shows. Of a long one the length is known first.
  const all = useData<{ docs: DocumentSummary[]; total: number }>(async (ds, show) => {
    const docs = await ds.allDocuments({}, (_, total) => show({ docs: [], total }));
    return { docs, total: docs.length };
  }, []);
  const toReview = useMemo(() => all.data?.docs.filter((d) => d.needsReview).length, [all.data]);
  const waiting = useWaitingRequests();
  const [showAll, setShowAll] = useState(false);

  const path = location.pathname;
  const onDocs = path === "/documents";
  const folderParam = onDocs ? params.get("folder") : null;
  const smartParam = onDocs ? params.get("smart") : null;
  const reviewActive = onDocs && params.get("review") === "1" && !folderParam && !smartParam;
  const expanded = useMemo(() => new Set(prefs.expandedFolders), [prefs.expandedFolders]);

  const toggle = (id: string) => {
    const next = new Set(expanded);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    updatePrefs({ expandedFolders: [...next] });
  };

  const byId = useMemo(() => new Map((folders.data ?? []).map((f) => [f.id, f])), [folders.data]);
  // Folder counts include subfolders, like the folder's own page.
  const counts = useMemo(() => {
    const out = new Map<string, number>();
    for (const d of all.data?.docs ?? []) {
      let f = byId.get(d.folderId);
      while (f) {
        out.set(f.id, (out.get(f.id) ?? 0) + 1);
        f = f.parentId ? byId.get(f.parentId) : undefined;
      }
    }
    return out;
  }, [all.data, byId]);

  const tree = useMemo(() => folderTree(folders.data ?? []), [folders.data]);
  // The mistake book has a line of its own further down. Its folder stands here when there is something in it: questions from the phone are documents.
  const mistakes = (folders.data ?? []).find((f) => f.systemKey === "mistakes");
  const empty = mistakes && !counts.get(mistakes.id) && folderParam !== mistakes.id ? mistakes.id : undefined;
  const topLevel = tree.filter((n) => n.depth === 0 && n.folder.id !== empty);
  const activeRoot = useMemo(() => {
    let f = folderParam ? byId.get(folderParam) : undefined;
    while (f?.parentId) f = byId.get(f.parentId);
    return f?.id;
  }, [folderParam, byId]);
  const collapsible = topLevel.length > FOLDER_LIMIT + 1;
  const shownRoots = new Set(
    (collapsible && !showAll ? topLevel.slice(0, FOLDER_LIMIT) : topLevel).map((n) => n.folder.id).concat(activeRoot ? [activeRoot] : []),
  );
  // A folder is visible when its root is shown and all its ancestors are expanded.
  const visible = tree.filter(({ folder }) => {
    if (folder.id === empty) return false;
    let p = folder.parentId ? byId.get(folder.parentId) : undefined;
    let root: Folder = folder;
    while (p) {
      if (!expanded.has(p.id)) return false;
      root = p;
      p = p.parentId ? byId.get(p.parentId) : undefined;
    }
    return shownRoots.has(root.id);
  });

  const allDocsActive = onDocs && !folderParam && !smartParam && !params.get("tag") && !params.get("review") && !params.get("expiring");
  const settingsActive = path.startsWith("/settings");
  const smartFolders = smart.data ?? [];

  return (
    <nav className="sidebar" aria-label={t("shell.mainNav")}>
      <div className="sidebar__top">
        <div className="sidebar__first">
          <Link to={paths.home} className="sidebar__brand" onClick={onNavigate}>
            <BrandTile size={28} />
            <span className="sidebar__brand-name">{t("app.name")}</span>
          </Link>
          {bell}
        </div>
        <div className="sidebar__actions">
          <Button variant="hero" icon={scan.icon} block onClick={scan.onClick}>
            {scan.label}
          </Button>
          <Button variant="secondary" icon="upload" iconOnly onClick={() => shell.openUpload()}>
            {t("shell.upload")}
          </Button>
        </div>
      </div>

      <div className="sidebar__scroll">
        <ul className="nav-list">
          <NavItem to={paths.home} icon="home" label={t("nav.home")} active={path === "/"} onNavigate={onNavigate} />
          <NavItem
            to={paths.documents}
            icon="document"
            label={t("nav.allDocuments")}
            active={allDocsActive}
            onNavigate={onNavigate}
            trailing={<Count value={all.data?.total} />}
          />
          <NavItem to={paths.tools} icon="tools" label={t("nav.tools")} active={path.startsWith("/tools") && !(mistakes && path === book)} onNavigate={onNavigate} />
          <NavItem
            to={paths.review}
            icon="warning"
            label={t("home.toReview")}
            active={reviewActive}
            onNavigate={onNavigate}
            trailing={<Count value={toReview} />}
          />
          <NavItem to={paths.reminders} icon="calendar" label={t("rem.title")} active={path === paths.reminders} onNavigate={onNavigate} />
          {waiting ? <NavItem to={paths.requests()} icon="sparkle" label={t("requests.title")} active={path.startsWith(paths.requests())} onNavigate={onNavigate} trailing={<Count value={waiting} />} /> : null}
        </ul>

        <h2 className="nav-heading" id="nav-folders">
          {t("nav.folders")}
        </h2>
        <ul className="nav-list nav-tree" aria-labelledby="nav-folders">
          {/* The place they are going to take: what stands below doesn't move when they come. */}
          {folders.data || folders.error ? null : Array.from({ length: FOLDER_LIMIT + 1 }, (_, i) => <li key={i} className="nav-item" aria-hidden="true"><span className="fs-skeleton nav-item__wait" /></li>)}
          {visible.map(({ folder, depth, hasChildren }) => {
            const open = expanded.has(folder.id);
            const count = counts.get(folder.id);
            return (
              <li key={folder.id} className="nav-tree__item" style={{ "--depth": depth } as CSSProperties}>
                <Link
                  to={paths.folder(folder.id)}
                  className="nav-item nav-item--folder"
                  data-hue={folderHue(folder)}
                  aria-current={folderParam === folder.id ? "page" : undefined}
                  onClick={onNavigate}
                >
                  <Icon name={folderIcon(folder)} size={18} className="nav-item__icon" />
                  <span className="nav-item__label">{folder.name}</span>
                  {folder.sensitive && depth === 0 ? <Icon name="lock" size={14} className="nav-item__flag" title={t("nav.sensitive")} /> : null}
                  <Count value={count} />
                </Link>
                {hasChildren ? (
                  <button
                    type="button"
                    className="nav-tree__toggle"
                    aria-expanded={open}
                    aria-label={t(open ? "nav.collapseFolder" : "nav.expandFolder", { name: folder.name })}
                    title={t(open ? "nav.collapseFolder" : "nav.expandFolder", { name: folder.name })}
                    onClick={() => toggle(folder.id)}
                  >
                    <Icon name="chevronRight" size={14} strokeWidth={2} />
                  </button>
                ) : null}
              </li>
            );
          })}
          {collapsible ? (
            <li>
              <button type="button" className="nav-item nav-item--more" aria-expanded={showAll} onClick={() => setShowAll((s) => !s)}>
                <Icon name={showAll ? "chevronUp" : "chevronDown"} size={16} className="nav-item__icon" />
                <span className="nav-item__label">{showAll ? t("nav.showLess") : t("nav.showAll", { count: fmt.number(topLevel.length) })}</span>
              </button>
            </li>
          ) : null}
        </ul>

        {smartFolders.length ? (
          <>
            <h2 className="nav-heading" id="nav-smart">
              {t("nav.smartFolders")}
            </h2>
            <ul className="nav-list" aria-labelledby="nav-smart">
              {smartFolders.map((s: SmartFolder) => (
                <NavItem key={s.id} to={paths.smartFolder(s.id)} icon="smartFolder" label={s.name} active={smartParam === s.id} onNavigate={onNavigate} />
              ))}
            </ul>
          </>
        ) : null}

        <ul className="nav-list nav-list--spaced">
          {mistakes || !(folders.data || folders.error) ? <NavItem to={book} icon="book" label={t("nav.mistakes")} active={path === book} onNavigate={onNavigate} /> : null}
          <NavItem to={paths.packets} icon="packet" label={t("nav.packets")} active={path.startsWith("/packets")} onNavigate={onNavigate} />
          <NavItem to={paths.links} icon="link" label={t("nav.sendReceive")} active={path.startsWith("/links")} onNavigate={onNavigate} />
          <NavItem to={paths.trash} icon="trash" label={t("nav.trash")} active={path === "/trash"} onNavigate={onNavigate} />
        </ul>
      </div>

      {/* Outside of what scrolls: the settings are in sight however many folders there are. */}
      <div className="storage-card">
        <Link to={paths.settings(session ? "account" : "storage")} className="storage-card__main" onClick={onNavigate}>
          <span className="storage-card__icon">
            <Icon name={session ? "cloud" : "monitor"} size={18} />
          </span>
          <span className="storage-card__text">
            <span className="storage-card__title">{account ? account.displayName : t("shell.localMode")}</span>
            <span className="storage-card__detail">{session ? new URL(session.serverUrl).host : t("shell.localModeShort")}</span>
          </span>
          {local && !persistent ? <Icon name="warning" size={16} className="storage-card__warn" title={t("shell.localModeHint")} /> : null}
        </Link>
        <Link to={paths.settings()} className="storage-card__settings" title={t("nav.settings")} aria-label={t("nav.settings")} aria-current={settingsActive ? "page" : undefined} onClick={onNavigate}>
          <Icon name="settings" size={20} />
        </Link>
      </div>
    </nav>
  );
}
