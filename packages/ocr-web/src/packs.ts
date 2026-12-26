/** The language packs: where the site keeps them, and which are in the browser already. */
import { filesOf, type Pack, type PackFile, packs as ALL } from "@freedomscan/translate/models";
import { keepOnly, keptIn, missingSize, removeStored, type StoredFile } from "./store.ts";

/** What a site has of them (`virtual:freedomscan-tongues`): Mozilla's files as they are, under names with their hash. */
export interface PackFiles {
  /** Folder they are in, with a slash at the end. */
  url: string;
  packs: readonly Pack[];
}

/** Their own cache: they take more room than everything else, and are freed by themselves. */
export const TONGUES = "freedomscan-translate";

export const nameOf = (pack: Pack, f: Pick<PackFile, "name" | "sha256">): string => `${pack}-${f.name}.${f.sha256.slice(0, 8)}.bin`;

/** (A worker's own address is another one than the page's: hand it a complete one.) */
export const filesFor = (packs: readonly Pack[], { url }: Pick<PackFiles, "url">): Record<string, StoredFile> =>
  Object.fromEntries(packs.flatMap((pack) => filesOf(pack).map((f) => [`${pack}/${f.name}`, { url: new URL(nameOf(pack, f), new URL(url, globalThis.location?.href)).href, download: f.bytes, bytes: f.bytes, sha256: f.sha256 }])));

/** Bytes that have to be fetched before these work. 0: they are here. */
export const missingPacks = (packs: readonly Pack[], files: PackFiles): Promise<number> => missingSize(filesFor(packs, files), TONGUES);

/** The packs that are here and work offline. */
export async function storedPacks(files: PackFiles): Promise<Pack[]> {
  const here = new Set(await keptIn(TONGUES));
  return files.packs.filter((pack) => Object.values(filesFor([pack], files)).every((f) => here.has(f.url)));
}

/** Mozilla replaces a network now and then: the old one takes room for nothing. */
export const sweepPacks = (files: PackFiles): Promise<void> => keepOnly(Object.values(filesFor(ALL, files)).map((f) => f.url), TONGUES);

/** Frees the space of all of them. */
export const removePacks = (): Promise<void> => removeStored(TONGUES);
