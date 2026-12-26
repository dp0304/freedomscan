/**
 * Writes small ONNX networks: steps between two networks (thresholds, blurs, blending) that a phone's
 * runtime does many times faster than JavaScript, without a file to ship. Only what `graphs.ts` needs.
 * Field numbers are those of onnx.proto.
 */
type Type = "float32" | "uint8" | "int8" | "int64" | "bool";
const TYPES: Record<Type, number> = { float32: 1, uint8: 2, int8: 3, int64: 7, bool: 9 };

/** Whole numbers are written as integers; `{ float }` marks the few attributes that are not. */
type Attribute = number | string | readonly number[] | { float: number };

class Message {
  private readonly parts: number[] = [];

  private varint(v: number | bigint): void {
    let n = BigInt.asUintN(64, BigInt(v));
    while (n > 127n) {
      this.parts.push(Number(n & 127n) | 128);
      n >>= 7n;
    }
    this.parts.push(Number(n));
  }
  int(field: number, v: number | bigint): this {
    this.varint(field << 3);
    this.varint(v);
    return this;
  }
  float(field: number, v: number): this {
    this.varint((field << 3) | 5);
    this.parts.push(...new Uint8Array(new Float32Array([v]).buffer));
    return this;
  }
  bytes(field: number, v: Uint8Array | readonly number[]): this {
    this.varint((field << 3) | 2);
    this.varint(v.length);
    for (const b of v) this.parts.push(b);
    return this;
  }
  /** ASCII only. */
  text(field: number, v: string): this {
    return this.bytes(field, Array.from(v, (c) => c.charCodeAt(0)));
  }
  message(field: number, m: Message): this {
    return this.bytes(field, m.parts);
  }
  done(): Uint8Array<ArrayBuffer> {
    return Uint8Array.from(this.parts);
  }
}

export class Graph {
  private readonly nodes: Message[] = [];
  private readonly constants: Message[] = [];
  private readonly inputs: Message[] = [];
  private readonly outputs: Message[] = [];
  private count = 0;
  private readonly name: string;

  constructor(name: string) {
    this.name = name;
  }

  /** Sizes given as text can be anything. */
  input(name: string, type: Type, dims: readonly (number | string)[]): string {
    this.inputs.push(port(name, type, dims));
    return name;
  }
  /** Gives a value its name for the outside. */
  output(name: string, value: string, type: Type, dims: readonly (number | string)[]): void {
    this.add("Identity", [value], [name], {});
    this.outputs.push(port(name, type, dims));
  }

  float(...values: number[]): string {
    return this.constant("float32", new Uint8Array(new Float32Array(values).buffer), values.length);
  }
  ints(...values: number[]): string {
    return this.constant("int64", new Uint8Array(BigInt64Array.from(values, (v) => BigInt(v)).buffer), values.length);
  }
  planes(dims: number[], values: number[]): string {
    return this.constant("float32", new Uint8Array(new Float32Array(values).buffer), ...dims);
  }
  /** One number without a dimension. */
  scalar(type: "float32" | "uint8", value: number): string {
    return this.constant(type, type === "uint8" ? Uint8Array.of(value) : new Uint8Array(new Float32Array([value]).buffer));
  }
  /** Zero points of 8-bit weights, one for each plane. */
  zeros(length: number): string {
    return this.constant("int8", new Uint8Array(length), length);
  }
  private constant(type: Type, raw: Uint8Array, ...dims: number[]): string {
    const name = `c${++this.count}`;
    const m = new Message();
    for (const d of dims) m.int(1, d);
    this.constants.push(m.int(2, TYPES[type]).text(8, name).bytes(9, raw));
    return name;
  }
  /** Weights that stay where they are: in a file next to the one that this graph is saved to. */
  stored(file: string, { dims, offset, length }: Place): string {
    const name = `c${++this.count}`;
    const m = new Message();
    for (const d of dims) m.int(1, d);
    m.int(2, TYPES.float32).text(8, name);
    for (const [key, value] of Object.entries({ location: file, offset: `${offset}`, length: `${length}` })) m.message(13, new Message().text(1, key).text(2, value));
    this.constants.push(m.int(14, 1));
    return name;
  }

