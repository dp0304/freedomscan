/** Pages in a script that the reader for every page doesn't know: what is asked, fetched and read again. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { configure, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { DocPage } from "@freedomscan/ocr";
import type { TranslateJob } from "@freedomscan/ocr/pieces";
import { extractText } from "@freedomscan/pdf";
import { paths } from "../src/app/paths.ts";
import type { Prefs } from "../src/app/prefs.ts";
import type { LocalDocRecord } from "../src/data/local-source.ts";
import { MemoryStore } from "../src/data/store.ts";
import { needOf, type Read, type Sheet, sheetsOf, stageOf } from "../src/features/tools/translate.ts";
import { onlyRead, readPictures } from "../src/features/upload/recognize.ts";
import { jpegPagesToPdf } from "../src/lib/jpegPdf.ts";
import { fetchScript, forgetScripts, isUnread, lackOf, scriptsHere, scriptSize } from "../src/lib/read/scripts.ts";
import type { Pack } from "../src/lib/translate/packs.ts";
import { pdfFile, renderApp, samplePdf } from "./helpers.tsx";

// The first page brings half of the PDF library with it.
configure({ asyncUtilTimeout: 30_000 });

/** The readers for other scripts, without their networks. `keeps`: the browser has a cache for them. */
const store = vi.hoisted(() => ({ here: new Set<string>(), fetched: [] as string[], fail: false, keeps: true }));
vi.mock("virtual:freedomscan-scripts", () => {
  const file = (id: string, download: number) => ({ url: `/reader/${id}.bin`, download, bytes: 2 * download, sha256: "" });
  return { default: { kore: file("kore", 8_300_000), cyrl: file("cyrl", 7_300_000), thai: file("thai", 7_200_000) } };
});
vi.mock("@freedomscan/ocr-web/scripts", async (original) => ({
  ...(await original<typeof import("@freedomscan/ocr-web/scripts")>()),
  storedScripts: async () => (store.keeps ? [...store.here] : null),
  loadScript: async (id: string, _files: unknown, { onProgress }: { onProgress?: (done: number) => void }) => {
    store.fetched.push(id);
    onProgress?.(0.5);
    if (store.fail) throw new TypeError("Failed to fetch");
    if (store.keeps) store.here.add(id);
    return new Uint8Array();
  },
  removeScripts: async () => store.here.clear(),
}));

/** The reader for every page: `pages` is what it makes of each of them, with the readers that are here. */
const reader = vi.hoisted(() => ({ pages: [] as ((scripts: readonly string[]) => unknown)[], read: [] as number[] }));
vi.mock("../src/lib/read/reader.ts", () => ({
  readerState: async () => ({ kind: "stored", bytes: 29_438_547 }),
  useReaderState: () => ({ kind: "stored", bytes: 29_438_547 }),
  prepareReader: async () => undefined,
  forgetReader: async () => undefined,
  readPicture: async (_picture: unknown, { page = 1 }: { page?: number }) => {
    reader.read.push(page);
    return { ...(reader.pages[page - 1]!(await scriptsHere()) as DocPage), page };
  },
}));
vi.mock("@freedomscan/pdf/pdfjs", async (original) => ({
  ...(await original<typeof import("@freedomscan/pdf/pdfjs")>()),
  createPdfjsRasterizer: () => ({ renderPage: async () => ({ width: 1, height: 1, data: new Uint8ClampedArray(4) }), dispose: async () => undefined }),
}));
const saved = vi.hoisted(() => [] as { name: string; bytes: Uint8Array }[]);
vi.mock("../src/lib/download.ts", async (original) => ({
  ...(await original<typeof import("../src/lib/download.ts")>()),
  downloadBytes: (bytes: Uint8Array, name: string) => void saved.push({ name, bytes }),
}));

