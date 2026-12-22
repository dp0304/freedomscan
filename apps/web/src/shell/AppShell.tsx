import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { Navigate, Outlet, useLocation, useNavigate, useSearchParams } from "react-router";
import { Banner, Button, Icon } from "@freedomscan/ui";
import { paths } from "../app/paths.ts";
import { useServices } from "../app/services.tsx";
import { useI18n } from "../i18n/index.tsx";
import { ShellContext, type ShellApi } from "./ShellContext.tsx";
import { Sidebar } from "./Sidebar.tsx";

const CommandPalette = lazy(() => import("./CommandPalette.tsx"));
const UploadDialog = lazy(() => import("./UploadDialog.tsx"));
const ScanWithPhoneDialog = lazy(() => import("./ScanWithPhoneDialog.tsx"));

function isTypingTarget(el: EventTarget | null): boolean {
  if (!(el instanceof HTMLElement)) return false;
  return el.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName);
}

function useOnline(): boolean {
  const [online, setOnline] = useState(() => (typeof navigator === "undefined" ? true : navigator.onLine !== false));
  useEffect(() => {
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener("online", on);
    window.addEventListener("offline", off);
    return () => {
      window.removeEventListener("online", on);
      window.removeEventListener("offline", off);
    };
  }, []);
  return online;
}

/**
 * Three-column web shell (§12.5, §13.9): sidebar 240 · list 360 · info 320, collapsing to two
 * columns under 1280px and one column (sidebar as a drawer) under 1024px.
 */
