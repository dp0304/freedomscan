import { useEffect, useRef, useSyncExternalStore, type ReactNode } from "react";
import { useApp } from "../context.ts";
import type { PortalLocale } from "../i18n/types.ts";
import { BrandMark, Icon } from "./icons.tsx";

const LOCALE_NAMES: Record<PortalLocale, string> = { en: "English", "zh-Hant": "繁體中文", "zh-Hans": "简体中文" };

function subscribeOnline(cb: () => void) {
  window.addEventListener("online", cb);
  window.addEventListener("offline", cb);
  return () => {
    window.removeEventListener("online", cb);
    window.removeEventListener("offline", cb);
  };
}

export function useOnline(): boolean {
  return useSyncExternalStore(
    subscribeOnline,
    () => navigator.onLine !== false,
    () => true,
  );
}

/** Moves focus to the step heading when the step changes, so screen readers follow along. */
export function useFocusOnChange<T extends HTMLElement>(key: unknown) {
  const ref = useRef<T>(null);
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    window.scrollTo?.(0, 0);
    ref.current?.focus({ preventScroll: true });
  }, [key]);
  return ref;
}

export function ExternalLink({ href, children, className }: { href: string; children: ReactNode; className?: string }) {
  const { t } = useApp().i18n;
  return (
    <a href={href} className={className} target="_blank" rel="noopener noreferrer">
      {children}
      <span className="sr-only"> {t("common.newTab")}</span>
    </a>
  );
}

export type FooterKind = "cta" | "shared";

export function PageShell({
  children,
  footer = "cta",
  footerExtra,
  wide,
}: {
  children: ReactNode;
  /** "shared" = the always-on "Shared with Freedomscan" line (§8.11); "cta" = §13.13's invitation. */
  footer?: FooterKind;
  footerExtra?: ReactNode;
  wide?: boolean;
}) {
  const { env, i18n, setLocale } = useApp();
  const { t } = i18n;
  const online = useOnline();

  const footerLine = footer === "shared" ? t("footer.sharedWith") : t("footer.cta");
  const inner = wide ? " is-wide" : "";

  return (
    <div className="page">
      <header className="page-header">
        <div className={`page-header-inner${inner}`}>
          <span className="page-brand">
            <BrandMark size={28} />
            <span>{t("brand.name")}</span>
          </span>
          {i18n.available.length > 1 ? (
            <span className="lang">
              <Icon name="language" size={20} />
              <select value={i18n.locale} onChange={(e) => setLocale(e.target.value as PortalLocale)} aria-label={t("common.language")}>
                {i18n.available.map((l) => (
                  <option key={l} value={l} lang={l}>
                    {LOCALE_NAMES[l]}
                  </option>
                ))}
              </select>
            </span>
          ) : null}
        </div>
      </header>
      <main className={`page-main${inner}`} id="main">
        {env.demo ? (
          <p className="demo-note">
            <Icon name="info" size={18} />
            <span>{t("common.demo")}</span>
          </p>
        ) : null}
        {!online ? (
          <div className="banner banner-warning" role="status">
            <Icon name="offline" className="banner-icon" size={20} />
            <div className="banner-body">{t("common.offline")}</div>
          </div>
        ) : null}
        {children}
      </main>
      <footer className="page-footer">
        <div className={`page-footer-inner${inner}`}>
          {env.siteUrl ? (
            <ExternalLink href={env.siteUrl} className="footer-cta">
              <BrandMark size={24} />
              <span>{footerLine}</span>
              <Icon name="chevron_right" size={18} />
            </ExternalLink>
          ) : (
            <p className="footer-cta">
              <BrandMark size={24} />
              <span>{footerLine}</span>
            </p>
          )}
          {footerExtra || env.privacyUrl || env.icpNumber ? (
            <div className="footer-meta">
              {footerExtra}
              {env.privacyUrl ? <ExternalLink href={env.privacyUrl}>{t("footer.privacy")}</ExternalLink> : null}
              {env.icpNumber ? <ExternalLink href="https://beian.miit.gov.cn/">{env.icpNumber}</ExternalLink> : null}
            </div>
          ) : null}
        </div>
      </footer>
    </div>
  );
}
