/** One worker for one kind of job: started for the first one, sent home when there was none for a while. Its side: `./serve.ts`. */
import { Desk, type JobOptions, open, shift } from "@freedomscan/ocr-web/crew";

/** page → worker */
export type ToWorker<Job> = { type: "start" } | { type: "job"; id: number; job: Job } | { type: "stop"; id: number };

export function workerFor<Job, Result>(make: () => Worker, idleMs = 30_000): (job: Job, opts?: JobOptions) => Promise<Result> {
  const crew = shift(async () => {
    const worker = make();
    try {
      await open(worker, { type: "start" } satisfies ToWorker<Job>, [], (why) => crew.rest(why));
    } catch (e) {
      worker.terminate();
      throw e;
    }
    const desk = new Desk<Result>(worker);
    return {
      worker,
      desk,
      end(why: Error) {
        worker.terminate();
        desk.close(why);
      },
    };
  }, idleMs);
  return (job, opts = {}) =>
    crew.use(
      ({ worker, desk }) =>
        desk.ask(
          (id) => worker.postMessage({ type: "job", id, job } satisfies ToWorker<Job>),
          opts,
          (id) => worker.postMessage({ type: "stop", id } satisfies ToWorker<Job>),
        ),
      opts,
    );
}
