/** Pieces of drawn forms. Every blank carries its truth in `data-b`; `readBlanks` finds it again in the rendered page. */
import { esc, page, type Script } from "../docs/common.ts";

export interface Mark {
  /** The print that belongs to it; for a box to tick the text of that box. */
  l?: string;
  /** What several boxes to tick ask. */
  q?: string;
  /** The part of the form, where the label alone would not say whom it is about. */
  s?: string;
  k?: "checkbox" | "signature";
  /** One character in each of so many cells. */
  n?: number;
  /** A date with places for its parts: "ymd". */
  u?: string;
  /** Room for several lines. */
  m?: 1;
  /** What the person's card puts here ("x": ticked). Left out: has to stay empty. */
  v?: string;
  /** Neither a fault when it is found nor when it isn't: a place for the photo, room for a stamp. */
  free?: 1;
}

export interface FormDoc {
  id: string;
  /** Whose card fills it in. */
  who: "tw" | "cn" | "jp" | "kr" | "us" | "gb" | "de" | "fr" | "es" | "it" | "pt";
  widthMm: number;
  heightMm: number;
  html: string;
}

const b = (m: Mark): string => ` data-b="${esc(JSON.stringify(m)).replace(/"/g, "&quot;")}"`;

/** A ruled line of `w` mm. */
export const ln = (w: number, m: Mark): string => `<span class="ln" style="width:${w}mm"${b(m)}></span>`;
/** Lines below each other. */
export const lns = (rows: number, m: Mark): string => `<div${b({ m: 1, ...m })}>${'<div class="lr"></div>'.repeat(rows)}</div>`;
export const dots = (n: number, m: Mark): string => `<span class="dt"${b(m)}>${".".repeat(n)}</span>`;
export const low = (n: number, m: Mark): string => `<span${b(m)}>${"_".repeat(n)}</span>`;
/** Nothing printed at all, just room. */
export const room = (w: number, m: Mark): string => `<span class="rm" style="width:${w}mm"${b(m)}></span>`;
export const round = (w: number, m: Mark, pair = "（）"): string => `${pair[0]}<span class="rm" style="width:${w}mm"${b(m)}></span>${pair[1]}`;
/** A drawn box. */
export const box = (l: string, m: Mark = {}): string => `<span class="nb"><i class="bx"${b({ k: "checkbox", l, ...m })}></i>${l}</span>`;
/** The character □ (or ○). */
export const mark = (l: string, m: Mark = {}, char = "□"): string => `<span class="nb"><span${char === "○" ? ' style="font-family:Songti TC"' : ""}${b({ k: "checkbox", l, ...m })}>${char}</span>${l}</span>`;
export const boxes = (q: string, list: readonly string[], v?: string, how: (l: string, m: Mark) => string = box, s?: string): string => list.map((l) => how(l, { q, ...(s ? { s } : {}), ...(l === v ? { v: "x" } : {}) })).join(" &nbsp; ");
/** A row of small cells. */
export const comb = (n: number, m: Mark, size = 6): string => `<span class="cb"${b({ n, ...m })}>${`<i style="width:${size}mm"></i>`.repeat(n)}</span>`;
/** 「　年　月　日」 */
export const ymd = (m: Mark, units: readonly [string, string, string] = ["年", "月", "日"], w = 11, line = false): string => `<span${b({ u: "ymd", ...m })}>${units.map((u) => `<span class="${line ? "ln" : "rm"}" style="width:${w}mm"></span>${u}`).join("")}</span>`;

export const td = (text: string, more = ""): string => `<td ${more}>${text}</td>`;
export const th = (text: string, more = ""): string => `<th ${more}>${text}</th>`;
/** An empty cell. */
export const tb = (m: Mark, more = ""): string => `<td ${more}${b(m)}></td>`;
/** A box with its label in small print at the top. */
export const bl = (text: string, m: Mark, more = ""): string => `<td class="bl" ${more}><small>${text}</small><div class="rest"${b(m)}></div></td>`;
export const tr = (...cells: string[]): string => `<tr>${cells.join("")}</tr>`;
export const rows = (n: number, f: (i: number) => string): string => Array.from({ length: n }, (_, i) => f(i)).join("");

const CSS =
  ".ln{display:inline-block;border-bottom:.25mm solid #222;height:1.35em;vertical-align:baseline}.rm{display:inline-block;height:1em;vertical-align:baseline}.lr{height:8.5mm;border-bottom:.25mm solid #222}.nb{white-space:nowrap}" +
  ".bx{display:inline-block;width:3.4mm;height:3.4mm;border:.28mm solid #111;margin-right:1.2mm;vertical-align:-.4mm}.cb{display:inline-flex;vertical-align:middle}.cb i{height:7mm;border:.25mm solid #222;margin-left:-.25mm}" +
  ".bl{vertical-align:top!important;padding:.8mm 1.2mm!important}.bl small{font-size:6.8pt;line-height:1.25;display:block}.bl .rest{height:7mm}.f td,.f th{height:10mm}.b{font-weight:700}.sh{background:#ebebeb}.s{font-size:8.5pt}";

export function form(id: string, who: FormDoc["who"], script: Script | "ko" | "fr" | "es" | "it" | "pt", body: string, css = "", opts: Parameters<typeof page>[3] & { size?: string; widthMm?: number; heightMm?: number } = {}): FormDoc {
  const { widthMm = who === "us" ? 215.9 : 210, heightMm = who === "us" ? 279.4 : 297, ...o } = opts;
  const own = script === "ko" ? 'body{font-family:"Apple SD Gothic Neo",sans-serif!important}' : "";
  return { id, who, widthMm, heightMm, html: page(script === "ko" || script === "fr" || script === "es" || script === "it" || script === "pt" ? "en" : script, body, CSS + own + css, { serif: false, ...o }) };
}

export interface TrueBlank extends Mark {
  /** px of the rendered page. */
  box: [number, number, number, number];
  /** Where the parts of a date go, in the order of `u`. */
  parts?: [number, number, number, number][];
}

/** Runs in the page. `k` = device px per CSS px. */
export function readBlanks(k: number): TrueBlank[] {
  return [...document.querySelectorAll("[data-b]")].map((e) => {
    const at = (x: Element): [number, number, number, number] => {
      const r = x.getBoundingClientRect();
      return [r.left * k, r.top * k, r.right * k, r.bottom * k];
    };
    const mark = JSON.parse((e as HTMLElement).dataset.b!) as Mark;
    const parts = mark.u ? [...e.querySelectorAll(".ln,.rm,.cb")].map(at) : [];
    return { ...mark, box: at(e), ...(parts.length === mark.u?.length ? { parts } : {}) };
  });
}
