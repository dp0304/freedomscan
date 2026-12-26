/// <reference lib="webworker" />
/** Finds the lines of a page, has the lanes read them and puts paragraphs and tables together. */
import { createOcrEngine, type DocPage, type OcrEngine, sessionRuntime } from "@freedomscan/ocr";
import type { Answer, Opened } from "./crew.ts";
import { sessionsOn } from "./lanes.ts";
import { loadScript } from "./scripts.ts";
import type { ToReader } from "./wire.ts";

declare const self: DedicatedWorkerGlobalScope;

let engine: OcrEngine | null = null;
const running = new Map<number, AbortController>();

self.onmessage = async (e: MessageEvent<ToReader>) => {
  const m = e.data;
  const say = (r: Answer<DocPage> | Opened): void => self.postMessage(r);
  if (m.type === "start") {
    engine = createOcrEngine({ runtime: sessionRuntime(sessionsOn(m.lanes, (id) => loadScript(id, m.scripts))) });
    return say({ ok: true });
  }
  if (m.type === "stop") return running.get(m.id)?.abort();
  const stop = new AbortController();
  running.set(m.id, stop);
  try {
    if (!engine) throw new Error("not started");
    const doc = await engine.read({ width: m.width, height: m.height, data: m.data }, { ...m.opts, signal: stop.signal, onProgress: (done) => say({ id: m.id, done }) });
    say({ id: m.id, value: doc.pages[0]! });
  } catch (err) {
    say({ id: m.id, error: err instanceof Error ? err.message : String(err), name: err instanceof Error ? err.name : "Error" });
  } finally {
    running.delete(m.id);
  }
};
