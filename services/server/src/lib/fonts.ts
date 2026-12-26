import { closeSync, existsSync, openSync, readSync } from "node:fs";
import { isWinAnsiText, type FontRequest } from "@freedomscan/pdf";

/**
 * Fonts for text that a PDF reader has no letters for itself: Chinese, Japanese, Korean, Cyrillic, Greek …
 * The server brings none along (20 MB each) and takes those of the system, so that a Chinese note on a shared
 * document works on a machine that nobody prepared for it. `PDF_FONT_FILES` puts others first.
 */

/** Whose way of writing a character: 直, 骨 or 角 look different in Taipei, Beijing and Tokyo. */
type Hand = "zh-Hant" | "zh-Hans" | "ja" | "ko";

/** Where systems keep their fonts, the better ones first. */
const SYSTEM: readonly { file: string; hand?: Hand }[] = [
  // Debian and Ubuntu (fonts-noto-cjk), Alpine (font-noto-cjk), Arch (noto-fonts-cjk), Fedora
  { file: "/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc" },
  { file: "/usr/share/fonts/noto/NotoSansCJK-Regular.ttc" },
  { file: "/usr/share/fonts/noto-cjk/NotoSansCJK-Regular.ttc" },
  { file: "/usr/share/fonts/google-noto-sans-cjk-fonts/NotoSansCJK-Regular.ttc" },
  { file: "/usr/share/fonts/google-noto-cjk/NotoSansCJK-Regular.ttc" },
  { file: "/usr/share/fonts/truetype/wqy/wqy-microhei.ttc" },
  { file: "/usr/share/fonts/truetype/wqy/wqy-zenhei.ttc" },
  { file: "/usr/share/fonts/truetype/arphic/uming.ttc" },
  { file: "/usr/share/fonts/truetype/droid/DroidSansFallbackFull.ttf" },
  // macOS
  { file: "/System/Library/Fonts/Supplemental/Arial Unicode.ttf" },
  { file: "/Library/Fonts/Arial Unicode.ttf" },
  { file: "/System/Library/Fonts/Supplemental/Songti.ttc" },
  { file: "/System/Library/Fonts/Hiragino Sans GB.ttc" },
  // Windows
  { file: "C:\\Windows\\Fonts\\msjh.ttc", hand: "zh-Hant" },
  { file: "C:\\Windows\\Fonts\\msyh.ttc", hand: "zh-Hans" },
  { file: "C:\\Windows\\Fonts\\YuGothR.ttc", hand: "ja" },
  { file: "C:\\Windows\\Fonts\\malgun.ttf", hand: "ko" },
  { file: "C:\\Windows\\Fonts\\simsun.ttc" },
  // Letters without Chinese: Cyrillic, Greek, Vietnamese …
  { file: "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf" },
  { file: "/usr/share/fonts/dejavu/DejaVuSans.ttf" },
  { file: "/usr/share/fonts/dejavu-sans-fonts/DejaVuSans.ttf" },
  { file: "/usr/share/fonts/TTF/DejaVuSans.ttf" },
  { file: "C:\\Windows\\Fonts\\arial.ttf" },
];

/** How the faces of a collection say whose hand they are. */
const NAMED: Record<Hand, RegExp> = {
  "zh-Hant": /CJK(?:tc|hk)|TC\b|-TC|HK$|TW$|JhengHei|MingLiU/,
  "zh-Hans": /CJKsc|SC\b|-SC|CN$|YaHei|SimSun|GB/,
  ja: /CJKjp|JP|YuGothic/,
  ko: /CJKkr|KR|Malgun/,
};
const NOT_PLAIN = /Mono|Bold|Black|Heavy|Medium|Light|Thin|-W6|Italic|Oblique/i;

interface Face {
  file: string;
  name: string;
  covers(cp: number): boolean;
  /** The face alone, as a font file of its own. */
  bytes(): Uint8Array<ArrayBuffer>;
}

interface Table {
  tag: string;
  checksum: number;
  offset: number;
  length: number;
}

