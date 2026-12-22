/**
 * Turns a dropped/chosen file into a library document, entirely in this browser (§8.3):
 * PDF → page count, embedded document.json, text layer, type + fields; photo → (cleanup) → PDF.
 * Every library call has a fallback, so ingest works even while a library is still a stub.
 */
import {
  SENSITIVE_DOCUMENT_TYPES,
  TYPE_DEFAULT_FOLDER,
  type Box,
  type DocumentType,
  type Field,
  type Folder,
  type Locale,
} from "@freedomscan/schema";
import type { OcrLine, OcrPage } from "@freedomscan/core";
import type { CreateDocumentInput } from "../../data/types.ts";
import { generateRemindersFor } from "../../data/local-source.ts";
import { tryLib } from "../../lib/errors.ts";
import { blobToBytes, imageFileToJpeg, isHeic, isImageFile, isPdfFile } from "../../lib/codec.ts";
import { baseName } from "../../lib/download.ts";
import { buildMiniPdf, estimatePageCount } from "../../lib/miniPdf.ts";
import { isoDate } from "../../lib/dates.ts";

export class IngestError extends Error {
  readonly reason: "heic" | "unsupported" | "unreadable";
  constructor(reason: "heic" | "unsupported" | "unreadable", message?: string) {
    super(message ?? reason);
    this.reason = reason;
  }
}

export interface IngestOptions {
  locale: Locale;
  folders: Folder[];
  /** Explicit destination; otherwise picked from the document type (§7.3). */
  folderId?: string;
  cleanup?: boolean;
}

/** Groups extracted words into lines by their vertical position (for classification/extraction). */
export function wordsToOcrPage(page: number, text: string, words: { text: string; box: Box }[]): OcrPage {
  const sorted = [...words].sort((a, b) => a.box[1] - b.box[1] || a.box[0] - b.box[0]);
  const lines: OcrLine[] = [];
  for (const w of sorted) {
    const last = lines[lines.length - 1];
    if (last && Math.abs(last.box[1] - w.box[1]) < 0.008) {
      last.words.push({ text: w.text, box: w.box });
      last.box = [Math.min(last.box[0], w.box[0]), Math.min(last.box[1], w.box[1]), Math.max(last.box[2], w.box[2]), Math.max(last.box[3], w.box[3])];
    } else {
      lines.push({ text: "", box: [...w.box] as Box, words: [{ text: w.text, box: w.box }] });
    }
  }
  for (const l of lines) l.text = l.words.sort((a, b) => a.box[0] - b.box[0]).map((w) => w.text).join(" ");
  return { page, text, lines };
}

async function readPdf(bytes: Uint8Array) {
  const pdf = await import("@freedomscan/pdf");
  const info = await tryLib(() => pdf.getPdfInfo(bytes), null).catch(() => null);
  const meta = await tryLib(() => pdf.readDocumentMeta(bytes), null).catch(() => null);
  const extracted = await tryLib(() => pdf.extractText(bytes), []).catch(() => []);
  return {
    pages: info?.pageCount ?? (extracted.length || estimatePageCount(bytes)),
    title: info?.title,
    meta,
    ocr: extracted.map((p) => wordsToOcrPage(p.page, p.text, p.words)),
  };
}

async function understand(ocr: OcrPage[], locale: Locale, fallbackTitle: string) {
  const core = await import("@freedomscan/core");
  const cls = await tryLib(() => core.classifyDocument({ pages: ocr, locale }), null).catch(() => null);
  const type: DocumentType = cls?.type ?? "other";
  const fields: Field[] = ocr.length ? await tryLib(() => core.extractFields({ type, pages: ocr, locale }), []).catch(() => []) : [];
  const dateField = fields.find((f) => ["date", "issueDate", "payDate", "purchaseDate", "effectiveDate", "startDate"].includes(f.key) && typeof f.value === "string");
  const documentDate = typeof dateField?.value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(dateField.value) ? dateField.value : null;
  const title = await tryLib(() => core.buildDocumentName({ type, fields, documentDate, title: fallbackTitle }, { locale }), fallbackTitle).catch(() => fallbackTitle);
  return { type, typeConfidence: cls?.confidence ?? 0.3, fields, documentDate, title: title || fallbackTitle };
}

function pickFolder(type: DocumentType, folders: Folder[], explicit?: string): Folder {
  if (explicit) {
    const f = folders.find((x) => x.id === explicit);
    if (f) return f;
  }
  const key = TYPE_DEFAULT_FOLDER[type];
  const byKey = key ? folders.find((f) => f.systemKey === key) : undefined;
  return byKey ?? folders.find((f) => f.systemKey === "inbox") ?? folders[0]!;
}

