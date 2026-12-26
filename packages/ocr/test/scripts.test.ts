/** Other scripts: which reader for which line, what an unreadable page asks for, the blanks of Korean. */
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { createOcrEngine, documentText, lineWidth, type OcrRuntime, type RgbaImage, type TextQuad } from "../src/index.ts";
import { boundsOf, quadOf } from "../src/geometry.ts";
import { layoutPage } from "../src/layout/index.ts";
import { fitSpaces, type Item } from "../src/layout/items.ts";
import { joinText } from "../src/layout/text.ts";
import type { Decoded } from "../src/recognize.ts";
import { chooseReaders, inDoubt, type Line } from "../src/scripts/choose.ts";
import { guessLines, likelyScripts, missingScript } from "../src/scripts/guess.ts";
import { type Blank, borders, wordBorder, wordOdds } from "../src/scripts/korean.ts";
import { charsetOf, ownLetters } from "../src/scripts/letters-of.ts";
import { SCRIPT_IDS, SCRIPT_READERS, type ScriptId, scriptOf } from "../src/scripts/models.ts";
import { line } from "./helpers.ts";

/** Drawn lines, 32 px high: four of each kind the net tells apart. */
const strips = (JSON.parse(gunzipSync(readFileSync(new URL("./strips.json.gz", import.meta.url))).toString()) as { kind: string; width: number; gray: string }[]).map((s) => ({ kind: s.kind, width: s.width, gray: Buffer.from(s.gray, "base64") }));
const BOX = (width: number, height = 32, x = 0, y = 0): TextQuad => quadOf([x, y, x + width, y + height]);

/** A reading with its characters side by side over the part `to` of the line. */
function reading(text: string, score: number, to = 1): Decoded {
  const n = Array.from(text).length;
  return { text, confidence: n ? score : 0, spans: Array.from({ length: n }, (_, i) => [(to * i) / n, (to * (i + 1)) / n]).flat(), scores: new Array<number>(n).fill(score) };
}

describe("the readers' letters", () => {
  it("are as many as their networks tell apart", () => {
    // The last axis of each network's output.
    expect(Object.fromEntries(SCRIPT_IDS.map((id) => [id, charsetOf(id).length]))).toEqual({ kore: 11947, cyrl: 852, thai: 526, arab: 749, grek: 356, deva: 570 });
    for (const id of SCRIPT_IDS) expect(SCRIPT_READERS[id].net.sha256).toMatch(/^[0-9a-f]{64}$/);
  });

  it("are offered for the languages they get right", () => {
    expect(["ko-KR", "ru", "uk-UA", "th", "ar-EG", "fa", "el", "hi-IN"].map(scriptOf)).toEqual(["kore", "cyrl", "cyrl", "thai", "arab", "arab", "grek", "deva"]);
    // Measured: one letter in five wrong.
    expect(scriptOf("ur")).toBeNull();
    expect(["en", "zh-TW", "ja"].map(scriptOf)).toEqual([null, null, null]);
  });

  it("count for a script only where nothing else has them", () => {
    expect(ownLetters("kore", reading("전화 02-123", 0.9)).n).toBe(2);
    expect(ownLetters("cyrl", reading("Почта: a@b.ru", 0.9)).n).toBe(5);
    expect(ownLetters("arab", reading("١٢٣,٥", 0.9)).n).toBe(0);
  });
});

