/**
 * Text lines as the layout sees them: exact ink edges in the reading frame, type size, weight and
 * colour, and the blank gaps inside a line where it may have to be divided between two table cells.
 */
import { boundsOf, sliceQuad } from "../geometry.ts";
import { hasOtherLetters, reach } from "../letterforms.ts";
import { type Face, textWidth } from "../metrics.ts";
import type { Bounds, TextLine, TextStyle } from "../types.ts";
import { type Frame, isTurned, weightedMedian } from "./frame.ts";
import { type Analysis, paperAt } from "./pixels.ts";
import type { Rules } from "./rules.ts";
import { type Blank, borders, wordBorder, wordOdds } from "../scripts/korean.ts";
import { CJK_CHAR, HANGUL, median } from "./text.ts";

export interface Gap {
  /** Before this character of `Array.from(text)`. */
  index: number;
  x0: number;
  x1: number;
}

export interface Item {
  line: TextLine;
  text: string;
  /** Ink box in the frame. */
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  /** Middle of the line box (steadier than the ink, which depends on the letters). */
  cy: number;
  /** Line box before it was pulled in to the ink; the character positions refer to it. */
  left: number;
  right: number;
  top: number;
  bottom: number;
  /** Em, frame px. */
  size: number;
  style: TextStyle;
  /** Runs across the reading direction: labels turned by 90°. */
  turned: boolean;
  /** The box follows the ink. */
  trimmed: boolean;
  gaps: Gap[];
  /** Widest blank before each character, frame px; only when a picture was measured. */
  blanks?: Float32Array;
  /** A stamp lies over it: the height of the ink says nothing. */
  covered?: boolean;
  /** The item this one was cut out of. */
  whole?: Item;
}

