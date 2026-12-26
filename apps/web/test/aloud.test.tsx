import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { DocPage, OcrDocument, TextBlock, TextLine } from "@freedomscan/ocr";
import { cuts, sentencesOf, type Sentence } from "../src/features/document/aloud/sentences.ts";
import { Speaker, type SpeakerState } from "../src/features/document/aloud/speaker.ts";
import { mainLanguage, voiceFor, voicesFor } from "../src/features/document/aloud/voices.ts";
import { LocalDataSource } from "../src/data/local-source.ts";
import { MemoryStore } from "../src/data/store.ts";
import { buildMiniPdf } from "../src/lib/miniPdf.ts";
import { renderApp } from "./helpers.tsx";

const pieces = (text: string) => cuts(text).map(([a, b]) => text.slice(a, b).trim());

describe("where a sentence ends", () => {
  it("knows the marks of both scripts, and what only looks like an end", () => {
    expect(pieces("租金每月 28,000 元。押金兩個月！可以養貓嗎？可以。")).toEqual(["租金每月 28,000 元。", "押金兩個月！", "可以養貓嗎？", "可以。"]);
    expect(pieces("Mr. Lee pays 3.50 a day. See No. 5 on page 2. Thank you.")).toEqual(["Mr. Lee pays 3.50 a day.", "See No. 5 on page 2.", "Thank you."]);
    expect(pieces("Invoice no. INV-20418")).toEqual(["Invoice no. INV-20418"]);
    expect(pieces("1. Keep the key. 2. Lock the door.")).toEqual(["1. Keep the key.", "2. Lock the door."]);
    expect(pieces("他說：「好。」然後就走了。")).toEqual(["他說：「好。」", "然後就走了。"]);
    // A line of dots and dashes says nothing.
    expect(pieces("……\n———\n")).toEqual([]);
  });

  it("cuts a long one into breaths, and loses nothing of it", () => {
    const long = `${"出租人應於租賃期間保持房屋合於約定使用之狀態，".repeat(6)}並負擔修繕。`;
    expect(pieces(long).length).toBeGreaterThan(2);
    expect(Math.max(...pieces(long).map((p) => p.length))).toBeLessThanOrEqual(48);
    expect(pieces(long).join("")).toBe(long);
    const words = "the tenant keeps the rooms clean and tells the owner about every damage at once ".repeat(5).trim();
    expect(Math.max(...pieces(words).map((p) => p.length))).toBeLessThanOrEqual(150);
    // Between two words, never in the middle of one.
    expect(pieces(words).join(" ")).toBe(words);
  });
});

const spans = (text: string) => Array.from(text).flatMap((_, i, all) => [i / all.length, (i + 1) / all.length]);
const line = (text: string, y: number): TextLine => ({ text, bounds: [100, y, 500, y + 20], spans: spans(text) }) as unknown as TextLine;
const block = (role: TextBlock["role"], text: string, lines: number[]): TextBlock => ({ id: `b${lines[0]}`, type: "text", role, text, lines, box: [0, 0, 1, 1] }) as unknown as TextBlock;
const cell = (row: number, column: number, text: string) => ({ row, column, text, lines: [], box: [100 * column, 400 + 20 * row, 100 * column + 90, 418 + 20 * row] });

