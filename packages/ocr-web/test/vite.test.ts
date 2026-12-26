import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, truncateSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { gunzipSync } from "node:zlib";
import { build, type Plugin, type Rollup } from "vite";
import { afterAll, describe, expect, it } from "vitest";
import { MODELS } from "../../ocr/src/models.ts";
import { SCRIPT_READERS } from "../../ocr/src/scripts/models.ts";
import { filesOf } from "../../translate/src/models.ts";
import { filesFor } from "../src/packs.ts";
import type { StoredFile } from "../src/store.ts";
import { readerFiles, tongueFiles, type TongueFilesOptions } from "../vite.ts";

const root = mkdtempSync(path.join(tmpdir(), "reader-files-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));
const src = path.resolve(import.meta.dirname, "../src");

/** A site with one page. */
async function site(page: string, models: string): Promise<{ assets: Rollup.OutputAsset[]; chunks: Rollup.OutputChunk[]; told: string[] }> {
  const entry: Plugin = { name: "page", resolveId: (id) => (id === "page" ? "\0page" : undefined), load: (id) => (id === "\0page" ? page : undefined) };
  const told: string[] = [];
  const out = (await build({
    root,
    base: "/app/",
    configFile: false,
    logLevel: "silent",
    customLogger: { ...silent, warn: (m) => told.push(m), warnOnce: (m) => told.push(m) },
    plugins: [entry, readerFiles({ models })],
    build: { write: false, minify: false, rollupOptions: { input: "page", preserveEntrySignatures: "strict" } },
  })) as Rollup.RollupOutput;
  return { assets: out.output.filter((f) => f.type === "asset"), chunks: out.output.filter((f) => f.type === "chunk"), told };
}
const nothing = () => undefined;
const silent = { info: nothing, warn: nothing, warnOnce: nothing, error: nothing, clearScreen: nothing, hasErrorLogged: () => false, hasWarned: false };

/** What the page was told about a file: `{"url":"…", …}` stands in its script. */
function toldOf(code: string, url: RegExp): StoredFile {
  const at = code.search(url);
  if (at < 0) throw new Error(`no ${url} in the page`);
  const part = code.slice(code.lastIndexOf("{", at), code.indexOf("}", at) + 1);
  return new Function(`return ${part}`)() as StoredFile;
}

describe("files for the build", () => {
  it("puts the packed network and the WebAssembly next to the page, once, and tells it where they are", async () => {
    const { assets, chunks } = await site(
      `import files from "virtual:freedomscan-writing"; import { createWritingFinder } from ${JSON.stringify(path.join(src, "writing.ts"))}; export const finder = createWritingFinder({ files });`,
      path.join(root, "none"),
    );
    expect(assets.map((a) => a.fileName.replace(/\.[0-9a-f]{8}\./, ".#.")).filter((n) => !/\.js$/.test(n))).toEqual(expect.arrayContaining(["reader/handwriting.#.bin", "reader/ort-wasm-simd-threaded.#.bin"]));
    // onnxruntime's own copy is 13 MB, unpacked, and nobody would ask for it.
    expect(assets.filter((a) => a.fileName.endsWith(".wasm"))).toEqual([]);
    expect(assets.filter((a) => a.fileName.endsWith(".bin"))).toHaveLength(2);
    const page = chunks.find((c) => c.isEntry)!.code;
    for (const name of [/handwriting\.[0-9a-f]{8}\.bin/, /ort-wasm-simd-threaded\.[0-9a-f]{8}\.bin/]) {
      const f = toldOf(page, name);
      const asset = assets.find((a) => `/app/${a.fileName}` === f.url)!;
      const raw = gunzipSync(asset.source as Uint8Array);
      expect(raw.length).toBe(f.bytes);
      expect((asset.source as Uint8Array).length).toBe(f.download);
      expect(createHash("sha256").update(raw).digest("hex")).toBe(f.sha256);
    }
  }, 120_000);

  it("builds without the networks that read, and says so", async () => {
    const page = `import files from "virtual:freedomscan-reader"; export default files;`;
    const without = await site(page, path.join(root, "none"));
    expect(without.told.join("\n")).toContain("text recognition is left out");
    expect(without.assets).toEqual([]);
    expect(without.chunks[0]!.code).toContain("null");

    const models = path.join(root, "models");
    mkdirSync(models);
    for (const f of [MODELS.files.detector, MODELS.files.recognizer]) writeFileSync(path.join(models, f.name), `made up: ${f.name}`);
    const { assets, told } = await site(page, models);
    expect(told.join("\n")).not.toContain("left out");
    expect(assets.filter((a) => a.fileName.endsWith(".bin"))).toHaveLength(3);
    // Whose they are goes with them.
    const licence = String(assets.find((a) => a.fileName === "reader/LICENCE.txt")!.source);
    expect(licence).toMatch(/PaddleOCR PP-OCRv6[^]*Apache-2\.0[^]*ppocrv6-det\.[0-9a-f]{8}\.bin[^]*ONNX Runtime[^]*MIT/);
  }, 120_000);

  it("offers the readers for other scripts that are there, whole", async () => {
    const page = `import files from "virtual:freedomscan-scripts"; export default files;`;
    const without = await site(page, path.join(root, "none"));
    expect(without.told.join("\n")).toContain("Korean");
    expect(without.chunks[0]!.code).toContain("null");

    const models = path.join(root, "scripts");
    mkdirSync(path.join(models, "scripts"), { recursive: true });
    for (const id of ["kore", "thai", "grek"] as const) {
      const { name, bytes } = SCRIPT_READERS[id].net;
      writeFileSync(path.join(models, "scripts", name), id);
      truncateSync(path.join(models, "scripts", name), id === "grek" ? 1000 : bytes);
    }
    const { assets, chunks, told } = await site(page, models);
    expect(told.join("\n")).not.toContain("left out");
    expect(assets.map((a) => a.fileName.replace(/\.[0-9a-f]{8}\./, ".#.")).sort()).toEqual(["reader/LICENCE.txt", "reader/ppocrv5-rec-kore.#.bin", "reader/ppocrv5-rec-thai.#.bin"]);
    expect(chunks[0]!.code).not.toContain("grek");
    expect(toldOf(chunks[0]!.code, /ppocrv5-rec-kore\.[0-9a-f]{8}\.bin/)).toMatchObject({ bytes: SCRIPT_READERS.kore.net.bytes });
  }, 120_000);
});

describe("language packs for the build", () => {
  const models = path.join(root, "tongues");
  /** What the page is told, and what lies next to it. */
  const site = async (opts: TongueFilesOptions) => {
    const outDir = path.join(root, "out");
    rmSync(outDir, { recursive: true, force: true });
    const told: string[] = [];
    const out = (await build({
      root,
      base: "/app/",
      configFile: false,
      logLevel: "silent",
      customLogger: { ...silent, warn: (m) => told.push(m), warnOnce: (m) => told.push(m) },
      plugins: [{ name: "page", resolveId: (id) => (id === "page" ? "\0page" : undefined), load: (id) => (id === "\0page" ? `import files from "virtual:freedomscan-tongues"; export default files;` : undefined) }, tongueFiles({ models, ...opts })],
      build: { outDir, emptyOutDir: true, minify: false, rollupOptions: { input: "page", preserveEntrySignatures: "strict" } },
    })) as Rollup.RollupOutput;
    const code = out.output.find((f) => f.type === "chunk")!.code;
    const folder = path.join(outDir, "tongues");
    return { code, told: told.join("\n"), files: existsSync(folder) ? readdirSync(folder).sort() : [], folder, bundled: out.output.length };
  };
  /** A pack without content, but as large as it has to be. */
  const put = (pack: "en-zh" | "zh-en") => {
    mkdirSync(path.join(models, pack), { recursive: true });
    for (const f of filesOf(pack)) (writeFileSync(path.join(models, pack, `${f.name}.zst`), pack), truncateSync(path.join(models, pack, `${f.name}.zst`), f.bytes));
  };

  it("offers what is there, under the names the page asks for", async () => {
    expect((await site({})).told).toContain("translation is left out");
    put("en-zh");
    const { code, told, files, folder, bundled } = await site({});
    expect(told).toBe("");
    expect(code).toMatch(/"packs": \["en-zh"\]/);
    const bins = files.filter((f) => f.endsWith(".bin"));
    expect(bins).toEqual(Object.values(filesFor(["en-zh"], { url: "https://scan.test/app/tongues/" })).map((f) => f.url.split("/app/tongues/")[1]).sort());
    expect(readFileSync(path.join(folder, bins[0]!)).subarray(0, 5).toString()).toBe("en-zh");
    expect(readFileSync(path.join(folder, "LICENCE.txt"), "utf8")).toContain("MPL-2.0");
    // (They would be fetched by the service worker, which gets the list of what is bundled.)
    expect(bundled).toBe(1);
  }, 120_000);

  it("leaves out half a pack, and copies nothing when they are on another server", async () => {
    put("zh-en");
    truncateSync(path.join(models, "zh-en", "network.zst"), 1000);
    expect((await site({})).code).toMatch(/"packs": \["en-zh"\]/);
    const far = await site({ url: "https://files.scan.test/tongues" });
    expect(far.code).toContain('"https://files.scan.test/tongues/"');
    expect(far.code).toContain('"ja-en"');
    expect(far.files).toEqual([]);
  }, 120_000);
});
