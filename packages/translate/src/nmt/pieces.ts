/** SentencePiece vocabularies (unigram): words into the pieces a network knows, and pieces into words. */
interface Piece {
  text: string;
  score: number;
  type: number;
}
const NORMAL = 1;
const BYTE = 6;

/** The two levels of the protobuf that matter: ModelProto.pieces and SentencePiece. */
function* fields(b: Uint8Array): Generator<[field: number, value: Uint8Array | number]> {
  const view = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let p = 0;
  const varint = (): number => {
    let v = 0;
    for (let m = 1; ; m *= 128) {
      const c = b[p++]!;
      v += (c & 127) * m;
      if (c < 128) return v;
    }
  };
  while (p < b.length) {
    const key = varint();
    const kind = key & 7;
    if (kind === 0) yield [key >>> 3, varint()];
    else if (kind === 5) (p += 4), yield [key >>> 3, view.getFloat32(p - 4, true)];
    else if (kind === 1) p += 8;
    else {
      const n = varint();
      p += n;
      yield [key >>> 3, b.subarray(p - n, p)];
    }
  }
}

const SPACE = "\u2581";

export class Vocabulary {
  private readonly pieces: Piece[] = [];
  private readonly ids = new Map<string, number>();
  private readonly bytes: number[] = [];
  private longest = 1;
  private readonly unknown: number;

  constructor(file: Uint8Array) {
    const text = new TextDecoder();
    let least = 0;
    for (const [field, value] of fields(file)) {
      if (field !== 1 || typeof value === "number") continue;
      const piece: Piece = { text: "", score: 0, type: NORMAL };
      for (const [f, v] of fields(value)) {
        if (f === 1) piece.text = text.decode(v as Uint8Array);
        else if (f === 2) piece.score = v as number;
        else if (f === 3) piece.type = v as number;
      }
      const id = this.pieces.push(piece) - 1;
      if (piece.type === BYTE) this.bytes[parseInt(piece.text.slice(3, 5), 16)] = id;
      if (piece.type !== NORMAL) continue;
      this.ids.set(piece.text, id);
      this.longest = Math.max(this.longest, piece.text.length);
      least = Math.min(least, piece.score);
    }
    if (this.pieces.length < 1000) throw new Error("the vocabulary is cut off");
    // As in SentencePiece: a character nobody knows costs more than any piece.
    this.unknown = least - 10;
  }

  get size(): number {
    return this.pieces.length;
  }
  /** Pieces that are text, those of single bytes among them: what can be written. */
  get writable(): number[] {
    return this.pieces.flatMap((p, id) => (p.type === NORMAL || p.type === BYTE ? [id] : []));
  }

  /** The likeliest pieces. `text` is clean already: NFKC, single spaces, no line breaks. */
  encode(text: string): number[] {
    const s = SPACE + text.trim().replaceAll(" ", SPACE);
    const best = new Float64Array(s.length + 1).fill(-Infinity);
    const from = new Int32Array(s.length + 1);
    const piece = new Int32Array(s.length + 1).fill(-1);
    best[0] = 0;
    for (let i = 0; i < s.length; i++) {
      if (best[i] === -Infinity) continue;
      const wide = s.codePointAt(i)! > 0xffff ? 2 : 1;
      let single = false;
      for (let n = 1; n <= this.longest && i + n <= s.length; n++) {
        const id = this.ids.get(s.slice(i, i + n));
        if (id === undefined) continue;
        if (n === wide) single = true;
        const score = best[i]! + this.pieces[id]!.score;
        if (score > best[i + n]!) (best[i + n] = score), (from[i + n] = i), (piece[i + n] = id);
      }
      const score = best[i]! + this.unknown;
      if (!single && score > best[i + wide]!) (best[i + wide] = score), (from[i + wide] = i), (piece[i + wide] = -1);
    }
    const out: number[] = [];
    const encoder = new TextEncoder();
    for (let i = s.length; i > 0; i = from[i]!) {
      if (piece[i]! >= 0) out.push(piece[i]!);
      else for (const b of encoder.encode(s.slice(from[i]!, i)).reverse()) out.push(this.bytes[b] ?? 1);
    }
    return out.reverse();
  }

  /** What a piece adds to the text; empty for single bytes and marks. */
  text(id: number): string {
    const p = this.pieces[id]!;
    return p.type === NORMAL ? p.text.replaceAll(SPACE, " ") : "";
  }

  decode(ids: readonly number[]): string {
    let text = "";
    let open: number[] = [];
    const close = (): void => {
      if (open.length > 0) text += new TextDecoder().decode(new Uint8Array(open));
      open = [];
    };
    for (const id of ids) {
      const p = this.pieces[id]!;
      if (p.type === BYTE) open.push(parseInt(p.text.slice(3, 5), 16));
      else close(), (text += this.text(id));
    }
    close();
    return text.trim();
  }
}
