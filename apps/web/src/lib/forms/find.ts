/** What a page of a form leaves open: its picture without any answers, and what is printed on it, go to a worker. */
import type { PDFDocumentProxy } from "pdfjs-dist";
import type { DocPage } from "@freedomscan/ocr";
import type { FindBlanksInput, PageBlanks } from "@freedomscan/ocr/blanks";
import { renderPageToCanvas } from "../pdfjs.ts";
import { workerFor } from "../worker.ts";

export type FindJob = FindBlanksInput & { region: string };

const find = workerFor<FindJob, PageBlanks>(() => new Worker(new URL("./find.worker.ts", import.meta.url), { type: "module", name: "forms" }));

/** Fine lines of a table are still a pixel wide. */
const SIDE = 2000;

export async function blanksOn(pdf: PDFDocumentProxy, page: Pick<DocPage, "page" | "width" | "height" | "lines">, fields: NonNullable<FindBlanksInput["fields"]>, region: string, signal: AbortSignal): Promise<PageBlanks> {
  const base = (await pdf.getPage(page.page)).getViewport({ scale: 1 });
  const { canvas, ctx } = await renderPageToCanvas(pdf, page.page, SIDE / Math.max(base.width, base.height), undefined, { blankForms: true });
  signal.throwIfAborted();
  const { width, height, data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
  canvas.width = canvas.height = 0;
  return find({ page: page.page, width: page.width, height: page.height, lines: page.lines, pixels: { width, height, data }, ...(fields.length ? { fields } : {}), region }, { signal });
}
