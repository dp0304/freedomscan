import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Model, ModelFiles } from "@freedomscan/translate";
import type { Pack, PackFile } from "@freedomscan/translate/models";
import { filesFor, missingPacks, type PackFiles, removePacks, storedPacks } from "../src/packs.ts";
import { createTongues, type FromTongues } from "../src/tongues.ts";
import type { ToTongues } from "../src/wire.ts";

/** Packs of a few bytes, all of them on our own site. */
let files: PackFiles;
const small = vi.hoisted(() => ({ body: (pack: string, name: string) => new Uint8Array([...`${pack} ${name}`].map((c) => c.charCodeAt(0))) }));
vi.mock("@freedomscan/translate/models", async (original) => {
  const real = await original<typeof import("@freedomscan/translate/models")>();
  const filesOf = (pack: Pack): PackFile[] =>
    real.filesOf(pack).map((f) => {
      const b = small.body(pack, f.name);
      return { ...f, bytes: b.length, size: 1000, sha256: createHash("sha256").update(b).digest("hex") };
    });
  return { ...real, filesOf };
});

let kept: Map<string, Response>;
let asked: string[];
let offline: boolean;

beforeEach(async () => {
  const { packs } = await import("@freedomscan/translate/models");
  files = { url: "https://scan.test/tongues/", packs };
  const site = new Map(packs.flatMap((p) => Object.entries(filesFor([p], files)).map(([id, f]) => [f.url, small.body(p, id.split("/")[1]!)] as const)));
  kept = new Map();
  asked = [];
  offline = false;
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    init?.signal?.throwIfAborted();
    if (offline) throw new TypeError("Failed to fetch");
    asked.push(url);
    return new Response(site.get(url) as BodyInit);
  });
  vi.stubGlobal("caches", {
    open: async (name: string) => ({
      match: async (url: string) => kept.get(`${name} ${url}`)?.clone(),
      put: async (url: string, res: Response) => void kept.set(`${name} ${url}`, res),
      delete: async (url: string) => kept.delete(`${name} ${url}`),
      keys: async () => [...kept.keys()].filter((k) => k.startsWith(`${name} `)).map((k) => ({ url: k.slice(name.length + 1) })),
    }),
    delete: async (name: string) => ([...kept.keys()].filter((k) => k.startsWith(`${name} `)).forEach((k) => kept.delete(k)), true),
  });
});
afterEach(() => vi.unstubAllGlobals());

/** The worker's inside, with networks that say from which pack they are. */
function tongues() {
  const opened: string[] = [];
  const said: FromTongues[] = [];
  const hear = createTongues((m) => said.push(m), ({ network }: ModelFiles, west) => {
    const pack = String.fromCharCode(...network.data).split(" ")[0]!;
    opened.push(`${pack}${west ? " west" : ""}`);
    return { length: (s: string) => s.split(" ").length, say: (s: string) => ({ text: west ? `By ${pack}: ${s}` : `${pack}了${s}`, sure: 0, ended: true }) } as unknown as Model;
  });
  void hear({ type: "start", files });
  let id = 0;
  type Ask<T = ToTongues> = T extends { id: number } ? Omit<T, "id"> : never;
  const ask = async (m: Exclude<Ask, { type: "stop" }>) => {
    const mine = ++id;
    await hear({ ...m, id: mine } as ToTongues);
    const own = said.filter((a) => "id" in a && a.id === mine);
    const end = own.at(-1)!;
    if ("error" in end) throw Object.assign(new Error(end.error), { name: "name" in end ? end.name : "Error" });
    return { value: "value" in end ? end.value : undefined, parts: own.flatMap((a) => ("part" in a ? [a.part] : [])), done: own.flatMap((a) => ("done" in a ? [a.done] : [])) };
  };
  return { ask, hear, opened, said };
}
const LINES = [{ id: "a", text: "The parcel was delivered to the neighbour this morning." }];

