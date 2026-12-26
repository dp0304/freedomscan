/** onnxruntime for one worker: a single thread, with the WebAssembly that the page has fetched. */
import * as ort from "onnxruntime-web/wasm";

export { Tensor } from "onnxruntime-web/wasm";
export type Session = ort.InferenceSession;

export function useWasm(wasm: Uint8Array): void {
  ort.env.wasm.numThreads = 1;
  ort.env.wasm.proxy = false;
  ort.env.wasm.wasmBinary = (wasm.byteLength === wasm.buffer.byteLength ? wasm : wasm.slice()).buffer as ArrayBuffer;
  ort.env.logLevel = "error";
}

/** `weights`: files the net refers to, by the names it has for them. */
export const openNet = (net: Uint8Array, weights: { path: string; data: Uint8Array }[] = []): Promise<Session> =>
  ort.InferenceSession.create(net, { executionProviders: ["wasm"], graphOptimizationLevel: "all", enableMemPattern: false, logSeverityLevel: 3, ...(weights.length ? { externalData: weights } : {}) });

export const messageOf = (e: unknown): string => (e instanceof Error ? e.message : String(e));
