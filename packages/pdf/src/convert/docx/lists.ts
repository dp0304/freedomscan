/**
 * Printed list marks → Word lists. A run of items counts as a list only when the marks really count
 * up; everything else ("3." alone, clause numbers with gaps) keeps its printed mark as text, because
 * a wrong automatic number is worse than a plain one.
 */
import type { TextBlock } from "@freedomscan/ocr";
import type { CjkLanguage } from "../fonts.ts";
import { esc, XML_HEADER } from "../ooxml.ts";
import { tw, W_NS } from "./xml.ts";

interface Mark {
  /** w:numFmt value */
  format: string;
  /** Text around the number: "(%1)". Bullets: the character. */
  pattern: string;
  value: number;
}

const HAN = "一二三四五六七八九";

/** 一 … 九十九 */
function hanNumber(s: string): number | null {
  const m = /^([一二三四五六七八九])?(十)?([一二三四五六七八九])?$/.exec(s);
  if (!m || (!m[1] && !m[2])) return null;
  if (!m[2]) return m[3] ? null : HAN.indexOf(m[1]!) + 1;
  return (m[1] ? HAN.indexOf(m[1]) + 1 : 1) * 10 + (m[3] ? HAN.indexOf(m[3]) + 1 : 0);
}

function romanNumber(s: string): number | null {
  if (!/^(?:x{0,3})(?:ix|iv|v?i{0,3})$/i.test(s) || !s) return null;
  const v: Record<string, number> = { i: 1, v: 5, x: 10 };
  let n = 0;
  const l = s.toLowerCase();
  for (let i = 0; i < l.length; i++) n += v[l[i]!]! < (v[l[i + 1]!] ?? 0) ? -v[l[i]!]! : v[l[i]!]!;
  return n;
}

/** Possible readings of a mark, likeliest first ("i." is a letter or a Roman one). */
function readMark(marker: string, lang: CjkLanguage): Mark[] {
  const s = marker.trim();
  if (/^[•·●○▪■□◆◇▶►–—\-*✓✔☐☑※＊]$/.test(s)) return [{ format: "bullet", pattern: s === "*" || s === "·" ? "•" : s, value: 0 }];
  const m = /^([(（]?)([^()（）.、．:：\s]+)([)）、．.:：]?)$/.exec(s);
  if (!m) return [];
  const [, open, body, close] = m as unknown as [string, string, string, string];
  if (!open && !close) return [];
  const pattern = `${open}%1${close}`;
  const out: Mark[] = [];
  if (/^\d{1,3}$/.test(body)) out.push({ format: "decimal", pattern, value: Number(body) });
  const han = hanNumber(body);
  if (han) out.push({ format: lang === "ja" ? "japaneseCounting" : lang === "zh-Hant" ? "taiwaneseCountingThousand" : "chineseCountingThousand", pattern, value: han });
  const roman = romanNumber(body);
  if (roman) out.push({ format: body === body.toUpperCase() ? "upperRoman" : "lowerRoman", pattern, value: roman });
  if (/^[a-z]$/i.test(body)) out.push({ format: body === body.toUpperCase() ? "upperLetter" : "lowerLetter", pattern, value: body.toLowerCase().charCodeAt(0) - 96 });
  return out;
}

export interface ListItem {
  /** numbering.xml instance */
  id: number;
  /** Points from the mark to the text, 0 when the text follows the mark directly. */
  hanging: number;
}

interface Instance {
  mark: Mark;
  left: number;
  hanging: number;
  /** Next to the number: a tab up to the text, or nothing. */
  suffix: "tab" | "nothing" | "space";
}

export class Lists {
  private readonly instances: Instance[] = [];

  /**
   * Finds the lists among the blocks of a column. `geometry` gives the left edge of the wrapped lines,
   * the hanging distance and the room the mark itself takes, in points.
   */
  assign(blocks: readonly TextBlock[], lang: CjkLanguage, geometry: (b: TextBlock) => { left: number; hanging: number; mark: number }): Map<TextBlock, ListItem> {
    const out = new Map<TextBlock, ListItem>();
    let open: { items: TextBlock[]; marks: Mark[] } | null = null;
    const close = () => {
      if (!open) return;
      const mark = open.marks[0]!;
      if (open.items.length > 1 || mark.format === "bullet") {
        // Only items of several lines show how far the text hangs; the others follow them.
        const hanging = Math.max(...open.items.map((b) => geometry(b).hanging));
        const first = geometry(open.items[0]!);
        const left = first.hanging > 1 ? first.left : first.left + hanging;
        const spaced = /^\s/.test(open.items[0]!.text.slice(open.items[0]!.marker!.length));
        // A tab that ends right behind the mark jumps to the next stop as soon as the mark is a little wider.
        const tab = hanging > Math.max(1, ...open.items.map((b) => geometry(b).mark));
        this.instances.push({ mark, left, hanging, suffix: tab ? "tab" : spaced ? "space" : "nothing" });
        for (const b of open.items) out.set(b, { id: this.instances.length, hanging });
      }
      open = null;
    };
    for (const b of blocks) {
      if (b.role !== "list" || !b.marker) {
        // A paragraph between two items belongs to the item before; a heading ends the list.
        if (b.role === "heading" || b.role === "title") close();
        continue;
      }
      const marks = readMark(b.marker, lang);
      if (!marks.length) {
        close();
        continue;
      }
      if (open) {
        const n: number = open.items.length;
        const same: Mark[] = open.marks.filter((o) => marks.some((m) => m.format === o.format && m.pattern === o.pattern && (m.format === "bullet" || m.value === o.value + n)));
        if (same.length) {
          open.marks = same;
          open.items.push(b);
          continue;
        }
        close();
      }
      open = { items: [b], marks };
    }
    close();
    return out;
  }

  get empty(): boolean {
    return !this.instances.length;
  }

  /** numbering.xml */
  xml(): string {
    const abstract = this.instances.map((n, i) => {
      const bullet = n.mark.format === "bullet";
      const suffix = n.suffix === "tab" ? "" : `<w:suff w:val="${n.suffix}"/>`;
      return (
        `<w:abstractNum w:abstractNumId="${i}"><w:multiLevelType w:val="singleLevel"/><w:lvl w:ilvl="0"><w:start w:val="${Math.max(1, n.mark.value)}"/>` +
        `<w:numFmt w:val="${n.mark.format}"/>${suffix}<w:lvlText w:val="${esc(n.mark.pattern)}"/><w:lvlJc w:val="left"/>` +
        `<w:pPr><w:ind w:left="${tw(n.left)}" w:hanging="${tw(Math.max(0, n.hanging))}"/></w:pPr>${bullet ? '<w:rPr><w:rFonts w:hint="eastAsia"/></w:rPr>' : ""}</w:lvl></w:abstractNum>`
      );
    });
    const nums = this.instances.map((_, i) => `<w:num w:numId="${i + 1}"><w:abstractNumId w:val="${i}"/></w:num>`);
    return `${XML_HEADER}<w:numbering ${W_NS}>${abstract.join("")}${nums.join("")}</w:numbering>`;
  }
}
