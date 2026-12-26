/**
 * Reads pages: find text → orientation → read lines → text under stamps → layout.
 *
 * Quads are kept in two frames. The runtime samples the picture as it was given ("source"), the
 * result is in the upright page; `toSource` maps back, so pictures never have to be rotated for
 * reading (the native module reads the file by itself).
 */
import { rotate, type RgbaImage } from "@freedomscan/imaging";
import { stopIfAborted } from "./compat.ts";
import { DETECT_DEFAULTS, regionsFromMap, type DetectOptions, type TextRegion } from "./detect.ts";
import { DICTIONARY } from "./dictionary.ts";
import { mergeDocuments } from "./document.ts";
import { boundsOf, dist, quadOf, rotateQuad, sliceQuad } from "./geometry.ts";
import { detectLanguages } from "./lang.ts";
import { layoutPage } from "./layout/index.ts";
import { type Decoded, decodeCtc, LINE_HEIGHT, lineCrop, lineWidth, pyramidOf, VERTICAL_RATIO } from "./recognize.ts";
import { better, cutClose, inPersian, letterCount, logical, type Stranger, strangersIn, stretchesIn, withStrangers } from "./scripts/arabic.ts";
import { chooseReaders, halfGreek, inDoubt, type Line } from "./scripts/choose.ts";
import { easternNumbers } from "./scripts/digits.ts";
import { type Guess, guessLines, HEIGHT, likelyScripts, missingScript, PART, type Strip, strip } from "./scripts/guess.ts";
import { charsetOf, inThai, ownLetters } from "./scripts/letters-of.ts";
import type { ScriptId } from "./scripts/models.ts";
import { fillColumn, gapCharacter, gapQuad, gapsIn, inkIn } from "./vertical.ts";
import { sourceSize, toSource } from "./runtime.ts";
import type { Bounds, DocPage, OcrDocument, OcrRuntime, PageInput, PageSource, Rotation, TextLine, TextQuad } from "./types.ts";

export interface OcrEngineConfig {
  runtime: OcrRuntime;
  /** Recognizer characters in class order without the blank and the space. Default: the bundled list. */
  dictionary?: string | readonly string[];
}

export interface ReadOptions extends DetectOptions {
  /** Read only this part of the page, px of the picture as given. Boxes in the result stay page px. */
  region?: Bounds;
  /** Number of the (first) page in the result. Default 1. */
  page?: number;
  /** Turn pages that were scanned sideways or upside down. Default true. */
  autoRotate?: boolean;
  /** "text": lines, paragraphs and lists only, without looking for tables, figures and stamps. */
  layout?: "full" | "text";
  /** Lines below this mean confidence are dropped. Default 0.5. */
  minConfidence?: number;
  /** Pixels per inch of the picture, when known. */
  dpi?: number;
  /** The readers for other scripts that the runtime has. They are asked about lines the base reader can't read. */
  scripts?: readonly ScriptId[];
  /** Somebody said that the page is in this script: its reader looks at every line, not only at those in doubt. */
  main?: ScriptId;
  signal?: AbortSignal;
  /** 0..1 over all pages. */
  onProgress?: (done: number) => void;
}

/** A page, or a function that loads it when its turn comes (keeps one picture in memory). */
export type LazyPage = PageInput | (() => PageInput | Promise<PageInput>);

export interface OcrEngine {
  /** Read one page. */
  read(page: PageInput, opts?: ReadOptions): Promise<OcrDocument>;
  /** Read several pages into one document. */
  readPages(pages: readonly LazyPage[], opts?: Omit<ReadOptions, "region">): Promise<OcrDocument>;
  /** Read one line or word without looking for text first: `at` is a box or a quad in picture px. */
  readLine(page: PageInput, at: Bounds | TextQuad, opts?: { minConfidence?: number; signal?: AbortSignal }): Promise<TextLine | null>;
  /**
   * Which way is up, from a handful of lines: a small part of the work of `read`. `rotation` is the
   * clockwise turn that makes the picture upright, `confidence` how well those lines read that way
   * (0 when there is too little text to tell).
   */
  uprightTurn(page: PageInput, opts?: Pick<ReadOptions, "maxSide" | "scripts" | "signal">): Promise<{ rotation: Rotation; confidence: number }>;
  dispose(): Promise<void>;
}

