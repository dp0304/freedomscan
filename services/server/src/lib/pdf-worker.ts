import { parentPort } from "node:worker_threads";
import { setFontLoader } from "@freedomscan/pdf";
import { findFonts, type FontPlaces } from "./fonts.ts";
import type { PdfAnswer, PdfOrder } from "./pdf-thread.ts";
import { pdfWork } from "./pdf-work.ts";

/** The thread that works on PDFs: gets one order at a time from `pdf-thread.ts` and answers it. */

let found = "";

/** The fonts for what is written on pages. A server has one set of them all its life. */
function useFonts(places: FontPlaces): void {
  const name = JSON.stringify(places);
  if (name === found) return;
  const fonts = findFonts(...places);
  setFontLoader(async (request) => fonts.forText(request));
  found = name;
}

async function work({ job, args, fonts }: PdfOrder): Promise<PdfAnswer> {
  try {
    useFonts(fonts);
    return { result: await (pdfWork[job] as (...args: unknown[]) => Promise<unknown>)(...args) };
  } catch (err) {
    const { name, message, code, details, stack } = Object(err) as Error & { code?: unknown; details?: unknown };
    return { error: { name, message, code, details, stack } };
  }
}

parentPort!.on("message", async (order: PdfOrder) => parentPort!.postMessage(await work(order)));
