import { Component, Suspense, use, useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import type { Booted } from "./boot.ts";
import { AppContext, type AppServices } from "./context.ts";
import type { PortalLocale } from "./i18n/types.ts";
import { ClosedPage } from "./ui/ClosedPage.tsx";

const LOADING: Record<string, string> = { en: "Loading…", "zh-Hant": "載入中…", "zh-Hans": "加载中…" };

/** Shown while the page + language chunks load (also pre-rendered in index.html). */
function BootScreen() {
  const lang = typeof navigator !== "undefined" ? navigator.language : "en";
  const label = lang.startsWith("zh") ? (/tw|hk|mo|hant/i.test(lang) ? LOADING["zh-Hant"] : LOADING["zh-Hans"]) : LOADING.en;
  return (
    <div className="boot" role="status" aria-label={label}>
      <span className="boot-spinner" aria-hidden="true" />
    </div>
  );
}

class ErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  override componentDidCatch(error: unknown) {
    console.error("[portal]", error);
  }
  override render() {
    return this.state.failed ? <ClosedPage kind="error" onRetry={() => window.location.reload()} /> : this.props.children;
  }
}

type SharedI18n = NonNullable<Awaited<ReturnType<Booted["i18n"]["loadSharedI18n"]>>>;

/**
 * @freedomscan/i18n is fetched once the page is idle (not on Save-Data connections) and then
 * takes over rendering; its output is identical, so nothing visibly changes.
 */
function useSharedI18n(b: Booted): SharedI18n | null {
  const [lib, setLib] = useState<SharedI18n | null>(null);
  useEffect(() => {
    const conn = (navigator as { connection?: { saveData?: boolean } }).connection;
    if (conn?.saveData) return;
    let live = true;
    const load = () => void b.i18n.loadSharedI18n().then((m) => live && m && setLib(() => m));
    const w = window as { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number; cancelIdleCallback?: (h: number) => void };
    const handle = w.requestIdleCallback ? w.requestIdleCallback(load, { timeout: 5000 }) : window.setTimeout(load, 2000);
    return () => {
      live = false;
      if (w.requestIdleCallback) w.cancelIdleCallback?.(handle);
      else window.clearTimeout(handle);
    };
  }, [b]);
  return lib;
}

function Loaded({ boot }: { boot: Promise<Booted> }) {
  const b = use(boot);
  const [locale, setLocaleState] = useState<PortalLocale>(b.locale);
  const lib = useSharedI18n(b);
  const i18n = useMemo(() => b.i18n.createPortalI18n(locale, b.env.edition, lib), [b, locale, lib]);
  const api = useMemo(() => (typeof b.api === "function" ? b.api(locale) : b.api), [b, locale]);

  const setLocale = useCallback((l: PortalLocale) => {
    setLocaleState(l);
    const url = new URL(window.location.href);
    url.searchParams.set("lang", l);
    window.history.replaceState(window.history.state, "", url);
  }, []);

  useEffect(() => {
    document.documentElement.lang = i18n.locale;
    document.title = i18n.t("brand.name");
  }, [i18n]);

  const services = useMemo<AppServices>(() => ({ env: b.env, api, i18n, setLocale }), [b.env, api, i18n, setLocale]);
  const { Page } = b;
  // Demo data is localized, so the demo page restarts on a language switch; real pages keep their state.
  return (
    <AppContext.Provider value={services}>
      <ErrorBoundary>
        <Page key={b.env.demo ? locale : "page"} route={b.route} />
      </ErrorBoundary>
    </AppContext.Provider>
  );
}

function BootFailed() {
  return (
    <div className="boot">
      <p>
        Couldn't load this page. Check your connection and <a href="">reload</a>. · 無法載入，請檢查網路後<a href="">重新整理</a>。
      </p>
    </div>
  );
}

class BootBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  override render() {
    return this.state.failed ? <BootFailed /> : this.props.children;
  }
}

export function App({ boot }: { boot: Promise<Booted> }) {
  return (
    <BootBoundary>
      <Suspense fallback={<BootScreen />}>
        <Loaded boot={boot} />
      </Suspense>
    </BootBoundary>
  );
}
