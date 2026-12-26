import type { StyledBlock, StyledDocument } from "../client-types.ts";

/**
 * The typeset document (美化): written by the model as Markdown with three extra marks, because
 * every model writes Markdown well and it can be shown while it arrives. The rest is ours.
 *
 *   @template letter          which template it chose
 *   @right / @center text     alignment
 *   @sign role | name | date  signature block
 */

const TEMPLATES: ReadonlySet<string> = new Set(["letter", "notice", "minutes", "contract", "resume", "report"]);
const HEADING = /^(#{1,6})\s+(.*)$/;
const BULLET = /^\s*[-*•·]\s+(.*)$/;
const ORDERED = /^\s*\(?(\d{1,3})[.)、．]\s*(.*)$/;
const FIELD = /^\*\*([^*]{1,40}?)\s*[:：]?\s*\*\*\s*[:：]?\s*(.*)$/;

export function parseStyled(markdown: string, fallback: StyledDocument["template"]): StyledDocument {
  const doc: StyledDocument = { template: fallback, title: "", blocks: [] };
  const lines = markdown.replace(/^\s*```(?:markdown|md)?\s*\n/, "").replace(/\n```\s*$/, "").split(/\r?\n/);
  let paragraph: string[] = [];
  const close = (): void => {
    if (paragraph.length > 0) doc.blocks.push({ type: "paragraph", text: paragraph.join("\n") });
    paragraph = [];
  };
  const last = <T extends StyledBlock["type"]>(type: T): Extract<StyledBlock, { type: T }> | undefined => {
    const b = doc.blocks[doc.blocks.length - 1];
    return paragraph.length === 0 && b?.type === type ? (b as Extract<StyledBlock, { type: T }>) : undefined;
  };
  let gap = false;
  for (const raw of lines) {
    const line = raw.trimEnd();
    if (!line.trim()) {
      close();
      gap = true;
      continue;
    }
    const mark = /^@(template|right|center|sign)\b\s*[:：]?\s*(.*)$/.exec(line.trim());
    const heading = HEADING.exec(line);
    const bullet = BULLET.exec(line);
    const ordered = ORDERED.exec(line);
    const field = FIELD.exec(line.trim());
    if (mark) {
      close();
      const [, name, text] = mark as unknown as [string, string, string];
      if (name === "template") {
        const id = text.trim().toLowerCase();
        if (TEMPLATES.has(id)) doc.template = id as StyledDocument["template"];
      } else if (name === "sign") {
        const [role, who, date] = text.split("|").map((x) => plain(x));
        const party = { ...(role ? { role } : {}), ...(who ? { name: who } : {}), ...(date ? { date } : {}) };
        const block = last("signature");
        if (block) block.parties.push(party);
        else doc.blocks.push({ type: "signature", parties: [party] });
      } else if (text) doc.blocks.push({ type: "paragraph", text: plain(text), align: name as "right" | "center" });
    } else if (heading) {
      close();
      const text = plain(heading[2]!);
      if (heading[1] === "#" && !doc.title) doc.title = text;
      else if (text) doc.blocks.push({ type: "heading", level: Math.min(3, Math.max(1, heading[1]!.length - 1)) as 1 | 2 | 3, text });
    } else if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) {
      close();
      doc.blocks.push({ type: "divider" });
    } else if (/^\s*\|.*\|?\s*$/.test(line)) {
      close();
      const cells = line.trim().replace(/^\|/, "").replace(/\|$/, "").replace(/\\\|/g, "\u0001").split("|").map((c) => plain(c.replace(/\u0001/g, "|")));
      const table = gap ? undefined : last("table");
      if (table && cells.every((c) => /^:?-{2,}:?$/.test(c) || c === "")) {
        // The rule under the first row makes that row the header.
        if (!table.header && table.rows.length === 1) table.header = table.rows.pop();
      } else if (table) table.rows.push(cells);
      else doc.blocks.push({ type: "table", rows: [cells] });
    } else if (field && field[2]) {
      close();
      const item = { label: plain(field[1]!), value: plain(field[2]) };
      const block = last("fields");
      if (block) block.items.push(item);
      else doc.blocks.push({ type: "fields", items: [item] });
    } else if (bullet || ordered) {
      close();
      const text = plain((bullet ? bullet[1] : ordered![2])!);
      const list = last("list");
      if (list && list.ordered === !bullet) list.items.push(text);
      else doc.blocks.push({ type: "list", ordered: !bullet, items: [text] });
    } else paragraph.push(plain(line));
    gap = false;
  }
  close();
  return doc;
}

