import { createContext, use, useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import type { Locale } from "@freedomscan/schema";
import { ApiClient } from "../api/client.ts";
import { ApiDataSource } from "../data/api-source.ts";
import { DataSourceContext } from "../data/hooks.ts";
import { LocalDataSource } from "../data/local-source.ts";
import { MemoryStore, openLocalStore, type LocalStore } from "../data/store.ts";
import type { DataSource } from "../data/types.ts";
import { createI18nValue, I18nProvider } from "../i18n/index.tsx";
import { loadAppMessages } from "../i18n/messages.ts";
import type { Messages } from "../i18n/translator.ts";
import type { AppConfig } from "./config.ts";
import { applyTheme, DEFAULT_PREFS, loadPrefs, loadSession, savePrefs, saveSession, type Prefs, type StoredSession } from "./prefs.ts";

export interface Services {
  config: AppConfig;
  prefs: Prefs;
  updatePrefs(patch: Partial<Prefs>): void;
  locale: Locale;
  setLocale(locale: Locale): Promise<void>;
  /** Signed-in account session (null = local mode, no account). */
  session: StoredSession | null;
  /** Client for the signed-in server; null in local mode. */
  api: ApiClient | null;
  /** Makes an unauthenticated client for sign-in against `serverUrl`. */
  publicClient(serverUrl: string): ApiClient;
  signIn(stored: StoredSession): void;
  signOut(): Promise<void>;
  /** Where the library lives right now. */
  data: DataSource;
  /** The in-browser library (local mode), for local-only helpers like "Remove samples". */
  local: LocalDataSource | null;
  /** False when IndexedDB is unavailable (private mode) and documents last for this tab only. */
  persistent: boolean;
}

const ServicesContext = createContext<Services | null>(null);

export function useServices(): Services {
  const s = use(ServicesContext);
  if (!s) throw new Error("useServices must be used inside <ServicesProvider>");
  return s;
}

/** Account-only features (share links, inbox links, family, AI connections, plans…). */
export function useAccount(): { api: ApiClient; session: StoredSession } | null {
  const { api, session } = useServices();
  return api && session ? { api, session } : null;
}

export interface ServicesProviderProps {
  config: AppConfig;
  locale: Locale;
  messages: Messages;
  children: ReactNode;
  /** Tests: inject a data source / store and initial prefs. */
  dataSource?: DataSource;
  store?: LocalStore;
  initialPrefs?: Partial<Prefs>;
  initialSession?: StoredSession | null;
  fetchImpl?: typeof fetch;
}

export function ServicesProvider(props: ServicesProviderProps) {
  const { config, children } = props;
  const [prefs, setPrefs] = useState<Prefs>(() => ({ ...(props.initialPrefs ? DEFAULT_PREFS : loadPrefs()), ...props.initialPrefs }));
  const [locale, setLocaleState] = useState<Locale>(props.locale);
  const [messages, setMessages] = useState<Messages>(props.messages);
  const [session, setSession] = useState<StoredSession | null>(() =>
    props.initialSession !== undefined ? props.initialSession : loadSession(),
  );
  const [localState, setLocalState] = useState<{ ds: LocalDataSource; persistent: boolean } | null>(null);

  useEffect(() => applyTheme(prefs.theme), [prefs.theme]);
  useEffect(() => {
    document.documentElement.lang = locale;
  }, [locale]);

  const updatePrefs = useCallback((patch: Partial<Prefs>) => {
    setPrefs((p) => {
      const next = { ...p, ...patch };
      savePrefs(next);
      return next;
    });
  }, []);

  const setLocale = useCallback(
    async (next: Locale) => {
      const loaded = await loadAppMessages(next);
      setMessages(loaded);
      setLocaleState(next);
      updatePrefs({ locale: next });
    },
    [updatePrefs],
  );

  // The local library is created once (folder names localized to the locale at first run).
  const needsLocal = !props.dataSource && !session;
  useEffect(() => {
    if (!needsLocal || localState) return;
    let cancelled = false;
    (async () => {
      const opened = props.store ? { store: props.store, persistent: !(props.store instanceof MemoryStore) } : await openLocalStore();
      const i18n = createI18nValue(locale, messages);
      const ds = new LocalDataSource({
        store: opened.store,
        locale,
        labels: { folderKey: i18n.labels.folderKey, docType: i18n.labels.docType },
        uses: prefs.uses,
        storageLabel: i18n.t("misc.browserStorage"),
      });
      await ds.init();
      if (!cancelled) setLocalState({ ds, persistent: opened.persistent });
    })().catch((e: unknown) => {
      console.error("Could not open the local library", e);
    });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [needsLocal, localState]);

  const fetchImpl = props.fetchImpl;
  const api = useMemo(() => {
    if (!session) return null;
    return new ApiClient({
      baseUrl: session.serverUrl,
      getToken: () => session.session.token,
      onUnauthorized: () => {
        saveSession(null);
        setSession(null);
      },
      ...(fetchImpl ? { fetch: fetchImpl } : {}),
    });
  }, [session, fetchImpl]);

  const publicClient = useCallback(
    (serverUrl: string) => new ApiClient({ baseUrl: serverUrl, ...(fetchImpl ? { fetch: fetchImpl } : {}) }),
    [fetchImpl],
  );

  const signIn = useCallback((stored: StoredSession) => {
    saveSession(stored);
    setSession(stored);
  }, []);

  const signOut = useCallback(async () => {
    try {
      await api?.call("POST /v1/auth/logout");
    } catch {
      // Signing out locally always works.
    }
    saveSession(null);
    setSession(null);
  }, [api]);

  const data: DataSource | null = useMemo(() => {
    if (props.dataSource) return props.dataSource;
    if (api && session) return new ApiDataSource(api, session.serverUrl);
    return localState?.ds ?? null;
  }, [props.dataSource, api, session, localState]);

  const value: Services | null = useMemo(
    () =>
      data
        ? {
            config,
            prefs,
            updatePrefs,
            locale,
            setLocale,
            session,
            api,
            publicClient,
            signIn,
            signOut,
            data,
            local: data instanceof LocalDataSource ? data : null,
            persistent: props.dataSource ? true : (localState?.persistent ?? true),
          }
        : null,
    [config, prefs, updatePrefs, locale, setLocale, session, api, publicClient, signIn, signOut, data, localState, props.dataSource],
  );

  return (
    <I18nProvider locale={locale} messages={messages}>
      {value ? (
        <ServicesContext.Provider value={value}>
          <DataSourceContext.Provider value={value.data}>{children}</DataSourceContext.Provider>
        </ServicesContext.Provider>
      ) : (
        <div className="app-loading" role="status" aria-live="polite">
          <span className="app-loading__mark" aria-hidden="true" />
          <span className="fs-visually-hidden">Loading…</span>
        </div>
      )}
    </I18nProvider>
  );
}
