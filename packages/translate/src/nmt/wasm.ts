/** The matrix kernels, on a memory of their own per model: dropping the model frees everything. */
import { PLAIN, RELAXED } from "./kernels.ts";

export interface Kernels {
  quantize(x: number, out: number, n: number, scale: number): void;
  /** out[rows × cols] = scale · A · Bᵀ + bias; B lies in the file column after column. */
  affine(a: number, b: number, bias: number, out: number, rows: number, width: number, cols: number, scale: number): void;
  /** The same with the addresses of the columns in a list: only some words may be written. */
  affineOf(a: number, list: number, bias: number, out: number, rows: number, width: number, cols: number, scale: number): void;
  relu(x: number, n: number): void;
  addNorm(x: number, y: number, scale: number, bias: number, rows: number, dim: number): void;
  ssru(c: number, f: number, x: number, n: number): void;
  attend(q: number, k: number, v: number, out: number, rows: number, keys: number, heads: number, head: number, w: number): void;
}

export const PAGE = 65536;
const bytesOf = (base64: string): Uint8Array<ArrayBuffer> => Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));

const start = (module: WebAssembly.Module, memory: WebAssembly.Memory): Kernels => new WebAssembly.Instance(module, { env: { memory } }).exports as unknown as Kernels;

/** The dot product of relaxed SIMD may read one side as unsigned (x86): then it is of no use here. */
function isExact(module: WebAssembly.Module): boolean {
  const memory = new WebAssembly.Memory({ initial: 1 });
  const k = start(module, memory);
  const bytes = new Int8Array(memory.buffer);
  let want = 0;
  for (let i = 0; i < 16; i++) want += (bytes[i] = i % 3 === 0 ? -127 : 90 - 13 * i) * (bytes[64 + i] = i % 2 === 0 ? 127 : -100 + i);
  k.affine(0, 64, 512, 1024, 1, 16, 4, 1);
  return new Float32Array(memory.buffer)[256] === want;
}

let best: { module: WebAssembly.Module; fast: boolean } | null = null;
/** The faster build where the browser has it and it counts right. */
export function kernelModule(): { module: WebAssembly.Module; fast: boolean } {
  if (best) return best;
  const relaxed = bytesOf(RELAXED);
  if (WebAssembly.validate(relaxed)) {
    const module = new WebAssembly.Module(relaxed);
    if (isExact(module)) return (best = { module, fast: true });
  }
  return (best = { module: new WebAssembly.Module(bytesOf(PLAIN)), fast: false });
}

export const makeKernels = (memory: WebAssembly.Memory, module: WebAssembly.Module = kernelModule().module): Kernels => start(module, memory);
