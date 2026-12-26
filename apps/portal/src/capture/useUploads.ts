import type { DocumentKind } from "@freedomscan/imaging";
import { useCallback, useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { lookFor, photoToPage } from "./cleanup.ts";
import { pagesFromFiles, type FileProblem } from "./pages.ts";
import type { PhotoStep } from "./photo.ts";
import { objectUrl, type CapturedPage } from "./types.ts";

/** When a step begins and ends, 0..1 of a photo's way: where the time goes on a phone. */
const STEP_SPAN: Record<PhotoStep, readonly [from: number, to: number]> = { open: [0, 0.3], find: [0.3, 0.5], clean: [0.5, 0.9], save: [0.9, 1] };

/** Files that are read: the `n`-th of `total`, what is done to it, and how far all of them are (0..1, when the step began and will have ended). */
export interface Reading {
  n: number;
  total: number;
  step: PhotoStep;
  from: number;
  to: number;
  /** The photo as it was taken, while a scan is made of it. */
  photo?: string | undefined;
}

/** Picked together: from the library, or with the phone's own camera; perhaps instead of a page. */
interface Batch {
  files: File[];
  source: CapturedPage["source"];
  retakeOf?: string | undefined;
}

export interface UploadsProps {
  expect?: DocumentKind | undefined;
  /** How many pages there is room for now; null: for any number. */
  room(retakeOf?: string): number | null;
  onPage(page: CapturedPage, retakeOf?: string): void;
}

/**
 * Reads files one after the other. Every page is there as soon as it is read, and what is picked meanwhile waits for its
 * turn. It goes on when the sender turns to another item: the pages are for the one they were picked for.
 */
export function useUploads(props: UploadsProps) {
  const [now, setNow] = useState<Reading | null>(null);
  const [problems, setProblems] = useState<FileProblem[]>([]);
  const [skipped, setSkipped] = useState(0);
  const waiting = useRef<Batch[]>([]);
  const running = useRef<AbortController | null>(null);
  const here = useRef(props);
  here.current = props;

  const go = useCallback(async () => {
    const { signal } = (running.current = new AbortController());
    let n = 0;
    for (let batch = waiting.current.shift(); batch; batch = waiting.current.shift()) {
      const { files, source, retakeOf } = batch;
      const last = n + files.length;
      let photo: string | undefined;
      const show = (step: PhotoStep) => {
        if (signal.aborted) return;
        const total = waiting.current.reduce((sum, b) => sum + b.files.length, last);
        const [from, to] = STEP_SPAN[step];
        setNow({ n, total, step, from: (n - 1 + from) / total, to: (n - 1 + to) / total, photo });
      };
      const { expect } = here.current;
      const res = await pagesFromFiles(files, here.current.room(retakeOf), {
        source,
        signal,
        onFile() {
          n += 1;
          photo = undefined;
          show("open");
        },
        // (on the screen at once: what comes next is told how much room is left)
        onPage: (page) => flushSync(() => here.current.onPage(page, retakeOf)),
        make: (file) =>
          photoToPage(file, { quad: null, filter: lookFor(expect), find: { picked: source === "upload", ...(expect ? { expect } : {}) } }, {
            signal,
            step: show,
            plain(picture) {
              photo = objectUrl(picture.blob);
              show("find");
            },
          }),
      });
      if (signal.aborted) return;
      setProblems((all) => [...all, ...res.problems]);
      setSkipped((all) => all + res.skipped);
    }
    running.current = null;
    setNow(null);
  }, []);

  const photo = now?.photo;
  useEffect(() => () => void (photo && URL.revokeObjectURL(photo)), [photo]);

  const take = useCallback(
    (batch: Batch) => {
      waiting.current.push(batch);
      if (running.current) setNow((r) => r && { ...r, total: r.total + batch.files.length });
      else {
        setProblems([]);
        setSkipped(0);
        void go();
      }
    },
    [go],
  );
  /** Ends it at once; what is read stays. */
  const stop = useCallback(() => {
    waiting.current = [];
    running.current?.abort();
    running.current = null;
    setNow(null);
  }, []);
  return { now, problems, skipped, take, stop };
}
