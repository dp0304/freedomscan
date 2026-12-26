/** The résumé as plain blocks, for the Word writer. */
import { hasHan } from "../kit/type.ts";
import type { DocBlock, DocInline, Lang, ResumeData, ResumeEntry, ResumeSectionId } from "../types.ts";
import { clean, contactOf, DEFAULT_ORDER, factsOf, period, sectionsOf } from "./content.ts";

export function modelOf(data: ResumeData, lang: Lang, order: readonly ResumeSectionId[] | undefined, photo: boolean): DocBlock[] {
  const colon = lang === "en" ? ": " : "：";
  const gap = lang === "en" ? "   " : "　";
  const out: DocBlock[] = [];
  if (photo) out.push({ kind: "picture", slot: "photo", widthMm: 26, heightMm: 34.7, align: "right" });
  out.push({ kind: "heading", level: 1, inlines: [{ text: clean(data.name) }] });
  if (clean(data.headline)) out.push({ kind: "paragraph", inlines: [{ text: clean(data.headline), bold: true }] });
  const contact = [...contactOf(data, lang).map((c) => `${c.label}${colon}${c.value}`), ...factsOf(data).map((f) => (f.label ? `${f.label}${colon}${f.value}` : f.value))];
  if (contact.length) out.push({ kind: "paragraph", inlines: [{ text: contact.join(lang === "en" ? "  |  " : "　|　") }] });
  const entry = (e: ResumeEntry): void => {
    const org = clean(e.title) ? clean(e.org) : "";
    const when = period(e, lang);
    const body = clean(e.text);
    const points = (e.points ?? []).map(clean).filter(Boolean);
    const inlines: DocInline[] = [{ text: clean(e.title) || clean(e.org), bold: true }];
    if (org) inlines.push({ text: gap + org });
    if (clean(e.place)) inlines.push({ text: gap + clean(e.place), soft: true });
    if (when) inlines.push({ text: gap + when, soft: true });
    out.push({ kind: "paragraph", inlines, ...(body || points.length ? { keepWithNext: true } : {}) });
    if (body) out.push({ kind: "paragraph", inlines: [{ text: body }] });
    if (points.length) out.push({ kind: "list", items: points.map((p) => ({ inlines: [{ text: p }], depth: 0, marker: "•" })) });
  };
  const list = (rows: DocInline[][], marker = "•"): void => void out.push({ kind: "list", items: rows.map((inlines, i) => ({ inlines, depth: 0, marker: marker === "1" ? `${i + 1}.` : marker })) });
  for (const s of sectionsOf(data, lang, order ?? DEFAULT_ORDER)) {
    out.push({ kind: "heading", level: 2, inlines: [{ text: s.title }] });
    if (s.text) for (const p of s.text.split(/\n+/)) if (p.trim()) out.push({ kind: "paragraph", inlines: [{ text: p.trim() }] });
    s.entries?.forEach(entry);
    if (s.papers) {
      list(
        s.papers.map((e) => {
          const stop = (t: string): string => (/[.。!?！？]$/.test(t) ? `${t} ` : hasHan(t) ? `${t}。` : `${t}. `);
          const year = clean(e.from) || clean(e.to);
          return [
            ...(clean(e.text) ? [{ text: stop(clean(e.text)) }] : []),
            { text: stop(clean(e.title)), bold: true },
            ...(clean(e.org) ? [{ text: clean(e.org), italic: true }] : []),
            ...(year ? [{ text: clean(e.org) ? `, ${year}.` : `${year}.` }] : []),
          ];
        }),
        "1",
      );
    }
    if (s.skills) list(s.skills.map((v) => [{ text: v.name, bold: true }, ...(clean(v.items) ? [{ text: colon + clean(v.items) }] : [])]));
    if (s.languages) list(s.languages.map((v) => [{ text: v.name, bold: true }, ...(clean(v.level) ? [{ text: colon + clean(v.level) }] : [])]));
    if (s.dated) list(s.dated.map((v) => [{ text: clean(v.title) }, ...(clean(v.org) ? [{ text: gap + clean(v.org) }] : []), ...(clean(v.date) ? [{ text: gap + clean(v.date), soft: true }] : [])]));
  }
  return out;
}
