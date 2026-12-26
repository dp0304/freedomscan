/** OcrDocument → one self-contained HTML file: real headings, lists and tables, pictures inside. */
import { asDocument, type DocBlock, type DocInput, type DocPage, documentTables, isFurniture, type TableBlock, type TextBlock, type TextStyle } from "@freedomscan/ocr";
import { type CjkLanguage, cjkLanguage, hex, isFromTheRight } from "./fonts.ts";
import { bandsOf } from "./geometry.ts";
import { type PictureSource, Pictures } from "./media.ts";
import { rulesByBlock, styledParts } from "./parts.ts";
import { pageFrame } from "./paper.ts";
import { tableToHtml } from "./plain.ts";

export interface HtmlOptions extends PictureSource {
  title?: string;
  /** Running headers, footers and page numbers. Default false. */
  headersAndFooters?: boolean;
}

const esc = (s: string): string => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

const FONTS: Record<CjkLanguage, { serif: string; sans: string }> = {
  "zh-Hans": { serif: '"Songti SC","SimSun","Noto Serif SC"', sans: '"PingFang SC","Microsoft YaHei","Noto Sans SC"' },
  "zh-Hant": { serif: '"Songti TC","PMingLiU","Noto Serif TC"', sans: '"PingFang TC","Microsoft JhengHei","Noto Sans TC"' },
  ja: { serif: '"Hiragino Mincho ProN","Yu Mincho","Noto Serif JP"', sans: '"Hiragino Sans","Yu Gothic","Noto Sans JP"' },
  ko: { serif: '"AppleMyungjo","Batang","Noto Serif KR"', sans: '"Apple SD Gothic Neo","Malgun Gothic","Noto Sans KR"' },
};

function base64(bytes: Uint8Array): string {
  const abc = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  const out: string[] = [];
  for (let i = 0; i < bytes.length; i += 3) {
    const [a, b, c] = [bytes[i]!, bytes[i + 1], bytes[i + 2]];
    const n = (a << 16) | ((b ?? 0) << 8) | (c ?? 0);
    out.push(abc[n >> 18]! + abc[(n >> 12) & 63]! + (b === undefined ? "=" : abc[(n >> 6) & 63]!) + (c === undefined ? "=" : abc[n & 63]!));
  }
  return out.join("");
}

export async function documentToHtml(input: DocInput, opts: HtmlOptions = {}): Promise<string> {
  const doc = asDocument(input);
  const pictures = new Pictures(opts);
  const lang = cjkLanguage(doc.languages);
  const tables = new Map(documentTables(doc).map((t) => [t.id, t]));
  const sections: string[] = [];
  for (const p of doc.pages) sections.push(await pageHtml(p, tables, pictures, opts));
  const title = opts.title ?? doc.pages.flatMap((p) => p.blocks).find((b): b is TextBlock => b.type === "text" && b.role === "title")?.text ?? "Document";
  const css =
    `body{margin:0;background:#fff;color:#111;font-family:Arial,${FONTS[lang].sans},sans-serif;line-height:1.5}` +
    ".page{max-width:52rem;margin:0 auto;padding:2.5rem 1.5rem;position:relative}.page+.page{border-top:1px solid #ddd}" +
    `.serif{font-family:"Times New Roman",${FONTS[lang].serif},serif}.mono{font-family:Menlo,Consolas,monospace}` +
    "h1,h2,h3,h4{line-height:1.3;margin:1.2em 0 .5em}p,ul,ol{margin:.5em 0}ul,ol{padding-left:2em}.plain{list-style:none;padding-left:0}.row{display:flex;gap:1.5em;justify-content:space-between}.row>span:first-child{flex:1}" +
    "table{border-collapse:collapse;margin:1em 0;max-width:100%}td,th{padding:.3em .6em;vertical-align:top;font-weight:inherit;text-align:left}th{font-weight:600}img{max-width:100%;height:auto}" +
    ".columns{display:grid;gap:0 2rem}.v{writing-mode:vertical-rl;max-height:52rem}.stamps{display:flex;gap:1rem;flex-wrap:wrap;margin:1em 0}" +
    "@media print{.page{break-after:page;border:0}}@media(max-width:40rem){.columns{display:block}}";
  return (
    `<!doctype html>\n<html lang="${doc.languages[0] ?? "en"}">\n<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title><style>${css}</style></head>\n<body>\n${sections.join("\n")}\n</body>\n</html>\n`
  );
}

