import { createContext, use, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { Account, Locale, MeResponse } from "@freedomscan/schema";
import { ApiClient } from "../api/client.ts";
import { ApiDataSource } from "../data/api-source.ts";
import { DataSourceContext } from "../data/hooks.ts";
import { LocalDataSource } from "../data/local-source.ts";
import { forgetHabits } from "../data/habits.ts";
import { forgetPictures } from "../data/pictures.ts";
import { MemoryStore, openLocalStore, type LocalStore } from "../data/store.ts";
import type { DataSource } from "../data/types.ts";
import { createI18nValue, I18nProvider } from "../i18n/index.tsx";
import { loadAppMessages } from "../i18n/messages.ts";
import type { Messages } from "../i18n/messages.ts";
import { deviceZone } from "../lib/time-zone.ts";
import type { AppConfig } from "./config.ts";
import { applyTheme, DEFAULT_PREFS, loadPrefs, loadSession, savePrefs, saveSession, SESSION_KEY, type Prefs, type StoredSession } from "./prefs.ts";

export interface Services {
  config: AppConfig;
  prefs: Prefs;
  updatePrefs(patch: Partial<Prefs>): void;
  locale: Locale;
  setLocale(locale: Locale): Promise<void>;
  /** Signed-in account session (null = local mode, no account). */
  session: StoredSession | null;
  /**
   * The server doesn't know this session any more: this browser was signed out from another device, or not used for
   * months. The library stays the one on the server, and `SignInAgain` asks for a new code over whatever is open.
   */
  expired: boolean;
  /** The account as far as it is known here (from signing in, then from the server); null in local mode. */
  account: Account | null;
  /** What the server says about the account and what it uses; null until it has answered, and in local mode. */
  me: MeResponse | null;
  /** Asks again, or takes what a change was answered with. */
  refreshMe(known?: MeResponse): Promise<void>;
  /** Client for the signed-in server; null in local mode. */
  api: ApiClient | null;
  /** A client for `serverUrl` before anybody is signed in there, or with the token of a session that is just beginning. */
  publicClient(serverUrl: string, token?: string): ApiClient;
  signIn(stored: StoredSession): void;
  signOut(): Promise<void>;
  /** Where the library lives right now. */
  data: DataSource;
  /** The in-browser library (local mode), for local-only helpers like "Remove samples". */
  local: LocalDataSource | null;
  /** For somebody who is signed in: what this browser kept before that. Null when it never held a library. */
  browserLibrary(): Promise<LocalDataSource | null>;
  /** False when IndexedDB is unavailable (private mode) and documents last for this tab only. */
  persistent: boolean;
}

const ServicesContext = createContext<Services | null>(null);

type OpenedLibrary = { ds: LocalDataSource; persistent: boolean };
const openedLibraries = new WeakMap<object, Promise<OpenedLibrary>>();
const BROWSER_STORE = {};

/**
 * One library object per store per page. React StrictMode runs the provider's effects twice, and
 * both runs must share one LocalDataSource (and one first-run seeding) instead of racing.
 * Its folders and samples are made when somebody first asks it for something: no page waits for that.
 */
async function openLocalLibrary(given: LocalStore | undefined, create: (store: LocalStore) => LocalDataSource, onlyIfThere: true): Promise<OpenedLibrary | null>;
async function openLocalLibrary(given: LocalStore | undefined, create: (store: LocalStore) => LocalDataSource): Promise<OpenedLibrary>;
async function openLocalLibrary(store: LocalStore | undefined, create: (store: LocalStore) => LocalDataSource, onlyIfThere = false): Promise<OpenedLibrary | null> {
  const key = store ?? BROWSER_STORE;
  let opening = openedLibraries.get(key);
  if (!opening && onlyIfThere && !(await (store ?? (await openLocalStore()).store).get<boolean>("meta", "initialized"))) return null;
  opening = openedLibraries.get(key);
  if (!opening) {
    opening = (async () => {
      const opened = store ? { store, persistent: !(store instanceof MemoryStore) } : await openLocalStore();
      return { ds: create(opened.store), persistent: opened.persistent };
    })();
    opening.catch(() => openedLibraries.delete(key));
    openedLibraries.set(key, opening);
  }
  return opening;
}

/** Whoever switches between two windows doesn't start a new look every time. */
const LOOK_AGAIN_MS = 10_000;
/** A paper that a phone scans appears on the screen beside it without anybody touching it. */
const WATCH_MS = 20_000;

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
  const [expired, setExpired] = useState(false);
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

  const library = useRef<(store: LocalStore) => LocalDataSource>(null!);
  library.current = (store) => {
    const i18n = createI18nValue(locale, messages);
    return new LocalDataSource({
      store,
      locale,
      labels: { folderKey: i18n.labels.folderKey, docType: i18n.labels.docType },
      uses: prefs.uses,
      storageLabel: i18n.t("misc.browserStorage"),
    });
  };
  const browserLibrary = useCallback(async () => (await openLocalLibrary(props.store, (store) => library.current(store), true))?.ds ?? null, [props.store]);

  // The local library is created once (folder names localized to the locale at first run).
  const needsLocal = !props.dataSource && !session;
  useEffect(() => {
    if (!needsLocal || localState) return;
    let cancelled = false;
    openLocalLibrary(props.store, library.current)
      .then((opened) => {
        if (!cancelled) setLocalState(opened);
      })
      .catch((e: unknown) => {
        console.error("Could not open the local library", e);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [needsLocal, localState]);

  const fetchImpl = props.fetchImpl;
  const current = useRef(session);
  const enter = useCallback((next: StoredSession | null) => {
    // What this browser has kept of the documents belongs to who was signed in.
    if (current.current && current.current.session.account.id !== next?.session.account.id) void Promise.all([forgetPictures(), forgetHabits()]);
    current.current = next;
    setExpired(false);
    setSession(next);
  }, []);
  const api = useMemo(() => {
    if (!session) return null;
    return new ApiClient({
      baseUrl: session.serverUrl,
      getToken: () => session.session.token,
      // An answer that comes late, to a session that was already replaced, says nothing about the new one.
      onUnauthorized: () => current.current === session && setExpired(true),
      ...(fetchImpl ? { fetch: fetchImpl } : {}),
    });
  }, [session, fetchImpl]);

  const setLocale = useCallback(
    async (next: Locale) => {
      const loaded = await loadAppMessages(next);
      setMessages(loaded);
      setLocaleState(next);
      updatePrefs({ locale: next });
      // Mails, reminders and the names of new folders speak it, too. Not every server knows every language.
      await api?.call("PATCH /v1/me", { body: { locale: next } }).catch(() => {});
    },
    [updatePrefs, api],
  );

  const injected = props.initialSession !== undefined;

  // Name, plan and space used change elsewhere, too. This is also where a session that ended meanwhile is noticed at once.
  const [me, setMe] = useState<MeResponse | null>(null);
  const refreshMe = useCallback(
    async (known?: MeResponse) => {
      const asked = current.current;
      if (!api || !asked) return;
      const answer = known ?? (await api.call("GET /v1/me"));
      if (!answer?.account || current.current !== asked) return;
      setMe(answer);
      // The next visit starts with the right name.
      if (!injected) saveSession({ ...asked, session: { ...asked.session, account: answer.account } });
    },
    [api, injected],
  );
  useEffect(() => {
    setMe(null);
    refreshMe().catch(() => {}); // Whoever needs it says so; everything else goes on without.
  }, [refreshMe]);

  // The server wants to know where its user is, and nobody has told it: reminders are to come in the morning there.
  useEffect(() => {
    const timeZone = me?.account.timeZone === null ? deviceZone() : undefined;
    if (api && timeZone) api.call("PATCH /v1/me", { body: { timeZone } }).then(refreshMe).catch(() => {});
  }, [api, me, refreshMe]);

  // Another tab signed in or out: this one goes along instead of finding out by its next request.
  useEffect(() => {
    if (injected) return;
    const onStorage = (e: StorageEvent) => {
      if (e.key !== null && e.key !== SESSION_KEY) return;
      const next = loadSession();
      if (next?.session.token !== current.current?.session.token) enter(next);
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [injected, enter]);

  const publicClient = useCallback(
    (serverUrl: string, token?: string) => new ApiClient({ baseUrl: serverUrl, ...(token ? { getToken: () => token } : {}), ...(fetchImpl ? { fetch: fetchImpl } : {}) }),
    [fetchImpl],
  );

  const signIn = useCallback(
    (stored: StoredSession) => {
      saveSession(stored);
      enter(stored);
    },
    [enter],
  );

  const signOut = useCallback(async () => {
    const ending = api;
    saveSession(null);
    enter(null);
    // Signing out here works without the server, too.
    await ending?.call("POST /v1/auth/logout").catch(() => {});
  }, [api, enter]);

  const data: DataSource | null = useMemo(() => {
    if (props.dataSource) return props.dataSource;
    if (api && session) return new ApiDataSource(api, session.serverUrl, locale);
    return localState?.ds ?? null;
  }, [props.dataSource, api, session, localState, locale]);

  // The phone, another browser or somebody with a link may have changed the library while nobody looked at this page.
  useEffect(() => {
    if (!(data instanceof ApiDataSource)) return;
    let looked = Date.now();
    const look = () => {
      if (document.visibilityState === "hidden" || Date.now() - looked < LOOK_AGAIN_MS) return;
      looked = Date.now();
      // First whether the server is there: without it everything stays as it was.
      refreshMe().then(
        () => data.changed(),
        () => {},
      );
    };
    const watch = setInterval(() => document.visibilityState !== "hidden" && void data.look(), WATCH_MS);
    window.addEventListener("focus", look);
    document.addEventListener("visibilitychange", look);
    return () => {
      clearInterval(watch);
      window.removeEventListener("focus", look);
      document.removeEventListener("visibilitychange", look);
    };
  }, [data, refreshMe]);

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
            expired,
            account: me?.account ?? session?.session.account ?? null,
            me,
            refreshMe,
            api,
            publicClient,
            signIn,
            signOut,
            data,
            local: data instanceof LocalDataSource ? data : null,
            browserLibrary,
            persistent: props.dataSource ? true : (localState?.persistent ?? true),
          }
        : null,
    [config, prefs, updatePrefs, locale, setLocale, session, expired, me, refreshMe, api, publicClient, signIn, signOut, data, browserLibrary, localState, props.dataSource],
  );

  // Until then the sign of index.html stands there.
  useLayoutEffect(() => {
    if (value) document.getElementById("waiting")?.remove();
  }, [value]);

  if (!value) return null;
  return (
    <I18nProvider locale={locale} messages={messages}>
      <ServicesContext.Provider value={value}>
        <DataSourceContext.Provider value={value.data}>{children}</DataSourceContext.Provider>
      </ServicesContext.Provider>
    </I18nProvider>
  );
}
