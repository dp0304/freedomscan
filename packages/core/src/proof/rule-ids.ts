/** Numbers that fail their own check digit. */
import { findMrz } from "../mrz.ts";
import { findBadIds } from "./ids.ts";
import { each } from "./pages.ts";
import type { Finding, Rule } from "./rule.ts";

export const idRule: Rule = ({ doc, now, r }) => {
  const out: Finding[] = [];
  for (const { page, text } of doc.pages) {
    for (const x of findBadIds(text)) out.push({ page, start: x.start, end: x.end, after: null, kind: "checksum", severity: "error", reason: r.id(x.kind), confidence: 0.9, ...(x.options.length ? { options: x.options } : {}) });
    const mrz = findMrz([{ page, text, lines: [] }], { now });
    if (!mrz || mrz.valid) continue;
    let start = -1;
    let end = -1;
    each(/^[ \t]*[A-Z0-9<«‹ ]{26,}[ \t]*$/gm, text, (m) => {
      if (!/[<«‹]/.test(m[0]) && start < 0) return;
      if (start < 0) start = m.index;
      end = m.index + m[0].length;
    });
    if (start >= 0) out.push({ page, start, end, after: null, kind: "checksum", severity: "warning", reason: r.mrz, confidence: 0.85 });
  }
  return out;
};
