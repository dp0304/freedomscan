import { lazy, startTransition, Suspense, useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { Link, Navigate, Outlet, useLocation, useNavigate, useSearchParams } from "react-router";
import { Banner, Button, cx, Icon } from "@freedomscan/ui";
import { paths } from "../app/paths.ts";
import { needsWelcome } from "../app/prefs.ts";
import { useServices } from "../app/services.tsx";
import { useData } from "../data/hooks.ts";
import { Bell } from "../features/notifications/Bell.tsx";
import { useNews } from "../features/notifications/news.ts";
import { waiting } from "../features/upload/waiting.ts";
import { useI18n } from "../i18n/index.tsx";
import { modKeyLabel, useMediaQuery, useTouchDevice } from "../lib/useMediaQuery.ts";
import { LeavingNotice } from "./LeavingNotice.tsx";
import { ShellContext, TopbarContext, type ShellApi, type TopbarSlots } from "./ShellContext.tsx";
import { Sidebar } from "./Sidebar.tsx";

const CommandPalette = lazy(() => import("./CommandPalette.tsx"));
const UploadDialog = lazy(() => import("./UploadDialog.tsx"));
const ScanWithPhoneDialog = lazy(() => import("./ScanWithPhoneDialog.tsx"));
const NewsPanel = lazy(() => import("../features/notifications/NewsPanel.tsx"));
const ReadReceived = lazy(() => import("../features/upload/ReadReceived.tsx"));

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

/** Reads what came by link as a picture, as long as some of it waits. */
function Received() {
  const papers = useData(async (ds) => {
    const some = (await ds.allDocuments()).filter((d) => d.needsReading);
    return some.length > 0 && waiting(some, await ds.listFolders()).length > 0;
  }, []);
  return papers.data ? (
    <Suspense fallback={null}>
      <ReadReceived />
    </Suspense>
  ) : null;
}

/** React shows what takes the place of a placeholder only after 300 ms, however fast its code came. A transition has none. */
const openSoon = startTransition;

/**
 * Web shell: the sidebar sits on the canvas; the content panel floats beside it (inset 8,
 * radius 16) and scrolls internally. Its top bar holds the page title, the search pill and the
 * page's actions. Under 1024 px the sidebar becomes a drawer.
 */
export function AppShell() {
  const { t } = useI18n();
  const { prefs, session, account } = useServices();
  const location = useLocation();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const online = useOnline();
  const drawer = useMediaQuery("(max-width: 1023px)");
  const touch = useTouchDevice();
  const cameraRef = useRef<HTMLInputElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const mainRef = useRef<HTMLElement>(null);
  const [navOpen, setNavOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const news = useNews();
  const [newsOpen, setNewsOpen] = useState(false);
  const [upload, setUpload] = useState<{ files?: File[]; folderId?: string } | null>(null);
  /** "behind": closed while the phone is still sending; what comes is saved all the same. */
  const [handoff, setHandoff] = useState<"open" | "behind" | null>(null);
  const [dragging, setDragging] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const [titleSlot, setTitleSlot] = useState<HTMLDivElement | null>(null);
  const [actionsSlot, setActionsSlot] = useState<HTMLDivElement | null>(null);
  const onSearchPage = location.pathname === "/search";
  const [query, setQuery] = useState(() => (onSearchPage ? (params.get("q") ?? "") : ""));
  const mod = useMemo(modKeyLabel, []);

  const endHandoff = useCallback(() => setHandoff(null), []);
  const focusSearch = useCallback(() => {
    const field = document.querySelector<HTMLInputElement>("[data-page-search]") ?? searchRef.current;
    field?.focus();
  }, []);

  const api: ShellApi = useMemo(
    () => ({
      openUpload: (opts) => openSoon(() => setUpload(opts ?? {})),
      scan: () => (touch ? cameraRef.current?.click() : openSoon(() => setHandoff("open"))),
      openPalette: () => openSoon(() => setPaletteOpen(true)),
      focusSearch,
    }),
    [focusSearch, touch],
  );
  const slots: TopbarSlots = useMemo(() => ({ title: titleSlot, actions: actionsSlot }), [titleSlot, actionsSlot]);

  // Keep the box in sync with /search?q=…
  useEffect(() => {
    if (onSearchPage) setQuery(params.get("q") ?? "");
  }, [onSearchPage, params]);

  // Move focus to the new page's title after navigation (not on first load).
  const first = useRef(true);
  useEffect(() => {
    setNavOpen(false);
    setScrolled(false);
    if (first.current) {
      first.current = false;
      return;
    }
    const id = requestAnimationFrame(() => {
      const title = panelRef.current?.querySelector<HTMLElement>("[data-page-title]");
      (title ?? mainRef.current)?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(id);
  }, [location.pathname]);

  // "/" focuses search, ⌘K / Ctrl+K opens the palette, Escape closes the drawer.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        openSoon(() => setPaletteOpen(true));
      } else if (e.key === "/" && !e.metaKey && !e.ctrlKey && !e.altKey && !isTypingTarget(e.target)) {
        e.preventDefault();
        focusSearch();
      } else if (e.key === "Escape") {
        setNavOpen(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [focusSearch]);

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
      if (files.length) openSoon(() => setUpload({ files }));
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
      navigate(paths.search(query.trim(), params.get("semantic") === "1" && onSearchPage));
    },
    [navigate, query, params, onSearchPage],
  );

  if (needsWelcome(prefs, location.pathname)) return <Navigate to={paths.welcome} replace />;

  return (
    <ShellContext.Provider value={api}>
      <TopbarContext.Provider value={slots}>
        <div className={`shell${navOpen ? " shell--nav-open" : ""}${drawer ? " shell--drawer" : ""}`}>
          <a className="skip-link" href="#main">
            {t("shell.skip")}
          </a>
          <div className="shell__sidebar" id="app-sidebar" inert={drawer && !navOpen ? true : undefined}>
            <Sidebar
              onNavigate={() => setNavOpen(false)}
              bell={
                session ? (
                  <Bell
                    count={news.unread.length}
                    open={newsOpen}
                    onClick={() => {
                      setNavOpen(false);
                      openSoon(() => setNewsOpen(true));
                    }}
                  />
                ) : null
              }
            />
          </div>
          {navOpen ? <div className="shell__scrim" aria-hidden="true" onClick={() => setNavOpen(false)} /> : null}
          <div className="shell__panel" ref={panelRef}>
            <header className={`topbar${scrolled ? " topbar--scrolled" : ""}`}>
              <div className="topbar__lead">
                {drawer ? (
                  <Button
                    className={cx("topbar__menu", news.unread.length > 0 && "topbar__menu--news")}
                    variant="ghost"
                    icon="menu"
                    iconOnly
                    aria-expanded={navOpen}
                    aria-controls="app-sidebar"
                    onClick={() => setNavOpen((o) => !o)}
                  >
                    {news.unread.length ? `${t("shell.menu")} · ${t("news.count", { count: news.unread.length })}` : t("shell.menu")}
                  </Button>
                ) : null}
                <div className="topbar__title" ref={setTitleSlot} />
              </div>
              {onSearchPage ? null : (
                <>
                  <form role="search" className="topbar__search" onSubmit={onSearch}>
                    <Icon name="search" size={18} className="topbar__search-icon" />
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
                      aria-keyshortcuts="/"
                    />
                    <button
                      type="button"
                      className="topbar__kbd"
                      onClick={api.openPalette}
                      title={t("shell.commandPalette")}
                      aria-label={t("shell.commandPalette")}
                      aria-keyshortcuts="Meta+K Control+K"
                    >
                      <kbd className="fs-kbd">{`${mod}K`}</kbd>
                    </button>
                  </form>
                  <Link to={paths.search("")} className="fs-btn fs-btn--ghost fs-btn--icon topbar__search-link" title={t("nav.search")} aria-label={t("nav.search")}>
                    <span className="fs-btn__content">
                      <Icon name="search" size={20} />
                    </span>
                  </Link>
                </>
              )}
              <div className="topbar__trail">
                <div className="topbar__actions" ref={setActionsSlot} />
                {drawer ? (
                  <Button className="topbar__scan" variant="hero" icon={touch ? "camera" : "qr"} iconOnly onClick={api.scan}>
                    {t(touch ? "shell.scanHere" : "shell.scanWithPhone")}
                  </Button>
                ) : null}
              </div>
            </header>
            {!online ? (
              <div className="shell__notice">
                <Banner tone="info">{session ? t("shell.offlineServer", { host: new URL(session.serverUrl).host }) : t("shell.offline")}</Banner>
              </div>
            ) : null}
            {account?.deletionScheduledAt ? (
              <div className="shell__notice">
                <LeavingNotice />
              </div>
            ) : null}
            <main
              id="main"
              ref={mainRef}
              tabIndex={-1}
              className="shell__main"
              onScroll={(e) => setScrolled(e.currentTarget.scrollTop > 2)}
            >
              <Outlet />
            </main>
          </div>
          {/* The system camera of a phone; its photos go through the same clean-up as uploaded ones. */}
          <input
            ref={cameraRef}
            type="file"
            accept="image/*"
            capture="environment"
            hidden
            aria-label={t("shell.scanHere")}
            onChange={(e) => {
              const files = Array.from(e.currentTarget.files ?? []);
              e.currentTarget.value = "";
              if (files.length) openSoon(() => setUpload({ files }));
            }}
          />
          {dragging ? (
            <div className="drop-overlay" aria-hidden="true">
              <div className="drop-overlay__card">
                <span className="drop-overlay__icon">
                  <Icon name="upload" size={28} />
                </span>
                <p className="drop-overlay__title">{t("upload.drop")}</p>
                <p className="drop-overlay__hint">{t("upload.dropHint")}</p>
              </div>
            </div>
          ) : null}
          {session ? <Received /> : null}
          <Suspense fallback={null}>
            {paletteOpen ? <CommandPalette open onClose={() => setPaletteOpen(false)} /> : null}
            {newsOpen ? <NewsPanel open news={news} onClose={() => setNewsOpen(false)} /> : null}
            {upload ? <UploadDialog open initialFiles={upload.files ?? []} folderId={upload.folderId} onClose={() => setUpload(null)} /> : null}
            {handoff ? <ScanWithPhoneDialog open={handoff === "open"} onClose={(goesOn) => setHandoff(goesOn ? "behind" : null)} onOver={endHandoff} /> : null}
          </Suspense>
        </div>
      </TopbarContext.Provider>
    </ShellContext.Provider>
  );
}

export default AppShell;
