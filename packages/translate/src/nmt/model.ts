/** A model as it is downloaded: network and vocabularies, packed; and what it says to a sentence. */
import { decompress } from "fzstd";
import { END, Network, type Guard } from "./network.ts";
import { Vocabulary } from "./pieces.ts";

/** A downloaded file and its size unpacked. */
export interface Packed {
  data: Uint8Array;
  size: number;
}
export interface ModelFiles {
  network: Packed;
  source: Packed;
  /** Missing: both languages share one vocabulary. */
  target?: Packed;
}
export interface Sentence {
  text: string;
  /** Mean logarithm of the probability of its pieces. */
  sure: number;
  /** False: it went on and on and was cut off. */
  ended: boolean;
}

/** Zstandard as in Mozilla's downloads, or gzip as on the mirror. */
async function unpack({ data, size }: Packed): Promise<(into: Uint8Array) => void> {
  if (data[0] === 0x28 && data[1] === 0xb5) return (into) => void decompress(data, into);
  if (data[0] !== 0x1f || data[1] !== 0x8b) throw new Error("a packing nobody knows");
  const plain = new Uint8Array(await new Response(new Blob([data as Uint8Array<ArrayBuffer>]).stream().pipeThrough(new DecompressionStream("gzip"))).arrayBuffer());
  if (plain.length !== size) throw new Error("the file is cut off");
  return (into) => into.set(plain);
}
async function vocabulary(file: Packed): Promise<Vocabulary> {
  const bytes = new Uint8Array(file.size);
  (await unpack(file))(bytes);
  return new Vocabulary(bytes);
}

const EAST = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;
/** Longer sentences than those it has learned from come out worse: they are cut before. */
export const LONGEST = 110;

export class Model {
  private readonly network: Network;
  private readonly source: Vocabulary;
  private readonly target: Vocabulary;

  private constructor(network: Network, source: Vocabulary, target: Vocabulary) {
    this.network = network;
    this.source = source;
    this.target = target;
  }

  /** `west`: it writes a language without Chinese, Japanese or Korean letters. */
  static async load(files: ModelFiles, west: boolean): Promise<Model> {
    const source = await vocabulary(files.source);
    const target = files.target ? await vocabulary(files.target) : source;
    const network = new Network(files.network.size, await unpack(files.network));
    if (network.vocabulary < target.size) throw new Error("network and vocabulary don't belong together");
    network.allow([END, ...target.writable.filter((id) => id !== END && !(west && EAST.test(target.text(id))))]);
    return new Model(network, source, target);
  }

  /** Memory in bytes. */
  get size(): number {
    return this.network.size;
  }
  /** In pieces, which is what counts for the network. */
  length(text: string): number {
    return this.source.encode(text).length;
  }
  /** `text` is clean: NFKC, one line. */
  say(text: string, guard?: (piece: (id: number) => string) => Guard): Sentence {
    const ids = [...this.source.encode(text), END];
    const piece = (id: number): string => (id === END ? "" : this.target.text(id));
    const r = this.network.translate(ids, 2 * ids.length + 10, guard?.(piece));
    return { text: this.target.decode(r.ids), sure: r.sure, ended: r.ended };
  }
}
