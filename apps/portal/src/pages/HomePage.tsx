import type { HueName } from "@freedomscan/ui/tokens";
import { DEMO_LINKS } from "../api/demoData.ts";
import { useApp } from "../context.ts";
import { Scene, type SceneArt } from "../ui/Art.tsx";
import { ClosedPage } from "../ui/ClosedPage.tsx";
import { Hero } from "../ui/Hero.tsx";
import { Icon } from "../ui/icons.tsx";
import { ExternalLink, PageShell } from "../ui/Layout.tsx";

type Prefix = "r" | "s" | "h";

function demoHref(prefix: Prefix, token: string, region: string | null, lang: string): string {
  const q = new URLSearchParams({ demo: "1", lang });
  if (region) q.set("region", region);
  return `${import.meta.env.BASE_URL}${prefix}/${token}?${q.toString()}`;
}

/** `/` — what this site is; in demo mode, an index of every previewable page and state. */
export default function HomePage({ notFound }: { notFound?: boolean }) {
  const { env, i18n } = useApp();
  const { t } = i18n;
  const region = env.edition === "cn" ? "cn" : null;

  if (notFound && !env.demo) return <ClosedPage kind="not_found" />;

  const kinds: { title: string; prefix: Prefix; tokens: readonly string[]; scene: SceneArt; hue: HueName }[] = [
    { title: t("home.inbox"), prefix: "r", tokens: DEMO_LINKS.inbox, scene: "packet", hue: "teal" },
    { title: t("home.share"), prefix: "s", tokens: DEMO_LINKS.share, scene: "encrypt", hue: "amber" },
    { title: t("home.handoff"), prefix: "h", tokens: DEMO_LINKS.handoff, scene: "send_pc", hue: "sky" },
  ];
  const editionHref = (r: string | null) => {
    const q = new URLSearchParams({ demo: "1", lang: r === "cn" ? "zh-Hans" : i18n.locale });
    if (r) q.set("region", r);
    return `${import.meta.env.BASE_URL}?${q.toString()}`;
  };

  return (
    <PageShell wide>
      <section aria-labelledby="home-title">
        <Hero id="home-title" title={env.demo ? t("home.demoTitle") : t("home.title")} scene="delivered">
          <p>{t("home.body")}</p>
        </Hero>
        {env.demo ? (
          <p className="edition-switch">
            <span>{t("home.edition")}</span>
            <a href={editionHref(null)} aria-current={region ? undefined : "page"}>
              International
            </a>
            <a href={editionHref("cn")} aria-current={region ? "page" : undefined}>
              中国大陆 (CN)
            </a>
          </p>
        ) : null}
        <div className="kinds">
          {kinds.map((k) => (
            <div key={k.prefix} className="kind">
              <h2 className="kind-head" data-hue={k.hue}>
                <span>{k.title}</span>
                <Scene name={k.scene} />
              </h2>
              {env.demo ? (
                <ul className="demo-links">
                  {k.tokens.map((tok) => (
                    <li key={tok}>
                      <a href={demoHref(k.prefix, tok, region, i18n.locale)}>
                        <code>
                          /{k.prefix}/{tok}
                        </code>
                        <Icon name="chevron_right" size={18} />
                      </a>
                    </li>
                  ))}
                </ul>
              ) : null}
            </div>
          ))}
        </div>
        {!env.demo && env.siteUrl ? (
          <p className="center">
            <ExternalLink href={env.siteUrl}>{t("footer.cta")}</ExternalLink>
          </p>
        ) : null}
      </section>
    </PageShell>
  );
}
