/**
 * The runtime for tests, benches and scripts: onnxruntime-node, with pictures from files. It follows
 * the phone's native module closely enough that the same calls give the same pictures.
 */
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { crop, resize, type RgbaImage } from "@freedomscan/imaging";
import { decode as decodePng, encode as encodePng } from "fast-png";
import jpeg from "jpeg-js";
import * as ort from "onnxruntime-node";
import { CLEAR_VERSION, clearGraph } from "./clear.ts";
import { cleanGraph, trimapGraph } from "./graphs.ts";
import { CLEAR, FACES, type NetFile, PORTRAIT } from "./models.ts";
import type { MapResult, NetId, NetJob, NetResult, OutputSpec, PictureInput, PictureSource, PictureView, TensorInput, VisionRuntime } from "./types.ts";

const FILES: Partial<Record<NetId, NetFile>> = { faces: FACES, person: PORTRAIT.person, hair: PORTRAIT.hair };
/** Trained by us and kept in this package. */
const OWN: Partial<Record<NetId, URL>> = { handwriting: new URL("../nets/handwriting.onnx", import.meta.url) };
const GRAPHS: Partial<Record<NetId, () => Uint8Array>> = { trimap: trimapGraph, clean: cleanGraph };

export function readPicture(file: string): RgbaImage {
  const bytes = fs.readFileSync(file.startsWith("file:") ? fileURLToPath(file) : file);
  if (bytes[0] === 0xff) {
    const { width, height, data } = jpeg.decode(bytes, { useTArray: true, maxMemoryUsageInMB: 2048 });
    return { width, height, data: new Uint8ClampedArray(data.buffer, data.byteOffset, data.length) };
  }
  const { width, height, data, channels } = decodePng(bytes);
  const out = new Uint8ClampedArray(width * height * 4).fill(255);
  for (let i = 0; i < width * height; i++) for (let c = 0; c < 3; c++) out[i * 4 + c] = data[i * channels + (channels < 3 ? 0 : c)] as number;
  return { width, height, data: out };
}
export function writePicture(file: string, { width, height, data }: RgbaImage, quality = 92): void {
  const bytes = new Uint8Array(data.buffer, data.byteOffset, data.length);
  fs.writeFileSync(file, file.endsWith(".png") ? encodePng({ width, height, data: bytes, channels: 4 }) : jpeg.encode({ width, height, data: bytes }, quality).data);
}

function pixelsOf(p: PictureSource): RgbaImage {
  if (typeof p === "string") return readPicture(p);
  if (p.data.length === p.width * p.height * 4) return { width: p.width, height: p.height, data: new Uint8ClampedArray(p.data) };
  const data = new Uint8ClampedArray(p.width * p.height * 4).fill(255);
  for (let i = 0; i < p.width * p.height; i++) data[i * 4] = data[i * 4 + 1] = data[i * 4 + 2] = p.data[i] as number;
  return { width: p.width, height: p.height, data };
}

const each = (v: number | readonly number[] | undefined, c: number, other: number): number => (v === undefined ? other : typeof v === "number" ? v : (v[c] as number));

function toTensor(img: RgbaImage, o: PictureInput): ort.Tensor {
  const n = img.width * img.height;
  const planes = o.order === "gray" ? 1 : 3;
  const out = new Float32Array(n * planes);
  for (let c = 0; c < planes; c++) {
    const from = o.order === "bgr" ? 2 - c : c;
    const [mean, std] = [each(o.mean, c, 0), each(o.std, c, 1)];
    for (let i = 0; i < n; i++) out[c * n + i] = ((img.data[i * 4 + from] as number) * (o.scale ?? 1 / 255) - mean) / std;
  }
  return new ort.Tensor("float32", out, [1, planes, img.height, img.width]);
}

const float = (v: number) => Math.min(255, Math.max(0, Math.round(v * 255)));

export interface NodeRuntimeOptions {
  /** Folder filled by `scripts/fetch-models.ts`. */
  models: string;
  /** Where results go; a folder that may be deleted. */
  out: string;
  threads?: number;
  /** Told after every run, in ms. */
  onRun?: (net: NetId, ms: number) => void;
}