describe("a document as somebody would read it out", () => {
  const lines = [line("向上路房屋租賃契約", 10), line("租金每月二萬八千元。押金五萬", 100), line("六千元。", 130), line("Please pay on time every month.", 200), line("第 1 頁", 800)];
  const page = {
    page: 1, width: 600, height: 1000, lines, languages: ["zh-Hant"],
    blocks: [block("header", lines[0]!.text, [0]), block("paragraph", "租金每月二萬八千元。押金五萬六千元。", [1, 2]), block("paragraph", lines[3]!.text, [3]), { id: "t", type: "table", rows: 3, columns: 2, cells: [cell(1, 1, "12,000"), cell(0, 0, "項目"), cell(0, 1, "金額"), cell(1, 0, "管理費")], box: [0, 0, 1, 1] }, block("pageNumber", lines[4]!.text, [4])],
  } as unknown as DocPage;
  const all = sentencesOf({ pages: [page] } as OcrDocument);

  it("leaves out what stands on every page, and reads a table row by row", () => {
    expect(all.map((s) => s.text)).toEqual(["租金每月二萬八千元。", "押金五萬六千元。", "Please pay on time every month.", "項目，金額", "管理費，12,000"]);
  });

  it("reads the same page three times rather than nothing", () => {
    const copy = { ...page, blocks: [block("header", lines[1]!.text, [1])] } as DocPage;
    expect(sentencesOf({ pages: [copy, copy, copy] } as OcrDocument)).toHaveLength(6);
  });

  it("knows the language of every sentence", () => {
    expect(all.map((s) => s.lang)).toEqual(["zh-Hant", "zh-Hant", "en", "zh-Hant", "zh-Hant"]);
    expect(mainLanguage(all)).toBe("zh-Hant");
  });

  it("knows where each one stands, also over the end of a line", () => {
    const [first, second] = all;
    expect(first!.boxes).toHaveLength(1);
    expect(first!.boxes[0]![0]).toBeCloseTo(100 / 600);
    expect(first!.boxes[0]![2]).toBeCloseTo((100 + (400 * 10) / 14) / 600);
    expect(second!.boxes).toHaveLength(2);
    expect(second!.boxes[1]![1]).toBeCloseTo(0.13);
  });

  it("knows which letters of the text it is, without the blanks around it, or which row", () => {
    expect(all.map((s) => s.part)).toEqual([{ block: "b1", start: 0, end: 10 }, { block: "b1", start: 10, end: 18 }, { block: "b3", start: 0, end: 31 }, { block: "t", row: 0 }, { block: "t", row: 1 }]);
    const apart = sentencesOf({ pages: [{ ...page, blocks: [block("paragraph", " First one. Then two.\nAnd three ", [3])] }] } as OcrDocument);
    expect(apart.map(({ text, part }) => [text, "start" in part && " First one. Then two.\nAnd three ".slice(part.start, part.end)])).toEqual([["First one.", "First one."], ["Then two.", "Then two."], ["And three", "And three"]]);
  });
});

const voice = (name: string, lang: string, localService = true): SpeechSynthesisVoice => ({ name, lang, localService, voiceURI: name, default: false });
const MAC = [voice("Albert", "en-US"), voice("Eddy (English (US))", "en-US"), voice("Samantha", "en-US"), voice("Daniel", "en-GB"), voice("Sinji", "zh-HK"), voice("Tingting", "zh-CN"), voice("Meijia", "zh-TW"), voice("Google 國語（臺灣）", "zh-TW", false), voice("Google Deutsch", "de-DE", false)];

describe("which voice reads", () => {
  it("takes one of this device in the way the text is written, and no joke", () => {
    expect(voiceFor("zh-Hant", MAC, {})?.name).toBe("Meijia");
    expect(voiceFor("zh-Hans", MAC, {})?.name).toBe("Tingting");
    expect(voiceFor("en", MAC, {})?.name).toBe("Samantha");
    expect(voiceFor("en", MAC, {}, ["en-GB", "en"])?.name).toBe("Daniel");
    expect(voiceFor("zh-Hant", MAC, {}, ["zh-HK"])?.name).toBe("Sinji");
    expect(voicesFor("en", MAC).at(-1)?.name).toBe("Albert");
  });

  it("never sends the words away unless somebody chose that", () => {
    expect(voiceFor("de", MAC, {})).toBeNull();
    expect(voicesFor("de", MAC).map((v) => v.name)).toEqual(["Google Deutsch"]);
    expect(voiceFor("de", MAC, { de: "Google Deutsch" })?.name).toBe("Google Deutsch");
    expect(voicesFor("zh-Hant", MAC).at(-1)?.localService).toBe(false);
  });
});

