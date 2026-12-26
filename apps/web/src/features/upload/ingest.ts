/**
 * Turns a dropped/chosen file into a library document, entirely in this browser (§8.3):
 * PDF → page count, embedded document.json, text layer, type + fields; photo → (cleanup) → PDF.
 * Pages that are only a picture are read on the way, when that is wanted (./recognize.ts).
 */
import { SENSITIVE_DOCUMENT_TYPES, type Box, type DocumentDetail, type FilingRule, type Folder, type Locale, type RegionCode } from "@freedomscan/schema";
import type { OcrLine, OcrPage } from "@freedomscan/core";
import type { DocPage } from "@freedomscan/ocr";
import type { CreateDocumentInput, DataSource } from "../../data/types.ts";
import { generateRemindersFor } from "../../data/local-source.ts";
import type { AutoFixId, FilterMode, ResolvedFilter } from "@freedomscan/imaging";
import { blobToBytes, blobToRgba, imageFileToJpeg, isHeic, isImageFile, isPdfFile } from "../../lib/codec.ts";
import type { Rotation, ScanSettings, SheetFound } from "../../lib/scan/helpers.ts";
import { baseName } from "../../lib/download.ts";
import { jpegPagesToPdf } from "../../lib/jpegPdf.ts";
import { estimatePageCount } from "../../lib/miniPdf.ts";
import { rememberRuled, ruledBy } from "../rules/apply.ts";
import { corePages, type GetReading, intoPlace, isSigned, onlyRead, type PdfImagePage, photoPdf, type Place, placeFor, readPictures, searchablePdf, TELLING_PAGES, textOf, titleOf, turnOf, understand, type Understood } from "./recognize.ts";

export class IngestError extends Error {
  readonly reason: "heic" | "unsupported" | "unreadable";
  constructor(reason: "heic" | "unsupported" | "unreadable", message?: string) {
    super(message ?? reason);
    this.reason = reason;
  }
}

export interface IngestOptions {
  locale: Locale;
  region: RegionCode;
  folders: Folder[];
  /** Explicit destination; otherwise picked from the document type (§7.3). */
  folderId?: string;
  /** Photos: flatten + one-tap fix + filter (default true). */
  cleanup?: boolean;
  /** Photos: the look chosen in the scan editor (otherwise the defaults, measured on the page). */
  scan?: PhotoScan;
  read?: GetReading;
}

/** What is saved. */
export interface PreparedDocument extends CreateDocumentInput {
  /** Where it belongs; `folderId` is the nearest folder there is. */
  place?: Place;
  /** The PDF with a text layer, a version of its own: the file that came in stays as it was. */
  searchable?: Blob;
}

/** `rule`: the filing rule that chose its folder. */
export type SavedDocument = DocumentDetail & { rule?: FilingRule };

/** `reason`: what the version with the text layer is called. */
export async function saveDocument(data: DataSource, { searchable, place, ...input }: PreparedDocument, reason: string): Promise<SavedDocument> {
  const ruled = place && !place.chosen ? await ruledBy(data, input) : null;
  const doc = await data.createDocument({
    ...(ruled?.paper ?? input),
    ...(place && !ruled?.placed ? { folderId: (await intoPlace(data, place)).id } : {}),
    // The rules have had their turn, or somebody has chosen the folder.
    ...(ruled || place?.chosen ? { filed: true } : {}),
  });
  if (ruled?.placed) void rememberRuled(data, [doc.id], doc.folderId).catch(() => undefined);
  const saved = searchable ? await data.addVersion(doc.id, { file: searchable, reason, basedOn: doc.versionNumber, pages: input.pages, ...(input.text ? { text: input.text } : {}) }) : doc;
  return ruled?.placed ? { ...saved, rule: ruled.rule } : saved;
}

