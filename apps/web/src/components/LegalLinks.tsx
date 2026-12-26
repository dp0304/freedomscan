import { Icon } from "@freedomscan/ui";
import type { ServerInfo } from "../api/server.ts";
import { useI18n } from "../i18n/index.tsx";
import { webPage } from "../lib/web-page.ts";

/** What the people behind a server have written down for those who use it. Nothing where there is nothing to read. */
export function legalPages(info: ServerInfo | null): { key: "onboard.terms" | "onboard.privacy"; href: string }[] {
  const [terms, privacy] = [webPage(info?.termsUrl), webPage(info?.privacyUrl)];
  return [...(terms ? [{ key: "onboard.terms" as const, href: terms }] : []), ...(privacy ? [{ key: "onboard.privacy" as const, href: privacy }] : [])];
}

export function LegalLinks({ info }: { info: ServerInfo | null }) {
  const { t } = useI18n();
  const pages = legalPages(info);
  if (!pages.length) return null;
  return (
    <p className="legal-links">
      {pages.map(({ key, href }) => (
        <a key={key} className="text-link" href={href} rel="noopener noreferrer" target="_blank">
          {t(key)} <Icon name="external" size={14} />
        </a>
      ))}
    </p>
  );
}
