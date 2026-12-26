/**
 * Pages in another language, in the browser: the networks of @freedomscan/translate in a worker,
 * 22 to 34 MB a direction, once. The site has copies of them (../vite.ts): Mozilla's own server
 * turns Chrome away (HTTP 406). The text never leaves the browser.
 */
import type { Block, Translated } from "@freedomscan/translate";
import type { Pack } from "@freedomscan/translate/models";
import { Desk, type JobOptions, open, shift } from "./crew.ts";
import type { PackFiles } from "./packs.ts";
import type { ToTongues } from "./wire.ts";

export { canRunNets } from "./crew.ts";
export { missingPacks, type PackFiles, removePacks, storedPacks } from "./packs.ts";
export { bytesOf, type Pack, route, spoken } from "@freedomscan/translate/models";
export type { Block, Translated } from "@freedomscan/translate";

export interface TranslateBlocks {
  /** Codes as "zh-Hant", "zh-Hans", "en". */
  to: string;
  /** Chosen by hand. */
  from?: string | undefined;
  /** What the paper seems to be in (`tongue`). */
  likely?: string | undefined;
  /** The text of the whole paper, when these are the blocks of one page. */
  around?: string | undefined;
  /** What `route` says for this pair: fetched if they are not here. A line that would take yet another one stays as it is. */
  packs: readonly Pack[];
  signal?: AbortSignal;
  onProgress?: (done: number) => void;
  /** Every block as soon as it is done, in their order. */
  onPart?: (said: Translated) => void;
}

export interface WebTranslator {
  /** What most of a paper is in; null when nothing on it tells. Takes no download. */
  tongue(blocks: readonly { text: string }[]): Promise<string | null>;
  /** Fetches what is missing and opens the networks. `translate` does it by itself; this one tells how far the download is. */
  prepare(packs: readonly Pack[], opts?: JobOptions): Promise<void>;
  translate(blocks: readonly Block[], opts: TranslateBlocks): Promise<Translated[]>;
  /** Stops the worker and gives its memory back (45 MB a network); the next page starts it again. */
  rest(): void;
}

type Said = Translated[] | string | null;

export function createWebTranslator({ files, idleMs = 60_000 }: { files: PackFiles; idleMs?: number }): WebTranslator {
  const crew = shift(async () => {
    const worker = new Worker(new URL("./translate.worker.ts", import.meta.url), { type: "module", name: "translate" });
    try {
      await open(worker, { type: "start", files: { ...files, url: new URL(files.url, location.href).href } } satisfies ToTongues, [], (why) => crew.rest(why));
    } catch (e) {
      worker.terminate();
      throw e;
    }
    const desk = new Desk<Said, Translated>(worker);
    return {
      ask: (job: (id: number) => ToTongues, opts?: JobOptions & { onPart?: ((said: Translated) => void) | undefined }) =>
        desk.ask((id) => worker.postMessage(job(id)), opts, (id) => worker.postMessage({ type: "stop", id } satisfies ToTongues)),
      end(why: Error) {
        worker.terminate();
        desk.close(why);
      },
    };
  }, idleMs);
  return {
    tongue: (blocks) => crew.use(({ ask }) => ask((id) => ({ type: "tongue", id, blocks: blocks.map(({ text }) => ({ text })) }))) as Promise<string | null>,
    prepare: async (packs, opts) => {
      if (packs.length) await crew.use(({ ask }) => ask((id) => ({ type: "prepare", id, packs: [...packs] }), opts));
    },
    translate: (blocks, { signal, onProgress, onPart, packs, ...how }) =>
      crew.use(({ ask }) => ask((id) => ({ type: "translate", id, blocks: blocks.map(({ id, text }) => ({ id, text })), packs: [...packs], ...how }), { ...(signal ? { signal } : {}), ...(onProgress ? { onProgress } : {}), onPart }), {
        ...(signal ? { signal } : {}),
      }) as Promise<Translated[]>,
    rest: () => crew.rest(),
  };
}