describe("chooseReaders", () => {
  const page = (...lines: [text: string, score: number, long: number, to?: number][]): Line[] => lines.map(([text, score, long, to]) => ({ read: reading(text, score, to), long }));
  const asked: [ScriptId, number[]][] = [];
  const ask = (answers: Partial<Record<ScriptId, readonly string[]>>, score = 0.97) => (asked.length = 0, async (id: ScriptId, which: readonly number[]) => {
    asked.push([id, [...which]]);
    return which.map((i) => reading(answers[id]?.[i] ?? "", score));
  });

  it("asks nobody about a page the base reader can read", async () => {
    const lines = page(["Invoice 2026-01-01", 0.98, 9], ["範例公司", 0.93, 4], ["12.50", 0.99, 2]);
    const got = await chooseReaders(lines, SCRIPT_IDS, ask({}));
    expect(asked).toEqual([]);
    expect(got.read).toEqual(lines.map((l) => l.read));
    expect(got.scripts).toEqual([]);
  });

  it("takes the reader that knows the letters, line by line", async () => {
    // Two lines left unread, one in Latin, one with a number and a unit that nobody missed.
    const lines = page(["", 0, 12], ["", 0, 9], ["SKU 77-A", 0.97, 6], ["37,880", 0.96, 4]);
    const got = await chooseReaders(lines, ["cyrl", "kore"], ask({ kore: ["안녕하십니까 새해 복", "많이 받으십시오", "SKU 77-A", "37,880원"], cyrl: ["нн", "", "SKU 77-A", "37,880"] }));
    expect(got.read.map((r) => r.text)).toEqual(["안녕하십니까 새해 복", "많이 받으십시오", "SKU 77-A", "37,880원"]);
    expect(got.by).toEqual(["kore", "kore", undefined, "kore"]);
    expect(got.scripts).toEqual(["kore"]);
  });

  it("does not let a reader make up letters", async () => {
    // A smudge that nobody can read, and a line of a page in English that is hard to read.
    const lines = page(["", 0, 8], ["Tota1 arnount", 0.7, 8], ["Thank you", 0.99, 5]);
    const got = await chooseReaders(lines, ["kore"], ask({ kore: ["으", "Total amount", "Thank you"] }));
    expect(got.read.map((r) => r.text)).toEqual(["", "Tota1 arnount", "Thank you"]);
    expect((await chooseReaders(lines, ["kore"], ask({ kore: ["으느드르므스", "", ""] }, 0.5))).scripts).toEqual([]);
  });

  it("reads every line with the reader somebody asked for", async () => {
    const lines = page(["37,880", 0.98, 4], ["KBS", 0.97, 3], ["", 0, 9]);
    const got = await chooseReaders(lines, ["cyrl", "kore"], ask({ kore: ["37,880원", "KBS", "흐린 글자"] }, 0.95), { main: "kore" });
    expect(asked[0]).toEqual(["kore", [0, 1, 2]]);
    expect(got.read.map((r) => r.text)).toEqual(["37,880원", "KBS", "흐린 글자"]);
  });

  it("sees ink that was left out in the middle of a line", () => {
    expect(inDoubt({ read: reading("KBS", 0.99, 0.3), long: 10 })).toBe(true);
    expect(inDoubt({ read: reading("KBS News today", 0.99), long: 10 })).toBe(false);
  });
});

describe("guessing the script of a line", () => {
  it("knows nearly all the drawn lines, one by one", () => {
    const found = strips.map((s) => {
      const data = new Uint8ClampedArray(s.gray.length * 4);
      s.gray.forEach((v, i) => data.set([v, v, v, 255], i * 4));
      const [g] = guessLines({ width: s.width, height: 32, data }, [BOX(s.width)]);
      return Object.entries(g!).sort((a, b) => b[1] - a[1])[0]![0];
    });
    // (A page has several to go by.)
    expect(found.filter((k, i) => k === strips[i]!.kind).length).toBeGreaterThanOrEqual(30);
  });

  const like = (kind: string, sure = 0.95) => ({ kore: 0, cyrl: 0, thai: 0, arab: 0, grek: 0, deva: 0, other: 0, known: 0, [kind]: sure, ...(kind === "known" ? {} : { known: 1 - sure }) });
  it("asks for a reader only when it is clear and matters", () => {
    const lines = (kind: string, n: number, sure?: number) => Array.from({ length: n }, () => ({ guess: like(kind, sure), long: 8 }));
    expect(missingScript(lines("thai", 5), 60)).toBe("thai");
    // An identity card in German: fine print on a pattern looks like Cyrillic, a quarter of the page.
    expect(missingScript(lines("cyrl", 3), 100)).toBeUndefined();
    // A receipt: names of goods in Hindi, all the rest are figures.
    expect(missingScript(lines("deva", 5), 90)).toBe("deva");
    // One line on a full page, a script that nobody reads, a blurred line, no line at all.
    expect(missingScript(lines("thai", 1), 200)).toBeUndefined();
    expect(missingScript(lines("other", 5), 60)).toBeUndefined();
    expect(missingScript(lines("cyrl", 5, 0.5), 60)).toBeUndefined();
    expect(missingScript([], 60)).toBeUndefined();
  });

  it("tries the likeliest reader first and leaves out the impossible ones", () => {
    expect(likelyScripts([like("cyrl", 0.6), { ...like("cyrl", 0.7), grek: 0.2 }], ["kore", "grek", "cyrl"])).toEqual(["cyrl", "grek"]);
  });
});

