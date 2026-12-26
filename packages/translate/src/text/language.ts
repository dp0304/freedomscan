/** Which language a text is in, from its letters and small words. */
const SMALL: Record<string, string> = {
  en: "the of and to in is for you your with this that are be on or by not from at as it will have if any all no may can shall our we must",
  de: "der die das und ist nicht mit für von den dem des ein eine einer sie zu auf im bei werden oder wird sind zur zum als nach über bitte ihre",
  fr: "le la les des du de et est une un pour dans que vous avec sur au aux par pas votre ou sont ce cette en à être vos",
  es: "el la los las de del y es una un para en que con por su se al no o como más sus son este esta debe favor",
  it: "il la di che e per un una con del della sono non le dei nel si alla da o al è gli i lo dal questo delle",
  pt: "o a os as de do da e é para com uma um em que não por no na se dos das ao ou seu sua são este pelo mais",
  nl: "de het een van en is in op te dat niet met voor zijn u uw aan door bij of naar wordt deze",
  id: "yang dan di untuk dengan dari ini pada tidak anda adalah ke atau dalam akan oleh dapat harus",
  vi: "và của là các cho không có được trong với một này để khi từ người",
  pl: "i w na z do się nie jest że o od po dla oraz lub przez jako są",
  tr: "ve bir bu için ile de da olarak veya olan çok daha en gibi kadar",
};
const LETTERS: Record<string, RegExp> = { de: /[äöüß]/g, es: /[ñ¿¡]/g, pt: /[ãõ]/g, fr: /[êœùû]/g, it: /[ìò]/g, vi: /[ăđơưạảấầẩậắằẵặẹẻẽếềểễệịỏọốồổỗộớờởỡợụủứừửữựỳỵỷỹ]/g, pl: /[ąćęłńśźż]/g, tr: /[ğışİ]/g };
const SETS: Record<string, ReadonlySet<string>> = Object.fromEntries(Object.entries(SMALL).map(([code, words]) => [code, new Set(words.split(" "))]));

/**
 * `likely`: what the text around it is in; short words alone don't tell. `labels`: how many of its lines are
 * set words of a language ("Rechnungsbetrag"), for forms that have hardly a sentence. Null: no letters or no idea.
 */
export function languageOf(text: string, likely?: string, labels: Readonly<Record<string, number>> = {}): string | null {
  const count = (re: RegExp): number => text.match(re)?.length ?? 0;
  const kana = count(/[\p{Script=Hiragana}\p{Script=Katakana}]/gu);
  const han = count(/\p{Script=Han}/gu);
  const hangul = count(/\p{Script=Hangul}/gu);
  const latin = count(/\p{Script=Latin}/gu);
  // One Chinese character says about as much as three letters.
  const east = kana + han + hangul;
  if (east > 0 && 3 * east >= latin) {
    if (hangul > kana + han / 2) return "ko";
    if (kana > 0) return "ja";
    // Without kana it may still be a Japanese label, but not with letters nobody writes there.
    return likely === "ja" && !/[每們们這这麼么為于於點营營從从還还沒没說说對对嗎吗您請请讓让經经過]|是|不(?:要|能|得|可以)/u.test(text) ? "ja" : "zh";
  }
  for (const [code, script] of [["ru", /\p{Script=Cyrillic}/gu], ["th", /\p{Script=Thai}/gu], ["ar", /\p{Script=Arabic}/gu], ["hi", /\p{Script=Devanagari}/gu]] as const) if (count(script) > latin) return code === "ru" && /[іїєґ]/i.test(text) ? "uk" : code;
  if (latin === 0) return null;
  // "LA-2026" is a code and no article, unless everything is in capitals; "A4" never is, and "com" stands in addresses.
  const said = text.replace(/\S+@\S+|(?<![\p{L}\d])(?:https?:\/\/|www\.)\S+|(?<![\p{L}\d])[\p{L}\d-]+\.(?:com|net|org|co|tw|cn|jp|de|fr|es|it|pt)(?![\p{L}\d])\S*/giu, " ");
  const words = ((/\p{Ll}/u.test(said) ? said.replace(/(?<!\p{L})\p{Lu}{2,}(?!\p{L})/gu, " ") : said).toLowerCase().match(/(?<![\p{L}\d])\p{Script=Latin}+(?![\p{L}\d])/gu) ?? []) as string[];
  const west = likely !== undefined && likely in SMALL ? likely : undefined;
  // A single letter is a word in many languages, and often none at all: "Plan A".
  const hitsOf = (code: string): number => words.reduce((n, w) => n + (SETS[code]!.has(w) ? (w.length > 1 ? 1 : 0.5) : 0), 0) + (LETTERS[code] ? 0.6 * count(LETTERS[code]) : 0) + (labels[code] ?? 0);
  let best = west ?? "en";
  let most = hitsOf(best);
  // One line in another language has to look like it: "no" and "a" are words in many. A page has more than one of its small words.
  const least = west ? Math.max(2, 1.5 * most) : words.length > 12 ? 1.4 : 0;
  for (const code of Object.keys(SMALL)) {
    const hits = hitsOf(code);
    if (code !== west && hits > most && hits > least && (!west || hits > 0.2 * words.length)) (most = hits), (best = code);
  }
  return best;
}
