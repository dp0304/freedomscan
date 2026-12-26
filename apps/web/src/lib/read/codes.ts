/** What the QR codes on a page say. Invoices carry their number, date and sum in one. Read in a worker (zxing-cpp). */
import type { JobOptions } from "@freedomscan/ocr-web/crew";
import { workerFor } from "../worker.ts";

const read = workerFor<Blob, string[]>(() => new Worker(new URL("./codes.worker.ts", import.meta.url), { type: "module", name: "codes" }));
/** A page without one: `[]`. */
export const readCodes = (picture: Blob, opts: JobOptions = {}): Promise<string[]> => read(picture, opts);