describe("blanks between Korean words", () => {
  /** The blanks of a sentence set with `inside` and `between` em, a little uneven. */
  const blanks = (text: string, inside: number, between: number): (Blank & { parts: boolean })[] => {
    const out: (Blank & { parts: boolean })[] = [];
    const chars = Array.from(text);
    for (let i = 1, prev = 0; i < chars.length; i++) {
      if (chars[i] === " ") continue;
      const parts = i - prev > 1;
      out.push({ wide: (parts ? between : inside) + 0.03 * Math.sin(i * 2.3), odds: wordOdds(chars[prev]!, chars[i]!), parts });
      prev = i;
    }
    return out;
  };
  it("are found in narrow and in wide faces, from one line alone", () => {
    for (const [inside, between] of [[0.03, 0.24], [0.1, 0.33], [0.26, 0.72]] as const) {
      for (const text of ["지난해 저희 재단의 도서관 사업에 보내 주신 관심", "공사가 끝난 뒤 처음 나오는 흐린 물은", "단수 중에는 수도꼭지를 반드시 잠가 주십시오"]) {
        const line = blanks(text, inside, between);
        const from = wordBorder(line, borders(line));
        expect(line.map((b) => b.wide > from), `${text} ${inside} ${between}`).toEqual(line.map((b) => b.parts));
      }
    }
  });

  it("are not made up inside a word", () => {
    const line = blanks("도서관사업부장님께서는", 0.12, 0);
    const from = wordBorder(line, borders(line));
    expect(line.some((b) => b.wide > from)).toBe(false);
  });

  it("are put into the text of a line", () => {
    const text = "공사가끝난뒤";
    const size = 30;
    const l = line(text, 0, 0, size);
    const item = { line: l, text, size, blanks: Float32Array.from([0, 2, 2, 8, 2, 9]), gaps: [], turned: false } as unknown as Item;
    fitSpaces([item]);
    expect(item.text).toBe("공사가 끝난 뒤");
    expect(item.line.spans).toHaveLength(2 * Array.from(item.text).length);
  });
});

describe("wrapped lines", () => {
  it("are joined as the language is written", () => {
    expect(joinText("재단의 도서관사", "업에 보내 주신")).toBe("재단의 도서관사업에 보내 주신");
    expect(joinText("늘 건강하시기를", "기원합니다")).toBe("늘 건강하시기를 기원합니다");
    expect(joinText("늘 건강하시기를", "기원합니다", true)).toBe("늘 건강하시기를 기원합니다");
    expect(joinText("วันศุกร์ที่", "มานัตติ")).toBe("วันศุกร์ที่มานัตติ");
    expect(joinText("Доброе", "утро")).toBe("Доброе утро");
    expect(joinText("範例公司", "報價單")).toBe("範例公司報價單");
  });

  /** `full`: all lines but the last reach the right edge. */
  const layout = (texts: readonly string[], full = false) => {
    const lines = texts.map((t, i) => line(t, 80, 60 + i * 34, 20));
    const edge = Math.max(...lines.map((l) => l.bounds[2]));
    lines.forEach((l, i) => {
      // (Boxes as the text finder gives them are higher than the letters.)
      l.bounds = [l.bounds[0], l.bounds[1] - 3, full && i < lines.length - 1 ? edge : l.bounds[2], l.bounds[3] + 3];
      l.quad = quadOf(l.bounds);
    });
    const p = layoutPage({ page: 1, width: 700, height: 900, rotation: 0, lines });
    return p.blocks.map((b) => (b.type === "text" ? b.text : b.type));
  };
  it("of Korean make one paragraph, broken between words or inside them", () => {
    // Broken after any syllable: every line is full.
    expect(layout(["지난해 저희 재단의 도서관 사업에 보내 주신 따뜻한 관심과 후", "원에 깊이 감사드립니다 덕분에 작은 마을 세 곳에 어린이 도", "서관을 열 수 있었습니다."], true)).toEqual(["지난해 저희 재단의 도서관 사업에 보내 주신 따뜻한 관심과 후원에 깊이 감사드립니다 덕분에 작은 마을 세 곳에 어린이 도서관을 열 수 있었습니다."]);
    // Broken between words: the lines end where they may, also after a syllable that hardly ever ends a word.
    expect(layout(["지난해 저희 재단의 도서관 사업에 보내 주신 따뜻한 관심과", "후원에 깊이 감사드립니다 덕분에 작은 마을 세 곳에", "어린이도서관을 열 수 있었습니다. 다음 달에도 모입니다."])).toEqual(["지난해 저희 재단의 도서관 사업에 보내 주신 따뜻한 관심과 후원에 깊이 감사드립니다 덕분에 작은 마을 세 곳에 어린이도서관을 열 수 있었습니다. 다음 달에도 모입니다."]);
  });
});

