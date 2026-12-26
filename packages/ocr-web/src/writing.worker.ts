/// <reference lib="webworker" />
/** The handwriting network, off the page's thread: a page takes it about a second. */
import { HANDWRITING_INPUT, HANDWRITING_OUTPUT } from "@freedomscan/vision/handwriting";
import type { Answer, Opened } from "./crew.ts";
import { messageOf, openNet, type Session, Tensor, useWasm } from "./ort.ts";
import type { ToFinder } from "./wire.ts";

declare const self: DedicatedWorkerGlobalScope;

let session: Session | null = null;
let last: Promise<void> = Promise.resolve();

self.onmessage = (e: MessageEvent<ToFinder>) => {
  last = last.then(() => answer(e.data));
};

async function answer(m: ToFinder): Promise<void> {
  const say = (r: Answer<Uint8Array> | Opened, transfer: Transferable[] = []): void => self.postMessage(r, transfer);
  if (m.type === "start") {
    try {
      useWasm(m.wasm);
      session = await openNet(m.net);
      say({ ok: true });
    } catch (err) {
      say({ ok: false, error: messageOf(err) });
    }
    return;
  }
  try {
    if (!session) throw new Error("not started");
    const input = new Tensor("uint8", m.data, m.dims);
    const out = (await session.run({ [HANDWRITING_INPUT]: input }))[HANDWRITING_OUTPUT]!;
    const planes = (out.data as Uint8Array).slice();
    out.dispose();
    input.dispose();
    say({ id: m.id, value: planes }, [planes.buffer as ArrayBuffer]);
  } catch (err) {
    say({ id: m.id, error: messageOf(err), name: err instanceof Error ? err.name : "Error" });
  }
}
