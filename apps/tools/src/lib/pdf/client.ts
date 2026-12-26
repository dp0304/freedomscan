/** The page's side of the PDF worker: `askPdf("compress", { … })` runs one job of ./engine.ts. */
import type { RasterImage } from "@freedomscan/pdf";
import { type AskOptions, jobsAt } from "../jobs/client.ts";
import type { PdfArg, PdfOp, PdfResult } from "./engine.ts";

/** pdf.js draws pages with the browser's fonts, and those a worker doesn't have. */
export interface PageWanted {
  file: Blob;
  page: number;
  dpi: number;
  first: boolean;
}

let open: Promise<{ bytes: Uint8Array; rasterizer: import("../browser/rasterizer.ts").DisposableRasterizer }> | null = null;
function close(): void {
  void open?.then(({ rasterizer }) => rasterizer.dispose());
  open = null;
}
async function draw({ file, page, dpi, first }: PageWanted): Promise<RasterImage> {
  if (first) close();
  open ??= Promise.all([file.arrayBuffer(), import("../browser/rasterizer.ts")]).then(([bytes, m]) => ({ bytes: new Uint8Array(bytes), rasterizer: m.createPdfJsRasterizer() }));
  const { bytes, rasterizer } = await open;
  return rasterizer.renderPage(bytes, page, { dpi, whole: true });
}

const jobs = jobsAt<null, PageWanted>({
  start: () => new Worker(new URL("./pdf.worker.ts", import.meta.url), { type: "module", name: "pdf" }),
  hello: null,
  answer: (wanted) => draw(wanted).catch(() => null),
  // `PdfError` says with a code what is wrong with a file (lib/errors.ts).
  failure(name, message) {
    const [kind, code] = name.split(":");
    return code ? Object.assign(new Error(message), { name: kind, code }) : null;
  },
  async here() {
    const [{ createPdfEngine }, { loadPdf }, { canvasCodec }] = await Promise.all([import("./engine.ts"), import("./library.ts"), import("../browser/codec.ts")]);
    return createPdfEngine({ pdf: await loadPdf(), codec: canvasCodec, draw: (file, page, dpi, first) => draw({ file, page, dpi, first }) });
  },
});

export async function askPdf<K extends PdfOp>(op: K, arg: PdfArg<K>, opts?: AskOptions): Promise<PdfResult<K>> {
  try {
    return (await jobs(op, arg, opts)) as PdfResult<K>;
  } finally {
    close();
  }
}