/** Says nothing; the test decides when a sentence is over. */
class Synth {
  said: SpeechSynthesisUtterance[] = [];
  cancelled = 0;
  voices: SpeechSynthesisVoice[] = MAC;
  getVoices = () => this.voices;
  speak = (u: SpeechSynthesisUtterance) => void this.said.push(u);
  cancel = () => void this.cancelled++;
  addEventListener() {}
  removeEventListener() {}
  get texts() {
    return this.said.map((u) => u.text);
  }
  end() {
    act(() => this.said.at(-1)!.onend?.({} as SpeechSynthesisEvent));
  }
}
class Utterance {
  text: string;
  voice: SpeechSynthesisVoice | null = null;
  lang = "";
  rate = 1;
  onend: (() => void) | null = null;
  onerror: ((e: { error: string }) => void) | null = null;
  constructor(text: string) {
    this.text = text;
  }
}
let synth: Synth;
beforeEach(() => {
  synth = new Synth();
  vi.stubGlobal("speechSynthesis", synth);
  vi.stubGlobal("SpeechSynthesisUtterance", Utterance);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("the speaker", () => {
  const list = ["One.", "二。", "Three.", "vier"].map((text, i): Sentence => ({ text, lang: ["en", "zh-Hant", "en", "de"][i]!, page: 1, boxes: [], part: { block: `p1b${i}`, start: 0, end: text.length } }));
  function speaker() {
    vi.useFakeTimers();
    let state: SpeakerState = { at: 0, playing: false, failed: false };
    const s = new Speaker(synth, list, (lang) => voiceFor(lang, MAC, {}), (next) => (state = next));
    return { s, state: () => state };
  }

  it("reads one after another, each in its language, and passes over what nobody here can read", () => {
    const { s, state } = speaker();
    s.play();
    vi.advanceTimersByTime(50);
    expect(synth.texts).toEqual(["One."]);
    synth.end();
    synth.end();
    expect(synth.said.map((u) => u.voice?.name)).toEqual(["Samantha", "Meijia", "Samantha"]);
    synth.end(); // only the German one is left
    expect(state()).toMatchObject({ at: 0, playing: false, failed: false });
    expect(synth.texts).toHaveLength(3);
  });

  it("stops at once, and goes on with the sentence that was cut off", () => {
    const { s, state } = speaker();
    s.play(1);
    vi.advanceTimersByTime(50);
    const cut = synth.said[0]!;
    s.pause();
    expect(state()).toMatchObject({ at: 1, playing: false });
    // What was called off reports its end in some browsers: that is no reason to go on.
    cut.onend?.({} as SpeechSynthesisEvent);
    expect(state()).toMatchObject({ at: 1, playing: false });
    s.play();
    vi.advanceTimersByTime(50);
    expect(synth.texts).toEqual(["二。", "二。"]);
  });

  it("goes a sentence back and on, also when it is silent", () => {
    const { s, state } = speaker();
    s.step(1);
    expect(state()).toMatchObject({ at: 1, playing: false });
    vi.advanceTimersByTime(50);
    expect(synth.said).toHaveLength(0);
    s.play();
    s.step(1);
    vi.advanceTimersByTime(50);
    expect(synth.texts).toEqual(["Three."]);
    s.step(1); // the last one has no voice: it stays
    expect(state().at).toBe(2);
    s.rate = 1.5;
    s.again();
    vi.advanceTimersByTime(50);
    expect(synth.said.at(-1)).toMatchObject({ text: "Three.", rate: 1.5 });
  });

  it("says when the voice did not start, and is silent when it is closed", () => {
    const { s, state } = speaker();
    s.play();
    vi.advanceTimersByTime(50);
    synth.said[0]!.onerror?.({ error: "synthesis-failed" } as SpeechSynthesisErrorEvent);
    expect(state()).toMatchObject({ playing: false, failed: true });
    s.play();
    s.close();
    vi.advanceTimersByTime(50);
    expect(synth.said).toHaveLength(1);
  });
});

describe("reading a document aloud", () => {
  const LINES = ["The rent is due on the first day of every month.", "Pets are allowed in the garden.", "The owner repairs the roof."];
  async function show(...pages: string[][]) {
    const labels = { folderKey: (key: string) => key, docType: (type: string) => type };
    const store = new MemoryStore();
    const source = new LocalDataSource({ store, locale: "en", labels, seedSamples: false });
    const folderId = (await source.listFolders()).find((f) => f.systemKey === "inbox")!.id;
    const doc = await source.createDocument({ file: new Blob([buildMiniPdf(pages.map((lines) => ({ lines: lines.map((text) => ({ text })) }))).bytes as Uint8Array<ArrayBuffer>], { type: "application/pdf" }), fileName: "lease.pdf", title: "Lease", type: "other", folderId, pages: pages.length, source: { kind: "upload" }, text: pages.map((lines, i) => ({ page: i + 1, text: lines.join("\n") })) });
    const app = renderApp(`/d/${doc.id}`, { store });
    await screen.findByRole("toolbar");
    return { user: userEvent.setup(), app };
  }
  async function open(...pages: string[][]) {
    const { user, app } = await show(...(pages.length ? pages : [LINES]));
    const key = screen.getByRole<HTMLButtonElement>("button", { name: "Read aloud" });
    await waitFor(() => expect(key.disabled).toBe(false));
    await user.click(key);
    return { user, app };
  }
  const player = () => screen.findByRole("region", { name: "Read aloud" });

  it("begins by itself, shows the sentence, and does what the keys say", async () => {
    const { user } = await open();
    await waitFor(() => expect(synth.texts).toHaveLength(1));
    const bar = within(await player());
    expect(synth.said[0]!.voice?.name).toBe("Samantha");
    expect(bar.getByText(synth.texts[0]!)).toBeTruthy();
    await user.click(bar.getByRole("button", { name: "Next sentence" }));
    await waitFor(() => expect(synth.texts).toHaveLength(2));
    expect(synth.texts[1]).not.toBe(synth.texts[0]);
    // Another speed counts from now on, and for the next document.
    await user.selectOptions(bar.getByLabelText("Speed"), "1.5");
    await waitFor(() => expect(synth.said.at(-1)).toMatchObject({ text: synth.texts[1], rate: 1.5 }));
    await user.click(bar.getByRole("button", { name: "Pause" }));
    expect(bar.getByRole("button", { name: "Go on" })).toBeTruthy();
    const before = synth.cancelled;
    await user.click(bar.getByRole("button", { name: "Stop reading aloud" }));
    expect(synth.cancelled).toBeGreaterThan(before);
    expect(document.querySelector(".aloud")).toBeNull();
  });

  it("turns the page with the words, but pulls nobody back who looks at another one", async () => {
    const { user } = await open(["The rent is due on the first day."], ["Pets are allowed in the garden.", "Children may play there."], ["The owner repairs the roof."]);
    const shown = () => screen.getByRole<HTMLInputElement>("spinbutton").value;
    await waitFor(() => expect(synth.texts).toHaveLength(1));
    const next = within(await player()).getByRole("button", { name: "Next sentence" });
    expect(shown()).toBe("1");
    await user.click(next);
    await waitFor(() => expect(shown()).toBe("2"));
    // Somebody turns to the last page while the second one is read.
    await user.click(screen.getByRole("button", { name: "Next page" }));
    expect(shown()).toBe("3");
    await waitFor(() => expect(synth.said.at(-1)?.onend).toBeTruthy());
    synth.end();
    expect(shown()).toBe("3");
    await user.click(within(await player()).getByRole("button", { name: "On page 2" }));
    expect(shown()).toBe("2");
  });

  it("is silent when somebody leaves the page", async () => {
    const { app } = await open();
    await waitFor(() => expect(synth.texts).toHaveLength(1));
    const before = synth.cancelled;
    app.unmount();
    expect(synth.cancelled).toBeGreaterThan(before);
  });

  it("says why it can't when this device has no voice for the language", async () => {
    synth.voices = MAC.filter((v) => !v.lang.startsWith("en"));
    await open();
    expect(await screen.findByText(/This device has no voice for this language: English/)).toBeTruthy();
    expect(synth.texts).toHaveLength(0);
    expect(within(await player()).queryByRole("button", { name: "Go on" })).toBeNull();
  });

  it("doesn't wait for ever where there is no voice at all", async () => {
    synth.voices = [];
    await open();
    expect(await screen.findByText("Getting the words…")).toBeTruthy();
    expect(await screen.findByText(/This device has no voice/)).toBeTruthy();
  });

  it("is not offered where the browser can't speak", async () => {
    vi.stubGlobal("speechSynthesis", undefined);
    await show(LINES);
    expect(screen.queryByRole("button", { name: "Read aloud" })).toBeNull();
  });
});
