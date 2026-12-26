/**
 * The text of documents on their way into the library. Pages that are only a picture are read in
 * this browser and get a text layer: they can be searched, and the document is named and filed by
 * what it says. What can't be read never keeps a document from being saved.
 */
import type { OcrPage } from "@freedomscan/core";
import type { DocPage, RgbaImage, Rotation } from "@freedomscan/ocr";
import type { TextLayerWord } from "@freedomscan/pdf";
import type { Box, DefaultFolderKey, DocumentDetail, DocumentType, Field, Folder, Locale, RegionCode } from "@freedomscan/schema";
import type { DataSource } from "../../data/types.ts";
import { isoDate } from "../../lib/dates.ts";
import { baseName } from "../../lib/download.ts";
import { jpegPagesToPdf } from "../../lib/jpegPdf.ts";
import type { OpenDocument } from "../../lib/read/document.ts";
import { isUnread, type Lack, lackOf } from "../../lib/read/scripts.ts";
import { ruledBy } from "../rules/apply.ts";

export interface PdfImagePage {
  bytes: Uint8Array;
  width: number;
  height: number;
  dpi: number;
  /** What was read on it. */
  read?: DocPage;
}

export interface Reading {
  /** Aborted: no more reading, the rest stays a picture. */
  signal: AbortSignal;
  /** 0..1 of what is read here. */
  onProgress?: (done: number) => void;
  /** Offers the reader for a script that pages lack. True: it is here now, and they are worth another look. */
  learn?: (lack: Lack) => Promise<boolean>;
}

/** Asked for when there is something to read; null: it stays unread. */
export type GetReading = () => Promise<Reading | null>;

/** For documents that arrive by themselves: reads when that takes no question and no download. */
export const readQuietly =
  (wanted: boolean | null, signal: AbortSignal = new AbortController().signal): GetReading =>
  async () => {
    if (wanted === false) return null;
    try {
      const { prepareReader, readerState } = await import("../../lib/read/reader.ts");
      if ((await readerState()).kind !== "stored") return null;
      await prepareReader({ signal });
      return { signal };
    } catch {
      return null;
    }
  };

const letters = (p: DocPage): number => p.lines.reduce((n, l) => n + l.text.length, 0);

interface Picture {
  picture: RgbaImage;
  dpi: number;
}

/**
 * Reads pictures one after the other; `undefined` for those that could not be read, or no longer were.
 * `again`: makes them once more, because reading uses up the pixels; pages in a script that had to be
 * fetched first take a second look.
 */
export async function readPictures(pictures: Picture[], { signal, onProgress, learn }: Reading, again: () => Promise<Picture[]>): Promise<(DocPage | undefined)[]> {
  const { readPicture } = await import("../../lib/read/reader.ts");
  const out: (DocPage | undefined)[] = pictures.map(() => undefined);
  const read = async (from: Picture[], which: number[]): Promise<void> => {
    for (const [k, i] of which.entries()) {
      if (signal.aborted) return;
      const { picture, dpi } = from[i]!;
      out[i] = (await readPicture(picture, { page: i + 1, dpi, signal, onProgress: (f) => onProgress?.((k + f) / which.length) }).catch(() => undefined)) ?? out[i];
    }
  };
  await read(pictures, [...pictures.keys()]);
  const lack = () => lackOf(out.filter((p) => p !== undefined));
  for (let l = await lack(); l && !signal.aborted && (await learn?.(l)); l = await lack()) {
    const { script } = l;
    await read(await again(), [...out.keys()].filter((i) => out[i]?.wants === script));
  }
  return out;
}

/** Clockwise turn that brings the pages of one photo upright; 0 when their text does not tell. */
export function turnOf(pages: readonly (DocPage | undefined)[]): Rotation {
  const sure = pages.filter((p) => p !== undefined && letters(p) >= 20 && p.confidence >= 0.6) as DocPage[];
  const turn = sure[0]?.rotation ?? 0;
  return sure.every((p) => p.rotation === turn) ? turn : 0;
}

/** From the upright page to the picture as it lies. */
function lying([x0, y0, x1, y1]: Box, rotation: Rotation): Box {
  if (rotation === 90) return [y0, 1 - x1, y1, 1 - x0];
  if (rotation === 180) return [1 - x1, 1 - y1, 1 - x0, 1 - y0];
  if (rotation === 270) return [1 - y1, x0, 1 - y0, x1];
  return [x0, y0, x1, y1];
}

export async function wordsOn(page: DocPage): Promise<TextLayerWord[]> {
  const { documentWords } = await import("@freedomscan/ocr/documents");
  return (documentWords([page])[0] ?? []).map((w) => ({ text: w.text, box: lying(w.box, page.rotation) }));
}

/** A page in a script nobody here reads stays a picture: its scraps would only look as if it had been read. */
export const onlyRead = (pages: PdfImagePage[]): PdfImagePage[] =>
  pages.map((page) => {
    const { read, ...picture } = page;
    return read && isUnread(read) ? picture : page;
  });

