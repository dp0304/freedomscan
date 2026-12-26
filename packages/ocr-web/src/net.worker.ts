/// <reference lib="webworker" />
/**
 * One lane: the networks on a single thread. Several lanes side by side are as fast as one with
 * several threads, and those would need special headers (cross-origin isolation) that a site with
 * sign-in windows or embedded pages cannot send.
 */
import type { Opened } from "./crew.ts";
import { type LaneNet, serveLane } from "./lanes.ts";
import { messageOf, openNet, Tensor, useWasm } from "./ort.ts";
import type { NetId, OpenNets } from "./wire.ts";

declare const self: DedicatedWorkerGlobalScope;

async function openLaneNet(bytes: Uint8Array): Promise<LaneNet> {
  const s = await openNet(bytes);
  return {
    async run(data, dims) {
      const input = new Tensor("float32", data, dims);
      const out = (await s.run({ [s.inputNames[0]!]: input }))[s.outputNames[0]!]!;
      const t = { data: out.data as Float32Array, dims: out.dims as number[] };
      out.dispose();
      input.dispose();
      return t;
    },
  };
}

self.onmessage = async (e: MessageEvent<OpenNets>) => {
  const { port, wasm, nets } = e.data;
  const say = (m: Opened): void => self.postMessage(m);
  try {
    useWasm(wasm);
    const open = new Map<NetId, LaneNet>();
    for (const [id, bytes] of Object.entries(nets) as [NetId, Uint8Array][]) open.set(id, await openLaneNet(bytes));
    serveLane(port, open, openLaneNet, messageOf);
    say({ ok: true });
  } catch (err) {
    say({ ok: false, error: messageOf(err) });
  }
};
