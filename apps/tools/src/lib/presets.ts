import type { DestinationPreset, Locale } from "@freedomscan/schema";
import { fmt, formatOrList, formatSize } from "../i18n/format.ts";
import type { PresetsCopy, SiteCopy } from "../i18n/types.ts";
import type { SpecRow } from "./specs.ts";

/**
 * Institution / website upload specs (§8.13 機構規格, §8.19 各機構規格頁). Display helpers plus a pure
 * checker that compares files against a preset; the island turns issues into fixes.
 */

export type PresetFormat = DestinationPreset["formats"][number];

/** File kinds we can recognise in the browser. */
export type FileKind = PresetFormat | "webp" | "other";

export function formatName(f: FileKind): string {
  return f === "other" ? "?" : f.toUpperCase();
}

export function presetFormatsLabel(preset: Pick<DestinationPreset, "formats">, locale: Locale): string {
  return formatOrList(preset.formats.map(formatName), locale);
}

export function dpiLabel(dpi: DestinationPreset["dpi"], copy: SiteCopy): string | null {
  if (!dpi || (dpi.min === undefined && dpi.max === undefined)) return null;
  const p = copy.presets;
  if (dpi.min !== undefined && dpi.max !== undefined) return fmt(p.dpiRange, { min: dpi.min, max: dpi.max });
  if (dpi.min !== undefined) return fmt(p.dpiMin, { min: dpi.min });
  return fmt(p.dpiMax, { max: dpi.max as number });
}

/**
 * Spec table (§8.13 list: formats, sizes, pages, color, dpi, paper, combine, naming, notes). The note
 * comes from the caller: islands import this file, and the translations must stay out of their code.
 */
export function presetTableRows(preset: DestinationPreset, locale: Locale, copy: SiteCopy, note: string | null): SpecRow[] {
  const p = copy.presets;
  const t = p.table;
  const size = (n: number | undefined) => (n ? formatSize(n, locale) : p.noLimit);
  const rows: SpecRow[] = [
    { label: t.formats, value: presetFormatsLabel(preset, locale) },
    { label: t.maxFile, value: size(preset.maxFileBytes) },
  ];
  if (preset.maxTotalBytes) rows.push({ label: t.maxTotal, value: size(preset.maxTotalBytes) });
  rows.push({ label: t.maxPages, value: preset.maxPagesPerFile ? String(preset.maxPagesPerFile) : p.noLimit });
  rows.push({ label: t.color, value: p.colors[preset.color ?? "any"] });
  const dpi = dpiLabel(preset.dpi, copy);
  if (dpi) rows.push({ label: t.dpi, value: dpi });
  rows.push({ label: t.paper, value: p.papers[preset.paper ?? "any"] });
  rows.push({ label: t.combine, value: p.combine[preset.combine ?? "any"] });
  if (preset.fileNamePattern) rows.push({ label: t.naming, value: preset.fileNamePattern });
  if (note) rows.push({ label: t.notes, value: note });
  return rows;
}

export interface PresetPageText {
  name: string;
  title: string;
  description: string;
  h1: string;
  lead: string;
}

export function presetPageText(preset: DestinationPreset, locale: Locale, copy: SiteCopy): PresetPageText {
  const p = copy.presets.page;
  const params = {
    name: preset.name,
    formats: presetFormatsLabel(preset, locale),
    maxFile: preset.maxFileBytes ? formatSize(preset.maxFileBytes, locale) : "",
  };
  return {
    name: preset.name,
    title: fmt(p.title, params),
    description: fmt(preset.maxFileBytes ? p.description : p.descriptionNoLimit, params),
    h1: fmt(p.h1, params),
    lead: p.lead,
  };
}

// ---------------------------------------------------------------------------
// File checks (pure; the island supplies the facts it measured in the browser)
// ---------------------------------------------------------------------------