  /** One layer; returns the name of what it makes. Inputs that are left out are "". */
  node(op: string, inputs: readonly string[], attributes: Record<string, Attribute> = {}): string {
    const name = `v${++this.count}`;
    this.add(op, inputs, [name], attributes);
    return name;
  }
  private add(op: string, inputs: readonly string[], outputs: readonly string[], attributes: Record<string, Attribute>): void {
    const m = new Message();
    for (const i of inputs) m.text(1, i);
    for (const o of outputs) m.text(2, o);
    m.text(3, outputs[0] as string).text(4, op);
    for (const [name, v] of Object.entries(attributes)) {
      const a = new Message().text(1, name);
      if (typeof v === "number") a.int(3, v).int(20, 2);
      else if (typeof v === "string") a.text(4, v).int(20, 3);
      else if ("float" in v) a.float(2, v.float).int(20, 1);
      else {
        for (const n of v) a.int(8, n);
        a.int(20, 7);
      }
      m.message(5, a);
    }
    this.nodes.push(m);
  }

  // Shorthand -----------------------------------------------------------------

  add2 = (a: string, b: string): string => this.node("Add", [a, b]);
  sub = (a: string, b: string): string => this.node("Sub", [a, b]);
  mul = (a: string, b: string): string => this.node("Mul", [a, b]);
  div = (a: string, b: string): string => this.node("Div", [a, b]);
  /** Cut off below 0 and above 1. */
  unit = (a: string): string => this.node("Clip", [a, this.float(0), this.float(1)]);
  asFloat = (a: string): string => this.node("Cast", [a], { to: TYPES.float32 });
  /** Last two sizes of a value. */
  sizeOf = (a: string): string => this.node("Slice", [this.node("Shape", [a]), this.ints(2), this.ints(4)]);
  resize(a: string, size: string, mode: "nearest" | "linear" | "cubic", planes: number, attributes: Record<string, Attribute> = {}): string {
    const sizes = this.node("Concat", [this.ints(1, planes), size], { axis: 0 });
    return this.node("Resize", [a, "", "", sizes], { mode, ...(mode === "cubic" ? { cubic_coeff_a: { float: -0.5 } } : {}), ...(mode === "nearest" ? { nearest_mode: "floor" } : {}), ...attributes });
  }

  /** The file. */
  bytes(): Uint8Array<ArrayBuffer> {
    const graph = new Message();
    for (const n of this.nodes) graph.message(1, n);
    graph.text(2, this.name);
    for (const c of this.constants) graph.message(5, c);
    for (const i of this.inputs) graph.message(11, i);
    for (const o of this.outputs) graph.message(12, o);
    return new Message().int(1, 9).text(2, "freedomscan").message(7, graph).message(8, new Message().int(2, 18)).done();
  }
}

/** Where the weights of a network lie in its file. */
export interface Place {
  dims: number[];
  offset: number;
  length: number;
}

/** All weights of an ONNX file that are written as plain bytes, by name. */
export function placesIn(file: Uint8Array): Map<string, Place> {
  const found = new Map<string, Place>();
  let at = 0;
  const varint = (): number => {
    let [v, unit] = [0, 1];
    for (;;) {
      const b = file[at++] as number;
      v += (b & 127) * unit;
      if (b < 128) return v;
      unit *= 128;
    }
  };
  /** Calls back with every field up to `end`; a field of bytes starts at `at` and is `value` long. */
  const fields = (end: number, each: (field: number, value: number) => void): void => {
    while (at < end) {
      const key = varint();
      const wire = key & 7;
      const value = wire === 0 || wire === 2 ? varint() : wire === 5 ? 4 : 8;
      const next = wire === 0 ? at : at + value;
      each(Math.floor(key / 8), value);
      at = next;
    }
  };
  fields(file.length, (model, length) => {
    if (model !== 7) return;
    fields(at + length, (graph, length) => {
      if (graph !== 5) return;
      const place: Place = { dims: [], offset: 0, length: 0 };
      let name = "";
      fields(at + length, (tensor, value) => {
        if (tensor === 1) place.dims.push(value);
        else if (tensor === 8) name = String.fromCharCode(...file.subarray(at, at + value));
        else if (tensor === 9) [place.offset, place.length] = [at, value];
      });
      if (place.length > 0) found.set(name, place);
    });
  });
  return found;
}

function port(name: string, type: Type, dims: readonly (number | string)[]): Message {
  const shape = new Message();
  for (const d of dims) shape.message(1, typeof d === "number" ? new Message().int(1, d) : new Message().text(2, d));
  return new Message().text(1, name).message(2, new Message().message(1, new Message().int(1, TYPES[type]).message(2, shape)));
}
