/**
 * pdf.js access for text extraction (and the rasterizer adapter).
 *
 * Default: the legacy build of `pdfjs-dist` (works in Node and every browser). In browsers with no
 * worker configured we load pdf.js's worker module on the main thread (correct, a bit slower).
 * Apps that already ship pdf.js (e.g. the web viewer) should share it:
 *
 *   setPdfjs({ loader: () => import("pdfjs-dist"), cMapUrl: "/pdfjs/cmaps/" })
 */
import type * as PdfjsTypes from "pdfjs-dist";
import type { PDFDocumentProxy } from "pdfjs-dist";
import { PdfError } from "./errors.ts";
import { copyBytes } from "./util/bytes.ts";
import type { PdfBytes } from "./types.ts";

export type PdfjsModule = typeof PdfjsTypes;

export interface PdfjsConfig {
  /** Returns the pdf.js module (default: legacy build of pdfjs-dist). */
  loader?: () => Promise<PdfjsModule>;
  /** Where pdf.js finds its bcmaps (needed for older CJK PDFs with predefined CMaps). Ends with "/". */
  cMapUrl?: string;
  /** Where pdf.js finds standard font data (rendering in Node). Ends with "/". */
  standardFontDataUrl?: string;
  /** Where pdf.js finds its wasm decoders (JPX/JBIG2). Ends with "/". */
  wasmUrl?: string;
  /**
   * Browsers: URL of a pdf.js worker script the app already serves (e.g. Vite
   * `new URL("pdfjs-dist/legacy/build/pdf.worker.min.mjs", import.meta.url)`), or a running worker
   * port. Without either, pdf.js' worker code is loaded and run on the main thread.
   */
  workerSrc?: string | URL;
  workerPort?: unknown;
  /** More `getDocument` parameters, for places without a DOM (a worker's canvas and data factories). */
  params?: Record<string, unknown>;
}

let config: PdfjsConfig = {};
let modulePromise: Promise<PdfjsModule> | null = null;

/** Configure (or reset with `null`) how pdf.js is loaded. */
export function setPdfjs(cfg: PdfjsConfig | null): void {
  config = cfg ?? {};
  modulePromise = null;
}

interface NodeLikeGlobal {
  process?: { versions?: { node?: string } };
  window?: unknown;
  pdfjsWorker?: unknown;
}

export function isNodeRuntime(): boolean {
  const g = globalThis as NodeLikeGlobal;
  return typeof g.process?.versions?.node === "string" && typeof g.window === "undefined";
}

async function defaultLoader(): Promise<PdfjsModule> {
  const mod = (await import("pdfjs-dist/legacy/build/pdf.mjs")) as unknown as PdfjsModule;
  if (!isNodeRuntime()) {
    const gwo = mod.GlobalWorkerOptions as { workerSrc: string; workerPort: unknown };
    if (config.workerPort) gwo.workerPort = config.workerPort;
    else if (config.workerSrc) gwo.workerSrc = String(config.workerSrc);
    if (!gwo.workerSrc && !gwo.workerPort && !(globalThis as NodeLikeGlobal).pdfjsWorker) {
      // No worker configured by the app: run pdf.js's worker code on the main thread.
      // pdf.js ships no typings for this entry; it is imported only for its side effect
      // (registering globalThis.pdfjsWorker). @ts-ignore (not expect-error) so consumers that
      // typecheck this source with other settings are not affected either way.
      // @ts-ignore TS7016: untyped module
      await import("pdfjs-dist/legacy/build/pdf.worker.mjs");
    }
  }
  return mod;
}

export function loadPdfjs(): Promise<PdfjsModule> {
  modulePromise ??= (config.loader ?? defaultLoader)().catch((e: unknown) => {
    modulePromise = null;
    throw new PdfError("unsupported", `pdf.js could not be loaded: ${e instanceof Error ? e.message : String(e)}`, undefined, { cause: e });
  });
  return modulePromise;
}

let nodeAssetBase: string | null | undefined;
function nodeAssetUrl(sub: string): string | undefined {
  if (!isNodeRuntime()) return undefined;
  if (nodeAssetBase === undefined) {
    nodeAssetBase = null;
    try {
      const resolve = (import.meta as ImportMeta & { resolve?: (s: string) => string }).resolve;
      if (typeof resolve === "function") {
        const url = new URL("./", resolve("pdfjs-dist/package.json"));
        nodeAssetBase = url.protocol === "file:" ? decodeURIComponent(url.pathname) : url.href;
      }
    } catch {
      nodeAssetBase = null;
    }
  }
  return nodeAssetBase ? `${nodeAssetBase}${sub}/` : undefined;
}

/** Open a PDF with pdf.js. The caller must `doc.loadingTask.destroy()` when done. */
export async function openWithPdfjs(pdf: PdfBytes, opts: { password?: string; fontDetails?: boolean; own?: boolean } = {}): Promise<PDFDocumentProxy> {
  const pdfjs = await loadPdfjs();
  const cMapUrl = config.cMapUrl ?? nodeAssetUrl("cmaps");
  const standardFontDataUrl = config.standardFontDataUrl ?? nodeAssetUrl("standard_fonts");
  const wasmUrl = config.wasmUrl ?? nodeAssetUrl("wasm");
  const task = pdfjs.getDocument({
    // pdf.js transfers (detaches) the buffer it is given: a copy, unless the caller gives it away (`own`).
    data: opts.own ? pdf : copyBytes(pdf),
    ...(opts.password !== undefined ? { password: opts.password } : {}),
    // Names, weight and serif flags of the fonts (needed to rebuild a document, not to read its text).
    ...(opts.fontDetails ? { fontExtraProperties: true } : {}),
    ...(cMapUrl ? { cMapUrl, cMapPacked: true } : {}),
    ...(standardFontDataUrl ? { standardFontDataUrl } : {}),
    ...(wasmUrl ? { wasmUrl } : {}),
    verbosity: 0,
    ...config.params,
  });
  try {
    return await task.promise;
  } catch (e) {
    await task.destroy().catch(() => undefined);
    const name = (e as { name?: string })?.name;
    const code = (e as { code?: number })?.code;
    if (name === "PasswordException") {
      // code 1 = NEED_PASSWORD, 2 = INCORRECT_PASSWORD
      if (code === 2) throw new PdfError("wrong_password", "The password is not correct.", undefined, { cause: e });
      throw new PdfError("encrypted", "This PDF is password-protected. Enter the password to continue.", undefined, { cause: e });
    }
    throw new PdfError("invalid_pdf", `Could not read this PDF: ${e instanceof Error ? e.message : String(e)}`, undefined, { cause: e });
  }
}