const now = (): number => (typeof performance !== "undefined" ? performance.now() : Date.now());
const isTall = (q: TextQuad): boolean => dist(q[0], q[3]) >= VERTICAL_RATIO * dist(q[0], q[1]);

/** The box of a lone digit is taller than wide, like vertical writing, but no taller than the lines of the page. */
function loneCharacter(regions: readonly TextRegion[]): (q: TextQuad) => boolean {
  const sides = (q: TextQuad): [number, number] => {
    const [w, h] = [dist(q[0], q[1]), dist(q[0], q[3])];
    return w < h ? [w, h] : [h, w];
  };
  const lines = regions.map((r) => sides(r.quad)).filter(([thick, long]) => long > 3 * thick);
  const usual = lines.map(([thick]) => thick).sort((a, b) => a - b)[lines.length >> 1] ?? 0;
  return (q) => sides(q)[1] < 1.35 * usual;
}

/** Most of the text runs from top to bottom: vertical writing, or the page lies on its side. */
function mostlyTall(regions: readonly TextRegion[]): boolean {
  let tall = 0;
  let total = 0;
  for (const { quad } of regions) {
    const len = dist(quad[0], quad[2]);
    total += len;
    if (isTall(quad)) tall += len;
  }
  return tall > 0.6 * total;
}

const isBounds = (a: Bounds | TextQuad): a is Bounds => typeof a[0] === "number";
const inverse = (r: Rotation): Rotation => ((360 - r) % 360) as Rotation;

/** A word of the base reader's own languages, no number of others. */
const WORDS = /[A-Za-z]{5}|[\u3040-\u30ff\u3400-\u9fff]{2}/;
const NOTHING: Decoded = { text: "", confidence: 0, spans: [], scores: [] };
/** A part of a line with a little paper beside its ink. */
const withEdge = (line: Strip, { from, to }: Stranger): Stranger => ({ from: Math.max(0, from - (0.06 * HEIGHT) / line.used), to: Math.min(1, to + (0.06 * HEIGHT) / line.used) });

