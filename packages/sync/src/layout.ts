/**
 * Library layout on any storage (§7.3, §8.9.2): human-readable folders with plain PDFs, plus the
 * system folder `.freedomscan/` (index, versions, thumbnails, settings, trash). Everything except
 * versions can be rebuilt. Conflict copies are named per §8.9.3; version retention per §8.8.3.
 */
import type { Locale } from "@freedomscan/schema";
import { SIDECAR_EXTENSIONS, SYSTEM_DIR, SYSTEM_DIR_README, SYSTEM_SUBDIRS } from "@freedomscan/schema";
import { isSyncError } from "./errors.ts";
import type { StorageProvider } from "./types.ts";
import { utf8Encode } from "./util/bytes.ts";
import { extname, joinPath, limitFileName, normalizePath, sanitizeFileName } from "./util/paths.ts";

export interface LibraryPaths {
  root: string;
  systemDir: string;
  readme: string;
  index: string;
  versions: string;
  thumbnails: string;
  settings: string;
  trash: string;
  /** Staging area for uploads that are verified before being moved into place (crash safety). */
  tmp: string;
}

/** Staging folder for verified uploads. Not in SYSTEM_SUBDIRS (schema); safe to delete. */
export const SYSTEM_TMP_DIR = `${SYSTEM_DIR}/tmp` as const;
export const README_FILE_NAME = "README.txt";

export function libraryPaths(root: string): LibraryPaths {
  const r = normalizePath(root);
  return {
    root: r,
    systemDir: joinPath(r, SYSTEM_DIR),
    readme: joinPath(r, SYSTEM_DIR, README_FILE_NAME),
    index: joinPath(r, SYSTEM_SUBDIRS.index),
    versions: joinPath(r, SYSTEM_SUBDIRS.versions),
    thumbnails: joinPath(r, SYSTEM_SUBDIRS.thumbnails),
    settings: joinPath(r, SYSTEM_SUBDIRS.settings),
    trash: joinPath(r, SYSTEM_SUBDIRS.trash),
    tmp: joinPath(r, SYSTEM_TMP_DIR),
  };
}

/** Document ids become folder names: keep them to safe characters. */
function safeId(documentId: string): string {
  const s = documentId.replace(/[^A-Za-z0-9._-]/g, "_");
  if (!s || s === "." || s === "..") throw new Error(`invalid document id: ${JSON.stringify(documentId)}`);
  return s;
}

/** `<root>/.freedomscan/versions/<docId>/<n>.pdf` */
export function versionPath(root: string, documentId: string, versionNumber: number): string {
  if (!Number.isInteger(versionNumber) || versionNumber < 1) throw new Error(`invalid version number: ${versionNumber}`);
  return joinPath(libraryPaths(root).versions, safeId(documentId), `${versionNumber}.pdf`);
}

/** Folder holding all archived versions of one document. */
export function versionDir(root: string, documentId: string): string {
  return joinPath(libraryPaths(root).versions, safeId(documentId));
}

/** Parses "<n>.pdf" from a version file name. */
export function parseVersionFileName(name: string): number | null {
  const m = /^(\d+)\.pdf$/i.exec(name);
  if (!m) return null;
  const n = Number(m[1]);
  return Number.isSafeInteger(n) && n >= 1 ? n : null;
}

/** "<dir>/<name>.pdf" → { json: "<dir>/<name>.json", markdown: "<dir>/<name>.md" } */
export function sidecarPaths(pdfPath: string): { json: string; markdown: string } {
  const base = /\.pdf$/i.test(pdfPath) ? pdfPath.slice(0, -4) : pdfPath;
  return { json: `${base}${SIDECAR_EXTENSIONS.json}`, markdown: `${base}${SIDECAR_EXTENSIONS.markdown}` };
}

/** True for paths inside the system folder (relative "…/.freedomscan/…" or absolute under root). */
export function isSystemPath(relativePath: string): boolean {
  const segs = normalizePath(relativePath).split("/");
  return segs[1] === SYSTEM_DIR;
}

// ---------------------------------------------------------------------------
// README (§7.3) — schema provides en / zh-Hant / zh-Hans; the other UI locales are here.
// ---------------------------------------------------------------------------