/** Reads the directory of a font (or of every face of a collection), not the 20 MB behind it. */
function facesOf(file: string): Face[] {
  const read = <T>(work: (at: (offset: number, length: number) => DataView<ArrayBuffer>) => T): T => {
    const fd = openSync(file, "r");
    try {
      return work((offset, length) => {
        const b = new Uint8Array(length);
        if (readSync(fd, b, 0, length, offset) !== length) throw new Error("the file ends too early");
        return new DataView(b.buffer);
      });
    } finally {
      closeSync(fd);
    }
  };
  const tagAt = (v: DataView, at: number) => String.fromCharCode(v.getUint8(at), v.getUint8(at + 1), v.getUint8(at + 2), v.getUint8(at + 3));
  return read((at) => {
    const head = at(0, 12);
    const count = tagAt(head, 0) === "ttcf" ? head.getUint32(8) : 0;
    const list = count ? at(12, 4 * count) : null;
    const starts = list ? Array.from({ length: count }, (_, i) => list.getUint32(4 * i)) : [0];
    return starts.map((start) => {
      const kind = at(start, 6);
      const n = kind.getUint16(4);
      const dir = at(start + 12, 16 * n);
      const tables = Array.from({ length: n }, (_, i): Table => ({ tag: tagAt(dir, 16 * i), checksum: dir.getUint32(16 * i + 4), offset: dir.getUint32(16 * i + 8), length: dir.getUint32(16 * i + 12) }));
      const table = (tag: string) => tables.find((t) => t.tag === tag);
      const named = table("name");
      let covers: ((cp: number) => boolean) | null = null;
      let alone: Uint8Array<ArrayBuffer> | null = null;
      return {
        file,
        name: named ? postscriptName(at(named.offset, named.length)) : "",
        covers(cp) {
          covers ??= read((again) => {
            const cmap = table("cmap");
            return cmap ? characters(again(cmap.offset, cmap.length)) : () => false;
          });
          return covers(cp);
        },
        bytes() {
          alone ??= read((again) => standalone(kind.getUint32(0), tables, (t) => new Uint8Array(again(t.offset, t.length).buffer)));
          return alone;
        },
      };
    });
  });
}

function postscriptName(v: DataView): string {
  const texts = v.getUint16(4);
  for (let i = 0; i < v.getUint16(2); i++) {
    const at = 6 + 12 * i;
    if (v.getUint16(at + 6) !== 6) continue;
    const wide = v.getUint16(at) !== 1;
    let name = "";
    for (let j = wide ? 1 : 0; j < v.getUint16(at + 8); j += wide ? 2 : 1) name += String.fromCharCode(v.getUint8(texts + v.getUint16(at + 10) + j));
    return name;
  }
  return "";
}

/** Which characters a font has: the character map in the two forms that fonts use today. */
function characters(v: DataView): (cp: number) => boolean {
  let best: { format: number; at: number } | null = null;
  for (let i = 0; i < v.getUint16(2); i++) {
    const [platform, encoding, at] = [v.getUint16(4 + 8 * i), v.getUint16(6 + 8 * i), v.getUint32(8 + 8 * i)];
    const format = v.getUint16(at);
    const unicode = platform === 0 || (platform === 3 && (encoding === 1 || encoding === 10));
    if (unicode && (format === 12 || format === 4) && (!best || format > best.format)) best = { format, at };
  }
  if (!best) return () => false;
  const { format, at } = best;
  /** The first of `n` ranges in ascending order that doesn't end before the character. */
  const find = (n: number, end: (i: number) => number, cp: number) => {
    let [lo, hi] = [0, n];
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (end(mid) < cp) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  };
  if (format === 12) {
    const n = v.getUint32(at + 12);
    const group = (i: number) => at + 16 + 12 * i;
    return (cp) => {
      const i = find(n, (g) => v.getUint32(group(g) + 4), cp);
      return i < n && v.getUint32(group(i)) <= cp;
    };
  }
  const n = v.getUint16(at + 6) / 2;
  const [ends, starts, deltas, offsets] = [at + 14, at + 16 + 2 * n, at + 16 + 4 * n, at + 16 + 6 * n];
  return (cp) => {
    if (cp > 0xffff) return false;
    const i = find(n, (s) => v.getUint16(ends + 2 * s), cp);
    if (i >= n || v.getUint16(starts + 2 * i) > cp) return false;
    const offset = v.getUint16(offsets + 2 * i);
    if (!offset) return ((cp + v.getUint16(deltas + 2 * i)) & 0xffff) !== 0;
    return v.getUint16(offsets + 2 * i + offset + 2 * (cp - v.getUint16(starts + 2 * i))) !== 0;
  };
}