export function createOcrEngine({ runtime, dictionary = DICTIONARY }: OcrEngineConfig): OcrEngine {
  const charset = ["", ...(typeof dictionary === "string" ? Array.from(dictionary) : dictionary), " "];

  /** Read sampling quads (source frame, first edge = reading direction). `script`: with another reader than the base one. */
  async function readQuads(page: PageSource, lines: TextQuad[], signal?: AbortSignal, onProgress?: (d: number) => void, script?: ScriptId) {
    if (!lines.length) return [];
    const samples = script === "arab" ? cutClose(pyramidOf(page.pixels), lines, page.pixels.width / sourceSize(page).width) : lines;
    const tokens = await runtime.recognizeText({ page, quads: samples, ...(script ? { script } : {}), ...(signal ? { signal } : {}), ...(onProgress ? { onProgress } : {}) });
    return tokens.map((t, i) => decodeCtc(t, script ? charsetOf(script) : charset, lineWidth(samples[i]!)));
  }
  const lineOf = (read: Decoded, sample: TextQuad): Line => ({ read, long: lineWidth(sample) / LINE_HEIGHT });

  interface Probe {
    regions: TextRegion[];
    read: Decoded[];
    score: number;
    text: string;
    /** Lines the reader made sense of. */
    clear: number;
  }

  /** The longest lines, read as they are or upside down. */
  async function probe(page: PageSource, all: readonly TextRegion[], flip: boolean, signal?: AbortSignal): Promise<Probe> {
    const regions = all.slice().sort((a, b) => dist(b.quad[0], b.quad[2]) - dist(a.quad[0], a.quad[2])).slice(0, 6);
    const samples = regions.map((r) => lineCrop(r.quad, flip).sample);
    const read = await readQuads(page, samples, signal);
    return { regions, read, score: read.reduce((s, r) => s + r.confidence, 0) / Math.max(1, read.length), text: read.map((r) => r.text).join(""), clear: read.filter((r, i) => !inDoubt(lineOf(r, samples[i]!))).length };
  }

  /** The same for a page the base reader can't read: which way do the others find their letters? null: neither. */
  async function flipOf(page: PageSource, regions: readonly TextRegion[], scripts: readonly ScriptId[], signal?: AbortSignal): Promise<{ flip: boolean; score: number } | null> {
    let best: { flip: boolean; score: number; n: number } | null = null;
    for (const id of scripts) {
      for (const flip of [false, true]) {
        const read = await readQuads(page, regions.map((r) => lineCrop(r.quad, flip).sample), signal, undefined, id);
        const own = ownLetters(id, { text: read.map((r) => r.text).join(""), scores: read.flatMap((r) => r.scores) });
        if (own.n >= 4 && own.score >= 0.7 && own.n * own.score > (best ? best.n * best.score : 0)) best = { flip, ...own };
      }
    }
    return best;
  }

  /** Is a page with lines across it upside down? One in a script nobody here reads stays as it is: letters are only made up. */
  async function upsideDown(page: PageSource, regions: readonly TextRegion[], scripts: readonly ScriptId[], signal?: AbortSignal, known?: Probe): Promise<{ flip: boolean; score: number }> {
    const flipped = await probe(page, regions, true, signal);
    const asIs = known ?? (await probe(page, regions, false, signal));
    // (Short words in another script look like Latin ones now and then, also upside down.)
    if (scripts.length && Math.max(flipped.clear, asIs.clear) < 0.5 * asIs.regions.length) {
      const other = await flipOf(page, asIs.regions, scripts, signal);
      if (other) return other;
    }
    if (!flipped.clear && !asIs.clear) return { flip: false, score: 0 };
    return flipped.score > asIs.score + 0.15 && flipped.clear >= asIs.clear ? { flip: true, score: flipped.score } : { flip: false, score: asIs.score };
  }

  /** Clockwise turn that makes a page with mostly tall boxes upright; 0 for vertical writing. */
  async function sidewaysTurn(page: PageSource, regions: readonly TextRegion[], scripts: readonly ScriptId[], signal?: AbortSignal): Promise<{ rotation: Rotation; confidence: number }> {
    const down = await probe(page, regions, false, signal);
    const up = await probe(page, regions, true, signal);
    if (scripts.length && !down.clear && !up.clear) {
      const other = await flipOf(page, down.regions, scripts, signal);
      if (other) return { rotation: other.flip ? 90 : 270, confidence: other.score };
    }
    if (up.score > down.score + 0.1) return { rotation: 90, confidence: up.score };
    const han = down.text.match(/[\u3040-\u30ff\u3400-\u9fff]/g)?.length ?? 0;
    return { rotation: han > 0.5 * down.text.length && (await uprightCharacters(page, down, signal)) ? 0 : 270, confidence: down.score };
  }

  /**
   * Vertical writing or a page lying on its side? Both read well along the line; only in vertical
   * writing is a single character, read by itself and unturned, still the same one.
   */
  async function uprightCharacters(page: PageSource, { regions, read }: Probe, signal?: AbortSignal): Promise<boolean> {
    const cells: TextQuad[] = [];
    const want: string[] = [];
    read.forEach((r, i) => {
      const chars = Array.from(r.text);
      const clear = chars.flatMap((c, k) => (/[\u3040-\u30ff\u3400-\u9fff]/.test(c) && r.scores[k]! > 0.8 ? [k] : []));
      for (const part of [0.2, 0.5, 0.8]) {
        const k = clear[Math.floor(part * clear.length)];
        if (k === undefined) continue;
        cells.push(sliceQuad(regions[i]!.quad, r.spans[2 * k]!, r.spans[2 * k + 1]!, true));
        want.push(chars[k]!);
      }
    });
    const alone = await readQuads(page, cells, signal);
    return cells.length > 0 && alone.filter((r, i) => r.text === want[i]).length >= 0.5 * cells.length;
  }

  /** Reads what vertical columns lack (`columns`: indices into `regions` and `read`). */
  async function fillColumns(page: PageSource, regions: readonly TextRegion[], read: Decoded[], columns: readonly number[], signal?: AbortSignal): Promise<void> {
    const gaps = columns.map((i) => gapsIn(read[i]!));
    const quads = columns.flatMap((i, k) => gaps[k]!.map((g) => gapQuad(regions[i]!.quad, g)));
    if (!quads.length) return;
    const found = await readQuads(page, quads, signal);
    const text = columns.map((i) => read[i]!.text).join("");
    const japanese = (text.match(/[\u3041-\u30ff]/g)?.length ?? 0) > 0.1 * text.length;
    const scale = page.pixels.width / sourceSize(page).width;
    let at = 0;
    columns.forEach((i, k) => {
      const put = gaps[k]!.map((g) => {
        const r = found[at++]!;
        const char = gapCharacter(r, inkIn(page.pixels, scale, regions[i]!.quad, g), g, japanese);
        return { char, score: Math.max(0.5, Math.round(r.confidence * 1e3) / 1e3) };
      });
      read[i] = fillColumn(read[i]!, gaps[k]!, put);
    });
  }

  /** What script lines look like. */
  const guess = (page: PageSource, samples: readonly TextQuad[]): Guess[] => guessLines(page.pixels, samples, page.pixels.width / sourceSize(page).width);

  /** Puts what the readers for other scripts read better into `read`, and tells which lines those are. */
  async function otherScripts(page: PageSource, samples: readonly TextQuad[], read: Decoded[], scripts: readonly ScriptId[], main: ScriptId | undefined, columns: ReadonlySet<number>, signal?: AbortSignal): Promise<(ScriptId | undefined)[]> {
    const by: (ScriptId | undefined)[] = read.map(() => undefined);
    const across = read.flatMap((_, i) => (columns.has(i) ? [] : [i]));
    const those = (which: readonly number[]): TextQuad[] => which.map((k) => samples[across[k]!]!);
    const chosen = await chooseReaders(
      across.map((i) => lineOf(read[i]!, samples[i]!)),
      scripts,
      (id, which) => readQuads(page, those(which), signal, undefined, id),
      { likely: (which, there) => (there.length > 1 ? likelyScripts(guess(page, those(which)), there) : there), ...(main ? { main } : {}) },
    );
    across.forEach((i, k) => {
      by[i] = chosen.by[k];
      read[i] = by[i] === "thai" ? { ...chosen.read[k]!, text: inThai(chosen.read[k]!.text) } : chosen.read[k]!;
    });
    return by;
  }

  /**
   * Numbers in eastern digits, which have a reader of their own, by line. In a table they stand in cells without a letter,
   * which nobody took for Arabic: those become lines of the Arabic reader in `by`. A line that was cut off at a row of noughts grows.
   */
  async function easternLines(page: PageSource, regions: readonly TextRegion[], samples: TextQuad[], read: Decoded[], by: (ScriptId | undefined)[], columns: ReadonlySet<number>, stripOf: (i: number) => Strip, signal?: AbortSignal): Promise<Map<number, (Stranger & { read: Decoded })[]>> {
    const lines = by.flatMap((id, i) => (id === "arab" ? [i] : []));
    const long = (i: number): number => lineWidth(samples[i]!) / LINE_HEIGHT;
    const home = lines.reduce((n, i) => n + long(i), 0) > 0.2 * read.reduce((n, _, i) => n + long(i), 0);
    const cells = read.flatMap((r, i) => (home && !by[i] && !columns.has(i) && long(i) < 15 && !(r.confidence >= 0.9 && WORDS.test(r.text)) ? [i] : []));
    const asks = [
      ...lines.flatMap((i) => {
        const line = stripOf(i);
        return stretchesIn(read[i]!, line).map((s) => ({ i, at: withEdge(line, s), left: s.from * line.used < 0.5 * HEIGHT, right: (1 - s.to) * line.used < 0.5 * HEIGHT }));
      }),
      ...cells.map((i) => ({ i, at: { from: 0, to: 1 }, left: true, right: true })),
    ];
    const numbers = easternNumbers(page.pixels, asks.map(({ i, at, left, right }) => ({ quad: sliceQuad(samples[i]!, at.from, at.to), left, right })), page.pixels.width / sourceSize(page).width);
    const own = new Map<number, (Stranger & { read: Decoded })[]>();
    asks.forEach(({ i, at }, k) => {
      const some = numbers[k]!.map((n) => ({ from: at.from + n.from * (at.to - at.from), to: at.from + n.to * (at.to - at.from), read: n }));
      if (some.length) own.set(i, [...(own.get(i) ?? []), ...some]);
    });
    for (const [i, some] of own) {
      const [from, to] = [Math.min(0, ...some.map((n) => n.from)), Math.max(1, ...some.map((n) => n.to))];
      if (from === 0 && to === 1) continue;
      // What the finder made of the noughts by themselves is part of this number now.
      const more = [sliceQuad(samples[i]!, from, 0), sliceQuad(samples[i]!, 1, to)].map(boundsOf);
      samples.forEach((q, k) => {
        const [x, y] = [(q[0].x + q[2].x) / 2, (q[0].y + q[2].y) / 2];
        if (k === i || !more.some(([x0, y0, x1, y1]) => x >= x0 && x <= x1 && y >= y0 && y <= y1)) return;
        read[k] = NOTHING;
        by[k] = undefined;
        own.delete(k);
      });
      const start = regions[i]!.quad.indexOf(samples[i]![0]);
      const wide = sliceQuad(samples[i]!, from, to);
      samples[i] = wide;
      regions[i]!.quad = wide.map((_, k) => wide[(k - start + 4) % 4]!) as TextQuad;
      const moved = (v: number): number => (v - from) / (to - from);
      read[i] = { ...read[i]!, spans: read[i]!.spans.map(moved) };
      own.set(i, some.map((n) => ({ ...n, from: moved(n.from), to: moved(n.to) })));
    }
    // "١٤٠٨/١٢/٢٦ هـ 09/08/1988": what else stands in such a cell is for the others to read.
    const now = cells.filter((i) => own.has(i));
    const mixed = now.filter((i) => own.get(i)!.reduce((n, s) => n + s.to - s.from, 0) < 0.9);
    const again = await readQuads(page, mixed.map((i) => samples[i]!), signal, undefined, "arab");
    for (const i of now) [by[i], read[i]] = ["arab", again[mixed.indexOf(i)] ?? NOTHING];
    return own;
  }

  /**
   * Lines of the Arabic reader: what it lost between its letters is read by itself, then the line is put in the
   * order it is read in. Tells which lines run from right to left.
   */
  async function arabicLines(page: PageSource, regions: readonly TextRegion[], samples: TextQuad[], read: Decoded[], by: (ScriptId | undefined)[], columns: ReadonlySet<number>, signal?: AbortSignal): Promise<ReadonlySet<number>> {
    const leftward = new Set<number>();
    if (!by.includes("arab")) return leftward;
    const scale = page.pixels.width / sourceSize(page).width;
    const pictures = pyramidOf(page.pixels);
    const strips = new Map<TextQuad, Strip>();
    const stripOf = (i: number): Strip => {
      const q = samples[i]!;
      const line = strips.get(q) ?? strip(pictures, q.map((p) => ({ x: p.x * scale, y: p.y * scale })) as TextQuad, Infinity);
      strips.set(q, line);
      return line;
    };
    const own = await easternLines(page, regions, samples, read, by, columns, stripOf, signal);
    const lines = by.flatMap((id, i) => (id === "arab" ? [i] : []));
    const found = lines.map((i) => {
      const numbers = own.get(i) ?? [];
      return { i, line: stripOf(i), numbers, strangers: strangersIn(read[i]!, stripOf(i), numbers) };
    });
    const asked = found.flatMap(({ i, line, strangers }) => strangers.flatMap((s) => {
      const at = withEdge(line, s);
      return s.mark ? [] : [{ s, quad: sliceQuad(samples[i]!, at.from, at.to) }];
    }));
    const quads = asked.map((a) => a.quad);
    const base = await readQuads(page, quads, signal);
    const arabic = await readQuads(page, quads, signal, undefined, "arab");
    const second = new Map(asked.map(({ s }, k) => [s, better(base[k]!, arabic[k]!)]));
    for (const { i, line, numbers, strangers } of found) read[i] = withStrangers(read[i]!, line, [...strangers.map((s) => ({ ...s, read: second.get(s) ?? null })), ...numbers]);
    const whole = letterCount(read.map((r) => r.text).join(""));
    for (const i of lines) {
      const letters = letterCount(read[i]!.text);
      const left = whole.arabic > 0.5 * whole.all || letters.arabic >= 0.5 * letters.all;
      read[i] = logical(read[i]!, left);
      if (left) leftward.add(i);
    }
    if (detectLanguages(lines.map((i) => read[i]!.text).join("\n")).includes("fa")) for (const i of lines) read[i] = { ...read[i]!, text: inPersian(read[i]!.text) };
    return leftward;
  }

  /**
   * Text in a script that no reader here knows: which one, and the lines in it. What the base reader makes of
   * those is nothing or rubbish ("ΠОЛУЧИЛИ" as "NONYYNN").
   */
  function unknownScript(page: PageSource, samples: readonly TextQuad[], read: readonly Decoded[], by: readonly (ScriptId | undefined)[], columns: ReadonlySet<number>): { wants: ScriptId; lines: ReadonlySet<number> } | null {
    const long = (i: number): number => Math.min(10, lineWidth(samples[i]!) / LINE_HEIGHT);
    const length = (which: readonly number[]): number => which.reduce((n, i) => n + long(i), 0);
    const across = read.flatMap((_, i) => (columns.has(i) || by[i] ? [] : [i]));
    const unread = across.filter((i) => long(i) > 1.2 && (inDoubt(lineOf(read[i]!, samples[i]!)) || halfGreek(read[i]!.text, 1)));
    const all = length(read.map((_, i) => i));
    // (With less than that in doubt there can be no answer: no need to look.)
    if (length(unread) < PART * all) return null;
    const some = unread.sort((a, b) => long(b) - long(a)).slice(0, 8);
    for (const flip of [false, true]) {
      const turned = (which: readonly number[]): TextQuad[] => which.map((i) => (flip ? lineCrop(samples[i]!, true, false).sample : samples[i]!));
      const wants = missingScript(guess(page, turned(some)).map((g, k) => ({ guess: g, long: long(some[k]!) })), (all * length(some)) / length(unread));
      if (!wants) continue;
      const lines = guess(page, turned(across));
      return { wants, lines: new Set(across.filter((_, k) => lines[k]![wants] > 0.5)) };
    }
    return null;
  }

  const engine: OcrEngine = {
    async read(input, opts = {}) {
      const t0 = now();
      const { signal, onProgress } = opts;
      stopIfAborted(signal);
      const page = toSource(input);
      const { width: W, height: H } = sourceSize(page);
      const regions = await findText(runtime, page, opts);
      onProgress?.(0.15);
      const t1 = now();

      let rotation: Rotation = 0;
      const lone = loneCharacter(regions);
      /** The boxes as they are read when the page has to be turned by `turn`. */
      const boxes = (turn: Rotation): TextQuad[] => regions.map((r) => lineCrop(r.quad, turn === 90 || turn === 180, lone(r.quad) ? turn % 180 !== 0 : undefined).sample);
      let samples = boxes(0);
      const tall = mostlyTall(regions);
      const auto = opts.autoRotate !== false && regions.length >= 3;
      const scripts = opts.scripts ?? [];
      if (auto && tall) rotation = (await sidewaysTurn(page, regions, scripts, signal)).rotation;
      if (rotation) samples = boxes(rotation);
      const progress = (d: number) => onProgress?.(0.2 + 0.7 * d);
      let read = await readQuads(page, samples, signal, progress);
      if (auto && !rotation && !tall) {
        const good = read.reduce((s, r) => s + r.confidence * r.text.length, 0) / Math.max(1, read.reduce((s, r) => s + r.text.length, 0));
        // Unsure about most of the text: maybe the page is upside down.
        if (good < 0.8 && (await upsideDown(page, regions, scripts, signal)).flip) {
          rotation = 180;
          samples = boxes(180);
          read = await readQuads(page, samples, signal, progress);
        }
      }
      // One large digit, or two characters one below the other? The better reading tells.
      const single = new Set<number>();
      if (!tall) {
        const unsure = regions.flatMap((r, i) => (isTall(r.quad) && !lone(r.quad) && dist(r.quad[0], r.quad[3]) < 2.6 * dist(r.quad[0], r.quad[1]) ? [i] : []));
        const other = await readQuads(page, unsure.map((i) => lineCrop(regions[i]!.quad, rotation === 180, false).sample), signal);
        unsure.forEach((i, k) => {
          if (Array.from(other[k]!.text).length !== 1 || other[k]!.confidence <= read[i]!.confidence) return;
          read[i] = other[k]!;
          single.add(i);
        });
      }
      const columns = rotation ? [] : regions.flatMap((r, i) => (isTall(r.quad) && !lone(r.quad) && !single.has(i) ? [i] : []));
      await fillColumns(page, regions, read, columns, signal);
      const upDown = new Set(columns);
      const by = await otherScripts(page, samples, read, scripts, opts.main, upDown, signal);
      const leftward = await arabicLines(page, regions, samples, read, by, upDown, signal);
      const unknown = unknownScript(page, samples, read, by, upDown);
      const t2 = now();

      const min = opts.minConfidence ?? 0.5;
      const lines: TextLine[] = [];
      const unread: Bounds[] = [];
      read.forEach((r, i) => {
        const [a, b, c, d] = upright(regions[i]!.quad, rotation, W, H);
        if (!r.text || r.confidence < min || unknown?.lines.has(i)) {
          unread.push(boundsOf([a, b, c, d]));
          return;
        }
        const quad: TextQuad = leftward.has(i) ? [b, a, d, c] : [a, b, c, d];
        lines.push({ text: r.text, quad, bounds: boundsOf(quad), confidence: r.confidence, vertical: isTall(quad) && !lone(quad) && !single.has(i), spans: r.spans, scores: r.scores, ...(by[i] ? { script: by[i] } : {}) });
      });
      const pixels: RgbaImage = rotation ? rotate(page.pixels, rotation) : page.pixels;
      const turned = rotation % 180 !== 0;
      const result = layoutPage({
        page: opts.page ?? 1,
        width: turned ? H : W,
        height: turned ? W : H,
        rotation,
        lines,
        ...(opts.dpi ? { dpi: opts.dpi } : {}),
        ...(opts.layout === "text" ? {} : { pixels }),
        ...(unknown ? { unread } : {}),
      });
      const t3 = now();
      onProgress?.(1);
      // (One that is here has had its turn: there is no more to get for this page.)
      if (unknown && !scripts.includes(unknown.wants)) result.wants = unknown.wants;
      result.timings = { detect: t1 - t0, recognize: t2 - t1, layout: t3 - t2, total: t3 - t0 };
      return { version: 1, pages: [result], languages: result.languages, confidence: result.confidence };
    },

    async readPages(pages, opts = {}) {
      const docs: OcrDocument[] = [];
      for (let i = 0; i < pages.length; i++) {
        const p = pages[i]!;
        const input = typeof p === "function" ? await p() : p;
        docs.push(await engine.read(input, { ...opts, page: (opts.page ?? 1) + i, onProgress: (d) => opts.onProgress?.((i + d) / pages.length) }));
      }
      return mergeDocuments(docs, opts.page ?? 1);
    },

    async readLine(input, at, opts = {}) {
      const page = toSource(input);
      const quad = isBounds(at) ? quadOf(at) : at;
      const { sample, vertical } = lineCrop(quad);
      const [r] = await readQuads(page, [sample], opts.signal);
      if (!r || !r.text || r.confidence < (opts.minConfidence ?? 0)) return null;
      return { text: r.text, quad, bounds: boundsOf(quad), confidence: r.confidence, vertical, spans: r.spans, scores: r.scores };
    },

    async uprightTurn(input, opts = {}) {
      const { signal } = opts;
      const page = toSource(input);
      const regions = await findText(runtime, page, opts);
      if (regions.length < 3) return { rotation: 0, confidence: 0 };
      if (mostlyTall(regions)) return sidewaysTurn(page, regions, opts.scripts ?? [], signal);
      const asIs = await probe(page, regions, false, signal);
      if (asIs.score >= 0.8) return { rotation: 0, confidence: asIs.score };
      const { flip, score } = await upsideDown(page, regions, opts.scripts ?? [], signal, asIs);
      return { rotation: flip ? 180 : 0, confidence: score };
    },

    async dispose() {
      await runtime.dispose?.();
    },
  };
  return engine;
}