describe("the translator's worker", () => {
  it("fetches a pack once, keeps it apart from the reader's files, and works offline from then on", async () => {
    kept.set("freedomscan-reader https://scan.test/reader/net.bin", new Response("a network that reads"));
    expect(await storedPacks(files)).toEqual([]);
    expect(await missingPacks(["en-zh"], files)).toBeGreaterThan(0);
    const first = tongues();
    const { done } = await first.ask({ type: "prepare", packs: ["en-zh"] });
    expect(done.at(-1)).toBe(1);
    expect(asked).toHaveLength(3);
    expect(await storedPacks(files)).toEqual(["en-zh"]);
    expect(await missingPacks(["en-zh"], files)).toBe(0);

    offline = true;
    const later = tongues();
    const { value, parts } = await later.ask({ type: "translate", blocks: LINES, packs: ["en-zh"], to: "zh-Hant" });
    expect(value).toEqual([{ id: "a", text: expect.stringContaining("en-zh了") }]);
    expect(parts).toEqual(value);
    expect(later.opened).toEqual(["en-zh"]);

    await removePacks();
    expect(await storedPacks(files)).toEqual([]);
    expect([...kept.keys()]).toEqual(["freedomscan-reader https://scan.test/reader/net.bin"]);
  });

  it("opens both networks of a pair that meets in English, each once", async () => {
    const { ask, opened } = tongues();
    await ask({ type: "prepare", packs: ["ja-en", "en-zh"] });
    await ask({ type: "translate", blocks: [{ id: "a", text: "本日はご利用いただきありがとうございます" }], packs: ["ja-en", "en-zh"], to: "zh-Hant" });
    expect(opened).toEqual(["ja-en west", "en-zh"]);
    expect(asked).toHaveLength(5); // Japanese and English have one vocabulary
  });

  it("leaves a line in yet another language as it is, unless that pack is here", async () => {
    const page = [...LINES, { id: "b", text: "Bitte schließen Sie die Tür und das Fenster hinter sich." }];
    const one = tongues();
    const { value } = await one.ask({ type: "translate", blocks: page, packs: ["en-zh"], to: "zh-Hant", likely: "en" });
    expect(value).toEqual([{ id: "a", text: expect.stringContaining("了") }, { id: "b", text: page[1]!.text, skipped: true }]);
    expect(asked.length).toBe(3);
    await one.ask({ type: "prepare", packs: ["de-en"] });
    const again = await one.ask({ type: "translate", blocks: page, packs: ["en-zh"], to: "zh-Hant", likely: "en" });
    expect(again.value).toEqual([{ id: "a", text: expect.any(String) }, { id: "b", text: expect.stringContaining("en-zh了") }]);
  });

  it("tells what a paper is in without any pack", async () => {
    const { ask, opened } = tongues();
    expect((await ask({ type: "tongue", blocks: [{ text: "請於每月五日前繳納租金" }] })).value).toBe("zh-Hant");
    expect((await ask({ type: "tongue", blocks: [{ text: "1,234.00" }] })).value).toBeNull();
    expect(opened).toEqual([]);
    expect(asked).toEqual([]);
  });

  it("stops a download that nobody waits for, and starts it again later", async () => {
    const { ask, hear, said } = tongues();
    const work = hear({ type: "prepare", id: 77, packs: ["en-zh"] });
    void hear({ type: "stop", id: 77 });
    await work;
    expect(said.at(-1)).toMatchObject({ id: 77, name: "AbortError" });
    await ask({ type: "prepare", packs: ["en-zh"] });
    expect(await storedPacks(files)).toEqual(["en-zh"]);
  });

  it("says why when there is no connection, and tries again the next time", async () => {
    const { ask } = tongues();
    offline = true;
    await expect(ask({ type: "translate", blocks: LINES, packs: ["en-zh"], to: "zh-Hant" })).rejects.toMatchObject({ name: "TypeError" });
    offline = false;
    expect((await ask({ type: "translate", blocks: LINES, packs: ["en-zh"], to: "zh-Hant" })).value).toEqual([{ id: "a", text: expect.stringContaining("了") }]);
  });

  it("drops a network that Mozilla has replaced", async () => {
    kept.set("freedomscan-translate https://scan.test/tongues/en-zh-network.00000000.bin", new Response("an old network"));
    kept.set("freedomscan-translate https://scan.test/tongues/xx-en-network.11111111.bin", new Response("a language that is gone"));
    await tongues().ask({ type: "prepare", packs: ["zh-en"] });
    await tongues().ask({ type: "prepare", packs: ["en-zh"] });
    expect([...kept.keys()].filter((k) => /\.(0{8}|1{8})\.bin$/.test(k))).toEqual([]);
    expect(kept.size).toBe(5);
    expect(await storedPacks(files)).toEqual(["en-zh", "zh-en"]);
  });

  it("doesn't ask for a language the site doesn't have", async () => {
    files = { ...files, packs: ["en-zh", "zh-en"] };
    const page = [...LINES, { id: "b", text: "Bitte schließen Sie die Tür und das Fenster hinter sich." }];
    const { value } = await tongues().ask({ type: "translate", blocks: page, packs: ["en-zh"], to: "zh-Hant", likely: "en" });
    expect(value).toEqual([{ id: "a", text: expect.stringContaining("了") }, { id: "b", text: page[1]!.text, skipped: true }]);
    expect(asked.every((u) => u.startsWith("https://scan.test/tongues/en-zh-"))).toBe(true);
  });
});
