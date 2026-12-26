/** Files documents that are there already as a rule says, with the way back (§8.8.5). */
import { ruledAfter, withoutMoves } from "@freedomscan/core";
import type { DataSource } from "../../data/types.ts";
import type { Trial } from "./standing.ts";

/** Documents for which the same is to be done, together. */
function grouped<T>(trials: readonly Trial[], by: (x: Trial) => T | null): { of: T; ids: string[] }[] {
  const out = new Map<string, { of: T; ids: string[] }>();
  for (const x of trials) {
    const of = by(x);
    if (of === null) continue;
    const key = JSON.stringify(of);
    const g = out.get(key);
    if (g) g.ids.push(x.doc.id);
    else out.set(key, { of, ids: [x.doc.id] });
  }
  return [...out.values()];
}

type OnDone = (count: number) => void;

/** One change after the other. `onDone` hears how many of `count` documents are as good as done: some are moved and get a tag, and count half after the first of the two. */
function inSteps(data: DataSource, count: number, steps: number, onDone?: OnDone) {
  let behind = 0;
  return async (input: Parameters<DataSource["batch"]>[0]): Promise<string[]> => {
    const { failed } = await data.batch(input, (n) => onDone?.(Math.floor(((behind + n) / steps) * count)));
    behind += input.ids.length;
    return failed;
  };
}

export async function applyTrials(data: DataSource, trials: readonly Trial[], onDone?: OnDone): Promise<{ done: number; failed: number; undo: (onDone?: OnDone) => Promise<void> }> {
  const before = await data.habits.get();
  const failed = new Set<string>();
  const tagged = (of: readonly Trial[]) => grouped(of, (x) => (x.tags.length ? x.tags : null));
  const stepsOf = (of: readonly Trial[]) => of.reduce((n, x) => n + Number(x.to !== null) + Number(x.tags.length > 0), 0);
  const run = inSteps(data, trials.length, stepsOf(trials), onDone);
  for (const { of: folderId, ids } of grouped(trials, (x) => x.to)) for (const id of await run({ ids, action: "move", folderId })) failed.add(id);
  // Those that could not be moved keep their tags as well: all of it, or nothing.
  const left = trials.filter((x) => !failed.has(x.doc.id));
  for (const { of: addTags, ids } of tagged(left)) for (const id of await run({ ids, action: "tag", addTags })) failed.add(id);
  const done = trials.filter((x) => !failed.has(x.doc.id));
  const moved = left.filter((x) => x.to !== null);
  await data.habits.change((now) => ({ ...now, hand: now.hand.filter((id) => !moved.some((x) => x.doc.id === id)), ruled: ruledAfter(now.ruled, moved.map((x) => ({ id: x.doc.id, at: x.to }))) }));
  return {
    done: done.length,
    failed: failed.size,
    undo: async (onDone) => {
      const run = inSteps(data, done.length, moved.length + done.filter((x) => x.tags.length).length, onDone);
      for (const { of: folderId, ids } of grouped(moved, (x) => x.doc.folderId)) await run({ ids, action: "move", folderId });
      for (const { of: removeTags, ids } of tagged(done)) await run({ ids, action: "tag", removeTags });
      // How they came to where they are is what it was, too.
      await data.habits.change((now) => withoutMoves(now, before, moved.map((x) => x.doc.id)));
    },
  };
}