const DESCENDER = /[gjpqyQ,;()[\]{}|@$_ßçţş§]/;
const TALL = /[A-Z0-9bdfhijklt()[\]{}|/\\!?%&@#$ßÀ-Þ'"“”‘’£€]/;

/** Ink height of a text in em: from its highest to its lowest letter. */
function inkHeight(text: string): number {
  if (/[\u3400-\u9fff\uf900-\ufaff\u3040-\u30ff\uac00-\ud7a3]/.test(text)) return 0.92;
  const other = hasOtherLetters(text) ? reach(text) : { up: 0, down: 0 };
  return Math.max(other.up, TALL.test(text) ? 0.72 : other.up ? 0 : 0.53) + Math.max(other.down, DESCENDER.test(text) ? 0.21 : 0);
}

/** A line's box in the frame; the mean of its corners takes out what little skew is left. */
export function frameBox(line: TextLine, frame: Frame): Bounds {
  const pts = line.quad.map(frame.to);
  const xs = pts.map((p) => p.x).sort((p, q) => p - q);
  const ys = pts.map((p) => p.y).sort((p, q) => p - q);
  return [(xs[0]! + xs[1]!) / 2, (ys[0]! + ys[1]!) / 2, (xs[2]! + xs[3]!) / 2, (ys[2]! + ys[3]!) / 2];
}

/** Distances inside a line that can hide a cell border, em. Word spaces are 0.25–0.35. */
const MIN_GAP = 0.45;

/** Full-width marks bring half an em of blank with them. */
const ownBlank = (before: string, after: string): number => (/[，。、；：！？）》」』】〕”’·・]/.test(before) ? 0.55 : 0) + (/[（《「『【〔“‘·・]/.test(after) ? 0.5 : 0);

export function makeItems(lines: readonly TextLine[], frame: Frame, a: Analysis | null, rules: Rules, stamps: readonly Bounds[] = []): Item[] {
  const boxes = lines.map((l) => frameBox(l, frame));
  return lines.map((line, index) => {
    // Characters stacked in a narrow cell ("购买方信息") run across the lines as well.
    const stacked = line.vertical && Array.from(line.text).length > 1;
    const turned = frame.vertical ? !line.vertical && Array.from(line.text).length > 1 : isTurned(line) || stacked || Math.abs(line.quad[1].y - line.quad[0].y) > Math.abs(line.quad[1].x - line.quad[0].x);
    const [x0, y0, x1, y1] = boxes[index]!;
    const box = { x0, y0, x1, y1 };
    const item: Item = {
      line,
      text: line.text,
      ...box,
      cy: (box.y0 + box.y1) / 2,
      left: box.x0,
      right: box.x1,
      top: box.y0,
      bottom: box.y1,
      size: 0,
      style: line.style ?? { size: 0, bold: false, family: "sans" },
      turned,
      trimmed: false,
      gaps: [],
      ...(stamps.some((s) => s[0] < x1 && s[2] > x0 && s[1] < y1 && s[3] > y0) ? { covered: true } : {}),
    };
    if (a) trimToInk(item, a, rules, bandOf(boxes, index));
    else gapsFromSpans(item);
    // "合 计", "金 额": a short word set wide, not two texts.
    const letters = Array.from(item.text.replace(/\s/g, ""));
    if (item.gaps.length && item.gaps.length === letters.length - 1 && letters.length <= 5 && letters.every((c) => CJK_CHAR.test(c))) item.gaps = [];
    else closeSpaced(item, rules);
    item.size = line.style?.size || sizeOf(item, item.style);
    return item;
  });
}

/** Where a line's ink can lie: halfway to the lines above and below, whose letters can reach into its box. */
function bandOf(boxes: readonly Bounds[], index: number): [number, number] {
  const b = boxes[index]!;
  const cy = (b[1] + b[3]) / 2;
  const h = b[3] - b[1];
  let top = -Infinity;
  let bottom = Infinity;
  for (let j = 0; j < boxes.length; j++) {
    const o = boxes[j]!;
    if (j === index || o[1] >= b[3] || o[3] <= b[1] || Math.min(b[2], o[2]) - Math.max(b[0], o[0]) < 0.15 * Math.min(b[2] - b[0], o[2] - o[0])) continue;
    const d = (o[1] + o[3]) / 2 - cy;
    const oh = o[3] - o[1];
    if (Math.abs(d) < 0.3 * Math.min(h, oh)) continue;
    const at = cy + (d * h) / (h + oh);
    if (d < 0) top = Math.max(top, at);
    else bottom = Math.min(bottom, at);
  }
  return [top, bottom];
}

const WIDE = /[\u2e80-\u9fff\uf900-\ufaff\u3000-\u30ff\uff00-\uffef“”‘’—…·]/;

/**
 * Spaces as the print shows them. The recognizer drops some ("45cm") and writes others where nothing
 * is ("经研究决定， 自"). Needs the final type size, so it runs after the styles are measured.
 */
export function fitSpaces(items: readonly Item[]): void {
  const lines = items.filter((i) => i.blanks && !i.turned);
  // How far apart the words of Korean stand depends on the face: all lines together tell.
  const korean = new Map(lines.filter((i) => HANGUL.test(i.text)).map((i) => [i, koreanBlanks(i, i.blanks!)] as const));
  const page = borders([...korean.values()].flatMap((m) => [...m.values()]));
  for (const i of lines) {
    const own = korean.get(i);
    fitSpacesOf(i, i.blanks!, own?.size ? { blanks: own, from: wordBorder([...own.values()], page) } : undefined);
  }
}

/** "2026-12-0318:24:09": a date ends here and a time begins. */
const dateBefore = (chars: readonly string[], i: number): boolean =>
  /(?:\d{4}|\b\d{2,3})[-/.]\d{1,2}[-/.]\d{2}$/.test(chars.slice(Math.max(0, i - 10), i).join("")) && /^\d{1,2}[:：]\d{2}/.test(chars.slice(i, i + 5).join(""));

/** The blanks of a Korean line beside its syllables, by the index of the character behind them. */
function koreanBlanks({ text, size }: Item, blanks: Float32Array): Map<number, Blank> {
  const chars = Array.from(text);
  const out = new Map<number, Blank>();
  for (let i = 1, prev = 0; i < chars.length; i++) {
    if (/\s/.test(chars[i]!)) continue;
    const [a, b] = [chars[prev]!, chars[i]!];
    prev = i;
    if (HANGUL.test(a) || HANGUL.test(b)) out.set(i, { wide: blanks[i]! / size, odds: wordOdds(a, b) });
  }
  return out;
}

/** Where web and mail addresses stand in a line: there is no blank in "www.island-power.example", however the letters stand. */
const addressesIn = (text: string): [number, number][] => Array.from(text.matchAll(/(?:https?:\/\/|www\.)[!-~]+|[\w.+-]+@[\w-]+(?:\.[\w-]+)+/gi), (m) => [m.index, m.index + m[0].length]);

/** `korean`: its blanks beside syllables, and from which width on they part words. */
function fitSpacesOf(item: Item, blanks: Float32Array, korean?: { blanks: ReadonlyMap<number, Blank>; from: number }): void {
  const chars = Array.from(item.text);
  const em = item.size;
  // Letter-spaced type has wide blanks everywhere.
  const inner = [...blanks].filter((_, i) => i > 0 && !/\s/.test(chars[i]!) && !/\s/.test(chars[i - 1]!));
  const usual = median(inner);
  /** For each character: a space before it is taken out, kept or put in. */
  const drop = new Set<number>();
  const add = new Set<number>();
  const whole = addressesIn(item.text);
  for (let i = 1; i < chars.length; i++) {
    if (/\s/.test(chars[i]!) || whole.some(([from, to]) => i > from && i < to)) continue;
    let prev = i - 1;
    while (prev >= 0 && /\s/.test(chars[prev]!)) prev--;
    if (prev < 0) continue;
    const [a, b] = [chars[prev]!, chars[i]!];
    // A middle dot takes a full width between Han characters and a third of one between words.
    const small = /[·・]/.test(a) ? !CJK_CHAR.test(chars[prev - 1] ?? "") : /[·・]/.test(b) && !CJK_CHAR.test(a);
    const blank = blanks[i]! / em - (small ? 0.16 : endBlank(a) + startBlank(b));
    const wide = !small && WIDE.test(a) && WIDE.test(b);
    if (prev < i - 1) {
      if (wide && blank < 0.3) for (let k = prev + 1; k < i; k++) drop.add(k);
    } else if (korean?.blanks.has(i)) {
      if (korean.blanks.get(i)!.wide > korean.from) add.add(i);
    } else if (blank * em > 2.5 * usual) {
      const joint = small ? 0.16 : wide ? 0.7 : WIDE.test(a) || WIDE.test(b) ? (/[.)]/.test(a) ? 0.24 : 0.6) : /\d/.test(a) && /\d/.test(b) ? (dateBefore(chars, i) ? 0.1 : 0.32) : /[\p{L}\d]/u.test(a) && /[\p{L}\d]/u.test(b) ? 0.16 : 0.3;
      if (blank >= joint) add.add(i);
    }
  }
  if (!drop.size && !add.size) return;
  const { spans, scores } = item.line;
  const text: string[] = [];
  const s: number[] = [];
  const c: number[] = [];
  const at = new Map<number, number>();
  chars.forEach((ch, i) => {
    if (drop.has(i)) return;
    if (add.has(i)) {
      text.push(" ");
      s.push(spans[2 * i - 1]!, spans[2 * i]!);
      c.push(1);
    }
    at.set(i, text.length);
    text.push(ch);
    s.push(spans[2 * i]!, spans[2 * i + 1]!);
    c.push(scores[i] ?? 1);
  });
  item.text = text.join("");
  item.line = { ...item.line, text: item.text, spans: s, scores: c };
  item.gaps = item.gaps.map((g) => ({ ...g, index: at.get(g.index)! }));
  delete item.blanks;
}

