import { useCallback, useEffect, useRef, useState } from "react";
import { loadWriting } from "./engine.ts";

/**
 * The network that tells writing from print, on its way to a tool.
 * - `wait`: just asked for. From the browser's cache, or on a fast line, it is here before the page is.
 * - `late`: takes longer. The tool shows what it can do by colour alone and does the page again later.
 * - `ready`, `none` (this browser can't, or the download failed).
 */
export type WritingState = "wait" | "late" | "ready" | "none";

const PATIENCE_MS = 1200;

export interface Writing {
  state: WritingState;
  /** 0..1 of the download */
  progress: number;
  /** Fetches it, unless it is here or coming. */
  begin(): void;
}

/** `waiting`: somebody looks at a page and waits. */
export function useWriting(waiting: boolean): Writing {
  const [state, setState] = useState<WritingState>("wait");
  const [progress, setProgress] = useState(0);
  const asked = useRef(false);

  const begin = useCallback(() => {
    if (asked.current) return;
    asked.current = true;
    void loadWriting()
      .then((m) => m.prepareWriting(setProgress))
      .catch(() => false)
      .then((ok) => {
        setState(ok ? "ready" : "none");
        asked.current = ok; // the next photo is another try
      });
  }, []);

  useEffect(() => {
    if (state !== "wait" || !waiting) return;
    const t = setTimeout(() => setState("late"), PATIENCE_MS);
    return () => clearTimeout(t);
  }, [state, waiting]);

  return { state, progress, begin };
}
