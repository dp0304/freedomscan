/**
 * A document as the finance readers look at it: pieces of text with their places, labels with the
 * value that belongs to them, and values with the box and the confidence of their own characters.
 */
import { fold1to1, hanFold, hasOtherLetters, OTHER_LETTERS, ownLetters, scriptOfWord, writingOf } from "@freedomscan/core";
import { boundsOf, sliceQuad, unionBounds } from "../geometry.ts";
import type { Bounds, DocBlock, DocPage, OcrDocument, TableBlock, TableCell } from "../types.ts";
import type { Found } from "./types.ts";

// ---------------------------------------------------------------------------
// Folding
// ---------------------------------------------------------------------------

/** Japanese forms that differ from both Chinese ones, so that one label list serves all three. */
const SHINJITAI: Record<string, string> = { 発: "发", 価: "价", 売: "卖", 単: "单", 対: "对", 総: "总", 経: "经", 検: "检", 変: "变", 営: "营", 収: "收", 円: "圆", 帯: "带", 販: "贩", 払: "付", 税: "税", 稅: "税", 説: "说", 臺: "台", 值: "值", 値: "值", 歩: "步", 様: "样", 図: "图", 証: "证" };

/** Lower case, half width, no accents, one Chinese spelling. Same length as `s`: offsets stay valid. */
export function foldText(s: string, script = hasOtherLetters(s) ? scriptOfWord(s) : undefined): string {
  // "Cyммa": the camera takes some letters of a Russian or Greek word for their Latin twins.
  const f = hanFold(script ? ownLetters(fold1to1(s), script) : fold1to1(s));
  let out = "";
  for (let i = 0; i < f.length; i++) out += SHINJITAI[f[i]!] ?? f[i];
  return out.length === s.length ? out : fold1to1(s);
}

/** Written without blanks, or with blanks anywhere ("합 계", "名　　称"). */
export const HAN = /[\u3005-\u3007\u3040-\u30ff\u3400-\u9fff\uf900-\ufaff\uac00-\ud7af]/;
/** Where one of these stands next to it, a label is only a part of a longer word. */
const LETTER = new RegExp(`[a-z${OTHER_LETTERS}]`);
const LETTERS = new RegExp(`[a-z\\u3040-\\u30ff\\u3400-\\u9fff\\uac00-\\ud7af${OTHER_LETTERS}]`, "g");
/** How many letters of any script a folded text has. */
export const lettersIn = (folded: string): number => (folded.match(LETTERS) ?? []).length;

// ---------------------------------------------------------------------------
// Labels
// ---------------------------------------------------------------------------

export interface Labels<K extends string> {
  /** `in`: letters the labels of this part have at least one of. */
  parts: { re: RegExp; in?: RegExp }[];
  keys: Map<string, K>;
}

/** Labels in these letters are looked for where such letters are, and only there: a paper in English never pays for Thai. */
const OWN_LETTERS = [/[\uac00-\ud7af]/, /[\u0400-\u052f]/, /[\u0370-\u03ff]/, /[\u0620-\u06d3]/, /[\u0900-\u097f]/, /[\u0e01-\u0e4e]/];

export interface LabelHit<K extends string> {
  key: K;
  start: number;
  end: number;
  /** Where the value starts, behind colon and spaces. */
  value: number;
  colon: boolean;
}

const squeeze = (s: string): string => s.replace(/\s+/g, "");