/** One PDF of photographed pages, with the text that was read behind the pictures. */
export async function photoPdf(pages: PdfImagePage[], title: string, language?: string): Promise<Uint8Array> {
  if (!pages.some((p) => p.read?.lines.length)) return jpegPagesToPdf(pages, title);
  const { composePdfBytes } = await import("@freedomscan/pdf/compose");
  return composePdfBytes({
    title,
    ...(language ? { language } : {}),
    pages: pages.map(({ bytes, width, height, dpi, read }) => ({ image: () => ({ bytes }), width, height, dpi, ...(read ? { words: () => wordsOn(read) } : {}) })),
  });
}

/** The same PDF with text behind the pages that were read (from 1). */
export async function searchablePdf(pdf: Uint8Array, count: number, read: ReadonlyMap<number, DocPage>, language?: string): Promise<Uint8Array> {
  const [{ composePdfBytes }, { extractText, notYetThere, TOO_UNREADABLE }] = await Promise.all([import("@freedomscan/pdf/compose"), import("@freedomscan/pdf/text")]);
  const own = await extractText(pdf, { pages: [...read.keys()].sort((a, b) => a - b), fields: false }).catch(() => []);
  return composePdfBytes({
    ...(language ? { language } : {}),
    sources: [() => pdf],
    pages: Array.from({ length: count }, (_, i) => {
      const page = read.get(i + 1);
      const said = own.find((p) => p.page === i + 1 && (p.unreadable ?? 0) < TOO_UNREADABLE)?.words ?? [];
      return { copy: i, ...(page ? { words: async () => notYetThere(await wordsOn(page), said) } : {}) };
    }),
  });
}

/** A change would break the signature of a signed PDF. */
export function isSigned(pdf: Uint8Array): boolean {
  const mark = [...("/ByteRange")].map((c) => c.charCodeAt(0));
  outer: for (let i = pdf.indexOf(mark[0]!); i >= 0; i = pdf.indexOf(mark[0]!, i + 1)) {
    for (let k = 1; k < mark.length; k++) if (pdf[i + k] !== mark[k]) continue outer;
    return true;
  }
  return false;
}

// ------------------------------------------------------------------------------------ what it says

/** Name, type and fields stand on the first pages. */
export const TELLING_PAGES = 8;

export interface Understood {
  type: DocumentType;
  typeConfidence: number;
  title: string;
  fields: Field[];
  documentDate: string | null;
  language?: string;
  needsReview: boolean;
}

export async function corePages(layouts: DocPage[]): Promise<OcrPage[]> {
  const { asDocument, toOcrPages } = await import("@freedomscan/ocr/documents");
  return toOcrPages(asDocument(layouts));
}

/**
 * Type, name and fields. With `layouts` tables and boxes are read too, which say more about an
 * invoice than its text alone. A document that says nothing keeps `title`, the name of its file.
 * `type`: somebody has said which kind it is, and only what stands on it is not known yet.
 */
export async function understand(pages: OcrPage[], layouts: DocPage[] | null, o: { locale: Locale; region: RegionCode; title: string; type?: DocumentType }): Promise<Understood> {
  const nothing: Understood = { type: o.type ?? "other", typeConfidence: o.type ? 1 : 0.3, title: o.title, fields: [], documentDate: null, needsReview: false };
  if (!pages.some((p) => p.text.trim())) return nothing;
  const [core, ocr] = await Promise.all([import("@freedomscan/core"), layouts ? import("@freedomscan/ocr/documents") : null]);
  const now = new Date();
  try {
    const doc = { locale: o.locale, region: o.region, now };
    const r = core.processCapture({
      ...doc,
      pages: pages.slice(0, TELLING_PAGES),
      ...(ocr && layouts ? { readFields: (type: DocumentType) => ocr.readDocumentFields({ ...doc, doc: layouts.slice(0, TELLING_PAGES), type: o.type ?? type }).fields } : {}),
    });
    const { fields, language } = r.meta;
    const type = o.type ?? r.meta.type;
    const documentDate = o.type ? core.documentDateFor(o.type, fields) : r.meta.documentDate;
    const known = type !== "other";
    const typeConfidence = o.type ? 1 : r.classification.confidence;
    return {
      type,
      typeConfidence,
      // "2026-12-22 Document" says less than the name of the file.
      title: known ? r.fileName : o.title,
      fields,
      documentDate: documentDate ?? null,
      ...(language ? { language } : {}),
      needsReview: known && (typeConfidence < 0.6 || fields.some((f) => f.needsReview)),
    };
  } catch {
    return nothing;
  }
}

/** Every page as plain text, for the search. */
export const textOf = (pages: OcrPage[]): { page: number; text: string }[] => pages.filter((p) => p.text.trim()).map((p) => ({ page: p.page, text: p.text }));