export function AppShell() {
  const { t } = useI18n();
  const { prefs } = useServices();
  const location = useLocation();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const online = useOnline();
  const searchRef = useRef<HTMLInputElement>(null);
  const mainRef = useRef<HTMLElement>(null);
  const [navOpen, setNavOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [upload, setUpload] = useState<{ files?: File[]; folderId?: string } | null>(null);
  const [handoffOpen, setHandoffOpen] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [query, setQuery] = useState(() => (location.pathname === "/search" ? (params.get("q") ?? "") : ""));

  const api: ShellApi = useMemo(
    () => ({
      openUpload: (opts) => setUpload(opts ?? {}),
      openHandoff: () => setHandoffOpen(true),
      openPalette: () => setPaletteOpen(true),
      focusSearch: () => searchRef.current?.focus(),
    }),
    [],
  );

  // Keep the box in sync with /search?q=…
  useEffect(() => {
    if (location.pathname === "/search") setQuery(params.get("q") ?? "");
  }, [location.pathname, params]);

  // Move focus to the new page's title after navigation (not on first load).
  const first = useRef(true);
  useEffect(() => {
    setNavOpen(false);
    if (first.current) {
      first.current = false;
      return;
    }
    const id = requestAnimationFrame(() => {
      const title = mainRef.current?.querySelector<HTMLElement>("[data-page-title]");
      (title ?? mainRef.current)?.focus({ preventScroll: false });
    });
    return () => cancelAnimationFrame(id);
  }, [location.pathname]);

  // "/" focuses search, ⌘K / Ctrl+K opens the palette.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPaletteOpen(true);
      } else if (e.key === "/" && !e.metaKey && !e.ctrlKey && !e.altKey && !isTypingTarget(e.target)) {
        e.preventDefault();
        searchRef.current?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // Drop files anywhere to add them.
  useEffect(() => {
    let depth = 0;
    const hasFiles = (e: DragEvent) => Array.from(e.dataTransfer?.types ?? []).includes("Files");
    const enter = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      depth++;
      setDragging(true);
    };
    const leave = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      depth = Math.max(0, depth - 1);
      if (depth === 0) setDragging(false);
    };
    const over = (e: DragEvent) => {
      if (hasFiles(e)) e.preventDefault();
    };
    const drop = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      depth = 0;
      setDragging(false);
      // Screens with their own drop zone (tools) mark the event as handled.
      if ((e as DragEvent & { fsHandled?: boolean }).fsHandled) return;
      const files = Array.from(e.dataTransfer?.files ?? []);
      if (files.length) setUpload({ files });
    };
    window.addEventListener("dragenter", enter);
    window.addEventListener("dragleave", leave);
    window.addEventListener("dragover", over);
    window.addEventListener("drop", drop);
    return () => {
      window.removeEventListener("dragenter", enter);
      window.removeEventListener("dragleave", leave);
      window.removeEventListener("dragover", over);
      window.removeEventListener("drop", drop);
    };
  }, []);

  const onSearch = useCallback(
    (e: FormEvent) => {
      e.preventDefault();
      navigate(paths.search(query.trim(), params.get("semantic") === "1" && location.pathname === "/search"));
    },
    [navigate, query, params, location.pathname],
  );

  if (!prefs.onboarded && location.pathname === "/") return <Navigate to={paths.welcome} replace />;

  return (
    <ShellContext.Provider value={api}>
      <div className={`shell${navOpen ? " shell--nav-open" : ""}`}>
        <a className="skip-link" href="#main">
          {t("shell.skip")}
        </a>
        <div className="shell__sidebar" id="app-sidebar">
          <Sidebar onNavigate={() => setNavOpen(false)} />
        </div>
        {navOpen ? <div className="shell__scrim" aria-hidden="true" onClick={() => setNavOpen(false)} /> : null}
        <div className="shell__body">
          <header className="topbar">
            <Button
              className="topbar__menu"
              variant="text"
              icon={navOpen ? "close" : "menu"}
              iconOnly
              aria-expanded={navOpen}
              aria-controls="app-sidebar"
              onClick={() => setNavOpen((o) => !o)}
            >
              {navOpen ? t("shell.closeMenu") : t("shell.menu")}
            </Button>
            <form role="search" className="topbar__search" onSubmit={onSearch}>
              <Icon name="search" size={20} />
              <label className="fs-visually-hidden" htmlFor="global-search">
                {t("shell.searchLabel")}
              </label>
              <input
                ref={searchRef}
                id="global-search"
                type="search"
                value={query}
                onChange={(e) => setQuery(e.currentTarget.value)}
                placeholder={t("shell.searchPlaceholder")}
                autoComplete="off"
                enterKeyHint="search"
              />
              <kbd className="topbar__kbd" aria-hidden="true">
                /
              </kbd>
            </form>
            <div className="topbar__actions">
              <Button variant="text" icon="command" iconOnly onClick={() => setPaletteOpen(true)} aria-keyshortcuts="Meta+K Control+K">
                {t("shell.commandPalette")}
              </Button>
              <Button variant="secondary" icon="qr" onClick={() => setHandoffOpen(true)} className="topbar__handoff">
                {t("shell.scanWithPhone")}
              </Button>
              <Button variant="primary" icon="upload" onClick={() => setUpload({})}>
                {t("shell.upload")}
              </Button>
            </div>
          </header>
          {!online ? (
            <div className="shell__notice">
              <Banner tone="info">{t("shell.offline")}</Banner>
            </div>
          ) : null}
          <main id="main" ref={mainRef} tabIndex={-1} className="shell__main">
            <Outlet />
          </main>
        </div>
        {dragging ? (
          <div className="drop-overlay" aria-hidden="true">
            <div className="drop-overlay__card">
              <Icon name="upload" size={40} />
              <p>{t("upload.drop")}</p>
              <p className="drop-overlay__hint">{t("upload.dropHint")}</p>
            </div>
          </div>
        ) : null}
        <Suspense fallback={null}>
          {paletteOpen ? <CommandPalette open onClose={() => setPaletteOpen(false)} /> : null}
          {upload ? <UploadDialog open initialFiles={upload.files ?? []} folderId={upload.folderId} onClose={() => setUpload(null)} /> : null}
          {handoffOpen ? <ScanWithPhoneDialog open onClose={() => setHandoffOpen(false)} /> : null}
        </Suspense>
      </div>
    </ShellContext.Provider>
  );
}

export default AppShell;
