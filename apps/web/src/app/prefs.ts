import type { Locale, Session, Shortcut, UseCase } from "@freedomscan/schema";
import { isLocale } from "../i18n/locales.ts";

export type ThemePref = "system" | "light" | "dark";

/** Device preferences (localStorage). Nothing here is sensitive. */
export interface Prefs {
  locale: Locale | null;
  theme: ThemePref;
  /** First-run choices (§3.1); [] = skipped → generic set. */
  uses: UseCase[];
  /** First run finished (or skipped). */
  onboarded: boolean;
  /** Home shortcut order/selection (§7.4 "Customize"). null = derived from uses. */
  homeShortcuts: Shortcut[] | null;
  docsView: "list" | "grid";
  docsSort: "document_date" | "captured_at" | "title";
  /** CN edition: separate consent recorded (§8.20, App. I). */
  consentAt: string | null;
  /** CN edition: when somebody agreed to keeping papers with sensitive information, by account ("here": without one). */
  sensitiveConsent: Record<string, string>;
  /** Expanded folder ids in the sidebar tree. */
  expandedFolders: string[];
  /** Read the text of photos and scans when they are added. null: nobody was asked yet. */
  readText: boolean | null;
  /** Scripts whose reader nobody wanted when documents were added ("kore"): those are not asked about there again. */
  withoutScripts: string[];
  /** What was translated into the last time ("en"). */
  translateTo: string | null;
  /** "Not now" to moving the documents of this browser to the server: only the settings offer it from then on. */
  keepHere: boolean;
  /** How the last collage was laid out (`CollageLook`). */
  collage: Record<string, unknown> | null;
  /** Reading aloud: how fast, and by language ("zh") the voice somebody chose. */
  aloud: { rate: number; voices: Record<string, string> };
}

export const DEFAULT_PREFS: Prefs = {
  locale: null,
  theme: "system",
  uses: [],
  onboarded: false,
  homeShortcuts: null,
  docsView: "grid",
  docsSort: "document_date",
  consentAt: null,
  sensitiveConsent: {},
  expandedFolders: [],
  readText: null,
  withoutScripts: [],
  translateTo: null,
  keepHere: false,
  collage: null,
  aloud: { rate: 1, voices: {} },
};

const PREFS_KEY = "fs.prefs";
export const SESSION_KEY = "fs.session";

function read<T>(key: string): T | null {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

function write(key: string, value: unknown): void {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Storage blocked; preferences last for this tab only.
  }
}

export function loadPrefs(): Prefs {
  const stored = read<Partial<Prefs>>(PREFS_KEY) ?? {};
  const prefs = { ...DEFAULT_PREFS, ...stored };
  if (prefs.locale && !isLocale(prefs.locale)) prefs.locale = null;
  if (!["system", "light", "dark"].includes(prefs.theme)) prefs.theme = "system";
  return prefs;
}

/** Whoever comes for the first time, and not for a page in particular, is asked a few things first. */
export const needsWelcome = (prefs: Prefs, pathname: string): boolean => !prefs.onboarded && pathname === "/";

export function savePrefs(prefs: Prefs): void {
  write(PREFS_KEY, prefs);
}

/**
 * The account session token. Stored in localStorage so the PWA stays signed in; the server can
 * revoke it any time (Settings › Devices). A token is never put in a URL.
 */
export interface StoredSession {
  session: Session;
  serverUrl: string;
}

/** Whether it still counts is for the server to say: there its end moves on with every use. */
export function loadSession(): StoredSession | null {
  const s = read<StoredSession>(SESSION_KEY);
  return s?.session?.token && s.serverUrl ? s : null;
}

export function saveSession(s: StoredSession | null): void {
  write(SESSION_KEY, s);
}

/** Applies the theme to <html data-theme>; "system" follows the OS (tokens.css). */
export function applyTheme(theme: ThemePref): void {
  const root = document.documentElement;
  if (theme === "system") delete root.dataset.theme;
  else root.dataset.theme = theme;
}
