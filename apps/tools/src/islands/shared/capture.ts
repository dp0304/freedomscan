import { useCallback, useEffect, useRef, useState } from "react";
import type { Locale } from "@freedomscan/schema";
import { fmt, formatAndList } from "../../i18n/format.ts";
import type { SharedUi } from "../../i18n/types.ts";
import type { Picture } from "../../lib/browser/picture.ts";
import type { AskOptions } from "../../lib/jobs/client.ts";
import { stopNow } from "./engine.ts";
import { type Progress, type TaskStatus, cantOpen, classifyError, isHeic } from "./useTask.ts";

export type { CornerCheck, CornerSource } from "../../lib/photo/sheet.ts";

/** An open corner editor: whose corners, the display copy, opened by hand or by itself. */
export interface EditorState {
  id: string;
  photo: Picture;
  manual: boolean;
}

/** Photos being read: the `n`-th of `total`, and how far all of them are. */
export interface Reading {
  n: number;
  total: number;
  progress: Progress;
}

/** A photo that was not read: why, in words. */
interface Problem {
  name: string;
  words: string;
  heic: boolean;
}

/** The first few problems, each sentence once. An iPhone's photos come in tens and all need the same thing done: they are one sentence. */
function tell(problems: Problem[], ui: SharedUi, locale: Locale): string {
  const heic = problems.filter((p) => p.heic).map((p) => p.name);
  const names = heic.length > 4 ? `${heic.slice(0, 3).join(", ")}…` : formatAndList(heic, locale);
  const words = problems.filter((p) => !p.heic || heic.length === 1).map((p) => p.words);
  return [...new Set(heic.length > 1 ? [fmt(ui.heicMany, { names }), ...words] : words)].slice(0, 3).join("\n");
}

/**
 * Reads photos one after the other. What was picked while others are read waits for its turn; every page is there as
 * soon as it is read, and a file that can't be opened is told about without holding up the rest.
 *
 * `read`: a file → a page. `add`: takes it; `first` of the photos picked while nothing was being read. `end`: there is no
 * other one waiting.
 */
export function useReading<T>(ui: SharedUi, locale: Locale, { read, add, end }: { read(file: File, opts: AskOptions): Promise<T>; add(page: T, first: boolean): void; end?(pages: T[]): void | Promise<void> }) {
  const [now, setNow] = useState<Reading | null>(null);
  const [problems, setProblems] = useState<Problem[]>([]);
  const waiting = useRef<{ file: File; first: boolean }[]>([]);
  const running = useRef<AbortController | null>(null);
  const here = useRef({ read, add, end });
  here.current = { read, add, end };

  const go = useCallback(async () => {
    // (what makes the file of them later comes along now: by then the network may be gone)
    void import("@freedomscan/pdf/photos").catch(() => undefined);
    const stop = (running.current = new AbortController());
    let n = 0;
    while (waiting.current.length) {
      const pages: T[] = [];
      for (let next = waiting.current.shift(); next; next = waiting.current.shift()) {
        const { file, first } = next;
        const at = n++;
        const show = (p: Progress) => {
          const total = n + waiting.current.length;
          if (running.current === stop) setNow({ n, total, progress: { ...p, from: (at + p.from) / total, to: (at + p.to) / total } });
        };
        show({ step: "open", from: 0, to: 0.3 });
        try {
          const page = await here.current.read(file, { signal: stop.signal, onMark: show });
          if (stop.signal.aborted) return;
          pages.push(page);
          here.current.add(page, first);
        } catch (err) {
          if (stop.signal.aborted) return;
          const why = classifyError(cantOpen(err, file.name, ui), ui);
          if (why.kind === "error") setProblems((all) => [...all, { name: file.name, words: why.message, heic: isHeic(err) }]);
        }
      }
      await here.current.end?.(pages);
      if (stop.signal.aborted) return;
    }
    running.current = null;
    setNow(null);
  }, [ui]);

  /** Photos to read, after those that wait already. */
  const take = useCallback(
    (files: File[]) => {
      waiting.current.push(...files.map((file, i) => ({ file, first: i === 0 && !running.current })));
      if (running.current) setNow((r) => r && { ...r, total: r.n + waiting.current.length });
      else {
        setProblems([]);
        void go();
      }
    },
    [go],
  );
  /** Ends it at once; what is read stays. */
  const stop = useCallback(() => {
    waiting.current = [];
    running.current?.abort(stopNow());
    running.current = null;
    setNow(null);
  }, []);
  const clear = useCallback(() => {
    stop();
    setProblems([]);
  }, [stop]);
  useEffect(() => stop, [stop]);

  const status: TaskStatus = !now && problems.length ? { kind: "error", message: tell(problems, ui, locale) } : { kind: "idle" };
  return { now, take, stop, clear, status };
}

/** What an answer holds of the browser's memory. */
function release(value: unknown): void {
  if (typeof ImageBitmap !== "undefined" && value instanceof ImageBitmap) value.close();
  else if (typeof value === "object" && value !== null && !ArrayBuffer.isView(value)) for (const v of Object.values(value)) release(v);
}

/**
 * The picture in front of somebody who keeps changing it. `scene` says what is on it (the page, its look): when that
 * changes, the picture being made is not wanted any more. When only `detail` does (a slider, a turn), it is shown all the
 * same and the newest is made next: the picture follows a slider, and nothing queues up behind it.
 *
 * `of`: the scene that `value` shows, so that nothing of an older photo is taken for the newer one; `busy`: that is not
 * yet the one asked for. `scene` null: nothing is.
 */
export function useFresh<W, T>(scene: string | null, detail: string, wish: W, make: (wish: W, opts: AskOptions) => Promise<T>, onError: (err: unknown) => void) {
  const [got, setGot] = useState<{ of: string; value: T } | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const wanted = useRef<{ scene: string; wish: W } | null>(null);
  const running = useRef<{ scene: string; stop: AbortController } | null>(null);
  const here = useRef({ make, onError });
  here.current = { make, onError };

  const paint = useCallback(async () => {
    for (let w = wanted.current; w; w = wanted.current === w ? null : wanted.current) {
      const mine = (running.current = { scene: w.scene, stop: new AbortController() });
      setFailed(null);
      try {
        const value = await here.current.make(w.wish, { signal: mine.stop.signal, rank: 0 });
        if (running.current !== mine) return release(value);
        setGot({ of: w.scene, value });
      } catch (err) {
        if (running.current !== mine) return;
        setFailed(w.scene);
        here.current.onError(err);
      }
      running.current = null;
    }
  }, []);

  useEffect(() => {
    if (scene === null) {
      wanted.current = null;
      running.current?.stop.abort();
      running.current = null;
      return;
    }
    wanted.current = { scene, wish };
    if (running.current && running.current.scene !== scene) {
      running.current.stop.abort();
      running.current = null;
    }
    if (!running.current) void paint();
  }, [scene, detail, paint]);
  useEffect(() => () => running.current?.stop.abort(), []);
  // The one before is given back when the next is on the screen.
  useEffect(() => () => release(got?.value), [got]);

  return { value: got?.value ?? null, of: got?.of ?? null, busy: scene !== null && got?.of !== scene && failed !== scene };
}
