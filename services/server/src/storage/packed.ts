import { deflateRawSync, inflateRawSync } from "node:zlib";
import type { BlobStore } from "./blobs.ts";
import { difference, rebuilt } from "./difference.ts";

/**
 * Files that are nearly the same as another one are kept as what is different about them (`difference.ts`), beside
 * the whole one. Whoever asks for a file gets it byte for byte as it was put in and doesn't see how it is kept: the
 * blob itself says so, therefore a copy of the folder is complete whatever the database beside it knows.
 *
 *   whole:      the bytes as they are (behind MARK 0, should they ever begin with MARK)
 *   difference: MARK 1, length of the other key (2 bytes), the other key, the difference (deflate)
 *
 * What a file is built on has to stay as long as the file does: `services/stored.ts` keeps account of that.
 */
const MARK = Uint8Array.from([0x00, 0x46, 0x53, 0x64, 0x69, 0x66, 0x66]); // "\0FSdiff"
const WHOLE = 0;
const DIFFERENCE = 1;

/** Built on a file that is itself built on another … at most this often: every step has to be read. */
const DEEPEST = 6;
/** A change of what a document says about itself is smaller than this; then nothing better is looked for. */
const SMALL = 48 * 1024;

export interface HowKept {
  /** The file it is built on; null: whole. */
  base: string | null;
  /** Bytes it takes. */
  bytes: number;
}

/** A file ready to be stored. */
export interface Prepared extends HowKept {
  key: string;
  /** null: it is there already. */
  data: Uint8Array | null;
}

const marked = (b: Uint8Array): boolean => b.length > MARK.length && MARK.every((v, i) => b[i] === v);

function read(b: Uint8Array): { base: string; diff: () => Uint8Array } | { base: null; bytes: Uint8Array } {
  if (!marked(b)) return { base: null, bytes: b };
  const kind = b[MARK.length];
  if (kind === WHOLE) return { base: null, bytes: b.subarray(MARK.length + 1) };
  if (kind !== DIFFERENCE) throw new Error("this blob was written by a newer version of the server");
  const at = MARK.length + 3;
  const end = at + b[MARK.length + 1]! * 256 + b[MARK.length + 2]!;
  return { base: new TextDecoder().decode(b.subarray(at, end)), diff: () => inflateRawSync(b.subarray(end)) };
}

function whole(bytes: Uint8Array): Uint8Array {
  if (!marked(bytes)) return bytes;
  const out = new Uint8Array(MARK.length + 1 + bytes.length);
  out.set(MARK);
  out[MARK.length] = WHOLE;
  out.set(bytes, MARK.length + 1);
  return out;
}

function onto(base: string, diff: Uint8Array): Uint8Array {
  const name = new TextEncoder().encode(base);
  const packed = deflateRawSync(diff);
  const out = new Uint8Array(MARK.length + 3 + name.length + packed.length);
  out.set(MARK);
  out.set([DIFFERENCE, name.length >> 8, name.length & 0xff], MARK.length);
  out.set(name, MARK.length + 3);
  out.set(packed, MARK.length + 3 + name.length);
  return out;
}

const sameBytes = (a: Uint8Array, b: Uint8Array): boolean => a.length === b.length && Buffer.compare(a, b) === 0;
/** Keys of one owner's documents: doc/<owner>/<sha>. A file is only built on another one of the same owner. */
const shelf = (key: string): string => key.slice(0, key.lastIndexOf("/") + 1);

export class PackedBlobStore implements BlobStore {
  constructor(private readonly inner: BlobStore) {}

  put(key: string, bytes: Uint8Array): Promise<void> {
    return this.inner.put(key, whole(bytes));
  }
  delete(key: string): Promise<void> {
    return this.inner.delete(key);
  }
  exists(key: string): Promise<boolean> {
    return this.inner.exists(key);
  }

  async get(key: string): Promise<Uint8Array | null> {
    return (await this.chain(key))?.at(0)?.bytes ?? null;
  }

  /** How a file is kept, as the blob says; null when there is none. */
  async kept(key: string): Promise<HowKept | null> {
    const b = await this.inner.get(key);
    return b && { base: read(b).base, bytes: b.length };
  }

  /** The file, what it is built on, and so on down to a whole one. Null when one of them is missing. */
  private async chain(key: string): Promise<{ key: string; bytes: Uint8Array }[] | null> {
    const diffs: { key: string; diff: () => Uint8Array }[] = [];
    let at = key;
    for (;;) {
      const b = await this.inner.get(at);
      if (!b) return null;
      const r = read(b);
      if (r.base === null) {
        let bytes = r.bytes;
        const out = [{ key: at, bytes }];
        for (const d of diffs.reverse()) out.unshift({ key: d.key, bytes: (bytes = rebuilt(bytes, d.diff())) });
        return out;
      }
      if (diffs.length > 4 * DEEPEST || shelf(r.base) !== shelf(at)) throw new Error("this blob is built on one it can't be built on");
      diffs.push({ key: at, diff: r.diff });
      at = r.base;
    }
  }

  /**
   * How `bytes` are best kept when `like` holds nearly the same: nothing is written yet. `again`: also when the key is
   * taken, for files that were stored whole before.
   */
  async prepare(key: string, bytes: Uint8Array, like?: string, again = false): Promise<Prepared> {
    if (!again) {
      const there = await this.kept(key);
      if (there) return { key, ...there, data: null };
    }
    const data = whole(bytes);
    const asIs: Prepared = { key, base: null, bytes: data.length, data };
    if (!like || shelf(like) !== shelf(key)) return asIs;
    const chain = await this.chain(like);
    // (A file that `like` is built on can't be built on it in turn.)
    if (!chain || chain.some((c) => c.key === key)) return asIs;
    let best: { on: string; diff: Uint8Array } | null = null;
    // The whole one first: nothing else has to be read then. What is new in between is worth a step more.
    const root = chain.at(-1)!;
    for (const c of chain.length > 1 ? [root, chain[0]!] : [root]) {
      if (c !== root && (chain.length > DEEPEST || (best && best.diff.length <= SMALL))) break;
      // Reading a large file for a small one takes longer than it saves.
      if (c === root && root.bytes.length > 4 * bytes.length + 1_000_000) return asIs;
      const diff = difference(c.bytes, bytes, best ? best.diff.length / 2 : bytes.length / 2);
      if (diff) best = { on: c.key, diff };
    }
    if (!best) return asIs;
    const packed = onto(best.on, best.diff);
    if (packed.length > bytes.length / 2) return asIs;
    // Read once as it will be read later, before anybody relies on it.
    const basis = chain.find((c) => c.key === best.on)!.bytes;
    const back = read(packed);
    if (back.base !== best.on || !sameBytes(rebuilt(basis, back.diff()), bytes)) return asIs;
    return { key, base: best.on, bytes: packed.length, data: packed };
  }

  async store(p: Prepared): Promise<void> {
    if (p.data) await this.inner.put(p.key, p.data);
  }
}
