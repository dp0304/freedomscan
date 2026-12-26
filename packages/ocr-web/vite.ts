/**
 * Vite plugins: put the networks and onnxruntime's WebAssembly next to the site's other files and
 * tell the page where they are. `readerFiles`: `virtual:freedomscan-reader` (reading text),
 * `virtual:freedomscan-scripts` (the readers for other scripts: those that are there),
 * `virtual:freedomscan-writing` (telling writing from print) and `virtual:freedomscan-formula`
 * (reading formulas). `tongueFiles`: `virtual:freedomscan-tongues` (language packs). A site gets the
 * files of the ones it imports.
 *
 * Files are packed with gzip whatever the server does, and carry their hash in their name.
 * Without the networks that read (they are not in the repository: `pnpm --filter @freedomscan/ocr
 * models`) the build works too, it just has no text recognition.
 */
import { createHash } from "node:crypto";
import { constants as fs, copyFileSync, createReadStream, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { constants, gzipSync } from "node:zlib";
import type { Plugin } from "vite";
import { under } from "../../scripts/notices.ts";
import { FORMULA_MODEL } from "../ocr/src/formula/model.ts";
import { MODELS } from "../ocr/src/models.ts";
import { SCRIPT_IDS, SCRIPT_READERS, SCRIPT_READERS_LICENCE, SCRIPT_READERS_SOURCE, type ScriptId } from "../ocr/src/scripts/models.ts";
import { filesOf, LICENCE, packs as PACKS, type PackFile } from "../translate/src/models.ts";
import { nameOf, type PackFiles } from "./src/packs.ts";
import type { ScriptFiles } from "./src/scripts.ts";
import type { FormulaFiles, ReaderFiles, StoredFile, WritingFiles } from "./src/store.ts";

const here = path.dirname(fileURLToPath(import.meta.url));

type FileId = keyof ReaderFiles | keyof WritingFiles | keyof FormulaFiles | ScriptId;
const SETS: Record<string, FileId[]> = {
  "virtual:freedomscan-reader": ["detector", "recognizer", "wasm"] satisfies (keyof ReaderFiles)[],
  "virtual:freedomscan-writing": ["handwriting", "wasm"] satisfies (keyof WritingFiles)[],
  "virtual:freedomscan-formula": ["formulaGraph", "formulaEncoder", "formulaDecoder", "formulaPast", "wasm"] satisfies (keyof FormulaFiles)[],
};

const SCRIPTS = "virtual:freedomscan-scripts";

/** What a site can't do without them. */
const WITHOUT: Record<string, string> = { "virtual:freedomscan-reader": "text recognition", "virtual:freedomscan-writing": "finding handwriting", "virtual:freedomscan-formula": "reading formulas" };

export interface ReaderFilesOptions {
  /** Folder with the networks that read. Default: `packages/ocr/models`. */
  models?: string;
  /** Folder of the files in the build. */
  dir?: string;
}

/** Whose they are, and under which licence. */
interface Origin {
  what: string;
  holders?: string;
  licence: "Apache-2.0" | "MIT" | "AGPL-3.0-only";
}
const PADDLE = "Copyright (c) 2020 PaddlePaddle Authors. All Rights Reserved.";
const FORMULA: Origin = {
  what: `Pix2Text-MFR by Breezedeus, made from Microsoft's TrOCR — ${FORMULA_MODEL.source}`,
  holders: "Copyright (c) 2022 BreezeDeus\nCopyright (c) Microsoft Corporation",
  licence: FORMULA_MODEL.licence,
};
const OURS: Origin = { what: "Freedomscan — https://github.com/dp0304/freedomscan", licence: "AGPL-3.0-only" };

function originOf(id: FileId): Origin {
  if (id === "detector" || id === "recognizer") return { what: MODELS.source, holders: PADDLE, licence: MODELS.license };
  if (id === "wasm") return { what: "ONNX Runtime — https://github.com/microsoft/onnxruntime", holders: "Copyright (c) Microsoft Corporation", licence: "MIT" };
  if (id === "handwriting" || id === "formulaGraph") return OURS;
  return id in SCRIPT_READERS ? { what: SCRIPT_READERS_SOURCE, holders: PADDLE, licence: SCRIPT_READERS_LICENCE } : FORMULA;
}

/** `LICENCE.txt`, which goes with the files: which of them are whose, then the text of every licence once. */
export function originsOf(files: Iterable<readonly [id: FileId, name: string]>): string {
  const groups = new Map<string, { origin: Origin; names: string[] }>();
  for (const [id, name] of files) {
    const origin = originOf(id);
    const group = groups.get(origin.what) ?? { origin, names: [] };
    group.names.push(name);
    groups.set(origin.what, group);
  }
  const list = [...groups.values()].map(({ origin, names }) => [origin.what, ...(origin.holders ? [origin.holders] : []), origin.licence === "AGPL-3.0-only" ? "AGPL-3.0-only: https://www.gnu.org/licenses/agpl-3.0.html" : `${origin.licence}, see below`, ...names.map((n) => `  ${n}`)].join("\n"));
  const texts = [...new Set([...groups.values()].map((g) => g.origin.licence))].filter((l) => l !== "AGPL-3.0-only").sort().map((l) => `${"-".repeat(80)}\n${l}\n\n${under(l)}`);
  return `${["Packed with gzip, otherwise as they were published.", ...list, ...texts].join("\n\n")}\n`;
}

interface Packed {
  file: StoredFile;
  name: string;
  raw: Uint8Array;
  gz: Uint8Array | null;
}

export function readerFiles({ models = path.join(here, "..", "ocr", "models"), dir = "reader" }: ReaderFilesOptions = {}): Plugin {
  const sources: Record<FileId, string> = {
    detector: path.join(models, MODELS.files.detector.name),
    recognizer: path.join(models, MODELS.files.recognizer.name),
    handwriting: path.join(here, "..", "vision", "nets", "handwriting.onnx"),
    formulaGraph: path.join(here, "..", "ocr", "src", "formula", "graph", FORMULA_MODEL.graph),
    ...(Object.fromEntries((["formulaEncoder", "formulaDecoder", "formulaPast"] as const).map((id, i) => [id, path.join(models, "formula", FORMULA_MODEL.files[i]!.name)])) as Record<"formulaEncoder" | "formulaDecoder" | "formulaPast", string>),
    ...(Object.fromEntries(SCRIPT_IDS.map((id) => [id, path.join(models, "scripts", SCRIPT_READERS[id].net.name)])) as Record<ScriptId, string>),
    wasm: path.join(path.dirname(createRequire(import.meta.url).resolve("onnxruntime-web/wasm")), "ort-wasm-simd-threaded.wasm"),
  };
  let base = "/";
  let building = false;
  const packed = new Map<FileId, Packed>();
  const pack = (id: FileId): Packed => {
    const known = packed.get(id);
    if (known) return known;
    const src = sources[id];
    const raw = new Uint8Array(readFileSync(src));
    const sha256 = createHash("sha256").update(raw).digest("hex");
    const name = `${dir}/${path.basename(src).replace(/\.\w+$/, "")}.${sha256.slice(0, 8)}.bin`;
    const gz = building ? new Uint8Array(gzipSync(raw, { level: constants.Z_BEST_COMPRESSION })) : null;
    const made = { name, raw, gz, file: { url: `${base}${name}`, download: gz?.length ?? raw.length, bytes: raw.length, sha256 } };
    packed.set(id, made);
    return made;
  };
  return {
    name: "freedomscan-reader-files",
    configResolved(config) {
      base = config.base;
      building = config.command === "build";
    },
    resolveId: (id) => (id in SETS || id === SCRIPTS ? `\0${id}` : undefined),
    load(id) {
      if (id === `\0${SCRIPTS}`) {
        const there = SCRIPT_IDS.filter((s) => existsSync(sources[s]) && statSync(sources[s]).size === SCRIPT_READERS[s].net.bytes);
        if (!there.length && building) this.warn("reading Korean, Cyrillic, Thai, Arabic, Greek and Devanagari is left out: run `pnpm --filter @freedomscan/ocr models` first");
        const files: ScriptFiles | null = there.length ? Object.fromEntries(there.map((s) => [s, pack(s).file])) : null;
        return `export default ${JSON.stringify(files)};`;
      }
      const set = id.startsWith("\0") ? SETS[id.slice(1)] : undefined;
      if (!set) return undefined;
      if (!set.every((f) => existsSync(sources[f]))) {
        if (building) this.warn(`${WITHOUT[id.slice(1)]} is left out: run \`pnpm --filter @freedomscan/ocr models\` first`);
        return "export default null;";
      }
      return `export default ${JSON.stringify(Object.fromEntries(set.map((f) => [f, pack(f).file])))};`;
    },
    generateBundle: {
      order: "post",
      handler(_, bundle) {
        for (const f of packed.values()) if (f.gz) this.emitFile({ type: "asset", fileName: f.name, source: f.gz });
        if (building && packed.size) this.emitFile({ type: "asset", fileName: `${dir}/LICENCE.txt`, source: originsOf([...packed].map(([id, f]) => [id, path.basename(f.name)] as const)) });
        // onnxruntime names its WebAssembly, so it gets bundled too; the workers are handed ours.
        for (const name of Object.keys(bundle)) if (/(?:^|\/)ort-wasm[^/]*\.wasm$/.test(name)) delete bundle[name];
      },
    },
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const url = req.url?.split("?")[0] ?? "";
        // (asked for by a page from before a restart: nothing was packed yet)
        const id = url.includes(`/${dir}/`) ? (Object.keys(sources) as FileId[]).find((f) => existsSync(sources[f]) && url.endsWith(pack(f).name)) : undefined;
        if (!id) return next();
        res.setHeader("content-type", "application/octet-stream");
        res.setHeader("cache-control", "no-cache");
        res.end(pack(id).raw);
      });
    },
  };
}

