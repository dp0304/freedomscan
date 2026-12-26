import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FORMULA_MODEL } from "../../ocr/src/formula/model.ts";
import { formulaSize, loadFormula, missingFormula, removeFormula } from "../src/formula.ts";
import { type FormulaFiles, loadFiles, missingSize, type StoredFile } from "../src/store.ts";
import { readerFiles } from "../vite.ts";

const SIZES = { formulaGraph: 1_000, formulaEncoder: 60_000, formulaDecoder: 30_000, formulaPast: 20_000, wasm: 40_000 };
const bytes = Object.fromEntries(Object.entries(SIZES).map(([id, n], k) => [id, new Uint8Array(n).map((_, i) => (i * (k + 3)) % 251)])) as Record<keyof FormulaFiles, Uint8Array>;
const files = Object.fromEntries(Object.entries(bytes).map(([id, b]) => [id, { url: `https://scan.test/reader/${id}.0a0a0a0a.bin`, download: b.length, bytes: b.length, sha256: createHash("sha256").update(b).digest("hex") } satisfies StoredFile])) as FormulaFiles;

let kept: Map<string, Map<string, Response>>;
let asked: string[];
beforeEach(() => {
  kept = new Map();
  asked = [];
  vi.stubGlobal("fetch", async (url: string) => {
    const id = /([a-zA-Z]+)\.0a0a0a0a\.bin$/.exec(url)![1] as keyof FormulaFiles;
    asked.push(id);
    return new Response(bytes[id] as BodyInit);
  });
  vi.stubGlobal("caches", {
    open: async (name: string) => {
      const mine = kept.get(name) ?? new Map<string, Response>();
      kept.set(name, mine);
      return { match: async (url: string) => mine.get(url)?.clone(), put: async (url: string, r: Response) => void mine.set(url, r), delete: async (url: string) => mine.delete(url), keys: async () => [...mine.keys()].map((url) => ({ url })) };
    },
    delete: async (name: string) => kept.delete(name),
  });
});
afterEach(() => vi.unstubAllGlobals());

describe("the network that reads formulas", () => {
  it("is fetched with one share of everything, and only what is missing", async () => {
    const all = Object.values(SIZES).reduce((a, b) => a + b);
    expect(await missingFormula(files)).toBe(all);
    const seen: number[] = [];
    expect(await loadFormula(files, { onProgress: (p) => seen.push(p) })).toEqual(bytes);
    expect(seen.at(-1)).toBe(1);
    expect(seen).toEqual([...seen].sort((a, b) => a - b));
    expect(await missingFormula(files)).toBe(0);

    asked.length = 0;
    await loadFormula(files);
    expect(asked).toEqual([]);
  });
  it("shares the WebAssembly with the reader of text, and is freed by itself", async () => {
    await loadFiles({ wasm: files.wasm });
    expect(await missingFormula(files)).toBe(formulaSize(files));
    asked.length = 0;
    await loadFormula(files);
    expect(asked).not.toContain("wasm");
    await removeFormula();
    expect(await missingFormula(files)).toBe(formulaSize(files));
    expect(await missingSize({ wasm: files.wasm })).toBe(0);
  });
});

describe("its files in a build", () => {
  const load = (models: string) => {
    const plugin = readerFiles({ models });
    const told: string[] = [];
    (plugin.configResolved as (c: unknown) => void)({ base: "/app/", command: "build" });
    const code = (plugin.load as (this: unknown, id: string) => string).call({ warn: (m: string) => told.push(m) }, "\0virtual:freedomscan-formula");
    return { code, told };
  };
  it("are named with their hash, and missing ones are said", () => {
    const models = mkdtempSync(path.join(tmpdir(), "formula-files-"));
    try {
      const none = load(models);
      expect(none.code).toBe("export default null;");
      expect(none.told.join()).toMatch(/reading formulas is left out.*models/);
      mkdirSync(path.join(models, "formula"));
      for (const f of FORMULA_MODEL.files) writeFileSync(path.join(models, "formula", f.name), f.name);
      const { code, told } = load(models);
      expect(told).toEqual([]);
      const set = JSON.parse(code.slice("export default ".length, -1)) as FormulaFiles;
      expect(Object.keys(set)).toEqual(["formulaGraph", "formulaEncoder", "formulaDecoder", "formulaPast", "wasm"]);
      expect(set.formulaEncoder.url).toMatch(/^\/app\/reader\/encoder_model_quantized\.[0-9a-f]{8}\.bin$/);
      // The graph is the one that belongs to the list of tokens: it comes with the repository.
      expect(set.formulaGraph.bytes).toBeGreaterThan(100_000);
    } finally {
      rmSync(models, { recursive: true, force: true });
    }
  });
});