/** Words that forms and tables set wide ("合　　计"), so that each character is found as a line of its own. */
const SPACED = new Set(
  "合计 合計 小计 小計 总计 總計 共计 共計 金额 金額 税额 稅額 单价 單價 数量 數量 单位 單位 备注 備註 姓名 日期 品名 品项 品項 摘要 余额 餘額 结余 結餘 序号 序號 编号 編號 地址 电话 電話 规格 規格 性别 性別 年龄 年齡 班级 班級 科目 时间 時間 星期 上午 下午 签字 簽名 签名 盖章 蓋章 收入 支出 借方 贷方 貸方 名称 名稱 项目 項目 部门 部門 职务 職務 职称 職稱 职业 職業 出生 生日 住址 住所 国籍 國籍 籍贯 籍貫 民族 学历 學歷 目录 目錄 附录 附錄 前言 摘要".split(" "),
);

/** A line of a form: it starts with one of these words, set wide or not. */
export const startsWithLabel = (text: string): boolean => SPACED.has(Array.from(text.replace(/\s/g, "")).slice(0, 2).join(""));

/** The same inside a line: the first blank of "性　別　　男" is in the label, the second one behind it. */
function closeSpaced(item: Item, rules: Rules): void {
  if (!item.gaps.length) return;
  const chars = Array.from(item.text);
  const blank = (i: number) => /\s/.test(chars[i]!);
  const before = (i: number) => {
    do i--;
    while (i >= 0 && blank(i));
    return i;
  };
  const after = (i: number) => {
    do i++;
    while (i < chars.length && blank(i));
    return i;
  };
  const open = new Set(item.gaps.map((g) => g.index));
  item.gaps = item.gaps.filter((g) => {
    const first = before(g.index);
    if (first < 0 || !SPACED.has(chars[first]! + chars[g.index]!)) return true;
    const next = after(g.index);
    const alone = (before(first) < 0 || open.has(first)) && (next >= chars.length || open.has(next) || /[:：]/.test(chars[next]!));
    return !alone || rules.v.some((r) => r.at > g.x0 && r.at < g.x1 && r.from < item.cy && r.to > item.cy);
  });
}

