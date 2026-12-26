/** Eight kinds of paper, the same for every language: what stands on them is in `east.ts`, `west.ts` and `more.ts`. */
import { esc } from "../docs/common.ts";

export interface Words {
  letter: { from: string; date: string; greeting: string; paras: string[]; close: string; name: string };
  notice: { title: string; intro: string; sections: [heading: string, text: string][]; list: string[] };
  form: { title: string; rows: [string, string, string, string][]; foot: string };
  receipt: { shop: string; lines: string[]; items: [name: string, count: string, price: string][]; totals: [string, string][]; thanks: string };
  table: { title: string; head: string[]; rows: string[][]; note: string };
  menu: { title: string; sections: [heading: string, dishes: [name: string, about: string, price: string][]][]; foot: string };
  book: { chapter: string; paras: string[] };
  sign: string[];
}
export type Kind = keyof Words;
export const KINDS: readonly Kind[] = ["letter", "notice", "form", "receipt", "table", "menu", "book", "sign"];

/** A language and what it is set in on a Mac. */
export interface Tongue {
  lang: string;
  /** The pack that reads it. */
  pack: string;
  serif: string;
  sans: string;
  /** For the letter, the menu and the sign. */
  other: string;
  rtl?: boolean;
}

export interface TonguePage {
  id: string;
  lang: string;
  pack: string;
  kind: Kind;
  widthMm: number;
  heightMm: number;
  html: string;
}

const p = (text: string, css = ""): string => `<p${css ? ` style="${css}"` : ""}>${esc(text)}</p>`;

const BODY: { [K in Kind]: (w: Words[K], end: string) => string } = {
  letter: (w, end) => `${p(w.from, "font-size:9.5pt;border-bottom:1px solid #333;padding-bottom:2mm")}${p(w.date, `text-align:${end};margin:6mm 0 8mm`)}${p(w.greeting)}${w.paras.map((t) => p(t, "margin-bottom:4mm")).join("")}${p(w.close, "margin-top:8mm")}${p(w.name)}`,
  notice: (w) => `<h1>${esc(w.title)}</h1>${p(w.intro, "margin-bottom:5mm")}${w.sections.map(([h, t]) => `<h2>${esc(h)}</h2>${p(t)}`).join("")}<div style="height:5mm"></div>${w.list.map((t) => `<p data-r="list">• ${esc(t)}</p>`).join("")}`,
  form: (w) => `<h1>${esc(w.title)}</h1><table class="g">${w.rows.map((r) => `<tr>${r.map((c, i) => `<td${i % 2 ? "" : ' style="background:#eee;font-weight:600"'}>${esc(c)}</td>`).join("")}</tr>`).join("")}</table>${p(w.foot, "margin-top:8mm")}`,
  receipt: (w, end) =>
    `<h1 style="font-size:14pt;margin-bottom:2mm">${esc(w.shop)}</h1>${w.lines.map((t) => p(t, "margin:0")).join("")}<table style="margin:3mm 0;border-top:1px dashed #333;border-bottom:1px dashed #333">${w.items.map((r) => `<tr>${r.map((c, i) => `<td${i ? ` style="text-align:${end}"` : ""}>${esc(c)}</td>`).join("")}</tr>`).join("")}</table>` +
    `<table>${w.totals.map((r) => `<tr><td>${esc(r[0])}</td><td style="text-align:${end};font-weight:700">${esc(r[1])}</td></tr>`).join("")}</table>${p(w.thanks, "margin-top:4mm;text-align:center")}`,
  table: (w) => `<h1>${esc(w.title)}</h1><table class="g"><tr>${w.head.map((h) => `<th>${esc(h)}</th>`).join("")}</tr>${w.rows.map((r) => `<tr>${r.map((c) => `<td>${esc(c)}</td>`).join("")}</tr>`).join("")}</table>${p(w.note, "margin-top:5mm")}`,
  menu: (w, end) =>
    `<h1 style="font-size:24pt">${esc(w.title)}</h1>${w.sections.map(([h, dishes]) => `<h2 style="border-bottom:1.5px solid #a33;color:#a33">${esc(h)}</h2>${dishes.map(([n, a, c]) => `<div style="display:flex;justify-content:space-between;margin-top:3mm"><b data-r="paragraph">${esc(n)}</b><span data-r="paragraph" style="text-align:${end}">${esc(c)}</span></div><p style="font-size:9.5pt;color:#444">${esc(a)}</p>`).join("")}`).join("")}${p(w.foot, "margin-top:8mm;font-size:9.5pt")}`,
  book: (w) => `<h1 style="font-size:15pt;margin-bottom:8mm">${esc(w.chapter)}</h1>${w.paras.map((t) => `<p style="text-align:justify;text-indent:1.5em;margin:0">${esc(t)}</p>`).join("")}<div class="bottom c" data-r="pageNumber" style="font-size:9pt">57</div>`,
  sign: (w) => `<div style="background:#1d4f91;color:#fff;border-radius:8mm;padding:14mm 8mm;text-align:center;font-weight:700">${w.map((t, i) => `<p style="font-size:${i ? (i === w.length - 1 ? 17 : 21) : 44}pt;margin:0 0 6mm;line-height:1.35">${esc(t)}</p>`).join("")}</div>`,
};
const SIZE: Record<Kind, [number, number]> = { letter: [210, 297], notice: [210, 297], form: [210, 200], receipt: [80, 150], table: [210, 170], menu: [148, 210], book: [148, 210], sign: [210, 150] };
const LOOK: Record<Kind, { font: "serif" | "sans" | "other"; size: string; padding: string }> = {
  letter: { font: "other", size: "11.5pt", padding: "20mm 20mm" },
  notice: { font: "sans", size: "12pt", padding: "20mm 18mm" },
  form: { font: "sans", size: "10.5pt", padding: "18mm 15mm" },
  receipt: { font: "sans", size: "9pt", padding: "5mm 5mm" },
  table: { font: "serif", size: "10.5pt", padding: "16mm 14mm" },
  menu: { font: "other", size: "12pt", padding: "14mm 14mm" },
  book: { font: "serif", size: "11pt", padding: "18mm 16mm" },
  sign: { font: "sans", size: "14pt", padding: "12mm 12mm" },
};

export function tonguePage(t: Tongue, words: Partial<Words>, kind: Kind): TonguePage {
  const look = LOOK[kind];
  const [widthMm, heightMm] = SIZE[kind];
  const end = t.rtl ? "left" : "right";
  const css =
    `*{box-sizing:border-box}html,body{margin:0;background:#fff;color:#111}body{font:${look.size}/1.65 ${t[look.font]};padding:${look.padding};height:100vh;position:relative;overflow:hidden}` +
    "h1{font-size:18pt;text-align:center;margin:0 0 6mm;line-height:1.4}h2{font-size:13pt;margin:5mm 0 2mm;line-height:1.4}p{margin:0 0 2mm}table{border-collapse:collapse;width:100%}" +
    `td,th{padding:1.4mm 1.6mm;vertical-align:middle;text-align:start;line-height:1.45}.g td,.g th{border:1px solid #222}th{font-weight:700}.c{text-align:center}.bottom{position:absolute;bottom:8mm;left:18mm;right:18mm}`;
  const body = (BODY[kind] as (w: Words[Kind], end: string) => string)(words[kind]!, end);
  return { id: `${t.lang}-${kind}`, lang: t.lang, pack: t.pack, kind, widthMm, heightMm, html: `<!doctype html><html lang="${t.lang}"${t.rtl ? ' dir="rtl"' : ""}><head><meta charset="utf-8"><style>${css}</style></head><body>${body}</body></html>` };
}