/** The scan editor's result for one photo (see ScanReview). */
export interface PhotoScan {
  key: string;
  settings: ScanSettings;
  sheet: SheetFound | null;
  applied: AutoFixId[][] | null;
  resolved: ResolvedFilter[] | null;
  photo: (boolean | null)[] | null;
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
  const info = await pdf.getPdfInfo(bytes).catch(() => null);
  const meta = await pdf.readDocumentMeta(bytes).catch(() => null);
  const extracted = await pdf.extractText(bytes).catch(() => []);
  return {
    opens: info !== null || extracted.length > 0,
    pages: info?.pageCount || extracted.length || estimatePageCount(bytes),
    title: info?.title,
    meta,
    ocr: extracted.map((p) => wordsToOcrPage(p.page, p.text, p.words)),
  };
}

/** Fields, folder, reminders … of a document that says what it is. */
async function filed(u: Understood, o: { folders: Folder[]; folderId?: string }) {
  const place = await placeFor(u, o.folders, o.folderId);
  const specs = await generateRemindersFor(u.type, u.fields, u.documentDate).catch(() => []);
  return {
    title: u.title,
    type: u.type,
    folderId: place.folder.id,
    place,
    fields: u.fields,
    tags: [],
    documentDate: u.documentDate,
    sensitivity: SENSITIVE_DOCUMENT_TYPES.has(u.type) || place.folder.sensitive ? ("sensitive" as const) : ("normal" as const),
    typeConfidence: u.typeConfidence,
    ...(u.language ? { language: u.language } : {}),
    needsReview: u.needsReview,
    reminders: specs.map((s) => ({ kind: s.kind, ...(s.fieldKey ? { fieldKey: s.fieldKey } : {}), dueDate: s.dueDate, leadTimes: s.leadTimes, enabled: s.enabled, title: u.title, nextFireAt: null })),
  };
}

/**
 * Photo → PDF pages. With cleanup, the scan engine (Web Worker) decodes the photo at 3200 px,
 * finds and flattens the page, applies the one-tap fix and the filter (or the editor's choices),
 * and may split a book spread into two pages. Without cleanup (or if that fails), the photo as is.
 */
export async function photoPages(file: File, opts: { cleanup: boolean; scan?: PhotoScan | undefined; look?: FilterMode; read?: GetReading | undefined }): Promise<PdfImagePage[]> {
  const { pageDpi, defaultScanSettings, SCAN_MAX_SIDE } = await import("../../lib/scan/helpers.ts");
  const wanted = (await opts.read?.()) ?? null;
  if (opts.cleanup) {
    const client = await import("../../lib/scan/client.ts");
    const key = opts.scan?.key ?? client.scanKey("ingest");
    const settings = opts.scan?.settings ?? defaultScanSettings(opts.look);
    const render = async (extra: { reading?: boolean; rotation?: Rotation }) => {
      const { reading = false, rotation = settings.rotation } = extra;
      const r = await client.scan("render", { key, source: file, settings: { ...settings, rotation }, sheet: opts.scan?.sheet ?? null, applied: opts.scan?.applied ?? null, resolved: opts.scan?.resolved ?? null, photo: opts.scan?.photo ?? null, reading });
      return r.pages.map((p) => ({ ...p, dpi: pageDpi(p.width, p.height) }));
    };
    try {
      const pages = await render({ reading: wanted !== null });
      if (pages.length) {
        const pictures = (of: typeof pages) => of.map((p) => ({ picture: p.reading!, dpi: p.dpi }));
        const read = wanted ? await readPictures(pictures(pages), wanted, async () => pictures(await render({ reading: true }))) : [];
        // Taken sideways: the text tells, unless somebody turned the page by hand.
        const turn = settings.rotation === 0 ? turnOf(read) : 0;
        const upright = turn ? await render({ rotation: turn }) : pages;
        return upright.map(({ bytes, width, height, dpi }, i) => {
          const page = read[i];
          return { bytes, width, height, dpi, ...(page ? { read: { ...page, rotation: ((page.rotation - turn + 360) % 360) as Rotation } } : {}) };
        });
      }
    } catch (e) {
      if (isHeic(file)) throw new IngestError("heic");
      // Fall through: keep the original photo.
      void e;
    } finally {
      if (!opts.scan) client.releaseScans([key]);
    }
  }
  let jpeg: Awaited<ReturnType<typeof imageFileToJpeg>>;
  try {
    jpeg = await imageFileToJpeg(file, SCAN_MAX_SIDE);
  } catch (e) {
    if (isHeic(file)) throw new IngestError("heic");
    throw new IngestError("unreadable", (e as Error).message);
  }
  const page = { bytes: jpeg.bytes, width: jpeg.width, height: jpeg.height, dpi: pageDpi(jpeg.width, jpeg.height) };
  if (!wanted) return [page];
  const picture = async () => [{ picture: await blobToRgba(new Blob([jpeg.bytes as BlobPart], { type: "image/jpeg" }), SCAN_MAX_SIDE), dpi: page.dpi }];
  const [read] = await readPictures(await picture(), wanted, picture);
  return [{ ...page, ...(read ? { read } : {}) }];
}