// ------------------------------------------------------------------------ the translator's networks
const net = vi.hoisted(() => ({ prepared: [] as string[][] }));
vi.mock("@freedomscan/ocr-web/translate", async (original) => ({
  ...(await original<typeof import("@freedomscan/ocr-web/translate")>()),
  canRunNets: () => true,
  storedPacks: async () => [],
  removePacks: async () => undefined,
  createWebTranslator: () => ({
    tongue: async (blocks: { text: string }[]) => (/[가-힣]/.test(blocks.map((b) => b.text).join(" ")) ? "ko" : "en"),
    prepare: async (packs: string[]) => void net.prepared.push(packs),
    translate: async (blocks: { id: string; text: string }[], { to, onPart }: { to: string; onPart: (said: object) => void }) => {
      for (const { id, text } of blocks) onPart({ id, text: `${to}: ${text}` });
    },
    rest: () => undefined,
  }),
}));
/** The head of a JPEG: enough to be put into a PDF. */
const { jpeg } = vi.hoisted(() => ({ jpeg: (w: number, h: number) => new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xc0, 0, 17, 8, h >> 8, h & 255, w >> 8, w & 255, 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1, 0xff, 0xd9])], { type: "image/jpeg" }) }));
const painted = vi.hoisted(() => [] as string[][]);
vi.mock("../src/lib/translate/paint.ts", () => ({
  paintPage: async (_: Blob, jobs: TranslateJob[]) => {
    painted.push(jobs.map((j) => j.text));
    return { picture: jpeg(1000, 1414), places: jobs.map((j) => ({ id: j.id, quad: j.lines[0]!.quad, lines: [{ text: j.text, quad: j.lines[0]!.quad }] })) };
  },
}));
const photos = vi.hoisted(() => ({ made: 0, pages: new Map<string, ((scripts: readonly string[]) => unknown)[]>() }));
vi.mock("../src/features/upload/ingest.ts", async (original) => ({
  ...(await original<typeof import("../src/features/upload/ingest.ts")>()),
  photoPages: async (file: File) => {
    photos.made++;
    const bytes = new Uint8Array(await jpeg(1000, 1414).arrayBuffer());
    const here = await scriptsHere();
    return photos.pages.get(file.name)!.map((page) => ({ bytes, width: 1000, height: 1414, dpi: 120, read: page(here) }));
  },
}));

// -------------------------------------------------------------------------------------- the pages
const { openDocument } = await vi.importActual<typeof import("../src/lib/read/document.ts")>("../src/lib/read/document.ts");
const LETTER = ["안녕하십니까. 새해 복 많이 받으시고 늘 건강하시기를 기원합니다.", "지난해 저희 재단의 도서관 사업에 보내 주신 따뜻한 관심에 깊이 감사드립니다."];
const ENGLISH = ["Dear friends of the library, thank you for your support.", "We opened three reading rooms for children last year."];

/** What was read on a page with these lines. (The PDF is only for the places: its font has no Korean.) */
async function page(lines: readonly string[], wants?: DocPage["wants"]): Promise<DocPage> {
  const doc = await openDocument(samplePdf(lines.map((_, i) => `LINE${i}X`)));
  await doc.close();
  const text = lines.reduce((s, line, i) => s.replaceAll(`LINE${i}X`, line), JSON.stringify(doc.document.pages[0]));
  return { ...(JSON.parse(text) as DocPage), languages: [/[가-힣]/.test(text) ? "ko" : "en"], ...(wants ? { wants } : {}) };
}
/** In Korean from top to bottom: scraps, as long as nobody here reads it. */
async function korean() {
  const [scraps, letter] = [await page(["O|8 '", "7."], "kore"), await page(LETTER)];
  return (scripts: readonly string[]) => (scripts.includes("kore") ? letter : scraps);
}
/** In English, with a line of Korean on it. */
async function mixed() {
  const [part, whole] = [await page(ENGLISH, "kore"), await page([...ENGLISH, LETTER[0]!])];
  return (scripts: readonly string[]) => (scripts.includes("kore") ? whole : part);
}
const PICTURE = { bytes: new Uint8Array(await jpeg(1240, 1754).arrayBuffer()), width: 1240, height: 1754, dpi: 150 };
const scan = (name = "scan_001.pdf") => pdfFile(name, jpegPagesToPdf(reader.pages.map(() => PICTURE), ""));

beforeEach(async () => {
  Object.assign(store, { fail: false, keeps: true });
  await forgetScripts();
  photos.pages.clear();
  store.fetched.length = reader.pages.length = reader.read.length = saved.length = net.prepared.length = painted.length = 0;
  photos.made = 0;
});

const question = (name: RegExp) => screen.findByRole("group", { name });
const click = (name: string | RegExp) => userEvent.click(screen.getByRole("button", { name }));
async function open(tool: "extract-text" | "pdf-to-word" | "translate-photo", files: File[]) {
  renderApp(paths.tool(tool));
  await userEvent.upload(await screen.findByTestId("tool-file-input"), files);
}

