import { ApiFail, fail } from "./errors.ts";
import type { Ctx } from "./util.ts";

/** What has stopped on the way for that long will not go on. */
const STALLED_MS = 60_000;

/**
 * What somebody sends, up to its end, in one piece of memory: never more than `most` bytes of it, whether they say how
 * much it is or not. `named`: the limit they are told, if it is another one.
 */
export async function readBody(c: Ctx, most: number, named = most): Promise<Buffer<ArrayBuffer>> {
  const told = toldSize(c);
  if (told !== null && told > most) throw fail.tooLarge(named);
  const stream = c.req.raw.body;
  if (!stream) return Buffer.alloc(0);
  // (as much as was announced, or twice as much each time: memory that nobody has written to costs nothing)
  let all = Buffer.allocUnsafeSlow(told ?? Math.min(most, 64 * 1024));
  let size = 0;
  const reader = stream.getReader();
  try {
    for (;;) {
      const { done, value } = await inTime(reader.read());
      if (done) return all.subarray(0, size);
      if (size + value.length > most) throw fail.tooLarge(named);
      if (size + value.length > all.length) {
        const more = Buffer.allocUnsafeSlow(Math.min(most, Math.max(size + value.length, all.length * 2)));
        all.copy(more, 0, 0, size);
        all = more;
      }
      all.set(value, size);
      size += value.length;
    }
  } catch (err) {
    void reader.cancel().catch(() => {});
    if (err instanceof ApiFail) throw err;
    throw fail.validation("The request broke off.");
  }
}

/** How much somebody says they send. */
export function toldSize(c: Ctx): number | null {
  const told = c.req.header("content-length");
  return told && /^\d{1,15}$/.test(told) && !c.req.header("transfer-encoding") ? Number(told) : null;
}

async function inTime<T>(piece: Promise<T>): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const stalled = new Promise<never>((_, failed) => {
    timer = setTimeout(() => failed(new ApiFail(408, "validation", "The upload stopped on the way. Please send it again.")), STALLED_MS);
  });
  try {
    return await Promise.race([piece, stalled]);
  } finally {
    clearTimeout(timer);
  }
}
