import { beforeEach, describe, expect, it, vi } from "vitest";
import { configure, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { DocPage } from "@freedomscan/ocr";
import type { TranslateJob } from "@freedomscan/ocr/pieces";
import { extractText, getPdfInfo } from "@freedomscan/pdf";
import { paths } from "../src/app/paths.ts";
import { needOf, type Read, type Sheet, sheetsOf, stageOf } from "../src/features/tools/translate.ts";
import type { PdfSource } from "../src/features/tools/common.tsx";
import { buildMiniPdf } from "../src/lib/miniPdf.ts";
import { forgetPacks, type Pack, preparePacks } from "../src/lib/translate/packs.ts";
import { targetFor } from "../src/lib/translate/tongues.ts";
import { pdfFile, renderApp } from "./helpers.tsx";

// The first page brings half of the PDF library with it.
configure({ asyncUtilTimeout: 30_000 });

/** The networks, as far as the tool has to do with them. */
const net = vi.hoisted(() => ({
  runs: true,
  tongue: "en" as string | null,
  tongues: null as ((text: string) => string) | null,
  prepared: [] as string[][],
  fail: false,
  asked: [] as { to: string; from?: string; likely?: string; around?: string; ids: string[] }[],
  /** Passages that would have lost a number. */
  skip: /^Order/,
  reader: { kind: "stored", bytes: 0 } as { kind: "none" } | { kind: "missing" | "stored"; bytes: number },
}));
vi.mock("@freedomscan/ocr-web/translate", async (original) => ({
  ...(await original<typeof import("@freedomscan/ocr-web/translate")>()),
  canRunNets: () => net.runs,
  storedPacks: async () => [],
  removePacks: async () => undefined,
  createWebTranslator: () => ({
    tongue: async (blocks: { text: string }[]) => net.tongues?.(blocks.map((b) => b.text).join(" ")) ?? net.tongue,
    prepare: async (packs: string[], { onProgress }: { onProgress?: (done: number) => void }) => {
      net.prepared.push(packs);
      onProgress?.(0.5);
      if (net.fail) throw new Error("offline");
    },
    translate: async (blocks: { id: string; text: string }[], { onPart, ...how }: { to: string; onPart: (said: object) => void }) => {
      net.asked.push({ ...how, ids: blocks.map((b) => b.id) });
      for (const { id, text } of blocks) onPart(net.skip.test(text) ? { id, text, skipped: true } : { id, text: `${how.to}: ${text}` });
    },
    rest: () => undefined,
  }),
}));
vi.mock("../src/lib/read/reader.ts", () => ({
  readerState: async () => net.reader,
  useReaderState: () => net.reader,
  prepareReader: async ({ onProgress }: { onProgress: (done: number) => void }) => {
    onProgress(1);
    net.reader = { kind: "stored", bytes: 29_438_547 };
  },
  forgetReader: async () => undefined,
}));
/** The head of a JPEG: enough to be put into a PDF. */
const { jpeg } = vi.hoisted(() => ({ jpeg: (w: number, h: number) => new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xc0, 0, 17, 8, h >> 8, h & 255, w >> 8, w & 255, 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1, 0xff, 0xd9])], { type: "image/jpeg" }) }));
const painted = vi.hoisted(() => [] as { language: string; texts: string[] }[]);
vi.mock("../src/lib/translate/paint.ts", () => ({
  paintPage: async (_: Blob, jobs: TranslateJob[], language: string) => {
    painted.push({ language, texts: jobs.map((j) => j.text) });
    return { picture: jpeg(1654, 2339), places: jobs.map((j) => ({ id: j.id, quad: j.lines[0]!.quad, lines: [{ text: j.text, quad: j.lines[0]!.quad }] })) };
  },
}));
vi.mock("../src/lib/pdfjs.ts", async (original) => ({
  ...(await original<typeof import("../src/lib/pdfjs.ts")>()),
  openPdf: async () => ({ getPage: async () => ({ getViewport: () => ({ width: 595, height: 842 }) }), loadingTask: { destroy: async () => undefined } }),
  renderPageToCanvas: async () => ({ canvas: { width: 1654, height: 2339, toBlob: (done: (b: Blob) => void) => done(jpeg(1654, 2339)) } }),
}));
const photos = vi.hoisted(() => ({ pages: new Map<string, unknown[]>() }));
vi.mock("../src/features/upload/ingest.ts", async (original) => ({
  ...(await original<typeof import("../src/features/upload/ingest.ts")>()),
  photoPages: async (file: File, opts: { read: () => Promise<unknown> }) => {
    await opts.read();
    const pages = photos.pages.get(file.name);
    if (!pages) throw new Error("not a picture");
    return pages;
  },
}));
const saved = vi.hoisted(() => [] as { name: string; bytes: Uint8Array }[]);
vi.mock("../src/lib/download.ts", async (original) => ({
  ...(await original<typeof import("../src/lib/download.ts")>()),
  downloadBytes: (bytes: Uint8Array, name: string) => void saved.push({ name, bytes }),
}));