async function pageHtml(p: DocPage, tables: ReadonlyMap<string, TableBlock>, pictures: Pictures, opts: HtmlOptions): Promise<string> {
  const base = bodySize(p);
  const one = async (b: DocBlock): Promise<string> => {
    if (b.type === "table") {
      const t = tables.get(b.id);
      return t ? tableHtml(t, base) : "";
    }
    if (b.type === "text") return textHtml(b, base);
    const m = await pictures.block(p, b);
    if (!m) return b.text ? `<p>${esc(b.text)}</p>` : "";
    const { k } = pageFrame(p);
    return `<img src="data:image/${m.ext};base64,${base64(m.bytes)}" width="${Math.round(((b.box[2] - b.box[0]) * k * 96) / 72)}" alt="${esc(b.text)}">`;
  };
  const all = async (blocks: readonly DocBlock[]): Promise<string> => {
    let out = "";
    let open = "";
    for (const b of blocks) {
      // Consecutive list items share one list element.
      const kind = b.type === "text" && b.role === "list" ? listKind(b) : "";
      if (kind !== open) {
        if (open) out += `</${open.split(" ")[0]}>`;
        if (kind) out += `<${kind}>`;
        open = kind;
      }
      out += "<hr>".repeat(rules.get(b.id)?.length ?? 0) + (await one(b));
    }
    return open ? `${out}</${open.split(" ")[0]}>` : out;
  };
  const rules = rulesByBlock(p, p.blocks.filter((b) => !isFurniture(b)));
  let html = "";
  const extra = opts.headersAndFooters ? p.blocks.filter(isFurniture) : [];
  const middle = p.height / 2;
  html += await all(extra.filter((b) => b.box[1] < middle));
  for (const band of bandsOf(p)) {
    if (band.columns.length === 1) html += await all(band.columns[0]!);
    else {
      const widths = band.columns.map((c) => Math.max(...c.map((b) => b.box[2])) - Math.min(...c.map((b) => b.box[0])));
      const cols: string[] = [];
      for (const c of band.columns) cols.push(`<div>${await all(c)}</div>`);
      html += `<div class="columns" style="grid-template-columns:${widths.map((w) => `${Math.round(w)}fr`).join(" ")}">${cols.join("")}</div>`;
    }
  }
  html += "<hr>".repeat(rules.get("")?.length ?? 0);
  const stamps = p.blocks.filter((b) => b.type === "stamp");
  if (stamps.length && pictures.available) {
    const list: string[] = [];
    for (const b of stamps) list.push(await one(b));
    html += `<div class="stamps">${list.join("")}</div>`;
  }
  html += await all(extra.filter((b) => b.box[1] >= middle));
  return `<section class="page${p.vertical ? " v" : ""}"${p.rtl ? ' dir="rtl"' : ""}>${html}</section>`;
}

/** Font size most of the page is set in, px. */
function bodySize(p: DocPage): number {
  const sizes = p.blocks.flatMap((b) => (b.type === "text" && b.role === "paragraph" ? [{ s: b.style.size, n: b.text.length }] : [])).sort((a, b) => a.s - b.s);
  let half = sizes.reduce((n, x) => n + x.n, 0) / 2;
  for (const x of sizes) if ((half -= x.n) <= 0) return x.s;
  return p.width / 45;
}

const listKind = (b: TextBlock): string => {
  const m = b.marker!.trim();
  const n = /^(\d{1,3})[.)、]$/.exec(m);
  return n ? "ol" : /^[•·●○▪■□◆◇▶►–—\-*]$/.test(m) ? "ul" : 'ul class="plain"';
};

