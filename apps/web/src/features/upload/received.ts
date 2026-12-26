/**
 * Reads the papers that came by link as a photo or a scan (./waiting.ts) while the library is open: one after the
 * other, in a tab that somebody looks at (a hidden one can't draw a page), with a rest after each.
 */
import type { DocumentSummary, Locale, RegionCode } from "@freedomscan/schema";
import type { DataSource } from "../../data/types.ts";
import { ApiRequestError } from "../../lib/errors.ts";
import { openDocument } from "../../lib/read/document.ts";
import { scriptsHere } from "../../lib/read/scripts.ts";
import { keepReading } from "./recognize.ts";
import { setReading, waiting } from "./waiting.ts";

export interface Background {
  data: DataSource;
  locale: Locale;
  region: RegionCode;
  /** What the version with the text is called. */
  reason: string;
  /** The address of the page that is open. */
  at: () => string;
  /** Somebody has just fetched the reader for it. */
  soon?: boolean;
  signal: AbortSignal;
}

/** Whoever opens the library wants to see it first. */
const FIRST_MS = 4_000;
/** The computer is in use for something else: each paper is followed by a rest as long as the work was, up to this. */
const REST_MS = 60_000;
/** So long until the next look when there is nothing to do now. */
const AGAIN_MS = 20_000;

// ------------------------------------------------------------------------------------------ what was tried here
const KEY = "fs.received";
/** Begun less than this ago and not finished: another tab is at it. */
const AT_WORK_MS = 5 * 60_000;
/** A file that is too much for a browser takes the tab with it. That must not happen every time the library is opened. */
const TRIES = 2;
const KEPT = 200;

interface Tried {
  times: number;
  /** When the last time began. */
  at: number;
}
/** Where nothing can be stored, it is known as long as the tab is open. */
let known: Record<string, Tried> = {};

function tried(): Record<string, Tried> {
  try {
    known = { ...known, ...(JSON.parse(localStorage.getItem(KEY) ?? "{}") as typeof known) };
  } catch {
    // Storage blocked, or something else stands there.
  }
  return known;
}

function note(paper: string, now: Tried): void {
  const { [paper]: _before, ...others } = tried();
  known = Object.fromEntries([...Object.entries(others), [paper, now]].slice(-KEPT));
  try {
    localStorage.setItem(KEY, JSON.stringify(known));
  } catch {
    // Storage blocked.
  }
}

/** The paper as it is, and with what it could be read: with a reader for another script it is worth another try. */
const nameOf = async (doc: DocumentSummary): Promise<string> => [`${doc.id}@${doc.versionNumber}`, ...(await scriptsHere())].join("+");

// ---------------------------------------------------------------------------------------------------- the work
const pause = (ms: number, signal: AbortSignal): Promise<void> =>
  new Promise((go, stop) => {
    const end = () => (clearTimeout(timer), stop(signal.reason as Error));
    const timer = setTimeout(() => (signal.removeEventListener("abort", end), go()), ms);
    if (signal.aborted) end();
    else signal.addEventListener("abort", end, { once: true });
  });

/** The short ones first. What somebody has open is theirs: a new version would come between them and their work. */
async function nextPaper({ data, at }: Background): Promise<{ doc: DocumentSummary; name: string } | null> {
  const some = (await data.allDocuments()).filter((d) => d.needsReading);
  if (!some.length) return null;
  const papers = waiting(some, await data.listFolders()).sort((a, b) => a.pages - b.pages);
  const before = tried();
  for (const doc of papers) {
    const name = await nameOf(doc);
    const { times, at: began } = before[name] ?? { times: 0, at: 0 };
    if (times < TRIES && Date.now() - began > AT_WORK_MS && !at().includes(encodeURIComponent(doc.id))) return { doc, name };
  }
  return null;
}

async function readPaper(id: string, { data, signal, ...o }: Background): Promise<void> {
  const doc = await data.getDocument(id);
  // Another browser was faster.
  if (!doc.needsReading) return;
  const bytes = await data.getDocumentFile(id);
  const open = await openDocument(bytes, signal);
  try {
    await open.readRest({ signal, onProgress: () => {} });
    const kept = await keepReading(data, doc, bytes, open, o);
    // Nothing is written on it: no other app has to look. (Unless it is in a script whose reader isn't here.)
    if (!kept && !open.lacks) await data.updateDocument(id, { needsReading: false });
  } finally {
    await open.close();
  }
}

/** The server is away or busy, or somebody was signed out: the paper is as good as before. */
const isAway = (e: unknown): boolean => e instanceof ApiRequestError && (e.code === "network" || e.status === 401 || e.status === 429 || e.status >= 500);

async function tryPaper({ doc, name }: { doc: DocumentSummary; name: string }, o: Background): Promise<void> {
  const times = tried()[name]?.times ?? 0;
  note(name, { times: times + 1, at: Date.now() });
  // The page is left in the ordinary way: that was no try.
  const left = () => note(name, { times, at: 0 });
  window.addEventListener("pagehide", left);
  setReading(doc.id);
  try {
    await readPaper(doc.id, o);
    note(name, { times: TRIES, at: Date.now() });
  } catch (e) {
    if (o.signal.aborted) left();
    else if (isAway(e)) note(name, { times, at: Date.now() });
  } finally {
    window.removeEventListener("pagehide", left);
    setReading(null);
  }
}

/** Goes on until `signal` ends it. */
export async function readReceived(o: Background): Promise<never> {
  let rest = o.soon ? 0 : FIRST_MS;
  for (;;) {
    await pause(rest, o.signal);
    const next = document.visibilityState === "hidden" ? null : await nextPaper(o).catch(() => null);
    const began = Date.now();
    if (next) await tryPaper(next, o);
    rest = next ? Math.min(Date.now() - began, REST_MS) : AGAIN_MS;
  }
}
