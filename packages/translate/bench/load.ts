/** The packs that `scripts/fetch-models.ts` has downloaded, for the comparisons in this folder and the tests. */
import { existsSync, readFileSync } from "node:fs";
import { filesOf, Model, type Pack, type Packed } from "../src/index.ts";

const folder = new URL("../models/", import.meta.url);
const models = new Map<Pack, Promise<Model>>();

export const isHere = (pack: Pack): boolean => existsSync(new URL(`${pack}/network.zst`, folder));
/** Null when it was not downloaded. */
export async function load(pack: Pack): Promise<Model | null> {
  if (!isHere(pack)) return null;
  let m = models.get(pack);
  if (!m) {
    const files = Object.fromEntries(filesOf(pack).map((f) => [f.name, { data: new Uint8Array(readFileSync(new URL(`${pack}/${f.name}.zst`, folder))), size: f.size }])) as Record<"network" | "source" | "target", Packed>;
    models.set(pack, (m = Model.load(files, !/-(?:zh|ja|ko)$/.test(pack))));
  }
  return m;
}