/**
 * Photos for a tool that works on PDFs: cut out, flattened, one page each. The look only takes the
 * shadows off, because a stronger one costs letters when the page is read.
 */
export async function photosToPdf(files: File[], title: string): Promise<{ bytes: Uint8Array; pages: number }> {
  const pages: PdfImagePage[] = [];
  for (const file of files) pages.push(...(await photoPages(file, { cleanup: true, look: "no_shadow" })));
  return { bytes: jpegPagesToPdf(pages, title), pages: pages.length };
}

/** Photographed pages as a document, named and filed by what was read on them. */
async function photosDocument(photos: PdfImagePage[], first: File, opts: IngestOptions): Promise<PreparedDocument> {
  const pages = onlyRead(photos);
  const read = pages.flatMap((p): DocPage[] => (p.read ? [p.read] : []));
  const ocr = await numbered(pages);
  // (Tables that go on over pages need all of them.)
  const u = await understand(ocr, read.length === pages.length ? read : null, { ...opts, title: titleOf(first.name) });
  return {
    file: new Blob([(await photoPdf(pages, u.title, u.language)) as BlobPart], { type: "application/pdf" }),
    fileName: `${baseName(first.name)}.pdf`,
    pages: pages.length,
    source: { kind: "upload", originalFileName: first.name },
    text: textOf(ocr),
    ...(await filed(u, opts)),
  };
}

/** What was read, with the page numbers of the document. */
async function numbered(pages: PdfImagePage[]): Promise<OcrPage[]> {
  const out: OcrPage[] = [];
  for (const [i, { read }] of pages.entries()) if (read) out.push(...(await corePages([read])).map((p) => ({ ...p, page: i + 1 })));
  return out;
}

/**
 * Several photos → ONE multi-page document, like a scan session (each photo is one page, a book
 * spread two). A photo that can't be read is reported through `onError` and left out; null when
 * none could be read.
 */
export async function prepareMergedPhotos(
  files: File[],
  opts: Omit<IngestOptions, "scan"> & {
    scans?: Map<File, PhotoScan>;
    onStart?: (file: File) => void;
    onDone?: (file: File) => void;
    onError?: (file: File, error: unknown) => void;
  },
): Promise<PreparedDocument | null> {
  const pages: PdfImagePage[] = [];
  for (const file of files) {
    opts.onStart?.(file);
    try {
      pages.push(...(await photoPages(file, { cleanup: opts.cleanup ?? true, scan: opts.scans?.get(file), read: opts.read })));
    } catch (e) {
      opts.onError?.(file, e);
    }
    opts.onDone?.(file);
  }
  const first = files[0];
  return pages.length && first ? photosDocument(pages, first, opts) : null;
}