/** Puts such words together again. A printed line between the characters keeps them apart. */
export function joinSpaced(items: readonly Item[], rules: Rules): Item[] {
  const lone = items.filter((i) => !i.turned && Array.from(i.text).length === 1 && CJK_CHAR.test(i.text));
  if (lone.length < 2) return items.slice();
  const gone = new Set<Item>();
  const put = new Map<Item, Item>();
  for (const a of lone) {
    if (gone.has(a)) continue;
    const next = items
      .filter((b) => b !== a && b.x0 >= a.x1 && b.x0 - a.x1 < 7 * a.size && Math.abs(b.cy - a.cy) < 0.4 * a.size)
      .sort((p, q) => p.x0 - q.x0)[0];
    if (!next || gone.has(next) || !lone.includes(next) || !SPACED.has(a.text + next.text)) continue;
    if (rules.v.some((r) => r.at > a.x1 && r.at < next.x0 && r.from < a.cy && r.to > a.cy)) continue;
    const [p, q] = [a.line, next.line];
    const w = Math.max(1, next.right - a.left);
    const [e, f] = [(a.right - a.left) / w, 1 - (next.right - next.left) / w];
    const quad: TextLine["quad"] = [p.quad[0], q.quad[1], q.quad[2], p.quad[3]];
    const line: TextLine = { ...p, text: `${p.text} ${q.text}`, quad, bounds: boundsOf(quad), spans: [0, e, e, f, f, 1], scores: [p.scores[0] ?? 1, 1, q.scores[0] ?? 1], confidence: (p.confidence + q.confidence) / 2 };
    gone.add(next);
    put.set(a, { ...a, line, text: line.text, y0: Math.min(a.y0, next.y0), y1: Math.max(a.y1, next.y1), x1: next.x1, cy: (a.cy + next.cy) / 2, right: next.right, top: Math.min(a.top, next.top), bottom: Math.max(a.bottom, next.bottom), gaps: [] });
  }
  return items.filter((i) => !gone.has(i)).map((i) => put.get(i) ?? i);
}

