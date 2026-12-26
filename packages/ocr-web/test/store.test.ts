import { createHash } from "node:crypto";
import { gzipSync } from "node:zlib";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { downloadSize, loadFiles, missingSize, removeStored, type StoredFile } from "../src/store.ts";

const net = new Uint8Array(200_000).map((_, i) => (i * 7) % 251);
const wasm = new Uint8Array(50_000).map((_, i) => (i * 13) % 241);
const packed = (b: Uint8Array) => new Uint8Array(gzipSync(b));
const file = (name: string, b: Uint8Array): StoredFile => ({ url: `https://scan.test/reader/${name}`, download: packed(b).length, bytes: b.length, sha256: createHash("sha256").update(b).digest("hex") });
const files = { net: file("net.0a0a0a0a.bin", net), wasm: file("wasm.0b0b0b0b.bin", wasm) };

/** What the site serves; a test may take a file away or damage it. */
let site: Map<string, Uint8Array>;
let asked: string[];
let kept: Map<string, Response>;

beforeEach(() => {
  site = new Map([
    [files.net.url, packed(net)],
    [files.wasm.url, packed(wasm)],
  ]);
  asked = [];
  kept = new Map();
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    asked.push(url);
    init?.signal?.throwIfAborted();
    const body = site.get(url);
    return body ? new Response(body as BodyInit) : new Response(null, { status: 404 });
  });
  vi.stubGlobal("caches", {
    open: async () => ({
      match: async (url: string) => kept.get(url)?.clone(),
      put: async (url: string, res: Response) => void kept.set(url, res),
      delete: async (url: string) => kept.delete(url),
      keys: async () => [...kept.keys()].map((url) => ({ url })),
    }),
    delete: async () => (kept.clear(), true),
  });
});
afterEach(() => vi.unstubAllGlobals());

describe("the files of the networks", () => {
  it("are fetched once, and then they are here", async () => {
    expect(await missingSize(files)).toBe(downloadSize(files));
    const seen: number[] = [];
    const got = await loadFiles(files, { onProgress: (p) => seen.push(p) });
    expect(got.net).toEqual(net);
    expect(got.wasm).toEqual(wasm);
    expect(seen.at(-1)).toBe(1);
    expect(seen).toEqual([...seen].sort((a, b) => a - b));
    expect(asked).toHaveLength(2);

    expect(await missingSize(files)).toBe(0);
    const again: number[] = [];
    expect((await loadFiles(files, { onProgress: (p) => again.push(p) })).net).toEqual(net);
    expect(asked).toHaveLength(2);
    expect(again).toEqual([]); // nothing to wait for

    await removeStored();
    expect(await missingSize(files)).toBe(downloadSize(files));
  });

  it("tell how much is missing when some are here", async () => {
    await loadFiles({ wasm: files.wasm });
    expect(await missingSize(files)).toBe(files.net.download);
    const seen: number[] = [];
    await loadFiles(files, { onProgress: (p) => seen.push(p) });
    expect(asked).toEqual([files.wasm.url, files.net.url]);
    expect(seen.at(-1)).toBe(1);
  });

  it("are taken as they come from a server that unpacks them", async () => {
    site.set(files.net.url, net);
    expect((await loadFiles(files)).net).toEqual(net);
    expect((await loadFiles(files)).net).toEqual(net);
    expect(asked).toHaveLength(2);
  });

  it("are fetched again when what is here is damaged, and refused when the new ones are", async () => {
    await loadFiles(files);
    kept.set(files.net.url, new Response(packed(net.slice(0, 1000)) as BodyInit));
    expect((await loadFiles(files)).net).toEqual(net);
    expect(asked).toHaveLength(3);

    const wrong = net.slice();
    wrong[5]! ^= 1;
    await removeStored();
    site.set(files.net.url, packed(wrong));
    await expect(loadFiles(files)).rejects.toThrow("damaged");
    expect(kept.has(files.net.url)).toBe(false);
    site.delete(files.net.url);
    await expect(loadFiles(files)).rejects.toThrow("HTTP 404");
  });

  it("make room for their successors when the site was updated", async () => {
    await loadFiles(files);
    const newer = { ...files, net: { ...files.net, url: "https://scan.test/reader/net.1c1c1c1c.bin" } };
    kept.set("https://scan.test/reader/other.0a0a0a0a.bin", new Response("another network"));
    site.set(newer.net.url, packed(net));
    await loadFiles(newer);
    expect([...kept.keys()].map((url) => url.split("/").at(-1)).sort()).toEqual(["net.1c1c1c1c.bin", "other.0a0a0a0a.bin", "wasm.0b0b0b0b.bin"]);
  });

  it("work without the cache: private windows, a NAS on http", async () => {
    vi.stubGlobal("caches", undefined);
    expect(await missingSize(files)).toBe(downloadSize(files));
    expect((await loadFiles(files)).wasm).toEqual(wasm);
    await expect(removeStored()).resolves.toBeUndefined();
    vi.stubGlobal("caches", { open: () => Promise.reject(new Error("SecurityError")) });
    expect((await loadFiles(files)).wasm).toEqual(wasm);
  });

  it("stop coming when nobody wants them any more", async () => {
    const stop = new AbortController();
    stop.abort();
    await expect(loadFiles(files, { signal: stop.signal })).rejects.toMatchObject({ name: "AbortError" });
    expect(kept.size).toBe(0);
  });
});