/** README text in the UI locale; non-English locales get the English sentence too (shared drives). */
export function readmeText(locale: Locale): string {
  const localized = SYSTEM_DIR_README[locale] ?? SYSTEM_DIR_README.en;
  const text = localized === SYSTEM_DIR_README.en ? localized : `${localized}\n\n${SYSTEM_DIR_README.en}`;
  return `${text}\n`;
}

/** Create `.freedomscan/` + README in the UI locale. Idempotent. */
export async function initLibrary(provider: StorageProvider, root: string, locale: Locale): Promise<LibraryPaths> {
  const paths = libraryPaths(root);
  // Fast path: an existing README means the library was initialized (maybe by another device,
  // in another language — we never overwrite it).
  if (await provider.stat(paths.readme)) return paths;
  if (paths.root !== "/") await provider.mkdir(paths.root);
  await provider.mkdir(paths.systemDir);
  try {
    await provider.write(paths.readme, utf8Encode(readmeText(locale)), {
      ifNoneMatch: "*",
      contentType: "text/plain; charset=utf-8",
    });
  } catch (e) {
    if (!isSyncError(e, "conflict")) throw e; // another device won the race — fine
  }
  return paths;
}

// ---------------------------------------------------------------------------
// Conflict names (§8.9.3): "Lease（衝突 2026-12-21 iPhone）.pdf"
// ---------------------------------------------------------------------------
const CONFLICT_WORD: Record<Locale, string> = {
  en: "conflict",
  "zh-Hant": "衝突",
  "zh-Hans": "冲突",
  ja: "競合",
  ko: "충돌",
  es: "conflicto",
  pt: "conflito",
  fr: "conflit",
  de: "Konflikt",
  it: "conflitto",
};
/** Locales that use full-width brackets without a leading space. */
const FULL_WIDTH: ReadonlySet<Locale> = new Set<Locale>(["zh-Hant", "zh-Hans", "ja"]);

function localIsoDate(at: Date): string {
  const y = at.getFullYear();
  const m = String(at.getMonth() + 1).padStart(2, "0");
  const d = String(at.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

/** "Lease（衝突 2026-12-21 iPhone）.pdf" / "Lease (conflict 2026-12-21 iPhone).pdf" (§8.9.3). */
export function conflictFileName(fileName: string, at: Date, device: string, locale?: Locale): string {
  const loc: Locale = locale && locale in CONFLICT_WORD ? locale : "en";
  const ext = extname(fileName);
  const base = ext ? fileName.slice(0, -ext.length) : fileName;
  const dev = sanitizeFileName(device, "").replace(/[()（）]/g, "").trim();
  const inner = [CONFLICT_WORD[loc], localIsoDate(at), dev].filter(Boolean).join(" ");
  const suffix = FULL_WIDTH.has(loc) ? `（${inner}）` : ` (${inner})`;
  // Keep the whole label: trim the base name if the result would exceed the length limit.
  const full = `${base}${suffix}${ext}`;
  if (Array.from(full).length <= 120) return full;
  const keep = limitFileName(`${base}${ext}`, 120 - Array.from(suffix).length);
  const keepExt = extname(keep);
  return `${keepExt ? keep.slice(0, -keepExt.length) : keep}${suffix}${ext}`;
}

// ---------------------------------------------------------------------------
// Version retention (§8.8.3): keep the last N versions OR anything younger than maxAgeDays.
// ---------------------------------------------------------------------------
const DAY_MS = 86_400_000;

/** Keep the last N versions OR anything younger than maxAgeDays (§8.8.3: 10 versions or 1 year). */
export function applyRetention<T extends { number: number; createdAt: string }>(
  versions: T[],
  policy: { keepLast: number; maxAgeDays: number },
  now: Date = new Date(),
): { keep: T[]; drop: T[] } {
  const newestFirst = [...versions].sort((a, b) => b.number - a.number);
  const lastN = new Set(newestFirst.slice(0, Math.max(0, Math.floor(policy.keepLast))));
  const cutoff = now.getTime() - Math.max(0, policy.maxAgeDays) * DAY_MS;
  const keep: T[] = [];
  const drop: T[] = [];
  for (const v of versions) {
    const created = Date.parse(v.createdAt);
    // Unknown dates are kept: never delete what we cannot reason about (rule #1).
    const young = Number.isNaN(created) || created >= cutoff;
    (lastN.has(v) || young ? keep : drop).push(v);
  }
  return { keep, drop };
}
