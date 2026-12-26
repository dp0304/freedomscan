/** The page's side of the photo worker: `ask("read", { … })` runs one job of ./engine.ts. */
import type { InkPlane } from "@freedomscan/imaging";
import { DecodeError } from "../browser/canvas.ts";
import { type AskOptions, jobsAt } from "../jobs/client.ts";
import type { Arg, Op, Result } from "./engine.ts";
import { pictureMemory } from "./memo.ts";

/** What the worker can't do itself: the network runs in a worker of its own, and some files open in an `<img>` and nowhere else. */
export type PhotoQuestion = { ink: InkPlane } | { file: Blob; maxSide: number };
/** How many bytes of pictures the worker may keep. */
export interface PhotoHello {
  memory: number;
}

const memory = pictureMemory(typeof navigator === "undefined" ? undefined : (navigator as { deviceMemory?: number }).deviceMemory);
const nothing = () => null;
const findWriting = (ink: InkPlane) => import("../browser/writing.ts").then((m) => m.findWriting(ink), nothing);

const jobs = jobsAt<PhotoHello, PhotoQuestion>({
  start: () => new Worker(new URL("./photo.worker.ts", import.meta.url), { type: "module", name: "photos" }),
  hello: { memory },
  answer: (q) => ("ink" in q ? findWriting(q.ink) : import("../browser/canvas.ts").then((m) => m.decodeImage(q.file, { maxSide: q.maxSide })).then(({ image }) => image, nothing)),
  failure: (name) => (name.startsWith("DecodeError:") ? new DecodeError((name.slice(12) || null) as DecodeError["kind"]) : null),
  async here() {
    const [{ createEngine }, canvas, imaging, { HANDWRITING_SIDE }] = await Promise.all([import("./engine.ts"), import("../browser/canvas.ts"), import("../browser/imaging.ts"), import("@freedomscan/ocr-web/writing")]);
    return createEngine({ imaging, canvas, decode: async (file, maxSide) => (await canvas.decodeImage(file, { maxSide })).image, findWriting, writingSide: HANDWRITING_SIDE, memory });
  },
});

export const ask = jobs as <K extends Op>(op: K, arg: Arg<K>, opts?: AskOptions) => Promise<Result<K>>;
