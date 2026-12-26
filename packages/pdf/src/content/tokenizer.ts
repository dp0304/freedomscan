/**
 * A small PDF content-stream parser: operands + operators (ISO 32000-1 §7.8.2, §8.9.7 inline images).
 * Tolerant: unknown bytes are skipped rather than throwing, because content of foreign PDFs is messy.
 */

export interface PdfNameToken {
  readonly kind: "name";
  readonly name: string;
}
export interface PdfStringToken {
  readonly kind: "string";
  readonly bytes: Uint8Array;
  readonly hex: boolean;
}
export type Operand =
  | number
  | boolean
  | null
  | PdfNameToken
  | PdfStringToken
  | Operand[]
  | { readonly kind: "dict"; readonly entries: Map<string, Operand> };

export interface ContentOp {
  op: string;
  args: Operand[];
  /** For `BI`: byte range of the inline image data within the parsed buffer. */
  inlineData?: { start: number; end: number };
}

const WS = new Set([0x00, 0x09, 0x0a, 0x0c, 0x0d, 0x20]);
const DELIM = new Set([0x28, 0x29, 0x3c, 0x3e, 0x5b, 0x5d, 0x7b, 0x7d, 0x2f, 0x25]);

const isRegular = (c: number | undefined): boolean => c !== undefined && !WS.has(c) && !DELIM.has(c);

export function isName(o: Operand | undefined, name?: string): o is PdfNameToken {
  return typeof o === "object" && o !== null && !Array.isArray(o) && o.kind === "name" && (name === undefined || o.name === name);
}

export function isStringToken(o: Operand | undefined): o is PdfStringToken {
  return typeof o === "object" && o !== null && !Array.isArray(o) && o.kind === "string";
}

class Lexer {
  pos = 0;
  readonly b: Uint8Array;
  constructor(b: Uint8Array) {
    this.b = b;
  }

  skipWs(): void {
    const b = this.b;
    while (this.pos < b.length) {
      const c = b[this.pos]!;
      if (WS.has(c)) this.pos++;
      else if (c === 0x25) {
        while (this.pos < b.length && b[this.pos] !== 0x0a && b[this.pos] !== 0x0d) this.pos++;
      } else break;
    }
  }

  /** Next token; operators come back as `{ op }`. Returns undefined at EOF. */
  next(): Operand | { op: string } | { close: "]" | ">>" } | undefined {
    this.skipWs();
    const b = this.b;
    if (this.pos >= b.length) return undefined;
    const c = b[this.pos]!;
    if (c === 0x2f) return this.name();
    if (c === 0x28) return this.literalString();
    if (c === 0x3c) {
      if (b[this.pos + 1] === 0x3c) {
        this.pos += 2;
        return this.dict();
      }
      return this.hexString();
    }
    if (c === 0x3e) {
      this.pos += b[this.pos + 1] === 0x3e ? 2 : 1;
      return { close: ">>" };
    }
    if (c === 0x5b) {
      this.pos++;
      return this.array();
    }
    if (c === 0x5d) {
      this.pos++;
      return { close: "]" };
    }
    if (c === 0x7b || c === 0x7d || c === 0x29) {
      this.pos++;
      return this.next();
    }
    // number or keyword
    const start = this.pos;
    while (this.pos < b.length && isRegular(b[this.pos])) this.pos++;
    let word = "";
    for (let i = start; i < this.pos; i++) word += String.fromCharCode(b[i]!);
    if (/^[+-]?(\d+\.?\d*|\.\d+)$/.test(word)) return Number(word);
    if (/^[+-]?\d*\.?\d*[eE]?[+-]?\d*$/.test(word) && !Number.isNaN(Number(word)) && word !== "") return Number(word);
    if (word === "true") return true;
    if (word === "false") return false;
    if (word === "null") return null;
    return { op: word };
  }

  private name(): PdfNameToken {
    const b = this.b;
    this.pos++;
    let s = "";
    while (this.pos < b.length && isRegular(b[this.pos])) {
      const c = b[this.pos]!;
      if (c === 0x23 && this.pos + 2 < b.length) {
        const h = parseInt(String.fromCharCode(b[this.pos + 1]!, b[this.pos + 2]!), 16);
        if (!Number.isNaN(h)) {
          s += String.fromCharCode(h);
          this.pos += 3;
          continue;
        }
      }
      s += String.fromCharCode(c);
      this.pos++;
    }
    return { kind: "name", name: s };
  }

