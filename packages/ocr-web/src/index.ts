/**
 * Text recognition in the browser. Nothing leaves it: the site serves the networks (about 30 MB,
 * once), workers run them. See README.md.
 */
import type { DocPage, RgbaImage } from "@freedomscan/ocr";
import { Desk, type JobOptions, open, shift } from "./crew.ts";
import { type ScriptFiles, withAddress } from "./scripts.ts";
import { loadFiles, type ReaderFiles } from "./store.ts";
import type { OpenNets, PageOptions, ToReader } from "./wire.ts";

export { downloadSize, missingSize, type ReaderFiles, removeStored, type StoredFile } from "./store.ts";
export { canRunNets as canRead } from "./crew.ts";
export type { PageOptions } from "./wire.ts";

/** A lane takes about 100 MB, so phones get two. */
export function usualLanes(nav: { hardwareConcurrency?: number; deviceMemory?: number; maxTouchPoints?: number } = navigator): number {
  const cores = nav.hardwareConcurrency ?? 2;
  const small = (nav.deviceMemory ?? 8) <= 4 || ((nav.maxTouchPoints ?? 0) > 0 && nav.deviceMemory === undefined);
  return Math.max(1, Math.min(small ? 2 : 4, cores - 1));
}

export type ReadPageOptions = PageOptions & JobOptions;

export interface WebReader {
  /** Fetches what is missing and starts the workers. `read` does it by itself; this one tells how far the download is. */
  prepare(opts?: JobOptions): Promise<void>;
  /** The picture's pixels go to the worker and are empty afterwards. */
  read(page: RgbaImage, opts?: ReadPageOptions): Promise<DocPage>;
  /** Stops the workers and gives their memory back; the next page starts them again. */
  rest(): void;
}

class ReaderCrew {
  readonly desk: Desk<DocPage>;
  readonly reader: Worker;
  private readonly nets: Worker[];

  constructor(reader: Worker, nets: Worker[]) {
    this.desk = new Desk(reader);
    this.reader = reader;
    this.nets = nets;
  }

  end(why: Error): void {
    for (const w of [this.reader, ...this.nets]) w.terminate();
    this.desk.close(why);
  }
}

async function startCrew(bytes: Record<keyof ReaderFiles, Uint8Array>, lanes: number, scripts: ScriptFiles, onDeath: (why: Error) => void): Promise<ReaderCrew> {
  const reader = new Worker(new URL("./reader.worker.ts", import.meta.url), { type: "module", name: "reader" });
  const nets: Worker[] = [];
  const ports: MessagePort[] = [];
  try {
    await Promise.all(
      Array.from({ length: lanes }, (_, i) => {
        const net = new Worker(new URL("./net.worker.ts", import.meta.url), { type: "module", name: `reader-${i + 1}` });
        nets.push(net);
        const line = new MessageChannel();
        ports.push(line.port2);
        const message: OpenNets = { port: line.port1, wasm: bytes.wasm, nets: i ? { recognizer: bytes.recognizer } : { detector: bytes.detector, recognizer: bytes.recognizer } };
        return open(net, message, [line.port1], onDeath);
      }),
    );
    await open(reader, { type: "start", lanes: ports, scripts: withAddress(scripts) } satisfies ToReader, ports, onDeath);
  } catch (e) {
    for (const w of [reader, ...nets]) w.terminate();
    throw e;
  }
  return new ReaderCrew(reader, nets);
}

/** `scripts`: the readers for other scripts the site has (./scripts.ts). A page is read with those that `read` names; one that isn't in the browser yet is fetched then. */
export function createWebReader({ files, scripts = {}, lanes, idleMs = 60_000 }: { files: ReaderFiles; scripts?: ScriptFiles; lanes?: number; idleMs?: number }): WebReader {
  let width = lanes ?? usualLanes();
  const crew = shift(async (opts) => {
    const bytes = await loadFiles(files, opts);
    return startCrew(bytes, width, scripts, (why) => {
      // Out of memory, most likely: the next try gets by with less.
      width = Math.max(1, width >> 1);
      crew.rest(why);
    });
  }, idleMs);
  return {
    prepare: (opts) => crew.use(() => undefined, opts),
    read: (page, { signal, onProgress, ...opts } = {}) =>
      crew.use(
        ({ desk, reader }) => {
          const say = (m: ToReader, transfer: Transferable[] = []): void => reader.postMessage(m, transfer);
          return desk.ask(
            (id) => {
              const data = page.data instanceof Uint8ClampedArray ? page.data : new Uint8ClampedArray(page.data);
              say({ type: "read", id, width: page.width, height: page.height, data, opts }, [data.buffer as ArrayBuffer]);
            },
            { signal, onProgress },
            (id) => say({ type: "stop", id }),
          );
        },
        { signal },
      ),
    rest: () => crew.rest(),
  };
}
