/**
 * Papers that came by link as a photo or a scan. A server has no reader for pictures (`needsReading`), so a browser
 * that has one reads them in the background (./received.ts). This is what the shell and the lists know about it.
 */
import { useSyncExternalStore } from "react";
import type { DocumentSummary, Folder } from "@freedomscan/schema";

/** A longer scan would keep this computer busy for minutes that nobody has asked for. Its own page offers to read it. */
const MOST_PAGES = 40;

/** Those of these documents that a browser may read by itself: not what somebody else only lets us look at. */
export function waiting(docs: readonly DocumentSummary[], folders: readonly Folder[]): DocumentSummary[] {
  const some = docs.filter((d) => d.needsReading && d.pages <= MOST_PAGES);
  if (!some.length) return some;
  const locked = new Set(folders.filter((f) => f.readOnly).map((f) => f.id));
  return some.filter((d) => !locked.has(d.folderId));
}

let reading: string | null = null;
const listeners = new Set<() => void>();

/** The document that is being read; null: none any more. */
export function setReading(id: string | null): void {
  reading = id;
  for (const l of listeners) l();
}

/** Whether this one is being read right now: its card says so. */
export const useBeingRead = (id: string): boolean =>
  useSyncExternalStore(
    (l) => (listeners.add(l), () => void listeners.delete(l)),
    () => reading === id,
  );
