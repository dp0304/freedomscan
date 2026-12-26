/**
 * What makes one file another: pieces of `base` to copy, and the bytes that are new between them. Another title in a
 * scan of 10 MB is a few thousand new bytes; its pictures stand in the old file already, only somewhere else in it.
 *
 * It knows nothing about PDFs. `rebuilt` gives back exactly the bytes that went in, whatever they were.
 *
 * Layout: the length of the file, then again and again [new bytes: how many, themselves] [copy: from where, how many].
 * Numbers take seven bits of a byte each, the lowest first.
 */

/** Pieces of `base` are found by their hash in steps of this many bytes; larger files have larger steps. */
const STEP = 64;
const STEPS_AT_MOST = 1 << 18;
const FACTOR = 0x01000193;

class Bytes {
  private buf = new Uint8Array(4096);
  length = 0;
  private room(more: number): void {
    if (this.length + more <= this.buf.length) return;
    const wider = new Uint8Array(Math.max(this.buf.length * 2, this.length + more));
    wider.set(this.buf.subarray(0, this.length));
    this.buf = wider;
  }
  number(n: number): void {
    this.room(8);
    for (; n >= 0x80; n = Math.floor(n / 0x80)) this.buf[this.length++] = (n % 0x80) | 0x80;
    this.buf[this.length++] = n;
  }
  bytes(b: Uint8Array): void {
    this.room(b.length);
    this.buf.set(b, this.length);
    this.length += b.length;
  }
  done(): Uint8Array {
    return this.buf.slice(0, this.length);
  }
}

/**
 * `next` in terms of `base`. Null as soon as it takes more than `most` bytes: then the file is better kept whole.
 */
export function difference(base: Uint8Array, next: Uint8Array, most = Infinity): Uint8Array | null {
  const out = new Bytes();
  out.number(next.length);
  let step = STEP;
  while (base.length / step > STEPS_AT_MOST) step *= 2;
  // Where in `base` a piece with this hash begins (+ 1). Of several the first one stays.
  let size = 1024;
  while (size < (base.length / step) * 2) size *= 2;
  const where = new Int32Array(size);
  const slot = (h: number): number => (h ^ (h >>> 15)) & (size - 1);
  for (let at = 0; at + step <= base.length; at += step) {
    let h = 0;
    for (let i = at; i < at + step; i++) h = (Math.imul(h, FACTOR) + base[i]!) | 0;
    const s = slot(h);
    if (where[s] === 0) where[s] = at + 1;
  }
  let gone = 1;
  for (let i = 1; i < step; i++) gone = Math.imul(gone, FACTOR);

  /** Up to here `next` is written. */
  let written = 0;
  let at = 0;
  let h = 0;
  let known = false;
  while (at + step <= next.length) {
    if (!known) {
      h = 0;
      for (let i = at; i < at + step; i++) h = (Math.imul(h, FACTOR) + next[i]!) | 0;
      known = true;
    }
    let from = where[slot(h)]! - 1;
    let n = 0;
    if (from >= 0) while (at + n < next.length && from + n < base.length && next[at + n] === base[from + n]) n++;
    if (n < step) {
      if (at - written > most) return null;
      h = (Math.imul(h - Math.imul(next[at]!, gone), FACTOR) + (next[at + step] ?? 0)) | 0;
      at++;
      continue;
    }
    let to = at;
    while (to > written && from > 0 && next[to - 1] === base[from - 1]) {
      to--;
      from--;
      n++;
    }
    out.number(to - written);
    out.bytes(next.subarray(written, to));
    out.number(from);
    out.number(n);
    if (out.length > most) return null;
    written = at = to + n;
    known = false;
  }
  out.number(next.length - written);
  out.bytes(next.subarray(written));
  return out.length > most ? null : out.done();
}

/** The file `diff` was made from, byte for byte. Throws when `diff` does not fit `base`. */
export function rebuilt(base: Uint8Array, diff: Uint8Array): Uint8Array {
  let at = 0;
  const wrong = () => new Error("this difference belongs to another file");
  const number = (): number => {
    let n = 0;
    for (let unit = 1; ; unit *= 0x80) {
      const b = diff[at++];
      if (b === undefined || unit > 2 ** 49) throw wrong();
      n += (b & 0x7f) * unit;
      if (b < 0x80) return n;
    }
  };
  const total = number();
  // No file is much larger than what it is made of: don't ask for the memory of one that can't be.
  if (total > 2 ** 32) throw wrong();
  const out = new Uint8Array(total);
  let done = 0;
  while (done < total) {
    const fresh = number();
    if (at + fresh > diff.length || done + fresh > total) throw wrong();
    out.set(diff.subarray(at, at + fresh), done);
    at += fresh;
    done += fresh;
    if (done === total) break;
    const [from, n] = [number(), number()];
    if (!n || from + n > base.length || done + n > total) throw wrong();
    out.set(base.subarray(from, from + n), done);
    done += n;
  }
  return out;
}
