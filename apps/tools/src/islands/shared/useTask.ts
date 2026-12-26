import { useCallback, useEffect, useRef, useState } from "react";
import { fmt } from "../../i18n/format.ts";
import type { SharedUi } from "../../i18n/types.ts";
import { UserFacingError, isPasswordError, pdfErrorCode } from "../../lib/errors.ts";
import type { Mark, Step } from "../../lib/jobs/wire.ts";
import { stopNow } from "./engine.ts";

/** How far a piece of work is: 0..1 done when this step began, and when it will have ended. */
export type Progress = Omit<Mark, "step"> & { step?: Step };

export type TaskStatus =
  | { kind: "idle" }
  | { kind: "working"; note?: string; progress?: Progress }
  | { kind: "done" }
  | { kind: "error"; message: string };

export interface TaskOptions {
  /** Shown instead of the generic message when the PDF is password-protected. */
  encryptedMessage?: string;
  /** Shown when the file is not a readable PDF (`PdfError` code "invalid_pdf"). */
  invalidPdfMessage?: string;
}

/** What a job gets to work with. */
export interface Job {
  /** Aborted by `stop`. */
  signal: AbortSignal;
  /** `onMark` for the `i`-th of `n` equal parts (from 0). */
  part(i: number, n: number): (m: Mark) => void;
  /** 0..1, where the work itself tells. */
  done(share: number): void;
}

const cantDecode = (err: unknown): err is Error & { kind?: string } => err instanceof Error && err.name === "DecodeError";
/** An iPhone's photo in a browser that can't read it. */
export const isHeic = (err: unknown): boolean => cantDecode(err) && err.kind === "heic";

/** A photo this browser can't open: which, and what to do about it. */
export function cantOpen(err: unknown, name: string, ui: SharedUi): unknown {
  return cantDecode(err) ? new UserFacingError(fmt(isHeic(err) ? ui.heic : ui.notImage, { name })) : err;
}

/** Map any failure to a calm, specific status (never throws). */
export function classifyError(err: unknown, ui: SharedUi, opts: TaskOptions = {}): TaskStatus {
  if (err instanceof Error && err.name === "AbortError") return { kind: "idle" };
  if (err instanceof UserFacingError) return { kind: "error", message: err.message };
  if (opts.encryptedMessage && isPasswordError(err)) return { kind: "error", message: opts.encryptedMessage };
  if (opts.invalidPdfMessage && pdfErrorCode(err) === "invalid_pdf") return { kind: "error", message: opts.invalidPdfMessage };
  console.error(err);
  return { kind: "error", message: ui.genericError };
}

/**
 * Runs one async job at a time and maps failures to calm, specific states: errors written for people keep their
 * message, anything else gets the generic one. Never throws, so an island can't crash the page. `stop` ends it at
 * once: whatever the job still brings is not taken any more.
 */
export function useTask(ui: SharedUi) {
  const [status, setStatus] = useState<TaskStatus>({ kind: "idle" });
  const running = useRef<AbortController | null>(null);

  const run = useCallback(
    async <T>(job: (progress: (note: string) => void, work: Job) => Promise<T>, opts: TaskOptions = {}): Promise<T | undefined> => {
      if (running.current) return undefined;
      const stop = new AbortController();
      running.current = stop;
      const say = (to: TaskStatus | ((s: TaskStatus) => TaskStatus)) => {
        if (running.current === stop) setStatus(to);
      };
      setStatus({ kind: "working" });
      const share = (progress: Progress) => say((s) => (s.kind === "working" ? { ...s, progress } : s));
      const work: Job = {
        signal: stop.signal,
        part: (i, n) => (m) => share({ step: m.step, from: (i + m.from) / n, to: (i + m.to) / n }),
        done: (at) => share({ from: at, to: at }),
      };
      try {
        const halted = new Promise<never>((_, fail) => stop.signal.addEventListener("abort", () => fail(stop.signal.reason), { once: true }));
        const result = await Promise.race([job((note) => say((s) => ({ ...(s.kind === "working" ? s : {}), kind: "working", note })), work), halted]);
        say({ kind: "done" });
        return result;
      } catch (err) {
        say(classifyError(err, ui, opts));
        return undefined;
      } finally {
        if (running.current === stop) running.current = null;
      }
    },
    [ui],
  );

  const stop = useCallback(() => {
    const now = running.current;
    if (!now) return;
    now.abort(stopNow());
    running.current = null;
    setStatus({ kind: "idle" });
  }, []);
  // Whoever leaves the page wants none of it.
  useEffect(() => () => running.current?.abort(stopNow()), []);

  const fail = useCallback((err: unknown, opts: TaskOptions = {}) => setStatus(classifyError(err, ui, opts)), [ui]);
  const reset = useCallback(() => setStatus({ kind: "idle" }), []);
  return { status, setStatus, run, stop, fail, reset, busy: status.kind === "working" };
}
