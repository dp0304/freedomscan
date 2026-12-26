import { fail } from "./errors.ts";

/** How long somebody waits for a place before they are asked to come again. The pages behind links give an upload 45 seconds without a sign of life. */
const PATIENCE_MS = 20_000;
/** Who waits costs a connection. Of all these places one address gets a few: nobody can take them all. */
const SEATS = 100;
const SEATS_EACH = 20;

/**
 * A file is in the memory while the server looks at it, and people without an account may send large ones: a dozen of
 * them at once would end a small server. So all of them together have one room of `size` bytes, and one address at most
 * half of it at a time. Who finds no place waits before anything of their file is read.
 */
export class Room {
  private free: number;
  private readonly inside = new Map<string, number>();
  private readonly waiting: { who: string; bytes: number; enter: () => void }[] = [];

  constructor(
    private readonly size: number,
    private readonly patienceMs = PATIENCE_MS,
  ) {
    this.free = size;
  }

  /** Does the work with `bytes` of the room taken. Throws 503 when there is no place in time. */
  async within<T>(who: string, bytes: number, work: () => Promise<T>): Promise<T> {
    const mine = Math.min(bytes, this.size);
    await this.place(who, mine);
    try {
      return await work();
    } finally {
      this.free += mine;
      const left = this.inside.get(who)! - mine;
      if (left > 0) this.inside.set(who, left);
      else this.inside.delete(who);
      this.callIn();
    }
  }

  private place(who: string, bytes: number): Promise<void> {
    if (this.waiting.length >= SEATS || this.waiting.filter((g) => g.who === who).length >= SEATS_EACH) return Promise.reject(fail.busy());
    return new Promise((entered, turnedAway) => {
      const guest = {
        who,
        bytes,
        enter: () => {
          clearTimeout(patience);
          entered();
        },
      };
      const patience = setTimeout(() => {
        this.waiting.splice(this.waiting.indexOf(guest), 1);
        turnedAway(fail.busy());
        this.callIn(); // (somebody smaller may have waited behind them)
      }, this.patienceMs);
      this.waiting.push(guest);
      this.callIn();
    });
  }

  /** One after the other: small files don't overtake a large one for ever. Who only waits for their own files is in nobody's way. */
  private callIn(): void {
    for (let i = 0; i < this.waiting.length; ) {
      const guest = this.waiting[i]!;
      const theirs = this.inside.get(guest.who) ?? 0;
      if (theirs && theirs + guest.bytes > this.size / 2) {
        i++;
        continue;
      }
      if (guest.bytes > this.free) return;
      this.waiting.splice(i, 1);
      this.free -= guest.bytes;
      this.inside.set(guest.who, theirs + guest.bytes);
      guest.enter();
    }
  }
}
