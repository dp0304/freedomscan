/** Applying edits to text, and putting the findings of the rules and of a model into one list. */
import { pageText } from "../util/ocr.ts";
import type { ProofEdit, ProofResult, TextEdit, TextPage } from "./types.ts";

/**
 * `text` with the edits done. Offsets are those of the original text. Skipped: edits without a
 * replacement, edits whose `before` is not at that place (the text has changed since), and the
 * second of two edits that overlap.
 */
export function applyEdits(text: string, edits: readonly TextEdit[]): string {
  const todo = edits.filter((e) => e.after !== null && e.start >= 0 && e.end >= e.start && text.slice(e.start, e.end) === e.before).sort((a, b) => a.start - b.start || a.end - b.end);
  let out = "";
  let at = 0;
  for (const e of todo) {
    if (e.start < at) continue;
    out += text.slice(at, e.start) + e.after;
    at = e.end;
  }
  return out + text.slice(at);
}

/** The same for pages. The new pages have text only: boxes of the old words would be wrong. */
export function applyEditsToPages(pages: readonly TextPage[], edits: readonly TextEdit[]): { page: number; text: string }[] {
  return pages.map((p) => ({ page: p.page, text: applyEdits(pageText({ page: p.page, text: p.text, lines: p.lines ?? [] }), edits.filter((e) => e.page === p.page)) }));
}

const overlaps = (a: TextEdit, b: TextEdit): boolean => a.page === b.page && (a.start < b.end || a.start === b.start) && (b.start < a.end || a.start === b.start);

/**
 * One list from the rules and a model. Where both mark the same place there is one entry: what the
 * rules are sure of stays; where they only know that something is wrong, the model's proposal is
 * taken over; otherwise the more confident one wins.
 */
export function mergeProof(rules: ProofResult, ai: ProofResult): ProofResult {
  const out: ProofEdit[] = rules.edits.map((e) => ({ ...e }));
  for (const e of ai.edits) {
    const hits = out.filter((x) => overlaps(x, e));
    if (!hits.length) {
      out.push({ ...e });
      continue;
    }
    const same = hits.find((x) => x.start === e.start && x.end === e.end);
    if (same) {
      if (same.after === e.after) {
        // Two opinions that agree.
        same.confidence = Math.max(same.confidence, e.confidence);
      } else if (same.after === null && e.after !== null) {
        // The user still decides about names, dates and amounts; the proposal goes to the front.
        same.options = [e.after, ...(same.options ?? []).filter((o) => o !== e.after)];
      } else if (e.after !== null && same.source === "rules" && same.severity === "hint" && e.confidence > same.confidence) {
        out[out.indexOf(same)] = { ...e };
      }
      continue;
    }
    // A longer correction of the model that contains several small ones: keep whichever is surer.
    const best = Math.max(...hits.map((x) => (x.after === null ? 1 : x.confidence)));
    if (e.after !== null && e.confidence > best && hits.every((x) => x.start >= e.start && x.end <= e.end)) {
      for (const h of hits) out.splice(out.indexOf(h), 1);
      out.push({ ...e });
    }
  }
  const pages = [...new Set([...rules.edits, ...ai.edits].map((e) => e.page))].sort((a, b) => a - b);
  out.sort((a, b) => pages.indexOf(a.page) - pages.indexOf(b.page) || a.start - b.start || a.end - b.end);
  const used = new Set<string>();
  for (const e of out) {
    let id = e.id;
    for (let n = 2; used.has(id); n++) id = `${e.id}-${n}`;
    used.add(id);
    e.id = id;
  }
  return { edits: out };
}