/** Without a picture: where the characters say that nothing is printed. */
function gapsFromSpans(item: Item): void {
  const { spans, text } = item.line;
  const chars = Array.from(text);
  const w = item.x1 - item.x0;
  const em = item.line.style?.size || (item.bottom - item.top) / 1.3;
  let from = -1;
  for (let i = 0; i < chars.length; i++) {
    if (/\s/.test(chars[i]!)) continue;
    if (from >= 0) {
      const a = item.x0 + spans[2 * from + 1]! * w;
      const b = item.x0 + spans[2 * i]! * w;
      if (b - a >= (MIN_GAP + ownBlank(chars[from]!, chars[i]!)) * em) item.gaps.push({ index: i, x0: a, x1: b });
    }
    from = i;
  }
}

/** Pulls the box in to the ink and records the blanks inside. Printed lines do not count as ink. */
function trimToInk(item: Item, a: Analysis, rules: Rules, [from0, to0]: readonly [number, number]): void {
  if (item.turned) return;
  const { k, gray, width, height } = a;
  const x0 = Math.max(0, Math.floor(item.x0 * k));
  const x1 = Math.min(width, Math.ceil(item.x1 * k));
  const y0 = Math.max(0, Math.floor(Math.max(item.y0, from0) * k));
  const y1 = Math.min(height, Math.ceil(Math.min(item.y1, to0) * k));
  if (x1 - x0 < 3 || y1 - y0 < 3) return;
  // The part of each row that a printed line covers: columns lineFrom … lineTo of the box.
  const lineFrom = new Int32Array(y1 - y0);
  const lineTo = new Int32Array(y1 - y0);
  for (const r of rules.h) {
    const d = r.width * k * 0.5 + 1.6;
    const from = Math.max(0, Math.floor(r.from * k - 1.6) - x0);
    const to = Math.min(x1 - x0, Math.ceil(r.to * k + 1.6) - x0);
    if (r.at * k < y0 - d || r.at * k > y1 + d || from >= to) continue;
    for (let y = Math.max(y0, Math.floor(r.at * k - d)) - y0; y < Math.min(y1, r.at * k + d) - y0; y++) {
      lineFrom[y] = lineTo[y] ? Math.min(lineFrom[y]!, from) : from;
      lineTo[y] = Math.max(lineTo[y]!, to);
    }
  }
  const paper = paperAt(a, (x0 + x1) / 2, (y0 + y1) / 2);
  // White print on a dark band: the band is the paper. On a tinted stripe the tint is, or the noise
  // that JPEG leaves around letters would count as ink.
  const shades = new Uint16Array(33);
  let dark = 0;
  let n = 0;
  for (let y = y0; y < y1; y += 2) for (let x = x0; x < x1; x += 2) {
    n++;
    const v = gray[y * width + x]!;
    shades[v >> 3]!++;
    if (v < paper * 0.6) dark++;
  }
  const inverse = dark > 0.55 * n;
  let shade = 0;
  for (let i = 0; i < 32; i++) if (shades[i]! + shades[i + 1]! > shades[shade]! + shades[shade + 1]!) shade = i;
  const ground = Math.min(paper, Math.max(0.6 * paper, 8 * shade + 8));
  const w = x1 - x0;
  const h = y1 - y0;
  const level = inverse ? inverseLevel(gray, width, x0, x1, y0, y1) : ground - Math.max(18, ground * 0.16);
  const isInk = (v: number) => (inverse ? v > level : v < level);
  const skipCol = new Uint8Array(w);
  for (const r of rules.v) {
    if (r.at < item.x0 - 2 || r.at > item.x1 + 2 || r.to < item.y0 || r.from > item.y1) continue;
    const d = r.width * k * 0.5 + 1.6;
    for (let x = Math.max(x0, Math.floor(r.at * k - d)); x < Math.min(x1, r.at * k + d); x++) skipCol[x - x0] = 1;
  }
  const rows = new Uint16Array(h);
  const cols = new Uint16Array(w);
  // The box can reach over the edge of a coloured band: what is filled from side to side is no letter.
  if (inverse) {
    for (let x = 0; x < w; x++) {
      let c = 0;
      for (let y = y0; y < y1; y++) if (isInk(gray[y * width + x0 + x]!)) c++;
      if (c > 0.85 * h) skipCol[x] = 1;
    }
  }
  /** Ink of a letter, not of a printed line. */
  const letterAt = (x: number, y: number) => !skipCol[x] && (x < lineFrom[y]! || x >= lineTo[y]!) && isInk(gray[(y0 + y) * width + x0 + x]!);
  for (let y = 0; y < h; y++) {
    let c = 0;
    for (let x = 0; x < w; x++) if (letterAt(x, y)) c++;
    rows[y] = c;
  }
  // Filled from side to side at the top or the bottom: the edge of a band, not the foot of a letter.
  const full = (y: number) => rows[y]! > 0.85 * w;
  let top = 0;
  let bottom = h - 1;
  while (top < h && full(top)) top++;
  while (bottom >= 0 && full(bottom)) bottom--;
  if (top > 0 && top < 0.3 * h) rows.fill(0, 0, top);
  if (bottom < h - 1 && bottom > 0.7 * h) rows.fill(0, bottom + 1);
  for (let y = 0; y < h; y++) {
    if (rows[y]) for (let x = 0; x < w; x++) if (letterAt(x, y)) cols[x]!++;
  }
  let l = 0;
  let e = w - 1;
  while (l < e && !cols[l]) l++;
  while (e > l && !cols[e]) e--;
  if (e - l < 2) return;
  let t = 0;
  let b = h - 1;
  const least = Math.max(1, (e - l) * 0.004);
  while (t < b && rows[t]! < least) t++;
  while (b > t && rows[b]! < least) b--;
  const em = (item.bottom - item.top) / 1.3;
  // The outermost pixels are blur. The letters end where half of the ink is reached.
  const strongest = (xa: number, xb: number, ya: number, yb: number): number | null => {
    let v: number | null = null;
    for (let y = Math.max(0, ya); y <= Math.min(h - 1, yb); y++) for (let x = Math.max(0, xa); x <= Math.min(w - 1, xb); x++) {
      if (skipCol[x] || (x >= lineFrom[y]! && x < lineTo[y]!)) continue;
      const g = gray[(y0 + y) * width + x0 + x]!;
      if (v === null || (inverse ? g > v : g < v)) v = g;
    }
    return v;
  };
  const row = (y: number) => strongest(l, e, y, y);
  const col = (x: number) => strongest(x, x, t, b);
  item.x0 = (x0 + edge(col, l, 1, ground, inverse)) / k;
  item.x1 = (x0 + edge(col, e, -1, ground, inverse)) / k;
  item.y0 = (y0 + edge(row, t, 1, ground, inverse)) / k;
  item.y1 = (y0 + edge(row, b, -1, ground, inverse)) / k;
  item.trimmed = true;

  // Blanks between characters.
  const { spans } = item.line;
  const chars = Array.from(item.text);
  const length = item.right - item.left;
  const blanks = (item.blanks = new Float32Array(chars.length));
  let from = -1;
  let i = 0;
  for (let x = l; x <= e; x++) {
    if (cols[x]) {
      if (from >= 0) {
        const g0 = (x0 + from) / k;
        const g1 = (x0 + x) / k;
        const mid = (g0 + g1) / 2;
        // First character whose middle lies behind the gap.
        while (i < chars.length && item.left + ((spans[2 * i]! + spans[2 * i + 1]!) / 2) * length < mid) i++;
        while (i < chars.length && /\s/.test(chars[i]!)) i++;
        if (i > 0 && i < chars.length) {
          blanks[i] = Math.max(blanks[i]!, g1 - g0);
          if (g1 - g0 >= (MIN_GAP + ownBlank(chars[i - 1]!.trim() || chars[i - 2]!, chars[i]!)) * em) item.gaps.push({ index: i, x0: g0, x1: g1 });
        }
      }
      from = -1;
    } else if (from < 0) from = x;
  }
}