describe("a page in another script", () => {
  it("is read after one question", async () => {
    reader.pages.push(await korean());
    await open("extract-text", [scan()]);
    const ask = await question(/^This page looks Korean$/);
    within(ask).getByText(/one-time download of (7\.9|8\.3)\sMB/);
    expect(store.fetched).toEqual([]);
    await userEvent.click(within(ask).getByRole("button", { name: "Download and read" }));
    const text = await screen.findByRole("article", { name: "Result" });
    expect(text.textContent).toContain(LETTER[1]);
    expect(store.fetched).toEqual(["kore"]);
    // Once with the reader for every page, once with the other one.
    expect(reader.read).toEqual([1, 1]);
  });

  it("stays a picture when the answer is no, and asks once more when somebody wants its text", async () => {
    reader.pages.push(await korean());
    await open("extract-text", [scan()]);
    await question(/looks Korean/);
    await click("Not now");
    // The scraps the other reader found are no text.
    await screen.findByText("1 page is a picture that was not read.");
    expect(screen.queryByRole("article", { name: "Result" })).toBeNull();
    await click("Read the text");
    await question(/looks Korean/);
    await click("Download and read");
    await screen.findByRole("article", { name: "Result" });
    // What was known already didn't have to be read before the question.
    expect(reader.read).toEqual([1, 1]);
  });

  it("gives what can be read of it, and says that the rest is missing", async () => {
    reader.pages.push(await mixed());
    await open("extract-text", [scan()]);
    await question(/looks Korean/);
    await click("Not now");
    const text = await screen.findByRole("article", { name: "Result" });
    expect(text.textContent).toContain("three reading rooms");
    screen.getByText("Part of this looks Korean and was not read.");
    await click("Read the text");
    await question(/looks Korean/);
    await click("Download and read");
    await waitFor(() => expect(screen.getByRole("article", { name: "Result" }).textContent).toContain(LETTER[0]));
    expect(screen.queryByText(/was not read/)).toBeNull();
  });

  it("asks about each script by itself, about the one on most pages first", async () => {
    const russian = await page(ENGLISH, "cyrl");
    reader.pages.push(() => russian, await korean(), await korean());
    await open("extract-text", [scan()]);
    await question(/^2 pages look Korean$/);
    await click("Download and read");
    await question(/^This page looks Russian or Ukrainian$/);
    await click("Not now");
    await screen.findByRole("article", { name: "Result" });
    // Only the pages that wait for the reader are read again.
    expect(reader.read).toEqual([1, 2, 3, 2, 3]);
  });

  it("isn't asked about when this site has no reader for it", async () => {
    reader.pages.push(() => greek);
    const greek = await page(ENGLISH, "grek");
    await open("extract-text", [scan()]);
    await screen.findByRole("article", { name: "Result" });
    expect(screen.queryByText(/Greek/)).toBeNull();
  });

  it("goes into a Word file, and the tool says what is missing in it", async () => {
    reader.pages.push(await mixed());
    await open("pdf-to-word", [scan()]);
    await userEvent.click(await screen.findByRole("button", { name: "Convert to Word" }));
    await question(/looks Korean/);
    await click("Convert without reading");
    await screen.findByText("Part of this looks Korean and was not read.");
  });
});

