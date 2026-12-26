import { createHash } from "node:crypto";
import { gzipSync } from "node:zlib";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { loadScript, removeScripts, type ScriptFiles, storedScripts } from "../src/scripts.ts";
import { loadFiles, type StoredFile } from "../src/store.ts";

const net = (seed: number) => new Uint8Array(20_000).map((_, i) => (i * seed) % 251);
const packed = (b: Uint8Array) => new Uint8Array(gzipSync(b));
const file = (url: string, b: Uint8Array): StoredFile => ({ url, download: packed(b).length, bytes: b.length, sha256: createHash("sha256").update(b).digest("hex") });
const [korean, thai] = [net(7), net(11)];
const files: ScriptFiles = { kore: file("/reader/kore.0a0a0a0a.bin", korean), thai: file("/reader/thai.0b0b0b0b.bin", thai) };

let asked: string[];
let stores: Map<string, Map<string, Response>>;

beforeEach(() => {
  asked = [];
  stores = new Map();
  vi.stubGlobal("location", { href: "https://scan.test/documents/3" });
  vi.stubGlobal("fetch", async (url: string) => {
    asked.push(url);
    return new Response(packed(url.includes("kore") ? korean : thai) as BodyInit);
  });
  vi.stubGlobal("caches", {
    open: async (name: string) => {
      const kept = stores.get(name) ?? new Map<string, Response>();
      stores.set(name, kept);
      return {
        match: async (url: string) => kept.get(url)?.clone(),
        put: async (url: string, res: Response) => void kept.set(url, res),
        delete: async (url: string) => kept.delete(url),
        keys: async () => [...kept.keys()].map((url) => ({ url })),
      };
    },
    delete: async (name: string) => stores.delete(name),
  });
});
afterEach(() => vi.unstubAllGlobals());

describe("the readers for other scripts", () => {
  it("are fetched one by one, stay, and are found under the page's address wherever it is", async () => {
    expect(await storedScripts(files)).toEqual([]);
    const seen: number[] = [];
    expect(await loadScript("kore", files, { onProgress: (p) => seen.push(p) })).toEqual(korean);
    expect(asked).toEqual(["https://scan.test/reader/kore.0a0a0a0a.bin"]);
    expect(seen.at(-1)).toBe(1);
    expect(await storedScripts(files)).toEqual(["kore"]);
    // (Another page of the app, or a worker.)
    vi.stubGlobal("location", { href: "https://scan.test/assets/reader.worker.js" });
    expect(await storedScripts(files)).toEqual(["kore"]);
    expect(await loadScript("kore", files)).toEqual(korean);
    expect(asked).toHaveLength(1);
  });

  it("can be freed without the reader for every page", async () => {
    await loadFiles({ detector: file("https://scan.test/reader/detector.0c0c0c0c.bin", korean) }).catch(() => undefined);
    await loadScript("thai", files);
    await removeScripts();
    expect([...stores.keys()]).toEqual(["freedomscan-reader"]);
    expect(await storedScripts(files)).toEqual([]);
  });

  it("are only offered where the site has them", async () => {
    await expect(loadScript("arab", files)).rejects.toThrow("no reader for arab");
    expect(asked).toEqual([]);
  });

  it("nobody knows of after a visit when the browser keeps nothing", async () => {
    vi.stubGlobal("caches", undefined);
    expect(await loadScript("kore", files)).toEqual(korean);
    expect(await storedScripts(files)).toBeNull();
  });
});