/** The layout of the first pages, and of pages that are only pictures what is read on them. */
async function readScans(bytes: Uint8Array, texts: OcrPage[], pages: number, read?: GetReading): Promise<{ layouts: DocPage[]; read: ReadonlyMap<number, DocPage> } | null> {
  const upTo = (n: number) => Array.from({ length: Math.min(n, pages) }, (_, i) => i + 1);
  const { FEW_LETTERS } = await import("@freedomscan/ocr/documents");
  const poor = read ? upTo(pages).filter((n) => (texts.find((p) => p.page === n)?.text.length ?? 0) < FEW_LETTERS) : [];
  try {
    const { openDocument } = await import("../../lib/read/document.ts");
    const doc = await openDocument(bytes, undefined, upTo(Math.max(TELLING_PAGES, ...poor)));
    try {
      const wanted = doc.unread.length ? await read?.() : null;
      if (wanted) {
        const rest = () => doc.readRest({ signal: wanted.signal, onProgress: (_page, _of, done) => wanted.onProgress?.(done) }).catch(() => undefined);
        await rest();
        while (doc.lacks && !wanted.signal.aborted && (await wanted.learn?.(doc.lacks))) await rest();
      }
      return { layouts: doc.document.pages, read: doc.read };
    } finally {
      await doc.close();
    }
  } catch {
    return null;
  }
}

/** File → document input ready for `saveDocument`. */
export async function prepareDocument(file: File, opts: IngestOptions): Promise<PreparedDocument> {
  if (isPdfFile(file)) {
    const bytes = await blobToBytes(file);
    if (!(bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46)) throw new IngestError("unreadable");
    const pdf = await readPdf(bytes);
    const scans = await readScans(bytes, pdf.ocr, pdf.pages, opts.read);
    // Cut off on its way, or no PDF at all: kept, a blank page would stand for it until the day it is needed.
    if (!pdf.opens && !scans) throw new IngestError("unreadable");
    const ocr: OcrPage[] = [];
    for (let page = 1; page <= pdf.pages; page++) {
      const read = scans?.read.get(page);
      const known = read ? (await corePages([read])).map((p) => ({ ...p, page })) : pdf.ocr.filter((p) => p.page === page);
      ocr.push(...known);
    }
    const base = { file, fileName: file.name, pages: pdf.pages, source: { kind: "upload" as const, originalFileName: file.name }, text: textOf(ocr) };
    const searchable = async (language?: string) =>
      scans?.read.size && !isSigned(bytes) ? { searchable: new Blob([(await searchablePdf(bytes, pdf.pages, scans.read, language)) as BlobPart], { type: "application/pdf" }) } : {};
    if (pdf.meta) {
      // A Freedomscan PDF: its document.json is the truth (§8.9.2).
      const m = pdf.meta;
      const place = await placeFor({ type: m.type, fields: m.fields, documentDate: m.documentDate ?? null }, opts.folders, opts.folderId);
      return {
        ...base,
        title: m.title,
        type: m.type,
        folderId: place.folder.id,
        place,
        pages: m.pages || pdf.pages,
        fields: m.fields,
        reminders: m.reminders.map((r) => ({ ...r, title: r.title ?? m.title, nextFireAt: null })),
        tags: m.tags,
        documentDate: m.documentDate ?? null,
        sensitivity: m.sensitivity,
        ...(m.typeConfidence !== undefined ? { typeConfidence: m.typeConfidence } : {}),
        ...(m.language ? { language: m.language } : {}),
        ...(await searchable(m.language)),
      };
    }
    const u = await understand(ocr, scans?.layouts ?? null, { ...opts, title: pdf.title || titleOf(file.name) });
    return { ...base, ...(await filed(u, opts)), ...(await searchable(u.language)) };
  }
  if (isImageFile(file)) return photosDocument(await photoPages(file, { cleanup: opts.cleanup ?? true, scan: opts.scan, read: opts.read }), file, opts);
  throw new IngestError("unsupported");
}
