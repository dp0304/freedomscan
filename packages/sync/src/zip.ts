/**
 * "Export everything" (§8.9.7: ZIP with PDFs, JSON and a CSV index) and "move in from another app"
 * (§8.21: drop a ZIP or PDFs; report imported / duplicates / failed). Built on fflate (small,
 * browser/RN/Node-safe). PDFs and images are stored (already compressed); text is deflated.
 */
import type { ImportReport } from "@freedomscan/schema";
import { unzipSync, zipSync } from "fflate";
import type { Zippable } from "fflate";
import { isJunkPath } from "./util/filters.ts";
import { sidecarPaths } from "./layout.ts";
import { utf8Decode, utf8Encode } from "./util/bytes.ts";
import { defaultContentHash } from "./util/hash.ts";
import { extname, numberedName, stripExt } from "./util/paths.ts";

export interface ZipFile {
  path: string;
  bytes: Uint8Array;
}

const STORED_EXTENSIONS = new Set([".pdf", ".jpg", ".jpeg", ".png", ".heic", ".heif", ".webp", ".zip", ".gz", ".mp4", ".mov"]);

/** Safe relative path inside an archive, or null (absolute, drive letters, "..", empty). */
export function safeArchivePath(path: string): string | null {
  const p = path.replace(/\\/g, "/");
  if (/^[a-zA-Z]:/.test(p) || p.startsWith("/")) return null;
  const segs: string[] = [];
  for (const s of p.split("/")) {
    if (s === "" || s === ".") continue;
    if (s === "..") return null;
    segs.push(s);
  }
  return segs.length ? segs.join("/").normalize("NFC") : null;
}

/** ZIP (store/deflate) of PDFs + JSON + CSV index. */
export async function createZip(files: { path: string; bytes: Uint8Array }[], opts: { mtime?: Date } = {}): Promise<Uint8Array> {
  const data: Zippable = Object.create(null) as Zippable;
  const taken = new Set<string>();
  const mtime = opts.mtime ?? new Date();
  for (const f of files) {
    const safe = safeArchivePath(f.path);
    if (!safe) throw new Error(`invalid path for a ZIP entry: ${JSON.stringify(f.path)}`);
    let name = safe;
    for (let n = 2; taken.has(name.toLowerCase()); n++) name = numberedName(safe, n);
    taken.add(name.toLowerCase());
    const store = STORED_EXTENSIONS.has(extname(name).toLowerCase());
    data[name] = [f.bytes, { level: store ? 0 : 6, mtime }];
  }
  return zipSync(data);
}

export interface ReadZipOptions {
  /** Refuse archives that expand beyond this many bytes (zip-bomb guard). Default 4 GiB. */
  maxTotalBytes?: number;
  /** Refuse archives with more entries. Default 50 000. */
  maxFiles?: number;
  /**
   * Encodings tried for names without the UTF-8 flag that are not valid UTF-8 (old Windows
   * archives). Default ["gb18030", "big5", "shift_jis", "euc-kr"]; put the user's locale first.
   */
  legacyEncodings?: string[];
  /** Keep OS junk (__MACOSX/, .DS_Store, Thumbs.db). Default false. */
  keepJunk?: boolean;
}

function legacyDecoder(encodings: string[]) {
  return (raw: Uint8Array): string => {
    for (const enc of ["utf-8", ...encodings]) {
      try {
        return new TextDecoder(enc, { fatal: true }).decode(raw);
      } catch {
        /* next */
      }
    }
    return Array.from(raw, (b) => String.fromCharCode(b)).join(""); // latin-1 as a last resort
  };
}

