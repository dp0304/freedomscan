/**
 * Proofreading and find-all without a model (糾錯, 協改): instant, private, and only what can be
 * known for sure or nearly so. `@freedomscan/ai` adds what needs understanding and returns the same
 * shapes.
 */
import { dateRule } from "./rule-dates.ts";
import { amountRule } from "./rule-amounts.ts";
import { idRule } from "./rule-ids.ts";
import { nameRule } from "./rule-names.ts";
import { textRule } from "./rule-text.ts";
import { wordRule } from "./rule-words.ts";
import { REASONS, reasonLang } from "./reasons.ts";
import { toDoc } from "./pages.ts";
export { toDoc };
import type { Finding, Rule, RuleContext } from "./rule.ts";
import type { ProofEdit, ProofOptions, ProofResult, TextPage } from "./types.ts";

export { amountToWords, parseAmountWords, type AmountWords, type AmountWordsOptions } from "./amount-words.ts";
export { coeditByRules, parseCoeditCommand } from "./command.ts";
export { diffText } from "./diff.ts";
export { applyEdits, applyEditsToPages, mergeProof } from "./edits.ts";
export { findAll, planReplace } from "./find.ts";
export { isValidCnCreditCode, isValidIsbn, isValidTwBusinessId } from "./ids.ts";

/** In order of weight: where two rules want the same place, the first one keeps it. */
const RULES: Rule[] = [dateRule, amountRule, idRule, wordRule, nameRule, textRule];

/** Everything the rules find, in reading order. `pages`: OCR pages or plain text. */
export function proofread(pages: string | readonly TextPage[], opts: ProofOptions = {}): ProofResult {
  const doc = toDoc(pages);
  const lang = reasonLang(opts.locale);
  const c: RuleContext = { doc, ...(opts.locale ? { locale: opts.locale } : {}), ...(opts.region ? { region: opts.region } : {}), now: opts.now ?? new Date(), lang, r: REASONS[lang] };
  const found: Finding[] = [];
  for (const rule of RULES) {
    for (const f of rule(c)) {
      if (opts.kinds && !opts.kinds.includes(f.kind)) continue;
      if (found.some((x) => x.page === f.page && x.start < f.end && f.start < x.end)) continue;
      found.push(f);
    }
  }
  const order = new Map(doc.pages.map((p, i) => [p.page, i]));
  found.sort((a, b) => order.get(a.page)! - order.get(b.page)! || a.start - b.start || a.end - b.end);
  return {
    edits: found.map((f, i): ProofEdit => {
      const at = doc.span(f.page, f.start, f.end);
      return {
        id: `r${i + 1}`, page: f.page, start: f.start, end: f.end, before: at.text, after: f.after, ...(at.box ? { box: at.box } : {}),
        kind: f.kind, severity: f.severity, reason: f.reason, source: "rules", confidence: f.confidence,
        ...(f.options?.length ? { options: f.options } : {}), ...(f.related?.length ? { related: f.related } : {}),
      };
    }),
  };
}
