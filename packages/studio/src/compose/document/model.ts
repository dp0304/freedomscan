/** The same document without a design: blocks for the Word and PDF writers. */
import { hanNumber } from "../kit/date.ts";
import type { Span } from "../kit/rich.ts";
import type { DocBlock, DocInline, Lang } from "../types.ts";
import type { Part } from "./parts.ts";

/** Word has real underlines and spaces of its own: the padding of filled-in values goes. */
const inlines = (spans: readonly Span[]): DocInline[] =>
  spans.filter((s) => s.text).map((s) => ({ text: s.underline && s.text.trim() ? s.text.replace(/^\u00a0|\u00a0$/g, "") : s.text.replace(/\u00a0/g, s.underline ? "_" : " "), ...((s.weight ?? 400) >= 600 ? { bold: true } : {}) }));
const one = (text: string, bold = false): DocInline[] => (text ? [{ text, ...(bold ? { bold: true } : {}) }] : []);

export function modelOf(parts: readonly Part[], lang: Lang): DocBlock[] {
  const colon = lang === "en" ? ": " : "：";
  return parts.flatMap((p): DocBlock[] => {
    switch (p.kind) {
      case "title":
        return [{ kind: "heading", level: 1, inlines: one(p.text), align: "center" }, ...(p.sub ? [{ kind: "paragraph" as const, inlines: [{ text: p.sub, soft: true }], align: "center" as const }] : [])];
      case "meta":
        return [
          ...(p.left ? [{ kind: "paragraph", inlines: one(p.left, true) } as const] : []),
          ...(p.right ? [{ kind: "paragraph", inlines: one(p.right), align: "right" } as const] : []),
        ];
      case "heading":
        return [{ kind: "heading", level: 2, inlines: one(p.text) }];
      case "text":
        return [{ kind: "paragraph", inlines: inlines(p.spans).map((i) => (p.soft ? { ...i, soft: true } : i)), ...(p.align ? { align: p.align } : {}), ...(p.indent ? { indent: 2 } : {}), ...(p.keep ? { keepWithNext: true } : {}) }];
      case "points":
        return [{ kind: "list", items: p.items.map((s, i) => ({ inlines: inlines(s), depth: 0, marker: p.mark === "han" ? `${hanNumber(i + 1)}、` : p.mark === "number" ? `${i + 1}.` : p.mark === "check" ? "✓" : "•" })) }];
      case "form": {
        const cols = p.pairs * 2;
        const rows = p.rows.map((r) => {
          const cells: DocInline[][] = [];
          for (const c of r) {
            cells.push(one(c.label ?? "", true));
            cells.push(c.ticks ? one(c.ticks.map((k) => `${k.on ? "☑" : "☐"} ${k.text}`).join("　")) : inlines(c.spans ?? []));
          }
          while (cells.length < cols) cells.push([]);
          return cells;
        });
        return [{ kind: "table", header: [], rows, align: Array.from({ length: cols }, () => "left" as const), widths: Array.from({ length: cols }, (_, i) => (i % 2 ? (1 - 0.16 * p.pairs) / p.pairs : 0.16)), borders: true }];
      }
      case "table":
        return [
          {
            kind: "table",
            header: [...p.head.map((h) => one(h, true)), ...(p.tick ? [one(p.tick, true)] : [])],
            rows: p.rows.map((r) => [...p.head.map((_, i) => one(r[i] ?? "")), ...(p.tick ? [one("☐")] : [])]),
            align: [...p.head.map((_, i) => p.align?.[i] ?? ("left" as const)), ...(p.tick ? ["center" as const] : [])],
            widths: [...p.widths],
            borders: true,
          },
        ];
      case "boxes":
        return [{ kind: "table", header: p.people.map((q) => one(q.role, true)), rows: [p.people.map((q) => one(q.name ?? ""))], align: p.people.map(() => "left" as const), widths: p.people.map(() => 1 / p.people.length), borders: true }];
      case "sign":
        return p.people.flatMap((q): DocBlock[] => [
          { kind: "paragraph", inlines: [...one(`${q.role}${lang === "en" ? "" : lang === "zh-Hans" ? "（签字）" : "（簽章）"}${colon}`, true), { text: "____________________" }], keepWithNext: true },
          ...(q.picture ? [{ kind: "picture", slot: q.picture, widthMm: 42, heightMm: 17, align: "left" } as const] : []),
          ...[...(q.name ? [{ label: lang === "en" ? "Name" : "姓名", value: q.name }] : []), ...(q.details ?? []).filter((d) => d.value)].map((d): DocBlock => ({ kind: "paragraph", inlines: [{ text: d.label + colon, soft: true }, { text: d.value }] })),
        ]);
      case "issuer":
        return [
          { kind: "paragraph", inlines: one(p.name, true), align: "right", keepWithNext: true },
          ...(p.date ? [{ kind: "paragraph" as const, inlines: one(p.date), align: "right" as const }] : []),
          { kind: "picture", slot: "seal", widthMm: 40, heightMm: 40, align: "right" },
        ];
      case "foot":
        return [{ kind: "rule" }, ...p.lines.map((l): DocBlock => ({ kind: "paragraph", inlines: [{ text: l, soft: true }] }))];
      case "date":
        return p.text ? [{ kind: "paragraph", inlines: one(p.text), align: p.align }] : [];
      case "amount":
        return [{ kind: "paragraph", inlines: [...one(`${p.label}${colon}`), { text: p.words, bold: true }, ...(p.figures ? [{ text: lang === "en" ? ` (${p.figures})` : `（${p.figures}）`, bold: true }] : [])] }];
    }
  });
}
