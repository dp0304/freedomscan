import type { FilingHabits } from "@freedomscan/core";
import { keptStore } from "./pictures.ts";
import { MemoryStore, type LocalStore } from "./store.ts";

/**
 * What this browser remembers of documents somebody has put in their place (§8.8.5): to propose a rule for it, and to
 * leave alone what was chosen by hand.
 */
export interface KeptHabits {
  get(): Promise<FilingHabits>;
  /** One change after the other. The same object back: nothing to keep. */
  change(fn: (now: FilingHabits) => FilingHabits): Promise<FilingHabits>;
}

const KEY = "filing-habits";

/** Those of the library on this device lie beside its documents. */
export function keptHabits(store: LocalStore, still: () => boolean = () => true): KeptHabits {
  let last: Promise<unknown> = Promise.resolve();
  // (read each time: another tab may have added something)
  const get = async (): Promise<FilingHabits> => {
    const { parseHabits } = await import("@freedomscan/core");
    return parseHabits(await store.get("meta", KEY).catch(() => null));
  };
  return {
    get,
    change(fn) {
      const run = last.then(async () => {
        const now = await get();
        const next = fn(now);
        if (next !== now && still()) await store.put("meta", KEY, next);
        return next;
      });
      last = run.catch(() => undefined);
      return run;
    },
  };
}

/** Goes up when somebody signs out, as with the pictures. */
let visit = 0;

/** Those of a library on a server lie in the storage of the browser. They name senders: when somebody signs out, they go. */
export function visitHabits(): KeptHabits {
  const mine = visit;
  return keptHabits(keptStore() ?? new MemoryStore(), () => mine === visit);
}

export async function forgetHabits(): Promise<void> {
  visit++;
  await keptStore()?.delete("meta", KEY).catch(() => undefined);
}