function inline(s: TextStyle, base: number, heading: boolean): string {
  const em = s.size / base;
  const css = [
    !heading && (em < 0.88 || em > 1.12) ? `font-size:${em.toFixed(2)}em` : "",
    s.bold && !heading ? "font-weight:700" : "",
    s.italic ? "font-style:italic" : "",
    s.underline ? "text-decoration:underline" : "",
    s.color ? `color:#${hex(s.color).toLowerCase()}` : "",
  ].filter(Boolean);
  return css.join(";");
}

function textHtml(b: TextBlock, base: number): string {
  const heading = b.role === "title" || b.role === "heading";
  const tag = b.role === "title" ? "h1" : b.role === "heading" ? `h${(b.level ?? 2) + 1}` : b.role === "list" ? "li" : "p";
  const body = b.role === "list" && b.marker && listKind(b) !== 'ul class="plain"' ? b.text.slice(b.marker.length).trimStart() : b.text;
  const css = [
    b.align === "center" || b.align === "right" ? `text-align:${b.align}` : b.align === "justify" ? "text-align:justify" : isFromTheRight(b.text) ? "text-align:left" : "",
    b.indent.first > b.style.size * 0.8 && b.role === "paragraph" ? `text-indent:${(b.indent.first / b.style.size).toFixed(1)}em` : "",
    b.fill ? `background:#${hex(b.fill).toLowerCase()};padding:.2em .5em` : "",
    inline(b.style, base, heading),
  ].filter(Boolean);
  const n = tag === "li" ? /^(\d{1,3})/.exec(b.marker?.trim() ?? "")?.[1] : undefined;
  let at = b.text.length - body.length;
  // Runs of another look inside the piece that starts at `from`.
  const styled = (s: string, from: number) =>
    b.runs?.length
      ? styledParts(b, from, from + s.length)
          .map((p) => (p.style === b.style ? esc(p.text) : `<span style="${inline(p.style, b.style.size, false) || "font-weight:400"}${p.style.color ? "" : b.style.color ? ";color:#000" : ""}">${esc(p.text)}</span>`))
          .join("")
      : esc(s);
  const piece = (s: string) => {
    const html = styled(s, at);
    at += s.length + 1;
    return html;
  };
  const lines = body.split("\n").map((l) => {
    const parts = l.split("\t");
    return parts.length > 1 ? `<span class="row">${parts.map((x) => `<span>${piece(x)}</span>`).join("")}</span>` : piece(l);
  });
  const cls = b.style.family === "sans" ? "" : ` class="${b.style.family}"`;
  return `<${tag}${n ? ` value="${n}"` : ""}${cls}${css.length ? ` style="${css.join(";")}"` : ""}>${lines.join(body.includes("\t") ? "" : "<br>")}</${tag}>`;
}

function tableHtml(t: TableBlock, base: number): string {
  return tableToHtml(t, (c) => {
    const b = c.borders;
    const color = t.lineColor ? `#${hex(t.lineColor).toLowerCase()}` : "#555";
    const kind = t.lineDashed ? "dashed" : "solid";
    const line = (on: boolean) => (on ? `1px ${kind} ${color}` : "0");
    const same = b.top === b.left && b.left === b.right && b.right === b.bottom;
    const css = [
      same ? (b.top ? `border:1px ${kind} ${color}` : "") : `border-width:0;border-top:${line(b.top)};border-right:${line(b.right)};border-bottom:${line(b.bottom)};border-left:${line(b.left)}`,
      c.align === "left" ? "" : `text-align:${c.align}`,
      c.valign === "top" ? "" : `vertical-align:${c.valign}`,
      c.fill ? `background:#${hex(c.fill).toLowerCase()}` : "",
      c.vertical ? "writing-mode:vertical-rl;text-align:center" : "",
      inline({ ...c.style, bold: c.style.bold && c.row >= t.headerRows }, base, false),
    ].filter(Boolean);
    return css.length ? ` style="${css.join(";")}"` : "";
  });
}
