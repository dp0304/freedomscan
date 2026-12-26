/** Shared pieces of the bench documents. All content is invented; company and bank names say so. */
export type Script = "zh-Hans" | "zh-Hant" | "en" | "ja" | "ko" | "de" | "ru" | "el" | "ar" | "hi" | "th";

export interface BenchDoc {
  id: string;
  script: Script;
  /** What the page tests. */
  kind: "text" | "columns" | "table" | "form" | "invoice" | "receipt" | "statement" | "vertical";
  widthMm: number;
  heightMm: number;
  html: string;
  /** Expected result of the finance readers, by the fields it names. */
  expect?: unknown;
  /** Pages of one document share this. */
  group?: string;
}

export const FONT: Record<Script, { serif: string; sans: string }> = {
  "zh-Hans": { serif: '"Times New Roman","Songti SC",serif', sans: 'Arial,"PingFang SC",sans-serif' },
  "zh-Hant": { serif: '"Times New Roman","Songti TC",serif', sans: 'Arial,"PingFang TC",sans-serif' },
  en: { serif: '"Times New Roman",serif', sans: "Arial,sans-serif" },
  de: { serif: '"Times New Roman",serif', sans: "Arial,sans-serif" },
  ja: { serif: '"Times New Roman","Hiragino Mincho ProN",serif', sans: 'Arial,"Hiragino Sans",sans-serif' },
  ko: { serif: '"Times New Roman","AppleMyungjo",serif', sans: 'Arial,"Apple SD Gothic Neo",sans-serif' },
  ru: { serif: '"Times New Roman",serif', sans: "Arial,sans-serif" },
  el: { serif: '"Times New Roman",serif', sans: "Arial,sans-serif" },
  ar: { serif: '"Al Bayan","Geeza Pro",serif', sans: '"Geeza Pro",Arial,sans-serif' },
  hi: { serif: '"Devanagari MT","Times New Roman",serif', sans: '"Kohinoor Devanagari",Arial,sans-serif' },
  th: { serif: '"Sathu","Times New Roman",serif', sans: '"Thonburi",Arial,sans-serif' },
};

export function page(script: Script, body: string, css = "", opts: { serif?: boolean; padding?: string; size?: string; rtl?: boolean } = {}): string {
  const family = FONT[script][opts.serif === false ? "sans" : "serif"];
  return (
    `<!doctype html><html lang="${script}"${opts.rtl ? ' dir="rtl"' : ""}><head><meta charset="utf-8"><style>*{box-sizing:border-box}html,body{margin:0;background:#fff;color:#111}` +
    `body{font:${opts.size ?? "11pt"}/1.6 ${family};padding:${opts.padding ?? "20mm 18mm"};height:100vh;position:relative;overflow:hidden}` +
    "h1{font-size:18pt;text-align:center;margin:0 0 5mm;line-height:1.3}h2{font-size:13pt;margin:5mm 0 2mm;line-height:1.3}h3{font-size:11.5pt;margin:4mm 0 1.5mm}p{margin:0 0 2mm}" +
    "table{border-collapse:collapse;width:100%}td,th{padding:1.2mm 1.6mm;vertical-align:middle;text-align:left;line-height:1.35}.g td,.g th{border:1px solid #222}th{font-weight:700}.r{text-align:right!important}.c{text-align:center!important}" +
    ".top{position:absolute;top:8mm;left:18mm;right:18mm}.bottom{position:absolute;bottom:8mm;left:18mm;right:18mm}" +
    `${opts.rtl ? "td,th{text-align:right}.r{text-align:left!important}" : ""}${css}</style></head><body>${body}</body></html>`
  );
}

export const esc = (s: string | number): string => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;");

/** mulberry32 */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), a | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const money = (v: number, digits = 2): string => v.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits });
export const cents = (v: number): number => Math.round(v * 100) / 100;

/** Red round seal with text on an arc, as an SVG. */
export function seal(text: string, sizeMm: number, bottom = ""): string {
  const id = `s${text.length}${sizeMm}`;
  return (
    `<svg viewBox="0 0 200 200" style="width:${sizeMm}mm;height:${sizeMm}mm;display:block"><defs><path id="${id}" d="M 28 118 A 74 74 0 1 1 172 118" fill="none"/></defs>` +
    '<g fill="none" stroke="#d01c1c" stroke-width="6"><circle cx="100" cy="100" r="94"/></g>' +
    '<path fill="#d01c1c" d="M100 66l8 24h26l-21 15 8 25-21-15-21 15 8-25-21-15h26z"/>' +
    `<text fill="#d01c1c" font-size="21" font-family="Songti SC,Songti TC,serif" font-weight="700" textLength="205" lengthAdjust="spacing"><textPath href="#${id}">${esc(text)}</textPath></text>` +
    (bottom ? `<text x="100" y="164" text-anchor="middle" fill="#d01c1c" font-size="17" font-family="Songti SC,serif" font-weight="700">${esc(bottom)}</text>` : "") +
    "</svg>"
  );
}
