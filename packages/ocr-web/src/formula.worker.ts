/// <reference lib="webworker" />
/** The network that reads formulas, off the page's thread: one formula takes it a few seconds. */
import { type FormulaNet, type FormulaReading, formulaSquares, type Grey, readFormula } from "@freedomscan/ocr/formula";
import type { Answer, Opened } from "./crew.ts";
import { messageOf, openNet, type Session, Tensor, useWasm } from "./ort.ts";
import type { ToFormulas } from "./wire.ts";

declare const self: DedicatedWorkerGlobalScope;

let session: Session | null = null;
let last: Promise<void> = Promise.resolve();

self.onmessage = (e: MessageEvent<ToFormulas>) => {
  last = last.then(() => answer(e.data));
};

/** `seen`: called after each of the two looks. */
const netOf = (session: Session, seen: () => void): FormulaNet<Grey> => ({
  async run({ data, width, height }, limit) {
    const picture = new Tensor("float32", Float32Array.from(data, (v) => v / 127.5 - 1), [1, 1, height, width]);
    const most = new Tensor("int64", BigInt64Array.of(BigInt(limit)), []);
    const { ids, probs } = await session.run({ picture, limit: most });
    const out = { ids: (ids!.data as BigInt64Array).slice(), probs: (probs!.data as Float32Array).slice() };
    for (const t of [picture, most, ids!, probs!]) t.dispose();
    seen();
    return out;
  },
});

async function answer(m: ToFormulas): Promise<void> {
  const say = (r: Answer<FormulaReading> | Opened): void => self.postMessage(r);
  if (m.type === "start") {
    try {
      useWasm(m.wasm);
      session = await openNet(m.graph, m.weights);
      say({ ok: true });
    } catch (err) {
      say({ ok: false, error: messageOf(err) });
    }
    return;
  }
  try {
    if (!session) throw new Error("not started");
    let looks = 0;
    say({ id: m.id, value: await readFormula(netOf(session, () => say({ id: m.id, done: ++looks / 2 })), formulaSquares(m)) });
  } catch (err) {
    say({ id: m.id, error: messageOf(err), name: err instanceof Error ? err.name : "Error" });
  }
}
