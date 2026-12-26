import { afterEach, describe, expect, it, vi } from "vitest";
import { type LaneNet, serveLane, sessionsOn } from "../src/lanes.ts";
import type { NetId } from "../src/wire.ts";

const line = (v: number) => ({ data: new Float32Array([v, 0]), dims: [1, 2] });
/** Reads a line as character `best` of four, in one step. */
const reader = (best: number, seen: number[] = []): LaneNet => ({
  run: async (data) => {
    seen.push(data[0]!);
    return { data: new Float32Array([0, 0, 0, 0].map((_, i) => (i === best ? 0.9 : 0.1))), dims: [1, 1, 4] };
  },
});

const ports: MessagePort[] = [];
/** `count` lanes with stand-ins for the networks; every one keeps what was opened there. */
function crew(count: number, open: (bytes: Uint8Array) => Promise<LaneNet>) {
  const opened: number[][] = [];
  const work: number[][] = [];
  const ends = Array.from({ length: count }, (_, i) => {
    const { port1, port2 } = new MessageChannel();
    ports.push(port1, port2);
    const [own, done] = [(opened[i] = [] as number[]), (work[i] = [] as number[])];
    const nets = new Map<NetId, LaneNet>([["recognizer", reader(1, done)]]);
    if (!i) nets.set("detector", { run: async (data) => ({ data: data.slice(), dims: [1, 1, 1, 2] }) });
    serveLane(port1, nets, (bytes) => (own.push(bytes[0]!), open(bytes)), (e) => (e as Error).message);
    return port2;
  });
  return { ends, opened, work };
}
afterEach(() => {
  for (const p of ports.splice(0)) p.close();
});

describe("lanes", () => {
  it("find lines on the first, and read them wherever there is room", async () => {
    const { ends, work } = crew(3, () => Promise.reject(new Error("nothing to open")));
    const s = sessionsOn(ends, () => Promise.reject(new Error("nothing to load")));
    expect(await s.detector.run(line(0.5))).toEqual({ data: new Float32Array([0.5, 0]), dims: [1, 1, 1, 2] });
    const read = await Promise.all([1, 2, 3, 4, 5, 6].map((v) => s.recognizer.runArgmax!(line(v))));
    expect(read[0]).toEqual({ ids: new Int32Array([1]), probs: new Float32Array([0.9]), dims: [1, 1] });
    expect(work.map((w) => w.length)).toEqual([2, 2, 2]);
  });

  it("open the reader for another script with its first lines, once, and only where it is needed", async () => {
    const load = vi.fn(async () => new Uint8Array([7]));
    const seen: number[] = [];
    const { ends, opened, work } = crew(3, async () => reader(3, seen));
    const s = sessionsOn(ends, load);
    await s.recognizer.runArgmax!(line(1));
    expect(load).not.toHaveBeenCalled();

    const korean = await s.script!("kore");
    expect(await korean.runArgmax!(line(1))).toMatchObject({ ids: new Int32Array([3]) });
    expect(opened).toEqual([[7], [], []]);
    await Promise.all([2, 3].map((v) => korean.runArgmax!(line(v))));
    await (await s.script!("kore")).runArgmax!(line(4));
    expect(opened).toEqual([[7], [7], []]);
    expect(load).toHaveBeenCalledTimes(1);
    expect(seen.sort()).toEqual([1, 2, 3, 4]);
    expect(work.flat()).toEqual([1]);
  });

  it("say why a reader can't be loaded or opened, and try again the next time", async () => {
    let fail = true;
    const load = vi.fn(async () => {
      if (fail) throw new Error("no network");
      return new Uint8Array([7]);
    });
    const { ends } = crew(1, async () => {
      if (!fail) return reader(2);
      throw new Error("out of memory");
    });
    const s = sessionsOn(ends, load);
    await expect(s.script!("thai")).rejects.toThrow("no network");
    load.mockResolvedValueOnce(new Uint8Array([7]));
    const thai = await s.script!("thai");
    await expect(thai.runArgmax!(line(1))).rejects.toThrow("out of memory");
    // The lane goes on with everything else.
    expect(await s.recognizer.runArgmax!(line(1))).toMatchObject({ ids: new Int32Array([1]) });
    fail = false;
    expect(await thai.runArgmax!(line(1))).toMatchObject({ ids: new Int32Array([2]) });
  });

  it("say so when a network is asked for that isn't there", async () => {
    const { ends } = crew(2, async () => reader(0));
    const s = sessionsOn([ends[1]!], () => Promise.reject(new Error("nothing to load")));
    await expect(s.detector.run(line(1))).rejects.toThrow("no detector here");
  });
});