/** Labels per key, separated by "|", in any script and spelling. */
export function labels<K extends string>(...lists: Partial<Record<K, string>>[]): Labels<K> {
  const keys = new Map<string, K>();
  const all: string[][] = [[], ...OWN_LETTERS.map(() => [])];
  for (const defs of lists) for (const k in defs) {
    for (const raw of defs[k]!.split("|")) {
      const l = foldText(raw.trim()).replace(/\s+/g, " ");
      if (!l || keys.has(squeeze(l))) continue;
      keys.set(squeeze(l), k);
      all[OWN_LETTERS.findIndex((re) => re.test(l)) + 1]!.push(l);
    }
  }
  // Printed labels are often spread out ("名　　称"): spaces may stand between any two Chinese characters.
  const source = (l: string): string => Array.from(l, (c, i) => (c === " " ? "\\s*" : c.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&") + (HAN.test(c) && i + 1 < l.length ? "\\s*" : ""))).join("");
  const parts = all.map((list, i) => ({ re: new RegExp(list.sort((a, b) => b.length - a.length).map(source).join("|"), "g"), ...(i ? { in: OWN_LETTERS[i - 1]! } : {}), some: list.length > 0 }));
  return { parts: parts.filter((p) => p.some), keys };
}

/** "Bill to: Test Client Inc": a word in the middle of a name, though "client" is a label elsewhere. */
function inAName(text: string, before: LabelHit<string> | undefined, start: number, end: number): boolean {
  return before?.colon === true && /^[a-z][a-z\s&.,'’-]*$/.test(text.slice(before.value, start)) && /^(?:$|\s+[a-z])/.test(text.slice(end));
}

/** Labels in a folded text, longest first at every place. */
export function findLabels<K extends string>(text: string, set: Labels<K>): LabelHit<K>[] {
  const out: LabelHit<K>[] = [];
  let more = false;
  for (const { re, in: letters } of set.parts) if (!letters || letters.test(text)) {
    const before = out.length;
    findIn(text, re, set, out);
    more ||= before > 0 && out.length > before;
  }
  if (!more) return out;
  // "IBAN: … 예금주: …": labels in two scripts on one line. 「합계금액 (VAT 포함) 143,000원」: the word in the brackets belongs to the label
  // before it, not to the sum behind them.
  const aside = (h: LabelHit<K>, o: LabelHit<K>): boolean => h.end < o.value && /^\s?(?:포함|별도|제외)/.test(text.slice(h.end));
  return out.sort((a, b) => a.start - b.start || b.end - a.end).filter((h, i, all) => !all.slice(0, i).some((o) => o.end > h.start || aside(h, o)));
}

function findIn<K extends string>(text: string, re: RegExp, set: Labels<K>, out: LabelHit<K>[]): void {
  re.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    const start = m.index;
    const end = start + m[0].length;
    const tail = /^(?:\s*\([^()]{0,14}\))?\s*[.#№]*\s*(:|=)?\s*/.exec(text.slice(end))!;
    const colon = !!tail[1];
    const han = HAN.test(m[0]);
    const before = text[start - 1] ?? " ";
    const after = text[end] ?? " ";
    const glued = HAN.test(before);
    // "测试客户 帐号:" holds 帐号, not a 客户帐号 that starts in the middle of a name.
    const ok = han ? (colon ? !(glued && /\s/.test(m[0])) : !glued && !HAN.test(after)) : !LETTER.test(before) && !/\d/.test(before) && !LETTER.test(after);
    if (!ok || (!colon && !han && inAName(text, out[out.length - 1], start, end))) {
      re.lastIndex = start + 1;
      continue;
    }
    out.push({ key: set.keys.get(squeeze(m[0]))!, start, end, value: end + tail[0].length, colon });
  }
}

/** The key of a text that is a label and nothing else (a column title); brackets do not count. */
export function labelOnly<K extends string>(text: string, set: Labels<K>): K | undefined {
  const s = squeeze(foldText(text));
  return set.keys.get(s) ?? set.keys.get(s.replace(/[:.*]+$/, "")) ?? set.keys.get(s.replace(/\([^()]*\)|\[[^\]]*\]/g, "").replace(/[:.*]+$/, ""));
}

// ---------------------------------------------------------------------------
// Pieces
// ---------------------------------------------------------------------------

export interface Piece {
  page: DocPage;
  text: string;
  /** `foldText(text)` */
  fold: string;
  box: Bounds;
  block: DocBlock;
  /** Set for text in a table. */
  table?: TableBlock;
  cell?: TableCell;
  size: number;
  bold: boolean;
  /** px between the piece and what follows it on the same printed line are not known; order is. */
  order: number;
}

export interface View {
  doc: OcrDocument;
  pieces: Piece[];
  /** All text, folded, one piece per line. */
  text: string;
}

interface Char {
  c: string;
  box: () => Bounds;
  score: number;
}

/** Printed characters of a block or cell. A line that runs through several cells is cut at their edges. */
function charsOf(page: DocPage, lines: readonly number[], cell?: Bounds): Char[] {
  const out: Char[] = [];
  for (const n of lines) {
    const l = page.lines[n];
    if (!l) continue;
    const chars = Array.from(l.text);
    const partly = cell && !l.vertical && (l.bounds[0] < cell[0] - 4 || l.bounds[2] > cell[2] + 4);
    const width = l.bounds[2] - l.bounds[0];
    for (let i = 0; i < chars.length; i++) {
      if (/\s/.test(chars[i]!)) continue;
      const a = l.spans[2 * i] ?? 0;
      const b = l.spans[2 * i + 1] ?? 1;
      if (partly) {
        const x = l.bounds[0] + ((a + b) / 2) * width;
        if (x < cell[0] - 2 || x > cell[2] + 2) continue;
      }
      out.push({ c: chars[i]!, box: () => boundsOf(sliceQuad(l.quad, a, b, l.vertical)), score: l.scores[i] ?? l.confidence });
    }
  }
  return out;
}

/** The text as it is printed. `view.text` is folded to simplified characters: there a paper from Taipei looks like one from Beijing. */
export const printedText = (view: View): string => view.pieces.map((p) => p.text).join("\n");

/** Where `text` stands among printed characters. Texts edited afterwards are not found. */
function locate(chars: readonly Char[], text: string): { box: Bounds; scores: number[] } | undefined {
  const want = squeeze(text);
  if (!want) return undefined;
  const at = chars.map((c) => c.c).join("").indexOf(want);
  if (at < 0) return undefined;
  // `chars` holds code points, the strings count UTF-16 units: the same unless there are astral characters.
  const n = Array.from(want).length;
  const from = Array.from(chars.map((c) => c.c).join("").slice(0, at)).length;
  const part = chars.slice(from, from + n);
  // Narrow or wide brackets: the recognizer hesitates, a reader does not.
  const said = part.filter((c) => !/[()（）\[\]【】]/.test(c.c));
  return { box: unionBounds(part.map((c) => c.box())), scores: (said.length ? said : part).map((c) => c.score) };
}

/** What is written in Latin letters in every language: "IBAN" is no Greek word, though Greek has all its capitals. */
const LATIN = /(?<![a-z])(?:iban|bic|swift|vat|tax|total|pos|tin|no|x|eur|usd|bgn|mkd|atm|pin)(?![a-z])/g;
function withLatin(plain: string, own: string): string {
  return own === plain ? own : [...plain.matchAll(LATIN)].reduce((s, m) => s.slice(0, m.index) + m[0] + s.slice(m.index + m[0].length), own);
}

export function viewOf(doc: OcrDocument): View {
  const pieces: Piece[] = [];
  for (const page of doc.pages) {
    for (const block of page.blocks) {
      const add = (text: string, lines: readonly number[], style: { size: number; bold: boolean }, box: Bounds, table?: TableBlock, cell?: TableCell): void => {
        const parts = text.split(table ? /\n/ : /[\n\t]/).filter((t) => t.trim());
        const chars = parts.length > 1 ? charsOf(page, lines, cell?.box) : [];
        for (const t of parts) {
          pieces.push({ page, text: t, fold: foldText(t), box: (parts.length > 1 ? locate(chars, t)?.box : undefined) ?? box, block, ...(table ? { table, cell } : {}), size: style.size, bold: style.bold, order: pieces.length });
        }
      };
      if (block.type === "table") for (const c of block.cells) add(c.text, c.lines, c.style, c.box, block, c);
      else if (block.type === "text") add(block.text, block.lines, block.style, block.box);
      else add(block.text, block.lines, { size: 0, bold: false }, block.box);
    }
  }
  // "CYMMA" on a Russian receipt: read in Latin letters from the first to the last. What the other words are written in tells.
  const { main } = writingOf(pieces.map((p) => p.text).join("\n"));
  if (main === "cyrl" || main === "grek") for (const p of pieces) p.fold = withLatin(p.fold, foldText(p.text, main));
  return { doc, pieces, text: pieces.map((p) => p.fold).join("\n") };
}

// ---------------------------------------------------------------------------
// Values
// ---------------------------------------------------------------------------

/** A stretch of a piece that should hold a value. `trust` says how sure it is that it belongs to its label. */
export interface Value {
  piece: Piece;
  start: number;
  end: number;
  trust: number;
}

export const valueText = (v: Value): string => v.piece.text.slice(v.start, v.end);

/** Characters are sure when all of them are: one bad digit spoils a number. */
const sure = (scores: readonly number[]): number => (scores.length ? 0.4 * (scores.reduce((a, b) => a + b, 0) / scores.length) + 0.6 * Math.min(...scores) : 0.9);

/** The scores of the characters from `start` to `end` of a piece, blanks left out; undefined when they cannot be told. */
export function scoresAt(piece: Piece, start: number, end: number): number[] | undefined {
  const text = squeeze(piece.text.slice(start, end));
  const lines = piece.cell?.lines ?? (piece.block.type === "table" ? [] : piece.block.lines);
  const scores = locate(charsOf(piece.page, lines, piece.cell?.box), text)?.scores;
  return scores?.length === Array.from(text).length ? scores : undefined;
}

/** A value with the place and the confidence of the characters from `start` to `end` of its piece. */
export function found<T>(v: Value, value: T, start = v.start, end = v.end, factor = 1): Found<T> {
  const { piece } = v;
  let [a, b] = [start, end];
  while (a < b && /\s/.test(piece.text[a]!)) a++;
  while (b > a && /\s/.test(piece.text[b - 1]!)) b--;
  const text = piece.text.slice(a, b);
  const lines = piece.cell?.lines ?? (piece.block.type === "table" ? [] : piece.block.lines);
  const spot = locate(charsOf(piece.page, lines, piece.cell?.box), text);
  const confidence = Math.min(0.99, (spot ? sure(spot.scores) : (piece.cell ?? piece.block).confidence) * v.trust * factor);
  return { value, text, confidence: Math.round(confidence * 100) / 100, page: piece.page.page, box: spot?.box ?? piece.box, source: "text" };
}

const height = (b: Bounds): number => b[3] - b[1];

function cellAt(table: TableBlock, row: number, column: number): TableCell | undefined {
  return table.cells.find((c) => row >= c.row && row < c.row + c.rowSpan && column >= c.column && column < c.column + c.columnSpan);
}

/** Arabic and Persian: what follows stands to the left. */
export const toTheLeft = (folded: string): boolean => /[\u0620-\u06d3]/.test(folded);

/** "1.122,88 €", "KRW 16,350": a figure and nothing else. */
const FIGURE = /^[^\p{L}\d]*(?:\p{Lu}{1,3}\$?\s?)?\d[\d.,' ]*(?:\s?(?:[^\p{L}\d\s]|\p{L}{1,3}\.?))?$/u;

/**
 * What stands behind a piece on the same height (to its right, in Arabic to its left), and what stands below it.
 * With `far` a figure at the other edge of the page counts as well: "Total ............ 12.50".
 */
export function neighbours(view: View, p: Piece, far = false): { right?: Piece; below?: Piece } {
  const own = view.pieces.filter((q) => q.page === p.page && q !== p);
  if (p.table && p.cell) {
    const { table, cell } = p;
    const first = (c: TableCell | undefined) => (c ? own.find((q) => q.cell === c) : undefined);
    let right: Piece | undefined;
    if (toTheLeft(p.fold)) for (let x = cell.column - 1; x >= 0 && !right; x--) right = first(cellAt(table, cell.row, x));
    for (let x = cell.column + cell.columnSpan; x < table.columns && !right; x++) right = first(cellAt(table, cell.row, x));
    const below = own.find((q) => q.cell === cell && q.order === p.order + 1) ?? first(cellAt(table, cell.row + cell.rowSpan, cell.column));
    return { ...(right ? { right } : {}), ...(below ? { below } : {}) };
  }
  const h = Math.max(height(p.box), p.size); // boxes hug the ink: "Bill To" is lower than its line
  const free = own.filter((q) => !q.table && q.block.type !== "stamp");
  const level = free.filter((q) => Math.min(q.box[3], p.box[3]) - Math.max(q.box[1], p.box[1]) > 0.5 * Math.min(height(p.box), height(q.box)));
  const left = toTheLeft(p.fold) ? level.filter((q) => q.box[2] < p.box[0] + h * 0.3).sort((a, b) => b.box[2] - a.box[2])[0] : undefined;
  const next = left ?? level.filter((q) => q.box[0] > p.box[2] - h * 0.3).sort((a, b) => a.box[0] - b.box[0])[0];
  const right = next && (left || next.box[0] - p.box[2] < (far && FIGURE.test(next.fold) ? 0.9 : 0.35) * p.page.width) ? next : undefined;
  const below = free
    .filter((q) => q.box[1] > p.box[1] + height(p.box) * 0.6 && q.box[1] - p.box[3] < h * 1.6 && Math.min(q.box[2], p.box[2]) - Math.max(q.box[0], p.box[0]) > 0)
    .sort((a, b) => a.box[1] - b.box[1] || a.box[0] - b.box[0])[0];
  return { ...(right ? { right } : {}), ...(below ? { below } : {}) };
}

export interface Labelled<K extends string> extends LabelHit<K> {
  piece: Piece;
  /** Where the value may be, best first. */
  values: Value[];
}

/** "TOTAL | (Qty 2.00 | 60,000": the number of things stands between the label and its amount. */
const COUNT = /^\s*\(?\s*(?:(?:qty|quantity|数量|件数|点数)[\s\d.,:x)]*|\d+\s*(?:items?|itms?|pcs|点|件|個|个)\s*\)?)$/;

/** Every label of the document with the places of its value. Values of `open` labels may begin with a label themselves (remarks). `far`: see `neighbours`. */
export function scan<K extends string>(view: View, set: Labels<K>, open: ReadonlySet<K> = new Set(), far = false): Labelled<K>[] {
  const hits = view.pieces.map((p) => findLabels(p.fold, set));
  const whole = (p: Piece): Value => ({ piece: p, start: 0, end: p.text.length, trust: 0.97 });
  const free = (p: Piece | undefined, key: K): p is Piece => !!p && (open.has(key) || !(hits[p.order]![0]?.start === 0));
  return view.pieces.flatMap((piece, i) =>
    hits[i]!.map((h, k): Labelled<K> => {
      const end = hits[i]![k + 1]?.start ?? piece.text.length;
      const values: Value[] = [];
      if (/[^\s:.,;|/()-]/.test(piece.fold.slice(h.value, end))) values.push({ piece, start: h.value, end, trust: h.colon ? 1 : 0.98 });
      // "8,240.55 الرصيد الافتتاحي": the line begins on the right, its number stands on the left.
      else if (k === 0 && toTheLeft(piece.fold.slice(h.start)) && /\d/.test(piece.fold.slice(0, h.start))) values.push({ piece, start: 0, end: h.start, trust: 0.96 });
      // The number may still stand beside it: "VAT @ 20%" | "96.00"
      if (k === hits[i]!.length - 1) {
        const { right: next, below } = neighbours(view, piece, far);
        const right = next && COUNT.test(next.fold) ? neighbours(view, next, far).right : next;
        const titles = piece.table && piece.cell && piece.cell.row < piece.table.headerRows;
        if (free(right, h.key) && !titles) values.push(whole(right));
        if (free(below, h.key)) values.push({ ...whole(below), trust: titles ? 0.97 : 0.94 });
        // The first line of a list of sums may pass for a row of titles.
        if (free(right, h.key) && titles) values.push({ ...whole(right), trust: 0.95 });
      }
      return { ...h, piece, values };
    }),
  );
}