export async function readZip(zip: Uint8Array, opts: ReadZipOptions = {}): Promise<{ path: string; bytes: Uint8Array }[]> {
  const maxTotal = opts.maxTotalBytes ?? 4 * 1024 ** 3;
  const maxFiles = opts.maxFiles ?? 50_000;
  let total = 0;
  let count = 0;
  const unzipped = unzipSync(zip, {
    filter: (file) => {
      if (file.name.endsWith("/")) return false;
      if (++count > maxFiles) throw new Error(`ZIP has more than ${maxFiles} files`);
      total += file.originalSize;
      if (total > maxTotal) throw new Error(`ZIP expands beyond ${maxTotal} bytes`);
      return true;
    },
    filenameDecoder: legacyDecoder(opts.legacyEncodings ?? ["gb18030", "big5", "shift_jis", "euc-kr"]),
  });
  const out: { path: string; bytes: Uint8Array }[] = [];
  for (const [name, bytes] of Object.entries(unzipped)) {
    const path = safeArchivePath(name);
    if (!path) continue; // zip-slip attempt or empty name
    if (!opts.keepJunk && (path.startsWith("__MACOSX/") || isJunkPath(path))) continue;
    out.push({ path, bytes });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Export & leave (§8.9.7)
// ---------------------------------------------------------------------------
export interface ExportDocument {
  /** Library-relative PDF path, e.g. "財務/收據/2026/2026-03-14 收據 Costco 83.20.pdf". */
  path: string;
  pdf: Uint8Array;
  /** The document.json (DocumentMeta) — written next to the PDF and summarized in index.csv. */
  meta?: Record<string, unknown>;
}

export const EXPORT_INDEX_FILE = "index.csv";
const CSV_COLUMNS = [
  "id",
  "title",
  "type",
  "document_date",
  "captured_at",
  "folder",
  "file",
  "pages",
  "tags",
  "sensitivity",
  "version",
  "size_bytes",
] as const;

/** RFC 4180 cell; neutralizes spreadsheet formulas (=, +, -, @) to prevent CSV injection. */
export function csvCell(value: unknown): string {
  let s = value === undefined || value === null ? "" : Array.isArray(value) ? value.join("; ") : String(value);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

const str = (v: unknown) => (typeof v === "string" ? v : v === undefined || v === null ? "" : String(v));

/** CSV index (UTF-8 with BOM so spreadsheet apps show CJK correctly). */
export function exportIndexCsv(docs: ExportDocument[]): string {
  const rows = [CSV_COLUMNS.join(",")];
  for (const d of docs) {
    const m = d.meta ?? {};
    const version = (m.version as { number?: number } | undefined)?.number;
    const cells = [
      str(m.id),
      str(m.title) || stripExt(d.path.split("/").pop() ?? ""),
      str(m.type),
      str(m.documentDate),
      str(m.capturedAt),
      str(m.folder) || d.path.split("/").slice(0, -1).join("/"),
      d.path,
      str(m.pages),
      Array.isArray(m.tags) ? (m.tags as unknown[]).map(String) : "",
      str(m.sensitivity),
      version === undefined ? "" : String(version),
      String(d.pdf.length),
    ];
    rows.push(cells.map(csvCell).join(","));
  }
  return `\uFEFF${rows.join("\r\n")}\r\n`;
}

/** Files of an export: every PDF, its document.json as "<name>.json", and index.csv. */
export function exportFiles(docs: ExportDocument[], opts: { includeJson?: boolean } = {}): ZipFile[] {
  const files: ZipFile[] = [];
  for (const d of docs) {
    const path = safeArchivePath(d.path);
    if (!path) throw new Error(`invalid document path: ${d.path}`);
    files.push({ path, bytes: d.pdf });
    if (d.meta && opts.includeJson !== false) {
      files.push({ path: sidecarPaths(path).json, bytes: utf8Encode(`${JSON.stringify(d.meta, null, 2)}\n`) });
    }
  }
  files.push({ path: EXPORT_INDEX_FILE, bytes: utf8Encode(exportIndexCsv(docs)) });
  return files;
}

/** One-click "export everything" ZIP (§8.9.7). */
export async function createExportZip(docs: ExportDocument[], opts: { includeJson?: boolean; mtime?: Date } = {}): Promise<Uint8Array> {
  return createZip(exportFiles(docs, opts), opts.mtime ? { mtime: opts.mtime } : {});
}

// ---------------------------------------------------------------------------
// Import (§8.21)
// ---------------------------------------------------------------------------
const PDF_EXT = new Set([".pdf"]);
const IMAGE_EXT = new Set([".jpg", ".jpeg", ".png", ".heic", ".heif", ".webp", ".tif", ".tiff"]);

export interface ImportCandidate {
  /** Path inside the archive (keep it as the original file name if the user asks to). */
  path: string;
  bytes: Uint8Array;
  kind: "pdf" | "image";
  hash: string;
  /** Embedded Freedomscan document id (PDFs exported by us / another edition). */
  documentId: string | null;
  /** Parsed "<name>.json" next to the file (our export format), if any. */
  sidecar?: Record<string, unknown>;
  /** Hash already in the library or earlier in the same archive. */
  duplicate: boolean;
}

export interface PrepareImportOptions extends ReadZipOptions {
  /** Hashes (same function as `hash`) of documents already in the library. */
  existingHashes?: ReadonlySet<string>;
  readDocumentId?: (pdf: Uint8Array) => Promise<string | null>;
  hash?: (bytes: Uint8Array) => Promise<string>;
}

/** Unpack a ZIP from another app (or our own export) into import candidates + an ImportReport. */
export async function prepareImport(
  input: Uint8Array | { path: string; bytes: Uint8Array }[],
  opts: PrepareImportOptions = {},
): Promise<{ candidates: ImportCandidate[]; report: ImportReport }> {
  const report: ImportReport = { imported: 0, duplicates: 0, failed: [] };
  let files: { path: string; bytes: Uint8Array }[];
  if (input instanceof Uint8Array) {
    try {
      files = await readZip(input, opts);
    } catch (e) {
      report.failed.push({ fileName: "archive.zip", reason: `unreadable ZIP: ${(e as Error).message}` });
      return { candidates: [], report };
    }
  } else files = input;

  const hash = opts.hash ?? defaultContentHash;
  const byBase = new Map<string, { path: string; bytes: Uint8Array }>();
  for (const f of files) byBase.set(f.path.toLowerCase(), f);
  const seen = new Set<string>(opts.existingHashes ?? []);
  const candidates: ImportCandidate[] = [];

  for (const f of files) {
    const ext = extname(f.path).toLowerCase();
    const isPdf = PDF_EXT.has(ext);
    if (!isPdf && !IMAGE_EXT.has(ext)) {
      // Our own sidecars and index travel with the PDFs; anything else is reported.
      const isSidecar = ext === ".json" || ext === ".md";
      if (isSidecar || f.path.toLowerCase() === EXPORT_INDEX_FILE) continue;
      report.failed.push({ fileName: f.path, reason: "unsupported file type" });
      continue;
    }
    if (f.bytes.length === 0) {
      report.failed.push({ fileName: f.path, reason: "empty file" });
      continue;
    }
    if (isPdf && !looksLikePdf(f.bytes)) {
      report.failed.push({ fileName: f.path, reason: "not a valid PDF" });
      continue;
    }
    const h = await hash(f.bytes);
    let documentId: string | null = null;
    if (isPdf && opts.readDocumentId) {
      try {
        documentId = await opts.readDocumentId(f.bytes);
      } catch {
        documentId = null;
      }
    }
    const candidate: ImportCandidate = { path: f.path, bytes: f.bytes, kind: isPdf ? "pdf" : "image", hash: h, documentId, duplicate: seen.has(h) };
    const side = byBase.get(sidecarPaths(f.path).json.toLowerCase());
    if (side) {
      try {
        candidate.sidecar = JSON.parse(utf8Decode(side.bytes)) as Record<string, unknown>;
      } catch {
        /* a broken sidecar is ignored; the embedded document.json is the source of truth */
      }
    }
    seen.add(h);
    if (candidate.duplicate) report.duplicates++;
    else report.imported++;
    candidates.push(candidate);
  }
  return { candidates, report };
}

/** "%PDF-" within the first 1 KiB (some producers prepend junk). */
export function looksLikePdf(bytes: Uint8Array): boolean {
  const head = bytes.subarray(0, Math.min(bytes.length, 1024));
  for (let i = 0; i + 4 < head.length; i++) {
    if (head[i] === 0x25 && head[i + 1] === 0x50 && head[i + 2] === 0x44 && head[i + 3] === 0x46 && head[i + 4] === 0x2d) return true;
  }
  return false;
}
