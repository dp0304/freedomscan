/**
 * The tool registry (§8.19 "第一版的工具"). One entry per tool page. Slugs are English and stable
 * across locales (`/{locale}/{slug}/`); titles, descriptions and FAQs are localized in src/i18n.
 */

export const TOOL_IDS = [
  "photoToScan",
  "idCardCopy",
  "signature",
  "compressPdf",
  "pdfToWord",
  "jpgToPdf",
  "mergePdf",
] as const;
export type ToolId = (typeof TOOL_IDS)[number];

export type ToolCategory = "scan" | "pdf";

export interface ToolDef {
  id: ToolId;
  slug: string;
  category: ToolCategory;
  /** Related tools shown at the bottom of the page (§8.19 page structure #6). */
  related: ToolId[];
  /** Libraries the island needs at runtime (for the README / "coming soon" logic). */
  needs: ("pdf" | "imaging" | "pdfjs")[];
}

export const TOOLS: Record<ToolId, ToolDef> = {
  photoToScan: {
    id: "photoToScan",
    slug: "photo-to-scan",
    category: "scan",
    related: ["jpgToPdf", "idCardCopy", "compressPdf"],
    needs: ["imaging", "pdf"],
  },
  idCardCopy: {
    id: "idCardCopy",
    slug: "id-card-front-back",
    category: "scan",
    related: ["photoToScan", "compressPdf", "jpgToPdf"],
    needs: ["imaging", "pdf"],
  },
  signature: {
    id: "signature",
    slug: "remove-signature-background",
    category: "scan",
    related: ["photoToScan", "jpgToPdf", "pdfToWord"],
    needs: ["imaging"],
  },
  compressPdf: {
    id: "compressPdf",
    slug: "compress-pdf",
    category: "pdf",
    related: ["mergePdf", "jpgToPdf", "pdfToWord"],
    needs: ["pdf", "pdfjs"],
  },
  pdfToWord: {
    id: "pdfToWord",
    slug: "pdf-to-word",
    category: "pdf",
    related: ["compressPdf", "mergePdf", "photoToScan"],
    needs: ["pdf"],
  },
  jpgToPdf: {
    id: "jpgToPdf",
    slug: "jpg-to-pdf",
    category: "pdf",
    related: ["mergePdf", "compressPdf", "photoToScan"],
    needs: ["pdf"],
  },
  mergePdf: {
    id: "mergePdf",
    slug: "merge-pdf",
    category: "pdf",
    related: ["compressPdf", "jpgToPdf", "pdfToWord"],
    needs: ["pdf"],
  },
};

/**
 * "Compress PDF to {size}" landing pages (§8.4 targets, §8.19 "PDF 壓縮到指定大小（200KB、1MB 等）").
 * Each one is the compress tool with the target preselected.
 * Decimal bytes on purpose: upload forms disagree on 1 KB = 1000 or 1024 bytes, and a file under
 * 200,000 bytes passes both readings of "200 KB".
 */
export const COMPRESS_TARGETS = [
  { id: "200kb", bytes: 200_000 },
  { id: "500kb", bytes: 500_000 },
  { id: "1mb", bytes: 1_000_000 },
  { id: "2mb", bytes: 2_000_000 },
] as const;
export type CompressTargetId = (typeof COMPRESS_TARGETS)[number]["id"];

export function compressTargetBytes(id: CompressTargetId): number {
  const t = COMPRESS_TARGETS.find((x) => x.id === id);
  if (!t) throw new Error(`unknown compress target ${id}`);
  return t.bytes;
}

export function compressTargetSlug(id: CompressTargetId): string {
  return `${TOOLS.compressPdf.slug}-to-${id}`;
}

/** Path segments that hold families of generated spec pages. */
export const ID_PHOTO_SEGMENT = "id-photo";
export const PRESET_SEGMENT = "upload-requirements";

/** Every first-level slug must be unique (tools, compress variants, family indexes). */
export function allTopLevelSlugs(): string[] {
  return [
    ...TOOL_IDS.map((id) => TOOLS[id].slug),
    ...COMPRESS_TARGETS.map((t) => compressTargetSlug(t.id)),
    ID_PHOTO_SEGMENT,
    PRESET_SEGMENT,
  ];
}

/** URL-safe, lowercase ASCII slug from a data id ("us_passport" → "us-passport"). */
export function slugify(input: string): string {
  return input
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);
}
