/**
 * Photos and PDFs on their way into another language: every page is read (sheets.ts), translated and set again
 * where its words stood, the page in view first. These go on side by side, so the next page is read
 * while this one is translated. What was done stays: another language and back, or a stop in the
 * middle of a page, costs nothing twice.
 *
 * Nothing is fetched before somebody agreed to its size (`needOf`, `agree`).
 */
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import type { DocPage } from "@freedomscan/ocr";
import { jobsOf, type Piece, piecesOf, type Place, type Texts } from "@freedomscan/ocr/pieces";
import type { Locale } from "@freedomscan/schema";
import { fetchScript, isUnread, lackOf, languageOf, type ScriptId, scriptSize } from "../../lib/read/scripts.ts";
import { paintPage } from "../../lib/translate/paint.ts";
import { type Pack, packsHere, preparePacks, route, sizeOf, tongueOf, translateBlocks } from "../../lib/translate/packs.ts";
import { targetFor, type Tongue } from "../../lib/translate/tongues.ts";
import type { PdfSource } from "./common.tsx";
import { emptyWork, type Job, readerBytes, type Sheet as Page, Sheets, sheetsOf as pagesOf, type SheetWork } from "./sheets.ts";

export type { Picture } from "./sheets.ts";

/** What stands on a page. */
export interface Read {
  layout: DocPage;
  pieces: Piece[];
  /** What it is in; null: nothing tells, numbers perhaps. */
  tongue: string | null;
  /** Some of it is in a script nobody here reads; this site has the reader for it. */
  lacks?: ScriptId | null;
}

/** A page in one language. */
export interface Said {
  texts: Texts;
  /** Pieces that stayed as they are printed. */
  skipped: readonly string[];
  /** Every piece has had its turn. */
  whole: boolean;
  made: { picture: Blob; places: readonly Place[] } | null;
}

export interface Sheet extends Page<Read> {
  said: Readonly<Record<string, Said>>;
}

/** What is wanted. `from`: chosen by hand; null: whatever stands there. */
export interface How {
  from: string | null;
  to: string;
  /** Index of the page that is looked at. */
  front: number;
  /** Languages that aren't worth another download: pages in them stay as they are. */
  without?: readonly string[];
}
type Wanted = Pick<How, "from" | "to" | "without">;

/** What was agreed to. `credit`: bytes for a language that wasn't known by then. */
export interface Agreed {
  reader: boolean;
  /** The readers for other scripts. */
  scripts?: readonly ScriptId[];
  packs: readonly Pack[];
  credit: number;
}

export interface Work extends SheetWork<Sheet> {
  /** Language packs that are here. */
  packs: readonly Pack[] | null;
  agreed: Agreed;
}

const keyOf = (how: Pick<How, "from" | "to">): string => `${how.from ?? ""}>${how.to}`;
export const saidOf = (s: Sheet, how: Pick<How, "from" | "to">): Said | undefined => s.said[keyOf(how)];
const NOTHING: Said = { texts: {}, skipped: [], whole: false, made: null };

const lettersOf = (r: Read): number => r.pieces.reduce((n, p) => n + p.text.length, 0);
/** What the papers are in, for the screen: found once, so that it doesn't change from page to page. */
export const detectedIn = (sheets: readonly Sheet[]): string | null => sheets.find((s) => s.read?.tongue)?.read?.tongue ?? null;
/** Hardly any of it could be read: the look of its letters is all that tells what it is in. */
const strange = (s: Sheet): ScriptId | null => (s.read?.layout.wants && isUnread(s.read.layout) ? s.read.layout.wants : null);
/** What a page is translated from. A few words on a page don't tell as well as the page before. */
export const tongueFor = (s: Sheet, sheets: readonly Sheet[], how: Pick<How, "from">): string | null => {
  const script = strange(s);
  if (script) return languageOf(script);
  return how.from ?? (s.read && lettersOf(s.read) >= 200 && s.read.tongue ? s.read.tongue : (detectedIn(sheets) ?? s.read?.tongue ?? null));
};
/** The reader this page waits for: only where what it reads could be translated, and unless it stays as it is. */
function awaited(s: Sheet, how: Wanted): ScriptId | null {
  const script = s.failed ? null : s.read?.lacks;
  if (!script) return null;
  const from = languageOf(script);
  return from !== how.to && !how.without?.includes(from) && route(from, how.to) !== null ? script : null;
}

/** What is to be done to a page, or what became of it. */
export type Stage =
  | "read"
  | "say"
  | "set"
  | "done"
  /** It is in that language already. */
  | "same"
  /** There are no words on it. */
  | "empty"
  /** In a language that can't be translated here. */
  | "strange"
  /** In a language nobody wanted to download. */
  | "left"
  | "failed";

