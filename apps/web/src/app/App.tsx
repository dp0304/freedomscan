import { useMemo, type ReactNode } from "react";
import { createBrowserRouter, createMemoryRouter, RouterProvider } from "react-router";
import type { Locale } from "@freedomscan/schema";
import { ToastProvider } from "@freedomscan/ui";
import type { DataSource } from "../data/types.ts";
import type { LocalStore } from "../data/store.ts";
import { SignInAgain } from "../features/onboarding/SignInAgain.tsx";
import { useI18n } from "../i18n/index.tsx";
import type { Messages } from "../i18n/messages.ts";
import type { AppConfig } from "./config.ts";
import type { Prefs, StoredSession } from "./prefs.ts";
import { routes } from "./routes.tsx";
import { SensitiveConsent } from "./SensitiveConsent.tsx";
import { ServicesProvider } from "./services.tsx";

function LocalizedToasts({ children }: { children: ReactNode }) {
  const { t } = useI18n();
  return (
    <ToastProvider label={t("shell.notifications")} dismissLabel={t("shell.dismiss")}>
      {children}
    </ToastProvider>
  );
}

export interface AppProps {
  config: AppConfig;
  locale: Locale;
  messages: Messages;
  /** Tests render with a memory router at these entries. */
  initialEntries?: string[];
  dataSource?: DataSource;
  store?: LocalStore;
  initialPrefs?: Partial<Prefs>;
  initialSession?: StoredSession | null;
  fetchImpl?: typeof fetch;
}

function Router({ initialEntries }: { initialEntries?: string[] | undefined }) {
  const router = useMemo(() => (initialEntries ? createMemoryRouter(routes, { initialEntries }) : createBrowserRouter(routes)), [initialEntries]);
  return <RouterProvider router={router} />;
}

export function App({ initialEntries, ...services }: AppProps) {
  return (
    <ServicesProvider {...services}>
      <LocalizedToasts>
        <Router initialEntries={initialEntries} />
        <SignInAgain />
        {services.config.edition === "cn" ? <SensitiveConsent /> : null}
      </LocalizedToasts>
    </ServicesProvider>
  );
}
