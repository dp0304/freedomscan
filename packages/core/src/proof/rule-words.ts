/** Misspelt words from the lists, "could of", and a / an. */
import { isHan } from "../util/text.ts";
import { caseLike } from "./calendar.ts";
import { each } from "./pages.ts";
import type { Finding, Rule } from "./rule.ts";
import { scriptOf } from "./script.ts";
import { misspellings } from "./words-en.ts";
import { wrongWords } from "./words-zh.ts";

const ENGLISH = /\b(?:the|of|and|to|is|for|that|with|on|this|be|are|by|as|or|at|from|will|shall|your|you|have|has|we|our|it|not|was|please)\b/gi;
const OTHER = /\b(?:der|die|das|und|ist|nicht|für|le|les|des|est|et|pour|que|el|los|las|una|por|para|il|di|che|della|per|não|uma|os|dos|em)\b/gi;

/** Enough English words, and more than of any other language, to apply English rules. */
export function isEnglish(paragraph: string): boolean {
  const words = (paragraph.match(/[A-Za-zÀ-ɏ]+/g) ?? []).length;
  if (words === 0) return false;
  const en = (paragraph.match(ENGLISH) ?? []).length;
  const other = (paragraph.match(OTHER) ?? []).length;
  // A label or a line of a form ("Adress:", "Reciept no.") has no small words at all.
  return en > other * 2 && en / words >= 0.08;
}

/** unit, university, unique; but uninsured, unidentified, unissued. */
const YOU = "uni(?:c|f|l|o|q|s(?!s)|t|v)|unanim|us[aeiu]|ut[ei]|ubi|eu|ewe|one(?![a-z])|once(?![a-z])";
const VOWEL_SOUND = new RegExp(`^(?!${YOU})(?:[aeio]|u(?:n|m|p|g|lt|rg|sh|tt|tm)|hour|honest|honou?r|heir)`, "i");
/** "an" stays before what is said letter by letter ("an html file") and before an h some people drop. */
const CONSONANT_SOUND = new RegExp(`^(?:${YOU}|(?:[bcdfgjklmnpqrstvwxyz](?=[aeiouy])|b[lr]|c[hlr]|d[rw]|f[lr]|g[hlnr]|k[nr]|p[hlrs]|qu|rh|s[chklmnpqtw]|t[hrw]|w[hr])[a-z]*[aeiouy]|h(?!our|onest|onou?r|eir|erb|istor|otel|abitu|ors|omage)[aeiouy])`, "i");

export const wordRule: Rule = ({ doc, r }) => {
  const out: Finding[] = [];
  const main = scriptOf(doc.all);
  for (const { page, text } of doc.pages) {
    if (main) {
      for (const w of wrongWords(main.script)) {
        let i = -1;
        while ((i = text.indexOf(w.wrong, i + 1)) >= 0) {
          const [p, n] = [text[i - 1] ?? "", text[i + w.wrong.length] ?? ""];
          if ((p && w.notAfter.includes(p)) || (n && w.notBefore.includes(n))) continue;
          if (w.onlyAfter !== undefined && p && isHan(p.charCodeAt(0)) && !w.onlyAfter.includes(p)) continue;
          // 既使…又使… means "makes … and makes …".
          if (/^既使/.test(w.wrong) && /^[^。；;\n]{0,30}[又也]/.test(text.slice(i + 2))) continue;
          if (out.some((o) => o.page === page && o.start < i + w.wrong.length && i < o.end)) continue;
          out.push({ page, start: i, end: i + w.wrong.length, after: w.right, kind: "wrong_char", severity: w.mild ? "hint" : "warning", reason: r.wrongWord(w.wrong, w.right), confidence: w.mild ? 0.65 : w.wrong.length > 2 ? 0.95 : 0.88 });
        }
      }
    }
    const pageIsEnglish = isEnglish(text);
    each(/[^\n]+(?:\n(?!\s*\n)[^\n]+)*/g, text, (p) => {
      if (!isEnglish(p[0]) && !(pageIsEnglish && !(p[0].match(OTHER) ?? []).length)) return;
      const at = p.index;
      each(/[A-Za-z]+(?:['’][A-Za-z]+)?/g, p[0], (m) => {
        const right = misspellings().get(m[0].toLowerCase());
        if (!right || /[@/.\\_-]/.test(p[0][m.index - 1] ?? "") || /[@/\\_]|\.[a-z]/i.test(p[0].slice(m.index + m[0].length, m.index + m[0].length + 2))) return;
        out.push({ page, start: at + m.index, end: at + m.index + m[0].length, after: caseLike(right, m[0]), kind: "typo", severity: "warning", reason: r.misspelt(right), confidence: 0.93 });
      });
      each(/\b(could|should|would|must|might)( of)\b(?! course)/gi, p[0], (m) => {
        const s = at + m.index + m[1]!.length + 1;
        out.push({ page, start: s, end: s + 2, after: "have", kind: "grammar", severity: "warning", reason: r.wrongWord(m[0], `${m[1]} have`), confidence: 0.92 });
      });
      // Lower case only: "Party A agrees", "Vitamin A".
      each(/(^|[\s(“"])(a|an)( +)([A-Za-z][A-Za-z'’-]*)/g, p[0], (m) => {
        const [, lead, art, , word] = m as unknown as [string, string, string, string, string];
        if (word.length < 3 || word === word.toUpperCase() || /^(?:and|are|is|or|if|as|at|in|on|of|into|also|all|any)$/i.test(word)) return;
        const wrong = (art === "a" ? VOWEL_SOUND : CONSONANT_SOUND).test(word);
        if (!wrong) return;
        const s = at + m.index + lead.length;
        const right = art === "a" ? "an" : "a";
        out.push({ page, start: s, end: s + art.length, after: right, kind: "grammar", severity: "warning", reason: r.article(`${right} ${word}`), confidence: 0.85 });
      });
    });
  }
  return out;
};
