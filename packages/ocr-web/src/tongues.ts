/** The translator's worker without the worker: opens networks, keeps them, answers. */
import { createTranslator, type Block, Model, type ModelFiles, tongueOf, type Translated } from "@freedomscan/translate";
import { filesOf, type Pack } from "@freedomscan/translate/models";
import type { Answer, Opened } from "./crew.ts";
import { filesFor, missingPacks, type PackFiles, sweepPacks, TONGUES } from "./packs.ts";
import { loadFiles } from "./store.ts";
import type { ToTongues } from "./wire.ts";

export type FromTongues = Opened | Answer<Translated[] | string | null, Translated>;

/** Whether it writes a language with Latin letters: those networks are smaller. */
const intoLatin = (pack: Pack): boolean => !/-(?:zh|ja|ko)$/.test(pack);

export function createTongues(say: (m: FromTongues) => void, load: (files: ModelFiles, west: boolean) => Model | Promise<Model> = (files, west) => Model.load(files, west)): (m: ToTongues) => Promise<void> {
  let files: PackFiles = { url: "", packs: [] };
  const models = new Map<Pack, Promise<Model>>();
  const running = new Map<number, AbortController>();

  /** Fetched together, so that there is one share of all of it. */
  async function openAll(wanted: readonly Pack[], opts: { signal?: AbortSignal; onProgress?: (done: number) => void } = {}): Promise<void> {
    const missing = wanted.filter((p) => !models.has(p));
    if (missing.length) {
      const bytes = loadFiles(filesFor(missing, files), { ...opts, cache: TONGUES });
      for (const pack of missing) {
        const model = bytes.then((all) => {
          const packed = (name: string) => ({ data: all[`${pack}/${name}`]!, size: filesOf(pack).find((f) => f.name === name)!.size });
          return load({ network: packed("network"), source: packed("source"), ...(`${pack}/target` in all ? { target: packed("target") } : {}) }, intoLatin(pack));
        });
        models.set(pack, model);
        model.catch(() => models.delete(pack));
      }
      await bytes;
      await sweepPacks(files).catch(() => undefined);
    }
    await Promise.all(wanted.map((p) => models.get(p)));
  }

  /** A line in yet another language is translated when that takes no download. */
  const opened = async (pack: Pack, allowed: readonly Pack[]): Promise<Model | null> => {
    if (!models.has(pack) && !allowed.includes(pack) && (!files.packs.includes(pack) || (await missingPacks([pack], files)) > 0)) return null;
    await openAll([pack]);
    return models.get(pack)!;
  };

  async function answer(m: Exclude<ToTongues, { type: "start" | "stop" }>, signal: AbortSignal): Promise<Translated[] | string | null> {
    const onProgress = (done: number): void => say({ id: m.id, done });
    if (m.type === "tongue") return tongueOf(m.blocks);
    if (m.type === "prepare") return openAll(m.packs, { signal, onProgress }).then(() => null);
    const { blocks, packs, to, from, likely, around } = m;
    return createTranslator((pack) => opened(pack, packs)).translate(blocks as Block[], {
      to,
      ...(from ? { from } : {}),
      ...(likely ? { likely } : {}),
      ...(around ? { around } : {}),
      signal,
      onProgress,
      onPart: (part) => say({ id: m.id, part }),
    });
  }

  return async (m) => {
    if (m.type === "start") {
      files = m.files;
      return say({ ok: true });
    }
    if (m.type === "stop") return running.get(m.id)?.abort();
    const stop = new AbortController();
    running.set(m.id, stop);
    try {
      say({ id: m.id, value: await answer(m, stop.signal) });
    } catch (e) {
      say({ id: m.id, error: e instanceof Error ? e.message : String(e), name: e instanceof Error ? e.name : "Error" });
    } finally {
      running.delete(m.id);
    }
  };
}