export function stageOf(s: Sheet, sheets: readonly Sheet[], how: Wanted): Stage {
  if (s.failed) return "failed";
  if (!s.read || awaited(s, how)) return "read";
  const from = tongueFor(s, sheets, how);
  const unread = strange(s) !== null;
  if ((s.read.pieces.length === 0 && !unread) || from === null) return "empty";
  if (from === how.to) return "same";
  if (route(from, how.to) === null) return "strange";
  if (unread) return "left";
  const said = saidOf(s, how);
  if (!said?.whole && how.without?.includes(from)) return "left";
  if (!said?.whole) return "say";
  if (said.made) return "done";
  if (jobsOf(s.read.layout, s.read.pieces, said.texts).length) return "set";
  // Nothing on it could be said without changing a number: it is as it was, and the screen says so.
  return said.skipped.length ? "done" : "same";
}
/** Nothing more is to come. */
export const isSettled = (stage: Stage): boolean => !["read", "say", "set", "failed"].includes(stage);

export interface Need {
  /** Bytes of the text recognition; 0: here, or not needed. */
  reader: number;
  /** The readers for other scripts that pages wait for. */
  scripts: readonly ScriptId[];
  packs: readonly Pack[];
  /** All of it together. */
  bytes: number;
  /** The languages it is for, as far as they are known. */
  tongues: readonly string[];
  /** The language isn't known before the page was read: `bytes` is what it takes most of the time. */
  about: boolean;
  /** Somebody has to say yes first. */
  ask: boolean;
}

/** What has to be fetched for these pages. `locale`: what people who use the app probably read. */
export function needOf(work: Pick<Work, "sheets" | "reader" | "packs" | "agreed">, how: How, locale: Locale): Need {
  const { sheets, packs: here, agreed } = work;
  const unread = sheets.filter((s) => !s.read && !s.failed);
  const missing = (packs: readonly Pack[]) => packs.filter((p) => !here?.includes(p));
  const reader = readerBytes(work);
  const scripts = [...new Set(sheets.flatMap((s) => awaited(s, how) ?? []))];
  const lettered = sheets.filter((s) => s.read?.pieces.length && !s.failed && !strange(s));
  const tongues = new Set([...lettered.map((s) => tongueFor(s, sheets, how)), ...scripts.map(languageOf), ...(unread.length ? [how.from] : [])]);
  for (const t of [null, how.to, ...(how.without ?? [])]) tongues.delete(t);
  const packs = missing([...new Set([...tongues].flatMap((from) => route(from!, how.to) ?? []))]);
  const about = here !== null && unread.some((s) => s.scan) && !how.from && detectedIn(sheets) === null;
  const guess = about ? missing(route(how.to.startsWith("zh") ? "en" : how.to === "en" ? (locale === "en" ? "zh-Hant" : locale) : "en", how.to) ?? []) : [];
  const lacking = packs.filter((p) => !agreed.packs.includes(p));
  const ask = here !== null && ((reader > 0 && !agreed.reader) || scripts.some((id) => !agreed.scripts?.includes(id)) || (lacking.length > 0 && sizeOf(lacking) > agreed.credit));
  const waiting = ([...tongues] as string[]).filter((from) => scripts.some((id) => languageOf(id) === from) || route(from, how.to)?.some((p) => packs.includes(p)));
  const bytes = reader + scripts.reduce((n, id) => n + scriptSize(id), 0) + sizeOf(packs) + sizeOf(guess);
  return { reader, scripts, packs, tongues: waiting, bytes, about: guess.length > 0, ask };
}

export const sheetsOf = (sources: readonly PdfSource[], photos: readonly File[]): Sheet[] => pagesOf(sources, photos).map((s) => ({ ...s, said: {} }));

const NONE: Agreed = { reader: false, packs: [], credit: 0 };

/** The work itself, outside of the screen that shows it. */
export class Translation extends Sheets<Read, Sheet, Work> {
  protected readonly lanes = ["say", "set"];
  private how: How;
  private readonly locale: Locale;

  constructor(sheets: Sheet[], how: How, locale: Locale) {
    super({ ...emptyWork, sheets, packs: null, agreed: NONE });
    this.front = how.front;
    this.how = how;
    this.locale = locale;
  }

  override start(): void {
    super.start();
    void packsHere().then((packs) => this.put({ packs }));
  }

  want(how: How): void {
    const before = this.how;
    if (before.from === how.from && before.to === how.to && before.front === how.front && before.without === how.without) return;
    this.how = how;
    const front = this.state.sheets[how.front];
    const other = keyOf(before) !== keyOf(how);
    // Parts of a page that are done stay, so whatever is in the way of the page in view may go.
    for (const lane of ["say", "set"] as const) {
      const now = this.busy.get(lane);
      if (now && (other || (front && now.key !== front.key && stageOf(front, this.state.sheets, how) === lane))) now.stop.abort();
    }
    this.look(how.front);
    this.wake();
  }
  agree(): void {
    const need = needOf(this.state, this.how, this.locale);
    this.put({ agreed: { reader: true, scripts: need.scripts, packs: need.packs, credit: need.about ? 1.1 * (need.bytes - need.reader - sizeOf(need.packs)) : 0 }, broken: null });
  }
  override decline(): void {
    super.decline();
    this.put({ agreed: NONE });
  }

