/** Names whole and in parts. */
import { hasCjk, isHangul, isKana, squash } from "../util/text.ts";
import { nameCase } from "../extract/identity.ts";

export interface NameParts {
  family?: string;
  given?: string;
}

const DOUBLE = /^(?:歐陽|欧阳|司馬|司马|上官|諸葛|诸葛|夏侯|皇甫|尉遲|尉迟|公孫|公孙|慕容|司徒|令狐|端木|東方|东方|南宮|南宫|獨孤|独孤|張簡|張廖|范姜|長孫|长孙|宇文|呼延|申屠|太史|百里|司空|鍾離|钟离|남궁|황보|제갈|선우|독고|사공|서문)/;
/** "Ludwig van Beethoven", "María de la Cruz": these belong to the name behind them. */
const PARTICLE = /^(?:van|von|vom|zu|zum|zur|der|den|ter|ten|de|del|della|dello|di|da|das|do|dos|du|la|le|el|al|bin|binti|ibn|mac|mc|st\.?)$/i;

const native = (s: string): boolean => hasCjk(s);

/** Where people have a family name from each parent: "Lucía García López". */
const TWO_FAMILIES = /^(?:ESP|MEX|ARG|COL|CHL|PER|VEN|ECU|GTM|CUB|BOL|DOM|HND|PRY|SLV|NIC|CRI|PAN|URY)$/;
export const hasTwoFamilyNames = (iso3: string | undefined): boolean => iso3 !== undefined && TWO_FAMILIES.test(iso3);

/** Family and given name of a whole one. `sure` is false where people's names can be cut in two ways. */
export function splitName(full: string, twoFamilies = false): NameParts & { sure: boolean } {
  const name = squash(full);
  if (native(name)) {
    const spaced = name.split(/[\s・·]+/);
    if (spaced.length === 2) return { family: spaced[0]!, given: spaced[1]!, sure: true };
    const chars = Array.from(name.replace(/\s/g, ""));
    // 「山田太郎」 may be 山+田太郎: nothing tells. A name with kana is Japanese.
    if (chars.some((c) => isKana(c.codePointAt(0)!)) || chars.length < 2) return { sure: false };
    const n = DOUBLE.test(name) && chars.length > 2 ? 2 : 1;
    const hangul = isHangul(chars[0]!.codePointAt(0)!);
    if (chars.length - n > (hangul ? 3 : 2)) return { sure: false };
    return { family: chars.slice(0, n).join(""), given: chars.slice(n).join(""), sure: true };
  }
  const comma = /^([^,]+),\s*(.+)$/.exec(name);
  if (comma) return { family: comma[1]!, given: comma[2]!, sure: true };
  const words = name.split(" ");
  if (words.length < 2) return { sure: false };
  // "WANG Hsiao-Ming": the part in capitals is the family.
  const loud = words.filter((w) => w.length > 1 && w === w.toUpperCase());
  if (loud.length && loud.length < words.length && words.slice(0, loud.length).every((w) => loud.includes(w))) return { family: loud.join(" "), given: words.slice(loud.length).join(" "), sure: true };
  let at = words.length - 1;
  while (at > 1 && PARTICLE.test(words[at - 1]!)) at--;
  if (twoFamilies && at > 1) {
    at--;
    while (at > 1 && PARTICLE.test(words[at - 1]!)) at--;
    return { family: words.slice(at).join(" "), given: words.slice(0, at).join(" "), sure: false };
  }
  return { family: words.slice(at).join(" "), given: words.slice(0, at).join(" "), sure: words.length === 2 || at < words.length - 1 };
}

const ALL_CAPS = /^[^a-zß-ÿ]*$/;
/** Passports print names in capitals; on other forms people write them as they are spoken. */
export const spoken = (s: string): string => (!native(s) && ALL_CAPS.test(s) ? nameCase(s) : s);

export const isNativeName = native;

/** First and middle names: "Anna Maria" → Anna, Maria. */
export function firstAndMiddle(given: string): { first: string; middle?: string } {
  if (native(given)) return { first: given };
  const [first, ...more] = given.split(" ");
  return { first: first!, ...(more.length ? { middle: more.join(" ") } : {}) };
}