describe("documents on their way into the library", () => {
  const added = async (s: MemoryStore) => (await s.getAll<LocalDocRecord>("documents")).filter((d) => !d.sample);
  const kept = () => (JSON.parse(localStorage.getItem("fs.prefs") ?? "{}") as Partial<Prefs>).withoutScripts ?? [];
  async function add(file: File, app: { store?: MemoryStore; prefs?: Partial<Prefs> } = {}) {
    const { store: into, unmount } = renderApp("/documents", { ...app, prefs: { readText: true, ...app.prefs } });
    const [upload] = await screen.findAllByRole("button", { name: "Upload" });
    await userEvent.click(upload!);
    await userEvent.upload(await screen.findByTestId("upload-input"), [file]);
    await click("Save");
    return { into, unmount };
  }

  it("ask for the reader they lack, and can be found by what they say", async () => {
    reader.pages.push(await korean());
    const { into } = await add(scan());
    await question(/looks Korean/);
    await click("Download and read");
    await waitFor(async () => expect((await added(into))[0]?.versionNumber).toBe(2));
    const [doc] = await added(into);
    expect(doc!.text[0]!.text).toContain("도서관");
    expect(doc!.language).toBe("ko");
    const pdf = new Uint8Array((await into.get<ArrayBuffer>("files", `${doc!.id}@2`))!);
    expect((await extractText(pdf))[0]!.text).toContain("도서관");
  });

  it("are saved as they are when the answer is no, and don't ask again", async () => {
    reader.pages.push(await korean());
    const first = await add(scan());
    await question(/looks Korean/);
    await click("Not now");
    await waitFor(async () => expect(await added(first.into)).toHaveLength(1));
    // Named by its file: the scraps say nothing.
    expect((await added(first.into))[0]).toMatchObject({ title: "scan 001", versionNumber: 1, text: [], needsReview: false });
    expect(kept()).toEqual(["kore"]);
    first.unmount();

    await add(scan("scan_002.pdf"), { store: first.into, prefs: { withoutScripts: ["kore"] } });
    await waitFor(async () => expect(await added(first.into)).toHaveLength(2));
    expect(store.fetched).toEqual([]);
  });

  it("are saved all the same when the download fails", async () => {
    reader.pages.push(await korean());
    store.fail = true;
    const { into } = await add(scan());
    await question(/looks Korean/);
    await click("Download and read");
    await waitFor(async () => expect(await added(into)).toHaveLength(1));
    await screen.findByText(/The text reader couldn’t be downloaded/);
    // That was no answer: the next one asks again.
    expect(kept()).toEqual([]);
  });

  it("can be read later on their page, unless the answer is no once more", async () => {
    reader.pages.push(await korean());
    const { into, unmount } = await add(scan(), { prefs: { readText: false } });
    await waitFor(async () => expect(await added(into)).toHaveLength(1));
    unmount();
    const [doc] = await added(into);
    renderApp(paths.doc(doc!.id), { store: into });
    await userEvent.click(await screen.findByRole("button", { name: "Recognize text" }));
    await question(/looks Korean/);
    await click("Not now");
    const again = await screen.findByRole("button", { name: "Recognize text" });
    expect((await added(into))[0]!.versionNumber).toBe(1);
    await userEvent.click(again);
    await question(/looks Korean/);
    await click("Download and read");
    await waitFor(async () => expect((await added(into))[0]!.versionNumber).toBe(2));
    expect((await added(into))[0]!.text[0]!.text).toContain("도서관");
  });

  it("read photographed pages a second time, only those that lacked it", async () => {
    const [russian, english] = [await page(ENGLISH, "cyrl"), await page(ENGLISH)];
    reader.pages.push(await korean(), () => english, () => russian);
    const picture = () => ({ picture: { width: 1, height: 1, data: new Uint8ClampedArray(4) }, dpi: 150 });
    const again = vi.fn(async () => [picture(), picture(), picture()]);
    const asked: string[] = [];
    const learn = async ({ script }: { script: "kore" | "cyrl" | string }) => {
      asked.push(script);
      if (script === "kore") await fetchScript("kore");
      return script === "kore";
    };
    const read = await readPictures([picture(), picture(), picture()], { signal: new AbortController().signal, learn }, again);
    expect(asked).toEqual(["kore", "cyrl"]);
    expect(reader.read).toEqual([1, 2, 3, 1]);
    expect(again).toHaveBeenCalledTimes(1);
    expect(read[0]!.wants).toBeUndefined();
    // Nobody to ask: read as far as it goes.
    expect(await readPictures([picture()], { signal: new AbortController().signal }, again)).toHaveLength(1);
    expect(again).toHaveBeenCalledTimes(1);
  });

  it("don't take scraps for text", async () => {
    const [scraps, part, blank] = [await page(["O|8 '"], "kore"), await page(ENGLISH, "kore"), await page(["7."])];
    expect([scraps, part, blank].map(isUnread)).toEqual([true, false, false]);
    expect(onlyRead([{ ...PICTURE, read: scraps }, { ...PICTURE, read: part }, PICTURE]).map((p) => p.read)).toEqual([undefined, part, undefined]);
  });
});