function standalone(kind: number, tables: readonly Table[], read: (t: Table) => Uint8Array): Uint8Array<ArrayBuffer> {
  const room = (length: number) => (length + 3) & ~3;
  const out = new Uint8Array(12 + 16 * tables.length + tables.reduce((sum, t) => sum + room(t.length), 0));
  const v = new DataView(out.buffer);
  const power = 2 ** Math.floor(Math.log2(tables.length));
  v.setUint32(0, kind);
  v.setUint16(4, tables.length);
  v.setUint16(6, power * 16);
  v.setUint16(8, Math.log2(power));
  v.setUint16(10, (tables.length - power) * 16);
  let at = 12 + 16 * tables.length;
  tables.forEach((t, i) => {
    const entry = 12 + 16 * i;
    for (let j = 0; j < 4; j++) out[entry + j] = t.tag.charCodeAt(j);
    v.setUint32(entry + 4, t.checksum);
    v.setUint32(entry + 8, at);
    v.setUint32(entry + 12, t.length);
    out.set(read(t), at);
    at += room(t.length);
  });
  return out;
}

/** The letters and digits that need a font; a picture sign that nobody has is no reason to refuse a page. */
const lettersOf = (text: string): number[] => [...new Set([...text].filter((c) => /[\p{L}\p{N}]/u.test(c) && !isWinAnsiText(c)))].map((c) => c.codePointAt(0)!);

function handOf(text: string, language: string | undefined, usual: Hand): Hand {
  if (/[\u3040-\u30ff]/.test(text)) return "ja";
  if (/[\uac00-\ud7af\u1100-\u11ff]/.test(text)) return "ko";
  if (/^zh-(Hans|CN|SG)/i.test(language ?? "")) return "zh-Hans";
  if (/^zh-(Hant|TW|HK|MO)/i.test(language ?? "")) return "zh-Hant";
  return usual;
}

/** Where to look for fonts: the files that `PDF_FONT_FILES` names, and whose Chinese is usual here. */
export type FontPlaces = [files: readonly string[], usual?: "zh-Hant" | "zh-Hans"];

export interface PdfFonts {
  /** Where they were looked for: another thread looks there once more. */
  places: FontPlaces;
  /** The fonts for a text, or null when there is none for it. */
  forText(request: Pick<FontRequest, "text" | "language">): Uint8Array[] | null;
  /** Whether a page can show the text. */
  canWrite(text: string): boolean;
  /** What Chinese text is written with, for the log. */
  chinese(): { name: string; file: string } | null;
}

type Warn = (msg: string, fields?: Record<string, unknown>) => void;

/** `none` as the only file: no fonts at all, not even those of the system. */
export function findFonts(files: readonly string[], usual: "zh-Hant" | "zh-Hans" = "zh-Hant", warn: Warn = () => {}): PdfFonts {
  const off = files.length === 1 && files[0]!.toLowerCase() === "none";
  const system = off ? [] : SYSTEM.filter((s) => !files.includes(s.file) && existsSync(s.file));
  const opened = new Map<string, Face[]>();
  const faces = (file: string): Face[] => {
    let list = opened.get(file);
    if (!list) {
      try {
        list = facesOf(file);
      } catch (err) {
        list = [];
        warn("could not read PDF font file", { file, error: err instanceof Error ? err.message : String(err) });
      }
      opened.set(file, list);
    }
    return list;
  };

  const pick = (text: string, language?: string): Face[] => {
    const hand = handOf(text, language, usual);
    let missing = lettersOf(text);
    const chosen: Face[] = [];
    // What was asked for by name comes first, then the font of whoever reads it, then the others.
    const places = [...(off ? [] : files), ...system.toSorted((a, b) => Number(b.hand === hand) - Number(a.hand === hand)).map((s) => s.file)];
    for (const file of places) {
      const best = faces(file)
        .map((face) => ({ face, left: missing.filter((cp) => !face.covers(cp)), rank: Number(!NAMED[hand].test(face.name)) + 2 * Number(NOT_PLAIN.test(face.name)) }))
        .sort((a, b) => a.left.length - b.left.length || a.rank - b.rank)[0];
      if (!best || (missing.length && best.left.length === missing.length)) continue;
      chosen.push(best.face);
      missing = best.left;
      if (!missing.length) return chosen;
    }
    return [];
  };

  return {
    places: [files, usual],
    forText({ text, language }) {
      const chosen = pick(text, language);
      return chosen.length ? chosen.map((f) => f.bytes()) : null;
    },
    canWrite: (text) => isWinAnsiText(text) || pick(text).length > 0,
    chinese() {
      const [face] = pick("中文字體");
      return face ? { name: face.name, file: face.file } : null;
    },
  };
}
