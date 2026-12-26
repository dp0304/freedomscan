/** onnxruntime-node backend for tests, benches and scripts. */
import path from "node:path";
import { createOcrEngine, type OcrEngine } from "./engine.ts";
import { MODELS } from "./models.ts";
import { argmaxLastAxis } from "./recognize.ts";
import { sessionRuntime } from "./runtime.ts";
import { SCRIPT_READERS, type ScriptId } from "./scripts/models.ts";
import type { ModelSession, OcrRuntime } from "./types.ts";

export async function loadNodeSession(file: string, threads = 4): Promise<ModelSession> {
  const ort = await import("onnxruntime-node");
  const session = await ort.InferenceSession.create(file, { intraOpNumThreads: threads, graphOptimizationLevel: "all", logSeverityLevel: 3 });
  const input = session.inputNames[0]!;
  const output = session.outputNames[0]!;
  const run: ModelSession["run"] = async (t) => {
    const res = await session.run({ [input]: new ort.Tensor("float32", t.data, t.dims) });
    const o = res[output]!;
    return { data: o.data as Float32Array, dims: o.dims as number[] };
  };
  return { run, runArgmax: async (t) => argmaxLastAxis(await run(t)), dispose: () => session.release() };
}

/** Runtime from a folder filled by `scripts/fetch-models.ts`. */
export async function createNodeRuntime(dir: string, threads = 4): Promise<OcrRuntime> {
  const f = MODELS.files;
  const [detector, recognizer] = await Promise.all([loadNodeSession(path.join(dir, f.detector.name), threads), loadNodeSession(path.join(dir, f.recognizer.name), threads)]);
  const scripts = new Map<ScriptId, Promise<ModelSession>>();
  const script = (id: ScriptId): Promise<ModelSession> => {
    if (!scripts.has(id)) scripts.set(id, loadNodeSession(path.join(dir, "scripts", SCRIPT_READERS[id].net.name), threads));
    return scripts.get(id)!;
  };
  return sessionRuntime({ detector, recognizer, script });
}

export async function createNodeOcr(dir: string, threads = 4): Promise<OcrEngine> {
  return createOcrEngine({ runtime: await createNodeRuntime(dir, threads) });
}