  protected override fetch(): Job | null {
    if (this.state.packs === null) return null;
    const need = needOf(this.state, this.how, this.locale);
    if (need.ask) return null;
    const reader = super.fetch();
    if (reader) return reader;
    const [script] = need.scripts;
    if (script) return this.download({ what: script, work: (opts) => fetchScript(script, opts), after: async () => (this.again(this.state.sheets.filter((s) => s.read?.lacks === script), { said: {} }), {}) });
    if (!need.packs.length) return null;
    const { agreed } = this.state;
    const packs = this.download({ what: "packs", work: (opts) => preparePacks(need.packs, opts), after: async () => ({ packs: await packsHere() }) });
    return {
      ...packs,
      work: (signal) => {
        this.put({ agreed: { ...agreed, packs: [...agreed.packs, ...need.packs], credit: 0 } });
        return packs.work(signal);
      },
    };
  }
  protected job(lane: string): Job | null {
    const { sheets, packs } = this.state;
    const at = (stage: Stage) => this.turn().filter((s) => stageOf(s, sheets, this.how) === stage);
    if (lane === "say") {
      const s = at("say").find((x) => route(tongueFor(x, sheets, this.how)!, this.how.to)!.every((p) => packs?.includes(p)));
      return s ? { key: s.key, work: (signal) => this.say(s, signal) } : null;
    }
    const s = at("set")[0];
    return s ? { key: s.key, work: (signal) => this.set(s, signal) } : null;
  }

  protected async understood(layout: DocPage): Promise<Read> {
    const lacks = (await lackOf([layout]))?.script ?? null;
    // (Scraps of a page in another script are no text to translate.)
    if (layout.wants && isUnread(layout)) return { layout, pieces: [], tongue: languageOf(layout.wants), lacks };
    const pieces = piecesOf(layout);
    return { layout, pieces, tongue: pieces.length ? await tongueOf(pieces) : null, lacks };
  }

  private async say(s: Sheet, signal: AbortSignal): Promise<void> {
    const { from, to } = this.how;
    const id = keyOf(this.how);
    const { pieces } = s.read!;
    const likely = tongueFor(s, this.state.sheets, this.how);
    const add = (fn: (before: Said) => Partial<Said>) =>
      this.change(s.key, (x) => {
        const before = x.said[id] ?? NOTHING;
        return { said: { ...x.said, [id]: { ...before, ...fn(before) } } };
      });
    const { texts, skipped } = s.said[id] ?? NOTHING;
    const open = pieces.filter((p) => texts[p.id] === undefined && !skipped.includes(p.id));
    await translateBlocks(
      open.map((p) => ({ id: p.id, text: p.text })),
      {
        to,
        from: from ?? undefined,
        likely: likely ?? undefined,
        around: this.state.sheets.flatMap((x) => x.read?.pieces.map((p) => p.text) ?? []).join("\n"),
        signal,
        onProgress: this.progress(s.key),
        onPart: (part) => add((b) => (part.skipped ? { skipped: [...b.skipped, part.id] } : { texts: { ...b.texts, [part.id]: part.text } })),
      },
    );
    add(() => ({ whole: true }));
  }

  private async set(s: Sheet, signal: AbortSignal): Promise<void> {
    const { to } = this.how;
    const id = keyOf(this.how);
    const { blob } = await this.pictureOf(s);
    signal.throwIfAborted();
    const { layout, pieces } = s.read!;
    const made = await paintPage(blob, jobsOf(layout, pieces, s.said[id]!.texts), to, { signal, onProgress: this.progress(s.key) });
    this.change(s.key, (x) => ({ said: { ...x.said, [id]: { ...(x.said[id] ?? NOTHING), made } } }));
  }
}

export interface Wish {
  from: Tongue | null;
  without: readonly string[];
  /** Chosen here; null: what was chosen the last time, or what somebody who uses the app probably wants. */
  to: Tongue | null;
  last: string | null;
  front: number;
}

/** The pages of what was picked, being translated as long as the screen shows them. */
export function useTranslation(first: { sources: PdfSource[]; photos: File[] }, wish: Wish, locale: Locale) {
  const { from, last, front, without } = wish;
  const [translation] = useState(() => new Translation(sheetsOf(first.sources, first.photos), { from, to: wish.to ?? targetFor(from, last, locale), front }, locale));
  const work = useSyncExternalStore(translation.subscribe, translation.get);
  const detected = detectedIn(work.sheets);
  const to = wish.to ?? targetFor(from ?? detected, last, locale);
  useEffect(() => {
    translation.start();
    return () => translation.stop();
  }, [translation]);
  useEffect(() => translation.want({ from, to, front, without }), [translation, from, to, front, without]);
  const need = useMemo(() => needOf(work, { from, to, front, without }, locale), [work, from, to, front, without, locale]);
  return { work, need, to, detected, translation };
}
