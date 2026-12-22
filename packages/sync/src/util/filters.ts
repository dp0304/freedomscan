/** Which remote files the engine ignores or imports (§8.9.3 "用戶自己丟新檔進資料夾"). */
import type { RemoteEntry } from "../types.ts";
import { extname, normalizePath } from "./paths.ts";

const IMPORTABLE_EXTENSIONS = new Set([".pdf", ".jpg", ".jpeg", ".png", ".heic", ".heif", ".webp", ".tif", ".tiff"]);
const JUNK_NAMES = new Set([".ds_store", "thumbs.db", "desktop.ini", "icon\r"]);
const TEMP_EXT = /\.(part|tmp|temp|crdownload|partial|download|swp)$/i;

/** True for OS junk, hidden files/folders, editor temp/lock files — never imported, never matched. */
export function isJunkPath(path: string): boolean {
  const segs = normalizePath(path).split("/").filter(Boolean);
  if (segs.some((s) => s.startsWith(".") || s.startsWith("~$"))) return true;
  const name = segs[segs.length - 1] ?? "";
  return JUNK_NAMES.has(name.toLowerCase()) || TEMP_EXT.test(name);
}

/** Default import filter: PDFs and images (the app turns images into PDFs). */
export function defaultImportFilter(entry: RemoteEntry): boolean {
  return entry.kind === "file" && !isJunkPath(entry.path) && IMPORTABLE_EXTENSIONS.has(extname(entry.name).toLowerCase());
}
