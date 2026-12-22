import type { ComponentType } from "react";
import { isRouteErrorResponse, Link, useRouteError, type RouteObject } from "react-router";
import { EmptyState } from "@freedomscan/ui";
import { AppShell } from "../shell/AppShell.tsx";
import { Loading } from "../components/states.tsx";
import { useI18n } from "../i18n/index.tsx";
import { isNotImplemented } from "../lib/errors.ts";
import { paths } from "./paths.ts";

/** Route modules load on demand, so the first paint only ships the shell. */
const page = (load: () => Promise<{ default: ComponentType }>) => async () => ({ Component: (await load()).default });

function NotFound() {
  const { t } = useI18n();
  return (
    <div className="page page--narrow">
      <EmptyState illustration="search" title={t("err.pageNotFound")} action={{ label: t("nav.home"), onClick: () => location.assign(paths.home) }} />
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
        illustration={isNotImplemented(error) ? "tool" : "none"}
        title={status === 404 ? t("err.notFound") : t("shell.loadFailed")}
        description={<Link to={paths.home}>{t("nav.home")}</Link>}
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
    hydrateFallbackElement: <Loading />,
    children: [
      { index: true, lazy: page(() => import("../features/home/HomeScreen.tsx")) },
      { path: "documents", lazy: page(() => import("../features/documents/DocumentsScreen.tsx")) },
      { path: "d/:id", lazy: page(() => import("../features/document/DocumentScreen.tsx")) },
      { path: "search", lazy: page(() => import("../features/search/SearchScreen.tsx")) },
      { path: "upload", lazy: page(() => import("../features/upload/UploadScreen.tsx")) },
      { path: "trash", lazy: page(() => import("../features/trash/TrashScreen.tsx")) },
      { path: "tools/*", lazy: page(() => import("../features/tools/ToolsRoot.tsx")) },
      { path: "packets/*", lazy: page(() => import("../features/packets/PacketsRoot.tsx")) },
      { path: "links", lazy: page(() => import("../features/links/LinksScreen.tsx")) },
      { path: "settings/*", lazy: page(() => import("../features/settings/SettingsRoot.tsx")) },
      { path: "*", element: <NotFound /> },
    ],
  },
];
