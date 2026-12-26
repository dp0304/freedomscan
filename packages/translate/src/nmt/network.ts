/**
 * The network: a transformer that reads the sentence and a simple recurrent decoder (SSRU) with attention
 * that writes it, one sentence at a time. The weights stay where the file was read to; next to them is only
 * room for the numbers of one sentence.
 */
import { readModelFile, type ModelFile, type Tensor } from "./file.ts";
import { makeKernels, PAGE, type Kernels } from "./wasm.ts";

/** Weights as they lie in the file, with the factors their bytes and those of the input were made with. */
interface Matrix {
  at: number;
  inputs: number;
  outputs: number;
  /** Bytes per unit of the input. */
  input: number;
  scale: number;
}
interface Attention {
  q: Matrix;
  k: Matrix;
  v: Matrix;
  o: Matrix;
  bias: { q: number; k: number; v: number; o: number };
  norm: { scale: number; bias: number };
}
interface Feed {
  one: Matrix;
  two: Matrix;
  bias: [number, number];
  norm: { scale: number; bias: number };
}
interface Recurrent {
  x: Matrix;
  f: Matrix;
  bias: number;
  norm: { scale: number; bias: number };
}

/** End of a sentence: the same in all of these vocabularies. */
export const END = 0;

export interface Decoded {
  ids: number[];
  /** Mean logarithm of the probability of a written piece: near 0 is sure. */
  sure: number;
  /** False when it had to be stopped. */
  ended: boolean;
}

/** Has a say in what is written: see `../text/guard.ts`. */
export interface Guard {
  may(id: number): boolean;
  wrote(id: number): void;
}

export class Network {
  private readonly memory: WebAssembly.Memory;
  private readonly k: Kernels;
  private readonly file: ModelFile;
  readonly dim: number;
  private readonly heads: number;
  private readonly ffn: number;
  private readonly encoder: { self: Attention; feed: Feed }[] = [];
  private readonly decoder: { rnn: Recurrent; context: Attention; feed: Feed }[] = [];
  /** Tables of the pieces: read and written ones may share one. */
  private readonly source: { at: number; unit: number };
  private readonly target: { at: number; unit: number; input: number; bias: number; size: number };
  /** What may be written: addresses and biases of the pieces lie in memory. */
  private words: { ids: Uint32Array; addresses: number; biases: number };
  private free: number;
  private zeros = 0;

  /** `fill` puts the file into the memory of the network. */
  constructor(bytes: number, fill: (into: Uint8Array<ArrayBuffer>) => void) {
    this.memory = new WebAssembly.Memory({ initial: Math.ceil(bytes / PAGE) + 16 });
    fill(new Uint8Array(this.memory.buffer, 0, bytes));
    this.k = makeKernels(this.memory);
    this.file = readModelFile(new Uint8Array(this.memory.buffer, 0, bytes));
    const setting = (k: string): string => this.file.setting(k) ?? "";
    if (setting("type") !== "transformer" || setting("transformer-decoder-autoreg") !== "rnn" || setting("dec-cell") !== "ssru" || setting("transformer-preprocess") !== "" || setting("transformer-postprocess") !== "dan") throw new Error("a network of another kind");
    this.dim = Number(setting("dim-emb"));
    this.heads = Number(setting("transformer-heads"));
    this.ffn = Number(setting("transformer-dim-ffn"));
    if (this.dim % 64 || (this.dim / this.heads) % 16) throw new Error("a network of another size");
    this.free = Math.ceil(bytes / 64) * 64;
    this.words = { ids: new Uint32Array(), addresses: this.free, biases: this.free };

    const name = (side: string): string => (this.file.tensors.has(`${side}_Wemb`) ? `${side}_Wemb` : "Wemb");
    const table = (n: string) => ({ at: this.tensor(n).at, unit: 1 / this.behind(n), size: this.tensor(n).shape[0]! });
    this.source = table(name("encoder"));
    const written = name("decoder");
    // This factor was packed like a table of one number: a byte and, behind it, bytes per unit.
    const factor = this.tensor(`${written}_QuantMultA`).at;
    this.target = { ...table(written), input: new Int8Array(this.memory.buffer)[factor]! / this.float(factor + 1), bias: this.tensor("decoder_ff_logit_out_b").at };
    for (let l = 1; l <= Number(setting("enc-depth")); l++) this.encoder.push({ self: this.attention(`encoder_l${l}_self`), feed: this.feed(`encoder_l${l}_ffn`) });
    for (let l = 1; l <= Number(setting("dec-depth")); l++) {
      const p = `decoder_l${l}_rnn`;
      this.decoder.push({ rnn: { x: this.matrix(`${p}_W`), f: this.matrix(`${p}_Wf`), bias: this.tensor(`${p}_bf`).at, norm: this.norm(`${p}_ffn`) }, context: this.attention(`decoder_l${l}_context`), feed: this.feed(`decoder_l${l}_ffn`) });
    }
  }

