/** Cuts a text into sentences, and long ones where they can be cut. */
const SHORT = new Set(
  "mr mrs ms dr prof st sr sra jr no nos nr inc ltd co corp dept est approx vs etc e.g i.e a.m p.m fig art sec ch vol pp p tel ext ave blvd rd apt jan feb mar apr jun jul aug sept sep oct nov dec bzw ca z.b d.h u.a usw str tel abs gem inkl zzgl mme mlle av núm pág ud uds ej art dott sig sigg n fam ecc es dna rev gen lt col capt min max incl excl".split(" "),
);

export function sentences(text: string): string[] {
  const out: string[] = [];
  let from = 0;
  const push = (end: number): void => {
    const s = text.slice(from, end).trim();
    if (s) out.push(s);
    from = end;
  };
  for (const m of text.matchAll(/[。！？；]["”’」』)）]*|[.!?]+["”’)\]]*(?= )|(?<=\p{Script=Han}|\p{Script=Hiragana}|\p{Script=Katakana})[;?!](?=\S)/gu)) {
    const end = m.index + m[0].length;
    if (m[0].startsWith(".")) {
      const word = /[\p{L}\p{N}.'’-]*$/u.exec(text.slice(from, m.index))![0].toLowerCase();
      const next = text.slice(end).trimStart();
      // "Mr. Smith", "J. Smith", "5. März", "e.g. this": the sentence goes on.
      if (SHORT.has(word) && !(/^(?:a\.m|p\.m|etc|inc|ltd|co|ecc|usw)$/.test(word) && /^\p{Lu}\p{Ll}/u.test(next))) continue;
      if (/^\p{L}$/u.test(word) || (/^\d{1,2}$/.test(word) && !/^\p{Lu}\p{Ll}+ \p{Ll}/u.test(next)) || /^\p{Ll}/u.test(next)) continue;
    }
    push(end);
  }
  push(text.length);
  return out;
}

/** Parts that are short enough, cut at the best places: after a semicolon, a comma, a word. */
export function pieces(sentence: string, length: (s: string) => number, most: number): string[] {
  if (length(sentence) <= most) return [sentence];
  const middle = sentence.length / 2;
  let best = -1;
  let least = Infinity;
  for (const [re, cost] of [[/[;；:：](?!\d)/g, 0], [/[,，、](?!\d)/g, 0.1], [/ |(?<=\p{Script=Han})(?=\p{Script=Han})/gu, 0.45]] as const)
    for (const m of sentence.matchAll(re)) {
      const at = m.index + m[0].length;
      const c = Math.abs(at - middle) / middle + cost;
      if (at > 0 && at < sentence.length && c < least) (least = c), (best = at);
    }
  if (best < 0) return [sentence];
  return [sentence.slice(0, best), sentence.slice(best)].flatMap((s) => pieces(s.trim(), length, most));
}
