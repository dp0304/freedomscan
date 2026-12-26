/** What leaves the translate tools: a PDF that can be searched, pictures, a Word file, the text. */
import type { DocPage } from "@freedomscan/ocr";
import { pageIn, wordsIn } from "@freedomscan/ocr/pieces";
import { blobToBytes, blobToRgba } from "../../lib/codec.ts";
import { safeFileName } from "../../lib/download.ts";
import type { PdfSource, ToolOutput } from "./common.tsx";
import { type How, type Picture, saidOf, type Sheet, stageOf } from "./translate.ts";

export const FORMATS = ["pdf", "picture", "docx"] as const;
export type Format = (typeof FORMATS)[number];

interface Papers {
  sheets: readonly Sheet[];
  how: Pick<How, "from" | "to">;
  /** Name of the files, without an ending. */
  title: string;
  /** The page as it came, drawn if it wasn't yet. */
  pictureOf: (sheet: Sheet) => Promise<Picture>;
}

const DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

/** The page with its words in the other language; as it is where it has none. */
function layoutOf(s: Sheet, { sheets, how }: Pick<Papers, "sheets" | "how">): DocPage | null {
  if (!s.read) return null;
  const { layout, pieces } = s.read;
  const said = stageOf(s, sheets, how) === "done" ? saidOf(s, how) : undefined;
  return said ? { ...pageIn(layout, pieces, said.texts), languages: [how.to] } : layout;
}

/** Everything that can be read on the pages, for the clipboard. */
export async function textOf(papers: Pick<Papers, "sheets" | "how">): Promise<string> {
  const { asDocument, documentText } = await import("@freedomscan/ocr/documents");
  const pages = papers.sheets.flatMap((s) => layoutOf(s, papers) ?? []);
  return pages.length ? documentText(asDocument(pages), { stamps: false }) : "";
}

/** Pages that couldn't be opened are left out: there is nothing to show of them. */
const canShow = (s: Sheet): boolean => s.picture !== null || !(s.source instanceof File);

async function pdfOf(papers: Papers): Promise<Uint8Array> {
  const { how, title } = papers;
  const { composePdfBytes } = await import("@freedomscan/pdf/compose");
  const files: PdfSource[] = [];
  const pages = papers.sheets.filter(canShow).map((s) => {
    const made = saidOf(s, how)?.made;
    const words = s.read && (made || s.scan) ? () => wordsIn(s.read!.layout, s.read!.pieces, made?.places ?? []) : undefined;
    if (!made && !(s.source instanceof File)) {
      // Nothing changed on it: it stays what it is.
      const { pdf, page } = s.source;
      if (!files.includes(pdf)) files.push(pdf);
      return { copy: page - 1, source: files.indexOf(pdf), ...(words ? { words } : {}) };
    }
    // Set pages were drawn, so their picture is here.
    const { blob, width, height, dpi } = s.picture!;
    return { image: async () => ({ bytes: await blobToBytes(made?.picture ?? blob) }), width, height, dpi, ...(words ? { words } : {}) };
  });
  return composePdfBytes({ title, language: how.to, sources: files.map((f) => () => f.bytes), pages });
}

async function picturesOf({ sheets, how, title, pictureOf }: Papers): Promise<ToolOutput> {
  const list: Uint8Array[] = [];
  for (const s of sheets.filter(canShow)) list.push(await blobToBytes(saidOf(s, how)?.made?.picture ?? (await pictureOf(s)).blob));
  if (list.length === 1) return { name: safeFileName(title, "jpg"), bytes: list[0]!, mime: "image/jpeg" };
  const { createZip } = await import("../../lib/zip.ts");
  return { name: safeFileName(title, "zip"), bytes: createZip(list.map((bytes, i) => ({ name: safeFileName(`${title} ${i + 1}`, "jpg"), bytes }))), mime: "application/zip" };
}

async function docxOf(papers: Papers): Promise<Uint8Array> {
  const { sheets, how, title, pictureOf } = papers;
  const [{ asDocument }, { documentToDocx }, { createCanvasCodec }] = await Promise.all([import("@freedomscan/ocr/documents"), import("@freedomscan/pdf/office"), import("@freedomscan/pdf/canvas-codec")]);
  const pages = sheets.filter((s) => s.read && canShow(s));
  const document = asDocument(pages.map((s) => layoutOf(s, papers)!));
  return documentToDocx(
    { ...document, languages: [how.to] },
    {
      title,
      codec: createCanvasCodec(),
      // Pictures and stamps are cut out of the page as it looks now.
      images: async (n) => blobToRgba(saidOf(pages[n - 1]!, how)?.made?.picture ?? (await pictureOf(pages[n - 1]!)).blob),
    },
  );
}

export async function outputOf(format: Format, papers: Papers): Promise<ToolOutput> {
  if (format === "picture") return picturesOf(papers);
  if (format === "docx") return { name: safeFileName(papers.title, "docx"), bytes: await docxOf(papers), mime: DOCX };
  return { name: safeFileName(papers.title), bytes: await pdfOf(papers), mime: "application/pdf", pages: papers.sheets.filter(canShow).length };
}
