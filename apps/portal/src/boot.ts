import { createElement, type ComponentType } from "react";
import { createHttpApi } from "./api/http.ts";
import type { PortalApi } from "./api/types.ts";
import type { PortalEnv } from "./env.ts";
import type { I18nModule } from "./i18n/load.ts";
import type { PortalLocale } from "./i18n/types.ts";
import type { Route } from "./routes.ts";

export type PageComponent = ComponentType<{ route: Route }>;

export interface Booted {
  env: PortalEnv;
  route: Route;
  i18n: I18nModule;
  locale: PortalLocale;
  Page: PageComponent;
  /** Real API, or a factory for the fixture API (demo data follows the page language). */
  api: PortalApi | ((locale: PortalLocale) => PortalApi);
}

/** Each route is its own chunk: an inbox link never downloads the share reader, and vice versa. */
export async function loadPage(route: Route): Promise<PageComponent> {
  switch (route.kind) {
    case "inbox": {
      const { default: InboxPage } = await import("./inbox/InboxPage.tsx");
      return ({ route: r }) => (r.kind === "inbox" ? createElement(InboxPage, { token: r.token }) : null);
    }
    case "share": {
      const { default: SharePage } = await import("./share/SharePage.tsx");
      return ({ route: r }) => (r.kind === "share" ? createElement(SharePage, { token: r.token }) : null);
    }
    case "handoff": {
      const { default: HandoffPage } = await import("./handoff/HandoffPage.tsx");
      return ({ route: r }) => (r.kind === "handoff" ? createElement(HandoffPage, { id: r.id }) : null);
    }
    default: {
      const { default: HomePage } = await import("./pages/HomePage.tsx");
      return ({ route: r }) => createElement(HomePage, { notFound: r.kind === "not_found" });
    }
  }
}

/**
 * Fetches, in parallel: the i18n chunk (@freedomscan/i18n + catalogs), the route's page chunk and,
 * in demo mode, the fixture API. Nothing else is on the critical path.
 */
export async function boot(env: PortalEnv, route: Route, search: string, languages: readonly string[]): Promise<Booted> {
  const [i18n, Page, demo] = await Promise.all([
    import("./i18n/load.ts"),
    loadPage(route),
    env.demo ? import("./api/demo.ts") : Promise.resolve(null),
  ]);
  const locale = i18n.chooseLocale(env.edition, languages, new URLSearchParams(search).get("lang"));
  let api: Booted["api"];
  if (demo) api = (l: PortalLocale) => demo.createDemoApi({ edition: env.edition, locale: l });
  else if (env.apiBaseUrl) api = createHttpApi({ baseUrl: env.apiBaseUrl });
  else throw new Error("no API configured and demo mode is off");
  return { env, route, i18n, locale, Page, api };
}
