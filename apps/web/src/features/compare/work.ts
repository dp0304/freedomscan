/** From two files to what differs between them: the words of both, then the comparison (`compare.worker.ts`). */
import type { OcrPage } from "@freedomscan/core";
import type { Change, Comparison } from "@freedomscan/core/compare";
import type { DocPage } from "@freedomscan/ocr";
import type { OpenDocument } from "../../lib/read/document.ts";
import { workerFor } from "../../lib/worker.ts";
import type { Spot } from "./sheets.ts";

/** One paper, ready to be compared. */
export interface Paper {
  pages: OcrPage[];
  /** Of every page as it is shown, in any unit. */
  sizes: { width: number; height: number }[];
  /** The words came with the file. Those that were read from a picture may be wrong. */
  exact: boolean;
  /** Pages that are still only a picture, because somebody said no to reading them. */
  unread: number[];
}

/** Pages without a word: a photo, the blank back of a sheet, a scan nobody could read. What they say was not compared. */
export const silentOf = (p: Pick<Paper, "pages" | "unread">): number[] => p.pages.filter((page) => !page.lines.length || p.unread.includes(page.page)).map((page) => page.page);

export interface CompareJob {
  a: OcrPage[];
  b: OcrPage[];
  exact: { a: boolean; b: boolean };
}

const inWorker = workerFor<CompareJob, Comparison>(() => new Worker(new URL("./compare.worker.ts", import.meta.url), { type: "module", name: "compare" }));

/** A picture of a page with text behind it: somebody's reader wrote that, perhaps ours. */
export function isScan(p: Pick<DocPage, "blocks" | "width" | "height">): boolean {
  const covered = p.blocks.reduce((most, b) => (b.type === "figure" ? Math.max(most, (b.box[2] - b.box[0]) * (b.box[3] - b.box[1])) : most), 0);
  return covered > 0.7 * p.width * p.height;
}

/** Where a difference begins on either page, for a picture of it. */
export const spotsOf = (change: Change, papers: { a: Paper; b: Paper }): { a: Spot | null; b: Spot | null } => {
  const spot = (which: "a" | "b"): Spot | null => {
    const place = change[which].places[0];
    const size = place && papers[which].sizes[place.page - 1];
    return place && size ? { box: place.box, size } : null;
  };
  return { a: spot("a"), b: spot("b") };
};

/** The words of a file that was opened, and read where it had none. */
export async function paperOf(doc: Pick<OpenDocument, "document" | "read" | "unread">): Promise<Paper> {
  const { toComparePages } = await import("@freedomscan/ocr/documents");
  const { pages } = doc.document;
  return {
    pages: toComparePages(doc.document),
    sizes: pages.map(({ width, height }) => ({ width, height })),
    exact: doc.read.size === 0 && !pages.some(isScan),
    unread: doc.unread.filter((n) => !doc.read.has(n)),
  };
}

export async function compare(a: Paper, b: Paper, signal: AbortSignal): Promise<Comparison> {
  const job: CompareJob = { a: a.pages, b: b.pages, exact: { a: a.exact, b: b.exact } };
  if (typeof Worker === "undefined") return (await import("@freedomscan/core/compare")).compareDocuments(job.a, job.b, { exact: job.exact });
  return inWorker(job, { signal });
}