export function nodeRuntime({ models, out, threads = 4, onRun }: NodeRuntimeOptions): VisionRuntime {
  const sessions = new Map<NetId, Promise<ort.InferenceSession>>();
  const open = (net: NetId): Promise<ort.InferenceSession> => {
    const known = sessions.get(net);
    if (known) return known;
    const options = { intraOpNumThreads: threads, logSeverityLevel: 3 } as const;
    const own = OWN[net];
    const file = own ? fileURLToPath(own) : net === "clear" ? path.join(models, clearFile(models)) : FILES[net] && path.join(models, FILES[net].name);
    const made = file ? ort.InferenceSession.create(file, options) : ort.InferenceSession.create(Buffer.from((GRAPHS[net] as () => Uint8Array)()), options);
    sessions.set(net, made);
    return made;
  };
  const save = (extension: string): string => {
    fs.mkdirSync(out, { recursive: true });
    return path.join(out, `${randomUUID()}.${extension}`);
  };
  let last: { uri: string; image: RgbaImage } | null = null;
  const load = (p: PictureSource): RgbaImage => {
    if (typeof p !== "string") return pixelsOf(p);
    if (last?.uri !== p) last = { uri: p, image: readPicture(p) };
    return last.image;
  };

  return {
    async run<const O extends Record<string, OutputSpec>>(job: NetJob<O>): Promise<NetResult<O>> {
      const session = await open(job.net);
      const feeds: Record<string, ort.Tensor> = {};
      const views: Record<string, PictureView> = {};
      for (const [name, input] of Object.entries(job.inputs)) {
        if (!("image" in input)) {
          feeds[name] = rawTensor(input);
          continue;
        }
        const image = load(input.image);
        const area = input.crop ?? { x: 0, y: 0, width: image.width, height: image.height };
        const k = input.side ? Math.min(1, input.side / Math.max(area.width, area.height)) : 1;
        const m = input.multiple ?? 32;
        const round = (v: number) => (input.side ? Math.max(1, Math.round((v * k) / m)) * m : v);
        const [w, h] = [input.width ?? round(area.width), input.height ?? round(area.height)];
        views[name] = { width: image.width, height: image.height, x: area.x, y: area.y, scaleX: area.width / w, scaleY: area.height / h };
        feeds[name] = toTensor(resize(input.crop ? crop(image, area) : image, w, h), input);
      }
      job.signal?.throwIfAborted();
      const start = performance.now();
      const names = Object.keys(job.outputs);
      const result = job.tiles ? await inPieces(session, job as NetJob<Record<string, OutputSpec>>, load) : await session.run(feeds, names);
      onRun?.(job.net, performance.now() - start);
      const outputs = Object.fromEntries(
        names.map((name) => {
          const spec = job.outputs[name] as OutputSpec;
          const t = result[name] as ort.Tensor;
          const dims = [...t.dims];
          const data = t.data as Float32Array;
          if (spec.as === "raw") {
            if (!spec.file) return [name, { dims, data }];
            const file = save("bin");
            fs.writeFileSync(file, new Uint8Array(data.buffer, data.byteOffset, data.byteLength));
            return [name, { dims, uri: pathToFileURL(file).href }];
          }
          const [planes, height, width] = dims.slice(-3) as [number, number, number];
          const n = width * height;
          if (spec.as === "map") return [name, { width, height, data: Uint8Array.from({ length: n }, (_, i) => float(data[i] as number)) } satisfies MapResult];
          const image: RgbaImage = { width, height, data: new Uint8ClampedArray(n * 4).fill(255) };
          for (let c = 0; c < 3; c++) for (let i = 0; i < n; i++) image.data[i * 4 + c] = float(data[(planes === 1 ? 0 : c) * n + i] as number);
          const file = save(spec.format === "png" ? "png" : "jpg");
          writePicture(file, image, spec.quality);
          return [name, { width: image.width, height: image.height, uri: pathToFileURL(file).href }];
        }),
      );
      return { outputs: outputs as NetResult<O>["outputs"], views };
    },
  };
}

