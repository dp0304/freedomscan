/** What a page and a worker for its jobs say to each other, besides the answers of @freedomscan/ocr-web/crew. */

/** What is being done, in the words of the page (`ui.steps`). */
export type Step = "open" | "edges" | "cut" | "look" | "writing" | "clean" | "cutout" | "shrink" | "save";
/** `from`: how much of the job is done, 0..1; `to`: how much will be after this step. */
export interface Mark {
  step: Step;
  from: number;
  to: number;
}
/** What a job gets besides what it is about. */
export interface Serving {
  /** Says what comes now and lets a "stop" in: throws when there was one. */
  at(step: Step, from: number, to: number): Promise<void>;
}
export type Job = (arg: unknown, serving: Serving) => Promise<unknown>;

/** page → worker. `told`: the answer to a `Question`. */
export type ToWorker<Hello> = { type: "start"; hello: Hello } | { type: "job"; id: number; op: string; arg: unknown } | { type: "stop"; id: number } | { type: "told"; question: number; answer: unknown };

/** worker → page: something only the page can do. */
export interface Question<Asked> {
  question: number;
  asked: Asked;
}

/** Pictures and files of an answer change hands instead of being copied. Nothing in an answer may still be held by who gives it. */
export function transferables(value: unknown, out = new Set<Transferable>()): Transferable[] {
  if (typeof ImageBitmap !== "undefined" && value instanceof ImageBitmap) out.add(value);
  else if (ArrayBuffer.isView(value)) out.add(value.buffer as ArrayBuffer);
  else if (typeof value === "object" && value !== null) for (const v of Object.values(value)) transferables(v, out);
  return [...out];
}