export interface TongueFilesOptions {
  /** Folder with the language packs. Default: `packages/translate/models`. */
  models?: string;
  /** Folder of the files in the build. */
  dir?: string;
  /** The folder is on another server, for hosts that don't take files of 34 MB. Nothing is copied then. */
  url?: string | undefined;
}

const TONGUES = "virtual:freedomscan-tongues";

/**
 * The language packs that are there (`pnpm --filter @freedomscan/translate models en-zh zh-en ja-en …`):
 * the site offers the languages it has the packs for. They are copied, not bundled: all 16 have 410 MB.
 */
export function tongueFiles({ models = path.join(here, "..", "translate", "models"), dir = "tongues", url }: TongueFilesOptions = {}): Plugin {
  let base = "/";
  let building = false;
  let asked = false;
  const onDisk = (pack: string, f: PackFile): string => path.join(models, pack, `${f.name}.zst`);
  const found = PACKS.filter((pack) => filesOf(pack).every((f) => existsSync(onDisk(pack, f)) && statSync(onDisk(pack, f)).size === f.bytes));
  const all = new Map(found.flatMap((pack) => filesOf(pack).map((f) => [nameOf(pack, f), onDisk(pack, f)] as const)));
  return {
    name: "freedomscan-tongue-files",
    configResolved(config) {
      base = config.base;
      building = config.command === "build";
    },
    resolveId: (id) => (id === TONGUES ? `\0${TONGUES}` : undefined),
    load(id) {
      if (id !== `\0${TONGUES}`) return undefined;
      if (url) return `export default ${JSON.stringify({ url: url.replace(/\/?$/, "/"), packs: PACKS } satisfies PackFiles)};`;
      if (!found.length) {
        if (building) this.warn("translation is left out: run `pnpm --filter @freedomscan/translate models` first");
        return "export default null;";
      }
      asked = true;
      return `export default ${JSON.stringify({ url: `${base}${dir}/`, packs: found } satisfies PackFiles)};`;
    },
    writeBundle({ dir: out }) {
      if (!asked || !out) return;
      const folder = path.join(out, dir);
      mkdirSync(folder, { recursive: true });
      for (const [name, file] of all) copyFileSync(file, path.join(folder, name), fs.COPYFILE_FICLONE);
      writeFileSync(path.join(folder, "LICENCE.txt"), `Translation networks by Mozilla (Firefox Translations), unchanged. ${LICENCE}: https://mozilla.org/MPL/2.0/\nSource: https://github.com/mozilla/translations\n`);
    },
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const file = all.get(req.url?.split("?")[0]?.split(`/${dir}/`)[1] ?? "");
        if (!file) return next();
        res.setHeader("content-type", "application/octet-stream");
        res.setHeader("cache-control", "no-cache");
        createReadStream(file).pipe(res);
      });
    },
  };
}
