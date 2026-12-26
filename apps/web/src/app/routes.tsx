import { useCallback, useEffect, useState, type ComponentType } from "react";
import { isRouteErrorResponse, Link, matchRoutes, useRouteError, type RouteObject } from "react-router";
import { EmptyState } from "@freedomscan/ui";
import { AppShell } from "../shell/AppShell.tsx";
import { ErrorState, Loading } from "../components/states.tsx";
import { useI18n } from "../i18n/index.tsx";
import { isPartMissing } from "../lib/errors.ts";
import { paths } from "./paths.ts";

type Load = () => Promise<{ default: ComponentType }>;

/** Route modules load on demand, so the first paint only ships the shell. */
export const page = (load: Load) => async () => {
  try {
    return { Component: (await load()).default };
  } catch {
    // The router asks once and keeps the answer: what stands here has to ask again by itself.
    return { Component: () => <LoadAgain load={load} /> };
  }
};

/** In the place of a page whose code did not come. The rest of the app stays usable around it. */
function LoadAgain({ load }: { load: Load }) {
  const [state, setState] = useState<{ Page?: ComponentType; error?: unknown }>({});
  const ask = useCallback(() => {
    setState({});
    return load().then(
      (m) => (setState({ Page: m.default }), true),
      (error: unknown) => (setState({ error }), false),
    );
  }, [load]);
  useEffect(() => void ask(), [ask]);
  const again = async () => {
    if (await ask()) return;
    // The server is there and doesn't have it: it has a newer version of the app, so this one has to go.
    if (await fetch("/", { cache: "no-store" }).then((r) => r.ok, () => false)) location.reload();
  };
  const { Page, error } = state;
  if (Page) return <Page />;
  if (!error) return <Loading />;
  return (
    <div className="page page--narrow">
      <ErrorState error={error} onRetry={() => void again()} />
    </div>
  );
}

function NotFound() {
  const { t } = useI18n();
  return (
    <div className="page page--narrow">
      <EmptyState illustration="search" title={t("err.pageNotFound")} action={{ label: t("err.goHome"), onClick: () => location.assign(paths.home) }} />
    </div>
  );
}

function RouteError() {
  const error = useRouteError();
  const { t } = useI18n();
  const status = isRouteErrorResponse(error) ? error.status : null;
  return (
    <div className="page page--narrow" role="alert">
      <EmptyState
        illustration="none"
        title={status === 404 ? t("err.notFound") : t("shell.loadFailed")}
        description={isPartMissing(error) ? t("err.partMissing.hint") : <Link className="text-link" to={paths.home}>{t("err.goHome")}</Link>}
        action={{ label: t("shell.retry"), onClick: () => location.reload() }}
      />
    </div>
  );
}

export const routes: RouteObject[] = [
  {
    path: "/welcome",
    lazy: page(() => import("../features/onboarding/WelcomeScreen.tsx")),
    errorElement: <RouteError />,
    hydrateFallbackElement: <Loading />,
  },
  {
    path: "/",
    element: <AppShell />,
    errorElement: <RouteError />,
    children: [
      {
        // What goes wrong on a page stays on that page, and only the page is waited for: the way to the others is there.
        errorElement: <RouteError />,
        hydrateFallbackElement: <Loading />,
        children: [
          { index: true, lazy: page(() => import("../features/home/HomeScreen.tsx")) },
          { path: "documents", lazy: page(() => import("../features/documents/DocumentsScreen.tsx")) },
          { path: "d/:id", lazy: page(() => import("../features/document/DocumentScreen.tsx")) },
          { path: "reminders", lazy: page(() => import("../features/reminders/RemindersScreen.tsx")) },
          { path: "search", lazy: page(() => import("../features/search/SearchScreen.tsx")) },
          { path: "upload", lazy: page(() => import("../features/upload/UploadScreen.tsx")) },
          { path: "trash", lazy: page(() => import("../features/trash/TrashScreen.tsx")) },
          { path: "tools/*", lazy: page(() => import("../features/tools/ToolsRoot.tsx")) },
          { path: "packets/*", lazy: page(() => import("../features/packets/PacketsRoot.tsx")) },
          { path: "links", lazy: page(() => import("../features/links/LinksScreen.tsx")) },
          { path: "proposals/:id?", lazy: page(() => import("../features/requests/RequestsScreen.tsx")) },
          { path: "settings/*", lazy: page(() => import("../features/settings/SettingsRoot.tsx")) },
          { path: "*", element: <NotFound /> },
        ],
      },
    ],
  },
];

/** Asks for the code of the page at `path` before the router does, which first has to wait for the texts and the library. */
export function preloadPage(path: string): void {
  for (const { route } of matchRoutes(routes, path) ?? []) if (typeof route.lazy === "function") void route.lazy();
}
