/**
 * "/"-separated path helpers shared by providers and the engine.
 *
 * - Provider paths are absolute within the provider namespace: leading "/", no trailing "/".
 * - Library-relative paths (LocalDocRecord.path) have NO leading slash: "財務/收據/x.pdf".
 * - Everything is NFC-normalized so names typed on macOS (NFD) and elsewhere compare equal
 *   (matters for Korean Hangul and accented Latin names).
 */
import { MAX_FILE_NAME_LENGTH } from "@freedomscan/schema";

export function normalizePath(path: string): string {
  const segs: string[] = [];
  for (const raw of path.normalize("NFC").split("/")) {
    if (raw === "" || raw === ".") continue;
    if (raw === "..") {
      segs.pop();
      continue;
    }
    segs.push(raw);
  }
  return `/${segs.join("/")}`;
}

export function joinPath(...parts: string[]): string {
  return normalizePath(parts.filter((p) => p !== "").join("/"));
}

export function dirname(path: string): string {
  const n = normalizePath(path);
  const i = n.lastIndexOf("/");
  return i <= 0 ? "/" : n.slice(0, i);
}

export function basename(path: string): string {
  const n = normalizePath(path);
  return n.slice(n.lastIndexOf("/") + 1);
}

/** ".pdf" for "a.b.pdf"; "" for "README" and for dot-files like ".bashrc". */
export function extname(name: string): string {
  const base = name.slice(name.lastIndexOf("/") + 1);
  const i = base.lastIndexOf(".");
  return i > 0 ? base.slice(i) : "";
}

export function stripExt(name: string): string {
  const ext = extname(name);
  return ext ? name.slice(0, -ext.length) : name;
}

export function splitPath(path: string): string[] {
  const n = normalizePath(path);
  return n === "/" ? [] : n.slice(1).split("/");
}

export function isSameOrUnder(path: string, ancestor: string): boolean {
  const a = normalizePath(ancestor);
  const p = normalizePath(path);
  return a === "/" || p === a || p.startsWith(`${a}/`);
}

/** "/Freedomscan/a/b.pdf" relative to "/Freedomscan" → "a/b.pdf"; root itself → ""; outside → null. */
export function relativeTo(root: string, path: string): string | null {
  const r = normalizePath(root);
  const p = normalizePath(path);
  if (r === "/") return p.slice(1);
  if (p === r) return "";
  if (!p.startsWith(`${r}/`)) return null;
  return p.slice(r.length + 1);
}

/** Library-relative form (no leading slash), normalized. */
export function toRelative(path: string): string {
  return normalizePath(path).slice(1);
}

/** Map key for a path; lowercased for case-insensitive providers (Dropbox, OneDrive). */
export function pathKey(path: string, caseInsensitive = false): string {
  const n = normalizePath(path);
  return caseInsensitive ? n.toLowerCase() : n;
}

/** Percent-encode every segment (for URLs). Keeps "/" separators; leading slash preserved. */
export function encodePath(path: string): string {
  return splitPath(path)
    .map((s) => encodeURIComponent(s))
    .reduce((acc, s) => `${acc}/${s}`, "") || "/";
}

const FORBIDDEN = /[\\/:*?"<>|\u0000-\u001f\u007f]/g;

/** Remove characters most file systems reject; collapse whitespace; never empty. */
export function sanitizeFileName(name: string, fallback = "untitled"): string {
  const cleaned = name.normalize("NFC").replace(FORBIDDEN, " ").replace(/\s+/g, " ").trim().replace(/^\.+$/, "");
  return cleaned || fallback;
}

/** Truncate a name (by code points) so it fits MAX_FILE_NAME_LENGTH, keeping the extension. */
export function limitFileName(name: string, max = MAX_FILE_NAME_LENGTH): string {
  const chars = Array.from(name);
  if (chars.length <= max) return name;
  const ext = extname(name);
  const extChars = Array.from(ext);
  const base = Array.from(name.slice(0, name.length - ext.length));
  return base.slice(0, Math.max(1, max - extChars.length)).join("").trimEnd() + ext;
}

/** "name.pdf" → "name (2).pdf" (App. B duplicate rule). */
export function numberedName(name: string, n: number): string {
  if (n <= 1) return name;
  const ext = extname(name);
  return `${name.slice(0, name.length - ext.length)} (${n})${ext}`;
}

const MIME: Record<string, string> = {
  ".pdf": "application/pdf",
  ".json": "application/json",
  ".md": "text/markdown; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".csv": "text/csv; charset=utf-8",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".heic": "image/heic",
  ".heif": "image/heif",
  ".webp": "image/webp",
  ".tif": "image/tiff",
  ".tiff": "image/tiff",
  ".zip": "application/zip",
};

export function mimeTypeFor(name: string): string {
  return MIME[extname(name).toLowerCase()] ?? "application/octet-stream";
}
