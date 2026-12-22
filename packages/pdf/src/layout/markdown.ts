/**
 * A pragmatic Markdown subset for AI outputs and notes (§8.18.5 save_document, §8.6 outlines):
 * headings, paragraphs, hard breaks, bullet/numbered lists (nested), block quotes, fenced code,
 * horizontal rules, pipe tables, **bold**, *italic*, `code`, [links](url), <autolinks>, images
 * (rendered as their alt text) and backslash escapes. HTML is shown as text.
 */
import { needsSpaceBetween } from "../util/text.ts";

export interface Inline {
  text: string;
  bold?: boolean;
  italic?: boolean;
  code?: boolean;
  link?: string;
}

export type Align = "left" | "center" | "right";

export type Block =
  | { kind: "heading"; level: number; inlines: Inline[] }
  | { kind: "paragraph"; inlines: Inline[] }
  | { kind: "list"; items: { inlines: Inline[]; depth: number; marker: string }[] }
  | { kind: "quote"; inlines: Inline[] }
  | { kind: "code"; lines: string[] }
  | { kind: "rule" }
  | { kind: "table"; header: Inline[][]; rows: Inline[][][]; align: Align[] };

interface Style {
  bold?: boolean;
  italic?: boolean;
  link?: string;
}

const PATTERNS: { re: RegExp; kind: "escape" | "code" | "image" | "link" | "autolink" | "bold" | "italic" | "strike" }[] = [
  { re: /\\([\\`*_{}[\]()#+\-.!|~>])/y, kind: "escape" },
  { re: /(`+)([\s\S]+?)\1/y, kind: "code" },
  { re: /!\[([^\]]*)\]\(([^)\s]*)(?:\s+"[^"]*")?\)/y, kind: "image" },
  { re: /\[([^\]]+)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/y, kind: "link" },
  { re: /<((?:https?|mailto):[^>\s]+)>/y, kind: "autolink" },
  { re: /(\*\*|__)(?=\S)([\s\S]+?)(?<=\S)\1/y, kind: "bold" },
  { re: /(\*|_)(?=\S)([\s\S]+?)(?<=\S)\1/y, kind: "italic" },
  { re: /~~(?=\S)([\s\S]+?)(?<=\S)~~/y, kind: "strike" },
];

function pushText(out: Inline[], text: string, style: Style): void {
  if (!text) return;
  const last = out[out.length - 1];
  if (last && !last.code && last.bold === style.bold && last.italic === style.italic && last.link === style.link) {
    last.text += text;
    return;
  }
  out.push({ text, ...(style.bold ? { bold: true } : {}), ...(style.italic ? { italic: true } : {}), ...(style.link ? { link: style.link } : {}) });
}

/** Parse inline markup into styled runs. */
export function parseInlines(src: string, style: Style = {}, out: Inline[] = []): Inline[] {
  let i = 0;
  let plain = "";
  const flush = () => {
    pushText(out, plain, style);
    plain = "";
  };
  outer: while (i < src.length) {
    const ch = src[i]!;
    if ("\\`![<*_~".includes(ch)) {
      for (const p of PATTERNS) {
        p.re.lastIndex = i;
        const m = p.re.exec(src);
        if (!m) continue;
        // `_` emphasis only at word boundaries (snake_case stays literal).
        if ((p.kind === "italic" || p.kind === "bold") && m[1]!.startsWith("_")) {
          const before = src[i - 1];
          const after = src[i + m[0].length];
          if ((before && /[\p{L}\p{N}]/u.test(before)) || (after && /[\p{L}\p{N}]/u.test(after))) continue;
        }
        flush();
        switch (p.kind) {
          case "escape":
            plain += m[1];
            break;
          case "code":
            out.push({ text: m[2]!.replace(/^ (.*) $/s, "$1"), code: true, ...(style.link ? { link: style.link } : {}) });
            break;
          case "image":
            if (m[1]) pushText(out, m[1], style);
            break;
          case "link":
            parseInlines(m[1]!, { ...style, link: m[2]! }, out);
            break;
          case "autolink":
            pushText(out, m[1]!.replace(/^mailto:/, ""), { ...style, link: m[1]! });
            break;
          case "bold":
            parseInlines(m[2]!, { ...style, bold: true }, out);
            break;
          case "italic":
            parseInlines(m[2]!, { ...style, italic: true }, out);
            break;
          case "strike":
            parseInlines(m[1]!, style, out);
            break;
        }
        i += m[0].length;
        continue outer;
      }
    }
    plain += ch;
    i++;
  }
  flush();
  return out;
}

function joinLines(lines: string[]): string {
  let out = "";
  for (const raw of lines) {
    const hard = / {2,}$/.test(raw) || /\\$/.test(raw);
    const line = raw.replace(/\\$/, "").trim();
    if (!out) out = line;
    else if (out.endsWith("\n")) out += line;
    else out += (needsSpaceBetween(out, line) ? " " : "") + line;
    if (hard) out += "\n";
  }
  return out.replace(/\n$/, "");
}

const RULE = /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/;
const HEADING = /^ {0,3}(#{1,6})(?:[ \t]+(.*?))?(?:[ \t]+#+)?[ \t]*$/;
const FENCE = /^ {0,3}(`{3,}|~{3,})(.*)$/;
const LIST = /^(\s*)([-*+•]|\d{1,9}[.)])[ \t]+(.*)$/;
const QUOTE = /^ {0,3}>[ \t]?(.*)$/;
const TABLE_SEP = /^\s*\|?\s*:?-{1,}:?\s*(\|\s*:?-{1,}:?\s*)*\|?\s*$/;

function splitRow(line: string): string[] {
  let s = line.trim();
  if (s.startsWith("|")) s = s.slice(1);
  if (s.endsWith("|") && !s.endsWith("\\|")) s = s.slice(0, -1);
  const cells: string[] = [];
  let cur = "";
  for (let i = 0; i < s.length; i++) {
    if (s[i] === "\\" && s[i + 1] === "|") {
      cur += "|";
      i++;
    } else if (s[i] === "|") {
      cells.push(cur.trim());
      cur = "";
    } else cur += s[i];
  }
  cells.push(cur.trim());
  return cells;
}

/** Parse Markdown-ish text into blocks. */
export function parseMarkdown(markdown: string): Block[] {
  const lines = markdown.replace(/\r\n?/g, "\n").replace(/\t/g, "    ").split("\n");
  const blocks: Block[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i]!;
    if (/^\s*$/.test(line)) {
      i++;
      continue;
    }
    const fence = FENCE.exec(line);
    if (fence) {
      const marker = fence[1]!;
      const body: string[] = [];
      i++;
      while (i < lines.length && !new RegExp(`^ {0,3}${marker[0] === "`" ? "`" : "~"}{${marker.length},}\\s*$`).test(lines[i]!)) body.push(lines[i++]!);
      i++;
      blocks.push({ kind: "code", lines: body });
      continue;
    }
    const heading = HEADING.exec(line);
    if (heading) {
      blocks.push({ kind: "heading", level: heading[1]!.length, inlines: parseInlines(heading[2] ?? "") });
      i++;
      continue;
    }
    if (RULE.test(line)) {
      blocks.push({ kind: "rule" });
      i++;
      continue;
    }
    if (line.includes("|") && i + 1 < lines.length && TABLE_SEP.test(lines[i + 1]!) && lines[i + 1]!.includes("-")) {
      const header = splitRow(line);
      const align: Align[] = splitRow(lines[i + 1]!).map((c) => (c.startsWith(":") && c.endsWith(":") ? "center" : c.endsWith(":") ? "right" : "left"));
      i += 2;
      const rows: Inline[][][] = [];
      while (i < lines.length && lines[i]!.includes("|") && !/^\s*$/.test(lines[i]!)) {
        rows.push(splitRow(lines[i]!).map((c) => parseInlines(c)));
        i++;
      }
      blocks.push({ kind: "table", header: header.map((c) => parseInlines(c)), rows, align });
      continue;
    }
    if (QUOTE.test(line)) {
      const body: string[] = [];
      while (i < lines.length && QUOTE.test(lines[i]!)) body.push(QUOTE.exec(lines[i++]!)![1]!);
      blocks.push({ kind: "quote", inlines: parseInlines(joinLines(body)) });
      continue;
    }
    if (LIST.test(line)) {
      const items: { inlines: Inline[]; depth: number; marker: string }[] = [];
      const indents: number[] = [];
      while (i < lines.length) {
        const m = LIST.exec(lines[i]!);
        if (!m) {
          // continuation line of the previous item (indented, non-blank)
          if (items.length && /^\s{2,}\S/.test(lines[i]!) && !/^\s*$/.test(lines[i]!)) {
            const last = items[items.length - 1]!;
            parseInlines((needsSpaceBetween(last.inlines.map((x) => x.text).join(""), lines[i]!.trim()) ? " " : "") + lines[i]!.trim(), {}, last.inlines);
            i++;
            continue;
          }
          break;
        }
        const indent = m[1]!.length;
        while (indents.length && indents[indents.length - 1]! > indent) indents.pop();
        if (!indents.length || indents[indents.length - 1]! < indent) indents.push(indent);
        const marker = /\d/.test(m[2]!) ? m[2]!.replace(")", ".") : "•";
        items.push({ inlines: parseInlines(m[3]!), depth: Math.min(indents.length - 1, 5), marker });
        i++;
      }
      blocks.push({ kind: "list", items });
      continue;
    }
    const para: string[] = [];
    while (
      i < lines.length &&
      !/^\s*$/.test(lines[i]!) &&
      !HEADING.test(lines[i]!) &&
      !FENCE.test(lines[i]!) &&
      !RULE.test(lines[i]!) &&
      !QUOTE.test(lines[i]!) &&
      !(para.length > 0 && LIST.test(lines[i]!))
    ) {
      para.push(lines[i++]!);
    }
    if (para.length === 0) {
      // A line that looked like a list/table start but was not: treat as text.
      para.push(lines[i++]!);
    }
    blocks.push({ kind: "paragraph", inlines: parseInlines(joinLines(para)) });
  }
  return blocks;
}

/** Plain text of inlines (for font resolution / search). */
export function inlineText(inlines: Inline[]): string {
  return inlines.map((x) => x.text).join("");
}
