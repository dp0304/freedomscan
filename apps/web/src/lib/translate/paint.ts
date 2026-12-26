/** A page's picture with other words where its own were, made in a worker. */
import type { JobOptions } from "@freedomscan/ocr-web/crew";
import type { Place, TranslateJob } from "@freedomscan/ocr/pieces";
import { workerFor } from "../worker.ts";

export interface Painted {
  /** JPEG, as large as the picture that went in. */
  picture: Blob;
  /** Where every piece stands now. */
  places: Place[];
}
export interface PaintJob {
  picture: Blob;
  jobs: TranslateJob[];
  language: string;
}

const paint = workerFor<PaintJob, Painted>(() => new Worker(new URL("./paint.worker.ts", import.meta.url), { type: "module", name: "paint" }));
export const paintPage = (picture: Blob, jobs: TranslateJob[], language: string, opts: JobOptions = {}): Promise<Painted> => paint({ picture, jobs, language }, opts);
