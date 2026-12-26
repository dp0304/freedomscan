import type { JpegPage } from "@freedomscan/pdf/photos";
import type { AskOptions } from "../../lib/jobs/client.ts";
import type { PdfArg, PdfOp, PdfResult } from "../../lib/pdf/engine.ts";
import type { Arg, Op, Result } from "../../lib/photo/engine.ts";

/**
 * Heavy libraries load on first use only (dynamic import → separate chunks), so a tool page ships
 * just React + the island until the user actually picks a file (§8.19 fast pages).
 */
export const loadWriting = () => import("../../lib/browser/writing.ts");

/** Everything done with pixels, off the page's thread: one job of `lib/photo/engine.ts`. */
export async function work<K extends Op>(op: K, arg: Arg<K>, opts?: AskOptions): Promise<Result<K>> {
  return (await import("../../lib/photo/client.ts")).ask(op, arg, opts);
}
/** Everything that takes a PDF more than a moment, off the page's thread: one job of `lib/pdf/engine.ts`. */
export async function pdfWork<K extends PdfOp>(op: K, arg: PdfArg<K>, opts?: AskOptions): Promise<PdfResult<K>> {
  return (await import("../../lib/pdf/client.ts")).askPdf(op, arg, opts);
}
/** The reason of a signal that somebody aborts who pressed "stop": the worker drops what it is doing. */
export const stopNow = (): Error => Object.assign(new Error("stopped"), { name: "AbortError", now: true });

/** Finished pages (JPEG) → one PDF, without loading the PDF library. */
export async function pagesToPdf(pages: JpegPage[], fileName?: string): Promise<Uint8Array> {
  const { jpegsToPdf } = await import("@freedomscan/pdf/photos");
  const pdf = jpegsToPdf(pages, { ...(fileName ? { title: fileName.replace(/\.[^.]+$/, "") } : {}) });
  if (!pdf) throw new Error("not a JPEG page");
  return pdf;
}

let idCounter = 0;
export function nextId(prefix = "f"): string {
  idCounter += 1;
  return `${prefix}${idCounter}`;
}