async function imageToPdf(file: File, cleanup: boolean): Promise<{ bytes: Uint8Array; pages: number }> {
  let jpeg: Awaited<ReturnType<typeof imageFileToJpeg>>;
  try {
    jpeg = await imageFileToJpeg(file);
  } catch (e) {
    if (isHeic(file)) throw new IngestError("heic");
    throw new IngestError("unreadable", (e as Error).message);
  }
  let { bytes, width, height } = jpeg;
  if (cleanup) {
    // Crop + straighten + auto filter with @freedomscan/imaging when available.
    try {
      const imaging = await import("@freedomscan/imaging");
      const { rgbaToBlob } = await import("../../lib/codec.ts");
      let img = { width: jpeg.rgba.width, height: jpeg.rgba.height, data: jpeg.rgba.data };
      const quad = imaging.detectDocument(img);
      if (quad && quad.confidence >= 0.6) img = imaging.warpPerspective(img, quad.quad);
      img = imaging.applyFilter(img, "auto");
      bytes = await blobToBytes(await rgbaToBlob(img, "image/jpeg", 0.88));
      width = img.width;
      height = img.height;
    } catch {
      // Keep the original photo.
    }
  }
  try {
    const pdf = await import("@freedomscan/pdf");
    const out = await pdf.imagesToPdf([{ image: { bytes, mimeType: "image/jpeg", width, height, dpi: 200 }, size: "fit" }], { title: baseName(file.name) });
    return { bytes: out, pages: 1 };
  } catch {
    // Fallback writer: one JPEG page at 200 dpi.
    const result = buildMiniPdf([{ kind: "image", jpeg: bytes, widthPx: width, heightPx: height, widthPt: (width / 200) * 72, heightPt: (height / 200) * 72 }], { title: baseName(file.name) });
    return { bytes: result.bytes, pages: 1 };
  }
}

/** File → document input ready for DataSource.createDocument. */
export async function prepareDocument(file: File, opts: IngestOptions): Promise<CreateDocumentInput> {
  const fallbackTitle = baseName(file.name).replace(/[_]+/g, " ").trim() || isoDate(new Date());
  if (isPdfFile(file)) {
    const bytes = await blobToBytes(file);
    if (!(bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46)) throw new IngestError("unreadable");
    const read = await readPdf(bytes);
    if (read.meta) {
      // A Freedomscan PDF: its document.json is the truth (§8.9.2).
      const m = read.meta;
      const folder = pickFolder(m.type, opts.folders, opts.folderId);
      return {
        file,
        fileName: file.name,
        title: m.title,
        type: m.type,
        folderId: folder.id,
        pages: m.pages || read.pages,
        fields: m.fields,
        tags: m.tags,
        documentDate: m.documentDate ?? null,
        source: { kind: "upload", originalFileName: file.name },
        sensitivity: m.sensitivity,
        ...(m.typeConfidence !== undefined ? { typeConfidence: m.typeConfidence } : {}),
        ...(m.language ? { language: m.language } : {}),
        text: read.ocr.map((p) => ({ page: p.page, text: p.text })),
      };
    }
    const u = await understand(read.ocr, opts.locale, read.title || fallbackTitle);
    const folder = pickFolder(u.type, opts.folders, opts.folderId);
    const specs = await generateRemindersFor(u.type, u.fields, u.documentDate).catch(() => []);
    return {
      file,
      fileName: file.name,
      title: u.title,
      type: u.type,
      folderId: folder.id,
      pages: read.pages,
      fields: u.fields,
      tags: [],
      documentDate: u.documentDate,
      source: { kind: "upload", originalFileName: file.name },
      sensitivity: SENSITIVE_DOCUMENT_TYPES.has(u.type) || folder.sensitive ? "sensitive" : "normal",
      typeConfidence: u.typeConfidence,
      needsReview: u.fields.some((f) => f.needsReview) || u.typeConfidence < 0.6,
      text: read.ocr.map((p) => ({ page: p.page, text: p.text })),
      reminders: specs.map((s) => ({ kind: s.kind, ...(s.fieldKey ? { fieldKey: s.fieldKey } : {}), dueDate: s.dueDate, leadTimes: s.leadTimes, enabled: s.enabled, title: u.title, nextFireAt: null })),
    };
  }
  if (isImageFile(file)) {
    const { bytes, pages } = await imageToPdf(file, opts.cleanup ?? true);
    const folder = pickFolder("other", opts.folders, opts.folderId);
    return {
      file: new Blob([bytes as BlobPart], { type: "application/pdf" }),
      fileName: `${baseName(file.name)}.pdf`,
      title: fallbackTitle,
      type: "other",
      folderId: folder.id,
      pages,
      fields: [],
      tags: [],
      documentDate: null,
      source: { kind: "upload", originalFileName: file.name },
      typeConfidence: 0.3,
      needsReview: true,
      text: [],
    };
  }
  throw new IngestError("unsupported");
}
