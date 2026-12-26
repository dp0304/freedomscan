/** What there is to download, and which of it a pair of languages needs. */
import { PACKS } from "./packs.ts";
import type { Lang } from "./text/numbers.ts";

export type Pack = keyof typeof PACKS;
export interface PackFile {
  name: "network" | "source" | "target";
  url: string;
  /** Of the download (Zstandard). */
  bytes: number;
  sha256: string;
  /** Unpacked. */
  size: number;
}
export const LICENCE = "MPL-2.0";
const SERVER = "https://firefox-settings-attachments.cdn.mozilla.net/";

export const packs = Object.keys(PACKS) as Pack[];
export const filesOf = (pack: Pack): PackFile[] => PACKS[pack].files.map(({ path, ...f }) => ({ ...f, url: SERVER + path }));
export const bytesOf = (pack: Pack): number => PACKS[pack].files.reduce((n, f) => n + f.bytes, 0);

/** The language of the networks for a code: both Chinese scripts are one. Null: nobody speaks it here. */
export function spoken(code: string): Lang | null {
  const lang = code.split("-")[0]!;
  return lang === "en" || `${lang}-en` in PACKS ? (lang as Lang) : null;
}
/** In the order they are used: other languages meet in English. Null when there is no way. */
export function route(from: string, to: string): Pack[] | null {
  const [a, b] = [spoken(from), spoken(to)];
  if (!a || !b) return null;
  if (a === b) return a === "zh" && from !== to ? [] : null;
  return (a === "en" || b === "en" ? [`${a}-${b}`] : [`${a}-en`, `en-${b}`]) as Pack[];
}
