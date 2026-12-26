/** Messages between the page, the worker that reads and the workers that run the networks. */
import type { ReadOptions } from "@freedomscan/ocr";
import type { ScriptId } from "@freedomscan/ocr/scripts";
import type { Block } from "@freedomscan/translate";
import type { Pack } from "@freedomscan/translate/models";
import type { PackFiles } from "./packs.ts";
import type { ScriptFiles } from "./scripts.ts";

/** What a lane runs: finding lines, reading them, and reading those in another script. */
export type NetId = "detector" | "recognizer" | ScriptId;

/** page → network worker */
export interface OpenNets {
  port: MessagePort;
  wasm: Uint8Array;
  nets: Partial<Record<NetId, Uint8Array>>;
}

/** reading worker → network worker, over the port: a job, or one more network */
export type ToLane = { id: number; net: NetId; data: Float32Array; dims: number[] } | { id: number; net: ScriptId; bytes: Uint8Array };
/** The detector answers with its map, a reader with the best character of every step. */
export type NetResult = { id: number; dims: number[]; data?: Float32Array; ids?: Int32Array; probs?: Float32Array } | { id: number; error: string };

export type PageOptions = Pick<ReadOptions, "page" | "dpi" | "layout" | "autoRotate" | "region" | "maxSide" | "scripts" | "main">;

/** page → reading worker */
export type ToReader =
  | { type: "start"; lanes: MessagePort[]; scripts: ScriptFiles }
  | { type: "read"; id: number; width: number; height: number; data: Uint8ClampedArray; opts: PageOptions }
  | { type: "stop"; id: number };

/** page → the worker with the handwriting network */
export type ToFinder = { type: "start"; wasm: Uint8Array; net: Uint8Array } | { type: "find"; id: number; dims: number[]; data: Uint8Array };

/** page → the worker with the network that reads formulas. `weights`: the files its graph refers to, by their names. */
export type ToFormulas = { type: "start"; wasm: Uint8Array; graph: Uint8Array; weights: { path: string; data: Uint8Array }[] } | { type: "read"; id: number; width: number; height: number; data: Uint8ClampedArray };

/** page → the worker that translates */
export type ToTongues =
  | { type: "start"; files: PackFiles }
  | { type: "tongue"; id: number; blocks: { text: string }[] }
  | { type: "prepare"; id: number; packs: Pack[] }
  | { type: "translate"; id: number; blocks: Block[]; packs: Pack[]; to: string; from?: string | undefined; likely?: string | undefined; around?: string | undefined }
  | { type: "stop"; id: number };