const { openDocument } = await import("../src/lib/read/document.ts");
/** A letter of two passages. */
const letter = (pages = 1) => buildMiniPdf(Array.from({ length: pages }, () => ({ lines: [{ text: "Thank you for choosing this kettle." }, { text: "Order 4711-B", gap: 60 }] }))).bytes;
const manual = (pages = 1) => pdfFile("Manual.pdf", letter(pages));
/** What is read on a photo of it. */
async function written(): Promise<DocPage> {
  const doc = await openDocument(letter());
  await doc.close();
  return doc.document.pages[0]!;
}

/** The languages that are in the browser already. */
async function have(...packs: Pack[]) {
  await forgetPacks();
  if (packs.length) await preparePacks(packs);
  net.prepared.length = 0;
}
beforeEach(async () => {
  Object.assign(net, { runs: true, tongue: "en", tongues: null, fail: false, skip: /^Order/, reader: { kind: "stored", bytes: 0 } });
  await have("en-zh", "zh-en");
  photos.pages.clear();
  saved.length = painted.length = net.asked.length = 0;
});

const button = (name: string | RegExp) => screen.getByRole<HTMLButtonElement>("button", { name });
const target = () => screen.getByRole<HTMLSelectElement>("combobox", { name: /^Translate into/ });
async function open(tool: "translate-photo" | "translate-document", files: File[], prefs = {}) {
  const user = userEvent.setup();
  renderApp(paths.tool(tool), { prefs });
  await user.upload(await screen.findByTestId("tool-file-input"), files);
  return user;
}
const finished = () => waitFor(() => expect(button("Download").disabled).toBe(false));

describe("what has to be fetched for a translation", () => {
  const reader = { kind: "missing" as const, bytes: 30_000_000 };
  const none = { reader: false, packs: [] as Pack[], credit: 0 };
  const read = (text: string, tongue: string | null): Read => ({ layout: {} as DocPage, tongue, pieces: [{ id: "a", text }] as unknown as Read["pieces"] });
  const photo = (more: Partial<Sheet> = {}): Sheet => ({ ...sheetsOf([], [new File([], "a.jpg")])[0]!, ...more });
  const how = { from: null, to: "zh-Hant", front: 0 };

  it("is guessed before anything was read, and asked for once", () => {
    const work = { sheets: [photo()], reader, packs: [] as Pack[], agreed: none };
    const need = needOf(work, how, "zh-Hant");
    expect(need).toMatchObject({ reader: 30_000_000, about: true, ask: true, packs: [] });
    // Text recognition and English → Chinese together.
    expect(need.bytes).toBeGreaterThan(50_000_000);

    const agreed = { reader: true, packs: [] as Pack[], credit: need.bytes - need.reader };
    const english = [photo({ read: read("Dear Sir or Madam", "en") })];
    expect(needOf({ ...work, sheets: english, agreed }, how, "zh-Hant")).toMatchObject({ packs: ["en-zh"], ask: false });
    // It turned out to be French, which takes two of them: more than what was said.
    const french = [photo({ read: read("Madame, Monsieur", "fr") })];
    expect(needOf({ ...work, sheets: french, agreed }, how, "zh-Hant")).toMatchObject({ packs: ["fr-en", "en-zh"], ask: true, about: false });
  });

  it("is nothing for pages in the same language, and for what is here already", () => {
    const work = { sheets: [photo({ read: read("您好，謝謝您的來信。", "zh-Hant") })], reader, packs: [] as Pack[], agreed: none };
    expect(needOf(work, how, "zh-Hant")).toMatchObject({ bytes: 0, ask: false });
    expect(stageOf(work.sheets[0]!, work.sheets, how)).toBe("same");
    // The other Chinese script takes no network at all.
    expect(needOf(work, { ...how, to: "zh-Hans" }, "zh-Hant")).toMatchObject({ bytes: 0, ask: false });
    expect(needOf({ ...work, packs: ["zh-en"] }, { ...how, to: "en" }, "zh-Hant")).toMatchObject({ bytes: 0, ask: false });
  });

  it("leaves the text recognition out when a PDF has its text", () => {
    const pdf = { pages: 2, name: "a", bytes: new Uint8Array() } as unknown as PdfSource;
    const sheets = sheetsOf([pdf], []).map((s) => ({ ...s, scan: false, read: read("Dear Sir or Madam", "en") }));
    expect(needOf({ sheets, reader, packs: [], agreed: none }, how, "en")).toMatchObject({ reader: 0, packs: ["en-zh"], ask: true });
  });

  it("goes into the language of the app, or into the one from last time", () => {
    expect(targetFor("ja", null, "zh-Hant")).toBe("zh-Hant");
    expect(targetFor("zh-Hans", null, "zh-Hant")).toBe("en");
    expect(targetFor("en", null, "en")).toBe("zh-Hant");
    expect(targetFor("en", "ja", "zh-Hant")).toBe("ja");
    expect(targetFor("ja", "ja", "zh-Hant")).toBe("zh-Hant");
  });
});