/** Recognise a file from its first bytes, falling back to the name/MIME type. */
export function detectFileKind(head: Uint8Array, name = "", mimeType = ""): FileKind {
  const b = head;
  const ascii = (from: number, len: number) => String.fromCharCode(...b.subarray(from, from + len));
  if (b.length >= 5 && ascii(0, 5) === "%PDF-") return "pdf";
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "jpg";
  if (b.length >= 8 && b[0] === 0x89 && ascii(1, 3) === "PNG") return "png";
  if (b.length >= 12 && ascii(4, 4) === "ftyp" && /^(heic|heix|hevc|heim|heis|mif1|msf1)$/.test(ascii(8, 4))) return "heic";
  if (b.length >= 4 && ((b[0] === 0x49 && b[1] === 0x49 && b[2] === 0x2a && b[3] === 0) || (b[0] === 0x4d && b[1] === 0x4d && b[2] === 0 && b[3] === 0x2a))) {
    return "tiff";
  }
  if (b.length >= 12 && ascii(0, 4) === "RIFF" && ascii(8, 4) === "WEBP") return "webp";
  const ext = name.toLowerCase().split(".").pop() ?? "";
  const byExt: Record<string, FileKind> = {
    pdf: "pdf",
    jpg: "jpg",
    jpeg: "jpg",
    png: "png",
    heic: "heic",
    heif: "heic",
    tif: "tiff",
    tiff: "tiff",
    webp: "webp",
  };
  if (byExt[ext]) return byExt[ext];
  const byMime: Record<string, FileKind> = {
    "application/pdf": "pdf",
    "image/jpeg": "jpg",
    "image/png": "png",
    "image/heic": "heic",
    "image/heif": "heic",
    "image/tiff": "tiff",
    "image/webp": "webp",
  };
  return byMime[mimeType.toLowerCase()] ?? "other";
}

export interface FileFacts {
  name: string;
  kind: FileKind;
  bytes: number;
  /** Page count for PDFs (images = 1); null when it couldn't be read. */
  pages: number | null;
}

export type FileIssue =
  /** `label`: what to call an unknown type ("TXT"), from the file name. */
  | { id: "format"; kind: FileKind; label?: string }
  | { id: "size"; bytes: number; max: number }
  | { id: "pages"; pages: number; max: number }
  | { id: "pagesUnknown" };

export type FixId = "compress" | "split" | "convert";

export interface FileReport {
  name: string;
  issues: FileIssue[];
  /** Fixes the island can run for this file, in the order they should be applied. */
  fixes: FixId[];
}

export interface PresetReport {
  files: FileReport[];
  /** Sum of sizes when over `maxTotalBytes`. */
  total: { bytes: number; max: number } | null;
  /** The site wants one file and there are several. */
  combine: boolean;
  ok: boolean;
}

const IMAGE_KINDS: readonly FileKind[] = ["jpg", "png", "heic", "tiff", "webp"];

export function checkFilesAgainstPreset(files: readonly FileFacts[], preset: DestinationPreset): PresetReport {
  const accepted = new Set<FileKind>(preset.formats);
  const reports: FileReport[] = files.map((f) => {
    const issues: FileIssue[] = [];
    const fixes: FixId[] = [];
    const formatOk = accepted.has(f.kind);
    if (!formatOk) {
      const ext = /\.([a-z0-9]{1,8})$/i.exec(f.name)?.[1];
      issues.push(f.kind === "other" ? { id: "format", kind: f.kind, label: ext ? ext.toUpperCase() : f.name } : { id: "format", kind: f.kind });
      if (IMAGE_KINDS.includes(f.kind) && accepted.has("pdf")) fixes.push("convert");
    }
    if (f.kind === "pdf" && preset.maxPagesPerFile) {
      if (f.pages === null) issues.push({ id: "pagesUnknown" });
      else if (f.pages > preset.maxPagesPerFile) {
        issues.push({ id: "pages", pages: f.pages, max: preset.maxPagesPerFile });
        fixes.push("split");
      }
    }
    if (preset.maxFileBytes && f.bytes > preset.maxFileBytes) {
      issues.push({ id: "size", bytes: f.bytes, max: preset.maxFileBytes });
      if (f.kind === "pdf" && formatOk) fixes.push("compress");
    }
    return { name: f.name, issues, fixes };
  });
  const sum = files.reduce((acc, f) => acc + f.bytes, 0);
  const total = preset.maxTotalBytes && sum > preset.maxTotalBytes ? { bytes: sum, max: preset.maxTotalBytes } : null;
  const combine = preset.combine === "single_file" && files.length > 1;
  const ok = files.length > 0 && reports.every((r) => r.issues.length === 0) && !total && !combine;
  return { files: reports, total, combine, ok };
}

/** One sentence per issue, for the checker UI. */
export function describeIssue(
  issue: FileIssue,
  preset: Pick<DestinationPreset, "formats">,
  locale: Locale,
  ui: PresetsCopy["ui"],
): string {
  switch (issue.id) {
    case "format":
      return fmt(ui.formatBad, { type: issue.label ?? formatName(issue.kind), formats: presetFormatsLabel(preset, locale) });
    case "size":
      return fmt(ui.sizeBad, { size: formatSize(issue.bytes, locale), max: formatSize(issue.max, locale) });
    case "pages":
      return fmt(ui.pagesBad, { pages: issue.pages, max: issue.max });
    case "pagesUnknown":
      return ui.pagesUnknown;
  }
}
