import { useCallback, useRef, useState } from "react";
import type { SharedUi } from "../../i18n/types.ts";
import { UserFacingError, isNotImplemented, isPasswordError, pdfErrorCode } from "../../lib/errors.ts";

export type TaskStatus =
  | { kind: "idle" }
  | { kind: "working"; note?: string }
  | { kind: "done" }
  /** A library function this tool needs is still being built (architecture §3.5). */
  | { kind: "soon" }
  | { kind: "error"; message: string };

export interface TaskOptions {
  /** Shown instead of the generic message when the PDF is password-protected. */
  encryptedMessage?: string;
  /** Shown when the file is not a readable PDF (`PdfError` code "invalid_pdf"). */
  invalidPdfMessage?: string;
}

/** Map any failure to a calm, specific status (never throws). */
export function classifyError(err: unknown, ui: SharedUi, opts: TaskOptions = {}): TaskStatus {
  if (isNotImplemented(err)) return { kind: "soon" };
  if (err instanceof UserFacingError) return { kind: "error", message: err.message };
  if (opts.encryptedMessage && isPasswordError(err)) return { kind: "error", message: opts.encryptedMessage };
  if (opts.invalidPdfMessage && pdfErrorCode(err) === "invalid_pdf") return { kind: "error", message: opts.invalidPdfMessage };
  console.error(err);
  return { kind: "error", message: ui.genericError };
}

/**
 * Runs one async job at a time and maps failures to calm, specific states:
 * "not implemented" → coming soon; user-facing errors → their message; anything else → generic copy.
 * Never throws, so an island can't crash the page.
 */
export function useTask(ui: SharedUi) {
  const [status, setStatus] = useState<TaskStatus>({ kind: "idle" });
  const running = useRef(false);

  const run = useCallback(
    async <T>(job: (progress: (note: string) => void) => Promise<T>, opts: TaskOptions = {}): Promise<T | undefined> => {
      if (running.current) return undefined;
      running.current = true;
      setStatus({ kind: "working" });
      try {
        const result = await job((note) => setStatus({ kind: "working", note }));
        setStatus({ kind: "done" });
        return result;
      } catch (err) {
        setStatus(classifyError(err, ui, opts));
        return undefined;
      } finally {
        running.current = false;
      }
    },
    [ui],
  );

  const fail = useCallback((err: unknown, opts: TaskOptions = {}) => setStatus(classifyError(err, ui, opts)), [ui]);
  const reset = useCallback(() => setStatus({ kind: "idle" }), []);
  return { status, setStatus, run, fail, reset, busy: status.kind === "working" };
}
