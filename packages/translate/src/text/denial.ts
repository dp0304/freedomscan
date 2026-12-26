/**
 * "Do not", "請勿": after a number the next worst thing to lose. What the original forbids, the translation
 * has to forbid, too; "must not" is no "need not".
 */
import type { Lang } from "./numbers.ts";

/** Forbids something, in the original. */
const FORBIDS: Partial<Record<Lang, RegExp>> = {
  en: /\b(?:do not|but not|not to|don['’]t|must not|mustn['’]t|may not|shall not|should not|shouldn['’]t|cannot|can['’]t|can not|never|not allowed|not permitted|prohibited|forbidden|no (?:smoking|parking|entry|photography|swimming|fishing|littering|refunds?|pets|food|cash|cameras?))\b/i,
  zh: /[請请切]勿|勿(?!論|论|忘)|不可(?!思|或缺|避免|抗力|分割|逆)|不得(?!不|已|而知)|不要(?!緊|紧)|不能(?!不)|不准|不許|不许|嚴禁|严禁|禁止/,
  ja: /ないで(?:ください|下さい)|てはいけ|てはなら|では(?:いけ|なら)|禁止|禁じ|厳禁|ご遠慮|お断り|できません|べからず/,
  ko: /마십시오|마세요|마시오|금지|안 됩니다|안됩니다|수 없습니다/,
  de: /\b(?:nicht|kein\w*|verboten|untersagt|nie(?:mals)?)\b/i,
  fr: /\bne\b[^.]*\b(?:pas|jamais|plus)\b|\bn['’]\p{L}+ (?:pas|jamais|plus)\b|\binterdit\w*|\bdéfense de\b/iu,
  es: /\b(?:no|nunca|jamás|prohibid[oa]s?)\b/i,
  it: /\b(?:non|mai|vietat[oaie])\b/i,
  pt: /(?<!\p{L})(?:não|nunca|jamais|proibid[oa]s?)(?!\p{L})/iu,
};
/** Any way to say no, in the translation. */
const DENIES: Record<Lang, RegExp> = {
  en: /\b(?:not|never|no|nor|none|neither|without|cannot|avoid\w*|refrain\w*|prohibit\w*|forbid\w*|forbidden|ban(?:ned)?|unable|refus\w*|den(?:y|ied)|impossible|un\p{L}{3,}|only)\b|n['’]t\b/iu,
  zh: /[不勿無无未沒没禁免非拒僅仅只]|避/,
  ja: /ない|なく|ません|ず|ぬ|禁|遠慮|控え|避け|断り|不|無|のみ/,
  ko: /안|않|못|없|금지|마십시오|마세요|마시오|말|불가|만/,
  de: /\b(?:nicht\w*|kein\w*|nie\w*|verboten|untersagt|ohne|un\w{3,}|weder|vermeiden|nur)\b/i,
  fr: /(?<!\p{L})(?:ne|n['’]\p{L}+|pas|jamais|interdit\w*|défense|sans|aucun\w*|ni|évite\w*|im\w{4,})(?!\p{L})/iu,
  es: /(?<!\p{L})(?:no|nunca|jamás|prohibid\w*|sin|ningun\w*|ningún|ni|evit\w*|im\w{4,})(?!\p{L})/iu,
  it: /(?<!\p{L})(?:non|mai|vietat\w*|senza|nessun\w*|né|evita\w*|im\w{4,}|divieto)(?!\p{L})/iu,
  pt: /(?<!\p{L})(?:não|nunca|jamais|proibid\w*|sem|nenhum\w*|nem|evit\w*|im\w{4,})(?!\p{L})/iu,
};
const NEEDLESS: Partial<Record<Lang, RegExp>> = {
  en: /\b(?:need not|needn['’]t|(?:do|does|did)(?: not|n['’]t) (?:need|have) to|no need|not necessary|not required|unnecessary|optional)\b/i,
  zh: /不必|不用|不需|不須|不须|毋須|毋须|毋需|無須|无须|無需|无需|沒有?必要|没有?必要|免(?=費|费|付|繳|缴|附)/,
  ja: /必要(?:は|が|も)?(?:ない|ありません|ございません)|不要|なくても(?:よい|いい|構い|かまい)/,
};

/** False: the original forbids something and the translation doesn't. */
export function keepsDenial(source: string, from: Lang, said: string, to: Lang): boolean {
  if (!FORBIDS[from]?.test(source)) return true;
  return DENIES[to].test(said) && !(NEEDLESS[to]?.test(said) && !NEEDLESS[from]?.test(source));
}
