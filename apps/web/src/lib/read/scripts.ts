/**
 * Readers for other scripts than the one every page is read with: Korean, Cyrillic, Thai, Arabic, Greek,
 * Devanagari (@freedomscan/ocr-web/scripts). A page that was read tells which one it lacks (`DocPage.wants`).
 * It comes from our own site, once, when somebody asks for it, and stays in the browser.
 */
import { useEffect, useSyncExternalStore } from "react";
import type { DocPage } from "@freedomscan/ocr";
import { SCRIPT_READERS } from "@freedomscan/ocr/scripts";
import type { JobOptions } from "@freedomscan/ocr-web/crew";
import { loadScript, removeScripts, type ScriptId, storedScripts } from "@freedomscan/ocr-web/scripts";
import files from "virtual:freedomscan-scripts";

export { isScriptId, SCRIPT_IDS, type ScriptId, scriptOf } from "@freedomscan/ocr-web/scripts";

/** What most papers in it are in: "ko". */
export const languageOf = (id: ScriptId): string => SCRIPT_READERS[id].languages[0]!;
/** What it takes to fetch it; 0: this site doesn't have it. */
export const scriptSize = (id: ScriptId): number => files?.[id]?.download ?? 0;

let here: readonly ScriptId[] | null = null;
/** Fetched, but the browser didn't keep it (no https, no room): here as long as the tab is. */
const loose = new Set<ScriptId>();
const listeners = new Set<() => void>();

/** Those in this browser. Looked up every time: another tab may have fetched one, or freed them. */
export async function scriptsHere(): Promise<readonly ScriptId[]> {
  const now = [...new Set([...((files && (await storedScripts(files))) ?? []), ...loose])];
  if (now.join() !== here?.join()) {
    here = now;
    for (const l of listeners) l();
  }
  return here ?? now;
}
/** null until the browser's cache was looked through. */
export function useScriptsHere(): readonly ScriptId[] | null {
  useEffect(() => void scriptsHere(), []);
  return useSyncExternalStore(
    (l) => (listeners.add(l), () => void listeners.delete(l)),
    () => here,
  );
}

/** `onProgress`: 0..1 */
export async function fetchScript(id: ScriptId, opts: JobOptions = {}): Promise<void> {
  if (!files) throw new Error("no readers for other scripts in this build");
  await loadScript(id, files, opts);
  if (!(await storedScripts(files))?.includes(id)) loose.add(id);
  await scriptsHere();
}

/** Frees the space. */
export async function forgetScripts(): Promise<void> {
  loose.clear();
  await removeScripts();
  await scriptsHere();
}

// ------------------------------------------------------------------------------------- pages that lack one
/** Scraps and numbers are no text: a page counts as unread with less than this many letters. */
const FEW_LETTERS = 40;
/** Next to nothing of what stands there could be read, because it is in another script. */
export const isUnread = (page: DocPage): boolean => page.wants !== undefined && page.lines.reduce((n, l) => n + (l.text.match(/\p{L}/gu)?.length ?? 0), 0) < FEW_LETTERS;

/** A reader that would help, and for how many pages. */
export interface Lack {
  script: ScriptId;
  pages: number;
}

/** What most of these pages lack, as far as this site has it. null: nothing. */
export async function lackOf(pages: Iterable<DocPage>): Promise<Lack | null> {
  const there = await scriptsHere();
  const count = new Map<ScriptId, number>();
  for (const { wants } of pages) if (wants && scriptSize(wants) && !there.includes(wants)) count.set(wants, (count.get(wants) ?? 0) + 1);
  const [most] = [...count].sort((a, b) => b[1] - a[1]);
  return most ? { script: most[0], pages: most[1] } : null;
}