/**
 * Exact position of an edge of the ink, from the outermost row or column that has any. `at` gives the
 * strongest ink of a row, null outside or on a printed line; `step` leads into the letters.
 */
function edge(at: (i: number) => number | null, first: number, step: 1 | -1, ground: number, inverse: boolean): number {
  const outer = step > 0 ? first : first + 1;
  const v: (number | null)[] = [];
  for (let i = -1; i < 5; i++) v.push(at(first + i * step));
  const known = v.filter((x) => x !== null);
  if (known.length < 3) return outer;
  const full = inverse ? Math.max(...known) : Math.min(...known);
  const half = (ground + full) / 2;
  const deep = (x: number | null) => x !== null && (inverse ? x >= half : x <= half);
  const n = v.findIndex(deep);
  if (n < 0) return outer;
  const [before, own] = [n ? v[n - 1]! : null, v[n]!];
  const share = before === null || before === own ? 0.5 : (before - half) / (before - own);
  // Pixel i covers i … i + 1, its value stands for the middle.
  const middle = first + (n - 1) * step + 0.5;
  return middle + step * (share - 1);
}

/** Middle between the dark band and the white letters. */
function inverseLevel(gray: Uint8Array, width: number, x0: number, x1: number, y0: number, y1: number): number {
  let lo = 255;
  let hi = 0;
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
    const v = gray[y * width + x]!;
    if (v < lo) lo = v;
    if (v > hi) hi = v;
  }
  return (lo + hi) / 2;
}

