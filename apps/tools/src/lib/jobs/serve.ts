/// <reference lib="webworker" />
/** The worker's side of ./client.ts: runs the jobs of an engine, one at a time (the page sends the next when one has ended). */
import type { Answer, Opened } from "@freedomscan/ocr-web/crew";
import { DecodeError } from "../browser/canvas.ts";
import { type Job, type Mark, type Question, type Serving, type ToWorker, transferables } from "./wire.ts";

declare const self: DedicatedWorkerGlobalScope;

/** `ask`: what only the page can do. Its pixels go there and are empty afterwards. */
export type AskPage<Asked> = <T>(asked: Asked, transfer?: Transferable[]) => Promise<T | null>;

/** `open` makes the engine; when it throws, the page does it all itself. */
export function serve<Hello, Asked>(open: (hello: Hello, ask: AskPage<Asked>) => object): void {
  let engine: Record<string, Job> | null = null;
  const running = new Map<number, AbortController>();
  const say = (m: Answer<unknown, Mark> | Opened | Question<Asked>, transfer: Transferable[] = []): void => self.postMessage(m, transfer);

  const asked = new Map<number, (answer: never) => void>();
  let questions = 0;
  const ask: AskPage<Asked> = (what, transfer) =>
    new Promise((done) => {
      asked.set(++questions, done as (answer: never) => void);
      say({ question: questions, asked: what }, transfer);
    });

  function start(hello: Hello): Opened {
    try {
      // A canvas without a page came to Safari with 16.4 and to Firefox with 105.
      if (typeof createImageBitmap !== "function" || !new OffscreenCanvas(1, 1).getContext("2d")) throw new Error("no canvas in a worker");
      engine = open(hello, ask) as Record<string, Job>;
      return { ok: true };
    } catch (e) {
      return { ok: false, error: String(e) };
    }
  }

  self.onmessage = async ({ data: m }: MessageEvent<ToWorker<Hello>>) => {
    if (m.type === "start") return say(start(m.hello));
    if (m.type === "stop") return running.get(m.id)?.abort();
    if (m.type === "told") {
      asked.get(m.question)?.(m.answer as never);
      asked.delete(m.question);
      return;
    }
    const { id, op, arg } = m;
    const job = engine?.[op];
    if (!job) return say({ id, value: null }); // ("ping")
    const stop = new AbortController();
    running.set(id, stop);
    try {
      const at: Serving["at"] = async (step, from, to) => {
        say({ id, part: { step, from, to } });
        // Lets a message in that says stop.
        await new Promise((go) => setTimeout(go, 0));
        stop.signal.throwIfAborted();
      };
      const value = await job(arg, { at });
      say({ id, value }, transferables(value));
    } catch (e) {
      // The page makes an error of the same kind of the name (`Workplace.failure`).
      say({ id, error: e instanceof Error ? e.message : String(e), name: e instanceof DecodeError ? `DecodeError:${e.kind ?? ""}` : e instanceof Error ? `${e.name}${"code" in e && typeof e.code === "string" ? `:${e.code}` : ""}` : "Error" });
    } finally {
      running.delete(id);
    }
  };
}