/** What a file is called before anything is known about it. */
export const titleOf = (fileName: string): string => baseName(fileName).replace(/_+/g, " ").trim() || isoDate(new Date());

/** Where a document belongs (§7.3). */
export interface Place {
  /** The folder of that type, or the nearest one this library has. */
  folder: Folder;
  /** That folder does not exist yet: `intoPlace` makes it. */
  missing?: { key: DefaultFolderKey; year: number };
  /** Somebody has chosen it: it counts more than any rule. */
  chosen?: true;
}

export async function placeFor(doc: { type: DocumentType; fields: Field[]; documentDate: string | null }, folders: Folder[], chosen?: string): Promise<Place> {
  const own = chosen ? folders.find((f) => f.id === chosen) : undefined;
  if (own) return { folder: own, chosen: true };
  const { defaultFolderKeyFor } = await import("@freedomscan/core");
  const taxYear = doc.type === "tax_form" ? doc.fields.find((f) => f.key === "taxYear")?.value : undefined;
  const year = typeof taxYear === "number" ? taxYear : Number((doc.documentDate ?? isoDate(new Date())).slice(0, 4));
  // Tax papers have a folder for each year.
  const there = folders.filter((f) => f.systemKey && (f.systemKey !== "tax_year" || f.name.includes(String(year))));
  const of = (key: DefaultFolderKey | null) => there.find((f) => f.systemKey === key);
  const key = defaultFolderKeyFor({ type: doc.type });
  const exact = of(key);
  if (exact) return { folder: exact };
  const near = defaultFolderKeyFor({ type: doc.type, available: there.map((f) => f.systemKey!) });
  return { folder: of(near) ?? of("inbox") ?? folders[0]!, ...(key ? { missing: { key, year } } : {}) };
}

/** The folder of a place, made now when it is missing. */
export const intoPlace = async (data: DataSource, { folder, missing }: Place): Promise<Folder> => (missing && data.defaultFolder ? data.defaultFolder(missing.key, missing.year) : folder);

/**
 * Puts what was read into a document of the library, as a new version. A document without a type gets
 * one, with its fields, and a name when it still goes by that of its file; one whose kind is known gets
 * the fields that nobody has read yet. null: no text. `place`: where it belongs, when nobody has filed it yet.
 */
export async function keepReading(
  data: DataSource,
  doc: DocumentDetail,
  bytes: Uint8Array,
  open: Pick<OpenDocument, "document" | "read" | "title">,
  o: { locale: Locale; region: RegionCode; reason: string },
): Promise<{ place: Place | null } | null> {
  const layouts = open.document.pages;
  const ocr = await corePages(layouts);
  const text = textOf(ocr);
  if (!text.length) return null;
  const kind = doc.type === "other" ? undefined : doc.type;
  const u = kind && doc.fields.length ? null : await understand(ocr, layouts, { ...o, title: doc.title, ...(kind ? { type: kind } : {}) });
  const language = u?.language ?? doc.language;
  const { embedDocumentMeta, readDocumentMeta } = await import("@freedomscan/pdf");
  const papers = await readDocumentMeta(bytes).catch(() => null);
  // (a file that carries our papers is called what the document is called)
  const unnamed = doc.title === titleOf(doc.source?.originalFileName ?? "") || (!papers && doc.title === open.title);
  const change = u && u.type !== "other" ? { type: u.type, fields: u.fields, documentDate: doc.documentDate ?? u.documentDate, ...(unnamed && !kind ? { title: u.title } : {}) } : null;

  const signed = isSigned(bytes);
  let pdf = open.read.size && !signed ? await searchablePdf(bytes, layouts.length, open.read, language) : bytes;
  // A server takes what a file says about itself along with its pages: one version, which is there as a whole or not at all.
  if (u && change && papers?.id === doc.id && !signed) pdf = await embedDocumentMeta(pdf, { ...papers, ...change, typeConfidence: u.typeConfidence, ...(language ? { language } : {}) });
  const after = await data.addVersion(doc.id, { file: new Blob([pdf as BlobPart], { type: "application/pdf" }), reason: o.reason, basedOn: doc.versionNumber, pages: layouts.length, text });
  if (!u || !change) return { place: null };
  if (after.type !== u.type || after.fields.length !== u.fields.length || (change.title ?? after.title) !== after.title) await data.updateDocument(doc.id, { ...change, needsReview: u.needsReview, reason: o.reason });

  const folders = await data.listFolders();
  if (folders.find((f) => f.id === doc.folderId)?.systemKey !== "inbox") return { place: null };
  const ruled = await ruledBy(data, { ...u, folderId: doc.folderId, tags: doc.tags, text });
  const { folder, missing } = ruled?.placed ? { folder: folders.find((f) => f.id === ruled.paper.folderId)!, missing: undefined } : await placeFor(u, folders);
  const place = { folder, ...(missing && data.defaultFolder ? { missing } : {}) };
  return { place: place.missing || folder.id !== doc.folderId ? place : null };
}