/** Blank part of a character's own box on the outer side: ink does not start at the edge of the em. */
const startBlank = (ch: string): number => (/[（《〈【「『〔［“‘]/.test(ch) ? 0.52 : /[·・]/.test(ch) ? 0.35 : ch === "1" ? 0.1 : 0.045);
const endBlank = (ch: string): number => (/[，。、；：）》〉】」』〕］”’]/.test(ch) ? 0.5 : /[·・]/.test(ch) ? 0.35 : ch === "1" ? 0.15 : 0.045);

/**
 * Em of a line. The width of the text between its blanks gives it to about a percent when the type
 * is set normally; the height of the ink is rougher, but right for spaced-out titles and short text.
 */
export function sizeOf(item: Item, face: Face): number {
  if (item.turned) return Math.max(1, Math.min(item.x1 - item.x0, item.y1 - item.y0) / 1.3);
  const chars = Array.from(item.text);
  let natural = 0;
  let ink = 0;
  let x = item.x0;
  let i = 0;
  for (const g of [...item.gaps, null]) {
    const part = chars.slice(i, g ? g.index : chars.length).join("").trim();
    if (part) {
      natural += textWidth(part, face, 0.12) - startBlank(part[0]!) - endBlank(part[part.length - 1]!);
      ink += (g ? g.x0 : item.x1) - x;
    }
    if (g) {
      i = g.index;
      x = g.x1;
    }
  }
  const byHeight = item.trimmed ? (item.y1 - item.y0) / inkHeight(item.text) : (item.bottom - item.top) / 1.3;
  if (natural < 0.3) return byHeight;
  const byWidth = ink / natural;
  const letters = chars.length;
  // Spaced-out type is short; in a long line a wrong height is more likely than a wrong width.
  const trust = item.covered ? 1.8 : letters >= 22 ? 1.45 : letters >= 10 ? 1.27 : 1.18;
  if (item.covered && letters >= 4 && byWidth < trust * byHeight && byHeight < trust * byWidth) return byWidth;
  if (byWidth > trust * byHeight || letters < 3) return byHeight;
  // Much higher than wide: ink of something else (a border, a stain) stands over or under the letters.
  if (byWidth < byHeight / trust) return letters < 4 ? byHeight : byWidth;
  const w = Math.min(1, letters / (CJK_CHAR.test(item.text) || HANGUL.test(item.text) ? 6 : 14));
  return byWidth * w + byHeight * (1 - w);
}

