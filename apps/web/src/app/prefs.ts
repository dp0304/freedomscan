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
  /** Expanded folder ids in the sidebar tree. */
  expandedFolders: string[];
}

export const DEFAULT_PREFS: Prefs = {
  locale: null,
  theme: "system",
  uses: [],
  onboarded: false,
  homeShortcuts: null,
  docsView: "list",
  docsSort: "document_date",
  consentAt: null,
  expandedFolders: [],
};

const PREFS_KEY = "fs.prefs";
const SESSION_KEY = "fs.session";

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

export function loadSession(): StoredSession | null {
  const s = read<StoredSession>(SESSION_KEY);
  if (!s?.session?.token || !s.serverUrl) return null;
  if (s.session.expiresAt && Date.parse(s.session.expiresAt) < Date.now()) return null;
  return s;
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