/** Text regions of the page or of one part of it, picture px. */
async function findText(runtime: OcrRuntime, page: PageSource, opts: ReadOptions): Promise<TextRegion[]> {
  const maxSide = opts.maxSide ?? DETECT_DEFAULTS.maxSide;
  const signal = opts.signal ? { signal: opts.signal } : {};
  if (!opts.region) return regionsFromMap(await runtime.detectText({ page, maxSide, ...signal }), opts);
  // One part: look at a crop of the pixels we have; lines are still read from the full picture.
  const { width: W } = sourceSize(page);
  const k = page.pixels.width / W;
  const [x0, y0, x1, y1] = opts.region;
  const px = Math.max(0, Math.floor(x0 * k));
  const py = Math.max(0, Math.floor(y0 * k));
  const crop = cropPixels(page.pixels, px, py, Math.ceil(x1 * k) - px, Math.ceil(y1 * k) - py);
  if (crop.width < 8 || crop.height < 8) return [];
  const found = regionsFromMap(await runtime.detectText({ page: { pixels: crop }, maxSide, ...signal }), opts);
  return found.map((r) => ({ ...r, quad: r.quad.map((p) => ({ x: (p.x + px) / k, y: (p.y + py) / k })) as TextQuad }));
}

function cropPixels(img: RgbaImage, x: number, y: number, w: number, h: number): RgbaImage {
  const cw = Math.max(1, Math.min(w, img.width - x));
  const ch = Math.max(1, Math.min(h, img.height - y));
  const data = new Uint8ClampedArray(cw * ch * 4);
  for (let r = 0; r < ch; r++) {
    const o = ((y + r) * img.width + x) * 4;
    data.set(img.data.subarray(o, o + cw * 4), r * cw * 4);
  }
  return { width: cw, height: ch, data };
}