/** Gives lines of nearly the same size exactly the same size: what is one size on paper differs by a few percent in the measurements. */
export function snapSizes(items: readonly Item[]): void {
  const open = items.filter((i) => !i.line.style?.size).map((i) => ({ i, w: Math.max(1, Array.from(i.text).length) }));
  while (open.length) {
    // The size with the most text around it.
    let best = 0;
    let bestWeight = -1;
    for (const o of open) {
      let w = 0;
      for (const q of open) if (Math.abs(q.i.size / o.i.size - 1) < 0.05) w += q.w;
      if (w > bestWeight) {
        bestWeight = w;
        best = o.i.size;
      }
    }
    const group = open.filter((o) => Math.abs(o.i.size / best - 1) < 0.075);
    const size = weightedMedian(group.map((g) => ({ v: g.i.size, w: g.w })));
    for (const g of group) {
      g.i.size = size;
      g.i.style = { ...g.i.style, size };
      open.splice(open.indexOf(g), 1);
    }
  }
}

/** Divides an item before the given characters (indices of its gaps). */
export function splitItem(item: Item, at: readonly Gap[]): Item[] {
  if (!at.length) return [item];
  const cuts = at.slice().sort((a, b) => a.index - b.index);
  const chars = Array.from(item.text);
  const { spans, scores } = item.line;
  const out: Item[] = [];
  let from = 0;
  for (let c = 0; c <= cuts.length; c++) {
    const cut = cuts[c];
    const to = cut ? cut.index : chars.length;
    let a = from;
    let b = to;
    while (a < b && /\s/.test(chars[a]!)) a++;
    while (b > a && /\s/.test(chars[b - 1]!)) b--;
    from = to;
    if (a >= b) continue;
    const left = a > 0 ? (spans[2 * a - 1]! + spans[2 * a]!) / 2 : 0;
    const right = b < chars.length ? (spans[2 * b - 1]! + spans[2 * b]!) / 2 : 1;
    const scale = 1 / Math.max(1e-6, right - left);
    const quad = sliceQuad(item.line.quad, left, right, item.line.vertical);
    const own = scores.slice(a, b);
    const seen = own.filter((_, i) => !/\s/.test(chars[a + i]!));
    const line: TextLine = {
      ...item.line,
      text: chars.slice(a, b).join(""),
      quad,
      bounds: boundsOf(quad),
      spans: spans.slice(2 * a, 2 * b).map((v) => Math.min(1, Math.max(0, (v - left) * scale))),
      scores: own,
      confidence: seen.length ? seen.reduce((s, v) => s + v, 0) / seen.length : item.line.confidence,
    };
    const before = cuts[c - 1];
    const x0 = before ? before.x1 : item.x0;
    const x1 = cut ? cut.x0 : item.x1;
    const w = item.right - item.left;
    out.push({ ...item, whole: item, line, text: line.text, x0, x1, left: item.left + left * w, right: item.left + right * w, gaps: item.gaps.filter((g) => g.index > a && g.index < b && g.x0 >= x0 && g.x1 <= x1).map((g) => ({ ...g, index: g.index - a })) });
  }
  return out;
}

/** Divides a line that runs downwards at the given heights: "项", "套" and "箱" in a narrow column are read as one line. */
export function splitDown(item: Item, ys: readonly number[]): Item[] {
  const { spans } = item.line;
  const height = item.bottom - item.top;
  const y = (k: number): number => item.top + spans[k]! * height;
  const row = Array.from(item.text, (_, k) => ys.filter((at) => at < (y(2 * k) + y(2 * k + 1)) / 2).length);
  const cuts = row.flatMap((r, k) => (k > 0 && r !== row[k - 1] ? [k] : []));
  const parts = splitItem(item, cuts.map((index) => ({ index, x0: item.x0, x1: item.x1 })));
  if (parts.length !== cuts.length + 1) return [item];
  return parts.map((p, n) => {
    const [y0, y1] = [y(2 * (cuts[n - 1] ?? 0)), y(2 * (cuts[n] ?? row.length) - 1)];
    return { ...p, x0: item.x0, x1: item.x1, left: item.left, right: item.right, y0, y1, top: y0, bottom: y1, cy: (y0 + y1) / 2 };
  });
}

export const typicalSize = (items: readonly Item[]): number => {
  const v: number[] = [];
  for (const i of items) if (!i.turned) for (let k = Math.min(60, i.text.length); k > 0; k -= 4) v.push(i.size);
  return median(v) || 12;
};
