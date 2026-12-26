import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Button, ProgressBar } from "@freedomscan/ui";
import type { GetReading } from "../features/upload/recognize.ts";
import { useI18n } from "../i18n/index.tsx";
import type { OpenDocument } from "../lib/read/document.ts";
import { fetchScript, type Lack, type ScriptId, scriptSize } from "../lib/read/scripts.ts";
import { ArtIcon } from "./Art.tsx";
import { ScriptLetter } from "./ScriptLetter.tsx";

/** `script`: it is about the reader for this one, not about the one for every page. */
type Step =
  | { kind: "ask"; pages: number | null; bytes: number; script?: ScriptId; answer: (yes: boolean) => void }
  | { kind: "load"; done: number; script?: ScriptId }
  | { kind: "read"; at: number; of: number; done: number };

interface Asking {
  /** The answer was yes before. */
  agreed?: boolean;
  onAnswer?: (yes: boolean) => void;
}

export interface Reading {
  step: Step | null;
  /** Work that may need reading; null when it was stopped. One at a time: a new one ends the one before. */
  run<T>(work: (signal: AbortSignal) => Promise<T>): Promise<T | null>;
  /**
   * The networks, ready to read. Asks before they are fetched for the first time; `false` when the
   * answer was no, or when this browser can't read. `pages`: null for new documents, where it is not
   * known yet.
   */
  ready(pages: number | null, signal: AbortSignal, ask?: Asking): Promise<boolean>;
  /** Pages in a script nobody here reads: asks, and fetches the reader for it. `false`: the answer was no. */
  learn(lack: Lack, signal: AbortSignal): Promise<boolean>;
  progress(at: number, of: number, done: number): void;
  /** Opens a PDF and reads the pages that are only pictures. null: stopped. */
  open(bytes: Uint8Array): Promise<OpenDocument | null>;
  stop(): void;
}

/** Text recognition as a part of something bigger: what it asks and how far it is shows in `<ReadingPanel>`. */
export function useReading(): Reading {
  const [step, setStep] = useState<Step | null>(null);
  const job = useRef<AbortController | null>(null);
  const stop = useCallback(() => job.current?.abort(), []);
  useEffect(() => stop, [stop]);

  const run = useCallback(async <T,>(work: (signal: AbortSignal) => Promise<T>): Promise<T | null> => {
    job.current?.abort();
    const mine = (job.current = new AbortController());
    try {
      return await work(mine.signal);
    } catch (e) {
      if (mine.signal.aborted) return null;
      throw e;
    } finally {
      if (job.current === mine) setStep(null);
    }
  }, []);

  const question = useCallback(async (about: { pages: number | null; bytes: number; script?: ScriptId }, signal: AbortSignal): Promise<boolean> => {
    try {
      return await new Promise<boolean>((answer, fail) => {
        signal.addEventListener("abort", () => fail(signal.reason as Error), { once: true });
        setStep({ kind: "ask", ...about, answer });
      });
    } finally {
      setStep(null);
    }
  }, []);

  const ready = useCallback(async (pages: number | null, signal: AbortSignal, { agreed = false, onAnswer }: Asking = {}): Promise<boolean> => {
    const { prepareReader, readerState } = await import("../lib/read/reader.ts");
    const state = await readerState();
    if (state.kind === "none") return false;
    if (state.kind === "missing") {
      if (!agreed) {
        const yes = await question({ pages, bytes: state.bytes }, signal);
        onAnswer?.(yes);
        if (!yes) return false;
      }
      setStep({ kind: "load", done: 0 });
    }
    try {
      await prepareReader({ signal, onProgress: (done) => setStep({ kind: "load", done }) });
    } finally {
      setStep(null);
    }
    return true;
  }, [question]);
  const learn = useCallback(async ({ script, pages }: Lack, signal: AbortSignal): Promise<boolean> => {
    if (!(await question({ script, pages, bytes: scriptSize(script) }, signal))) return false;
    try {
      setStep({ kind: "load", script, done: 0 });
      await fetchScript(script, { signal, onProgress: (done) => setStep({ kind: "load", script, done }) });
    } finally {
      setStep(null);
    }
    return true;
  }, [question]);
  const progress = useCallback((at: number, of: number, done: number) => setStep({ kind: "read", at, of, done }), []);

  const open = useCallback(
    (bytes: Uint8Array) =>
      run(async (signal) => {
        const { openDocument } = await import("../lib/read/document.ts");
        const doc = await openDocument(bytes, signal);
        try {
          const total = doc.document.pages.length;
          const rest = () => doc.readRest({ signal, onProgress: (page, _of, done) => progress(page, total, done) });
          if ((doc.unread.length || doc.lacks) && (await ready(Math.max(1, doc.unread.length), signal))) {
            await rest();
            // Only now it shows that some of it is in another script.
            while (doc.lacks && (await learn(doc.lacks, signal))) await rest();
          }
          return doc;
        } catch (e) {
          await doc.close();
          throw e;
        }
      }),
    [run, ready, learn, progress],
  );
  return useMemo(() => ({ step, run, ready, learn, progress, open, stop }), [step, run, ready, learn, progress, open, stop]);
}