const plain = (s: string): string => s.trim().replace(/\*\*(.+?)\*\*/g, "$1").replace(/^\*(.+)\*$/, "$1").replace(/`([^`]+)`/g, "$1");

export function styledToMarkdown(doc: StyledDocument): string {
  const out: string[] = doc.title ? [`# ${doc.title}`] : [];
  const cell = (s: string): string => s.replace(/\|/g, "\\|").replace(/\n/g, " ");
  for (const b of doc.blocks) {
    switch (b.type) {
      case "heading":
        out.push(`${"#".repeat(b.level + 1)} ${b.text}`);
        break;
      case "paragraph":
        out.push(b.text);
        break;
      case "list":
        out.push(b.items.map((x, i) => `${b.ordered ? `${i + 1}.` : "-"} ${x}`).join("\n"));
        break;
      case "table": {
        const width = Math.max(b.header?.length ?? 0, ...b.rows.map((r) => r.length));
        const row = (r: string[]): string => `| ${Array.from({ length: width }, (_, i) => cell(r[i] ?? "")).join(" | ")} |`;
        out.push([row(b.header ?? []), `|${" --- |".repeat(width)}`, ...b.rows.map(row)].join("\n"));
        break;
      }
      case "fields":
        out.push(b.items.map((x) => `**${x.label}:** ${x.value}`).join("  \n"));
        break;
      case "signature":
        out.push(b.parties.map((p) => [p.role, p.name || "____________", p.date].filter(Boolean).join("  ")).join("\n\n"));
        break;
      case "divider":
        out.push("---");
    }
  }
  return `${out.join("\n\n")}\n`;
}

export function styledToText(doc: StyledDocument): string {
  const out: string[] = doc.title ? [doc.title] : [];
  for (const b of doc.blocks) {
    if (b.type === "table") out.push([...(b.header ? [b.header] : []), ...b.rows].map((r) => r.join("\t")).join("\n"));
    else if (b.type === "fields") out.push(b.items.map((x) => `${x.label}: ${x.value}`).join("\n"));
    else if (b.type === "list") out.push(b.items.map((x, i) => `${b.ordered ? `${i + 1}.` : "•"} ${x}`).join("\n"));
    else if (b.type === "signature") out.push(b.parties.map((p) => [p.role, p.name || "____________", p.date].filter(Boolean).join("  ")).join("\n"));
    else if (b.type !== "divider") out.push(b.text);
  }
  return out.join("\n\n");
}

const esc = (s: string): string => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const lines = (s: string): string => esc(s).replace(/\n/g, "<br>");

const CSS = `body{font:16px/1.7 -apple-system,"Helvetica Neue","PingFang TC","PingFang SC","Noto Sans CJK TC","Microsoft JhengHei",sans-serif;color:#1d1d1f;max-width:44em;margin:2.5em auto;padding:0 1.5em}
h1{font-size:1.6em;line-height:1.35;margin:0 0 1em;text-align:center}h2{font-size:1.2em;margin:1.6em 0 .5em}h3{font-size:1.05em;margin:1.3em 0 .4em}h4{font-size:1em;margin:1.1em 0 .3em}
p{margin:.7em 0}.right{text-align:right}.center{text-align:center}.indent{text-indent:2em}
table{border-collapse:collapse;width:100%;margin:1em 0;font-size:.95em}th,td{border:1px solid #c7c7cc;padding:.45em .7em;text-align:left;vertical-align:top}th{background:#f2f2f7}
dl{display:grid;grid-template-columns:max-content 1fr;gap:.3em 1.2em;margin:1em 0}dt{color:#636366}dd{margin:0}
.sign{display:flex;flex-wrap:wrap;gap:2.5em;margin-top:3em}.sign div{flex:1 1 14em}.line{border-bottom:1px solid #1d1d1f;height:2.4em;margin-bottom:.3em}
.resume h1,.report h1{text-align:left}hr{border:0;border-top:1px solid #c7c7cc;margin:1.6em 0}@media print{body{margin:0;max-width:none}}`;

/** A complete page, ready for a web view, for printing or for "save as PDF". */
export function styledToHtml(doc: StyledDocument, opts: { lang?: string } = {}): string {
  const body = doc.blocks.map((b): string => {
    switch (b.type) {
      case "heading":
        return `<h${b.level + 1}>${esc(b.text)}</h${b.level + 1}>`;
      case "paragraph": {
        const cls = [b.align && b.align !== "left" ? b.align : "", b.indent ? "indent" : ""].filter(Boolean).join(" ");
        return `<p${cls ? ` class="${cls}"` : ""}>${lines(b.text)}</p>`;
      }
      case "list": {
        const tag = b.ordered ? "ol" : "ul";
        return `<${tag}>${b.items.map((x) => `<li>${lines(x)}</li>`).join("")}</${tag}>`;
      }
      case "table":
        return `<table>${b.header ? `<thead><tr>${b.header.map((c) => `<th>${esc(c)}</th>`).join("")}</tr></thead>` : ""}<tbody>${b.rows.map((r) => `<tr>${r.map((c) => `<td>${lines(c)}</td>`).join("")}</tr>`).join("")}</tbody></table>`;
      case "fields":
        return `<dl>${b.items.map((x) => `<dt>${esc(x.label)}</dt><dd>${lines(x.value)}</dd>`).join("")}</dl>`;
      case "signature":
        return `<div class="sign">${b.parties.map((p) => `<div>${p.role ? esc(p.role) : ""}<div class="line"></div>${[p.name, p.date].filter(Boolean).map((x) => esc(x!)).join(" · ")}</div>`).join("")}</div>`;
      case "divider":
        return "<hr>";
    }
  });
  return `<!DOCTYPE html>
<html${opts.lang ? ` lang="${esc(opts.lang)}"` : ""}><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(doc.title)}</title><style>${CSS}</style></head>
<body class="${doc.template}">${doc.title ? `<h1>${esc(doc.title)}</h1>` : ""}
${body.join("\n")}
</body></html>`;
}
