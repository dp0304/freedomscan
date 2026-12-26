/**
 * What a platform provides: a way to run networks on pictures. The shapes are a part of those of
 * the phone's native module (`src/native/inference.ts` of the app), so its calls fit as they are;
 * `node.ts` does the same with onnxruntime-node.
 *
 * Big things never pass through JavaScript: pictures are files, and what one network hands to the
 * next lies in a file too (`file: true`, then `uri`).
 */

/** A `file://` picture, upright by its EXIF data, or pixels: RGBA, or one byte each for grey. */
export type PictureSource = string | { width: number; height: number; data: Uint8Array | Uint8ClampedArray };

export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface PictureInput {
  image: PictureSource;
  /** Part of the picture, in its pixels. */
  crop?: Box;
  width?: number;
  height?: number;
  /** Instead of `width` and `height`: longest side, never enlarged, both sides rounded to `multiple`. */
  side?: number;
  multiple?: number;
  order?: "rgb" | "bgr" | "gray";
  /** Network value = (byte × scale − mean) / std. Defaults: 1/255, 0, 1. */
  scale?: number;
  mean?: number | readonly number[];
  std?: number | readonly number[];
}

export type NumberType = "float32" | "uint8" | "int64";
export type TensorInput = { dims: readonly number[]; dtype?: NumberType } & ({ data: Float32Array | Uint8Array | BigInt64Array } | { uri: string });

/** Values 0…1 become bytes 0…255. */
export type OutputSpec =
  | { as: "raw"; file?: boolean }
  | { as: "map" }
  | { as: "image"; format?: "jpeg" | "png"; quality?: number };

export interface RawResult {
  dims: number[];
  data: Float32Array | Uint8Array | BigInt64Array;
}
export interface FileResult {
  uri: string;
}
export interface MapResult {
  width: number;
  height: number;
  data: Uint8Array;
}
export interface PictureFile extends FileResult {
  width: number;
  height: number;
}

export type ResultOf<S extends OutputSpec> = S extends { as: "image" } ? PictureFile : S extends { as: "map" } ? MapResult : S extends { file: true } ? FileResult & { dims: number[] } : RawResult;

/** Where a network looked. Position in the picture = `x` + position in the input × `scaleX`. */
export interface PictureView {
  width: number;
  height: number;
  x: number;
  y: number;
  scaleX: number;
  scaleY: number;
}

export interface NetJob<O extends Record<string, OutputSpec>> {
  net: NetId;
  inputs: Record<string, PictureInput | TensorInput>;
  outputs: O;
  /** Work through the first picture in pieces of the input's size. `zoom`: network px per picture px. */
  tiles?: { overlap?: number; zoom?: number };
  signal?: AbortSignal;
  /** 0…1, for tiles. */
  onProgress?: (done: number) => void;
}

export interface NetResult<O extends Record<string, OutputSpec>> {
  outputs: { [K in keyof O]: ResultOf<O[K]> };
  /** By the names of the picture inputs. */
  views: Record<string, PictureView>;
}

/**
 * Networks from the internet; three that are only arithmetic and are written by `graphs.ts`; and
 * `handwriting`, which is ours and a part of this package (`nets/`).
 */
export type NetId = "faces" | "person" | "hair" | "clear" | "trimap" | "clean" | "handwriting";

export interface VisionRuntime {
  run<const O extends Record<string, OutputSpec>>(job: NetJob<O>): Promise<NetResult<O>>;
}

/** Thrown by runtimes with the phone's error codes; "memory" makes the cut-out try again smaller. */
export const codeOf = (e: unknown): string | undefined => (typeof e === "object" && e !== null ? (e as { code?: string }).code : undefined);