  /** Pieces it can write. */
  get vocabulary(): number {
    return this.target.size;
  }
  /** Only these from now on, in ascending order. */
  allow(list: readonly number[]): void {
    // Four at a time; a piece that comes twice changes nothing.
    const ids = Uint32Array.from({ length: (list.length + 3) & ~3 }, (_, i) => list[Math.min(i, list.length - 1)]!);
    const n = ids.length;
    const { addresses } = this.words;
    const biases = addresses + 4 * n;
    this.free = Math.ceil((biases + 4 * n) / 64) * 64;
    this.reserve(this.free);
    const list32 = new Uint32Array(this.memory.buffer, addresses, n);
    const all = new Float32Array(this.memory.buffer);
    for (let i = 0; i < n; i++) {
      list32[i] = this.target.at + ids[i]! * this.dim;
      all[(biases >> 2) + i] = all[(this.target.bias >> 2) + ids[i]!]!;
    }
    this.words = { ids, addresses, biases };
  }
  private reserve(end: number): void {
    const more = end - this.memory.buffer.byteLength;
    if (more > 0) this.memory.grow(Math.ceil(more / PAGE));
  }
  /** Room taken, in bytes. */
  get size(): number {
    return this.memory.buffer.byteLength;
  }

  // Reading the file ---------------------------------------------------------------------------------
  private tensor(name: string): Tensor {
    const t = this.file.tensors.get(name);
    if (!t) throw new Error(`the model has no ${name}`);
    return t;
  }
  private float(at: number): number {
    return new DataView(this.memory.buffer).getFloat32(at, true);
  }
  /** Bytes per unit: stands behind the bytes of a matrix. */
  private behind(name: string): number {
    const t = this.tensor(name);
    return this.float(t.at + t.shape[0]! * t.shape[1]!);
  }
  private matrix(name: string): Matrix {
    const t = this.tensor(name);
    const input = this.float(this.tensor(`${name}_QuantMultA`).at);
    return { at: t.at, inputs: t.shape[0]!, outputs: t.shape[1]!, input, scale: 1 / (input * this.behind(name)) };
  }
  private norm(prefix: string): { scale: number; bias: number } {
    return { scale: this.tensor(`${prefix}_ln_scale`).at, bias: this.tensor(`${prefix}_ln_bias`).at };
  }
  private attention(p: string): Attention {
    const at = (n: string): number => this.tensor(`${p}_${n}`).at;
    return { q: this.matrix(`${p}_Wq`), k: this.matrix(`${p}_Wk`), v: this.matrix(`${p}_Wv`), o: this.matrix(`${p}_Wo`), bias: { q: at("bq"), k: at("bk"), v: at("bv"), o: at("bo") }, norm: this.norm(`${p}_Wo`) };
  }
  private feed(p: string): Feed {
    return { one: this.matrix(`${p}_W1`), two: this.matrix(`${p}_W2`), bias: [this.tensor(`${p}_b1`).at, this.tensor(`${p}_b2`).at], norm: this.norm(`${p}_ffn`) };
  }

