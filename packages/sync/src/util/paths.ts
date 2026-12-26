/**
 * "/"-separated path helpers shared by providers and the engine.
 *
 * - Provider paths are absolute within the provider namespace: leading "/", no trailing "/".
 * - Library-relative paths (LocalDocRecord.path) have NO leading slash: "財務/收據/x.pdf".
 * - Everything is NFC-normalized so names typed on macOS (NFD) and elsewhere compare equal
 *   (matters for Korean Hangul and accented Latin names).
 */
import { MAX_FILE_NAME_LENGTH } from "@freedomscan/schema";
import { utf8Encode } from "./bytes.ts";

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

/** Not in a file name, and nobody sees them in a title either. */
const HIDDEN = /[\u0000-\u001f\u007f-\u009f\u200b\u200e\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g;
const RESERVED = /^(?:con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])$/i;

/**
 * What a document called `name` is called as a file: "Offer A/B: 5% off?" is "Offer A-B- 5% off". Never empty.
 * The very rule by which the apps name their files (`sanitizeFileName` in `@freedomscan/core`): with another one
 * a server and a phone would go on renaming each other's files.
 */
export function sanitizeFileName(name: string, fallback = "Untitled"): string {
  const cleaned = name
    .normalize("NFC")
    .replace(/[\t\n\r\u000b\u000c\u0085\u2028\u2029]/g, " ")
    .replace(HIDDEN, "")
    .replace(/"/g, "'")
    .replace(/[\\/:|]/g, "-")
    .replace(/[*?<>]/g, "")
    .replace(/\s+/g, " ")
    .replace(/^[.\s]+|[.\s]+$/g, "");
  return RESERVED.test(cleaned.split(".")[0]!.trim()) ? cleaned.replace(/^[^.]*/, (base) => `${base}_`) : cleaned || fallback;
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

/** Shorter names than these no device has to cut (the apps: 240 bytes or 120 characters with number and ending). */
const CUT = { chars: 100, bytes: 200 };

/**
 * Whether two names can be one title, as documents and their files have it. A device gives the second "Receipt" of a
 * folder a number and cuts a name that its disk has no room for: neither is another title.
 */
export function sameTitle(a: string, b: string): boolean {
  const [x, y] = [a, b].map((t) => sanitizeFileName(t).replace(/ \(\d+\)$/, "")) as [string, string];
  if (x === y) return true;
  const [cut, whole] = x.length < y.length ? [x, y] : [y, x];
  return whole.startsWith(cut) && (cut.length >= CUT.chars || utf8Encode(cut).length >= CUT.bytes);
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
