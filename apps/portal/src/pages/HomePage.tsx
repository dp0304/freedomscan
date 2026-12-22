import { DEMO_LINKS } from "../api/demoData.ts";
import { useApp } from "../context.ts";
import { Icon } from "../ui/icons.tsx";
import { ExternalLink, PageShell } from "../ui/Layout.tsx";

function demoHref(prefix: "r" | "s" | "h", token: string, region: string | null, lang: string): string {
  const q = new URLSearchParams({ demo: "1", lang });
  if (region) q.set("region", region);
  return `${import.meta.env.BASE_URL}${prefix}/${token}?${q.toString()}`;
}

/** `/` — what this site is; in demo mode, an index of every previewable page and state. */
export default function HomePage({ notFound }: { notFound?: boolean }) {
  const { env, i18n } = useApp();
  const { t } = i18n;
  const region = env.edition === "cn" ? "cn" : null;

  if (!env.demo) {
    return (
      <PageShell>
        <section className="closed" aria-labelledby="home-title">
          <Icon name={notFound ? "info" : "document"} size={48} className="closed-icon" />
          <h1 id="home-title" className="title">
            {notFound ? t("closed.notFound.title") : t("home.title")}
          </h1>
          <p className="lead">{notFound ? t("closed.notFound.body") : t("home.body")}</p>
          {env.siteUrl ? (
            <p>
              <ExternalLink href={env.siteUrl}>{t("footer.cta")}</ExternalLink>
            </p>
          ) : null}
        </section>
      </PageShell>
    );
  }

  const groups: { title: string; prefix: "r" | "s" | "h"; tokens: readonly string[] }[] = [
    { title: t("home.inbox"), prefix: "r", tokens: DEMO_LINKS.inbox },
    { title: t("home.share"), prefix: "s", tokens: DEMO_LINKS.share },
    { title: t("home.handoff"), prefix: "h", tokens: DEMO_LINKS.handoff },
  ];
  const editionHref = (r: string | null) => {
    const q = new URLSearchParams({ demo: "1", lang: r === "cn" ? "zh-Hans" : i18n.locale });
    if (r) q.set("region", r);
    return `${import.meta.env.BASE_URL}?${q.toString()}`;
  };

  return (
    <PageShell>
      <section aria-labelledby="home-title">
        <h1 id="home-title" className="title">
          {t("home.demoTitle")}
        </h1>
        <p className="lead">{t("home.body")}</p>
        <p className="edition-switch">
          <span>{t("home.edition")}: </span>
          <a href={editionHref(null)} aria-current={region ? undefined : "page"}>
            International
          </a>
          <span aria-hidden="true"> · </span>
          <a href={editionHref("cn")} aria-current={region ? "page" : undefined}>
            中国大陆 (CN)
          </a>
        </p>
        {groups.map((g) => (
          <div key={g.prefix} className="card">
            <h2 className="card-title">{g.title}</h2>
            <ul className="demo-links">
              {g.tokens.map((tok) => (
                <li key={tok}>
                  <a href={demoHref(g.prefix, tok, region, i18n.locale)}>
                    <code>
                      /{g.prefix}/{tok}
                    </code>
                    <Icon name="chevron_right" size={20} />
                  </a>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </section>
    </PageShell>
  );
}
