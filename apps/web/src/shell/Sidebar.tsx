import { useMemo, type CSSProperties, type ReactNode } from "react";
import { Link, useLocation, useSearchParams } from "react-router";
import type { Folder, SmartFolder } from "@freedomscan/schema";
import { Badge, Icon, VisuallyHidden, type IconName } from "@freedomscan/ui";
import { paths } from "../app/paths.ts";
import { useServices } from "../app/services.tsx";
import { folderTree } from "../components/folders.tsx";
import { useData } from "../data/hooks.ts";
import { useI18n } from "../i18n/index.tsx";

function NavItem({ to, icon, label, active, trailing, onNavigate }: { to: string; icon: IconName; label: string; active: boolean; trailing?: ReactNode; onNavigate?: () => void }) {
  return (
    <li>
      <Link to={to} className="nav-item" aria-current={active ? "page" : undefined} onClick={onNavigate}>
        <Icon name={icon} size={20} />
        <span className="nav-item__label">{label}</span>
        {trailing}
      </Link>
    </li>
  );
}

export function Sidebar({ onNavigate }: { onNavigate?: () => void }) {
  const { t } = useI18n();
  const { prefs, updatePrefs, session, local, persistent } = useServices();
  const location = useLocation();
  const [params] = useSearchParams();
  const folders = useData((ds) => ds.listFolders(), []);
  const smart = useData((ds) => ds.listSmartFolders(), []);
  const review = useData(async (ds) => (await ds.listDocuments({ needsReview: true, limit: 500 })).items.length, []);

  const path = location.pathname;
  const onDocs = path === "/documents";
  const folderParam = onDocs ? params.get("folder") : null;
  const smartParam = onDocs ? params.get("smart") : null;
  const expanded = useMemo(() => new Set(prefs.expandedFolders), [prefs.expandedFolders]);

  const toggle = (id: string) => {
    const next = new Set(expanded);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    updatePrefs({ expandedFolders: [...next] });
  };

  const tree = useMemo(() => folderTree(folders.data ?? []), [folders.data]);
  // A folder is visible when all its ancestors are expanded.
  const visible = useMemo(() => {
    const byId = new Map((folders.data ?? []).map((f) => [f.id, f]));
    const isVisible = (f: Folder): boolean => {
      let p = f.parentId ? byId.get(f.parentId) : undefined;
      while (p) {
        if (!expanded.has(p.id)) return false;
        p = p.parentId ? byId.get(p.parentId) : undefined;
      }
      return true;
    };
    return tree.filter((n) => isVisible(n.folder));
  }, [tree, folders.data, expanded]);

  const allDocsActive = onDocs && !folderParam && !smartParam && !params.get("tag") && !params.get("review") && !params.get("expiring");
  const mistakes = (folders.data ?? []).find((f) => f.systemKey === "mistakes");

  return (
    <nav className="sidebar" aria-label={t("shell.mainNav")}>
      <Link to={paths.home} className="sidebar__brand" onClick={onNavigate}>
        <BrandMark />
        <span>{t("app.name")}</span>
      </Link>

      <ul className="nav-list">
        <NavItem to={paths.home} icon="home" label={t("nav.home")} active={path === "/"} onNavigate={onNavigate} />
        <NavItem
          to={paths.documents}
          icon="folder"
          label={t("nav.allDocuments")}
          active={allDocsActive}
          onNavigate={onNavigate}
          trailing={
            review.data ? (
              <span className="nav-count">
                <VisuallyHidden>{`, ${t("home.toReviewCount", { count: review.data })}`}</VisuallyHidden>
                <span aria-hidden="true">{review.data}</span>
              </span>
            ) : null
          }
        />
      </ul>

      <h2 className="nav-heading" id="nav-folders">
        {t("nav.folders")}
      </h2>
      <ul className="nav-list nav-tree" aria-labelledby="nav-folders">
        {visible.map(({ folder, depth, hasChildren }) => {
          const open = expanded.has(folder.id);
          return (
            <li key={folder.id} className="nav-tree__item" style={{ "--depth": depth } as CSSProperties}>
              {hasChildren ? (
                <button
                  type="button"
                  className="nav-tree__toggle"
                  aria-expanded={open}
                  aria-label={t(open ? "nav.collapseFolder" : "nav.expandFolder", { name: folder.name })}
                  onClick={() => toggle(folder.id)}
                >
                  <Icon name={open ? "chevronDown" : "chevronRight"} size={16} />
                </button>
              ) : (
                <span className="nav-tree__spacer" aria-hidden="true" />
              )}
              <Link
                to={paths.folder(folder.id)}
                className="nav-item nav-item--folder"
                aria-current={folderParam === folder.id ? "page" : undefined}
                onClick={onNavigate}
              >
                <Icon name={folder.shared ? "users" : "folder"} size={18} />
                <span className="nav-item__label">{folder.name}</span>
                {folder.sensitive && depth === 0 ? (
                  <span className="nav-item__flag" title={t("nav.sensitive")}>
                    <Icon name="lock" size={14} title={t("nav.sensitive")} />
                  </span>
                ) : null}
              </Link>
            </li>
          );
        })}
      </ul>

      <h2 className="nav-heading" id="nav-smart">
        {t("nav.smartFolders")}
      </h2>
      <ul className="nav-list" aria-labelledby="nav-smart">
        {(smart.data ?? []).length === 0 ? <li className="nav-empty">{t("nav.noSmartFolders")}</li> : null}
        {(smart.data ?? []).map((s: SmartFolder) => (
          <NavItem key={s.id} to={paths.smartFolder(s.id)} icon="smartFolder" label={s.name} active={smartParam === s.id} onNavigate={onNavigate} />
        ))}
      </ul>

      <ul className="nav-list nav-list--spaced">
        {mistakes ? <NavItem to={paths.folder(mistakes.id)} icon="book" label={t("nav.mistakes")} active={folderParam === mistakes.id} onNavigate={onNavigate} /> : null}
        <NavItem to={paths.tools} icon="tools" label={t("nav.tools")} active={path.startsWith("/tools")} onNavigate={onNavigate} />
        <NavItem to={paths.packets} icon="packet" label={t("nav.packets")} active={path.startsWith("/packets")} onNavigate={onNavigate} />
        <NavItem to={paths.links} icon="link" label={t("nav.sendReceive")} active={path.startsWith("/links")} onNavigate={onNavigate} />
        <NavItem to={paths.trash} icon="trash" label={t("nav.trash")} active={path === "/trash"} onNavigate={onNavigate} />
        <NavItem to={paths.settings()} icon="settings" label={t("nav.settings")} active={path.startsWith("/settings")} onNavigate={onNavigate} />
      </ul>

      <div className="sidebar__footer">
        {session ? (
          <div className="storage-chip">
            <Icon name="cloud" size={18} />
            <span>
              <strong>{session.session.account.displayName}</strong>
              <span className="storage-chip__detail">{new URL(session.serverUrl).host}</span>
            </span>
          </div>
        ) : (
          <div className="storage-chip">
            <Icon name="monitor" size={18} />
            <span>
              <strong>{t("shell.localMode")}</strong>
              <span className="storage-chip__detail">{t("shell.localModeHint")}</span>
            </span>
            {local && !persistent ? <Badge tone="warning">!</Badge> : null}
          </div>
        )}
      </div>
    </nav>
  );
}

/** Brand mark: the open-corner frame (§12.1) — no icon font, inline SVG. */
export function BrandMark({ size = 28 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true" className="brand-mark">
      <rect width="32" height="32" rx="8" fill="var(--fs-primary)" />
      <path d="M9 13V9h4M19 9h4v4M23 19v4h-4M13 23H9v-4" fill="none" stroke="#fff" strokeWidth="2.25" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M12.5 16h7" stroke="#fff" strokeWidth="2.25" strokeLinecap="round" />
    </svg>
  );
}