/** The 8-bit graph has to lie next to the weights. */
function clearFile(models: string): string {
  const name = `clear-${CLEAR_VERSION}.onnx`;
  fs.writeFileSync(path.join(models, name), clearGraph(new Uint8Array(fs.readFileSync(path.join(models, CLEAR.name))), CLEAR.name));
  return name;
}

function rawTensor(input: TensorInput): ort.Tensor {
  const dims = [...input.dims];
  if ("data" in input) {
    const type = input.data instanceof Float32Array ? "float32" : input.data instanceof BigInt64Array ? "int64" : "uint8";
    return new ort.Tensor(type, input.data as never, dims);
  }
  const bytes = new Uint8Array(fs.readFileSync(fileURLToPath(input.uri)));
  // The file says nothing about its type: the length does.
  const n = dims.reduce((a, b) => a * b, 1);
  return bytes.length === n ? new ort.Tensor("uint8", bytes, dims) : new ort.Tensor("float32", new Float32Array(bytes.buffer), dims);
}

/** One picture in, one out, worked on in overlapping pieces that fade into each other. */
async function inPieces(session: ort.InferenceSession, job: NetJob<Record<string, OutputSpec>>, load: (p: PictureSource) => RgbaImage): Promise<Record<string, ort.Tensor>> {
  const [name, input] = Object.entries(job.inputs)[0] as [string, PictureInput];
  const output = Object.keys(job.outputs)[0] as string;
  const { overlap = 32, zoom = 1 } = job.tiles ?? {};
  const whole = load(input.image);
  const image = zoom === 1 ? whole : resize(whole, Math.round(whole.width * zoom), Math.round(whole.height * zoom));
  const [w, h] = [input.width as number, input.height as number];
  const starts = (length: number, piece: number) => {
    const list = [0];
    while ((list.at(-1) as number) + piece < length) list.push(Math.min((list.at(-1) as number) + piece - overlap, length - piece));
    return list;
  };
  const places = starts(image.height, h).flatMap((y) => starts(image.width, w).map((x) => ({ x, y })));
  let sum: Float32Array | null = null;
  let weight = new Float32Array(0);
  let k = 1;
  let done = 0;
  for (const { x, y } of places) {
    job.signal?.throwIfAborted();
    const [pw, ph] = [Math.min(w, image.width), Math.min(h, image.height)];
    const r = (await session.run({ [name]: toTensor(crop(image, { x, y, width: pw, height: ph }), input) }, [output]))[output] as ort.Tensor;
    const data = r.data as Float32Array;
    k = (r.dims[3] as number) / pw;
    const [W, H, pW, pH] = [image.width * k, image.height * k, pw * k, ph * k];
    sum ??= new Float32Array(W * H * 3);
    if (weight.length === 0) weight = new Float32Array(W * H);
    const ramp = (i: number, length: number, first: boolean, last: boolean) => Math.min(1, first ? 1 : (i + 1) / (overlap * k), last ? 1 : (length - i) / (overlap * k));
    for (let j = 0; j < pH; j++) {
      const wy = ramp(j, pH, y === 0, y + ph === image.height);
      for (let i = 0; i < pW; i++) {
        const a = wy * ramp(i, pW, x === 0, x + pw === image.width);
        const to = (y * k + j) * W + x * k + i;
        weight[to] = (weight[to] as number) + a;
        for (let c = 0; c < 3; c++) sum[c * W * H + to] = (sum[c * W * H + to] as number) + a * (data[(c * pH + j) * pW + i] as number);
      }
    }
    job.onProgress?.(++done / places.length);
  }
  const all = sum as Float32Array;
  for (let i = 0; i < all.length; i++) all[i] = (all[i] as number) / (weight[i % weight.length] as number);
  return { [output]: new ort.Tensor("float32", all, [1, 3, image.height * k, image.width * k]) };
}