/** Quad of the turned page; its first corner is again the top-left of the text as displayed. */
function upright(q: TextQuad, rotation: Rotation, w: number, h: number): TextQuad {
  if (!rotation) return q;
  const t = rotateQuad(q, rotation, w, h);
  const [x0, y0, x1, y1] = boundsOf(t);
  const cx = (x0 + x1) / 2;
  const cy = (y0 + y1) / 2;
  // Corner closest to the top-left in a square frame, then clockwise.
  const key = (p: { x: number; y: number }) => (p.x - cx) / Math.max(1, x1 - x0) + (p.y - cy) / Math.max(1, y1 - y0);
  let k = 0;
  for (let i = 1; i < 4; i++) if (key(t[i]!) < key(t[k]!)) k = i;
  return [t[k]!, t[(k + 1) & 3]!, t[(k + 2) & 3]!, t[(k + 3) & 3]!];
}

/**
 * A place on the upright page → the same place in the picture as it was given (`readLine`, native
 * modules that read the file). They only differ when `page.rotation` is not 0.
 */
export function toPictureQuad(page: Pick<DocPage, "width" | "height" | "rotation">, at: Bounds | TextQuad): TextQuad {
  return rotateQuad(isBounds(at) ? quadOf(at) : at, inverse(page.rotation), page.width, page.height);
}