  // One sentence -------------------------------------------------------------------------------------
  /** `ids`: pieces of the sentence, the last is END. Writes at most `most`. */
  translate(ids: readonly number[], most: number, guard?: Guard): Decoded {
    if (this.words.ids.length === 0) this.allow(Array.from({ length: this.vocabulary }, (_, i) => i));
    const { dim, k } = this;
    const S = ids.length;
    const row = 4 * dim;
    const padded = (S + 3) & ~3;
    // Room for this sentence.
    let end = this.free;
    const room = (bytes: number): number => {
      const at = end;
      end += Math.ceil(bytes / 64) * 64;
      return at;
    };
    const wide = Math.max(dim, this.ffn);
    const quantized = room(S * wide);
    const [x, q, key, val, heard] = [room(S * row), room(S * row), room(S * row), room(S * row), room(S * row)];
    const inner = room(S * 4 * this.ffn);
    const weights = room(4 * padded);
    this.zeros = room(4 * wide);
    const context = this.decoder.map(() => ({ k: room(S * row), v: room(S * row), cell: room(row) }));
    const y = room(row);
    const { ids: allowed, addresses, biases } = this.words;
    const n = allowed.length;
    const scores = room(4 * n);
    this.reserve(end);
    const { buffer } = this.memory;
    const f32 = new Float32Array(buffer);
    const i8 = new Int8Array(buffer);
    f32.fill(0, this.zeros >> 2, (this.zeros >> 2) + wide);

    const times = (m: Matrix, from: number, bias: number, to: number, rows: number): void => {
      k.quantize(from, quantized, rows * m.inputs, m.input);
      k.affine(quantized, m.at, bias, to, rows, m.inputs, m.outputs, m.scale);
    };
    const attend = (a: Attention, from: number, rows: number, keys: number, values: number, count: number): void => {
      times(a.q, from, a.bias.q, q, rows);
      k.attend(q, keys, values, heard, rows, count, this.heads, dim / this.heads, weights);
      times(a.o, heard, a.bias.o, q, rows);
      k.addNorm(from, q, a.norm.scale, a.norm.bias, rows, dim);
    };
    const feed = (l: Feed, at: number, rows: number): void => {
      times(l.one, at, l.bias[0], inner, rows);
      k.relu(inner, rows * this.ffn);
      times(l.two, inner, l.bias[1], q, rows);
      k.addNorm(at, q, l.norm.scale, l.norm.bias, rows, dim);
    };

    // Read
    ids.forEach((id, i) => this.embed(f32, i8, x + i * row, this.source, id, i));
    for (const l of this.encoder) {
      times(l.self.k, x, l.self.bias.k, key, S);
      times(l.self.v, x, l.self.bias.v, val, S);
      attend(l.self, x, S, key, val, S);
      feed(l.feed, x, S);
    }
    this.decoder.forEach((l, i) => {
      times(l.context.k, x, l.context.bias.k, context[i]!.k, S);
      times(l.context.v, x, l.context.bias.v, context[i]!.v, S);
      f32.fill(0, context[i]!.cell >> 2, (context[i]!.cell >> 2) + dim);
    });

    // Write
    const out: number[] = [];
    const first = scores >> 2;
    let sure = 0;
    for (let t = 0, before = -1; t < most; t++) {
      this.embed(f32, i8, y, this.target, before, t);
      this.decoder.forEach((l, i) => {
        times(l.rnn.x, y, this.zeros, key, 1);
        times(l.rnn.f, y, l.rnn.bias, val, 1);
        k.ssru(context[i]!.cell, val, key, dim);
        k.addNorm(y, key, l.rnn.norm.scale, l.rnn.norm.bias, 1, dim);
        attend(l.context, y, 1, context[i]!.k, context[i]!.v, S);
        feed(l.feed, y, 1);
      });
      k.quantize(y, quantized, dim, this.target.input);
      k.affineOf(quantized, addresses, biases, scores, 1, dim, n, this.target.unit / this.target.input);
      let top = -1;
      let score = -Infinity;
      let best = -Infinity;
      for (let i = 0; i < n; i++) {
        const v = f32[first + i]!;
        if (v > best) best = v;
        // The guard is only asked about what would win.
        if (v > score && (!guard || guard.may(allowed[i]!))) (score = v), (top = i);
      }
      if (top < 0) return { ids: out, sure: -Infinity, ended: false };
      let sum = 0;
      for (let i = 0; i < n; i++) if (f32[first + i]! > best - 12) sum += Math.exp(f32[first + i]! - score);
      sure -= Math.log(sum);
      before = allowed[top]!;
      if (before === END) return { ids: out, sure: sure / (t + 1), ended: true };
      guard?.wrote(before);
      out.push(before);
    }
    return { ids: out, sure: sure / most, ended: false };
  }

  /** A piece and its place in the sentence as numbers; id −1 is the start. */
  private embed(f32: Float32Array, i8: Int8Array, to: number, table: { at: number; unit: number }, id: number, position: number): void {
    const { dim } = this;
    const at = to >> 2;
    const from = table.at + id * dim;
    const unit = table.unit * Math.sqrt(dim);
    const half = dim / 2;
    const step = Math.log(10000) / (half - 1);
    for (let i = 0; i < half; i++) {
      const v = position * Math.exp(-i * step);
      f32[at + i] = Math.sin(v) + (id < 0 ? 0 : i8[from + i]! * unit);
      f32[at + half + i] = Math.cos(v) + (id < 0 ? 0 : i8[from + half + i]! * unit);
    }
  }
}