describe("a translation from another script", () => {
  const file = (name: string) => new File([jpeg(10, 14)], name, { type: "image/jpeg" });
  const none = { reader: false, packs: [] as Pack[], credit: 0 };
  const how = { from: null, to: "zh-Hant", front: 0 };
  const sheet = (layout: DocPage, more: Partial<Read> = {}): Sheet => ({ ...sheetsOf([], [new File([], "a.jpg")])[0]!, read: { layout, pieces: [], tongue: null, lacks: layout.wants ?? null, ...more } });

  it("counts the reader for it among the downloads, where there is a way from there", async () => {
    const work = { reader: { kind: "stored" as const, bytes: 1 }, packs: ["en-zh"] as Pack[], agreed: none };
    const kore = sheet(await page(["O|8 '"], "kore"), { tongue: "ko" });
    const need = needOf({ ...work, sheets: [kore] }, how, "zh-Hant");
    expect(need).toMatchObject({ reader: 0, scripts: ["kore"], packs: ["ko-en"], tongues: ["ko"], ask: true, about: false });
    expect(need.bytes).toBeGreaterThan(scriptSize("kore") + 20_000_000);
    expect(stageOf(kore, [kore], how)).toBe("read");
    // Agreed: nothing more to ask, also after the reader has come and the page is unread again.
    const agreed = { ...none, reader: true, scripts: need.scripts, packs: need.packs };
    expect(needOf({ ...work, sheets: [kore], agreed }, how, "zh-Hant").ask).toBe(false);

    // Thai can't be translated here: a reader for it would be of no use.
    const thai = sheet(await page(["O|8 '"], "thai"), { tongue: "th" });
    expect(needOf({ ...work, sheets: [thai] }, how, "zh-Hant")).toMatchObject({ scripts: [], bytes: 0, ask: false });
    expect(stageOf(thai, [thai], how)).toBe("strange");
    // Into Korean: whoever wants that reads the page as it is.
    expect(stageOf(kore, [kore], { ...how, to: "ko" })).toBe("same");
    // "Leave those pages."
    expect(stageOf(kore, [kore], { ...how, without: ["ko"] })).toBe("left");
    expect(needOf({ ...work, sheets: [kore] }, { ...how, without: ["ko"] }, "zh-Hant").ask).toBe(false);
  });

  it("asks once, reads the photos again, and puts every page of an open book in its place", async () => {
    const english = await page(ENGLISH);
    photos.pages.set("book.jpg", [await korean(), () => english, await korean()]);
    await open("translate-photo", [file("book.jpg")]);
    const ask = await question(/one download first/);
    await userEvent.click(within(ask).getByRole("button", { name: "Download and translate" }));
    await waitFor(() => expect(screen.getByRole<HTMLButtonElement>("button", { name: "Download" }).disabled).toBe(false));
    await waitFor(() => expect(painted).toHaveLength(3));
    expect(store.fetched).toEqual(["kore"]);
    // The photo is developed again, once for all its pages.
    expect(photos.made).toBe(2);
    screen.getByText("Page 1 of 3");
    expect(painted.map((p) => (p.join(" ").includes("도서관") ? "ko" : "en")).sort()).toEqual(["en", "ko", "ko"]);
  });
});

describe("the readers in this browser", () => {
  it("are listed in the settings once they are here, and can be removed", async () => {
    await fetchScript("kore");
    await fetchScript("thai");
    renderApp(paths.settings("storage"));
    const row = (await screen.findByText("Text recognition in more languages")).closest<HTMLElement>(".fs-row")!;
    expect(row.textContent).toMatch(/Korean, Thai · uses 1\d(\.\d)?\sMB/);
    await click("Remove: Text recognition in more languages");
    await waitFor(() => expect(row.isConnected).toBe(false));
    expect(await scriptsHere()).toEqual([]);
    screen.getByText("Text recognition in more languages was removed");
  });

  it("stay as long as the tab where the browser keeps nothing", async () => {
    store.keeps = false;
    expect(await scriptsHere()).toEqual([]);
    await fetchScript("kore");
    expect(await scriptsHere()).toEqual(["kore"]);
    expect(await lackOf([await page(ENGLISH, "kore")])).toBeNull();
    expect(await lackOf([await page(ENGLISH, "thai")])).toEqual({ script: "thai", pages: 1 });
  });
});