describe("a page nobody here can read", () => {
  /** A page made of drawn lines; the base reader leaves those of foreign scripts unread. `sure`: how well the others read. */
  function page(kinds: readonly string[], readers: Partial<Record<ScriptId, string>> = {}, sure = 0.97) {
    const rows = kinds.map((kind, i) => ({ kind, strip: strips.filter((s) => s.kind === kind)[i % 4]!, y: 40 + i * 60 }));
    const [width, height] = [400, 80 + rows.length * 60];
    const pixels: RgbaImage = { width, height, data: new Uint8ClampedArray(width * height * 4).fill(255) };
    for (const { strip, y } of rows) for (let r = 0; r < 32; r++) for (let x = 0; x < strip.width; x++) {
      const v = strip.gray[r * strip.width + x]!;
      pixels.data.set([v, v, v, 255], ((y + r) * width + 40 + x) * 4);
    }
    const charset = Array.from("Known text 123");
    const runtime: OcrRuntime = {
      async detectText() {
        const data = new Uint8Array(width * height);
        for (const { strip, y } of rows) for (let r = 6; r < 26; r++) data.fill(240, (y + r) * width + 46, (y + r) * width + 34 + strip.width);
        return { data, width, height, scaleX: 1, scaleY: 1 };
      },
      async recognizeText({ quads, script }) {
        return quads.map((q) => {
          const [, y0, , y1] = boundsOf(q);
          const row = rows.reduce((a, b) => (Math.abs(b.y + 16 - (y0 + y1) / 2) < Math.abs(a.y + 16 - (y0 + y1) / 2) ? b : a));
          const list = script ? charsetOf(script) : ["", ...charset, " "];
          const text = script ? (row.kind === script ? readers[script]! : "") : row.kind === "known" ? "Known text 123" : "";
          const steps = Math.ceil(lineWidth(q) / 8);
          const chars = Array.from(text);
          return { ids: chars.map((c) => list.indexOf(c)), at: chars.map((_, i) => Math.floor(((i + 0.5) / chars.length) * steps)), probs: chars.map(() => (script ? sure : 0.97)), steps };
        });
      },
    };
    return { engine: createOcrEngine({ runtime, dictionary: charset }), pixels };
  }

  it("asks for its reader and keeps what could be read", async () => {
    const { engine, pixels } = page(["kore", "kore", "known", "kore"]);
    const [p] = (await engine.read(pixels, { layout: "text" })).pages;
    expect(p!.wants).toBe("kore");
    expect(p!.rotation).toBe(0);
    expect(p!.lines.map((l) => l.text)).toEqual(["Known text 123"]);
  });

  it("asks for nothing once the reader is there", async () => {
    const { engine, pixels } = page(["kore", "kore", "known", "kore"], { kore: "안녕하십니까 여러분" });
    const doc = await engine.read(pixels, { layout: "text", scripts: ["kore"] });
    expect(doc.pages[0]!.wants).toBeUndefined();
    expect(doc.pages[0]!.lines.map((l) => l.script)).toEqual(["kore", "kore", undefined, "kore"]);
    expect(documentText(doc)).toContain("안녕하십니까 여러분");
    expect(doc.languages[0]).toBe("ko");
  });

  it("doesn't ask for a reader that has looked at it already, however little that could read", async () => {
    const { engine, pixels } = page(["kore", "kore", "known", "kore"], { kore: "안녕하십니까 여러분" }, 0.4);
    const [p] = (await engine.read(pixels, { layout: "text", scripts: ["kore"] })).pages;
    expect(p!.wants).toBeUndefined();
    // What the base reader made up of those lines is no text either.
    expect(p!.lines.map((l) => l.text)).toEqual(["Known text 123"]);
  });

  it("asks for nothing in scripts without a reader, nor for a page in a known one", async () => {
    for (const kinds of [["other", "other", "other"], ["known", "known", "known"]]) {
      const { engine, pixels } = page(kinds);
      expect((await engine.read(pixels, { layout: "text" })).pages[0]!.wants).toBeUndefined();
    }
  });
});