interface Adding extends Asking {
  onFail?: () => void;
  onProgress?: (done: number) => void;
  /** Scripts nobody wanted a reader for before: they are not asked about. `onWithout`: one more, all of them. */
  without?: readonly string[];
  onWithout?: (scripts: string[]) => void;
}

/**
 * For documents on their way into the library: made ready when the first page needs it, and a download
 * that fails only leaves the text out.
 */
export function readingFor(reading: Reading, signal: AbortSignal, opts: Adding = {}): GetReading {
  const { onFail, onProgress, without = [], onWithout, ...ask } = opts;
  const declined = new Set(without);
  const asked = new Set(without);
  const failed = (): false => {
    if (!signal.aborted) onFail?.();
    return false;
  };
  const learn = async (lack: Lack): Promise<boolean> => {
    if (asked.has(lack.script)) return false;
    asked.add(lack.script);
    return reading.learn(lack, signal).then((yes) => {
      if (!yes) onWithout?.([...declined.add(lack.script)]);
      return yes;
    }, failed);
  };
  let ready: Promise<boolean> | null = null;
  return async () => {
    ready ??= reading.ready(null, signal, ask).catch(failed);
    return (await ready) && !signal.aborted ? { signal, learn, ...(onProgress ? { onProgress } : {}) } : null;
  };
}

/** What is being fetched. */
export function useLoadingLabel(): (script?: ScriptId) => string {
  const { t } = useI18n();
  return useCallback((script) => (script ? t("read.script.loading", { name: t(`read.script.${script}`) }) : t("read.loading")), [t]);
}

/** The question before the first download, then the progress with a way to stop. Nothing while there is nothing to say. */
export function ReadingPanel({ reading, declineLabel }: { reading: Pick<Reading, "step" | "stop">; declineLabel?: string }) {
  const { t, fmt } = useI18n();
  const loading = useLoadingLabel();
  const { step } = reading;
  if (!step) return null;
  if (step.kind === "ask") {
    const { script, pages } = step;
    const title = script ? t("read.script.ask", { count: pages ?? 1, name: t(`read.script.${script}`) }) : pages === null ? t("read.ask.new.title") : t("read.ask.title", { count: pages });
    return (
      <section className="reading reading--ask" role="group" aria-label={title}>
        {script ? <ScriptLetter script={script} /> : <ArtIcon name="text" size={44} />}
        <div className="reading__text">
          <p className="reading__title">{title}</p>
          <p className="reading__body">{t(script ? "read.script.ask.body" : pages === null ? "read.ask.new.body" : "read.ask.body", { size: fmt.bytes(step.bytes) })}</p>
        </div>
        <div className="reading__actions">
          <Button variant="primary" icon="download" onClick={() => step.answer(true)}>
            {t("read.ask.yes")}
          </Button>
          <Button variant="secondary" onClick={() => step.answer(false)}>
            {declineLabel ?? t("read.ask.no")}
          </Button>
        </div>
      </section>
    );
  }
  const label = step.kind === "load" ? loading(step.script) : step.of > 1 ? t("read.page", { page: step.at, total: step.of }) : t("read.reading");
  return (
    <section className="reading">
      <span className="fs-visually-hidden" aria-live="polite">
        {label}
      </span>
      <ProgressBar value={Math.round(step.done * 100)} label={label} valueText={`${Math.round(step.done * 100)}%`} />
      <Button size="sm" variant="secondary" onClick={reading.stop}>
        {t("read.stop")}
      </Button>
    </section>
  );
}
