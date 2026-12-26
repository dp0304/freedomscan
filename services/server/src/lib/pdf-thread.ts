import { totalmem } from "node:os";
import { Worker } from "node:worker_threads";
import { PdfError, type PdfErrorCode } from "@freedomscan/pdf/errors";
import type { FontPlaces } from "./fonts.ts";
import type { PdfWork } from "./pdf-work.ts";

const MB = 1024 * 1024;
/** pdf.js and its canvas take 100 MB: a thread goes when nobody has asked for a while. */
const IDLE_MS = 60_000;
/** What one piece of work may take of the memory: a good part of a small machine, 2 GB of a large one. */
const ROOM = Math.min(2048 * MB, 0.4 * Math.min(totalmem(), process.constrainedMemory() || Infinity));
/** The sources run as they are; the shipped server has the worker beside main.js (build.mjs). */
const PROGRAM = new URL(import.meta.url.endsWith(".ts") ? "./pdf-worker.ts" : "./pdf-worker.js", import.meta.url);

export interface PdfOrder {
  job: keyof PdfWork;
  args: unknown[];
  fonts: FontPlaces;
}
export type PdfAnswer = { result: unknown } | { error: { name?: string; message?: string; code?: unknown; details?: unknown; stack?: string } };

/** Does one piece of work after the other. What takes too long or too much memory is given up, with the error of a file that can't be read. */
export interface PdfThread {
  ask<K extends keyof PdfWork>(job: K, args: Parameters<PdfWork[K]>, fonts: FontPlaces): ReturnType<PdfWork[K]>;
}

function asError({ name, message, code, details, stack }: Extract<PdfAnswer, { error: unknown }>["error"]): Error {
  if (name === "PdfError") return new PdfError(code as PdfErrorCode, message ?? "", details as Record<string, unknown> | undefined);
  return Object.assign(new Error(message), { name, stack });
}

/** Bytes go over as a copy of the memory they lie in: a small part of a large one is copied out before. */
const alone = (value: unknown): unknown => {
  if (value instanceof Uint8Array) return value.byteLength === value.buffer.byteLength ? value : new Uint8Array(value);
  return Array.isArray(value) ? value.map(alone) : value;
};

export function pdfThread({ longest, room = ROOM }: { longest: number; room?: number }): PdfThread {
  let worker: Worker | null = null;
  let idle: NodeJS.Timeout | undefined;
  let before: Promise<unknown> = Promise.resolve();

  const start = (): Worker => {
    const w = new Worker(PROGRAM, { execArgv: [], resourceLimits: { maxOldGenerationSizeMb: Math.ceil(room / MB) } });
    w.on("error", () => {}); // (nobody listening would end the server; "exit" follows)
    w.once("exit", () => {
      if (worker === w) worker = null;
    });
    return w;
  };
  /** Whoever comes next must not ask one that is about to end. */
  const stop = (w: Worker) => {
    if (worker === w) worker = null;
    void w.terminate();
  };

  const send = (order: PdfOrder): Promise<unknown> => {
    clearTimeout(idle);
    return new Promise((done, failed) => {
      const w = (worker ??= start());
      let why: "time" | "memory" = "memory"; // (an end that nobody here has asked for: V8 had no room left)
      const giveUp = (reason: typeof why) => {
        why = reason;
        stop(w);
      };
      const limit = setTimeout(giveUp, longest, "time");
      const watch = setInterval(() => {
        // What a file unpacks to lies outside of the memory that V8 itself puts a limit to.
        w.getHeapStatistics().then(
          (s) => s.total_heap_size + s.external_memory > room && giveUp("memory"),
          () => {}, // (it is gone)
        );
      }, 100);
      const end = () => {
        clearTimeout(limit);
        clearInterval(watch);
        w.off("message", answered);
        w.off("exit", gone);
        w.unref();
        idle = setTimeout(stop, IDLE_MS, w).unref();
      };
      const answered = (a: PdfAnswer) => {
        end();
        if ("error" in a) failed(asError(a.error));
        else done(a.result);
      };
      const gone = () => {
        end();
        failed(new PdfError("invalid_pdf", `It takes too much ${why}`, { gaveUp: why }));
      };
      w.on("message", answered);
      w.on("exit", gone);
      w.ref();
      w.postMessage(order);
    });
  };

  return {
    ask(job, args, fonts) {
      const mine = before.then(() => send({ job, args: args.map(alone), fonts }));
      before = mine.catch(() => {});
      return mine as ReturnType<PdfWork[typeof job]>;
    },
  };
}
