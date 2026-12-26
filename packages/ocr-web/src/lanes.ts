/**
 * Lanes: networks on several workers, each reached over a port. Every lane reads lines, the first one
 * finds them, too. A reader for another script (Korean, Thai, …) goes to a lane with the first lines in
 * it: a page in a script nobody expected takes the time to open one network, all others take nothing.
 */
import { type ArgmaxOutput, argmaxLastAxis, type ModelSession, type OcrSessions, type Tensor } from "@freedomscan/ocr";
import type { ScriptId } from "@freedomscan/ocr/scripts";
import type { NetId, NetResult, ToLane } from "./wire.ts";

type Output = Exclude<NetResult, { error: string }>;

/** The end of a port where the work comes from. */
export class Lane {
  /** Jobs handed over and not answered. */
  waiting = 0;
  private readonly port: MessagePort;
  private readonly jobs = new Map<number, { done: (r: Output) => void; fail: (e: Error) => void }>();
  private readonly learned = new Map<ScriptId, Promise<unknown>>();
  private seq = 0;

  constructor(port: MessagePort) {
    this.port = port;
    port.onmessage = (e: MessageEvent<NetResult>) => {
      const job = this.jobs.get(e.data.id);
      if (!job) return;
      this.jobs.delete(e.data.id);
      this.waiting--;
      if ("error" in e.data) job.fail(new Error(e.data.error));
      else job.done(e.data);
    };
  }

  private ask(message: (id: number) => ToLane, transfer: Transferable[] = []): Promise<Output> {
    this.waiting++;
    return new Promise((done, fail) => {
      const id = ++this.seq;
      this.jobs.set(id, { done, fail });
      this.port.postMessage(message(id), transfer);
    });
  }

  run(net: NetId, t: Tensor): Promise<Output> {
    return this.ask((id) => ({ id, net, data: t.data, dims: t.dims }), [t.data.buffer as ArrayBuffer]);
  }

  /** The reader for a script opens where it is first needed, once. */
  learn(net: ScriptId, bytes: Uint8Array): Promise<unknown> {
    let known = this.learned.get(net);
    if (!known) {
      known = this.ask((id) => ({ id, net, bytes }));
      this.learned.set(net, known);
      known.catch(() => this.learned.delete(net));
    }
    return known;
  }
}

/** The networks behind these ports as one runtime takes them. `load`: the file of the reader for a script. */
export function sessionsOn(ports: readonly MessagePort[], load: (id: ScriptId) => Promise<Uint8Array>): OcrSessions {
  const lanes = ports.map((p) => new Lane(p));
  const free = (): Lane => lanes.reduce((a, b) => (b.waiting < a.waiting ? b : a));
  const reads = (on: (t: Tensor) => Promise<Output>): ModelSession => ({
    run: () => Promise.reject(new Error("the lanes only answer with the best characters")),
    runArgmax: async (t): Promise<ArgmaxOutput> => {
      const r = await on(t);
      return { ids: r.ids!, probs: r.probs!, dims: r.dims };
    },
  });
  const files = new Map<ScriptId, Promise<Uint8Array>>();
  return {
    detector: {
      run: async (t) => {
        const r = await lanes[0]!.run("detector", t);
        return { data: r.data!, dims: r.dims };
      },
    },
    recognizer: reads((t) => free().run("recognizer", t)),
    script: async (id) => {
      let file = files.get(id);
      if (!file) {
        files.set(id, (file = load(id)));
        file.catch(() => files.delete(id));
      }
      const bytes = await file;
      return reads(async (t) => {
        const lane = free();
        // (Both are sent at once, so that the lane counts as busy and the next lines go to another one.)
        const [, read] = await Promise.all([lane.learn(id, bytes), lane.run(id, t)]);
        return read;
      });
    },
    parallel: lanes.length,
  };
}

/** What a lane needs of a network, whoever runs it. */
export interface LaneNet {
  run(data: Float32Array, dims: number[]): Promise<{ data: Float32Array; dims: number[] }>;
}

/** The end of a port where the networks are: one job after the other. */
export function serveLane(port: MessagePort, nets: Map<NetId, LaneNet>, open: (bytes: Uint8Array) => Promise<LaneNet>, messageOf: (e: unknown) => string = String): void {
  const answer = (r: NetResult, transfer: Transferable[] = []): void => port.postMessage(r, transfer);
  const work = async (m: ToLane): Promise<void> => {
    if ("bytes" in m) {
      nets.set(m.net, await open(m.bytes));
      return answer({ id: m.id, dims: [] });
    }
    const net = nets.get(m.net);
    if (!net) throw new Error(`no ${m.net} here`);
    const out = await net.run(m.data, m.dims);
    if (m.net === "detector") {
      const own = out.data.byteLength === out.data.buffer.byteLength ? out.data : out.data.slice();
      return answer({ id: m.id, dims: out.dims, data: own }, [own.buffer as ArrayBuffer]);
    }
    const { ids, probs, dims } = argmaxLastAxis(out);
    answer({ id: m.id, dims, ids, probs }, [ids.buffer as ArrayBuffer, probs.buffer as ArrayBuffer]);
  };
  let last: Promise<void> = Promise.resolve();
  port.onmessage = ({ data: m }: MessageEvent<ToLane>) => {
    last = last.then(() => work(m)).catch((e: unknown) => answer({ id: m.id, error: messageOf(e) }));
  };
}