describe("the translate tools", () => {
  it("ask before the first download, then set the whole PDF in the other language", async () => {
    await have();
    const user = await open("translate-document", [manual(2)]);
    const ask = await screen.findByRole("group", { name: /^For English, one download first: 3\d(\.\d)?\sMB/ });
    // Nothing is done yet that could be taken along without it.
    expect(within(ask).queryByRole("button", { name: "Leave those pages" })).toBeNull();
    within(ask).getByText(/stays on this device/);
    expect(net.prepared).toEqual([]);

    await user.click(within(ask).getByRole("button", { name: "Download and translate" }));
    await finished();
    expect(net.prepared).toEqual([["en-zh"]]);
    expect(painted).toHaveLength(2);
    expect(painted[0]!.language).toBe("zh-Hant");
    // Both pages are one paper: a name is written the same way on each of them.
    expect(net.asked[0]!.around).toContain("Thank you");
    // An order number the network would have changed stays as it is printed, and the screen says so.
    screen.getByText("1 passage stayed as printed");

    await user.click(button("Download"));
    await waitFor(() => expect(saved).toHaveLength(1));
    expect(saved[0]!.name).toBe("Manual (Traditional Chinese).pdf");
    expect((await getPdfInfo(saved[0]!.bytes)).pages).toHaveLength(2);
    const [first] = await extractText(saved[0]!.bytes);
    expect(first!.text).toContain("zh-Hant: Thank you for choosing this kettle.");
    expect(first!.text).toContain("Order 4711-B");
  });

  it("show the original, the translation, or both side by side", async () => {
    const user = await open("translate-document", [manual()]);
    await finished();
    screen.getByAltText("Page 1 in Traditional Chinese");
    await user.click(screen.getByRole("radio", { name: "Original" }));
    screen.getByAltText("Original");
    await user.click(screen.getByRole("radio", { name: "Side by side" }));
    const pair = screen.getByText("zh-Hant: Thank you for choosing this kettle.").closest("li")!;
    within(pair).getByText("Thank you for choosing this kettle.");
    // What stayed as it was has no second side.
    expect(screen.queryByText("Order 4711-B")).toBeNull();
  });

  it("ask again for a page in another language, which may stay as it is", async () => {
    await have("en-zh");
    const page = await written();
    const picture = { bytes: new Uint8Array(await jpeg(1000, 1414).arrayBuffer()), width: 1000, height: 1414, dpi: 120, read: page };
    // Long enough to tell its language by itself.
    const japanese = { ...page, lines: [], blocks: page.blocks.map((b) => ({ ...b, ...("text" in b ? { text: "市民農園の利用案内".repeat(30) } : {}) })) };
    photos.pages.set("en.jpg", [picture]).set("ja.jpg", [{ ...picture, read: japanese }]);
    net.tongues = (text) => (text.includes("農園") ? "ja" : "en");
    const file = (name: string) => new File([jpeg(10, 14)], name, { type: "image/jpeg" });
    const user = await open("translate-photo", [file("en.jpg"), file("ja.jpg")]);
    const ask = await screen.findByRole("group", { name: /^For Japanese, one download first/ });
    // The first page is done by then: it isn't held back.
    await user.click(within(ask).getByRole("button", { name: "Leave those pages" }));
    await finished();
    expect(net.prepared).toEqual([]);
    expect(painted).toHaveLength(1);
    await user.click(button("Next page"));
    await screen.findByText("This page stayed in Japanese");
    // Another language is another question.
    await user.selectOptions(target(), "zh-Hans");
    await screen.findByRole("group", { name: /^For Japanese, one download first/ });
  });

  it("translate again into another language, and remember it", async () => {
    const user = await open("translate-document", [manual()]);
    await finished();
    expect(target().value).toBe("zh-Hant");
    await user.selectOptions(target(), "zh-Hans");
    await waitFor(() => expect(painted.map((p) => p.language)).toEqual(["zh-Hant", "zh-Hans"]));
    expect(JSON.parse(localStorage.getItem("fs.prefs")!)).toMatchObject({ translateTo: "zh-Hans" });
    // Back again: it was done already.
    await user.selectOptions(target(), "zh-Hant");
    await finished();
    expect(painted).toHaveLength(2);
  });

  it("read photos, one after the other, and give pictures back", async () => {
    const page = await written();
    const picture = { bytes: new Uint8Array(await jpeg(1000, 1414).arrayBuffer()), width: 1000, height: 1414, dpi: 120, read: page };
    // An open book is two pages.
    photos.pages.set("sign.jpg", [picture]).set("book.jpg", [picture, picture]);
    const file = (name: string) => new File([jpeg(10, 14)], name, { type: "image/jpeg" });
    const user = await open("translate-photo", [file("sign.jpg"), file("book.jpg")]);
    await screen.findByText("Page 1 of 3");
    await finished();
    expect(painted).toHaveLength(3);
    await user.click(button("Download"));
    await waitFor(() => expect(saved.map((s) => s.name)).toEqual(["sign (Traditional Chinese).zip"]));
  });

  it("say which page didn't work, and give out the others", async () => {
    photos.pages.set("a.jpg", [{ bytes: new Uint8Array(await jpeg(1000, 1414).arrayBuffer()), width: 1000, height: 1414, dpi: 120, read: await written() }]);
    const file = (name: string) => new File([jpeg(10, 14)], name, { type: "image/jpeg" });
    const user = await open("translate-photo", [file("a.jpg"), file("broken.jpg")]);
    await screen.findByText("Page 2 wasn't translated");
    await finished();
    // Another try, with a photo that can be opened by now.
    photos.pages.set("broken.jpg", photos.pages.get("a.jpg")!);
    await user.click(button("Try again"));
    await waitFor(() => expect(painted).toHaveLength(2));
    expect(screen.queryByText("Page 2 wasn't translated")).toBeNull();
  });

  it("say why there is nothing to translate", async () => {
    net.tongue = "zh-Hant";
    const user = await open("translate-document", [manual()]);
    // Chinese for somebody who uses the app in English: into English, that is.
    await finished();
    expect(target().value).toBe("en");
    await user.selectOptions(target(), "zh-Hant");
    await screen.findByText("This page is already in Traditional Chinese");
    expect(button("Download").disabled).toBe(true);
    expect(button("Swap languages").disabled).toBe(true);
  });

  it("say so when nobody speaks the language here", async () => {
    net.tongue = "ar";
    await open("translate-document", [manual()]);
    await screen.findByText("Arabic can't be translated here");
    expect(net.prepared).toEqual([]);
  });

  it("say when the download failed, and try again", async () => {
    await have();
    net.fail = true;
    const user = await open("translate-document", [manual()]);
    await user.click(await screen.findByRole("button", { name: "Download and translate" }));
    await screen.findByText("The download didn't finish");
    net.fail = false;
    await user.click(button("Try again"));
    await finished();
  });

  it("don't promise what an old browser can't do", async () => {
    net.runs = false;
    renderApp(paths.tool("translate-photo"));
    await screen.findByText(/^This browser is too old to translate/);
    expect(screen.queryByTestId("tool-file-input")).toBeNull();
  });
});

describe("languages that were downloaded", () => {
  it("are listed in the settings and can be removed", async () => {
    const user = userEvent.setup();
    renderApp(paths.settings("storage"));
    const row = await screen.findByText(/English → Chinese, Chinese → English · uses 6\d MB/);
    await user.click(button("Remove: Languages for translating"));
    await waitFor(() => expect(row.isConnected).toBe(false));
    screen.getByText("The languages were removed");
  });
});