  private literalString(): PdfStringToken {
    const b = this.b;
    this.pos++;
    const out: number[] = [];
    let depth = 1;
    while (this.pos < b.length) {
      const c = b[this.pos++]!;
      if (c === 0x5c) {
        const n = b[this.pos++];
        if (n === undefined) break;
        switch (n) {
          case 0x6e: out.push(0x0a); break;
          case 0x72: out.push(0x0d); break;
          case 0x74: out.push(0x09); break;
          case 0x62: out.push(0x08); break;
          case 0x66: out.push(0x0c); break;
          case 0x0d:
            if (b[this.pos] === 0x0a) this.pos++;
            break;
          case 0x0a:
            break;
          default:
            if (n >= 0x30 && n <= 0x37) {
              let v = n - 0x30;
              for (let k = 0; k < 2 && b[this.pos]! >= 0x30 && b[this.pos]! <= 0x37; k++) v = v * 8 + (b[this.pos++]! - 0x30);
              out.push(v & 0xff);
            } else out.push(n);
        }
        continue;
      }
      if (c === 0x28) depth++;
      else if (c === 0x29) {
        depth--;
        if (depth === 0) break;
      }
      out.push(c);
    }
    return { kind: "string", bytes: Uint8Array.from(out), hex: false };
  }

  private hexString(): PdfStringToken {
    const b = this.b;
    this.pos++;
    const digits: number[] = [];
    while (this.pos < b.length && b[this.pos] !== 0x3e) {
      const c = b[this.pos++]!;
      const v = c >= 0x30 && c <= 0x39 ? c - 0x30 : c >= 0x41 && c <= 0x46 ? c - 55 : c >= 0x61 && c <= 0x66 ? c - 87 : -1;
      if (v >= 0) digits.push(v);
    }
    this.pos++;
    if (digits.length % 2) digits.push(0);
    const out = new Uint8Array(digits.length / 2);
    for (let i = 0; i < out.length; i++) out[i] = (digits[i * 2]! << 4) | digits[i * 2 + 1]!;
    return { kind: "string", bytes: out, hex: true };
  }

  private array(): Operand[] {
    const out: Operand[] = [];
    for (;;) {
      const t = this.next();
      if (t === undefined) return out;
      if (typeof t === "object" && t !== null && !Array.isArray(t)) {
        if ("close" in t) {
          if (t.close === "]") return out;
          continue;
        }
        if ("op" in t) continue; // stray keyword inside array: ignore
      }
      out.push(t as Operand);
    }
  }

  dict(): { kind: "dict"; entries: Map<string, Operand> } {
    const entries = new Map<string, Operand>();
    let key: string | null = null;
    for (;;) {
      const t = this.next();
      if (t === undefined) break;
      if (typeof t === "object" && t !== null && !Array.isArray(t)) {
        if ("close" in t) {
          if (t.close === ">>") break;
          continue;
        }
        if ("op" in t) {
          if (key !== null) {
            entries.set(key, { kind: "name", name: t.op });
            key = null;
          }
          continue;
        }
      }
      if (key === null) {
        if (isName(t as Operand)) key = (t as PdfNameToken).name;
      } else {
        entries.set(key, t as Operand);
        key = null;
      }
    }
    return { kind: "dict", entries };
  }
}

/** Parse a decoded content stream into operations. */
export function parseContentStream(bytes: Uint8Array): ContentOp[] {
  const lx = new Lexer(bytes);
  const ops: ContentOp[] = [];
  let args: Operand[] = [];
  for (;;) {
    const t = lx.next();
    if (t === undefined) break;
    if (typeof t === "object" && t !== null && !Array.isArray(t) && "op" in t) {
      if (t.op === "BI") {
        // Inline image: key/value pairs until ID, then binary data until EI.
        const entries = new Map<string, Operand>();
        let key: string | null = null;
        for (;;) {
          const k = lx.next();
          if (k === undefined) break;
          if (typeof k === "object" && k !== null && !Array.isArray(k) && "op" in k) {
            if (k.op === "ID") break;
            if (key !== null) {
              entries.set(key, { kind: "name", name: k.op });
              key = null;
            }
            continue;
          }
          if (typeof k === "object" && k !== null && !Array.isArray(k) && "close" in k) continue;
          if (key === null && isName(k as Operand)) key = (k as PdfNameToken).name;
          else if (key !== null) {
            entries.set(key, k as Operand);
            key = null;
          }
        }
        const start = lx.pos + 1; // single whitespace after ID
        let end = start;
        const b = bytes;
        while (end < b.length - 1) {
          if (
            b[end] === 0x45 &&
            b[end + 1] === 0x49 &&
            (end === 0 || WS.has(b[end - 1]!)) &&
            (end + 2 >= b.length || WS.has(b[end + 2]!) || DELIM.has(b[end + 2]!))
          ) {
            break;
          }
          end++;
        }
        lx.pos = Math.min(b.length, end + 2);
        ops.push({ op: "BI", args: [{ kind: "dict", entries }], inlineData: { start, end: Math.max(start, end - 1) } });
        args = [];
        continue;
      }
      ops.push({ op: t.op, args });
      args = [];
      continue;
    }
    if (typeof t === "object" && t !== null && !Array.isArray(t) && "close" in t) continue;
    args.push(t as Operand);
  }
  return ops;
}
